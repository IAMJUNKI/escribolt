import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Headphones, Loader2, Mic, X } from 'lucide-react';
import { ipcRenderer } from '../electronBridge';

/**
 * macOS permissions Escribolt needs but cannot ask for again once the system prompt
 * has been answered. These are setup steps, not failures, so they get a calm card
 * with the why, the exact steps, and a live "waiting" state that resolves itself.
 */
export type PermissionKind = 'input-monitoring' | 'system-audio' | 'system-audio-dialog' | 'microphone';
export type PermissionPhase = 'needed' | 'waiting' | 'granted';

export type PermissionPrompt = {
    kind: PermissionKind;
    phase: PermissionPhase;
    hostApp: string;
    isDevelopment: boolean;
};

type HostInfo = { hostApp: string; isDevelopment: boolean };

// A tint of the text colour stays visible on the card in both light and dark themes.
const SOFT_FILL = 'color-mix(in srgb, var(--es-text) 7%, transparent)';
const DEFAULT_HOST: HostInfo = { hostApp: 'Escribolt', isDevelopment: false };
const GRANTED_AUTO_DISMISS_MS = 6000;
const SYSTEM_AUDIO_POLL_MS = 2000;
const SYSTEM_AUDIO_POLL_WINDOW_MS = 3 * 60 * 1000;

export const INPUT_MONITORING_STATUS_EVENT = 'input-monitoring:status-changed';

/** invoke() that resolves to null instead of throwing, even synchronously. */
function safeInvoke(channel: string, ...args: any[]): Promise<any> {
    try {
        return Promise.resolve(ipcRenderer.invoke(channel, ...args)).catch(() => null);
    } catch (_error) {
        return Promise.resolve(null);
    }
}

type PermissionCopy = {
    title: string;
    why: (app: string) => React.ReactNode;
    settingsName: string;
    openLabel: string;
    reopenLabel?: string;
    /** Only for permissions that are hard to find; short prompts skip them. */
    steps?: (app: string) => React.ReactNode[];
    /** Short prompts rely on the close button instead of a "Not now" button. */
    notNowButton?: boolean;
    /** macOS shows its own dialog; there is nothing to open. */
    noSettingsButton?: boolean;
    grantedTitle: string;
    grantedBody: string;
};

export const PERMISSION_COPY: Record<PermissionKind, PermissionCopy> = {
    'input-monitoring': {
        title: 'Turn on fn shortcuts',
        why: (app) => <>Allow <strong className="font-semibold" style={{ color: 'var(--es-text)' }}>{app}</strong> in Accessibility so the fn key can start dictation.</>,
        settingsName: 'Accessibility',
        // The sentence already names Accessibility; a short label leaves room for "Change shortcut".
        openLabel: 'Open settings',
        reopenLabel: 'Open settings',
        grantedTitle: 'Fn shortcuts are on',
        grantedBody: 'Press your fn shortcut to start dictating.',
    },
    'system-audio': {
        title: 'Allow call audio',
        why: () => 'To transcribe the other people on a call, macOS needs your OK before Escribolt can hear system audio. Escribolt captures sound only, never your screen.',
        settingsName: 'System Audio Recording',
        openLabel: 'Open Privacy Settings',
        steps: (app) => [
            <>Open <strong className="font-semibold">System Audio Recording Only</strong> (or Screen &amp; System Audio Recording)</>,
            <>Turn on <strong className="font-semibold">{app}</strong></>,
            <>Come back and start the recording again.</>,
        ],
        notNowButton: true,
        grantedTitle: 'Call audio is ready',
        grantedBody: 'Start the recording again to capture both sides of the call.',
    },
    'system-audio-dialog': {
        title: 'Allow call audio',
        why: () => 'macOS is asking whether Escribolt can record call audio. Choose Allow in its dialog and the recording starts.',
        settingsName: 'your answer',
        openLabel: '',
        noSettingsButton: true,
        grantedTitle: 'Recording',
        grantedBody: '',
    },
    microphone: {
        title: 'Turn on your microphone',
        why: (app) => <>You chose call audio and your mic, but macOS isn&apos;t sharing the microphone with <strong className="font-semibold" style={{ color: 'var(--es-text)' }}>{app}</strong>. Without it Escribolt can&apos;t record your voice or label you as You.</>,
        settingsName: 'Microphone',
        openLabel: 'Open settings',
        notNowButton: true,
        grantedTitle: 'Microphone is on',
        grantedBody: 'Your voice is recorded from the next meeting.',
    },
};

function FnKeycap() {
    return (
        <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border text-[11px] font-semibold"
            style={{
                borderColor: 'var(--es-border)',
                backgroundColor: 'var(--es-surface-soft)',
                color: 'var(--es-text)',
                boxShadow: 'inset 0 -2px 0 var(--es-border)',
            }}
        >
            fn
        </span>
    );
}

function PermissionIcon({ kind, phase }: { kind: PermissionKind; phase: PermissionPhase }) {
    if (phase === 'granted') {
        return (
            <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                style={{ backgroundColor: 'var(--es-success-bg)', color: 'var(--es-success-text)' }}
            >
                <CheckCircle2 size={17} />
            </span>
        );
    }
    if (kind === 'input-monitoring') return <FnKeycap />;
    if (kind === 'microphone') {
        return (
            <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                style={{ borderColor: 'var(--es-border)', backgroundColor: 'var(--es-surface-soft)', color: 'var(--es-text)' }}
            >
                <Mic size={16} />
            </span>
        );
    }
    return (
        <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
            style={{ borderColor: 'var(--es-border)', backgroundColor: 'var(--es-surface-soft)', color: 'var(--es-text)' }}
        >
            <Headphones size={16} />
        </span>
    );
}

export function PermissionToast({
    prompt,
    onOpenSettings,
    onDismiss,
    onAlternative,
    alternativeLabel,
    onGrantedAction,
    grantedActionLabel,
}: {
    prompt: PermissionPrompt;
    onOpenSettings: () => void;
    onDismiss: () => void;
    onAlternative?: () => void;
    alternativeLabel?: string;
    onGrantedAction?: () => void;
    grantedActionLabel?: string;
}) {
    const copy = PERMISSION_COPY[prompt.kind];
    const granted = prompt.phase === 'granted';
    const waiting = prompt.phase === 'waiting';
    const titleId = `permission-toast-${prompt.kind}-title`;

    return (
        <section
            role="status"
            aria-live="polite"
            aria-labelledby={titleId}
            className="pointer-events-auto rounded-xl border px-3.5 py-3 shadow-xl"
            style={{ backgroundColor: 'var(--es-surface)', borderColor: 'var(--es-border)', color: 'var(--es-text)' }}
        >
            <div className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                    <PermissionIcon kind={prompt.kind} phase={prompt.phase} />
                </div>
                <div className="min-w-0 flex-1">
                    {!granted && copy.steps ? (
                        <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--es-muted)' }}>
                            One-time setup
                        </div>
                    ) : null}
                    <h2 id={titleId} className="text-[13px] font-semibold leading-5">
                        {granted ? copy.grantedTitle : copy.title}
                    </h2>
                    {granted ? (
                        <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--es-muted)' }}>{copy.grantedBody}</p>
                    ) : (
                        <>
                            <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--es-muted)' }}>{copy.why(prompt.hostApp)}</p>
                            {copy.steps ? (
                                <ol className="mt-2.5 space-y-1.5" aria-label="Steps">
                                    {copy.steps(prompt.hostApp).map((step, index) => (
                                        <li key={index} className="flex items-start gap-2 text-xs leading-5">
                                            <span
                                                aria-hidden="true"
                                                className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                                                style={{ backgroundColor: SOFT_FILL, color: 'var(--es-muted)' }}
                                            >
                                                {index + 1}
                                            </span>
                                            <span>{step}</span>
                                        </li>
                                    ))}
                                </ol>
                            ) : null}
                            {waiting ? (
                                <div className="mt-2 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--es-muted)' }}>
                                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                                    Waiting for {copy.settingsName}…
                                </div>
                            ) : null}
                        </>
                    )}
                    {copy.noSettingsButton ? null : (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1">
                        {granted ? (
                            onGrantedAction && grantedActionLabel ? (
                                <button
                                    type="button"
                                    className="h-7 rounded-md px-2.5 text-[11px] font-semibold text-white"
                                    style={{ backgroundColor: '#4CAE6B' }}
                                    onClick={onGrantedAction}
                                >
                                    {grantedActionLabel}
                                </button>
                            ) : null
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="h-7 rounded-md px-2.5 text-[11px] font-semibold text-white"
                                    style={{ backgroundColor: '#4CAE6B' }}
                                    onClick={onOpenSettings}
                                >
                                    {waiting ? (copy.reopenLabel || 'Open settings again') : copy.openLabel}
                                </button>
                                {onAlternative && alternativeLabel ? (
                                    <button
                                        type="button"
                                        className="h-7 rounded-md px-2 text-[11px] font-medium es-general-item-hover"
                                        style={{ color: 'var(--es-muted)' }}
                                        onClick={onAlternative}
                                    >
                                        {alternativeLabel}
                                    </button>
                                ) : copy.notNowButton ? (
                                    <button
                                        type="button"
                                        className="h-7 rounded-md px-2 text-[11px] font-medium es-general-item-hover"
                                        style={{ color: 'var(--es-muted)' }}
                                        onClick={onDismiss}
                                    >
                                        Not now
                                    </button>
                                ) : null}
                            </>
                        )}
                    </div>
                    )}
                </div>
                <button
                    type="button"
                    className="-mr-1 -mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md es-general-item-hover"
                    style={{ color: 'var(--es-muted)' }}
                    onClick={onDismiss}
                    aria-label={`Dismiss ${granted ? copy.grantedTitle : copy.title}`}
                >
                    <X size={13} strokeWidth={2.5} />
                </button>
            </div>
        </section>
    );
}

/**
 * Owns which permission toasts are showing. Input Monitoring state comes from the
 * main process (which also restarts the fn helper once it is granted); system audio
 * is raised by a failed recording start and re-checked here while the user is away.
 */
export function usePermissionPrompts({ onInputMonitoringChange }: { onInputMonitoringChange?: () => void } = {}) {
    const [prompts, setPrompts] = useState<PermissionPrompt[]>([]);
    const promptsRef = useRef<PermissionPrompt[]>(prompts);
    promptsRef.current = prompts;
    const hostRef = useRef<HostInfo>(DEFAULT_HOST);
    const dismissedRef = useRef<Set<PermissionKind>>(new Set());
    const timersRef = useRef<Map<PermissionKind, ReturnType<typeof setTimeout>>>(new Map());
    const audioPollRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; until: number }>({ timer: null, until: 0 });
    const onChangeRef = useRef(onInputMonitoringChange);
    onChangeRef.current = onInputMonitoringChange;

    const clearTimer = useCallback((kind: PermissionKind) => {
        const timer = timersRef.current.get(kind);
        if (timer) clearTimeout(timer);
        timersRef.current.delete(kind);
    }, []);

    const removePrompt = useCallback((kind: PermissionKind) => {
        clearTimer(kind);
        setPrompts((previous) => previous.filter((prompt) => prompt.kind !== kind));
    }, [clearTimer]);

    const upsertPrompt = useCallback((kind: PermissionKind, phase: PermissionPhase, host?: Partial<HostInfo>) => {
        setPrompts((previous) => {
            const existing = previous.find((prompt) => prompt.kind === kind);
            const next: PermissionPrompt = {
                kind,
                phase,
                hostApp: host?.hostApp || existing?.hostApp || hostRef.current.hostApp,
                isDevelopment: host?.isDevelopment ?? existing?.isDevelopment ?? hostRef.current.isDevelopment,
            };
            return existing
                ? previous.map((prompt) => (prompt.kind === kind ? next : prompt))
                : [next, ...previous];
        });
    }, []);

    const markGranted = useCallback((kind: PermissionKind) => {
        // Only celebrate a permission the user was actually asked about.
        const wasShowing = promptsRef.current.some((prompt) => prompt.kind === kind && prompt.phase !== 'granted');
        if (!wasShowing) return;
        upsertPrompt(kind, 'granted');
        clearTimer(kind);
        timersRef.current.set(kind, setTimeout(() => removePrompt(kind), GRANTED_AUTO_DISMISS_MS));
    }, [clearTimer, removePrompt, upsertPrompt]);

    const applyInputMonitoringState = useCallback((state: any) => {
        const status = String(state?.status || '');
        if (status === 'denied') {
            if (dismissedRef.current.has('input-monitoring')) return;
            setPrompts((previous) => {
                const existing = previous.find((prompt) => prompt.kind === 'input-monitoring');
                if (existing && existing.phase !== 'granted') return previous;
                const next: PermissionPrompt = {
                    kind: 'input-monitoring',
                    phase: 'needed',
                    hostApp: String(state?.hostApp || hostRef.current.hostApp),
                    isDevelopment: Boolean(state?.isDevelopment),
                };
                return [next, ...previous.filter((prompt) => prompt.kind !== 'input-monitoring')];
            });
        } else if (status === 'granted') {
            markGranted('input-monitoring');
        }
    }, [markGranted]);

    useEffect(() => {
        let mounted = true;
        let subscribed = false;
        // The preload throws synchronously for channels it doesn't allow. A permission
        // hint must never take the dashboard down with it, so every call is guarded.
        safeInvoke('permissions:get-host-app')
            .then((host: any) => {
                if (mounted && host?.hostApp) hostRef.current = { hostApp: String(host.hostApp), isDevelopment: Boolean(host.isDevelopment) };
            });
        safeInvoke('input-monitoring:get-state')
            .then((state: any) => { if (mounted) applyInputMonitoringState(state); });
        const handleStatus = (_event: any, state: any) => {
            if (!mounted) return;
            applyInputMonitoringState(state);
            onChangeRef.current?.();
        };
        try {
            ipcRenderer.on(INPUT_MONITORING_STATUS_EVENT, handleStatus);
            subscribed = true;
        } catch (error) {
            console.warn('[permissions] could not watch Input Monitoring status:', error);
        }
        const timers = timersRef.current;
        const audioPoll = audioPollRef.current;
        return () => {
            mounted = false;
            if (subscribed) ipcRenderer.removeListener(INPUT_MONITORING_STATUS_EVENT, handleStatus);
            timers.forEach((timer) => clearTimeout(timer));
            timers.clear();
            if (audioPoll.timer) clearTimeout(audioPoll.timer);
        };
    }, [applyInputMonitoringState]);

    // Which permission check tells us the user allowed it in System Settings.
    const accessCheckChannel = (kind: PermissionKind) => (kind === 'microphone' ? 'microphone:get-access-status' : 'screen:get-access-status');
    const pollRef = useRef<PermissionKind | null>(null);

    const checkAccess = useCallback(async (kind: PermissionKind) => {
        try {
            const result: any = await safeInvoke(accessCheckChannel(kind));
            if (String(result?.status || '') === 'granted') {
                audioPollRef.current.until = 0;
                markGranted(kind);
                return true;
            }
        } catch (_error) {
            // Keep waiting; the user can still retry the recording by hand.
        }
        return false;
    }, [markGranted]);

    const pollAccess = useCallback((kind: PermissionKind) => {
        const poll = audioPollRef.current;
        pollRef.current = kind;
        poll.until = Date.now() + SYSTEM_AUDIO_POLL_WINDOW_MS;
        if (poll.timer) return;
        const tick = async () => {
            poll.timer = null;
            const granted = pollRef.current ? await checkAccess(pollRef.current) : true;
            if (!granted && Date.now() < poll.until) poll.timer = setTimeout(tick, SYSTEM_AUDIO_POLL_MS);
        };
        poll.timer = setTimeout(tick, SYSTEM_AUDIO_POLL_MS);
    }, [checkAccess]);

    useEffect(() => {
        const handleFocus = () => {
            prompts
                .filter((prompt) => (prompt.kind === 'system-audio' || prompt.kind === 'microphone') && prompt.phase === 'waiting')
                .forEach((prompt) => { void checkAccess(prompt.kind); });
        };
        window.addEventListener('focus', handleFocus);
        return () => window.removeEventListener('focus', handleFocus);
    }, [checkAccess, prompts]);

    const showSystemAudioPrompt = useCallback(() => {
        clearTimer('system-audio');
        upsertPrompt('system-audio', 'needed');
    }, [clearTimer, upsertPrompt]);

    /** macOS's own "record system audio" dialog is up; the recording waits for it. */
    const showSystemAudioDialog = useCallback(() => {
        clearTimer('system-audio-dialog');
        upsertPrompt('system-audio-dialog', 'waiting');
    }, [clearTimer, upsertPrompt]);

    const hideSystemAudioDialog = useCallback(() => {
        removePrompt('system-audio-dialog');
    }, [removePrompt]);

    /** "Call audio and my mic" was chosen but macOS gave no microphone. */
    const showMicrophonePrompt = useCallback(() => {
        if (dismissedRef.current.has('microphone')) return;
        clearTimer('microphone');
        upsertPrompt('microphone', 'needed');
    }, [clearTimer, upsertPrompt]);

    const openSettings = useCallback((kind: PermissionKind) => {
        dismissedRef.current.delete(kind);
        upsertPrompt(kind, 'waiting');
        if (kind === 'input-monitoring') {
            void safeInvoke('accessibility:open-settings');
        } else if (kind === 'microphone') {
            void safeInvoke('microphone:open-settings');
            pollAccess('microphone');
        } else {
            void safeInvoke('screen:open-settings');
            pollAccess('system-audio');
        }
    }, [pollAccess, upsertPrompt]);

    const dismiss = useCallback((kind: PermissionKind) => {
        dismissedRef.current.add(kind);
        if (kind === 'system-audio' || kind === 'microphone') audioPollRef.current.until = 0;
        removePrompt(kind);
    }, [removePrompt]);

    return { prompts, openSettings, dismiss, showSystemAudioPrompt, showSystemAudioDialog, hideSystemAudioDialog, showMicrophonePrompt };
}
