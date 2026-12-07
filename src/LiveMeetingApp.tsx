import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { ipcRenderer, isElectronBridgeAvailable } from './electronBridge';
import LiveTranscriptView, { LIVE_TRANSCRIPT_EVENT, type LiveTranscriptUpdate } from './components/LiveTranscriptPanel';
import { MeetingAskBar, MeetingRecordButton } from './components/MeetingChat';
import CopyTextButton from './components/CopyTextButton';

export type LiveMeetingChat = {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    isLoading: boolean;
};

/** State kept by src/main/windows/liveMeetingWindow.js. */
export type LiveMeetingState = {
    recordingId: string;
    title: string;
    startedAt: number;
    /** This recording continues an earlier meeting (Resume). */
    resumed?: boolean;
    phase: 'live' | 'saved' | 'interrupted';
    update: LiveTranscriptUpdate | null;
    chat?: LiveMeetingChat | null;
};

export const LIVE_MEETING_STATE_EVENT = 'live-meeting:state';

function resolveTheme(settings: any): 'white' | 'black' {
    if (settings?.effectiveTheme === 'white' || settings?.effectiveTheme === 'black') return settings.effectiveTheme;
    if (settings?.theme === 'white' || settings?.theme === 'black') return settings.theme;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: light)').matches ? 'white' : 'black';
    }
    return 'black';
}

export function formatMeetingClock(ms: number) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, '0');
    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

function ChatThread({ chat }: { chat: LiveMeetingChat | null | undefined }) {
    const endRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (endRef.current && typeof endRef.current.scrollIntoView === 'function') endRef.current.scrollIntoView({ block: 'end' });
    }, [chat]);
    const messages = chat?.messages || [];
    if (!messages.length) {
        return <p className="text-sm" style={{ color: 'var(--es-muted)' }}>Ask anything about this meeting while it happens.</p>;
    }
    return (
        <div className="space-y-4 text-sm leading-relaxed" aria-label="Meeting chat">
            {messages.map((message, index) => (
                message.role === 'user' ? (
                    <div key={index} className="flex justify-end">
                        <p className="max-w-[85%] rounded-2xl px-3.5 py-2 es-user-message-bubble">{message.content}</p>
                    </div>
                ) : (
                    <div key={index} className="es-md-prose es-writing-text max-w-none">
                        {message.content ? (
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
                        ) : (
                            <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--es-muted)' }}>
                                <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Thinking…
                            </span>
                        )}
                    </div>
                )
            ))}
            <div ref={endRef} />
        </div>
    );
}

/**
 * The live meeting window: title, timer, the transcript as it happens, a chat
 * about the meeting, and Stop (Resume once the meeting has ended).
 */
export function LiveMeetingView({
    meeting,
    update,
    now,
    stopping,
    onStop,
    onResume,
    onAsk,
    onOpenMeeting,
    onClose,
    onRenameSpeaker,
    onCreditsChoice,
}: {
    meeting: LiveMeetingState | null;
    update: LiveTranscriptUpdate | null;
    now: number;
    stopping: boolean;
    onStop: () => void;
    onResume: () => void;
    onAsk: (prompt: string) => void;
    onOpenMeeting: () => void;
    onClose: () => void;
    /** Rename a speaker while the meeting is live. */
    onRenameSpeaker?: (from: string, to: string) => void;
    /** Credits ran out: transcribe on this Mac, or upgrade. */
    onCreditsChoice?: (choice: 'local' | 'upgrade') => void;
}) {
    const [tab, setTab] = useState<'transcript' | 'chat'>('transcript');
    const live = meeting?.phase === 'live';
    const startedAt = meeting?.startedAt || now;
    const startedLabel = new Date(startedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const chat = meeting?.chat || null;
    const hasChat = !!chat?.messages?.length;
    const ask = (prompt: string) => {
        onAsk(prompt);
        setTab('chat');
    };

    return (
        <div className="relative flex h-screen flex-col es-general-background es-general-text">
            <div className="flex h-10 shrink-0 items-center justify-end gap-1 px-2" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
                <CopyTextButton
                    label="Copy transcript"
                    getText={() => [update?.previousText, update?.text].map((part) => String(part || '').trim()).filter(Boolean).join('\n\n')}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md es-general-item-hover disabled:opacity-40"
                    style={{ WebkitAppRegion: 'no-drag', color: 'var(--es-muted)' } as React.CSSProperties}
                    iconSize={14}
                />
                <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md es-general-item-hover"
                    style={{ WebkitAppRegion: 'no-drag', color: 'var(--es-muted)' } as React.CSSProperties}
                    onClick={onOpenMeeting}
                    aria-label="Open in Escribolt"
                    title="Open in Escribolt"
                >
                    <ExternalLink size={14} aria-hidden="true" />
                </button>
                <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md es-general-item-hover"
                    style={{ WebkitAppRegion: 'no-drag', color: 'var(--es-muted)' } as React.CSSProperties}
                    onClick={onClose}
                    aria-label="Close window"
                    title="Close (the meeting keeps recording)"
                >
                    <X size={15} aria-hidden="true" />
                </button>
            </div>
            <header className="px-6">
                <h1 className="truncate text-[22px] font-semibold leading-tight">{meeting?.title || 'Meeting'}</h1>
                <div className="mt-2 flex items-center gap-2 text-xs" style={{ color: 'var(--es-muted)' }}>
                    <span className="rounded-md border px-2 py-0.5" style={{ borderColor: 'var(--es-border)' }}>
                        {meeting?.resumed ? 'Resumed' : 'Started'} · {startedLabel}
                    </span>
                    <span className="inline-flex items-center gap-1.5" role="timer" aria-label="Meeting length">
                        <span
                            aria-hidden="true"
                            className={`inline-block h-2 w-2 rounded-full ${live ? 'animate-pulse' : ''}`}
                            style={{ backgroundColor: live ? '#E5484D' : 'var(--es-muted)' }}
                        />
                        {live ? formatMeetingClock(now - startedAt) : (meeting?.phase === 'interrupted' ? 'Cut off' : 'Ended')}
                    </span>
                </div>
            </header>
            {/* Tabs only once there is a chat; until then the window is just the transcript. */}
            {hasChat ? (
            <nav className="mt-4 flex gap-5 border-b px-6 text-[13px] font-semibold" style={{ borderColor: 'var(--es-border)' }} role="tablist">
                {(['transcript', 'chat'] as const).map((key) => (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={tab === key}
                        className="-mb-px border-b-2 pb-2"
                        style={{ borderColor: tab === key ? 'var(--es-text)' : 'transparent', color: tab === key ? 'var(--es-text)' : 'var(--es-muted)' }}
                        onClick={() => setTab(key)}
                    >
                        {key === 'transcript' ? 'Transcript' : 'Chat'}
                    </button>
                ))}
            </nav>
            ) : null}
            <main className={`min-h-0 flex-1 overflow-y-auto px-6 pb-32 ${hasChat ? 'pt-4' : 'mt-4 border-t pt-4'}`} style={{ borderColor: 'var(--es-border)' }} data-live-scroll>
                {tab === 'chat' && hasChat ? <ChatThread chat={chat} /> : <LiveTranscriptView
                        update={update}
                        showStatus={false}
                        showCreditsNotice
                        onRenameSpeaker={live ? onRenameSpeaker : undefined}
                        onUseLocal={() => onCreditsChoice && onCreditsChoice('local')}
                        onUpgrade={() => onCreditsChoice && onCreditsChoice('upgrade')}
                    />}
            </main>
            <MeetingAskBar
                className="px-4"
                meetingTitle={meeting?.title || 'this meeting'}
                placeholder="Ask anything..."
                suggestions={false}
                disabled={chat?.isLoading === true}
                onSend={ask}
                leading={live ? (
                    <MeetingRecordButton mode="stop" onClick={onStop} disabled={stopping} />
                ) : meeting ? (
                    <MeetingRecordButton mode="resume" onClick={onResume} />
                ) : null}
            />
        </div>
    );
}

export default function LiveMeetingApp() {
    const [meeting, setMeeting] = useState<LiveMeetingState | null>(null);
    const [update, setUpdate] = useState<LiveTranscriptUpdate | null>(null);
    const [theme, setTheme] = useState<'white' | 'black'>(() => resolveTheme(null));
    const [now, setNow] = useState(() => Date.now());
    const [stopping, setStopping] = useState(false);

    useEffect(() => {
        if (!isElectronBridgeAvailable()) return undefined;
        let mounted = true;
        ipcRenderer.invoke('live-meeting:get-state').then((state: LiveMeetingState | null) => {
            if (!mounted || !state) return;
            setMeeting(state);
            if (state.update) setUpdate(state.update);
        }).catch(() => undefined);
        ipcRenderer.invoke('get-ui-settings').then((settings: any) => {
            if (mounted) setTheme(resolveTheme(settings));
        }).catch(() => undefined);

        const handleState = (_event: any, state: LiveMeetingState | null) => {
            if (!state) return;
            setMeeting(state);
            if (state.phase !== 'live') setStopping(false);
            if (state.phase === 'live' && !state.update) setUpdate(null);
        };
        const handleUpdate = (_event: any, next: LiveTranscriptUpdate) => {
            if (next && Array.isArray(next.paragraphs)) setUpdate(next);
        };
        const handleSettings = (_event: any, settings: any) => setTheme(resolveTheme(settings));
        ipcRenderer.on(LIVE_MEETING_STATE_EVENT, handleState);
        ipcRenderer.on(LIVE_TRANSCRIPT_EVENT, handleUpdate);
        ipcRenderer.on('ui-settings-updated', handleSettings);
        return () => {
            mounted = false;
            ipcRenderer.removeListener(LIVE_MEETING_STATE_EVENT, handleState);
            ipcRenderer.removeListener(LIVE_TRANSCRIPT_EVENT, handleUpdate);
            ipcRenderer.removeListener('ui-settings-updated', handleSettings);
        };
    }, []);

    useEffect(() => {
        if (meeting?.phase !== 'live') return undefined;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [meeting?.phase]);

    return (
        <div className={`es-dashboard es-theme-${theme}`}>
            <LiveMeetingView
                meeting={meeting}
                update={update}
                now={now}
                stopping={stopping}
                onStop={() => {
                    setStopping(true);
                    ipcRenderer.send('record-widget:stop-recording');
                }}
                onResume={() => ipcRenderer.send('live-meeting:resume')}
                onAsk={(prompt) => ipcRenderer.send('live-meeting:ask', { prompt })}
                onOpenMeeting={() => ipcRenderer.send('live-meeting:open-in-dashboard')}
                onClose={() => window.close()}
                onCreditsChoice={(choice) => {
                    if (meeting?.recordingId) ipcRenderer.send('live-meeting:credits-choice', { recordingId: meeting.recordingId, choice });
                }}
                onRenameSpeaker={(from, to) => {
                    if (meeting?.recordingId) ipcRenderer.send('live-meeting:rename-speaker', { recordingId: meeting.recordingId, from, to });
                }}
            />
        </div>
    );
}
