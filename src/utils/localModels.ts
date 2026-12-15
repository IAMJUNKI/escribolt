/** On-device models as the main process reports them (see src/main/ai/localModelCatalog.js). */

export type LocalModelKind = 'stt' | 'llm';
export type LocalLlmModelId = 'qwen35' | 'qwen';
export type LocalSttModelId = 'parakeet-v3' | 'whisper-turbo';

export type LocalModelDownload = {
    /** cancelling: Stop was pressed; the files it left are being deleted. */
    status: 'downloading' | 'cancelling' | 'done' | 'error';
    downloadedBytes: number;
    totalBytes: number | null;
    error: string | null;
};

export type LocalModel = {
    id: string;
    kind: LocalModelKind;
    label: string;
    shortLabel: string;
    vendor: string;
    downloadBytes: number;
    recommended?: boolean;
    /** One line under the name: what the model is good at, and its catch. */
    summary: string;
    /** Same labels in the same order for every model of a kind: the table's columns. */
    stats: Array<{ label: string; value: string }>;
    /** Language codes a speech model transcribes; null when it covers (nearly) all. */
    languages?: string[] | null;
    selected: boolean;
    /** null when the on-device engine could not be reached. */
    downloaded: boolean | null;
    sizeOnDiskBytes: number;
    download: LocalModelDownload | null;
    /** The language picked in Settings, when this speech model cannot transcribe it. */
    unsupportedLanguage?: string | null;
};

/** A model no longer offered that still takes space on this Mac. */
export type LocalModelLeftover = {
    id: string;
    kind: LocalModelKind;
    label: string;
    shortLabel: string;
    sizeOnDiskBytes: number;
};

export type LocalModelsPayload = {
    status: 'success' | 'error';
    message?: string;
    stt: LocalModel[];
    llm: LocalModel[];
    leftovers?: LocalModelLeftover[];
};

const LLM_SHORT_LABELS: Record<string, string> = { qwen35: 'Qwen 3.5', qwen: 'Qwen 2.5' };
const STT_SHORT_LABELS: Record<string, string> = { 'parakeet-v3': 'Parakeet', 'whisper-turbo': 'Whisper' };

/** Name of the local AI model shown next to workflows ("Qwen 3.5"). */
export function localLlmShortLabel(modelId?: string | null): string {
    return LLM_SHORT_LABELS[String(modelId || '')] || 'Qwen 3.5';
}

/** Name of the on-device speech model shown next to workflows ("Parakeet"). */
export function localSttShortLabel(modelId?: string | null): string {
    return STT_SHORT_LABELS[String(modelId || '')] || 'Whisper';
}

/** Downloading, or stopping a download. */
export function isDownloading(model: Pick<LocalModel, 'download'>): boolean {
    const status = model.download?.status;
    return status === 'downloading' || status === 'cancelling';
}

/** Percent downloaded, against the size the engine reported or the catalog size. */
export function localModelDownloadPercent(model: Pick<LocalModel, 'download' | 'downloadBytes'>): number {
    const download = model.download;
    const total = (download && download.totalBytes) || model.downloadBytes;
    return download && total ? Math.min(100, Math.round((download.downloadedBytes / total) * 100)) : 0;
}

/**
 * Settings and the floating download widget each read the model list; whichever
 * starts, stops or removes a download tells the other to look again.
 */
const LOCAL_MODELS_CHANGED_EVENT = 'escribolt:local-models-changed';

export function notifyLocalModelsChanged(): void {
    window.dispatchEvent(new Event(LOCAL_MODELS_CHANGED_EVENT));
}

export function onLocalModelsChanged(listener: () => void): () => void {
    window.addEventListener(LOCAL_MODELS_CHANGED_EVENT, listener);
    return () => window.removeEventListener(LOCAL_MODELS_CHANGED_EVENT, listener);
}

/** "2.5 GB", "464 MB". */
export function formatModelBytes(bytes?: number | null): string {
    const value = Number(bytes) || 0;
    if (value >= 1e9) return `${(value / 1e9).toFixed(1)} GB`;
    if (value >= 1e6) return `${Math.round(value / 1e6)} MB`;
    if (value > 0) return `${Math.max(1, Math.round(value / 1e3))} KB`;
    return '0 MB';
}
