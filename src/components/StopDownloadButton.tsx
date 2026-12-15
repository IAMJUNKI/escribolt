import React from 'react';
import { X } from 'lucide-react';

const CONFIRM_FOR_MS = 4000;

/**
 * Stops a model download. Stopping deletes what was downloaded so far, so the
 * first press asks, and a second press within a few seconds stops it.
 */
export default function StopDownloadButton({
    modelLabel,
    stopping = false,
    compact = false,
    onStop,
}: {
    modelLabel: string;
    stopping?: boolean;
    /** An icon until pressed (the models table); otherwise a labelled button. */
    compact?: boolean;
    onStop: () => void;
}) {
    const [confirming, setConfirming] = React.useState(false);

    React.useEffect(() => {
        if (!confirming) return undefined;
        const timer = window.setTimeout(() => setConfirming(false), CONFIRM_FOR_MS);
        return () => window.clearTimeout(timer);
    }, [confirming]);

    if (stopping) {
        return <span className="text-[11px] es-general-secondary-text" role="status">Stopping…</span>;
    }
    if (confirming) {
        return (
            <button
                type="button"
                className="inline-flex h-6 items-center rounded-full bg-red-600 px-2.5 text-[11px] font-semibold text-white hover:bg-red-700"
                aria-label={`Stop downloading ${modelLabel} and delete what was downloaded`}
                onClick={() => { setConfirming(false); onStop(); }}
            >
                Stop and delete
            </button>
        );
    }
    return compact ? (
        <button
            type="button"
            className="inline-flex h-5 w-5 items-center justify-center rounded-full es-general-secondary-text es-general-item-hover"
            aria-label={`Stop downloading ${modelLabel}`}
            title="Stop downloading"
            onClick={() => setConfirming(true)}
        >
            <X size={12} strokeWidth={2.5} />
        </button>
    ) : (
        <button
            type="button"
            className="inline-flex h-6 items-center rounded-full border es-global-outline px-2.5 text-[11px] font-medium es-general-text es-general-item-hover"
            aria-label={`Stop downloading ${modelLabel}`}
            onClick={() => setConfirming(true)}
        >
            Stop
        </button>
    );
}
