import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import ModelDownloadCard, { modelPhase, modelPhaseLabel } from './ModelDownloadCard';
import type { ModelStatusLike } from './ModelDownloadCard';
import { modelDownloadPercent, normalizeModelDownloadProgress } from '../LocalSpeechStatus';

const READY_VISIBLE_MS = 4000;

interface ModelStatusPanelProps {
    status: ModelStatusLike | null | undefined;
    onRetry?: () => void;
    retrying?: boolean;
}

/**
 * The speech model's progress, floating in the bottom-right corner while the
 * rest of onboarding goes on. It can be minimized to a small pill. It never
 * shows if the model was already ready, and once the model becomes ready it
 * says so for a few seconds and then goes away.
 */
export default function ModelStatusPanel({ status, onRetry, retrying = false }: ModelStatusPanelProps) {
    const phase = modelPhase(status);
    const [collapsed, setCollapsed] = useState(false);
    const [hidden, setHidden] = useState(false);
    const sawWork = useRef(false);

    if (phase !== 'ready' && phase !== 'checking') sawWork.current = true;

    useEffect(() => {
        if (phase !== 'ready') {
            setHidden(false);
            return undefined;
        }
        const timer = window.setTimeout(() => setHidden(true), READY_VISIBLE_MS);
        return () => window.clearTimeout(timer);
    }, [phase]);

    if (!sawWork.current || hidden) return null;

    const percent = phase === 'download' ? modelDownloadPercent(normalizeModelDownloadProgress(status?.progress)) : null;

    if (collapsed && phase !== 'error') {
        return (
            <button
                type="button"
                onClick={() => setCollapsed(false)}
                className="es-ob-floating es-ob-floating-pill es-ob-focus"
                aria-label={`Speech model: ${modelPhaseLabel(phase, percent)}. Show details`}
            >
                <ProgressRing percent={phase === 'ready' ? 100 : percent} />
                <span className="text-xs font-semibold es-ob-text">Speech model</span>
                <span className="text-xs es-ob-muted">{modelPhaseLabel(phase, percent)}</span>
            </button>
        );
    }

    return (
        <div className="es-ob-floating es-ob-floating-card">
            <ModelDownloadCard
                status={status}
                onRetry={onRetry}
                retrying={retrying}
                className="!border-0 !rounded-[inherit]"
                headerAction={phase !== 'error' ? (
                    <button
                        type="button"
                        onClick={() => setCollapsed(true)}
                        className="es-ob-focus -mr-1 rounded-md p-1 es-ob-muted hover:opacity-80"
                        aria-label="Minimize"
                        title="Minimize"
                    >
                        <ChevronDown size={15} />
                    </button>
                ) : null}
            />
        </div>
    );
}

/** A small ring: filled to the percent, or spinning when there's no percent. */
export function ProgressRing({ percent }: { percent: number | null }) {
    const r = 8;
    const circumference = 2 * Math.PI * r;
    const known = percent !== null;
    return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className={known ? undefined : 'animate-spin'}>
            <circle cx="10" cy="10" r={r} fill="none" stroke="var(--global-outlines)" strokeWidth="2.5" />
            <circle
                cx="10"
                cy="10"
                r={r}
                fill="none"
                stroke="#4CAE6B"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - (known ? percent! : 30) / 100)}
                transform="rotate(-90 10 10)"
                style={{ transition: 'stroke-dashoffset 450ms ease' }}
            />
        </svg>
    );
}
