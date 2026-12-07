import Foundation
import AVFoundation
import ScreenCaptureKit
import CoreMedia
import CoreGraphics
import Darwin

enum HelperError: LocalizedError {
    case missingOutputPath
    case noDisplayFound
    case failedToAddAssetWriterInput(String)
    case writerStartFailed(String)
    case audioCapturePermissionDenied
    case coreAudio(String, OSStatus)

    var errorDescription: String? {
        switch self {
        case .missingOutputPath:
            return "Missing --output (or --output-system) argument."
        case .noDisplayFound:
            return "No display source is available for ScreenCaptureKit."
        case .failedToAddAssetWriterInput(let destination):
            return "Unable to add audio input to asset writer (\(destination))."
        case .writerStartFailed(let reason):
            return "Asset writer failed to start: \(reason)"
        case .audioCapturePermissionDenied:
            // Keep "declined TCC" in the text: the Electron side matches it to show the permission action.
            return "The user declined TCC for system audio recording."
        case .coreAudio(let operation, let status):
            return "\(operation) failed (OSStatus \(status))."
        }
    }
}

struct HelperArguments {
    let systemOutputPath: String?
    let microphoneOutputPath: String?
    let preflightOnly: Bool
    let probeOnly: Bool
    let engine: CaptureEngine
    /// Also stream 16 kHz PCM of each source to fd 3 for live transcription.
    let livePcm: Bool
}

// MARK: - Live PCM (opt-in with --live-pcm)

/// Streams 16 kHz mono Int16 PCM of each source to file descriptor 3 so Electron can
/// transcribe the meeting while it happens. The .m4a recordings are unaffected.
/// Frame layout: 1 byte source (0 = system, 1 = microphone), UInt32 little-endian
/// byte count, then the samples.
final class LivePcmWriter {
    enum Source: UInt8 {
        case system = 0
        case microphone = 1
    }

    static let fileDescriptor: Int32 = 3
    private let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
    /// Serializes conversion and writes; buffers from Core Audio are only valid during the callback.
    private let queue = DispatchQueue(label: "escribolt.live-pcm")
    private var converters: [Source: AVAudioConverter] = [:]
    private var broken = false
    // Per-source totals since the last report (so a test meeting shows what was sent).
    private var framesSent: [Source: Int] = [:]
    private var peak: [Source: Int] = [:]
    private var reportTimer: DispatchSourceTimer?

    /// Every 5 s print how much audio each source sent and how loud it was.
    func startReporting() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 5, repeating: 5)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let system = self.framesSent[.system] ?? 0
            let mic = self.framesSent[.microphone] ?? 0
            print("{\"status\":\"live-stats\",\"systemSeconds\":\(String(format: "%.2f", Double(system) / 16_000)),\"systemPeak\":\(self.peak[.system] ?? 0),\"micSeconds\":\(String(format: "%.2f", Double(mic) / 16_000)),\"micPeak\":\(self.peak[.microphone] ?? 0),\"broken\":\(self.broken ? "true" : "false")}")
            fflush(stdout)
            self.framesSent = [:]
            self.peak = [:]
        }
        timer.resume()
        reportTimer = timer
    }

    func push(_ buffer: AVAudioPCMBuffer, source: Source) {
        guard buffer.frameLength > 0 else { return }
        queue.sync {
            guard !broken, let converted = convert(buffer, source: source),
                  let samples = converted.int16ChannelData?[0] else { return }
            let frameCount = Int(converted.frameLength)
            framesSent[source, default: 0] += frameCount
            var loudest = peak[source] ?? 0
            for index in 0..<frameCount {
                loudest = max(loudest, abs(Int(samples[index])))
            }
            peak[source] = loudest
            let byteCount = Int(converted.frameLength) * MemoryLayout<Int16>.size
            var frame = Data(capacity: 5 + byteCount)
            frame.append(source.rawValue)
            var length = UInt32(byteCount).littleEndian
            withUnsafeBytes(of: &length) { frame.append(contentsOf: $0) }
            frame.append(UnsafeBufferPointer(start: samples, count: Int(converted.frameLength)))
            if !writeAll(frame) {
                // Electron stopped reading; keep recording to the files regardless.
                broken = true
                emitWarning("Live audio stream closed; continuing to record.")
            }
        }
    }

    private func writeAll(_ data: Data) -> Bool {
        data.withUnsafeBytes { raw -> Bool in
            guard var pointer = raw.baseAddress else { return true }
            var remaining = raw.count
            while remaining > 0 {
                let written = Darwin.write(Self.fileDescriptor, pointer, remaining)
                if written < 0 {
                    if errno == EINTR { continue }
                    return false
                }
                remaining -= written
                pointer = pointer.advanced(by: written)
            }
            return true
        }
    }

    private func convert(_ buffer: AVAudioPCMBuffer, source: Source) -> AVAudioPCMBuffer? {
        if converters[source] == nil || converters[source]?.inputFormat != buffer.format {
            let converter = AVAudioConverter(from: buffer.format, to: targetFormat)
            converter?.downmix = true
            converters[source] = converter
        }
        guard let converter = converters[source] else { return nil }
        let ratio = targetFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
        guard let output = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return nil }
        var consumed = false
        var conversionError: NSError?
        converter.convert(to: output, error: &conversionError) { _, outStatus in
            if consumed {
                outStatus.pointee = .noDataNow
                return nil
            }
            consumed = true
            outStatus.pointee = .haveData
            return buffer
        }
        return conversionError == nil && output.frameLength > 0 ? output : nil
    }
}

/// Latest microphone loudness (0...1, comparable to the "level" events). The
/// system-audio capture emits the widget's levels; it uses max(call, mic) so the
/// waves also move when only the user is talking.
final class MicrophoneLevel {
    static let shared = MicrophoneLevel()
    private let lock = NSLock()
    private var value = 0.0
    private var updatedAt: UInt64 = 0

    func set(_ level: Double) {
        lock.lock()
        value = min(1.0, max(0.0, level))
        updatedAt = DispatchTime.now().uptimeNanoseconds
        lock.unlock()
    }

    /// 0 when the mic has not reported for a quarter second (stopped or not recording).
    func recent() -> Double {
        lock.lock()
        defer { lock.unlock() }
        return DispatchTime.now().uptimeNanoseconds - updatedAt > 250_000_000 ? 0 : value
    }

    /// RMS of the first channel, mapped by `displayLevel(decibels:)`.
    func update(from buffer: AVAudioPCMBuffer) {
        guard let channelData = buffer.floatChannelData, buffer.frameLength > 0 else { return }
        let frames = Int(buffer.frameLength)
        let stride = buffer.stride
        var sumSquares = 0.0
        for index in 0..<frames {
            let sample = Double(channelData[0][index * stride])
            sumSquares += sample * sample
        }
        let rms = sqrt(sumSquares / Double(frames))
        set(MicrophoneLevel.displayLevel(decibels: rms > 0 ? 20 * log10(rms) : -160))
    }

    /// The raw mic (no AGC) sits ~15 dB below call audio, which meeting apps
    /// loudness-normalise, so the call's linear rms * 3.4 left the user's voice
    /// barely moving the waves. Map the mic on a dB scale instead: a quiet room
    /// (-50 dBFS and below) stays flat, normal speech (-35..-30) lands where call
    /// audio does (~0.35-0.55), loud speech (-20) fills the widget.
    static func displayLevel(decibels: Double) -> Double {
        let floorDb = -50.0
        let ceilingDb = -20.0
        let t = min(1.0, max(0.0, (decibels - floorDb) / (ceilingDb - floorDb)))
        return pow(t, 1.5)
    }
}

/// Set in main when --live-pcm is passed; the recorders push into it.
var livePcmWriter: LivePcmWriter?

/// Copies a ScreenCaptureKit sample buffer into an AVAudioPCMBuffer.
func makePcmBuffer(from sampleBuffer: CMSampleBuffer) -> AVAudioPCMBuffer? {
    guard let formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer),
          let asbdPointer = CMAudioFormatDescriptionGetStreamBasicDescription(formatDescription) else {
        return nil
    }
    var asbd = asbdPointer.pointee
    guard asbd.mFormatID == kAudioFormatLinearPCM, let format = AVAudioFormat(streamDescription: &asbd) else {
        return nil
    }
    let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(sampleBuffer))
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else {
        return nil
    }
    buffer.frameLength = frames
    let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(
        sampleBuffer,
        at: 0,
        frameCount: Int32(frames),
        into: buffer.mutableAudioBufferList
    )
    return status == noErr ? buffer : nil
}

/// Microphone recording for live meetings. One AVAudioEngine input tap writes the
/// .m4a file AND feeds the live stream. (Running AVAudioRecorder and a second input
/// tap on the same mic at once can leave the recorder's file broken.)
final class EngineMicrophoneRecorder: MicrophoneRecorder {
    private let outputURL: URL
    private let writer: LivePcmWriter?
    private let engine = AVAudioEngine()
    private let fileQueue = DispatchQueue(label: "escribolt.mic-file")
    private var file: AVAudioFile?
    private var running = false

    init(outputURL: URL, writer: LivePcmWriter?) {
        self.outputURL = outputURL
        self.writer = writer
    }

    func start() -> Bool {
        guard ensureMicrophoneAccess() else { return false }
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            emitWarning("No microphone input is available.")
            return false
        }
        try? FileManager.default.removeItem(at: outputURL)
        do {
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: format.sampleRate,
                AVNumberOfChannelsKey: Int(format.channelCount),
                AVEncoderBitRateKey: 64_000,
            ]
            file = try AVAudioFile(
                forWriting: outputURL,
                settings: settings,
                commonFormat: format.commonFormat,
                interleaved: format.isInterleaved
            )
        } catch {
            emitWarning("Microphone file could not be created: \(error.localizedDescription)")
            return false
        }
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.fileQueue.sync {
                do {
                    try self.file?.write(from: buffer)
                } catch {
                    emitWarning("Writing microphone audio failed: \(error.localizedDescription)")
                }
            }
            MicrophoneLevel.shared.update(from: buffer)
            self.writer?.push(buffer, source: .microphone)
        }
        do {
            try engine.start()
            running = true
            return true
        } catch {
            input.removeTap(onBus: 0)
            fileQueue.sync { file = nil }
            emitWarning("Microphone could not start: \(error.localizedDescription)")
            return false
        }
    }

    func stop() {
        guard running else { return }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        running = false
        // Releasing the file finishes the .m4a.
        fileQueue.sync { file = nil }
    }
}

/// The mic recorder: an AVAudioEngine tap that writes the .m4a (and feeds the live
/// stream when there is one). AVAudioRecorder finishes its file asynchronously
/// after stop(), so a helper that exits right after stopping left a file without
/// its moov atom ("Invalid data found"); it is only the fallback now.
final class PreferredMicrophoneRecorder: MicrophoneRecorder {
    private let engine: EngineMicrophoneRecorder
    private let fallback: MicrophoneFileRecorder
    private var active: MicrophoneRecorder?

    init(outputURL: URL, writer: LivePcmWriter?) {
        engine = EngineMicrophoneRecorder(outputURL: outputURL, writer: writer)
        fallback = MicrophoneFileRecorder(outputURL: outputURL)
    }

    func start() -> Bool {
        if engine.start() {
            active = engine
            return true
        }
        emitWarning("Microphone engine could not start; using AVAudioRecorder.")
        if fallback.start() {
            active = fallback
            return true
        }
        return false
    }

    func stop() {
        active?.stop()
        active = nil
    }
}

func makeMicrophoneRecorder(outputURL: URL) -> MicrophoneRecorder {
    PreferredMicrophoneRecorder(outputURL: outputURL, writer: livePcmWriter)
}

/// Which macOS API captures system audio.
/// - processTap: Core Audio process taps (macOS 14.4+). Needs only the
///   "System Audio Recording Only" permission.
/// - screenCaptureKit: ScreenCaptureKit (macOS 13+). Needs the full
///   "Screen & System Audio Recording" permission.
enum CaptureEngine: String {
    case processTap = "process-tap"
    case screenCaptureKit = "screen-capture-kit"

    static func resolve(requested: String?) -> CaptureEngine {
        let value = (requested ?? ProcessInfo.processInfo.environment["ESCRIBOLT_SYSTEM_AUDIO_ENGINE"] ?? "auto")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        let tapSupported: Bool
        if #available(macOS 14.4, *) {
            tapSupported = true
        } else {
            tapSupported = false
        }
        if value == CaptureEngine.screenCaptureKit.rawValue || !tapSupported {
            return .screenCaptureKit
        }
        return .processTap
    }
}

protocol SystemAudioRecorder: AnyObject {
    var microphoneCaptureEnabled: Bool { get }
    var microphoneModeName: String { get }
    func start() async throws
    func stopAndWait(timeoutSeconds: TimeInterval)
}

func escapedForJSON(_ text: String) -> String {
    text
        .replacingOccurrences(of: "\\", with: "\\\\")
        .replacingOccurrences(of: "\"", with: "\\\"")
        .replacingOccurrences(of: "\n", with: "\\n")
}

@available(macOS 13.0, *)
final class LoopbackRecorder: NSObject, SCStreamOutput, SCStreamDelegate, SystemAudioRecorder {
    private enum CaptureRole {
        case system
        case microphone
    }

    enum MicrophoneCaptureMode: String {
        case none
        case screenCaptureKit = "screen-capture-kit"
        case avAudioRecorder = "av-audio-recorder"
    }

    private let systemOutputURL: URL
    private let microphoneOutputURL: URL?
    private let sampleQueue = DispatchQueue(label: "escribolt.loopback.sample-queue")
    private let microphoneOutputType = SCStreamOutputType(rawValue: 2)

    private var stream: SCStream?
    private var systemWriter: AVAssetWriter?
    private var systemWriterInput: AVAssetWriterInput?
    private var microphoneWriter: AVAssetWriter?
    private var microphoneWriterInput: AVAssetWriterInput?
    private var stopping = false
    private let stopSemaphore = DispatchSemaphore(value: 0)
    private var lastLevelEmitNanos: UInt64 = 0
    private(set) var microphoneCaptureEnabled = false
    private(set) var microphoneCaptureMode: MicrophoneCaptureMode = .none
    var microphoneModeName: String { microphoneCaptureMode.rawValue }
    private var fallbackMic: MicrophoneRecorder?

    init(systemOutputURL: URL, microphoneOutputURL: URL?) {
        self.systemOutputURL = systemOutputURL
        self.microphoneOutputURL = microphoneOutputURL
        super.init()
    }

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            throw HelperError.noDisplayFound
        }

        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = false
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        config.sampleRate = 48_000
        config.channelCount = 2

        let microphoneRequested = microphoneOutputURL != nil
        let microphoneFeatureEnabled = microphoneRequested && enableMicrophoneCaptureIfSupported(on: config)

        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: sampleQueue)

        if microphoneFeatureEnabled, let microphoneOutputType {
            do {
                try stream.addStreamOutput(self, type: microphoneOutputType, sampleHandlerQueue: sampleQueue)
                microphoneCaptureEnabled = true
                microphoneCaptureMode = .screenCaptureKit
            } catch {
                microphoneCaptureEnabled = false
                fputs("{\"status\":\"warning\",\"message\":\"\(escapedForJSON("Unable to enable microphone output on this ScreenCaptureKit runtime: \(error.localizedDescription)"))\"}\n", stderr)
            }
        }

        if microphoneRequested && !microphoneCaptureEnabled && startFallbackMicrophoneRecorder() {
            microphoneCaptureEnabled = true
            microphoneCaptureMode = .avAudioRecorder
        }

        self.stream = stream
        try await stream.startCapture()
    }

    func stopAndWait(timeoutSeconds: TimeInterval = 8.0) {
        if stopping {
            return
        }
        stopping = true

        Task {
            if let stream {
                do {
                    try await stream.stopCapture()
                } catch {
                    fputs("{\"status\":\"warning\",\"message\":\"\(escapedForJSON("stopCapture failed: \(error.localizedDescription)"))\"}\n", stderr)
                }
            }
            self.stopFallbackMicrophoneRecorder()
            self.finishWriters()
            self.stopSemaphore.signal()
        }

        _ = stopSemaphore.wait(timeout: .now() + timeoutSeconds)
    }

    private func enableMicrophoneCaptureIfSupported(on config: SCStreamConfiguration) -> Bool {
        let selectorAndKeyPairs: [(selector: String, key: String)] = [
            ("setCaptureMicrophone:", "captureMicrophone"),
            ("setCapturesMicrophone:", "capturesMicrophone"),
        ]

        for pair in selectorAndKeyPairs {
            let selector = NSSelectorFromString(pair.selector)
            if config.responds(to: selector) {
                config.setValue(NSNumber(value: true), forKey: pair.key)
                return true
            }
        }
        return false
    }

    private func startFallbackMicrophoneRecorder() -> Bool {
        guard let microphoneOutputURL else {
            return false
        }
        let recorder = makeMicrophoneRecorder(outputURL: microphoneOutputURL)
        guard recorder.start() else {
            return false
        }
        fallbackMic = recorder
        return true
    }

    private func stopFallbackMicrophoneRecorder() {
        fallbackMic?.stop()
        fallbackMic = nil
    }

    private func audioSettings(from sampleBuffer: CMSampleBuffer) -> [String: Any] {
        var sampleRate = 48_000.0
        var channels = 1
        if let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
           let asbdPointer = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc) {
            let asbd = asbdPointer.pointee
            if asbd.mSampleRate > 0 {
                sampleRate = asbd.mSampleRate
            }
            if asbd.mChannelsPerFrame > 0 {
                channels = Int(asbd.mChannelsPerFrame)
            }
        }

        return [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: max(1, channels),
            AVEncoderBitRateKey: channels > 1 ? 128_000 : 64_000,
        ]
    }

    private func makeWriter(outputURL: URL, from sampleBuffer: CMSampleBuffer) throws -> (writer: AVAssetWriter, input: AVAssetWriterInput) {
        do {
            try FileManager.default.removeItem(at: outputURL)
        } catch {
            // Ignore when file does not exist.
        }

        let writer = try AVAssetWriter(outputURL: outputURL, fileType: .m4a)
        let input = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings(from: sampleBuffer))
        input.expectsMediaDataInRealTime = true

        guard writer.canAdd(input) else {
            throw HelperError.failedToAddAssetWriterInput(outputURL.lastPathComponent)
        }
        writer.add(input)

        guard writer.startWriting() else {
            throw HelperError.writerStartFailed(writer.error?.localizedDescription ?? "unknown writer error")
        }
        writer.startSession(atSourceTime: CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
        return (writer: writer, input: input)
    }

    private func configureWriterIfNeeded(for role: CaptureRole, from sampleBuffer: CMSampleBuffer) throws {
        switch role {
        case .system:
            if systemWriter != nil {
                return
            }
            let configured = try makeWriter(outputURL: systemOutputURL, from: sampleBuffer)
            systemWriter = configured.writer
            systemWriterInput = configured.input
        case .microphone:
            guard let microphoneOutputURL else {
                return
            }
            if microphoneWriter != nil {
                return
            }
            let configured = try makeWriter(outputURL: microphoneOutputURL, from: sampleBuffer)
            microphoneWriter = configured.writer
            microphoneWriterInput = configured.input
        }
    }

    private func appendSample(_ sampleBuffer: CMSampleBuffer, for role: CaptureRole) {
        do {
            try configureWriterIfNeeded(for: role, from: sampleBuffer)
        } catch {
            fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON("Failed to configure \(role == .microphone ? "microphone" : "system") writer: \(error.localizedDescription)"))\"}\n", stderr)
            return
        }

        let writer: AVAssetWriter?
        let writerInput: AVAssetWriterInput?
        switch role {
        case .system:
            writer = systemWriter
            writerInput = systemWriterInput
        case .microphone:
            writer = microphoneWriter
            writerInput = microphoneWriterInput
        }

        guard let writer, let writerInput else {
            return
        }
        guard writer.status == .writing else {
            return
        }
        guard writerInput.isReadyForMoreMediaData else {
            return
        }

        if !writerInput.append(sampleBuffer), writer.status == .failed {
            let message = writer.error?.localizedDescription ?? "audio append failed"
            fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON(message))\"}\n", stderr)
        }
    }

    private func finishWriter(writer: inout AVAssetWriter?, writerInput: inout AVAssetWriterInput?) {
        guard let activeWriter = writer else {
            return
        }

        writerInput?.markAsFinished()
        let finishSemaphore = DispatchSemaphore(value: 0)
        activeWriter.finishWriting {
            finishSemaphore.signal()
        }
        _ = finishSemaphore.wait(timeout: .now() + 5.0)

        if activeWriter.status == .failed {
            let message = activeWriter.error?.localizedDescription ?? "unknown writer failure"
            fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON(message))\"}\n", stderr)
        }

        writer = nil
        writerInput = nil
    }

    private func finishWriters() {
        finishWriter(writer: &systemWriter, writerInput: &systemWriterInput)
        finishWriter(writer: &microphoneWriter, writerInput: &microphoneWriterInput)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON("SCStream stopped: \(error.localizedDescription)"))\"}\n", stderr)
        stopAndWait()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of outputType: SCStreamOutputType) {
        guard CMSampleBufferIsValid(sampleBuffer), CMSampleBufferDataIsReady(sampleBuffer) else {
            return
        }

        if outputType == .audio {
            emitLevelIfNeeded(from: sampleBuffer)
            appendSample(sampleBuffer, for: .system)
            if let livePcmWriter, let pcm = makePcmBuffer(from: sampleBuffer) {
                livePcmWriter.push(pcm, source: .system)
            }
            return
        }

        if microphoneCaptureEnabled,
           microphoneCaptureMode == .screenCaptureKit,
           let microphoneOutputType,
           outputType.rawValue == microphoneOutputType.rawValue {
            emitLevelIfNeeded(from: sampleBuffer)
            appendSample(sampleBuffer, for: .microphone)
            if let livePcmWriter, let pcm = makePcmBuffer(from: sampleBuffer) {
                livePcmWriter.push(pcm, source: .microphone)
            }
        }
    }

    private func emitLevelIfNeeded(from sampleBuffer: CMSampleBuffer) {
        let now = DispatchTime.now().uptimeNanoseconds
        if now - lastLevelEmitNanos < 45_000_000 {
            return
        }

        guard let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPointer = CMAudioFormatDescriptionGetStreamBasicDescription(formatDesc) else {
            return
        }
        let asbd = asbdPointer.pointee
        guard asbd.mFormatID == kAudioFormatLinearPCM else {
            return
        }

        guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else {
            return
        }

        var totalLength = 0
        var dataPointer: UnsafeMutablePointer<Int8>?
        let pointerStatus = CMBlockBufferGetDataPointer(
            blockBuffer,
            atOffset: 0,
            lengthAtOffsetOut: nil,
            totalLengthOut: &totalLength,
            dataPointerOut: &dataPointer
        )
        guard pointerStatus == kCMBlockBufferNoErr,
              let bytes = dataPointer,
              totalLength > 0 else {
            return
        }

        var sumSquares = 0.0
        var sampleCount = 0

        if asbd.mBitsPerChannel == 32 && (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0 {
            let count = totalLength / MemoryLayout<Float>.size
            let floatPtr = UnsafeRawPointer(bytes).assumingMemoryBound(to: Float.self)
            for index in stride(from: 0, to: count, by: 2) {
                let sample = Double(floatPtr[index])
                sumSquares += sample * sample
                sampleCount += 1
            }
        } else if asbd.mBitsPerChannel == 16 {
            let count = totalLength / MemoryLayout<Int16>.size
            let int16Ptr = UnsafeRawPointer(bytes).assumingMemoryBound(to: Int16.self)
            for index in stride(from: 0, to: count, by: 2) {
                let sample = Double(int16Ptr[index]) / Double(Int16.max)
                sumSquares += sample * sample
                sampleCount += 1
            }
        } else {
            return
        }

        guard sampleCount > 0 else {
            return
        }

        let rms = sqrt(sumSquares / Double(sampleCount))
        let level = min(1.0, max(0.0, max(rms * 3.4, MicrophoneLevel.shared.recent())))
        lastLevelEmitNanos = now
        print("{\"status\":\"level\",\"value\":\(String(format: "%.5f", level))}")
        fflush(stdout)
    }
}

// MARK: - Microphone (uses the regular Microphone permission)

protocol MicrophoneRecorder: AnyObject {
    func start() -> Bool
    func stop()
}

/// Asks for the Microphone permission the first time; false when it is denied.
func ensureMicrophoneAccess() -> Bool {
    let authorizationStatus = AVCaptureDevice.authorizationStatus(for: .audio)
    if authorizationStatus == .denied || authorizationStatus == .restricted {
        emitWarning("Microphone permission is denied or restricted.")
        return false
    }
    if authorizationStatus == .notDetermined {
        let semaphore = DispatchSemaphore(value: 0)
        var granted = false
        AVCaptureDevice.requestAccess(for: .audio) { didGrant in
            granted = didGrant
            semaphore.signal()
        }
        _ = semaphore.wait(timeout: .now() + 5.0)
        if !granted {
            emitWarning("Microphone permission was not granted.")
            return false
        }
    }
    return true
}

final class MicrophoneFileRecorder: MicrophoneRecorder {
    private let outputURL: URL
    private var recorder: AVAudioRecorder?
    private let meterQueue = DispatchQueue(label: "escribolt.mic-meter")
    private var meterTimer: DispatchSourceTimer?

    init(outputURL: URL) {
        self.outputURL = outputURL
    }

    func start() -> Bool {
        guard ensureMicrophoneAccess() else { return false }

        try? FileManager.default.removeItem(at: outputURL)

        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 48_000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 64_000,
        ]

        do {
            let recorder = try AVAudioRecorder(url: outputURL, settings: settings)
            guard recorder.prepareToRecord(), recorder.record() else {
                emitWarning("AVAudioRecorder could not start microphone recording.")
                return false
            }
            self.recorder = recorder
            startMetering(recorder)
            return true
        } catch {
            emitWarning("AVAudioRecorder microphone fallback failed: \(error.localizedDescription)")
            return false
        }
    }

    func stop() {
        meterTimer?.cancel()
        meterTimer = nil
        recorder?.stop()
        recorder = nil
    }

    /// Feeds MicrophoneLevel so the widget's waves show the user's voice.
    private func startMetering(_ recorder: AVAudioRecorder) {
        recorder.isMeteringEnabled = true
        let timer = DispatchSource.makeTimerSource(queue: meterQueue)
        timer.schedule(deadline: .now() + 0.05, repeating: 0.05)
        timer.setEventHandler { [weak recorder] in
            guard let recorder, recorder.isRecording else { return }
            recorder.updateMeters()
            let decibels = Double(recorder.averagePower(forChannel: 0))
            MicrophoneLevel.shared.set(MicrophoneLevel.displayLevel(decibels: decibels))
        }
        timer.resume()
        meterTimer = timer
    }
}

func emitWarning(_ message: String) {
    fputs("{\"status\":\"warning\",\"message\":\"\(escapedForJSON(message))\"}\n", stderr)
}

// MARK: - "System Audio Recording Only" permission (kTCCServiceAudioCapture)

/// Apple has no public API to check or request the audio-capture permission,
/// and a denied Core Audio tap records silence instead of failing. These TCC
/// calls are resolved at runtime; if they ever disappear, `preflight()` returns
/// `.unknown` and capture still proceeds (macOS shows its own prompt).
enum AudioCapturePermission {
    enum Status: String {
        case granted
        case denied
        case notDetermined = "not-determined"
        case unknown
    }

    private typealias PreflightFn = @convention(c) (CFString, CFDictionary?) -> Int
    private typealias RequestFn = @convention(c) (CFString, CFDictionary?, @escaping @convention(block) (Bool) -> Void) -> Void

    private static let service = "kTCCServiceAudioCapture" as CFString
    private static let handle = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

    static func preflight() -> Status {
        guard let handle, let symbol = dlsym(handle, "TCCAccessPreflight") else {
            return .unknown
        }
        let preflightFn = unsafeBitCast(symbol, to: PreflightFn.self)
        switch preflightFn(service, nil) {
        case 0: return .granted
        case 1: return .denied
        default: return .notDetermined
        }
    }

    /// Shows the macOS prompt and waits for the answer. Returns nil when the call is unavailable or times out.
    static func request(timeoutSeconds: TimeInterval) -> Bool? {
        guard let handle, let symbol = dlsym(handle, "TCCAccessRequest") else {
            return nil
        }
        let requestFn = unsafeBitCast(symbol, to: RequestFn.self)
        let semaphore = DispatchSemaphore(value: 0)
        var granted = false
        requestFn(service, nil) { didGrant in
            granted = didGrant
            semaphore.signal()
        }
        guard semaphore.wait(timeout: .now() + timeoutSeconds) == .success else {
            return nil
        }
        return granted
    }
}

// MARK: - Core Audio helpers

func coreAudioCheck(_ status: OSStatus, _ operation: String) throws {
    guard status == noErr else {
        throw HelperError.coreAudio(operation, status)
    }
}

func defaultOutputDeviceUID() throws -> String {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var deviceID = AudioDeviceID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    try coreAudioCheck(
        AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &deviceID),
        "Reading the default output device"
    )

    address.mSelector = kAudioDevicePropertyDeviceUID
    var uid: Unmanaged<CFString>?
    size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    try coreAudioCheck(
        AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, &uid),
        "Reading the output device UID"
    )
    guard let uid else {
        throw HelperError.coreAudio("Reading the output device UID", -1)
    }
    return uid.takeRetainedValue() as String
}

// MARK: - System audio via Core Audio process taps (macOS 14.4+)

@available(macOS 14.2, *)
final class ProcessTapRecorder: SystemAudioRecorder {
    private let systemOutputURL: URL
    private let microphoneOutputURL: URL?

    /// IO callbacks and file writes run here.
    private let ioQueue = DispatchQueue(label: "escribolt.tap.io", qos: .userInitiated)
    /// Device setup, teardown and output-device changes run here, never on ioQueue.
    private let controlQueue = DispatchQueue(label: "escribolt.tap.control")

    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var tapUUID = UUID()
    private var aggregateID = AudioObjectID(kAudioObjectUnknown)
    private var ioProcID: AudioDeviceIOProcID?
    private var outputListener: AudioObjectPropertyListenerBlock?

    // Touched only on ioQueue.
    private var inputFormat: AVAudioFormat?
    private var file: AVAudioFile?
    private var converter: AVAudioConverter?
    private var lastLevelEmitNanos: UInt64 = 0

    private var microphone: MicrophoneRecorder?
    private var stopping = false

    private(set) var microphoneCaptureEnabled = false
    var microphoneModeName: String { microphoneCaptureEnabled ? "av-audio-recorder" : "none" }

    init(systemOutputURL: URL, microphoneOutputURL: URL?) {
        self.systemOutputURL = systemOutputURL
        self.microphoneOutputURL = microphoneOutputURL
    }

    func start() async throws {
        try Self.ensurePermission()
        try controlQueue.sync {
            try createTap()
            let format = try readTapFormat()
            try openFile(format: format)
            try startAggregateDevice()
            installOutputDeviceListener()
        }

        if let microphoneOutputURL {
            let recorder = makeMicrophoneRecorder(outputURL: microphoneOutputURL)
            if recorder.start() {
                microphone = recorder
                microphoneCaptureEnabled = true
            }
        }
    }

    static func ensurePermission() throws {
        switch AudioCapturePermission.preflight() {
        case .granted, .unknown:
            return
        case .denied:
            throw HelperError.audioCapturePermissionDenied
        case .notDetermined:
            // Tells Electron to keep waiting while the macOS prompt is on screen.
            print("{\"status\":\"awaiting-permission\",\"service\":\"system-audio\"}")
            fflush(stdout)
            if AudioCapturePermission.request(timeoutSeconds: 120) == false {
                throw HelperError.audioCapturePermissionDenied
            }
        }
    }

    func stopAndWait(timeoutSeconds: TimeInterval = 8.0) {
        if stopping {
            return
        }
        stopping = true
        microphone?.stop()
        microphone = nil
        controlQueue.sync {
            removeOutputDeviceListener()
            stopAggregateDevice()
            destroyTap()
        }
        // Flush and close the file after the last IO block has run.
        ioQueue.sync {
            file = nil
            converter = nil
            inputFormat = nil
        }
    }

    // MARK: Tap + aggregate device

    private func createTap() throws {
        let description = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
        description.uuid = UUID()
        description.name = "Escribolt system audio"
        description.muteBehavior = .unmuted
        description.isPrivate = true
        tapUUID = description.uuid

        var newTapID = AudioObjectID(kAudioObjectUnknown)
        try coreAudioCheck(AudioHardwareCreateProcessTap(description, &newTapID), "Creating the system audio tap")
        tapID = newTapID
    }

    private func destroyTap() {
        guard tapID != kAudioObjectUnknown else { return }
        AudioHardwareDestroyProcessTap(tapID)
        tapID = AudioObjectID(kAudioObjectUnknown)
    }

    private func readTapFormat() throws -> AVAudioFormat {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var description = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        try coreAudioCheck(AudioObjectGetPropertyData(tapID, &address, 0, nil, &size, &description), "Reading the tap format")
        guard let format = AVAudioFormat(streamDescription: &description) else {
            throw HelperError.coreAudio("Creating the tap audio format", -1)
        }
        return format
    }

    private func startAggregateDevice() throws {
        let format = try readTapFormat()
        ioQueue.sync { inputFormat = format }
        let outputUID = try defaultOutputDeviceUID()
        let description: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Escribolt System Audio",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceMainSubDeviceKey: outputUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceSubDeviceListKey: [
                [kAudioSubDeviceUIDKey: outputUID],
            ],
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapDriftCompensationKey: true,
                    kAudioSubTapUIDKey: tapUUID.uuidString,
                ],
            ],
        ]

        var newAggregateID = AudioObjectID(kAudioObjectUnknown)
        try coreAudioCheck(
            AudioHardwareCreateAggregateDevice(description as CFDictionary, &newAggregateID),
            "Creating the capture device"
        )
        aggregateID = newAggregateID

        var newProcID: AudioDeviceIOProcID?
        try coreAudioCheck(
            AudioDeviceCreateIOProcIDWithBlock(&newProcID, aggregateID, ioQueue) { [weak self] _, inputData, _, _, _ in
                self?.handleInput(inputData)
            },
            "Creating the capture callback"
        )
        ioProcID = newProcID
        try coreAudioCheck(AudioDeviceStart(aggregateID, ioProcID), "Starting system audio capture")
    }

    private func stopAggregateDevice() {
        guard aggregateID != kAudioObjectUnknown else { return }
        if let ioProcID {
            AudioDeviceStop(aggregateID, ioProcID)
            AudioDeviceDestroyIOProcID(aggregateID, ioProcID)
        }
        ioProcID = nil
        AudioHardwareDestroyAggregateDevice(aggregateID)
        aggregateID = AudioObjectID(kAudioObjectUnknown)
    }

    /// The aggregate device is clocked by the current output device. When the user
    /// switches output (AirPods connect, display speakers, ...) rebuild it on the new
    /// device and keep writing to the same file.
    private func installOutputDeviceListener() {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let listener: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.rebuildForNewOutputDevice()
        }
        let status = AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, controlQueue, listener)
        if status == noErr {
            outputListener = listener
        } else {
            emitWarning("Could not watch for output device changes (OSStatus \(status)).")
        }
    }

    private func removeOutputDeviceListener() {
        guard let outputListener else { return }
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, controlQueue, outputListener)
        self.outputListener = nil
    }

    private func rebuildForNewOutputDevice() {
        guard !stopping else { return }
        stopAggregateDevice()
        do {
            try startAggregateDevice()
            emitWarning("Output device changed; system audio capture moved to the new device.")
        } catch {
            fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON("Could not follow the output device change: \(error.localizedDescription)"))\"}\n", stderr)
        }
    }

    // MARK: Writing (ioQueue)

    private func openFile(format: AVAudioFormat) throws {
        try? FileManager.default.removeItem(at: systemOutputURL)
        let channels = max(1, Int(format.channelCount))
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: format.sampleRate,
            AVNumberOfChannelsKey: channels,
            AVEncoderBitRateKey: channels > 1 ? 128_000 : 64_000,
        ]
        let newFile = try AVAudioFile(
            forWriting: systemOutputURL,
            settings: settings,
            commonFormat: format.commonFormat,
            interleaved: format.isInterleaved
        )
        ioQueue.sync { file = newFile }
    }

    private func handleInput(_ inputData: UnsafePointer<AudioBufferList>) {
        guard let file, let inputFormat, !stopping else { return }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: inputFormat, bufferListNoCopy: inputData, deallocator: nil),
              buffer.frameLength > 0 else {
            return
        }

        emitLevelIfNeeded(buffer)
        livePcmWriter?.push(buffer, source: .system)

        do {
            if buffer.format == file.processingFormat {
                try file.write(from: buffer)
            } else if let converted = convert(buffer, to: file.processingFormat) {
                try file.write(from: converted)
            }
        } catch {
            fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON("Writing system audio failed: \(error.localizedDescription)"))\"}\n", stderr)
        }
    }

    /// Only used if the tap format changes mid-recording (e.g. a new output device with a different sample rate).
    private func convert(_ buffer: AVAudioPCMBuffer, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
        }
        guard let converter else { return nil }
        let ratio = format.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 1024
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var consumed = false
        var conversionError: NSError?
        converter.convert(to: output, error: &conversionError) { _, outStatus in
            if consumed {
                outStatus.pointee = .noDataNow
                return nil
            }
            consumed = true
            outStatus.pointee = .haveData
            return buffer
        }
        return conversionError == nil && output.frameLength > 0 ? output : nil
    }

    private func emitLevelIfNeeded(_ buffer: AVAudioPCMBuffer) {
        let now = DispatchTime.now().uptimeNanoseconds
        guard now - lastLevelEmitNanos >= 45_000_000, let channelData = buffer.floatChannelData else {
            return
        }
        let frames = Int(buffer.frameLength)
        let stride = buffer.stride
        var sumSquares = 0.0
        for index in 0..<frames {
            let sample = Double(channelData[0][index * stride])
            sumSquares += sample * sample
        }
        let rms = sqrt(sumSquares / Double(max(1, frames)))
        let level = min(1.0, max(0.0, max(rms * 3.4, MicrophoneLevel.shared.recent())))
        lastLevelEmitNanos = now
        print("{\"status\":\"level\",\"value\":\(String(format: "%.5f", level))}")
        fflush(stdout)
    }
}

func argumentValue(arguments: [String], for flag: String) -> String? {
    guard let index = arguments.firstIndex(of: flag) else {
        return nil
    }
    let valueIndex = arguments.index(after: index)
    guard valueIndex < arguments.endIndex else {
        return nil
    }
    return arguments[valueIndex]
}

func parseHelperArguments(arguments: [String]) -> HelperArguments? {
    let preflightOnly = arguments.contains("--preflight-system-audio")
    let probeOnly = arguments.contains("--probe") || arguments.contains("--permission-probe")
    let engine = CaptureEngine.resolve(requested: argumentValue(arguments: arguments, for: "--engine"))
    let livePcm = arguments.contains("--live-pcm")
    let systemOutputPath = argumentValue(arguments: arguments, for: "--output-system")
        ?? argumentValue(arguments: arguments, for: "--output")
    if preflightOnly {
        return HelperArguments(
            systemOutputPath: nil,
            microphoneOutputPath: nil,
            preflightOnly: true,
            probeOnly: false,
            engine: engine,
            livePcm: false
        )
    }

    guard let systemOutputPath, !systemOutputPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        return nil
    }

    let microphoneOutputPath = argumentValue(arguments: arguments, for: "--output-mic")
    let cleanMicPath = microphoneOutputPath?.trimmingCharacters(in: .whitespacesAndNewlines)
    return HelperArguments(
        systemOutputPath: systemOutputPath,
        microphoneOutputPath: cleanMicPath?.isEmpty == false ? cleanMicPath : nil,
        preflightOnly: false,
        probeOnly: probeOnly,
        engine: engine,
        livePcm: livePcm && !probeOnly
    )
}

enum SignalRegistry {
    static var sources: [DispatchSourceSignal] = []
}

func installSignalHandlers(for recorder: SystemAudioRecorder) {
    [SIGINT, SIGTERM].forEach { signalValue in
        signal(signalValue, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: signalValue, queue: .main)
        source.setEventHandler {
            recorder.stopAndWait(timeoutSeconds: 8.0)
            exit(0)
        }
        source.resume()
        SignalRegistry.sources.append(source)
    }
}

guard #available(macOS 13.0, *) else {
    fputs("{\"status\":\"error\",\"message\":\"ScreenCaptureKit requires macOS 13 or newer.\"}\n", stderr)
    exit(1)
}

let args = CommandLine.arguments
guard let helperArguments = parseHelperArguments(arguments: args) else {
    fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON(HelperError.missingOutputPath.localizedDescription))\"}\n", stderr)
    exit(64)
}

if helperArguments.preflightOnly {
    let status: String
    switch helperArguments.engine {
    case .processTap:
        let preflight = AudioCapturePermission.preflight()
        // "unknown" means the check is unavailable; let the probe trigger the real prompt.
        status = preflight == .unknown ? "not-determined" : preflight.rawValue
    case .screenCaptureKit:
        status = CGPreflightScreenCaptureAccess() ? "granted" : "not-determined"
    }
    print("{\"status\":\"\(status)\",\"granted\":\(status == "granted" ? "true" : "false"),\"engine\":\"\(helperArguments.engine.rawValue)\"}")
    exit(0)
}

guard let systemOutputPath = helperArguments.systemOutputPath else {
    fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON(HelperError.missingOutputPath.localizedDescription))\"}\n", stderr)
    exit(64)
}

let systemOutputURL = URL(fileURLWithPath: systemOutputPath).standardizedFileURL
let microphoneOutputURL = helperArguments.microphoneOutputPath.map { URL(fileURLWithPath: $0).standardizedFileURL }

if helperArguments.livePcm {
    // A closed pipe must not kill the recording; writes report the error instead.
    signal(SIGPIPE, SIG_IGN)
    livePcmWriter = LivePcmWriter()
}

let recorder: SystemAudioRecorder
if helperArguments.engine == .processTap, #available(macOS 14.2, *) {
    recorder = ProcessTapRecorder(systemOutputURL: systemOutputURL, microphoneOutputURL: microphoneOutputURL)
} else {
    recorder = LoopbackRecorder(systemOutputURL: systemOutputURL, microphoneOutputURL: microphoneOutputURL)
}
installSignalHandlers(for: recorder)

Task {
    do {
        try await recorder.start()
        // The mic recorder feeds the live stream itself (see makeMicrophoneRecorder).
        let liveMicrophone = livePcmWriter != nil && microphoneOutputURL != nil && recorder.microphoneCaptureEnabled
        livePcmWriter?.startReporting()
        let engineName = helperArguments.engine.rawValue
        let liveFields = "\"livePcm\":\(livePcmWriter != nil ? "true" : "false"),\"liveMicrophone\":\(liveMicrophone ? "true" : "false")"
        if let microphoneOutputURL {
            print("{\"status\":\"started\",\"engine\":\"\(engineName)\",\"output\":\"\(escapedForJSON(systemOutputURL.path))\",\"microphone\":\(recorder.microphoneCaptureEnabled ? "true" : "false"),\"microphoneMode\":\"\(recorder.microphoneModeName)\",\"microphoneOutput\":\"\(escapedForJSON(microphoneOutputURL.path))\",\(liveFields)}")
        } else {
            print("{\"status\":\"started\",\"engine\":\"\(engineName)\",\"output\":\"\(escapedForJSON(systemOutputURL.path))\",\"microphone\":false,\"microphoneMode\":\"none\",\(liveFields)}")
        }
        fflush(stdout)
        if helperArguments.probeOnly {
            try? await Task.sleep(nanoseconds: 650_000_000)
            recorder.stopAndWait(timeoutSeconds: 3.0)
            exit(0)
        }
    } catch {
        fputs("{\"status\":\"error\",\"message\":\"\(escapedForJSON(error.localizedDescription))\"}\n", stderr)
        exit(2)
    }
}

dispatchMain()
