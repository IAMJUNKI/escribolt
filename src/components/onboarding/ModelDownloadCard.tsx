import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Download } from 'lucide-react';
import { modelDownloadPercent, normalizeModelDownloadProgress } from '../LocalSpeechStatus';
import type { ModelDownloadProgress } from '../LocalSpeechStatus';

/**
 * Shows the on-device speech model getting ready: download (with bytes and
 * time left), load, and warm-up. The status comes from the backend's local STT
 * runtime status, which reports stage names and, while downloading, byte
 * progress.
 */

export type ModelStatusLike = {
    status?: string;
    available?: boolean;
    warming?: boolean;
    stage?: string | null;
    message?: string;
    progress?: ModelDownloadProgress | null;
};

type Phase = 'checking' | 'starting' | 'download' | 'load' | 'warm' | 'ready' | 'error';

const STEPS: Array<{ id: 'download' | 'load' | 'warm'; label: string }> = [
    { id: 'download', label: 'Download' },
    { id: 'load', label: 'Load' },
    { id: 'warm', label: 'Warm up' },
];

export function modelPhase(status: ModelStatusLike | null | undefined): Phase {
    if (!status) return 'checking';
    if (status.available === true || status.status === 'ready') return 'ready';
    if (status.status === 'error') return 'error';
    switch (status.stage) {
        case 'downloading-model':
            return 'download';
        case 'loading-model':
        case 'model-loaded':
            return 'load';
        case 'dummy-inference':
        case 'warmup-complete':
            return 'warm';
        default:
            return 'starting';
    }
}

export function modelPhaseLabel(phase: Phase, percent: number | null): string {
    switch (phase) {
        case 'download':
            return percent === null ? 'Downloading' : `${percent}%`;
        case 'load':
            return 'Loading model';
        case 'warm':
            return 'Warming up';
        case 'ready':
            return 'Ready';
        case 'error':
            return 'Needs retry';
        case 'checking':
            return 'Checking';
        default:
            return 'Preparing';
    }
}

export function formatMegabytes(bytes: number): string {
    const mb = bytes / 1_000_000;
    return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export function formatTimeLeft(seconds: number | null): string | null {
    if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
    if (seconds < 50) return 'less than a minute left';
    const minutes = Math.round(seconds / 60);
    return minutes <= 1 ? 'about a minute left' : `about ${minutes} min left`;
}

/** Download speed from the last ~12 seconds of samples, as seconds left. */
export function useSecondsLeft(progress: ModelDownloadProgress | null, active: boolean): number | null {
    const samples = useRef<Array<{ t: number; bytes: number }>>([]);
    const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
    const downloaded = progress?.downloadedBytes ?? null;
    const total = progress?.totalBytes ?? null;

    useEffect(() => {
        if (!active || downloaded === null) {
            samples.current = [];
            setSecondsLeft(null);
            return;
        }
        const now = Date.now();
        const list = samples.current;
        const last = list[list.length - 1];
        if (last && downloaded < last.bytes) list.length = 0;
        list.push({ t: now, bytes: downloaded });
        while (list.length > 2 && now - list[0].t > 12_000) list.shift();
        const first = list[0];
        const elapsed = (now - first.t) / 1000;
        if (!total || elapsed < 2 || downloaded <= first.bytes) {
            setSecondsLeft(null);
            return;
        }
        const rate = (downloaded - first.bytes) / elapsed;
        setSecondsLeft(rate > 0 ? (total - downloaded) / rate : null);
    }, [active, downloaded, total]);

    return secondsLeft;
}

interface ModelDownloadCardProps {
    status: ModelStatusLike | null | undefined;
    onRetry?: () => void;
    retrying?: boolean;
    className?: string;
    /** A control shown at the top right, such as a minimize button. */
    headerAction?: React.ReactNode;
}

export default function ModelDownloadCard({ status, onRetry, retrying = false, className = '', headerAction }: ModelDownloadCardProps) {
    const phase = modelPhase(status);
    const progress = phase === 'download' ? normalizeModelDownloadProgress(status?.progress) : null;
    const percent = modelDownloadPercent(progress);
    const secondsLeft = useSecondsLeft(progress, phase === 'download');
    const activeStepIndex = phase === 'download' ? 0 : phase === 'load' ? 1 : phase === 'warm' ? 2 : phase === 'ready' ? 3 : -1;

    const title = phase === 'ready'
        ? 'Speech model ready'
        : phase === 'error'
            ? 'The speech model could not get ready'
            : phase === 'download'
                ? 'Downloading the speech model'
                : phase === 'load'
                    ? 'Loading the speech model'
                    : phase === 'warm'
                        ? 'Warming up the speech model'
                        : 'Getting the speech model ready';

    let detail: string;
    if (phase === 'error') {
        detail = status?.message || 'Try again. If it keeps failing, check your internet connection.';
    } else if (phase === 'ready') {
        detail = 'Dictation runs on your Mac, even offline.';
    } else if (phase === 'download' && progress) {
        const amount = progress.totalBytes
            ? `${formatMegabytes(progress.downloadedBytes)} of ${formatMegabytes(progress.totalBytes)}`
            : `${formatMegabytes(progress.downloadedBytes)} downloaded`;
        detail = [amount, formatTimeLeft(secondsLeft)].filter(Boolean).join(' · ');
    } else if (phase === 'download') {
        detail = 'This happens once. You can keep setting up while it downloads.';
    } else {
        detail = 'Local speech is preparing. You can keep going while it finishes.';
    }

    const busy = phase !== 'ready' && phase !== 'error';
    const determinate = phase === 'download' && percent !== null;
    const fillWidth = phase === 'ready' ? 100 : determinate ? percent : undefined;

    return (
        <section
            className={`es-ob-card px-4 py-3.5 ${className}`}
            aria-label="On-device speech model"
            aria-busy={busy}
        >
            <div className="flex items-start gap-3">
                <div
                    className="es-ob-status-dot"
                    data-state={phase === 'ready' ? 'done' : busy ? 'current' : undefined}
                    aria-hidden="true"
                >
                    {phase === 'ready' ? <Check size={15} strokeWidth={3} />
                        : phase === 'error' ? <AlertCircle size={15} className="es-ob-danger-text" />
                            : <Download size={15} />}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0 text-sm font-semibold es-ob-text" aria-live="polite">{title}</div>
                        <span
                            className={`es-ob-chip ${phase === 'ready' ? 'es-ob-chip-success' : phase === 'error' ? 'es-ob-chip-danger' : 'es-ob-chip-neutral'}`}
                        >
                            {modelPhaseLabel(phase, percent)}
                        </span>
                        {headerAction}
                    </div>
                    <p className={`mt-0.5 text-xs leading-relaxed ${phase === 'error' ? 'es-ob-danger-text' : 'es-ob-muted'}`}>{detail}</p>

                    {phase !== 'error' ? (
                        <div
                            className="es-ob-progress mt-3"
                            data-indeterminate={busy && !determinate ? 'true' : undefined}
                            role="progressbar"
                            aria-label="Speech model progress"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={fillWidth}
                            aria-valuetext={determinate ? `${percent}% downloaded` : modelPhaseLabel(phase, percent)}
                        >
                            <div className="es-ob-progress-fill" style={fillWidth !== undefined ? { width: `${fillWidth}%` } : undefined} />
                        </div>
                    ) : null}

                    {phase !== 'ready' && phase !== 'error' ? (
                        <ol className="mt-2.5 flex items-center gap-1 text-xs" aria-label="Setup steps">
                            {STEPS.map((step, index) => {
                                const state = index < activeStepIndex ? 'done' : index === activeStepIndex ? 'current' : 'todo';
                                return (
                                    <li key={step.id} className="flex items-center gap-1">
                                        {index > 0 ? <span className="es-ob-muted px-1" aria-hidden="true">·</span> : null}
                                        <span
                                            className={state === 'current' ? 'font-semibold es-ob-text' : state === 'done' ? 'es-ob-accent-text' : 'es-ob-muted'}
                                            aria-current={state === 'current' ? 'step' : undefined}
                                        >
                                            {state === 'done' ? <Check size={11} strokeWidth={3} className="inline -mt-0.5 mr-0.5" aria-hidden="true" /> : null}
                                            {step.label}
                                        </span>
                                    </li>
                                );
                            })}
                        </ol>
                    ) : null}

                    {phase === 'error' && onRetry ? (
                        <button
                            type="button"
                            className="es-ob-button es-ob-button-secondary es-ob-button-sm mt-2.5"
                            disabled={retrying}
                            onClick={onRetry}
                        >
                            {retrying ? 'Retrying…' : 'Try again'}
                        </button>
                    ) : null}
                </div>
            </div>
        </section>
    );
}
