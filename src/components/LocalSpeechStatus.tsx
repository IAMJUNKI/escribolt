import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { ipcRenderer, isElectronBridgeAvailable } from '../electronBridge';

export type ModelDownloadProgress = {
    downloadedBytes: number;
    totalBytes: number | null;
};

export type LocalSttRuntimeStatus = {
    status: string;
    available: boolean;
    warming: boolean;
    message: string;
    model?: string;
    stage?: string;
    durationMs?: number | null;
    progress?: ModelDownloadProgress | null;
};

export function normalizeModelDownloadProgress(raw: any): ModelDownloadProgress | null {
    if (!raw || typeof raw !== 'object') return null;
    const downloadedBytes = Number(raw.downloadedBytes);
    const totalBytes = Number(raw.totalBytes);
    if (!Number.isFinite(downloadedBytes) || downloadedBytes < 0) return null;
    return {
        downloadedBytes,
        totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null,
    };
}

/** Whole percent of the model download, or null when the total size is unknown. */
export function modelDownloadPercent(progress: ModelDownloadProgress | null | undefined): number | null {
    if (!progress || !progress.totalBytes) return null;
    return Math.max(0, Math.min(100, Math.floor((progress.downloadedBytes / progress.totalBytes) * 100)));
}

function normalizeLocalSttStatus(raw: any): LocalSttRuntimeStatus {
    const status = typeof raw?.status === 'string' ? raw.status : 'unknown';
    const warming = raw?.warming === true || status === 'warming';
    const available = raw?.available === true || status === 'ready';
    const message = typeof raw?.message === 'string' && raw.message.trim()
        ? raw.message.trim()
        : available
            ? 'Local speech is ready.'
            : warming
                ? 'Local speech is preparing.'
                : 'Local speech status is unavailable.';

    return {
        status,
        available,
        warming,
        message,
        model: typeof raw?.model === 'string' ? raw.model : undefined,
        stage: typeof raw?.stage === 'string' ? raw.stage : undefined,
        durationMs: Number.isFinite(Number(raw?.durationMs)) ? Number(raw.durationMs) : null,
        progress: normalizeModelDownloadProgress(raw?.progress),
    };
}

/** Polls the on-device speech engine while `enabled` (on-device route selected). */
export function useLocalSpeechStatus(enabled: boolean) {
    const isLocalSpeechRoute = enabled;
    const [localSttStatus, setLocalSttStatus] = React.useState<LocalSttRuntimeStatus | null>(null);
    const [isLocalSttRefreshing, setIsLocalSttRefreshing] = React.useState(false);

    const refreshLocalSttStatus = React.useCallback(async (warm = false) => {
        if (!isElectronBridgeAvailable()) {
            const fallback = normalizeLocalSttStatus({
                status: 'error',
                message: 'Local speech status is unavailable.',
            });
            setLocalSttStatus(fallback);
            return fallback;
        }

        setIsLocalSttRefreshing(true);
        try {
            const result = await ipcRenderer.invoke(warm ? 'runtime:warm-local-stt' : 'runtime:local-stt-status');
            const nextStatus = normalizeLocalSttStatus(result?.localStt);
            setLocalSttStatus(nextStatus);
            return nextStatus;
        } catch (error: any) {
            const nextStatus = normalizeLocalSttStatus({
                status: 'error',
                message: error?.message || 'Local speech status is unavailable.',
            });
            setLocalSttStatus(nextStatus);
            return nextStatus;
        } finally {
            setIsLocalSttRefreshing(false);
        }
    }, []);

    React.useEffect(() => {
        if (!isLocalSpeechRoute) {
            setLocalSttStatus(null);
            return undefined;
        }

        let cancelled = false;
        let pollTimer: number | undefined;

        const poll = async (warm = false) => {
            const status = await refreshLocalSttStatus(warm);
            if (!cancelled && !status.available && status.status !== 'error') {
                pollTimer = window.setTimeout(() => {
                    void poll(!status.warming);
                }, status.warming ? 5000 : 1000);
            } else if (!cancelled) {
                if (pollTimer) {
                    window.clearTimeout(pollTimer);
                    pollTimer = undefined;
                }
            }
        };

        void poll(false);

        return () => {
            cancelled = true;
            if (pollTimer) {
                window.clearTimeout(pollTimer);
            }
        };
    }, [isLocalSpeechRoute, refreshLocalSttStatus]);

    React.useEffect(() => {
        if (!isLocalSpeechRoute) return undefined;
        if (!isElectronBridgeAvailable()) return undefined;

        const handleLocalSttStatusChanged = (_event: any, payload: any = {}) => {
            if (!payload?.localStt) return;
            setLocalSttStatus(normalizeLocalSttStatus(payload.localStt));
        };

        ipcRenderer.on('runtime:local-stt-status-changed', handleLocalSttStatusChanged);
        return () => {
            ipcRenderer.removeListener('runtime:local-stt-status-changed', handleLocalSttStatusChanged);
        };
    }, [isLocalSpeechRoute]);

    return { localSttStatus, isLocalSttRefreshing, refreshLocalSttStatus };
}

/** One-line engine status with a Prepare/Retry action, for the "On this Mac" card. */
export function LocalSpeechStatusLine({
    localSttStatus,
    isLocalSttRefreshing,
    refreshLocalSttStatus,
}: ReturnType<typeof useLocalSpeechStatus>) {
    const localStatusTone = localSttStatus?.available
        ? 'text-emerald-700'
        : localSttStatus?.warming
            ? 'text-amber-700'
            : localSttStatus?.status === 'error'
                ? 'text-red-700'
                : 'es-general-secondary-text';
    const LocalStatusIcon = localSttStatus?.available
        ? CheckCircle2
        : localSttStatus?.warming || isLocalSttRefreshing
            ? Loader2
            : localSttStatus?.status === 'error'
                ? AlertCircle
                : RefreshCw;
    const downloadPercent = localSttStatus?.stage === 'downloading-model'
        ? modelDownloadPercent(localSttStatus.progress)
        : null;
    const localStatusLabel = localSttStatus?.available
        ? 'Ready'
        : localSttStatus?.stage === 'downloading-model'
            ? (downloadPercent === null ? 'Downloading model' : `Downloading model · ${downloadPercent}%`)
        : localSttStatus?.warming
            ? 'Preparing'
            : localSttStatus?.status === 'error'
                ? 'Needs Attention'
                : 'Checking';
    const localStatusDescription = localSttStatus?.message || 'Checking local speech runtime.';
    const localStatusMeta = localSttStatus?.stage && localSttStatus.warming
        ? `Stage: ${localSttStatus.stage}`
        : localSttStatus?.durationMs && localSttStatus.available
            ? `Ready in ${(localSttStatus.durationMs / 1000).toFixed(1)}s`
            : '';

    return (
        <div className="flex flex-wrap items-center gap-2" title={localStatusMeta ? `${localStatusDescription} ${localStatusMeta}.` : localStatusDescription}>
            <span className={`inline-flex items-center gap-1.5 font-medium ${localStatusTone}`}>
                <LocalStatusIcon
                    size={13}
                    className={localSttStatus?.warming || isLocalSttRefreshing ? 'animate-spin' : undefined}
                />
                <span>{localStatusLabel}</span>
            </span>
            {!localSttStatus?.available ? (
                <button
                    type="button"
                    className="rounded-full border es-global-outline px-2 py-0.5 font-medium es-general-item-hover es-general-text disabled:opacity-60"
                    disabled={isLocalSttRefreshing || localSttStatus?.warming}
                    onClick={(event) => {
                        event.stopPropagation();
                        void refreshLocalSttStatus(true);
                    }}
                    onKeyDown={(event) => event.stopPropagation()}
                >
                    {localSttStatus?.status === 'error' ? 'Retry' : 'Prepare'}
                </button>
            ) : null}
        </div>
    );
}
