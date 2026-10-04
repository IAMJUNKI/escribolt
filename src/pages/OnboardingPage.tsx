import React, { useState, useEffect, useCallback } from 'react';
import { 
    Mic, 
    Accessibility, 
    CheckCircle2, 
    ChevronRight, 
    ArrowLeft,
    Monitor,
    Check,
    Cloud,
    Lock,
    Volume2
} from 'lucide-react';
import type { UiSettings, AuthState, Note, RecordingItem, RecordModeStatus } from '../types';
import OnboardingTutorial from './OnboardingTutorial';
import OnboardingStepLayout from './OnboardingStepLayout';
import { ipcRenderer, openExternal } from '../electronBridge';

const PERMISSION_ILLUSTRATION_BASE_URL = `${process.env.PUBLIC_URL || ''}/onboarding-permissions`;

export interface OnboardingPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    onComplete: () => void;
    authState: AuthState;
    notes: Note[];
    recordings: RecordingItem[];
    recordModeStatus: RecordModeStatus;
}

type OnboardingStep = 'welcome' | 'permissions' | 'account' | 'tutorial';
type PermissionSubStep = 'mic' | 'accessibility' | 'screen' | 'keychain' | 'meetings';

export default function OnboardingPage({
    settings,
    updateSettings,
    onComplete,
    authState,
    notes,
    recordings,
    recordModeStatus,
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

    // Auto-advance sub-steps as they get completed
    useEffect(() => {
        if (step === 'permissions') {
            if (micStatus === 'granted' && activeSubStep === 'mic') {
                setActiveSubStep('accessibility');
            } else if (micStatus === 'granted' && accessibilityStatus === 'granted' && fnListenerStatus === 'granted' && activeSubStep === 'accessibility') {
                setActiveSubStep('screen');
            } else if (micStatus === 'granted' && accessibilityStatus === 'granted' && fnListenerStatus === 'granted' && screenStatus === 'granted' && activeSubStep === 'screen') {
                setActiveSubStep('keychain');
            } else if (micStatus === 'granted' && accessibilityStatus === 'granted' && fnListenerStatus === 'granted' && screenStatus === 'granted' && keychainStatus === 'primed' && activeSubStep === 'keychain') {
                setActiveSubStep('meetings');
            }
        }
    }, [step, micStatus, accessibilityStatus, fnListenerStatus, screenStatus, keychainStatus, activeSubStep]);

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
        if (step !== 'permissions' || activeSubStep !== 'keychain' || keychainStatus !== 'unknown' || keychainLoading) return;
        void primeKeychain();
    }, [activeSubStep, keychainLoading, keychainStatus, primeKeychain, step]);

    // Request Meeting prompt (Automation) permissions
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
                await ipcRenderer.invoke('meeting-prompt:open-permission-settings');
            }
        } catch (error) {
            console.error('Failed to request meeting permissions:', error);
            setMeetingsStatus('denied');
            setEnableMeetings(false);
            await ipcRenderer.invoke('meeting-prompt:open-permission-settings');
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

    // Helper to determine the active permission illustration on the right panel
    const renderActiveIllustration = () => {
        if (activeSubStep === 'mic') {
            return (
                <PermissionIllustrationImage
                    src={`${PERMISSION_ILLUSTRATION_BASE_URL}/1.png`}
                    alt="Microphone access"
                    fallback={<MicrophoneSVG status={micStatus} />}
                />
            );
        }
        if (activeSubStep === 'accessibility') {
            return (
                <PermissionIllustrationImage
                    src={`${PERMISSION_ILLUSTRATION_BASE_URL}/2.png`}
                    alt="Shortcuts and pasting access"
                    fallback={<ShortcutsSVG status={accessibilityStatus} />}
                />
            );
        }
        if (activeSubStep === 'screen') {
            return (
                <PermissionIllustrationImage
                    src={`${PERMISSION_ILLUSTRATION_BASE_URL}/3.png`}
                    alt="System audio recording access"
                    fallback={<SystemAudioSVG status={screenStatus} />}
                />
            );
        }
        if (activeSubStep === 'keychain') {
            return (
                <PermissionIllustrationImage
                    src={`${PERMISSION_ILLUSTRATION_BASE_URL}/4.png`}
                    alt="Secure keychain storage"
                    fallback={<KeychainSVG status={keychainStatus} />}
                />
            );
        }
        return (
            <PermissionIllustrationImage
                src={`${PERMISSION_ILLUSTRATION_BASE_URL}/5.png`}
                alt="Meeting detection"
                fallback={<MeetingsSVG enabled={enableMeetings} />}
            />
        );
    };

    return (
        <div className="h-full w-full flex flex-col es-general-background overflow-hidden relative">
            {/* Peaceful ambient background shapes across all onboarding wizard steps */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
                <div className="absolute -top-40 -left-40 w-[500px] h-[500px] bg-amber-100/20 dark:bg-amber-950/10 rounded-full blur-3xl" />
                <div className="absolute -bottom-40 -right-40 w-[500px] h-[500px] bg-indigo-100/20 dark:bg-indigo-950/10 rounded-full blur-3xl" />
                <svg className="w-full h-full opacity-15 dark:opacity-10" viewBox="0 0 1200 800" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M-100 280 C 300 180, 600 380, 900 200 C 1100 120, 1250 240, 1350 220" stroke="currentColor" className="text-gray-400 dark:text-gray-600" strokeWidth="32" strokeLinecap="round" />
                    <path d="M-100 580 C 250 480, 550 680, 850 500 C 1050 420, 1200 540, 1350 520" stroke="currentColor" className="text-gray-400 dark:text-gray-600" strokeWidth="40" strokeLinecap="round" opacity="0.6" />
                </svg>
            </div>

            <style>{`
                @keyframes esFloat {
                    0%, 100% { transform: translateY(0px); }
                    50% { transform: translateY(-8px); }
                }
                .animate-float {
                    animation: esFloat 3s ease-in-out infinite;
                }
                @keyframes esPulseGlow {
                    0%, 100% { opacity: 0.15; }
                    50% { opacity: 0.35; }
                }
                .animate-pulse-glow {
                    animation: esPulseGlow 2.5s infinite ease-in-out;
                }
            `}</style>

            {/* Topbar Navigation (visible across all onboarding steps) */}
            <div className="h-10 border-b es-global-separator flex items-center justify-between px-6 es-onboarding-topbar draggable select-none shrink-0 z-10">
                {/* Traffic lights spacer */}
                <div className="w-20 shrink-0" />

                {/* Steps indicator */}
                <div className="flex items-center gap-1.5 md:gap-3 text-[10px] md:text-xs font-bold tracking-wider uppercase no-drag">
                    <StepIndicator label="Welcome" active={step === 'welcome'} completed={step !== 'welcome'} />
                    <ChevronRight size={10} className="es-general-secondary-text" />
                    <StepIndicator label="Permissions" active={step === 'permissions'} completed={step === 'account' || step === 'tutorial'} />
                    <ChevronRight size={10} className="es-general-secondary-text" />
                    <StepIndicator label="Account" active={step === 'account'} completed={step === 'tutorial'} />
                    <ChevronRight size={10} className="es-general-secondary-text" />
                    <StepIndicator label="Tutorial" active={step === 'tutorial'} completed={false} />
                </div>

                {/* Right spacer (balance) */}
                <div className="w-20 shrink-0" />
            </div>

            {/* Hidden progress element for test suite */}
            <div className="sr-only es-onboarding-progress-fill" style={{ width: `${stepProgress}%` }} />

            {/* Content Layout */}
            {step === 'tutorial' ? (
                <OnboardingTutorial
                    notes={notes}
                    recordings={recordings}
                    recordModeStatus={recordModeStatus}
                    onBack={() => setStep('account')}
                    onComplete={() => void finishOnboarding()}
                    onProgressChange={setTutorialProgress}
                />
            ) : step === 'welcome' ? (
                /* Welcome: Centered single-panel layout */
                <div className="flex-1 flex items-center justify-center overflow-y-auto p-8 relative z-10">
                    <div className="w-full max-w-lg">
                        <div className="flex flex-col items-center text-center space-y-8">
                            <div className="space-y-3">
                                <h1 className="text-2xl md:text-3xl font-extrabold es-general-text tracking-tight">
                                    Welcome to Escribolt
                                </h1>
                                <p className="text-xs md:text-sm es-general-secondary-text leading-relaxed max-w-md mx-auto">
                                    Escribolt turns your voice into structured writing instantly. Dictate notes, capture meetings, and write faster — all from your Mac.
                                </p>
                            </div>

                            <div className="space-y-2 w-full">
                                <button
                                    type="button"
                                    onClick={() => setStep('permissions')}
                                    className="w-full px-5 py-2.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center gap-1.5 shadow"
                                >
                                    Get Started <ChevronRight size={14} />
                                </button>
                            </div>

                            <a
                                href="https://escribolt.app"
                                rel="noreferrer"
                                onClick={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    void openExternal('https://escribolt.app/');
                                }}
                                className="text-[11px] es-general-secondary-text hover:es-general-text underline transition-colors"
                            >
                                Learn more about Escribolt
                            </a>
                        </div>
                    </div>
                </div>
            ) : step === 'account' ? (
                <OnboardingStepLayout
                    onBack={() => setStep('permissions')}
                    footer={<div className="pointer-events-none" />}
                >
                    <div className="w-full max-w-lg">
                        <div className="space-y-6">
                            <div>
                                <h2 className="text-2xl md:text-3xl font-extrabold es-general-text tracking-tight">
                                    Account & Storage
                                </h2>
                                <p className="text-xs md:text-sm es-general-secondary-text mt-2 leading-relaxed">
                                    Choose how you want to use Escribolt. You can sign in for cloud features or store everything locally on your Mac.
                                </p>
                            </div>

                                <div className="space-y-4">
                                    {/* Cloud Choice */}
                                    <button
                                        type="button"
                                        onClick={() => setAccountChoice('login')}
                                        className={`w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 ${
                                            accountChoice === 'login'
                                                ? 'border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500'
                                                : 'es-global-outline es-general-background es-onboarding-hover'
                                        }`}
                                    >
                                        <div className={`p-2.5 rounded-lg shrink-0 ${accountChoice === 'login' ? 'bg-emerald-500 text-white' : 'border es-global-outline es-general-secondary-text'}`}>
                                            <Cloud size={20} />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex items-center justify-between">
                                                <span className="text-sm font-bold es-general-text">Cloud — Starter access</span>
                                                {accountChoice === 'login' && <Check size={16} className="text-emerald-500" />}
                                            </div>
                                            <p className="text-xs es-general-secondary-text mt-1 leading-relaxed">
                                                Sign in to start limited cloud credits with no card required. Includes faster transcription, AI summaries and queries, and sync across devices; upgrade later when you choose.
                                            </p>
                                        </div>
                                    </button>

                                    {/* Local Choice */}
                                    <button
                                        type="button"
                                        onClick={() => setAccountChoice('local')}
                                        className={`w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 ${
                                            accountChoice === 'local'
                                                ? 'border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500'
                                                : 'es-global-outline es-general-background es-onboarding-hover'
                                        }`}
                                    >
                                        <div className={`p-2.5 rounded-lg shrink-0 ${accountChoice === 'local' ? 'bg-emerald-500 text-white' : 'border es-global-outline es-general-secondary-text'}`}>
                                            <Lock size={20} />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex items-center justify-between">
                                                <span className="text-sm font-bold es-general-text">Local / BYOK</span>
                                                {accountChoice === 'local' && <Check size={16} className="text-emerald-500" />}
                                            </div>
                                            <p className="text-xs es-general-secondary-text mt-1 leading-relaxed">
                                                Store data 100% locally. Use your own API keys for AI processing.
                                            </p>
                                        </div>
                                    </button>

                                    {/* Authorization status / instructions */}
                                    {accountChoice === 'login' && !localAuthState.isLoggedIn && (
                                        <div className="p-3 rounded-xl border es-global-outline bg-gray-500/5">
                                            <div className="text-xs font-bold es-general-text">Sign in to continue with Cloud</div>
                                            <p className="text-[11px] es-general-secondary-text mt-1">Your browser will open for secure authorization. No password is entered in the app.</p>
                                        </div>
                                    )}

                                </div>

                                <div className="flex items-center justify-between w-full pt-4 border-t es-global-separator">
                                    {accountChoice === 'login' && localAuthState.isLoggedIn ? (
                                        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-1.5 rounded-full border border-emerald-200/80 dark:border-emerald-800/80">
                                            <CheckCircle2 size={14} />
                                            Signed in
                                        </div>
                                    ) : null}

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
                                        className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center gap-1.5 shadow disabled:opacity-50 ml-auto"
                                    >
                                        {isSubmitting
                                            ? 'Preparing...'
                                            : accountChoice === 'login' && !localAuthState.isLoggedIn
                                                ? 'Sign in'
                                                : 'Continue'} <ChevronRight size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>
                </OnboardingStepLayout>
            ) : (
                <div className="flex-1 flex flex-row overflow-hidden relative z-10">
                    {/* Left Panel: Configuration Form */}
                    <div className="w-[45%] flex flex-col justify-between p-8 md:p-12 overflow-y-auto border-r es-global-separator bg-transparent z-10">
                        
                        {/* Permissions step (containing sequence of all permissions) */}
                        {step === 'permissions' && (
                            <div className="flex-1 flex flex-col justify-between">
                                <div className="space-y-6">
                                    <div>
                                        <h2 className="text-2xl md:text-3xl font-extrabold es-general-text tracking-tight">
                                            Application Permissions
                                        </h2>
                                        <p className="text-xs md:text-sm es-general-secondary-text mt-2 leading-relaxed">
                                            Please configure application permissions to enable Escribolt's voice capabilities on your Mac.
                                        </p>
                                    </div>

                                    {/* Permissions stack */}
                                    <div className="space-y-4">
                                        
                                        {/* 1. Microphone Access (Mandatory) */}
                                        <div 
                                            onClick={() => {
                                                // Allow manually selecting if it's already active or completed
                                                setActiveSubStep('mic');
                                            }}
                                            className={`p-4 rounded-xl border transition-all cursor-pointer ${
                                                activeSubStep === 'mic' 
                                                    ? 'border-emerald-500 bg-emerald-500/5 shadow-sm' 
                                                    : 'es-global-outline'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                                        micStatus === 'granted' ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral'
                                                    }`}>
                                                        {micStatus === 'granted' ? <Check size={14} strokeWidth={3} /> : <Mic size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold es-general-text">1. Microphone Access</div>
                                                        <div className="text-[10px] es-general-secondary-text">Required to record dictations</div>
                                                    </div>
                                                </div>
                                                {micStatus === 'granted' ? (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-success font-bold uppercase">Allowed</span>
                                                ) : (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-danger font-bold uppercase">Required</span>
                                                )}
                                            </div>

                                            {activeSubStep === 'mic' && micStatus !== 'granted' && (
                                                <div className="mt-3 pt-3 border-t es-global-separator space-y-2.5">
                                                    <p className="text-[11px] es-general-secondary-text leading-snug">
                                                        {micStatus === 'denied' 
                                                            ? "macOS blocked microphone access. Click 'Open System Settings' and allow Escribolt."
                                                            : "Escribolt needs access to your mic to record and transcribe audio."}
                                                    </p>
                                                    <div className="flex gap-2">
                                                        {micStatus === 'denied' ? (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    ipcRenderer.invoke('microphone:open-settings');
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={micLoading}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    requestMicAccess();
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                            >
                                                                {micLoading ? 'Requesting...' : 'Allow'}
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* 2. Accessibility (Mandatory) */}
                                        <div 
                                            onClick={() => {
                                                if (micStatus === 'granted') {
                                                    setActiveSubStep('accessibility');
                                                }
                                            }}
                                            className={`p-4 rounded-xl border transition-all ${
                                                micStatus !== 'granted' ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                                            } ${
                                                activeSubStep === 'accessibility' 
                                                    ? 'border-emerald-500 bg-emerald-500/5 shadow-sm' 
                                                    : 'es-global-outline'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                                        shortcutsReady ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral'
                                                    }`}>
                                                        {shortcutsReady ? <Check size={14} strokeWidth={3} /> : <Accessibility size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold es-general-text">2. Shortcuts & Pasting</div>
                                                        <div className="text-[10px] es-general-secondary-text">Requires Accessibility</div>
                                                    </div>
                                                </div>
                                                {shortcutsReady ? (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-success font-bold uppercase">Allowed</span>
                                                ) : (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-danger font-bold uppercase">Required</span>
                                                )}
                                            </div>

                                            {activeSubStep === 'accessibility' && !shortcutsReady && (
                                                <div className="mt-3 pt-3 border-t es-global-separator space-y-2.5">
                                                    <p className="text-[11px] es-general-secondary-text leading-snug">
                                                        Accessibility lets Escribolt paste dictations and listen for the global <strong>Fn / Globe key</strong> in the background.
                                                    </p>
                                                    {accessibilityStatus === 'granted' && fnListenerStatus !== 'granted' && (
                                                        <p className="text-[10px] es-general-secondary-text leading-snug">
                                                            Fn / Globe listening is still unavailable on this Mac. Some macOS setups require Input Monitoring too.
                                                            {fnListenerMessage ? ` ${fnListenerMessage}` : ''}
                                                        </p>
                                                    )}
                                                    <div className="flex flex-wrap gap-2">
                                                        {accessibilityStatus !== 'granted' && (
                                                            <button
                                                                type="button"
                                                                disabled={accessibilityLoading}
                                                                onClick={(e) => {
                                                                     e.stopPropagation();
                                                                     requestAccessibilityAccess();
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                            >
                                                                {accessibilityLoading ? 'Requesting...' : 'Allow Accessibility'}
                                                            </button>
                                                        )}
                                                        {accessibilityStatus === 'denied' && accessibilityAccessRequested && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    ipcRenderer.invoke('accessibility:open-settings');
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg es-global-outline es-general-text"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        )}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus !== 'granted' && (
                                                            <button
                                                                type="button"
                                                                disabled={fnListenerLoading}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    refreshFnListenerAccess(true);
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg es-global-outline es-general-text disabled:opacity-50"
                                                            >
                                                                {fnListenerLoading ? 'Checking...' : 'Check Again'}
                                                            </button>
                                                        )}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus === 'denied' && (
                                                            <button
                                                                type="button"
                                                                disabled={inputMonitoringLoading}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    requestInputMonitoringAccess();
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                            >
                                                                {inputMonitoringLoading ? 'Requesting...' : 'Allow Input Monitoring'}
                                                            </button>
                                                        )}
                                                        {accessibilityStatus === 'granted' && fnListenerStatus === 'denied' && inputMonitoringAccessRequested && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    ipcRenderer.invoke('input-monitoring:open-settings');
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg es-global-outline es-general-text"
                                                            >
                                                                Open System Settings
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* 3. System Audio Recording (Mandatory) */}
                                        <div 
                                            onClick={() => {
                                                if (permissionsBeforeSystemAudioReady) {
                                                    setActiveSubStep('screen');
                                                }
                                            }}
                                            className={`p-4 rounded-xl border transition-all ${
                                                !permissionsBeforeSystemAudioReady ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                                            } ${
                                                activeSubStep === 'screen' 
                                                    ? 'border-emerald-500 bg-emerald-500/5 shadow-sm' 
                                                    : 'es-global-outline'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                                        screenStatus === 'granted' ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral'
                                                    }`}>
                                                        {screenStatus === 'granted' ? <Check size={14} strokeWidth={3} /> : <Volume2 size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold es-general-text">3. System Audio Recording</div>
                                                        <div className="text-[10px] es-general-secondary-text">Required to capture meeting audio</div>
                                                    </div>
                                                </div>
                                                {screenStatus === 'granted' ? (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-success font-bold uppercase">Allowed</span>
                                                ) : (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-danger font-bold uppercase">Required</span>
                                                )}
                                            </div>

                                            {activeSubStep === 'screen' && screenStatus !== 'granted' && (
                                                <div className="mt-3 pt-3 border-t es-global-separator space-y-2.5">
                                                    <p className="text-[11px] es-general-secondary-text leading-snug">
                                                        Escribolt needs to capture <strong>system audio only</strong> to record meeting sound from apps like Google Meet, Zoom, and Teams. <strong>No video or screen content is recorded or transmitted.</strong>
                                                    </p>
                                                    <p className="text-[10px] es-general-secondary-text leading-snug italic">
                                                        In macOS System Settings, enable Escribolt under System Audio Recording Only. On some macOS versions, Apple shows this under Screen & System Audio Recording.
                                                    </p>
                                                    <div className="flex gap-2">
                                                        {screenStatus === 'denied' ? (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    disabled={screenLoading}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        requestScreenAccess();
                                                                    }}
                                                                    className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                                >
                                                                    {screenLoading ? 'Requesting...' : 'Request Access'}
                                                                </button>
                                                                {screenAccessRequested && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            ipcRenderer.invoke('screen:open-settings');
                                                                        }}
                                                                        className="px-3 py-1.5 text-xs font-bold rounded-lg es-global-outline es-general-text"
                                                                    >
                                                                        Open System Settings
                                                                    </button>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={screenLoading}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    requestScreenAccess();
                                                                }}
                                                                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                            >
                                                                {screenLoading ? 'Requesting...' : 'Allow'}
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* 4. Automatic secure storage readiness */}
                                        <div 
                                            onClick={() => {
                                                if (permissionsBeforeKeychainReady) {
                                                    setActiveSubStep('keychain');
                                                }
                                            }}
                                            className={`p-4 rounded-xl border transition-all ${
                                                !permissionsBeforeKeychainReady ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                                            } ${
                                                activeSubStep === 'keychain' 
                                                    ? 'border-emerald-500 bg-emerald-500/5 shadow-sm' 
                                                    : 'es-global-outline'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                                        keychainStatus === 'primed' ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral'
                                                    }`}>
                                                        {keychainStatus === 'primed' ? <Check size={14} strokeWidth={3} /> : <Lock size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold es-general-text">4. Secure Storage Check</div>
                                                        <div className="text-[10px] es-general-secondary-text">Automatically verifies encrypted credential storage</div>
                                                    </div>
                                                </div>
                                                {keychainStatus === 'primed' ? (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-success font-bold uppercase">Ready</span>
                                                ) : (
                                                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${keychainStatus === 'denied' ? 'es-onboarding-status-danger' : 'es-onboarding-status-neutral'}`}>
                                                        {keychainLoading ? 'Checking' : keychainStatus === 'denied' ? 'Retry needed' : 'Waiting'}
                                                    </span>
                                                )}
                                            </div>

                                            {activeSubStep === 'keychain' && keychainStatus !== 'primed' && (
                                                <div className="mt-3 pt-3 border-t es-global-separator space-y-2.5">
                                                    <p className="text-[11px] es-general-secondary-text leading-snug">
                                                        Escribolt is checking that login tokens and API keys can be encrypted before they are saved. This is an automatic security check, not a macOS privacy permission.
                                                    </p>
                                                    {keychainStatus === 'denied' && (
                                                        <button
                                                            type="button"
                                                            disabled={keychainLoading}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                void primeKeychain();
                                                            }}
                                                            className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white shadow"
                                                        >
                                                            {keychainLoading ? 'Checking...' : 'Retry security check'}
                                                        </button>
                                                    )}
                                                    {keychainStatus === 'denied' && (
                                                        <p className="rounded-lg border es-onboarding-status-danger p-2 text-[10px] leading-snug">
                                                            Secure storage could not be verified. Retry the check to continue setup.
                                                        </p>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* 5. Meeting Detection (Optional) */}
                                        <div 
                                            onClick={() => {
                                                if (micStatus === 'granted' && accessibilityStatus === 'granted' && screenStatus === 'granted' && keychainStatus === 'primed') {
                                                    setActiveSubStep('meetings');
                                                }
                                            }}
                                            className={`p-4 rounded-xl border transition-all ${
                                                (micStatus !== 'granted' || accessibilityStatus !== 'granted' || screenStatus !== 'granted' || keychainStatus !== 'primed') ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
                                            } ${
                                                activeSubStep === 'meetings' 
                                                    ? 'border-emerald-500 bg-emerald-500/5 shadow-sm' 
                                                    : 'es-global-outline'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                                                        meetingsStatus === 'granted' && enableMeetings ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral'
                                                    }`}>
                                                        {meetingsStatus === 'granted' && enableMeetings ? <Check size={14} strokeWidth={3} /> : <Monitor size={14} />}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold es-general-text">5. Meeting Detection</div>
                                                        <div className="text-[10px] es-general-secondary-text">Prompts to record Google Meet, Teams, Zoom</div>
                                                    </div>
                                                </div>
                                                {enableMeetings && meetingsStatus === 'granted' ? (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-success font-bold uppercase">Enabled</span>
                                                ) : (
                                                    <span className="rounded-full px-2 py-0.5 text-[10px] es-onboarding-status-neutral font-bold uppercase">Optional</span>
                                                )}
                                            </div>

                                            {activeSubStep === 'meetings' && (
                                                <div className="mt-3 pt-3 border-t es-global-separator space-y-2.5">
                                                    <p className="text-[11px] es-general-secondary-text leading-snug">
                                                        Automatically scans browser tabs to offer meeting records. Requires Automation permission.
                                                    </p>
                                                    <div className="flex items-center justify-between py-1 es-onboarding-muted-surface px-2 rounded-lg border es-global-outline">
                                                        <span className="text-xs font-semibold es-general-text">Enable feature</span>
                                                        <input
                                                            type="checkbox"
                                                            className="h-4 w-4 cursor-pointer accent-emerald-500"
                                                            checked={enableMeetings}
                                                            onClick={(e) => e.stopPropagation()}
                                                            disabled={meetingsLoading}
                                                            onChange={(e) => {
                                                                const checked = e.target.checked;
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
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                    </div>
                                </div>

                                <div className="flex justify-end pt-6 border-t es-global-separator">
                                    <button
                                        type="button"
                                        disabled={micStatus !== 'granted' || accessibilityStatus !== 'granted' || screenStatus !== 'granted' || keychainStatus !== 'primed'}
                                        onClick={() => setStep('account')}
                                        className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shadow ml-auto"
                                    >
                                        Continue <ChevronRight size={14} />
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Right Panel: Adaptive Graphic Illustration */}
                    <div className="flex-1 es-onboarding-illustration-panel flex items-center justify-center p-8 relative overflow-hidden select-none">
                        <div className="absolute inset-0 es-onboarding-illustration-scrim pointer-events-none" />
                        
                        <div className="z-10 flex flex-col items-center">
                            {renderActiveIllustration()}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

interface StepIndicatorProps {
    label: string;
    active: boolean;
    completed: boolean;
}

interface PermissionIllustrationImageProps {
    src: string;
    alt: string;
    fallback: React.ReactNode;
}

function PermissionIllustrationImage({ src, alt, fallback }: PermissionIllustrationImageProps) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [src]);

    if (failed) {
        return <>{fallback}</>;
    }

    return (
        <img
            src={src}
            alt={alt}
            draggable={false}
            onError={() => setFailed(true)}
            className="max-h-[420px] w-full max-w-[440px] object-contain drop-shadow-2xl transition-transform duration-300 ease-out"
        />
    );
}

function StepIndicator({ label, active, completed }: StepIndicatorProps) {
    return (
        <div className="flex items-center gap-2">
            <div className={`h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold transition-all border ${
                active 
                    ? 'bg-emerald-500 text-white border-emerald-500 shadow-md' 
                    : (completed ? 'es-onboarding-status-success' : 'es-onboarding-status-neutral')
            }`}>
                {completed ? <Check size={8} strokeWidth={4} /> : null}
                {!completed && active ? <div className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
            </div>
            <span className={`text-[10px] md:text-xs font-bold transition-colors ${active ? 'es-general-text' : (completed ? 'es-onboarding-success-text' : 'es-general-secondary-text')}`}>
                {label}
            </span>
        </div>
    );
}

/* --- Inline SVGs definitions --- */

function KeychainSVG({ status }: { status: string }) {
    const isPrimed = status === 'primed';
    return (
        <svg viewBox="0 0 400 400" className="w-64 h-64 md:w-80 md:h-80" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="200" cy="200" r="140" fill={isPrimed ? "#10B981" : "#8B5CF6"} opacity="0.04" />
            <circle cx="200" cy="200" r="100" fill={isPrimed ? "#10B981" : "#8B5CF6"} opacity="0.08" />
            
            <g transform="translate(150, 100)">
                <rect x="10" y="50" width="80" height="70" rx="10" fill={isPrimed ? "#10B981" : "#8B5CF6"} opacity="0.15" stroke={isPrimed ? "#10B981" : "#8B5CF6"} strokeWidth="3" />
                <circle cx="50" cy="30" r="28" fill="none" stroke={isPrimed ? "#10B981" : "#8B5CF6"} strokeWidth="4" />
                <circle cx="50" cy="30" r="10" fill={isPrimed ? "#10B981" : "#8B5CF6"} opacity="0.3" />
                <rect x="35" y="80" width="30" height="20" rx="3" fill={isPrimed ? "#10B981" : "#8B5CF6"} opacity="0.4" />
            </g>
            
            {isPrimed && (
                <g transform="translate(185, 270)">
                    <circle cx="15" cy="15" r="18" fill="#10B981" />
                    <path d="M9 15 L 13 19 L 21 11" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </g>
            )}
            
            {!isPrimed && (
                <g transform="translate(185, 270)">
                    <circle cx="15" cy="15" r="18" fill="#8B5CF6" />
                    <path d="M15 9 L15 21" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
                    <path d="M9 15 L21 15" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
                </g>
            )}
        </svg>
    );
}

function MicrophoneSVG({ status }: { status: string }) {
    const isGranted = status === 'granted';
    return (
        <svg viewBox="0 0 400 400" className="w-64 h-64 md:w-80 md:h-80" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="200" cy="200" r="140" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.04" />
            <circle cx="200" cy="200" r="100" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.08" />
            
            <g transform="translate(165, 120)" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" className="animate-float">
                <rect x="18" y="0" width="34" height="65" rx="17" fill={isGranted ? "rgba(16, 185, 129, 0.15)" : "rgba(139, 92, 246, 0.08)"} strokeWidth="5" />
                <line x1="26" y1="18" x2="44" y2="18" strokeWidth="2" opacity="0.4" />
                <line x1="26" y1="32" x2="44" y2="32" strokeWidth="2" opacity="0.4" />
                <line x1="26" y1="46" x2="44" y2="46" strokeWidth="2" opacity="0.4" />
                
                <path d="M5 40 C 5 65, 65 65, 65 40" strokeWidth="5" />
                <line x1="35" y1="70" x2="35" y2="105" strokeWidth="7" />
                <line x1="15" y1="105" x2="55" y2="105" strokeWidth="7" />
            </g>
            
            {isGranted ? (
                <g stroke="#10B981" strokeWidth="4" strokeLinecap="round" opacity="0.7">
                    <path d="M120 180 A 80 80 0 0 0 120 220" />
                    <path d="M100 160 A 110 110 0 0 0 100 240" strokeWidth="2.5" opacity="0.4" />
                    <path d="M280 180 A 80 80 0 0 1 280 220" />
                    <path d="M300 160 A 110 110 0 0 1 300 240" strokeWidth="2.5" opacity="0.4" />
                </g>
            ) : (
                <g stroke="#8B5CF6" strokeWidth="3" strokeLinecap="round" opacity="0.5">
                    <path d="M135 190 A 60 60 0 0 0 135 210" />
                    <path d="M265 190 A 60 60 0 0 1 265 210" />
                </g>
            )}
            
            <g transform="translate(185, 270)">
                <circle cx="15" cy="15" r="18" fill={isGranted ? "#10B981" : "#EF4444"} />
                {isGranted ? (
                    <path d="M9 15 L 13 19 L 21 11" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                    <path d="M10 10 L 20 20 M 20 10 L 10 20" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                )}
            </g>
        </svg>
    );
}

function ShortcutsSVG({ status }: { status: string }) {
    const isGranted = status === 'granted';
    return (
        <svg viewBox="0 0 400 400" className="w-64 h-64 md:w-80 md:h-80" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="200" cy="200" r="140" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.04" />
            
            <g transform="translate(80, 150)">
                <rect width="240" height="110" rx="10" fill="#262629" stroke="#4B4B50" strokeWidth="3.5" />
                
                <rect x="70" y="80" width="100" height="18" rx="3.5" fill="#151516" />
                
                <rect x="15" y="80" width="22" height="18" rx="3.5" fill={isGranted ? "#10B981" : "#A855F7"} stroke={isGranted ? "#10B981" : "#C084FC"} strokeWidth="1" className={isGranted ? "" : "animate-pulse-glow"} />
                <circle cx="26" cy="89" r="4.5" stroke="white" strokeWidth="0.8" />
                <line x1="26" y1="84.5" x2="26" y2="93.5" stroke="white" strokeWidth="0.8" />
                <line x1="21.5" y1="89" x2="30.5" y2="89" stroke="white" strokeWidth="0.8" />
                
                <rect x="42" y="80" width="22" height="18" rx="3.5" fill="#151516" />
                <rect x="176" y="80" width="22" height="18" rx="3.5" fill="#151516" />
                <rect x="203" y="80" width="22" height="18" rx="3.5" fill="#151516" />
                
                <g fill="#151516">
                    <rect x="15" y="15" width="20" height="14" rx="2.5" />
                    <rect x="40" y="15" width="20" height="14" rx="2.5" />
                    <rect x="65" y="15" width="20" height="14" rx="2.5" />
                    <rect x="90" y="15" width="20" height="14" rx="2.5" />
                    <rect x="115" y="15" width="20" height="14" rx="2.5" />
                    <rect x="140" y="15" width="20" height="14" rx="2.5" />
                    <rect x="165" y="15" width="20" height="14" rx="2.5" />
                    <rect x="190" y="15" width="35" height="14" rx="2.5" fill="#3E3E42" />
                    
                    <rect x="15" y="36" width="30" height="14" rx="2.5" fill="#3E3E42" />
                    <rect x="50" y="36" width="20" height="14" rx="2.5" />
                    <rect x="75" y="36" width="20" height="14" rx="2.5" />
                    <rect x="100" y="36" width="20" height="14" rx="2.5" />
                    <rect x="125" y="36" width="20" height="14" rx="2.5" />
                    <rect x="150" y="36" width="20" height="14" rx="2.5" />
                    <rect x="175" y="36" width="50" height="14" rx="2.5" fill="#3E3E42" />
                    
                    <rect x="15" y="58" width="36" height="14" rx="2.5" fill="#3E3E42" />
                    <rect x="56" y="58" width="20" height="14" rx="2.5" />
                    <rect x="81" y="58" width="20" height="14" rx="2.5" />
                    <rect x="106" y="58" width="20" height="14" rx="2.5" />
                    <rect x="131" y="58" width="20" height="14" rx="2.5" />
                    <rect x="156" y="58" width="20" height="14" rx="2.5" />
                    <rect x="181" y="58" width="44" height="14" rx="2.5" fill="#3E3E42" />
                </g>
            </g>
            
            <g transform="translate(170, 50)" className="animate-float">
                <rect width="60" height="75" rx="8" fill="white" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="2.5" className="shadow-lg" />
                <line x1="12" y1="18" x2="48" y2="18" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="2.5" strokeLinecap="round" />
                <line x1="12" y1="30" x2="40" y2="30" stroke="#8E8E93" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="12" y1="42" x2="44" y2="42" stroke="#8E8E93" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="12" y1="54" x2="30" y2="54" stroke="#8E8E93" strokeWidth="2.5" strokeLinecap="round" />
                <rect x="22" y="-3" width="16" height="6" rx="1.5" fill="#8E8E93" />
            </g>
            
            <path d="M225 110 L 225 132 M 225 132 L 221 127 M 225 132 L 229 127" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function MeetingsSVG({ enabled }: { enabled: boolean }) {
    return (
        <svg viewBox="0 0 400 400" className="w-64 h-64 md:w-80 md:h-80" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="200" cy="200" r="140" fill={enabled ? "#10B981" : "#8B5CF6"} opacity="0.04" />
            
            <g transform="translate(60, 110)">
                <rect width="280" height="180" rx="8" fill="#1C1C1E" stroke="#3A3A3C" strokeWidth="3" className="shadow-2xl" />
                <path d="M0 8 C0 3.58 3.58 0 8 0 L 272 0 C 276.42 0 280 3.58 280 8 L 280 25 L 0 25 Z" fill="#2C2C2E" />
                <circle cx="12" cy="12" r="3" fill="#FF5F56" />
                <circle cx="22" cy="12" r="3" fill="#FFBD2E" />
                <circle cx="32" cy="12" r="3" fill="#27C93F" />
                <rect x="60" y="5" width="160" height="14" rx="7" fill="#1C1C1E" />
                <circle cx="68" cy="12" r="2.5" fill="#10B981" />
                
                <rect x="15" y="40" width="115" height="70" rx="4" fill="#2C2C2E" />
                <circle cx="72" cy="70" r="12" fill="#48484A" />
                <path d="M 57 95 C 57 85, 87 85, 87 95" fill="#48484A" />
                
                <rect x="150" y="40" width="115" height="70" rx="4" fill="#2C2C2E" />
                <circle cx="207" cy="70" r="12" fill="#48484A" />
                <path d="M 192 95 C 192 85, 222 85, 222 95" fill="#48484A" />
                
                {enabled && (
                    <g transform="translate(35, 95)" className="animate-float">
                        <rect width="210" height="65" rx="6" fill="#10B981" className="shadow-xl" />
                        <text x="15" y="25" fill="white" fontSize="10" fontWeight="bold" fontFamily="-apple-system, sans-serif">Google Meet Detected</text>
                        <text x="15" y="42" fill="rgba(255, 255, 255, 0.8)" fontSize="8.5" fontFamily="-apple-system, sans-serif">Click to record and summarize meeting...</text>
                        <circle cx="190" cy="32" r="9" fill="rgba(255, 255, 255, 0.2)" />
                        <path d="M 187 32 L 193 32" stroke="white" strokeWidth="1.2" />
                    </g>
                )}
            </g>
        </svg>
    );
}

function SystemAudioSVG({ status }: { status: string }) {
    const isGranted = status === 'granted';
    return (
        <svg viewBox="0 0 400 400" className="w-64 h-64 md:w-80 md:h-80" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="200" cy="200" r="140" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.04" />
            <circle cx="200" cy="200" r="100" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.08" />
            
            <g transform="translate(155, 130)" className="animate-float">
                <path d="M45 0 L45 140" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="4" strokeLinecap="round" />
                <path d="M25 30 L25 110" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="4" strokeLinecap="round" opacity="0.7" />
                <path d="M5 50 L5 90" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="4" strokeLinecap="round" opacity="0.5" />
                <path d="M65 30 L65 110" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="4" strokeLinecap="round" opacity="0.7" />
                <path d="M85 50 L85 90" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="4" strokeLinecap="round" opacity="0.5" />
            </g>
            
            <g transform="translate(160, 280)">
                <rect width="80" height="50" rx="8" fill={isGranted ? "#10B981" : "#8B5CF6"} opacity="0.15" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="2" />
                <circle cx="25" cy="25" r="8" fill={isGranted ? "#10B981" : "#8B5CF6"} />
                <circle cx="55" cy="25" r="8" fill={isGranted ? "#10B981" : "#8B5CF6"} />
                <path d="M20 40 L60 40" stroke={isGranted ? "#10B981" : "#8B5CF6"} strokeWidth="2" strokeLinecap="round" />
            </g>
            
            <g transform="translate(185, 340)">
                <circle cx="15" cy="15" r="18" fill={isGranted ? "#10B981" : "#EF4444"} />
                {isGranted ? (
                    <path d="M9 15 L 13 19 L 21 11" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                    <path d="M10 10 L 20 20 M 20 10 L 10 20" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                )}
            </g>
        </svg>
    );
}
