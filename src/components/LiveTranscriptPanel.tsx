import React, { useEffect, useRef } from 'react';
import { SpeakerParagraphs, TranscriptBubble, buildSpeakerColors, parseSpeakerTranscript, type SpeakerParagraph } from './SpeakerTranscript';

/** Mirrors the snapshot sent by src/main/recordMode/liveMeetingTranscriber.js. */
export type LiveTranscriptUpdate = {
    recordingId?: string;
    /** What a resumed meeting already said before this recording. */
    previousText?: string;
    state: 'connecting' | 'live' | 'reconnecting' | 'unavailable' | 'finished';
    labelMode?: 'off' | 'me-them' | 'speakers';
    diarized?: boolean;
    hasMicrophone?: boolean;
    paragraphs: Array<{ label: string | null; text: string }>;
    partial: { text: string } | null;
    /** The finished words as "Label: text" paragraphs. */
    text?: string;
    seconds?: number;
    complete?: boolean;
    /** Why live transcription stopped (the server refused the stream). */
    unavailableReason?: 'trial-exhausted' | 'quota' | 'auth' | '';
    /** What the user chose after credits ran out (set by the main process). */
    creditsChoice?: 'local' | 'upgrade' | '';
    error?: string;
};

export const LIVE_TRANSCRIPT_EVENT = 'record-mode:live-transcript';

const STATE_LABELS: Record<LiveTranscriptUpdate['state'], string> = {
    connecting: 'Connecting…',
    live: 'Live',
    reconnecting: 'Reconnecting…',
    unavailable: 'Live transcript paused',
    finished: 'Finishing up…',
};

function formatElapsed(seconds = 0) {
    const total = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(total / 60);
    const rest = String(total % 60).padStart(2, '0');
    return `${minutes}:${rest}`;
}

/** Still reading the end: within a few lines of the bottom. */
export type CreditsReason = 'trial-exhausted' | 'quota';

/** The credits reason when the live stream was refused for credits, else null. */
export function creditsReasonOf(update: Pick<LiveTranscriptUpdate, 'state' | 'unavailableReason'> | null | undefined): CreditsReason | null {
    if (!update || update.state !== 'unavailable') return null;
    return update.unavailableReason === 'trial-exhausted' || update.unavailableReason === 'quota' ? update.unavailableReason : null;
}

const CREDITS_PRIMARY_BUTTON = 'h-8 rounded-lg bg-[#4CAE6B] px-3 text-[12px] font-semibold text-white transition-all hover:opacity-90 active:scale-95';
const CREDITS_SECONDARY_BUTTON = 'h-8 rounded-lg border px-3 text-[12px] font-semibold transition-all es-general-item-hover active:scale-95';

export const CREDITS_TITLES: Record<CreditsReason, string> = {
    'trial-exhausted': 'Your free cloud minutes are used up',
    quota: "You've used this period's meeting hours",
};

/**
 * Credits ran out while the meeting records: say so now (not after it ends) and
 * let the user pick how it gets transcribed. The live window shows it under the
 * transcript; with that window closed, the recording widget shows it instead.
 */
export function CreditsNotice({
    reason,
    choice,
    onUseLocal,
    onUpgrade,
    className = '',
}: {
    reason: CreditsReason;
    choice: string;
    onUseLocal?: () => void;
    onUpgrade?: () => void;
    className?: string;
}) {
    if (choice === 'local') {
        return (
            <div role="status" className={`rounded-2xl border px-4 py-3 text-[13px] leading-relaxed ${className}`} style={{ borderColor: 'var(--es-border)', backgroundColor: 'var(--es-surface, transparent)' }}>
                <p className="font-semibold">This meeting will be transcribed on this Mac</p>
                <p className="mt-0.5" style={{ color: 'var(--es-muted)' }}>It keeps recording. The transcript appears when you stop.</p>
            </div>
        );
    }
    return (
        <div
            role="alert"
            className={`relative rounded-2xl border px-4 py-3 text-[13px] leading-relaxed ${className}`}
            style={{ borderColor: 'var(--es-border)', backgroundColor: 'var(--input-background)', color: 'var(--es-text)' }}
        >
            <p className="font-semibold">{CREDITS_TITLES[reason]}</p>
            <p className="mt-0.5" style={{ color: 'var(--es-muted)' }}>
                The meeting is still recording, but the live transcript has stopped. Choose how to transcribe it:
            </p>
            {choice === 'upgrade' ? (
                <p className="mt-1.5 text-[12px]" style={{ color: 'var(--es-muted)' }}>
                    Once your plan is upgraded, the meeting is transcribed in the cloud when you stop.
                </p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap gap-2">
                {/* After "Change plan" was picked once, it becomes the main action. */}
                {choice === 'upgrade' ? (
                    <>
                        <button type="button" className={CREDITS_PRIMARY_BUTTON} onClick={onUpgrade}>Change plan</button>
                        <button type="button" className={CREDITS_SECONDARY_BUTTON} style={{ borderColor: 'var(--es-border)' }} onClick={onUseLocal}>
                            Transcribe on this Mac
                        </button>
                    </>
                ) : (
                    <>
                        <button type="button" className={CREDITS_PRIMARY_BUTTON} onClick={onUseLocal}>Transcribe on this Mac</button>
                        <button type="button" className={CREDITS_SECONDARY_BUTTON} style={{ borderColor: 'var(--es-border)' }} onClick={onUpgrade}>
                            Change plan
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

export function isNearBottom(scroller: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>) {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
}

/**
 * The live transcript inside a meeting's Transcript tab while it is being recorded.
 * Follows new words as they arrive unless the reader scrolls up to reread.
 */
export default function LiveTranscriptView({
    update,
    showStatus = true,
    onRenameSpeaker,
    onUseLocal,
    onUpgrade,
    showCreditsNotice = false,
}: {
    update: LiveTranscriptUpdate | null;
    /** Only the live window shows the credits notice (under the transcript). */
    showCreditsNotice?: boolean;
    /** Credits ran out: transcribe this meeting on this Mac when it ends. */
    onUseLocal?: () => void;
    /** Credits ran out: open the plans. */
    onUpgrade?: () => void;
    /** The live meeting window shows its own timer, so it hides this line. */
    showStatus?: boolean;
    /** Click a speaker's name to rename them (in this meeting, live and saved). */
    onRenameSpeaker?: (from: string, to: string) => void;
}) {
    const endRef = useRef<HTMLDivElement | null>(null);
    const followRef = useRef(true);
    const paragraphs = update?.paragraphs || [];
    const state = update?.state || 'connecting';
    const live = state === 'live';
    const creditsReason = creditsReasonOf(update);
    const previousParagraphs: SpeakerParagraph[] = update?.previousText
        ? (parseSpeakerTranscript(update.previousText)
            || update.previousText.split(/\n{2,}/).filter((part) => part.trim()).map((text) => ({ label: null, text: text.trim() })))
        : [];
    // One colour per speaker across the resumed part and the new words.
    const colors = buildSpeakerColors([...previousParagraphs, ...paragraphs]);

    const scrollerRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        const scroller = endRef.current?.closest('[data-live-scroll]') as HTMLElement | null
            || (endRef.current?.parentElement?.closest('.overflow-auto, .overflow-y-auto') as HTMLElement | null);
        scrollerRef.current = scroller;
        if (!scroller) return undefined;
        const handleScroll = () => {
            followRef.current = isNearBottom(scroller);
        };
        scroller.addEventListener('scroll', handleScroll);
        return () => scroller.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        // Scroll the whole way down, past the space kept free for the ask bar,
        // so the newest words sit above it and following stays on.
        const scroller = scrollerRef.current;
        if (followRef.current && scroller) scroller.scrollTop = scroller.scrollHeight;
    }, [update]);

    return (
        <section aria-label="Live transcript" className="text-sm leading-relaxed es-writing-text">
            <div className={`mb-3 flex items-center gap-2 text-[11px] ${showStatus ? '' : 'hidden'}`} style={{ color: 'var(--es-muted)' }} role="status">
                <span
                    aria-hidden="true"
                    className={`inline-block h-2 w-2 rounded-full ${live ? 'animate-pulse' : ''}`}
                    style={{ backgroundColor: live ? '#E5484D' : 'var(--es-muted)' }}
                />
                <span>
                    {STATE_LABELS[state]}
                    {update?.seconds ? ` · ${formatElapsed(update.seconds)}` : ''}
                </span>
            </div>
            {previousParagraphs.length ? (
                <div className="mb-4">
                    <SpeakerParagraphs paragraphs={previousParagraphs} colors={colors} onRename={onRenameSpeaker} />
                    <div className="mt-4 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--es-muted)' }}>
                        <span className="h-px flex-1" style={{ backgroundColor: 'var(--es-border)' }} />
                        Resumed
                        <span className="h-px flex-1" style={{ backgroundColor: 'var(--es-border)' }} />
                    </div>
                </div>
            ) : null}
            {!paragraphs.length && !update?.partial && !creditsReason ? (
                <p style={{ color: 'var(--es-muted)' }}>
                    {state === 'unavailable'
                        ? 'The meeting is still being recorded and will be transcribed when you stop.'
                        : 'Listening… words appear here as people speak.'}
                </p>
            ) : null}
            <SpeakerParagraphs paragraphs={paragraphs} colors={colors} onRename={onRenameSpeaker} />
            {update?.partial ? (
                // Words still being heard: a faded bubble until Deepgram settles them.
                <div className="mt-1.5" aria-label="Still listening">
                    <TranscriptBubble muted>{update.partial.text}</TranscriptBubble>
                </div>
            ) : null}
            {update?.complete === false && !creditsReason ? (
                <p className="mt-4 text-[11px]" style={{ color: 'var(--es-muted)' }}>
                    Some audio was missed live. The full recording will be transcribed when you stop.
                </p>
            ) : null}
            {creditsReason && showCreditsNotice ? (
                <CreditsNotice
                    className="mt-5"
                    reason={creditsReason}
                    choice={update?.creditsChoice || ''}
                    onUseLocal={onUseLocal}
                    onUpgrade={onUpgrade}
                />
            ) : null}
            <div ref={endRef} />
        </section>
    );
}
