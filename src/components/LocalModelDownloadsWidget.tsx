import React from 'react';
import { AlertCircle, Check, ChevronDown, Download, X } from 'lucide-react';
import './onboarding/onboarding.css';
import { formatTimeLeft, useSecondsLeft } from './onboarding/ModelDownloadCard';
import { ProgressRing } from './onboarding/ModelStatusPanel';
import StopDownloadButton from './StopDownloadButton';
import { ipcRenderer } from '../electronBridge';
import {
    formatModelBytes,
    isDownloading,
    localModelDownloadPercent,
    notifyLocalModelsChanged,
    onLocalModelsChanged,
    type LocalModel,
    type LocalModelsPayload,
} from '../utils/localModels';

const POLL_WHILE_DOWNLOADING_MS = 1000;
const READY_VISIBLE_MS = 8000;

type Finished = { model: LocalModel; outcome: 'ready' | 'error'; message?: string };

/**
 * On-device model downloads, floating in the bottom-right corner while you keep
 * working, like the speech model during onboarding. Shows progress and time
 * left, can be minimized, and can stop a download (which deletes what it left).
 * When one finishes it says so for a few seconds, with a button to use it.
 */
export default function LocalModelDownloadsWidget({
    hidden = false,
    onUse,
    onOpenModels,
}: {
    /** Hidden while Settings > On-device models is open: it shows the same progress. */
    hidden?: boolean;
    onUse: (model: LocalModel) => Promise<unknown> | void;
    onOpenModels: () => void;
}) {
    const [models, setModels] = React.useState<LocalModel[]>([]);
    const [finished, setFinished] = React.useState<Finished[]>([]);
    const [collapsed, setCollapsed] = React.useState(false);
    const watching = React.useRef(new Map<string, LocalModel>());
    const mounted = React.useRef(true);

    const refresh = React.useCallback(async () => {
        try {
            const payload = (await ipcRenderer.invoke('local-models:list')) as LocalModelsPayload | null;
            if (!mounted.current || !payload || payload.status !== 'success') return;
            setModels([...(payload.stt || []), ...(payload.llm || [])]);
        } catch (_error) {
            // The engine may be restarting; the next refresh will tell.
        }
    }, []);

    React.useEffect(() => {
        mounted.current = true;
        void refresh();
        const stop = onLocalModelsChanged(() => { void refresh(); });
        return () => { mounted.current = false; stop(); };
    }, [refresh]);

    const active = models.filter(isDownloading);
    const anyActive = active.length > 0;
    React.useEffect(() => {
        if (!anyActive) return undefined;
        const timer = window.setInterval(() => { void refresh(); }, POLL_WHILE_DOWNLOADING_MS);
        return () => window.clearInterval(timer);
    }, [anyActive, refresh]);

    // Notice downloads that end: finished ones say so; stopped ones just go.
    React.useEffect(() => {
        const ended: Finished[] = [];
        for (const model of models) {
            if (isDownloading(model)) {
                watching.current.set(model.id, model);
                continue;
            }
            if (!watching.current.has(model.id)) continue;
            watching.current.delete(model.id);
            if (model.downloaded === true) ended.push({ model, outcome: 'ready' });
            else if (model.download?.status === 'error') ended.push({ model, outcome: 'error', message: model.download.error || undefined });
        }
        if (ended.length) {
            setFinished((current) => [...current.filter((item) => !ended.some((e) => e.model.id === item.model.id)), ...ended]);
            setCollapsed(false);
        }
    }, [models]);

    const readyIds = finished.filter((item) => item.outcome === 'ready').map((item) => item.model.id).join(',');
    React.useEffect(() => {
        if (!readyIds) return undefined;
        const timer = window.setTimeout(() => {
            setFinished((current) => current.filter((item) => item.outcome !== 'ready'));
        }, READY_VISIBLE_MS);
        return () => window.clearTimeout(timer);
    }, [readyIds]);

    const dismiss = (id: string) => setFinished((current) => current.filter((item) => item.model.id !== id));

    const stop = async (model: LocalModel) => {
        await ipcRenderer.invoke('local-models:cancel', { id: model.id });
        notifyLocalModelsChanged();
    };

    const retry = async (model: LocalModel) => {
        dismiss(model.id);
        await ipcRenderer.invoke('local-models:download', { id: model.id });
        notifyLocalModelsChanged();
    };

    const use = async (model: LocalModel) => {
        dismiss(model.id);
        await onUse(model);
        notifyLocalModelsChanged();
    };

    if (hidden || (!anyActive && finished.length === 0)) return null;

    if (collapsed && anyActive && finished.length === 0) {
        const first = active[0];
        const percent = localModelDownloadPercent(first);
        return (
            <div className="es-ob pointer-events-auto flex justify-end">
                <button
                    type="button"
                    onClick={() => setCollapsed(false)}
                    className="es-ob-floating-pill es-ob-focus"
                    style={{ animation: 'esObFloatIn 320ms cubic-bezier(0.16, 1, 0.3, 1) both' }}
                    aria-label={`Downloading ${first.shortLabel}, ${percent}%. Show details`}
                >
                    <ProgressRing percent={percent} />
                    <span className="text-xs font-semibold es-ob-text">{first.shortLabel}</span>
                    <span className="text-xs tabular-nums es-ob-muted">
                        {active.length > 1 ? `${percent}% · ${active.length} downloads` : `${percent}%`}
                    </span>
                </button>
            </div>
        );
    }

    return (
        <section
            className="es-ob es-ob-floating-card pointer-events-auto w-full divide-y divide-[var(--ob-separator)]"
            style={{ animation: 'esObFloatIn 320ms cubic-bezier(0.16, 1, 0.3, 1) both' }}
            aria-label="Model downloads"
        >
            {active.map((model, index) => (
                <DownloadRow
                    key={model.id}
                    model={model}
                    onStop={() => { void stop(model); }}
                    onOpenModels={onOpenModels}
                    headerAction={index === 0 && finished.length === 0 ? (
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
            ))}
            {finished.map((item) => (
                <FinishedRow
                    key={item.model.id}
                    item={item}
                    onUse={() => { void use(item.model); }}
                    onRetry={() => { void retry(item.model); }}
                    onDismiss={() => dismiss(item.model.id)}
                />
            ))}
        </section>
    );
}

function DownloadRow({
    model,
    onStop,
    onOpenModels,
    headerAction,
}: {
    model: LocalModel;
    onStop: () => void;
    onOpenModels: () => void;
    headerAction: React.ReactNode;
}) {
    const download = model.download;
    const stopping = download?.status === 'cancelling';
    const total = (download && download.totalBytes) || model.downloadBytes || null;
    const downloaded = download?.downloadedBytes || 0;
    const percent = localModelDownloadPercent(model);
    const secondsLeft = useSecondsLeft(download ? { downloadedBytes: downloaded, totalBytes: total } : null, !stopping);
    const detail = stopping
        ? 'Stopping, and deleting what was downloaded.'
        : [
            total ? `${formatModelBytes(downloaded)} of ${formatModelBytes(total)}` : `${formatModelBytes(downloaded)} downloaded`,
            formatTimeLeft(secondsLeft),
        ].filter(Boolean).join(' · ');

    return (
        <div className="px-4 py-3.5" aria-busy="true">
            <div className="flex items-start gap-3">
                <div className="es-ob-status-dot" data-state="current" aria-hidden="true"><Download size={15} /></div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1 truncate text-sm font-semibold es-ob-text">Downloading {model.shortLabel}</div>
                        <span className="es-ob-chip es-ob-chip-neutral tabular-nums">{stopping ? 'Stopping' : `${percent}%`}</span>
                        {headerAction}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed es-ob-muted" aria-live="polite">{detail}</p>
                    <div
                        className="es-ob-progress mt-3"
                        role="progressbar"
                        aria-label={`${model.shortLabel} download`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                    >
                        <div className="es-ob-progress-fill" style={{ width: `${percent}%` }} />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                        <button type="button" className="text-xs es-ob-muted hover:underline" onClick={onOpenModels}>
                            On-device models
                        </button>
                        <StopDownloadButton modelLabel={model.shortLabel} stopping={stopping} onStop={onStop} />
                    </div>
                </div>
            </div>
        </div>
    );
}

function FinishedRow({
    item,
    onUse,
    onRetry,
    onDismiss,
}: {
    item: Finished;
    onUse: () => void;
    onRetry: () => void;
    onDismiss: () => void;
}) {
    const { model, outcome } = item;
    const ready = outcome === 'ready';
    return (
        <div className="px-4 py-3.5" role="status">
            <div className="flex items-start gap-3">
                <div className="es-ob-status-dot" data-state={ready ? 'done' : undefined} aria-hidden="true">
                    {ready ? <Check size={15} strokeWidth={3} /> : <AlertCircle size={15} className="es-ob-danger-text" />}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1 text-sm font-semibold es-ob-text">
                            {ready ? `${model.shortLabel} is ready` : `Couldn't download ${model.shortLabel}`}
                        </div>
                        <button
                            type="button"
                            onClick={onDismiss}
                            className="es-ob-focus -mr-1 rounded-md p-1 es-ob-muted hover:opacity-80"
                            aria-label="Dismiss"
                            title="Dismiss"
                        >
                            <X size={14} />
                        </button>
                    </div>
                    <p className={`mt-0.5 text-xs leading-relaxed ${ready ? 'es-ob-muted' : 'es-ob-danger-text'}`}>
                        {ready
                            ? (model.selected ? 'Downloaded. It runs on this Mac, even offline.' : 'Downloaded to this Mac.')
                            : (item.message || 'Check your internet connection and try again.')}
                    </p>
                    {ready && !model.selected ? (
                        <button type="button" className="es-ob-button es-ob-button-primary es-ob-button-sm mt-2.5" onClick={onUse}>
                            Use {model.shortLabel}
                        </button>
                    ) : null}
                    {!ready ? (
                        <button type="button" className="es-ob-button es-ob-button-secondary es-ob-button-sm mt-2.5" onClick={onRetry}>
                            Try again
                        </button>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
