import React, { useEffect, useState } from 'react';
import OnboardingPage from '../pages/OnboardingPage';

/*
 * Development-only preview of the onboarding flow in a plain browser:
 *   npm run react-start, then open http://localhost:3000/#onboarding-preview
 *
 * It stands in for the Electron bridge, so permissions and the speech model
 * download can be switched from the panel in the corner. Never shipped:
 * index.tsx only loads it when NODE_ENV is "development".
 */

type Permission = 'granted' | 'denied' | 'not-determined';
type ModelSim = 'download' | 'load' | 'warm' | 'ready' | 'error';

const TOTAL_BYTES = 464_280_053;

const sim = {
    mic: 'not-determined' as Permission,
    accessibility: 'denied' as Permission,
    screen: 'not-determined' as Permission,
    model: 'download' as ModelSim,
    downloaded: 0,
};

const listeners = new Map<string, Set<(...args: any[]) => void>>();

function localStt() {
    switch (sim.model) {
        case 'download':
            return {
                status: 'warming', warming: true, available: false, stage: 'downloading-model',
                progress: { downloadedBytes: sim.downloaded, totalBytes: TOTAL_BYTES },
            };
        case 'load':
            return { status: 'warming', warming: true, available: false, stage: 'loading-model' };
        case 'warm':
            return { status: 'warming', warming: true, available: false, stage: 'dummy-inference' };
        case 'error':
            return { status: 'error', available: false, stage: 'error', message: 'The download stopped: the network is unreachable.' };
        default:
            return { status: 'ready', available: true, stage: 'ready' };
    }
}

function emit(channel: string, payload: any) {
    listeners.get(channel)?.forEach((listener) => listener(payload));
}

function emitModel() {
    const stt = localStt();
    emit('runtime:local-stt-status-changed', { localStt: stt, localSpeech: { ...stt, isLocalRoute: true } });
}

async function request(channel: string): Promise<any> {
    switch (channel) {
        case 'microphone:get-access-status':
            return { status: sim.mic };
        case 'microphone:request-access':
            sim.mic = 'granted';
            return { status: 'granted', granted: true };
        case 'accessibility:get-access-status':
            return { status: sim.accessibility };
        case 'accessibility:request-access':
            sim.accessibility = 'granted';
            return { status: 'granted' };
        case 'fn-listener:get-access-status':
            return { status: sim.accessibility === 'granted' ? 'granted' : 'denied' };
        case 'screen:get-access-status':
            return { status: sim.screen };
        case 'screen:request-access':
            sim.screen = 'granted';
            return { status: 'granted' };
        case 'byok:get-secure-storage-status':
            return { status: 'success', secureStoragePrimed: true };
        case 'byok:prime-secure-storage':
            return { status: 'success' };
        case 'meeting-prompt:request-permissions':
            return { status: 'success', canEnable: true };
        case 'runtime:local-stt-status':
        case 'runtime:warm-local-stt':
            if (channel === 'runtime:warm-local-stt' && sim.model === 'error') {
                sim.model = 'download';
                sim.downloaded = 0;
            }
            return { localStt: localStt() };
        case 'shortcuts:get-runtime':
            return {
                active: {
                    dictationHold: { display: 'Fn hold' },
                    dictationHandsFree: { display: 'Fn + Space toggle' },
                    quickNote: { display: 'Control + N' },
                    recordMode: { display: 'Control + R' },
                },
                localSpeech: { ...localStt(), isLocalRoute: true },
            };
        default:
            return { status: 'success' };
    }
}

export function installPreviewBridge() {
    (window as any).escribolt = {
        request: (channel: string) => request(channel),
        command: () => undefined,
        subscribe: (channel: string, listener: (...args: any[]) => void) => {
            if (!listeners.has(channel)) listeners.set(channel, new Set());
            listeners.get(channel)!.add(listener);
            return () => listeners.get(channel)?.delete(listener);
        },
        openExternal: async () => ({ status: 'success' }),
    };
}

const settings: any = {
    mode: 'local',
    theme: 'white',
    onboardingCompleted: false,
    productTourVersionSeen: 0,
    meetingPromptEnabled: false,
    shortcuts: {},
};

const authState: any = { isLoggedIn: false, plan: 'free', secureStorageAvailable: true, usingFallbackStorage: false, lastLoginAt: null };

export default function OnboardingPreview() {
    const [theme, setTheme] = useState<'white' | 'black'>('white');
    const [, force] = useState(0);
    const [resetKey, setResetKey] = useState(0);

    // Simulate the download at ~25 MB/s, then load and warm up.
    useEffect(() => {
        const timer = window.setInterval(() => {
            if (sim.model === 'download') {
                sim.downloaded = Math.min(TOTAL_BYTES, sim.downloaded + 25_000_000);
                if (sim.downloaded >= TOTAL_BYTES) sim.model = 'load';
                emitModel();
                force((n) => n + 1);
            }
        }, 1000);
        return () => window.clearInterval(timer);
    }, []);

    const set = (patch: Partial<typeof sim>) => {
        Object.assign(sim, patch);
        emitModel();
        force((n) => n + 1);
    };

    return (
        <>
        <div className={`h-screen es-dashboard es-general-text overflow-hidden es-theme-${theme} es-general-background`}>
            <OnboardingPage
                key={resetKey}
                settings={settings}
                updateSettings={async () => undefined}
                onComplete={() => setResetKey((key) => key + 1)}
                authState={authState}
                notes={[]}
                recordings={[]}
                recordModeStatus="idle"
            />
        </div>
            <div className="fixed top-12 right-3 z-50 w-56 opacity-90 hover:opacity-100 rounded-xl border border-gray-300 bg-white/95 p-3 text-xs shadow-lg space-y-2" style={{ color: "#1f2937", colorScheme: "light" }} data-preview-panel>
                <div className="font-semibold">Onboarding preview</div>
                <label className="flex items-center justify-between">Theme
                    <select value={theme} onChange={(e) => setTheme(e.target.value as any)}>
                        <option value="white">Light</option>
                        <option value="black">Dark</option>
                    </select>
                </label>
                {(['mic', 'accessibility', 'screen'] as const).map((key) => (
                    <label key={key} className="flex items-center justify-between">{key}
                        <select value={sim[key]} onChange={(e) => set({ [key]: e.target.value } as any)}>
                            <option value="not-determined">not asked</option>
                            <option value="granted">granted</option>
                            <option value="denied">denied</option>
                        </select>
                    </label>
                ))}
                <label className="flex items-center justify-between">Model
                    <select value={sim.model} onChange={(e) => set({ model: e.target.value as ModelSim, downloaded: 0 })}>
                        <option value="download">downloading</option>
                        <option value="load">loading</option>
                        <option value="warm">warming up</option>
                        <option value="ready">ready</option>
                        <option value="error">error</option>
                    </select>
                </label>
                <button type="button" className="underline" onClick={() => setResetKey((key) => key + 1)}>Restart flow</button>
            </div>
        </>
    );
}
