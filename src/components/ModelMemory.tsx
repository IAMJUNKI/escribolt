import React from 'react';
import { MemoryStick } from 'lucide-react';
import HoverTooltip from './HoverTooltip';
import { ipcRenderer } from '../electronBridge';
import { formatModelBytes } from '../utils/localModels';

export type ModelMemoryKind = 'speech' | 'llm';

export type ModelMemoryEntry = {
    loaded: boolean;
    model: string;
    /** The catalog id the model tables use, e.g. "parakeet-v3". */
    id?: string | null;
    bytes: number | null;
    idleUnloadSeconds: number;
    inUse: boolean;
    unloadsInSeconds: number | null;
};

export type ModelMemoryStatus = {
    speech: ModelMemoryEntry;
    llm: ModelMemoryEntry;
    totalBytes: number | null;
};

const POLL_MS = 5000;
const TICK_MS = 1000;
const UNLOADED_NOTE_MS = 4000;

export function formatIdleCountdown(seconds: number): string {
    const safe = Math.max(0, Math.round(seconds));
    const minutes = Math.floor(safe / 60);
    return `${minutes}:${String(safe % 60).padStart(2, '0')}`;
}

/** "In memory · 1.3 GB · unloads in 4:28", or null when the model isn't loaded. */
export function describeModelMemory(entry: ModelMemoryEntry, elapsedMs: number): string | null {
    if (!entry.loaded) return null;
    const parts = ['In memory'];
    if (entry.bytes) parts.push(formatModelBytes(entry.bytes));
    if (entry.inUse) {
        parts.push('working now');
    } else if (entry.unloadsInSeconds === null || entry.idleUnloadSeconds <= 0) {
        parts.push('stays loaded');
    } else {
        const left = entry.unloadsInSeconds - elapsedMs / 1000;
        // The backend checks every 30 s, so an unload can land a little after 0:00.
        parts.push(left > 0 ? `unloads in ${formatIdleCountdown(left)}` : 'unloading soon');
    }
    return parts.join(' · ');
}

/** How long models wait before unloading, for the header's tooltip. */
export function describeIdleLimits(status: ModelMemoryStatus): string {
    const limits = [status.speech.idleUnloadSeconds, status.llm.idleUnloadSeconds];
    const minutes = (seconds: number) => {
        const value = Math.round(seconds / 6) / 10;
        return `${value} minute${value === 1 ? '' : 's'}`;
    };
    if (limits.every((seconds) => seconds <= 0)) return 'Models stay in memory until Escribolt quits.';
    if (limits[0] === limits[1]) {
        return `A model stays in memory for ${minutes(limits[0])} after it runs, then unloads until it's needed again.`;
    }
    const part = (label: string, seconds: number) => (seconds > 0 ? `${label} after ${minutes(seconds)}` : `${label} never`);
    return `Models unload when unused: ${part('the speech model', limits[0])}, ${part('the AI model', limits[1])}.`;
}

export type ModelMemory = {
    status: ModelMemoryStatus | null;
    elapsedMs: number;
    busy: ModelMemoryKind | null;
    /** The model just unloaded from this page, shown as "Unloaded" on its row for a moment. */
    justUnloaded: { kind: ModelMemoryKind; id: string | null } | null;
    unload: (kind: ModelMemoryKind) => Promise<{ status: string; message?: string }>;
};

/** Polls what the local models hold in memory, with a countdown that ticks between polls. */
export function useModelMemory(): ModelMemory {
    const [status, setStatus] = React.useState<ModelMemoryStatus | null>(null);
    const [fetchedAt, setFetchedAt] = React.useState(() => Date.now());
    const [now, setNow] = React.useState(() => Date.now());
    const [busy, setBusy] = React.useState<ModelMemoryKind | null>(null);
    const [justUnloaded, setJustUnloaded] = React.useState<ModelMemory['justUnloaded']>(null);
    const mounted = React.useRef(true);

    const apply = React.useCallback((memory: ModelMemoryStatus | null | undefined) => {
        if (!mounted.current || !memory || !memory.speech || !memory.llm) return;
        setStatus(memory);
        setFetchedAt(Date.now());
        setNow(Date.now());
    }, []);

    const refresh = React.useCallback(async () => {
        try {
            const result = await ipcRenderer.invoke('runtime:model-memory');
            apply(result?.memory);
        } catch (_error) {
            // Keep the last status; the next poll may succeed.
        }
    }, [apply]);

    React.useEffect(() => {
        mounted.current = true;
        void refresh();
        const poll = window.setInterval(() => { void refresh(); }, POLL_MS);
        const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
        return () => {
            mounted.current = false;
            window.clearInterval(poll);
            window.clearInterval(tick);
        };
    }, [refresh]);

    React.useEffect(() => {
        if (!justUnloaded) return undefined;
        const timer = window.setTimeout(() => setJustUnloaded(null), UNLOADED_NOTE_MS);
        return () => window.clearTimeout(timer);
    }, [justUnloaded]);

    const unload = React.useCallback(async (kind: ModelMemoryKind) => {
        const id = status?.[kind]?.id ?? null;
        setBusy(kind);
        try {
            const result = await ipcRenderer.invoke('runtime:unload-models', [kind]);
            if (result?.status === 'success') {
                apply(result.memory);
                if (mounted.current) setJustUnloaded({ kind, id });
                return { status: 'success' };
            }
            return { status: result?.status || 'error', message: result?.message };
        } catch (error: any) {
            return { status: 'error', message: error?.message };
        } finally {
            if (mounted.current) setBusy(null);
        }
    }, [apply, status]);

    return { status, elapsedMs: Math.max(0, now - fetchedAt), busy, justUnloaded, unload };
}

/** The memory line under a model in the On-device models tables, while it is loaded. */
export function ModelMemoryLine({
    memory,
    kind,
    modelId,
    modelLabel,
    onUnloadResult,
}: {
    memory: ModelMemory;
    kind: ModelMemoryKind;
    modelId: string;
    modelLabel: string;
    onUnloadResult?: (result: { status: string; message?: string }) => void;
}) {
    const entry = memory.status?.[kind];
    if (memory.justUnloaded?.kind === kind && memory.justUnloaded.id === modelId && !entry?.loaded) {
        return (
            <span className="mt-1 flex items-center gap-1.5 text-[11px] es-general-secondary-text" role="status">
                Unloaded. It loads again when it's needed.
            </span>
        );
    }
    if (!entry || !entry.loaded || entry.id !== modelId) return null;
    const text = describeModelMemory(entry, memory.elapsedMs);
    return (
        <span className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums es-general-secondary-text" data-testid={`model-memory-${modelId}`}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600 ${entry.inUse ? 'animate-pulse' : ''}`} aria-hidden="true" />
            <span>{text}</span>
            {entry.inUse ? null : (
                <>
                    <span aria-hidden="true">·</span>
                    <button
                        type="button"
                        className="font-medium es-general-text underline-offset-2 hover:underline disabled:opacity-50"
                        disabled={memory.busy !== null}
                        aria-label={`Unload ${modelLabel} from memory`}
                        onClick={() => { void memory.unload(kind).then((result) => onUnloadResult?.(result)); }}
                    >
                        {memory.busy === kind ? 'Unloading…' : 'Unload'}
                    </button>
                </>
            )}
        </span>
    );
}

/** The page header's memory total, next to the disk total, with how unloading works on hover. */
export function ModelMemoryTotal({ memory }: { memory: ModelMemory }) {
    const status = memory.status;
    if (!status) return null;
    const loadedBytes = (status.speech.loaded ? status.speech.bytes || 0 : 0) + (status.llm.loaded ? status.llm.bytes || 0 : 0);
    const label = loadedBytes > 0 ? `${formatModelBytes(loadedBytes)} in memory` : 'Nothing in memory';
    const buffers = status.totalBytes && status.totalBytes > loadedBytes
        ? ` Including reusable buffers, local AI uses ${formatModelBytes(status.totalBytes)}.`
        : '';
    return (
        <HoverTooltip multiline label={`${describeIdleLimits(status)}${buffers}`}>
            <span className="inline-flex items-center gap-1.5 text-xs tabular-nums es-general-secondary-text" tabIndex={0} data-testid="model-memory-total">
                <MemoryStick size={13} aria-hidden="true" /> {label}
            </span>
        </HoverTooltip>
    );
}
