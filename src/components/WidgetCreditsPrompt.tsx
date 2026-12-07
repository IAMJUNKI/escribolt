import React from 'react';

export const CREDITS_PROMPT_EVENT = 'record-mode:credits-prompt';

export type WidgetCreditsPromptState = {
    visible: boolean;
    recordingId?: string;
    reason?: 'trial-exhausted' | 'quota';
    choice?: '' | 'upgrade' | 'local';
};

/**
 * Above the recording widget when credits run out and the live window is closed,
 * so the user sees it during the call: transcribe on this Mac, or upgrade.
 */
export default function WidgetCreditsPrompt({
    prompt,
    colors,
    onChoose,
}: {
    prompt: WidgetCreditsPromptState;
    colors: { bg: string; border: string; text: string; muted: string };
    onChoose: (choice: 'local' | 'upgrade') => void;
}) {
    if (!prompt.visible || !prompt.reason) return null;
    return (
        <div
            role="alertdialog"
            aria-label={prompt.reason === 'quota' ? 'Meeting hours used up' : 'Free cloud minutes used up'}
            className="relative overflow-hidden rounded-xl border shadow-lg select-none"
            style={{ backgroundColor: colors.bg, borderColor: colors.border, color: colors.text, width: '280px', padding: '10px' }}
        >
            <p className="text-[12px] font-semibold leading-snug">
                {prompt.reason === 'quota' ? "You've used this period's meeting hours" : 'Your free cloud minutes are used up'}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug" style={{ color: colors.muted }}>
                {prompt.choice === 'upgrade'
                    ? 'Still recording. Once you upgrade, it is transcribed in the cloud when you stop.'
                    : 'Still recording, but the live transcript stopped. How should it be transcribed?'}
            </p>
            <div className="mt-2 flex gap-1.5">
                {(prompt.choice === 'upgrade' ? ['upgrade', 'local'] as const : ['local', 'upgrade'] as const).map((choice, index) => (
                    <button
                        key={choice}
                        type="button"
                        className={index === 0
                            ? 'h-7 flex-1 rounded-md bg-[#4CAE6B] px-2 text-[11px] font-semibold text-white transition-all hover:opacity-90 active:scale-95'
                            : 'h-7 flex-1 rounded-md border px-2 text-[11px] font-semibold transition-all hover:opacity-90 active:scale-95'}
                        style={index === 0 ? undefined : { borderColor: colors.border, color: colors.text }}
                        onClick={() => onChoose(choice)}
                    >
                        {choice === 'local' ? 'On this Mac' : 'Change plan'}
                    </button>
                ))}
            </div>
        </div>
    );
}
