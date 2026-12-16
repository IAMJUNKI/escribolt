import React from 'react';
import LocalModelLoadCountdown from './LocalModelLoadCountdown';

export type LocalModelLoad = { estimatedMs: number; startedAt: number };

interface SummaryProgressProps {
    // True once the summary's first words have arrived; children then show them.
    hasText: boolean;
    // Set while the local AI model loads after an idle unload.
    modelLoad?: LocalModelLoad | null;
    children?: React.ReactNode;
}

// The shape of a summary (a heading, a paragraph, a short list), drawn where its text will appear.
const SKELETON_LINES: Array<{ width: string; kind?: 'heading' | 'bullet'; gapAfter?: boolean }> = [
    { width: '38%', kind: 'heading' },
    { width: '92%' },
    { width: '84%' },
    { width: '60%', gapAfter: true },
    { width: '30%', kind: 'heading' },
    { width: '70%', kind: 'bullet' },
    { width: '55%', kind: 'bullet' },
];

/**
 * A summary being generated: one status line in the style of chat's "Thinking…", above
 * placeholder lines where the summary will appear. The streamed text replaces the
 * placeholders in place, so nothing moves when it starts.
 */
export default function SummaryProgress({ hasText, modelLoad = null, children }: SummaryProgressProps) {
    return (
        <div className="w-full min-h-[220px] text-left" aria-busy="true">
            <div className="flex items-center gap-2 mb-4" role="status" aria-live="polite">
                <span className="es-summary-progress-dot" aria-hidden="true" />
                {modelLoad && !hasText ? (
                    <>
                        <span className="sr-only">Loading the local AI model</span>
                        <span aria-hidden="true">
                            <LocalModelLoadCountdown
                                estimatedMs={modelLoad.estimatedMs}
                                startedAt={modelLoad.startedAt}
                                className="text-[13px] font-medium es-summary-progress-text"
                            />
                        </span>
                    </>
                ) : (
                    <span className="text-[13px] font-medium es-summary-progress-text">
                        {hasText ? 'Writing the summary…' : 'Reading the transcript…'}
                    </span>
                )}
            </div>
            {hasText ? children : (
                <div aria-hidden="true" data-testid="summary-skeleton">
                    {SKELETON_LINES.map((line, index) => (
                        <div
                            key={index}
                            className={`flex items-center gap-2 ${line.gapAfter ? 'mb-5' : line.kind === 'heading' ? 'mb-3.5' : 'mb-2'}`}
                        >
                            {line.kind === 'bullet' && <span className="es-summary-skeleton-bullet" />}
                            <div
                                className={`es-summary-skeleton-line ${line.kind === 'heading' ? 'h-[13px]' : 'h-[10px]'}`}
                                style={{ width: line.width }}
                            />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
