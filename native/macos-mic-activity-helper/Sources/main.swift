import Foundation
import AppKit
import CoreAudio
import Darwin

// Reports which other apps are currently capturing microphone input.
//
// Output is one JSON object per line on stdout:
//   {"type":"status","status":"ready"}
//   {"type":"mic","active":true,"processes":[{"pid":1,"bundleId":"…","appPid":1,"appName":"…","appBundleId":"…"}]}
//
// Usage:
//   macos-mic-activity-helper [--ignore-pid <pid>]   watch until the parent exits
//   macos-mic-activity-helper --probe                print one snapshot and exit
//
// Reading this state needs no microphone, Automation or Accessibility permission.

private let workQueue = DispatchQueue(label: "com.escribolt.mic-activity")
private let systemObject = AudioObjectID(kAudioObjectSystemObject)
private var ignoredRootPid: pid_t = 0
private var observedProcessObjects = Set<AudioObjectID>()
private var lastSignature: String?
private var pendingRefresh: DispatchWorkItem?
private var parentExitSource: DispatchSourceProcess?
private var rescanTimer: DispatchSourceTimer?

private func emitJson(_ payload: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(payload),
          let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
          let line = String(data: data, encoding: .utf8) else {
        return
    }
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

private func propertyAddress(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    return AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
}

private func readUInt32(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
    var address = propertyAddress(selector)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    let status = AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value)
    return status == noErr ? value : nil
}

private func readPid(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> pid_t? {
    var address = propertyAddress(selector)
    var value: pid_t = 0
    var size = UInt32(MemoryLayout<pid_t>.size)
    let status = AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value)
    return status == noErr ? value : nil
}

private func readString(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String {
    var address = propertyAddress(selector)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    let status = withUnsafeMutablePointer(to: &value) { pointer in
        AudioObjectGetPropertyData(object, &address, 0, nil, &size, pointer)
    }
    guard status == noErr, let unmanaged = value else { return "" }
    return unmanaged.takeRetainedValue() as String
}

private func parentPid(of pid: pid_t) -> pid_t {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    let result = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size)
    return result == size ? pid_t(info.pbi_ppid) : 0
}

private typealias ResponsiblePidFunction = @convention(c) (pid_t) -> pid_t

// Not public API, so it is looked up at runtime and skipped when missing. It maps
// sandboxed helper processes (Safari's WebKit GPU process, for example) back to
// the app the user actually sees; the parent-process walk below covers the rest.
private let responsiblePidFunction: ResponsiblePidFunction? = {
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else {
        return nil
    }
    return unsafeBitCast(symbol, to: ResponsiblePidFunction.self)
}()

/// The process itself, then its responsible process, then its ancestors.
private func relatedPids(for pid: pid_t) -> [pid_t] {
    var result: [pid_t] = [pid]
    if let lookup = responsiblePidFunction {
        let responsible = lookup(pid)
        if responsible > 1 && !result.contains(responsible) {
            result.append(responsible)
        }
    }
    var current = pid
    for _ in 0..<16 {
        let parent = parentPid(of: current)
        if parent <= 1 { break }
        if !result.contains(parent) { result.append(parent) }
        current = parent
    }
    return result
}

private func owningApplication(among pids: [pid_t]) -> NSRunningApplication? {
    for pid in pids {
        if let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy != .prohibited {
            return app
        }
    }
    return nil
}

@available(macOS 14.0, *)
private func processObjects() -> [AudioObjectID] {
    var address = propertyAddress(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(systemObject, &address, 0, nil, &size) == noErr, size > 0 else {
        return []
    }
    var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(systemObject, &address, 0, nil, &size, &objects) == noErr else {
        return []
    }
    return Array(objects.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
}

@available(macOS 14.0, *)
private func currentMicProcesses() -> [[String: Any]] {
    var result: [[String: Any]] = []
    let ownPid = getpid()
    for object in processObjects() {
        guard readUInt32(object, kAudioProcessPropertyIsRunningInput) == 1,
              let pid = readPid(object, kAudioProcessPropertyPID), pid > 0, pid != ownPid else {
            continue
        }
        let related = relatedPids(for: pid)
        if ignoredRootPid > 0 && related.contains(ignoredRootPid) {
            continue
        }
        let app = owningApplication(among: related)
        result.append([
            "pid": Int(pid),
            "bundleId": readString(object, kAudioProcessPropertyBundleID),
            "appPid": Int(app?.processIdentifier ?? 0),
            "appName": app?.localizedName ?? "",
            "appBundleId": app?.bundleIdentifier ?? "",
        ])
    }
    return result.sorted { ($0["pid"] as? Int ?? 0) < ($1["pid"] as? Int ?? 0) }
}

@available(macOS 14.0, *)
private func emitMicState(force: Bool = false) {
    let processes = currentMicProcesses()
    let signature = processes
        .map { "\($0["pid"] ?? 0):\($0["appBundleId"] ?? "")" }
        .joined(separator: ",")
    if !force && signature == lastSignature {
        return
    }
    lastSignature = signature
    emitJson([
        "type": "mic",
        "active": !processes.isEmpty,
        "processes": processes,
        "timestamp": Date().timeIntervalSince1970,
    ])
}

@available(macOS 14.0, *)
private func observeNewProcessObjects() {
    let current = Set(processObjects())
    observedProcessObjects.formIntersection(current)
    for object in current where !observedProcessObjects.contains(object) {
        var address = propertyAddress(kAudioProcessPropertyIsRunningInput)
        let status = AudioObjectAddPropertyListenerBlock(object, &address, workQueue) { _, _ in
            scheduleRefresh()
        }
        if status == noErr {
            observedProcessObjects.insert(object)
        }
    }
}

/// Coalesces bursts of CoreAudio notifications into one state read.
@available(macOS 14.0, *)
private func scheduleRefresh() {
    pendingRefresh?.cancel()
    let work = DispatchWorkItem {
        observeNewProcessObjects()
        emitMicState()
    }
    pendingRefresh = work
    workQueue.asyncAfter(deadline: .now() + .milliseconds(250), execute: work)
}

@available(macOS 14.0, *)
private func startWatching() {
    var listAddress = propertyAddress(kAudioHardwarePropertyProcessObjectList)
    let status = AudioObjectAddPropertyListenerBlock(systemObject, &listAddress, workQueue) { _, _ in
        scheduleRefresh()
    }
    if status != noErr {
        emitJson([
            "type": "status",
            "status": "error",
            "message": "Could not observe the CoreAudio process list (status \(status)).",
        ])
        exit(1)
    }

    observeNewProcessObjects()
    emitJson(["type": "status", "status": "ready"])
    emitMicState(force: true)

    // Safety net in case a notification is dropped; this is an in-process read.
    let timer = DispatchSource.makeTimerSource(queue: workQueue)
    timer.schedule(deadline: .now() + .seconds(15), repeating: .seconds(15))
    timer.setEventHandler {
        observeNewProcessObjects()
        emitMicState()
    }
    timer.resume()
    rescanTimer = timer
}

private func exitWhenParentExits() {
    let parent = getppid()
    guard parent > 1 else { return }
    let source = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: workQueue)
    source.setEventHandler { exit(0) }
    source.resume()
    parentExitSource = source
}

private func parseArguments() -> (probe: Bool, ignorePid: pid_t) {
    var probe = false
    var ignorePid: pid_t = 0
    var iterator = CommandLine.arguments.dropFirst().makeIterator()
    while let argument = iterator.next() {
        if argument == "--probe" {
            probe = true
        } else if argument == "--ignore-pid", let value = iterator.next(), let pid = Int32(value) {
            ignorePid = pid
        }
    }
    return (probe, ignorePid)
}

let options = parseArguments()
ignoredRootPid = options.ignorePid

if #available(macOS 14.0, *) {
    if options.probe {
        emitJson(["type": "status", "status": "ready"])
        emitMicState(force: true)
        exit(0)
    }
    exitWhenParentExits()
    workQueue.async { startWatching() }
    dispatchMain()
} else {
    emitJson([
        "type": "status",
        "status": "unsupported",
        "message": "Meeting detection needs macOS 14 or later.",
    ])
    exit(2)
}
