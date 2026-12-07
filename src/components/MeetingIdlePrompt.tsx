import React, { useEffect, useState } from 'react';

export const IDLE_PROMPT_EVENT = 'record-mode:idle-prompt';

export type IdlePromptState = {
    visible: boolean;
    recordingId?: string;
    silentSeconds?: number;
    /** When the meeting stops by itself if nobody answers (ms since epoch). */
    stopsAt?: number;
};

function formatCountdown(ms: number) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * The recording widget's "Still in a meeting?" card, shown after a long
 * silence. The bar runs down to the automatic stop.
 */
export default function MeetingIdlePrompt({
    prompt,
    colors,
    onKeep,
    onStop,
    now: nowOverride,
}: {
    prompt: IdlePromptState;
    colors: { bg: string; border: string; text: string; muted: string };
    onKeep: () => void;
    onStop: () => void;
    /** Tests pass a fixed clock. */
    now?: number;
}) {
    const [tick, setTick] = useState(() => Date.now());
    useEffect(() => {
        if (!prompt.visible || nowOverride !== undefined) return undefined;
        const timer = window.setInterval(() => setTick(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [prompt.visible, nowOverride]);

    if (!prompt.visible) return null;
    const now = nowOverride ?? tick;
    const remaining = Math.max(0, (prompt.stopsAt || now) - now);
    const minutes = Math.max(1, Math.round((prompt.silentSeconds || 600) / 60));

    return (
        <div
            role="alertdialog"
            aria-label="Still in a meeting?"
            className="relative overflow-hidden rounded-xl border shadow-lg select-none"
            style={{ backgroundColor: colors.bg, borderColor: colors.border, color: colors.text, width: '280px', padding: '10px 10px 12px' }}
        >
            <p className="text-[12px] font-semibold leading-snug">Still in a meeting?</p>
            <p className="mt-0.5 text-[11px] leading-snug" style={{ color: colors.muted }}>
                No one has spoken for {minutes} min. The recording stops and is saved in {formatCountdown(remaining)}.
            </p>
            <div className="mt-2 flex gap-1.5">
                <button
                    type="button"
                    className="h-7 flex-1 rounded-md bg-[#4CAE6B] px-2 text-[11px] font-semibold text-white transition-all hover:opacity-90 active:scale-95"
                    onClick={onKeep}
                >
                    Keep recording
                </button>
                <button
                    type="button"
                    className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold transition-all hover:opacity-90 active:scale-95"
                    style={{ borderColor: colors.border, color: colors.text }}
                    onClick={onStop}
                >
                    <span aria-hidden="true" className="inline-block h-2 w-2 rounded-[2px] bg-[#ef4444]" />
                    Stop now
                </button>
            </div>
            <div className="absolute bottom-0 left-0 h-[2px] w-full bg-stone-500/10">
                <div
                    className="h-full bg-[#4CAE6B]"
                    style={{ width: `${Math.min(100, (remaining / 120000) * 100)}%`, transition: 'width 1s linear' }}
                />
            </div>
        </div>
    );
}
