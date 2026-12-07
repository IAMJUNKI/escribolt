import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ArrowLeft,
    ArrowUpRight,
    Check,
    ChevronRight,
    FileText,
    MessageSquare,
    Mic,
    Radio,
    Send,
    Sparkles,
    Video,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Note, RecordingItem, RecordModeStatus } from '../types';
import OnboardingStepLayout from './OnboardingStepLayout';
import { SettingsSwitch } from '../components/SettingsLayout';
import { ipcRenderer } from '../electronBridge';
import { ReadyScene, SceneFrame } from '../components/onboarding/OnboardingScenes';
import type { ModelDownloadProgress } from '../components/LocalSpeechStatus';
import '../components/onboarding/onboarding.css';

type TutorialStepId = 'dictation' | 'recording' | 'quick-note';
type TutorialTaskState = 'pending' | 'active' | 'completed' | 'skipped';
type TutorialTaskStates = Record<TutorialStepId, TutorialTaskState>;
type VoiceActionStatus = {
    mode?: 'dictation' | 'quick-note';
    state?: 'listening' | 'processing' | 'idle' | 'error';
    source?: string;
    message?: string;
};
type RuntimeReadinessStatus = {
    isLocalRoute?: boolean;
    available?: boolean;
    warming?: boolean;
    status?: string;
    message?: string;
    stage?: string | null;
    progress?: ModelDownloadProgress | null;
};
type ShortcutRuntimeStatus = {
    active?: {
        dictationHold?: { display?: string };
        dictationHandsFree?: { display?: string };
        quickNote?: { display?: string };
        recordMode?: { display?: string };
    };
    localSpeech?: RuntimeReadinessStatus;
};

interface OnboardingTutorialProps {
    notes: Note[];
    recordings: RecordingItem[];
    recordModeStatus: RecordModeStatus;
    /** Why the last recording failed, when it did. */
    recordModeError?: string;
    onBack: () => void;
    onComplete: () => void | Promise<void>;
    onProgressChange?: (progress: number) => void;
    /** The meeting detection preference, offered on the meeting step. */
    meetingDetection?: {
        enabled: boolean;
        busy: boolean;
        unavailable: boolean;
        onChange: (enabled: boolean) => void;
    };
}

const TUTORIAL_STEPS: Array<{ id: TutorialStepId; label: string; kicker: string; title: string }> = [
    { id: 'dictation', label: 'Dictate text', kicker: 'Write', title: 'Dictate your first sentence' },
    { id: 'recording', label: 'Record a meeting', kicker: 'Capture', title: 'Record a meeting sample' },
    { id: 'quick-note', label: 'Capture a quick note', kicker: 'Remember', title: 'Capture a quick note' },
];

const INITIAL_TASK_STATES: TutorialTaskStates = {
    dictation: 'active',
    recording: 'pending',
    'quick-note': 'pending',
};

const SAMPLE_AUDIO_URL = `${process.env.PUBLIC_URL || ''}/audio/onboarding-recording-sample.mp3`;

function normalizeShortcutLabel(label: string | undefined, fallback: string) {
    const clean = String(label || '').trim();
    if (!clean || clean.toLowerCase() === 'unavailable') return fallback;
    return clean.replace(/\/Globe/g, '').replace(/\s*\+\s*/g, '+').trim();
}

function cleanDictationLabel(label: string | undefined, fallback: string) {
    return normalizeShortcutLabel(label, fallback).replace(/\s+(hold|toggle)$/i, '').trim();
}

function KeycapBadge({ keys }: { keys: string }) {
    const parts = keys.split('+').map(k => k.trim());
    return (
        <span className="inline-flex items-center gap-1 mx-1 align-baseline">
            {parts.map((k, i) => (
                <React.Fragment key={`${k}-${i}`}>
                    {i > 0 ? <span className="text-xs es-ob-muted font-normal">+</span> : null}
                    <kbd className="es-ob-kbd">{k}</kbd>
                </React.Fragment>
            ))}
        </span>
    );
}

export default function OnboardingTutorial({
    notes,
    recordings,
    recordModeStatus,
    recordModeError = '',
    onBack,
    onComplete,
    onProgressChange,
    meetingDetection,
}: OnboardingTutorialProps) {
    const [activeStep, setActiveStep] = useState<TutorialStepId>('dictation');
    const [taskStates, setTaskStates] = useState<TutorialTaskStates>(INITIAL_TASK_STATES);
    const [showReady, setShowReady] = useState(false);
    const [voiceStatus, setVoiceStatus] = useState<VoiceActionStatus>({});
    const [shortcutsRuntime, setShortcutsRuntime] = useState<ShortcutRuntimeStatus | null>(null);
    const [dictationText, setDictationText] = useState('');
    const [samplePlaybackState, setSamplePlaybackState] = useState<'idle' | 'playing' | 'played'>('idle');
    const [samplePlaybackError, setSamplePlaybackError] = useState('');
    // Set when a meeting recording ends without a transcript, so the step says so
    // instead of waiting for a recording that will never arrive.
    const [recordingFailure, setRecordingFailure] = useState('');
    const previousRecordModeStatusRef = useRef<RecordModeStatus>(recordModeStatus);
    const [sampleCurrentTime, setSampleCurrentTime] = useState(0);
    const [tutorialRecordingId, setTutorialRecordingId] = useState<string | null>(null);
    const [summaryText, setSummaryText] = useState('');
    const [summaryError, setSummaryError] = useState('');
    const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
    const [tutorialQuickNoteId, setTutorialQuickNoteId] = useState<string | null>(null);

    const dictationInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const dictationAttemptStartedRef = useRef(false);
    const dictationTextAtAttemptRef = useRef('');
    const currentDictationTextRef = useRef('');
    const recordingBaselineIdsRef = useRef<Set<string>>(new Set(recordings.map((recording) => recording.id)));
    const noteBaselineIdsRef = useRef<Set<string>>(new Set(notes.map((note) => note.id)));
    const renamedRecordingIdsRef = useRef<Set<string>>(new Set());
    const renamedNoteIdsRef = useRef<Set<string>>(new Set());
    const sampleAudioRef = useRef<HTMLAudioElement | null>(null);

    const activeIndex = TUTORIAL_STEPS.findIndex((step) => step.id === activeStep);
    const tutorialRecording = tutorialRecordingId
        ? recordings.find((recording) => recording.id === tutorialRecordingId) || null
        : null;
    const tutorialQuickNote = tutorialQuickNoteId
        ? notes.find((note) => note.id === tutorialQuickNoteId) || null
        : null;

    const shortcutLabels = useMemo(() => {
        const active = shortcutsRuntime?.active || {};
        return {
            dictationHold: cleanDictationLabel(active.dictationHold?.display, 'fn'),
            dictationHandsFree: cleanDictationLabel(active.dictationHandsFree?.display, 'Fn+Space'),
            record: normalizeShortcutLabel(active.recordMode?.display, 'Ctrl+R'),
            quickNote: normalizeShortcutLabel(active.quickNote?.display, 'Ctrl+N'),
        };
    }, [shortcutsRuntime]);

    const localSpeechPreparing = shortcutsRuntime?.localSpeech?.isLocalRoute === true
        && shortcutsRuntime.localSpeech.available !== true
        && shortcutsRuntime.localSpeech.status !== 'error';

    const activateStep = useCallback((stepId: TutorialStepId) => {
        if (stepId === 'recording') {
            recordingBaselineIdsRef.current = new Set(recordings.map((recording) => recording.id));
            setSamplePlaybackState('idle');
            setSamplePlaybackError('');
        }
        if (stepId === 'quick-note') {
            noteBaselineIdsRef.current = new Set(notes.map((note) => note.id));
        }
        setActiveStep(stepId);
        setTaskStates((previous) => ({
            ...previous,
            [stepId]: previous[stepId] === 'pending' ? 'active' : previous[stepId],
        }));
    }, [notes, recordings]);

    const markCompleted = useCallback((stepId: TutorialStepId) => {
        setTaskStates((previous) => previous[stepId] === 'skipped'
            ? previous
            : { ...previous, [stepId]: 'completed' });
    }, []);

    const moveForward = useCallback((state: 'completed' | 'skipped') => {
        setTaskStates((previous) => ({ ...previous, [activeStep]: state }));
        const next = TUTORIAL_STEPS[activeIndex + 1];
        if (!next) {
            setShowReady(true);
            return;
        }
        activateStep(next.id);
    }, [activeIndex, activeStep, activateStep]);

    const goBack = useCallback(() => {
        if (showReady) {
            setShowReady(false);
            setActiveStep('quick-note');
            return;
        }
        const previous = TUTORIAL_STEPS[activeIndex - 1];
        if (!previous) {
            onBack();
            return;
        }
        setActiveStep(previous.id);
    }, [activeIndex, onBack, showReady]);

    useEffect(() => {
        const progress = showReady ? 1 : activeIndex / TUTORIAL_STEPS.length;
        onProgressChange?.(progress);
    }, [activeIndex, onProgressChange, showReady]);

    const refreshShortcutsRuntime = useCallback(async () => {
        try {
            const result = await ipcRenderer.invoke('shortcuts:get-runtime');
            setShortcutsRuntime(result && typeof result === 'object' ? result : null);
        } catch (_error) {
            setShortcutsRuntime(null);
        }
    }, []);

    useEffect(() => {
        currentDictationTextRef.current = dictationText;
    }, [dictationText]);

    useEffect(() => {
        void refreshShortcutsRuntime();
        const handleVoiceActionStatus = (_event: any, payload: VoiceActionStatus = {}) => {
            setVoiceStatus(payload || {});
            if (payload.mode === 'dictation' && (payload.state === 'listening' || payload.state === 'processing')) {
                if (!dictationAttemptStartedRef.current) {
                    dictationTextAtAttemptRef.current = currentDictationTextRef.current;
                }
                dictationAttemptStartedRef.current = true;
            }
        };
        ipcRenderer.on('voice-action:status', handleVoiceActionStatus);
        return () => ipcRenderer.removeListener('voice-action:status', handleVoiceActionStatus);
    }, [refreshShortcutsRuntime]);

    // Live model status (download bytes, stage) pushed from the main process.
    useEffect(() => {
        const handleLocalSttStatus = (_event: any, payload: any = {}) => {
            const localSpeech = payload?.localSpeech;
            if (!localSpeech || typeof localSpeech !== 'object') return;
            setShortcutsRuntime((previous) => ({ ...(previous || {}), localSpeech: { ...(previous?.localSpeech || {}), ...localSpeech } }));
        };
        ipcRenderer.on('runtime:local-stt-status-changed', handleLocalSttStatus);
        return () => ipcRenderer.removeListener('runtime:local-stt-status-changed', handleLocalSttStatus);
    }, []);

    useEffect(() => {
        if (!localSpeechPreparing) return () => undefined;
        const timer = window.setInterval(() => {
            void refreshShortcutsRuntime();
        }, 3000);
        return () => window.clearInterval(timer);
    }, [localSpeechPreparing, refreshShortcutsRuntime]);

    useEffect(() => {
        if (activeStep === 'dictation') {
            window.setTimeout(() => dictationInputRef.current?.focus(), 120);
        }
    }, [activeStep]);

    useEffect(() => {
        if (!dictationAttemptStartedRef.current) return;
        if (dictationText.trim().length < 3 || dictationText === dictationTextAtAttemptRef.current) return;
        markCompleted('dictation');
    }, [dictationText, markCompleted]);

    // Sync sample audio playback with recording start and stop:
    useEffect(() => {
        if (activeStep !== 'recording') return;
        const audio = sampleAudioRef.current;
        if (!audio) return;

        if (recordModeStatus === 'capturing') {
            audio.currentTime = 0;
            setSamplePlaybackState('playing');
            try {
                const res = audio.play();
                if (res && typeof res.catch === 'function') {
                    res.catch(() => setSamplePlaybackState('played'));
                }
            } catch (_e) {
                setSamplePlaybackState('played');
            }
        } else {
            try { audio.pause(); } catch (_e) {}
            audio.currentTime = 0;
            setSamplePlaybackState('idle');
        }
    }, [activeStep, recordModeStatus]);

    useEffect(() => {
        const previous = previousRecordModeStatusRef.current;
        previousRecordModeStatusRef.current = recordModeStatus;
        if (recordModeStatus === 'capturing') {
            setRecordingFailure('');
            return;
        }
        // Success ends in 'done'; a recording with no speech goes back to
        // 'idle', and any other failure ends in 'error'.
        if (activeStep !== 'recording' || previous !== 'processing') return;
        if (recordModeStatus === 'error') {
            setRecordingFailure(recordModeError || 'The recording could not be transcribed.');
        } else if (recordModeStatus === 'idle') {
            setRecordingFailure('No speech was found in the recording.');
        }
    }, [activeStep, recordModeError, recordModeStatus]);

    useEffect(() => {
        if (activeStep !== 'recording' || tutorialRecordingId) return;
        const newest = recordings
            .filter((recording) => !recordingBaselineIdsRef.current.has(recording.id))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0];
        if (!newest) return;
        setTutorialRecordingId(newest.id);
        markCompleted('recording');
        if (!renamedRecordingIdsRef.current.has(newest.id)) {
            renamedRecordingIdsRef.current.add(newest.id);
            void ipcRenderer.invoke('recordings:update-metadata', { id: newest.id, title: 'Tutorial Recording Sample' });
        }
    }, [activeStep, markCompleted, recordings, tutorialRecordingId]);

    useEffect(() => {
        if (activeStep !== 'quick-note' || tutorialQuickNoteId) return;
        const newest = notes
            .filter((note) => !noteBaselineIdsRef.current.has(note.id))
            .sort((a, b) => Number(b.lastModified || b.createdAt || 0) - Number(a.lastModified || a.createdAt || 0))[0];
        if (!newest) return;
        setTutorialQuickNoteId(newest.id);
        markCompleted('quick-note');
        if (!renamedNoteIdsRef.current.has(newest.id)) {
            renamedNoteIdsRef.current.add(newest.id);
            ipcRenderer.send('save-note', { ...newest, title: 'Tutorial Quick Note', lastModified: Date.now() });
        }
    }, [activeStep, markCompleted, notes, tutorialQuickNoteId]);

    useEffect(() => () => {
        sampleAudioRef.current?.pause();
    }, []);

    const playSample = () => {
        const audio = sampleAudioRef.current;
        setSamplePlaybackError('');
        if (!audio) {
            setSamplePlaybackError('Sample audio is unavailable. Read a short sentence aloud instead.');
            return;
        }
        audio.currentTime = 0;
        setSamplePlaybackState('playing');
        try {
            const res = audio.play();
            if (res && typeof res.catch === 'function') {
                res.catch((error: any) => {
                    setSamplePlaybackError(error?.message || 'Sample audio could not be played.');
                    setSamplePlaybackState('played');
                });
            }
        } catch (error: any) {
            setSamplePlaybackError(error?.message || 'Sample audio could not be played.');
            setSamplePlaybackState('played');
        }
    };

    const generateSummary = async () => {
        if (!tutorialRecordingId || isGeneratingSummary) return;
        setSummaryText('');
        setSummaryError('');
        setIsGeneratingSummary(true);
        try {
            const result = await ipcRenderer.invoke('recordings:generate-summary', { id: tutorialRecordingId, stream: false });
            if (result?.status !== 'success') throw new Error(result?.message || 'Failed to generate summary.');
            setSummaryText(String(result.summary || '').trim());
        } catch (error: any) {
            setSummaryError(error?.message || 'Failed to generate summary.');
        } finally {
            setIsGeneratingSummary(false);
        }
    };

    // Dictation step: a chat app with a message box to dictate into.
    const renderSlackCard = () => {
        const taskComplete = taskStates.dictation === 'completed';
        const listening = voiceStatus.mode === 'dictation' && voiceStatus.state === 'listening';
        const processing = voiceStatus.mode === 'dictation' && voiceStatus.state === 'processing';

        return (
            <div className="w-full max-w-xl mx-auto">
                <div className="es-ob-card-raised text-left overflow-hidden">
                    <MockAppHeader icon={MessageSquare} title="Messages">
                        {taskComplete ? (
                            <span className="es-ob-chip es-ob-chip-success"><Check size={12} strokeWidth={3} /> Dictated</span>
                        ) : listening ? (
                            <span className="es-ob-chip es-ob-chip-success">Listening…</span>
                        ) : processing ? (
                            <span className="es-ob-chip es-ob-chip-neutral">Writing…</span>
                        ) : null}
                    </MockAppHeader>

                    <div className="p-6 space-y-5">
                        <div className="flex items-start gap-3">
                            <EmojiAvatar emoji="👨🏻‍🦰" color="#FDE68A" />
                            <div>
                                <div className="text-xs font-semibold es-ob-text">Lucas</div>
                                <div className="mt-1 inline-block rounded-2xl rounded-tl-md px-3.5 py-2 text-sm es-ob-text es-ob-field">
                                    Hey! How is it going?
                                </div>
                            </div>
                        </div>

                        {/* contentEditable avoids Electron's dark-mode input background override */}
                        <div className="es-ob-field relative flex items-center justify-between px-4 py-3">
                            <div
                                ref={dictationInputRef as any}
                                role="textbox"
                                tabIndex={0}
                                contentEditable
                                suppressContentEditableWarning
                                aria-label={`Hold down ${shortcutLabels.dictationHold}, speak, and release when you're done.`}
                                onInput={(e) => {
                                    const text = (e.currentTarget as HTMLDivElement).textContent || '';
                                    setDictationText(text);
                                }}
                                className="w-full relative z-10 bg-transparent outline-none text-sm es-ob-text min-h-[1.5em] whitespace-nowrap overflow-hidden"
                            />
                            {!dictationText ? (
                                <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-sm es-ob-muted z-20">
                                    Hold <KeycapBadge keys={shortcutLabels.dictationHold} /> and speak
                                </div>
                            ) : null}
                            <button
                                type="button"
                                aria-label="Send message"
                                onClick={() => {
                                    if (dictationText.trim()) markCompleted('dictation');
                                }}
                                className="es-ob-focus ml-2 shrink-0 relative z-10 p-1.5 rounded-lg es-ob-muted hover:opacity-80"
                            >
                                <Send size={15} />
                            </button>
                        </div>

                        {taskComplete ? <div className="sr-only">dictation is working</div> : null}
                    </div>
                </div>
            </div>
        );
    };

    // Recording step: a video call that plays a sample conversation while you record.
    const renderMeetingCard = () => (
        <>
            {renderMeetingSample()}
            {meetingDetection ? (
                <div className="w-full max-w-xl mx-auto mt-4 es-ob-card flex items-center gap-3 px-4 py-3 text-left">
                    <span className="es-ob-status-dot" aria-hidden="true"><Radio size={15} /></span>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold es-ob-text">Offer to record when a call starts</p>
                        <p className="mt-0.5 text-xs leading-relaxed es-ob-muted">
                            {meetingDetection.unavailable
                                ? "Meeting detection isn't available on this Mac. You can try again in Settings › Recordings."
                                : 'When Zoom, Teams, Meet, or another call app starts using your mic, Escribolt asks if you want to record. You can change this in Settings.'}
                        </p>
                    </div>
                    <SettingsSwitch
                        checked={meetingDetection.enabled && !meetingDetection.unavailable}
                        disabled={meetingDetection.busy}
                        ariaLabel="Offer to record when a call starts"
                        onChange={meetingDetection.onChange}
                    />
                </div>
            ) : null}
        </>
    );

    const renderMeetingSample = () => {
        const taskComplete = taskStates.recording === 'completed';
        const isCapturing = recordModeStatus === 'capturing';
        const isPlayingSample = samplePlaybackState === 'playing' || isCapturing;
        const transcriptDone = tutorialRecording !== null || taskComplete;

        // Audio timestamp analysis: Lucas (0 - 8.0s & > 12s), Sarah (8.0s - 12.0s)
        const isSpeakingLucas = isPlayingSample && (
            (sampleCurrentTime >= 0.2 && sampleCurrentTime < 8.0) ||
            (sampleCurrentTime >= 10.2 && sampleCurrentTime < 20.7)
        );
        const isSpeakingSarah = isPlayingSample && (
            (sampleCurrentTime >= 8.0 && sampleCurrentTime < 10.2) ||
            (sampleCurrentTime > 20.7 && sampleCurrentTime < 22.0)
        );

        const header = (
            <MockAppHeader icon={Video} title="Weekly Sync" meta="4 participants">
                {transcriptDone ? (
                    <span className="es-ob-chip es-ob-chip-success"><Check size={12} strokeWidth={3} /> Transcribed</span>
                ) : isCapturing ? (
                    <span className="es-ob-chip es-ob-chip-danger">
                        <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" aria-hidden="true" /> Recording
                    </span>
                ) : null}
            </MockAppHeader>
        );

        if (transcriptDone) {
            return (
                <div className="w-full max-w-xl mx-auto">
                    <div className="es-ob-card-raised overflow-hidden text-left">
                        {header}
                        <div className="p-6 min-h-[290px] flex flex-col justify-between gap-4">
                            <div>
                                <div className="text-sm font-semibold es-ob-text">Transcript</div>
                                <div className="mt-2 text-sm es-ob-muted leading-relaxed max-h-40 overflow-y-auto">
                                    {tutorialRecording?.transcript || 'Weekly Sync transcript has been processed and saved to your recordings.'}
                                </div>
                            </div>

                            <div>
                                <button
                                    type="button"
                                    disabled={isGeneratingSummary}
                                    onClick={generateSummary}
                                    className="es-ob-button es-ob-button-secondary es-ob-button-sm"
                                >
                                    <Sparkles size={13} /> {isGeneratingSummary ? 'Generating…' : 'Generate optional summary'}
                                </button>
                                {summaryText ? (
                                    <div className="mt-3 text-sm es-ob-text es-ob-field p-3 es-md-prose max-w-none max-h-72 overflow-y-auto [&>*:first-child]:mt-0">
                                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{summaryText}</ReactMarkdown>
                                    </div>
                                ) : null}
                                {summaryError ? <p className="mt-2 text-xs es-ob-danger-text">{summaryError}</p> : null}
                            </div>
                        </div>
                    </div>
                </div>
            );
        }

        const people = [
            { name: 'Lucas', emoji: '👨🏻‍🦰', color: '#FDE68A', ring: '#f59e0b', speaking: isSpeakingLucas },
            { name: 'You', emoji: '👨🏽', color: '#BFDBFE', ring: '#3b82f6', speaking: false },
            { name: 'Sarah', emoji: '👩🏻', color: '#FECDD3', ring: '#f43f5e', speaking: isSpeakingSarah },
            { name: 'Mike', emoji: '🧔🏽‍♂️', color: '#A7F3D0', ring: '#10b981', speaking: false },
        ];

        return (
            <div className="w-full max-w-xl mx-auto">
                <div className="es-ob-card-raised overflow-hidden text-left">
                    {header}
                    <div className="p-5 min-h-[290px] space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                            {people.map((person) => (
                                <div
                                    key={person.name}
                                    className="es-ob-field relative flex flex-col items-center justify-center p-5 text-center transition-all duration-300"
                                    style={person.speaking ? {
                                        borderColor: person.ring,
                                        boxShadow: `0 0 0 3px color-mix(in srgb, ${person.ring} 22%, transparent)`,
                                        transform: 'scale(1.02)',
                                    } : undefined}
                                >
                                    <EmojiAvatar emoji={person.emoji} color={person.color} size={48} speaking={person.speaking} />
                                    <div className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold es-ob-text">
                                        <span>{person.name}</span>
                                        <Mic size={11} className={person.speaking ? 'animate-pulse' : 'es-ob-muted'} style={person.speaking ? { color: person.ring } : undefined} />
                                    </div>
                                    {person.speaking ? <span className="sr-only">{person.name} is speaking</span> : null}
                                </div>
                            ))}
                        </div>

                        {samplePlaybackError ? <p className="text-xs es-ob-danger-text">{samplePlaybackError}</p> : null}
                        {recordingFailure && !taskComplete ? (
                            <div className="es-ob-field px-4 py-3 text-left" role="alert">
                                <p className="text-sm font-semibold es-ob-danger-text">That recording didn't produce a transcript</p>
                                <p className="mt-1 text-xs leading-relaxed es-ob-muted">
                                    {recordingFailure} Turn your volume up so the sample can be heard, then press{' '}
                                    <KeycapBadge keys={shortcutLabels.record} /> to try again.
                                </p>
                            </div>
                        ) : null}
                    </div>
                </div>

                {/* Sample conversation: plays while you record */}
                <audio
                    ref={sampleAudioRef}
                    src={SAMPLE_AUDIO_URL}
                    preload="auto"
                    onTimeUpdate={(e) => setSampleCurrentTime(e.currentTarget.currentTime)}
                    onEnded={() => setSamplePlaybackState('played')}
                    onError={() => {
                        setSamplePlaybackError('Sample audio could not be loaded. Read a short sentence aloud instead.');
                        setSamplePlaybackState('played');
                    }}
                />
                <button
                    type="button"
                    disabled={recordModeStatus !== 'capturing'}
                    onClick={playSample}
                    className="sr-only"
                >
                    Play sample
                </button>
            </div>
        );
    };

    // Quick note step: capture a note that pins itself to the screen.
    const renderNoteCard = () => {
        const taskComplete = taskStates['quick-note'] === 'completed';
        const isCapturing = voiceStatus.mode === 'quick-note' && (voiceStatus.state === 'listening' || voiceStatus.state === 'processing');
        const noteTaken = tutorialQuickNote !== null || taskComplete;

        if (noteTaken) {
            return (
                <div className="w-full max-w-xl mx-auto">
                    <div className="es-ob-card-raised p-7 text-left space-y-4">
                        <div className="flex items-start justify-between gap-4">
                            <span className="es-ob-status-dot" data-state="done" aria-hidden="true">
                                <FileText size={15} />
                            </span>
                            <span className="es-ob-chip es-ob-chip-success">
                                Pinned to the top corner <ArrowUpRight size={13} />
                            </span>
                        </div>
                        <div>
                            <h3 className="text-base font-semibold es-ob-text">Quick note saved</h3>
                            <p className="mt-1.5 text-sm es-ob-muted leading-relaxed">
                                Your note is in the top corner of your screen and stays with you across apps until you close it. You'll also find it under Notes in the app.
                            </p>
                            {tutorialQuickNote?.text ? <div className="sr-only">{tutorialQuickNote.text}</div> : null}
                        </div>
                    </div>
                </div>
            );
        }

        return (
            <div className="w-full max-w-xl mx-auto">
                <div className="es-ob-card-raised overflow-hidden text-left">
                    <MockAppHeader icon={FileText} title="Quick Notes">
                        {isCapturing ? <span className="es-ob-chip es-ob-chip-success">Listening…</span> : null}
                    </MockAppHeader>
                    <div className="p-6 space-y-4">
                        <div>
                            <h3 className="text-base font-semibold es-ob-text">Project action items</h3>
                            <ul className="es-task-list mt-3 text-sm leading-[1.7] es-ob-text">
                                <li><span className="es-task-checkbox" aria-hidden="true" />Review Q3 roadmap with the design team</li>
                                <li><span className="es-task-checkbox" aria-hidden="true" />Finalize marketing website copy</li>
                            </ul>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    // Ready screen
    if (showReady) {
        return (
            <div className="es-ob flex-1 min-h-0 flex overflow-hidden">
                <div className="flex-1 min-w-0 overflow-y-auto">
                    <div className="mx-auto flex min-h-full w-full max-w-[500px] flex-col justify-center px-10 py-10">
                        <span className="es-ob-status-dot" data-state="done" aria-hidden="true">
                            <Check size={15} strokeWidth={3} />
                        </span>
                        <h1 className="es-ob-title mt-5">You’re ready</h1>
                        <p className="es-ob-lead mt-3">
                            Escribolt runs in the background. Use these shortcuts from any app.
                        </p>

                        <dl className="mt-8">
                            {[
                                { label: 'Dictate', hint: 'Hold, speak, release', keys: shortcutLabels.dictationHold },
                                { label: 'Hands-free dictation', hint: 'Press to start, press again to stop', keys: shortcutLabels.dictationHandsFree },
                                { label: 'Record a meeting', hint: 'Press to start and stop', keys: shortcutLabels.record },
                                { label: 'Quick note', hint: 'Press, speak, press again', keys: shortcutLabels.quickNote },
                            ].map((item) => (
                                <div key={item.label} className="es-ob-row flex items-center justify-between gap-4 py-3.5">
                                    <div>
                                        <dt className="text-sm font-semibold es-ob-text">{item.label}</dt>
                                        <dd className="mt-0.5 text-xs es-ob-muted">{item.hint}</dd>
                                    </div>
                                    <KeycapBadge keys={item.keys} />
                                </div>
                            ))}
                        </dl>

                        <div className="mt-8 flex items-center justify-between border-t es-global-separator pt-5">
                            <button type="button" onClick={goBack} className="es-ob-button es-ob-button-ghost">
                                <ArrowLeft size={15} /> Back
                            </button>
                            <button type="button" onClick={() => void onComplete()} className="es-ob-button es-ob-button-primary">
                                Open Escribolt <ChevronRight size={15} />
                            </button>
                        </div>
                    </div>
                </div>
                <SceneFrame
                    tone="green"
                    label="Your three shortcuts"
                    sceneKey="ready"
                    className="hidden md:flex w-[46%] max-w-[640px] shrink-0 p-8 border-l es-global-separator"
                >
                    <ReadyScene />
                </SceneFrame>
            </div>
        );
    }

    const activeState = taskStates[activeStep];
    const activeMeta = TUTORIAL_STEPS[activeIndex];

    const subtitle = activeStep === 'dictation' ? (
        <>Click the message box, hold <KeycapBadge keys={shortcutLabels.dictationHold} />, say a sentence, and let go. Your words appear where the cursor is.</>
    ) : activeStep === 'recording' ? (
        <>Press <KeycapBadge keys={shortcutLabels.record} /> to start. A short sample conversation plays; press it again to stop and get a transcript.</>
    ) : (
        <>Press <KeycapBadge keys={shortcutLabels.quickNote} />, say something to remember, and press it again. The note pins itself to your screen.</>
    );

    return (
        <OnboardingStepLayout
            onBack={goBack}
            progress={(
                <ol className="flex items-center gap-1" aria-label="Practice tasks">
                    {TUTORIAL_STEPS.map((step, index) => {
                        const state = taskStates[step.id];
                        const locked = index > activeIndex && state === 'pending';
                        const current = step.id === activeStep;
                        return (
                            <li key={step.id} className="flex items-center gap-1">
                                {index > 0 ? <span className="h-px w-4 bg-current es-ob-muted opacity-40" aria-hidden="true" /> : null}
                                <button
                                    type="button"
                                    disabled={locked}
                                    aria-current={current ? 'step' : undefined}
                                    onClick={() => setActiveStep(step.id)}
                                    className={`es-ob-focus flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-xs font-medium transition-colors disabled:cursor-default ${current ? 'es-ob-text' : 'es-ob-muted'}`}
                                    style={current ? { backgroundColor: 'var(--general-onhover-item-background)' } : undefined}
                                >
                                    <span
                                        className="es-ob-status-dot !h-6 !w-6"
                                        data-state={state === 'completed' ? 'done' : current ? 'current' : undefined}
                                        aria-hidden="true"
                                    >
                                        {state === 'completed' ? <Check size={12} strokeWidth={3} /> : <span className="text-[11px] font-semibold">{index + 1}</span>}
                                    </span>
                                    {step.label}
                                    {state === 'skipped' ? <span className="es-ob-chip es-ob-chip-neutral !px-1.5 !py-0">Later</span> : null}
                                </button>
                            </li>
                        );
                    })}
                </ol>
            )}
            title={activeMeta.title}
            subtitle={subtitle}
            rightAction={(
                <button
                    type="button"
                    onClick={() => moveForward('skipped')}
                    className="es-ob-button es-ob-button-ghost"
                >
                    Do this later
                </button>
            )}
            footer={
                activeState === 'completed' ? (
                    <button
                        type="button"
                        onClick={() => moveForward('completed')}
                        className="es-ob-button es-ob-button-primary"
                    >
                        <span>{activeIndex === TUTORIAL_STEPS.length - 1 ? 'Finish practice' : 'Continue'}</span>
                        <ChevronRight size={15} />
                    </button>
                ) : null
            }
        >
            {activeStep === 'dictation' ? renderSlackCard() : activeStep === 'recording' ? renderMeetingCard() : renderNoteCard()}
        </OnboardingStepLayout>
    );
}

/* ── Small pieces ──────────────────────────────────── */

function EmojiAvatar({ emoji, color, size = 40, speaking = false }: { emoji: string; color: string; size?: number; speaking?: boolean }) {
    return (
        <div
            className={`flex shrink-0 items-center justify-center rounded-full transition-transform duration-300 ${speaking ? 'scale-110' : ''}`}
            style={{ width: size, height: size, backgroundColor: color, fontSize: size * 0.5 }}
            aria-hidden="true"
        >
            {emoji}
        </div>
    );
}

function MockAppHeader({ icon: IconComponent, title, meta, children }: {
    icon: React.ComponentType<{ size?: number; className?: string }>;
    title: string;
    meta?: string;
    children?: React.ReactNode;
}) {
    return (
        <div className="es-ob-card-header flex items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold es-ob-text">
                <span className="flex gap-1.5 mr-1.5" aria-hidden="true">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                </span>
                <IconComponent size={14} className="es-ob-muted" />
                <span>{title}</span>
                {meta ? <span className="font-normal es-ob-muted">{meta}</span> : null}
            </div>
            {children}
        </div>
    );
}
