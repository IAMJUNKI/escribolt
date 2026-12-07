import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
    ArrowLeft,
    Check,
    CheckCircle2,
    ChevronRight,
    Cloud,
    HardDrive,
    Keyboard,
    Mic,
    Sparkles,
    Volume2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { UiSettings, AuthState, Note, RecordingItem, RecordModeStatus } from '../types';
import OnboardingTutorial from './OnboardingTutorial';
import { ipcRenderer, openExternal } from '../electronBridge';
import { useLocalSpeechStatus } from '../components/LocalSpeechStatus';
import ModelStatusPanel from '../components/onboarding/ModelStatusPanel';
import {
    AccountScene,
    MicrophoneScene,
    SceneFrame,
    ShortcutsScene,
    SystemAudioScene,
    WelcomeScene,
} from '../components/onboarding/OnboardingScenes';
import '../components/onboarding/onboarding.css';

export interface OnboardingPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    onComplete: () => void;
    authState: AuthState;
    notes: Note[];
    recordings: RecordingItem[];
    recordModeStatus: RecordModeStatus;
    /** Why the last recording failed, when it did. */
    recordModeError?: string;
}

type OnboardingStep = 'welcome' | 'permissions' | 'account' | 'tutorial';
type PermissionSubStep = 'mic' | 'accessibility' | 'screen' | 'keychain';
type PermissionProgress = 'unknown' | 'pending' | 'granted';

/** How long a just-allowed permission's illustration stays up before moving on. */
const ALLOWED_STATE_PAUSE_MS = 2000;

function permissionProgress(status: string): PermissionProgress {
    if (status === 'granted') return 'granted';
    return status === 'unknown' ? 'unknown' : 'pending';
}

export default function OnboardingPage({
    settings,
    updateSettings,
    onComplete,
    authState,
    notes,
    recordings,
    recordModeStatus,
    recordModeError = '',
}: OnboardingPageProps) {
    const [step, setStep] = useState<OnboardingStep>('welcome');
    const [activeSubStep, setActiveSubStep] = useState<PermissionSubStep>('mic');
    const [tutorialProgress, setTutorialProgress] = useState(0);

    // Account step state
    const [accountChoice, setAccountChoice] = useState<'login' | 'local' | null>(null);
    const [localAuthState, setLocalAuthState] = useState<AuthState>(authState);

    // Permission states
    const [micStatus, setMicStatus] = useState<'unknown' | 'granted' | 'denied' | 'not-determined'>('unknown');
    const [micLoading, setMicLoading] = useState(false);
    
    const [accessibilityStatus, setAccessibilityStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
    const [accessibilityLoading, setAccessibilityLoading] = useState(false);
    const [accessibilityAccessRequested, setAccessibilityAccessRequested] = useState(false);
    const [fnListenerStatus, setFnListenerStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
    const [fnListenerMessage, setFnListenerMessage] = useState('');
    const [fnListenerLoading, setFnListenerLoading] = useState(false);
    const [inputMonitoringLoading, setInputMonitoringLoading] = useState(false);
    const [inputMonitoringAccessRequested, setInputMonitoringAccessRequested] = useState(false);

    const [screenStatus, setScreenStatus] = useState<'unknown' | 'granted' | 'denied' | 'not-determined'>('unknown');
    const [screenLoading, setScreenLoading] = useState(false);
    const [screenAccessRequested, setScreenAccessRequested] = useState(false);

    const [enableMeetings, setEnableMeetings] = useState(settings.meetingPromptEnabled === true);
    const [meetingsStatus, setMeetingsStatus] = useState<'unknown' | 'granted' | 'denied'>(
        settings.meetingPromptEnabled === true ? 'granted' : 'unknown',
    );
    const [meetingsLoading, setMeetingsLoading] = useState(false);

    const [keychainStatus, setKeychainStatus] = useState<'unknown' | 'primed' | 'denied'>('unknown');
    const [keychainLoading, setKeychainLoading] = useState(false);

    // General submission state
    const [isSubmitting, setIsSubmitting] = useState(false);

    // The on-device speech model starts preparing when the app first opens.
    const { localSttStatus, isLocalSttRefreshing, refreshLocalSttStatus } = useLocalSpeechStatus(true);

    const applyFnListenerResult = useCallback((result: any) => {
        const status = String(result?.status || 'unknown').toLowerCase();
        if (status === 'granted') setFnListenerStatus('granted');
        else if (status === 'denied' || status === 'restricted') setFnListenerStatus('denied');
        else setFnListenerStatus('unknown');
        setFnListenerMessage(typeof result?.message === 'string' ? result.message : '');
        return status;
    }, []);

    const refreshFnListenerAccess = useCallback(async (showLoading = false) => {
        if (showLoading) setFnListenerLoading(true);
        try {
            const result = await ipcRenderer.invoke('fn-listener:get-access-status');
            return applyFnListenerResult(result);
        } catch (error) {
            console.error('Failed checking Fn/Globe listener access:', error);
            setFnListenerStatus('unknown');
            setFnListenerMessage('');
            return 'unknown';
        } finally {
            if (showLoading) setFnListenerLoading(false);
        }
    }, [applyFnListenerResult]);

    // Listen for auth state updates (when user logs in from browser)
    useEffect(() => {
        const handleAuthStateUpdate = (_event: any, latest: AuthState) => {
            setLocalAuthState(prev => ({ ...prev, ...(latest || {}) }));
            if (latest?.isLoggedIn) {
                setAccountChoice('login');
            }
        };
        ipcRenderer.on('auth-state-updated', handleAuthStateUpdate);
        return () => {
            ipcRenderer.removeListener('auth-state-updated', handleAuthStateUpdate);
        };
    }, []);

    useEffect(() => {
        if (settings.meetingPromptEnabled === true) {
            setEnableMeetings(true);
            setMeetingsStatus('granted');
        }
    }, [settings.meetingPromptEnabled]);

    // Polling effect for permissions check
    useEffect(() => {
        let timer: NodeJS.Timeout;
        
        const checkPermissions = async () => {
            let latestAccessibilityStatus: 'unknown' | 'granted' | 'denied' = 'unknown';
            let latestFnListenerStatus: 'unknown' | 'granted' | 'denied' = fnListenerStatus;

            // Check Microphone status
            try {
                const result = await ipcRenderer.invoke('microphone:get-access-status');
                const status = String(result?.status || 'unknown').toLowerCase();
                if (status === 'granted') setMicStatus('granted');
                else if (status === 'denied' || status === 'restricted') setMicStatus('denied');
                else if (status === 'not-determined') setMicStatus('not-determined');
                else setMicStatus('unknown');
            } catch (e) {
                console.error('Failed checking mic permission:', e);
            }

            // Check Accessibility status
            try {
                const result = await ipcRenderer.invoke('accessibility:get-access-status');
                const status = String(result?.status || 'unknown').toLowerCase();
                if (status === 'granted') latestAccessibilityStatus = 'granted';
                else if (status === 'denied') latestAccessibilityStatus = 'denied';
                else latestAccessibilityStatus = 'unknown';
                setAccessibilityStatus(latestAccessibilityStatus);
            } catch (e) {
                console.error('Failed checking accessibility permission:', e);
                latestAccessibilityStatus = 'unknown';
            }

            // Check whether the Fn/Globe event listener actually works. Accessibility often
            // grants this path even when macOS Input Monitoring preflight still reports denied.
            if (latestAccessibilityStatus === 'granted') {
                if (fnListenerStatus !== 'granted') {
                    const refreshedStatus = await refreshFnListenerAccess(false);
                    latestFnListenerStatus = refreshedStatus === 'granted'
                        ? 'granted'
                        : refreshedStatus === 'denied' || refreshedStatus === 'restricted'
                            ? 'denied'
                            : 'unknown';
                }
            } else {
                setFnListenerStatus('unknown');
                setFnListenerMessage('');
                latestFnListenerStatus = 'unknown';
            }

            // Check System Audio Recording status without running the native probe.
            // The probe can trigger macOS permission UI and must remain user-initiated.
            if (latestAccessibilityStatus === 'granted' && latestFnListenerStatus === 'granted') {
                try {
                    const result = await ipcRenderer.invoke('screen:get-access-status');
                    const status = String(result?.status || 'unknown').toLowerCase();
                    if (status === 'granted') setScreenStatus('granted');
                    else if (status === 'denied' || status === 'restricted') setScreenStatus('denied');
                    else if (status === 'not-determined') setScreenStatus('not-determined');
                    else setScreenStatus('unknown');
                } catch (e) {
                    console.error('Failed checking system audio recording permission:', e);
                }
            }

            // Check Keychain secure storage status
            try {
                const result = await ipcRenderer.invoke('byok:get-secure-storage-status');
                if (result?.status === 'success' && result?.secureStoragePrimed === true) {
                    setKeychainStatus('primed');
                } else if (result?.secureStorageAvailable === false) {
                    setKeychainStatus('denied');
                }
            } catch (e) {
                console.error('Failed checking keychain permission:', e);
            }

            // Meeting detection is optional and its permission check can itself prompt macOS.
            // Only request it when the user enables that permission step.
        };

        checkPermissions();

        if (step === 'permissions') {
            timer = setInterval(checkPermissions, 1000);
        }

        return () => {
            if (timer) clearInterval(timer);
        };
    }, [step, refreshFnListenerAccess, fnListenerStatus]);

    // Move to the first permission still needed whenever one changes. It runs
    // only on a status change, so clicking an earlier, allowed row to see its
    // illustration stays put. When the user has just allowed one, its "allowed"
    // illustration stays up for a moment first; permissions that were already
    // allowed when the screen loaded move on at once.
    const previousPermissionStates = useRef<Record<'mic' | 'accessibility' | 'screen', PermissionProgress> | null>(null);
    useEffect(() => {
        if (step !== 'permissions') {
            previousPermissionStates.current = null;
            return undefined;
        }
        const current = {
            mic: permissionProgress(micStatus),
            accessibility: accessibilityStatus === 'granted' && fnListenerStatus === 'granted'
                ? 'granted' as const
                : accessibilityStatus === 'unknown' || fnListenerStatus === 'unknown' ? 'unknown' as const : 'pending' as const,
            screen: permissionProgress(screenStatus),
        };
        const previous = previousPermissionStates.current;
        previousPermissionStates.current = current;

        const next: PermissionSubStep = current.mic !== 'granted'
            ? 'mic'
            : current.accessibility !== 'granted'
                ? 'accessibility'
                : current.screen !== 'granted'
                    ? 'screen'
                    : 'keychain';
        const justAllowed = previous !== null && (['mic', 'accessibility', 'screen'] as const).some(
            (key) => previous[key] === 'pending' && current[key] === 'granted',
        );
        if (!justAllowed) {
            setActiveSubStep(next);
            return undefined;
        }
        const timer = window.setTimeout(() => setActiveSubStep(next), ALLOWED_STATE_PAUSE_MS);
        return () => window.clearTimeout(timer);
    }, [step, micStatus, accessibilityStatus, fnListenerStatus, screenStatus]);

    // Request mic access
    const requestMicAccess = async () => {
        setMicLoading(true);
        try {
            // Invoke main process native request directly to avoid Chromium audio device hangs
            const result = await ipcRenderer.invoke('microphone:request-access');
            const status = String(result?.status || 'unknown').toLowerCase();
            if (status === 'granted' || result?.granted === true) {
                setMicStatus('granted');
            } else {
                setMicStatus('denied');
                // Open macOS System Preferences immediately if blocked
                await ipcRenderer.invoke('microphone:open-settings');
            }
        } catch (error) {
            console.error('Failed to request mic access via IPC:', error);
            setMicStatus('denied');
            await ipcRenderer.invoke('microphone:open-settings');
        } finally {
            setMicLoading(false);
        }
    };

    // Request Accessibility permission
    const requestAccessibilityAccess = async () => {
        setAccessibilityAccessRequested(true);
        setAccessibilityLoading(true);
        try {
            const result = await ipcRenderer.invoke('accessibility:request-access');
            const status = String(result?.status || 'unknown').toLowerCase();
            if (status === 'granted') {
                setAccessibilityStatus('granted');
            } else if (status === 'denied' || status === 'restricted') {
                setAccessibilityStatus('denied');
            } else {
                setAccessibilityStatus('unknown');
            }
        } catch (error) {
            console.error('Failed to request accessibility access:', error);
            setAccessibilityStatus('denied');
        } finally {
            setAccessibilityLoading(false);
        }
    };

    const requestInputMonitoringAccess = async () => {
        setInputMonitoringAccessRequested(true);
        setInputMonitoringLoading(true);
        try {
            await ipcRenderer.invoke('input-monitoring:request-access');
            const listenerStatus = await refreshFnListenerAccess(false);
            if (listenerStatus === 'granted') {
                setFnListenerStatus('granted');
            } else {
                setFnListenerStatus('denied');
            }
        } catch (error) {
            console.error('Failed to request input monitoring access:', error);
            setFnListenerStatus('denied');
        } finally {
            setInputMonitoringLoading(false);
        }
    };

    // Request System Audio Recording permission
    const requestScreenAccess = async () => {
        setScreenAccessRequested(true);
        setScreenLoading(true);
        try {
            const result = await ipcRenderer.invoke('screen:request-access');
            const status = String(result?.status || 'unknown').toLowerCase();
            if (status === 'granted') {
                setScreenStatus('granted');
            } else if (status === 'denied' || status === 'restricted') {
                setScreenStatus('denied');
            } else if (status === 'not-determined') {
                setScreenStatus('not-determined');
            } else {
                setScreenStatus('unknown');
            }
        } catch (error) {
            console.error('Failed to request system audio recording access:', error);
            setScreenStatus('denied');
        } finally {
            setScreenLoading(false);
        }
    };

    const primeKeychain = useCallback(async () => {
        setKeychainLoading(true);
        try {
            const result = await ipcRenderer.invoke('byok:prime-secure-storage');
            setKeychainStatus(result?.status === 'success' ? 'primed' : 'denied');
        } catch (error) {
            console.error('Failed to check secure storage:', error);
            setKeychainStatus('denied');
        } finally {
            setKeychainLoading(false);
        }
    }, []);

    useEffect(() => {
        // Once the three macOS permissions are in, check the Keychain on its own,
        // whichever row is selected.
        const macPermissionsAllowed = micStatus === 'granted'
            && accessibilityStatus === 'granted'
            && fnListenerStatus === 'granted'
            && screenStatus === 'granted';
        if (step !== 'permissions' || !macPermissionsAllowed || keychainStatus !== 'unknown' || keychainLoading) return;
        void primeKeychain();
    }, [accessibilityStatus, fnListenerStatus, keychainLoading, keychainStatus, micStatus, primeKeychain, screenStatus, step]);

    // Check that meeting detection can run (it needs no macOS permission)
    const requestMeetingsAccess = async () => {
        setMeetingsLoading(true);
        try {
            const result = await ipcRenderer.invoke('meeting-prompt:request-permissions');
            if (result?.status === 'success' || result?.canEnable === true) {
                setMeetingsStatus('granted');
                setEnableMeetings(true);
                await updateSettings({
                    meetingPromptEnabled: true,
                    meetingPromptConsentGranted: true,
                });
            } else {
                setMeetingsStatus('denied');
                setEnableMeetings(false);
            }
        } catch (error) {
            console.error('Failed to enable meeting detection:', error);
            setMeetingsStatus('denied');
            setEnableMeetings(false);
        } finally {
            setMeetingsLoading(false);
        }
    };

    // Authentication helpers
    const openBrowserAuth = () => {
        try {
            ipcRenderer.send('open-login-flow');
        } catch (error: any) {
            console.error('Failed to open browser auth:', error);
        }
    };

    const buildSetupSettingsPatch = () => {
        const finalShortcuts = {
            dictationHoldPreset: 'fn_hold',
            dictationHandsFreePreset: 'fn_space_toggle',
            quickNotePreset: 'ctrl_n',
            recordModePreset: 'ctrl_r',
        };

        const finalMode = accountChoice === 'login' && localAuthState.isLoggedIn ? 'pro' : 'local';

        return {
            mode: finalMode,
            shortcuts: finalShortcuts,
            meetingPromptEnabled: enableMeetings,
            meetingPromptConsentGranted: enableMeetings,
        };
    };

    // Save setup choices before the hands-on tutorial so shortcuts are active.
    const saveSetupAndStartTutorial = async () => {
        if (!accountChoice || (accountChoice === 'login' && !localAuthState.isLoggedIn)) return;
        setIsSubmitting(true);
        try {
            await updateSettings({
                ...buildSetupSettingsPatch(),
                onboardingCompleted: false,
            });
            setStep('tutorial');
        } catch (error) {
            console.error('Failed to save onboarding settings:', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const finishOnboarding = async () => {
        setIsSubmitting(true);
        try {
            await updateSettings({
                onboardingCompleted: true,
            });
            onComplete();
        } catch (error) {
            console.error('Failed to save onboarding settings:', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    // Calculate progress percentage
    const stepProgress = step === 'welcome'
        ? 0
        : step === 'permissions'
            ? 25
            : step === 'account'
                ? 50
                : 75 + (tutorialProgress * 25);
    const shortcutsReady = accessibilityStatus === 'granted' && fnListenerStatus === 'granted';
    const permissionsBeforeSystemAudioReady = micStatus === 'granted' && shortcutsReady;
    const permissionsBeforeKeychainReady = permissionsBeforeSystemAudioReady && screenStatus === 'granted';
    const requiredPermissionsReady = permissionsBeforeKeychainReady && keychainStatus === 'primed';
    const stepIndex = ONBOARDING_STEPS.findIndex((item) => item.id === step);

    const toggleMeetings = (checked: boolean) => {
        setEnableMeetings(checked);
        if (checked) {
            if (meetingsStatus !== 'granted') {
                void requestMeetingsAccess();
            } else {
                void updateSettings({
                    meetingPromptEnabled: true,
                    meetingPromptConsentGranted: true,
                });
            }
        } else {
            void updateSettings({
                meetingPromptEnabled: false,
                meetingPromptConsentGranted: false,
            });
        }
    };

    const renderPermissionScene = () => {
        // One tone for every permission: the illustrations show what macOS will display.
        if (activeSubStep === 'mic') {
            return { tone: 'green' as const, label: 'The macOS prompt asking to let Escribolt use the microphone, with Allow to click', node: <MicrophoneScene granted={micStatus === 'granted'} /> };
        }
        if (activeSubStep === 'accessibility') {
            return { tone: 'green' as const, label: 'System Settings, Privacy and Security, Accessibility, with the Escribolt switch to turn on', node: <ShortcutsScene granted={shortcutsReady} /> };
        }
        return { tone: 'green' as const, label: 'System Settings, Screen and System Audio Recording, System Audio Recording Only, with the Escribolt switch to turn on', node: <SystemAudioScene granted={screenStatus === 'granted'} /> };
    };

    const scene = step === 'welcome'
        ? { tone: 'green' as const, label: 'Holding fn and speaking writes text into any app', node: <WelcomeScene /> }
        : step === 'account'
            ? { tone: 'green' as const, label: 'Speech runs on your Mac or in Escribolt Cloud', node: <AccountScene choice={accountChoice} /> }
            : renderPermissionScene();
    const sceneKey = step === 'permissions' ? `permissions-${activeSubStep}` : step;

    return (
        <div className="es-ob h-full w-full flex flex-col es-general-background overflow-hidden">
            {/* Title bar: draggable, with the setup progress in the middle */}
            <div className="h-11 es-ob-topbar flex items-center justify-center px-6 draggable select-none shrink-0">
                {/* The segments stay centered; the label hangs off to their right so its length never moves them. */}
                <div className="relative flex items-center no-drag">
                    <ol className="flex items-center gap-1.5" aria-label="Setup progress">
                        {ONBOARDING_STEPS.map((item, index) => (
                            <li
                                key={item.id}
                                className="es-ob-stepbar-segment"
                                data-state={index < stepIndex ? 'done' : index === stepIndex ? 'current' : 'todo'}
                                aria-current={index === stepIndex ? 'step' : undefined}
                            >
                                <span className="sr-only">{item.label}</span>
                            </li>
                        ))}
                    </ol>
                    <span className="absolute left-full ml-3 whitespace-nowrap text-xs font-medium es-ob-muted">
                        Step {stepIndex + 1} of {ONBOARDING_STEPS.length} · {ONBOARDING_STEPS[stepIndex].label}
                    </span>
                </div>
            </div>

            {/* Hidden progress element for test suite */}
            <div className="sr-only es-onboarding-progress-fill" style={{ width: `${stepProgress}%` }} />

            {step === 'tutorial' ? (
                <OnboardingTutorial
                    notes={notes}
                    recordings={recordings}
                    recordModeStatus={recordModeStatus}
                    recordModeError={recordModeError}
                    onBack={() => setStep('account')}
                    onComplete={() => void finishOnboarding()}
                    onProgressChange={setTutorialProgress}
                    meetingDetection={{
                        enabled: enableMeetings,
                        busy: meetingsLoading,
                        unavailable: meetingsStatus === 'denied',
                        onChange: toggleMeetings,
                    }}
                />
            ) : (
                <div className="flex-1 min-h-0 flex">
                    {/* Left: what to do */}
                    <div className="flex-1 min-w-0 overflow-y-auto">
                        <div className="mx-auto flex min-h-full w-full max-w-[500px] flex-col px-10 py-10">
                            <div className="flex-1">
                                {step === 'welcome' ? (
                                    <WelcomeContent onStart={() => setStep('permissions')} />
                                ) : step === 'permissions' ? (
                                    <>
                                        <h1 className="es-ob-title">Allow access</h1>
                                        <p className="es-ob-lead mt-3">
                                            Escribolt needs three macOS permissions to hear you and type for you. You can change them later in System Settings.
                                        </p>

                                        <div className="mt-8">
                                            <PermissionRow
                                                icon={Mic}
                                                title="Microphone"
                                                description="Hears you only while you hold the shortcut or record."
                                                state={micStatus === 'granted' ? 'done' : 'current'}
                                                selected={activeSubStep === 'mic'}
                                                onSelect={() => setActiveSubStep('mic')}
                                            >
                                                {micStatus !== 'granted' ? (
                                                    <>
                                                        {micStatus === 'denied' ? (
                                                            <PermissionNote tone="danger">
                                                                macOS blocked microphone access. Open System Settings and turn on Escribolt under Microphone.
                                                            </PermissionNote>
                                                        ) : null}
                                                        {micStatus === 'denied' ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => ipcRenderer.invoke('microphone:open-settings')}
                                                                className="es-ob-button es-ob-button-primary es-ob-button-sm"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={micLoading}
                                                                onClick={() => void requestMicAccess()}
                                                                className="es-ob-button es-ob-button-primary es-ob-button-sm"
                                                            >
                                                                {micLoading ? 'Asking macOS…' : 'Allow'}
                                                            </button>
                                                        )}
                                                    </>
                                                ) : null}
                                            </PermissionRow>

                                            <PermissionRow
                                                icon={Keyboard}
                                                title="Shortcuts and pasting"
                                                description="Lets fn start dictation in any app and pastes the text where you type. Uses Accessibility."
                                                state={shortcutsReady ? 'done' : micStatus === 'granted' ? 'current' : 'locked'}
                                                selected={activeSubStep === 'accessibility'}
                                                onSelect={() => setActiveSubStep('accessibility')}
                                            >
                                                {!shortcutsReady ? (
                                                    <>
                                                        {accessibilityStatus === 'granted' && fnListenerStatus !== 'granted' ? (
                                                            <PermissionNote>
                                                                The fn key isn't reaching Escribolt yet. Some Macs also need Input Monitoring.
                                                                {fnListenerMessage ? ` ${fnListenerMessage}` : ''}
                                                            </PermissionNote>
                                                        ) : null}
                                                        {accessibilityStatus !== 'granted' ? (
                                                            <button
                                                                type="button"
                                                                disabled={accessibilityLoading}
                                                                onClick={() => void requestAccessibilityAccess()}
                                                                className="es-ob-button es-ob-button-primary es-ob-button-sm"
                                                            >
                                                                {accessibilityLoading ? 'Asking macOS…' : 'Allow Accessibility'}
                                                            </button>
                                                        ) : null}
                                                        {accessibilityStatus === 'denied' && accessibilityAccessRequested ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => ipcRenderer.invoke('accessibility:open-settings')}
                                                                className="es-ob-button es-ob-button-secondary es-ob-button-sm"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        ) : null}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus === 'denied' ? (
                                                            <button
                                                                type="button"
                                                                disabled={inputMonitoringLoading}
                                                                onClick={() => void requestInputMonitoringAccess()}
                                                                className="es-ob-button es-ob-button-primary es-ob-button-sm"
                                                            >
                                                                {inputMonitoringLoading ? 'Asking macOS…' : 'Allow Input Monitoring'}
                                                            </button>
                                                        ) : null}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus !== 'granted' ? (
                                                            <button
                                                                type="button"
                                                                disabled={fnListenerLoading}
                                                                onClick={() => void refreshFnListenerAccess(true)}
                                                                className="es-ob-button es-ob-button-secondary es-ob-button-sm"
                                                            >
                                                                {fnListenerLoading ? 'Checking…' : 'Check again'}
                                                            </button>
                                                        ) : null}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus === 'denied' && inputMonitoringAccessRequested ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => ipcRenderer.invoke('input-monitoring:open-settings')}
                                                                className="es-ob-button es-ob-button-secondary es-ob-button-sm"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        ) : null}
                                                    </>
                                                ) : null}
                                            </PermissionRow>

                                            <PermissionRow
                                                icon={Volume2}
                                                title="System audio"
                                                description="Captures the other side of your calls. Audio only, never your screen."
                                                state={screenStatus === 'granted' ? 'done' : permissionsBeforeSystemAudioReady ? 'current' : 'locked'}
                                                selected={activeSubStep === 'screen'}
                                                onSelect={() => setActiveSubStep('screen')}
                                            >
                                                {screenStatus !== 'granted' ? (
                                                    <>
                                                        <PermissionNote>
                                                            In System Settings, turn on Escribolt under System Audio Recording Only. Some macOS versions call it Screen and System Audio Recording.
                                                        </PermissionNote>
                                                        <button
                                                            type="button"
                                                            disabled={screenLoading}
                                                            onClick={() => void requestScreenAccess()}
                                                            className="es-ob-button es-ob-button-primary es-ob-button-sm"
                                                        >
                                                            {screenLoading ? 'Asking macOS…' : screenStatus === 'denied' ? 'Request access' : 'Allow'}
                                                        </button>
                                                        {screenStatus === 'denied' && screenAccessRequested ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => ipcRenderer.invoke('screen:open-settings')}
                                                                className="es-ob-button es-ob-button-secondary es-ob-button-sm"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        ) : null}
                                                    </>
                                                ) : null}
                                            </PermissionRow>
                                        </div>

                                        {/* The Keychain check runs on its own and passes silently; it only shows if it fails. */}
                                        {permissionsBeforeKeychainReady && keychainStatus === 'denied' ? (
                                            <div className="mt-4 es-ob-card px-4 py-3" role="alert">
                                                <p className="text-xs es-ob-danger-text leading-relaxed">
                                                    Escribolt couldn't confirm it can store your sign-in and API keys securely in the Keychain.
                                                </p>
                                                <button
                                                    type="button"
                                                    disabled={keychainLoading}
                                                    onClick={() => void primeKeychain()}
                                                    className="es-ob-button es-ob-button-secondary es-ob-button-sm mt-2"
                                                >
                                                    {keychainLoading ? 'Checking…' : 'Retry security check'}
                                                </button>
                                            </div>
                                        ) : null}
                                    </>
                                ) : (
                                    <>
                                        <h1 className="es-ob-title">Choose where Escribolt runs</h1>
                                        <p className="es-ob-lead mt-3">
                                            Speech and AI can run on this Mac with your own keys, or in Escribolt Cloud. You can switch later in Settings.
                                        </p>

                                        <div className="mt-8 space-y-3" role="radiogroup" aria-label="Where Escribolt runs">
                                            <AccountOption
                                                icon={Cloud}
                                                title="Use Escribolt Cloud"
                                                badge="Free starter credits"
                                                description="Faster transcription, AI summaries and questions, and sync across devices. No card needed; upgrade when you choose."
                                                checked={accountChoice === 'login'}
                                                onSelect={() => setAccountChoice('login')}
                                            />
                                            <AccountOption
                                                icon={HardDrive}
                                                title="Keep it on this Mac"
                                                badge="Local and BYOK"
                                                description="Everything is stored on your Mac. Dictation runs offline; AI uses your own API keys."
                                                checked={accountChoice === 'local'}
                                                onSelect={() => setAccountChoice('local')}
                                            />
                                        </div>

                                        {accountChoice === 'login' ? (
                                            <div className="mt-4" aria-live="polite">
                                                {localAuthState.isLoggedIn ? (
                                                    <span className="es-ob-chip es-ob-chip-success">
                                                        <CheckCircle2 size={13} /> Signed in
                                                    </span>
                                                ) : (
                                                    <p className="text-xs es-ob-muted leading-relaxed">
                                                        Sign in opens your browser. You never type a password into the app.
                                                    </p>
                                                )}
                                            </div>
                                        ) : null}
                                    </>
                                )}
                            </div>

                            {/* Footer: the step's actions */}
                            <div className="mt-10">
                                {step === 'permissions' ? (
                                    <StepActions
                                        onBack={() => setStep('welcome')}
                                        primary={(
                                            <button
                                                type="button"
                                                disabled={!requiredPermissionsReady}
                                                onClick={() => setStep('account')}
                                                className="es-ob-button es-ob-button-primary"
                                            >
                                                Continue <ChevronRight size={15} />
                                            </button>
                                        )}
                                    />
                                ) : step === 'account' ? (
                                    <StepActions
                                        onBack={() => setStep('permissions')}
                                        primary={(
                                            <button
                                                type="button"
                                                disabled={isSubmitting || !accountChoice}
                                                onClick={() => {
                                                    if (accountChoice === 'login' && !localAuthState.isLoggedIn) {
                                                        openBrowserAuth();
                                                        return;
                                                    }
                                                    void saveSetupAndStartTutorial();
                                                }}
                                                className="es-ob-button es-ob-button-primary"
                                            >
                                                {isSubmitting
                                                    ? 'Saving…'
                                                    : accountChoice === 'login' && !localAuthState.isLoggedIn
                                                        ? 'Sign in'
                                                        : 'Continue'} <ChevronRight size={15} />
                                            </button>
                                        )}
                                    />
                                ) : null}
                            </div>
                        </div>
                    </div>

                    {/* Right: an illustration of what this step enables */}
                    <SceneFrame
                        tone={scene.tone}
                        label={scene.label}
                        sceneKey={sceneKey}
                        className="hidden md:flex w-[46%] max-w-[640px] shrink-0 p-8 border-l es-global-separator"
                    >
                        {scene.node}
                    </SceneFrame>
                </div>
            )}

            {/* The speech model downloads in the background from the first open; its progress floats in the corner. */}
            <ModelStatusPanel
                status={localSttStatus}
                retrying={isLocalSttRefreshing}
                onRetry={() => void refreshLocalSttStatus(true)}
            />
        </div>
    );
}

const ONBOARDING_STEPS: Array<{ id: OnboardingStep; label: string }> = [
    { id: 'welcome', label: 'Welcome' },
    { id: 'permissions', label: 'Permissions' },
    { id: 'account', label: 'Account' },
    { id: 'tutorial', label: 'Try it' },
];

function WelcomeContent({ onStart }: { onStart: () => void }) {
    const items = [
        { icon: Mic, title: 'Allow access', text: 'Microphone, shortcuts, and system audio.' },
        { icon: Cloud, title: 'Choose where it runs', text: 'On this Mac or in Escribolt Cloud.' },
        { icon: Sparkles, title: 'Try it', text: 'Dictate, record, and take a note in three short tasks.' },
    ];
    return (
        <>
            <h1 className="es-ob-title">Welcome to Escribolt</h1>
            <p className="es-ob-lead mt-3">
                Hold a key, speak, and Escribolt writes it into any app. It also records meetings and keeps quick notes, all from your Mac.
            </p>

            <div className="mt-8">
                <div className="es-ob-kicker">Setup takes about three minutes</div>
                <ol className="mt-3">
                    {items.map((item, index) => (
                        <li key={item.title} className="es-ob-row flex items-start gap-3 py-3.5">
                            <div className="es-ob-status-dot" aria-hidden="true">
                                <span className="text-xs font-semibold">{index + 1}</span>
                            </div>
                            <div className="min-w-0">
                                <div className="text-sm font-semibold es-ob-text">{item.title}</div>
                                <div className="mt-0.5 text-xs leading-relaxed es-ob-muted">{item.text}</div>
                            </div>
                        </li>
                    ))}
                </ol>
            </div>

            <div className="mt-8 flex items-center gap-4">
                <button type="button" onClick={onStart} className="es-ob-button es-ob-button-primary">
                    Get started <ChevronRight size={15} />
                </button>
                <a
                    href="https://docs.escribolt.com"
                    rel="noreferrer"
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        void openExternal('https://docs.escribolt.com/');
                    }}
                    className="es-ob-focus text-sm es-ob-muted underline underline-offset-2 hover:opacity-80"
                >
                    Learn more about Escribolt
                </a>
            </div>
        </>
    );
}

function StepActions({ onBack, primary }: { onBack: () => void; primary: React.ReactNode }) {
    return (
        <div className="flex items-center justify-between border-t es-global-separator pt-5">
            <button type="button" onClick={onBack} className="es-ob-button es-ob-button-ghost">
                <ArrowLeft size={15} /> Back
            </button>
            {primary}
        </div>
    );
}

type PermissionRowState = 'done' | 'current' | 'locked';

interface PermissionRowProps {
    icon: LucideIcon;
    title: string;
    description: string;
    state: PermissionRowState;
    /** The row whose illustration is showing. */
    selected: boolean;
    onSelect: () => void;
    /** Actions and guidance, shown while the permission is still needed. */
    children?: React.ReactNode;
}

function PermissionRow({ icon: IconComponent, title, description, state, selected, onSelect, children }: PermissionRowProps) {
    const locked = state === 'locked';
    const chip = state === 'done'
        ? <span className="es-ob-chip es-ob-chip-success"><Check size={12} strokeWidth={3} /> Allowed</span>
        : state === 'locked'
            ? <span className="es-ob-chip es-ob-chip-neutral">Up next</span>
            : <span className="es-ob-chip es-ob-chip-warning">Required</span>;
    const showDetails = state === 'current' && React.Children.toArray(children).some(Boolean);

    return (
        <div className={`es-ob-row py-4 transition-opacity ${locked ? 'opacity-45' : ''}`}>
            <div className="flex items-center gap-3">
                <button
                    type="button"
                    disabled={locked}
                    onClick={onSelect}
                    aria-pressed={selected}
                    className="es-ob-focus flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left disabled:cursor-default"
                >
                    <span className="es-ob-status-dot" data-state={state === 'done' ? 'done' : selected && !locked ? 'current' : undefined} aria-hidden="true">
                        {state === 'done' ? <Check size={15} strokeWidth={3} /> : <IconComponent size={15} />}
                    </span>
                    <span className="min-w-0">
                        <span className="block text-sm font-semibold es-ob-text">{title}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed es-ob-muted">{description}</span>
                    </span>
                </button>
                <div className="shrink-0">{chip}</div>
            </div>
            {showDetails ? (
                <div className="mt-3 ml-11 flex flex-wrap items-center gap-2">{children}</div>
            ) : null}
        </div>
    );
}

function PermissionNote({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'danger' }) {
    return (
        <p className={`w-full text-xs leading-relaxed ${tone === 'danger' ? 'es-ob-danger-text' : 'es-ob-muted'}`}>
            {children}
        </p>
    );
}

interface AccountOptionProps {
    icon: LucideIcon;
    title: string;
    badge: string;
    description: string;
    checked: boolean;
    onSelect: () => void;
}

function AccountOption({ icon: IconComponent, title, badge, description, checked, onSelect }: AccountOptionProps) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={onSelect}
            className="es-ob-option es-ob-focus flex w-full items-start gap-3.5 p-4 text-left"
        >
            <span className="es-ob-status-dot" data-state={checked ? 'done' : undefined} aria-hidden="true">
                <IconComponent size={15} />
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold es-ob-text">{title}</span>
                    <span className="es-ob-chip es-ob-chip-neutral">{badge}</span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed es-ob-muted">{description}</span>
            </span>
        </button>
    );
}
