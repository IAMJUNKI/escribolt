/** Dictation history as the dashboard shows it (entries come from the main process). */

export type DictationHistoryKind = 'hold' | 'hands-free' | 'shortcut' | 'quick-note';
export type DictationHistoryRetention = 'off' | '1d' | '7d' | '30d' | 'forever';

export interface DictationHistoryEntry {
    id: string;
    createdAt: number;
    kind: DictationHistoryKind;
    status: 'completed' | 'failed';
    text: string;
    rawText: string;
    error: string;
    delivered: boolean;
    /** A failed dictation whose recording was kept, so it can be transcribed again. */
    retryAudio?: boolean;
    targetApp: { name: string; bundleId: string } | null;
    route: {
        provider: string;
        mode: string;
        model: string;
        /** The language the user chose; 'multi' or 'auto' when detecting. */
        language: string;
        /** What the engine reported hearing, when it reports it. */
        detectedLanguage?: string;
        streaming: boolean;
    } | null;
    durations: {
        recordingMs: number | null;
        processingMs: number | null;
        totalMs: number | null;
    };
}

export interface DictationHistorySnapshot {
    entries: DictationHistoryEntry[];
    retention: DictationHistoryRetention;
}

export const HISTORY_RETENTION_LABELS: Record<DictationHistoryRetention, string> = {
    off: "Don't keep history",
    '1d': 'Keep for 1 day',
    '7d': 'Keep for 7 days',
    '30d': 'Keep for 30 days',
    forever: 'Keep forever',
};

export const HISTORY_RETENTION_SHORT_LABELS: Record<DictationHistoryRetention, string> = {
    off: 'History off',
    '1d': 'Kept 1 day',
    '7d': 'Kept 7 days',
    '30d': 'Kept 30 days',
    forever: 'Kept forever',
};

export const HISTORY_RETENTION_ORDER: DictationHistoryRetention[] = ['1d', '7d', '30d', 'forever', 'off'];

const KIND_LABELS: Record<DictationHistoryKind, string> = {
    hold: 'Hold to talk',
    'hands-free': 'Hands-free',
    shortcut: 'Dictation',
    'quick-note': 'Quick Note',
};

export function formatHistoryKind(kind: DictationHistoryKind): string {
    return KIND_LABELS[kind] || 'Dictation';
}

/** "Escribolt Pro", "Your Deepgram key", "On this Mac". */
export function formatHistoryProcessing(route: DictationHistoryEntry['route']): string {
    if (!route) return 'Unknown';
    const base = route.mode === 'local' || route.provider === 'local'
        ? 'On this Mac'
        : route.mode === 'pro'
            ? 'Escribolt Pro'
            : route.mode === 'byok'
                ? `Your ${formatProvider(route.provider)} key`
                : formatProvider(route.provider);
    return route.streaming ? `${base} · streamed` : base;
}

function formatProvider(provider: string): string {
    if (provider === 'openai') return 'OpenAI';
    if (provider === 'groq') return 'Groq';
    if (provider === 'deepgram') return 'Deepgram';
    return provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'Cloud';
}

/** "Deepgram Nova-3", "Whisper (on this Mac)", "OpenAI whisper-1". */
export function formatHistorySpeechModel(route: DictationHistoryEntry['route']): string {
    if (!route) return 'Unknown';
    if (route.mode === 'local' || route.provider === 'local') return 'Whisper large-v3 turbo';
    const model = route.model || '';
    if (route.provider === 'deepgram') {
        const pretty = model ? model.replace(/^nova-(\d)/i, 'Nova-$1') : 'Nova-3';
        return `Deepgram ${pretty}`;
    }
    return [formatProvider(route.provider), model].filter(Boolean).join(' ');
}

function languageName(code: string): string {
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
    } catch (_error) {
        return code;
    }
}

function isSpecificLanguage(code: string | undefined): code is string {
    return Boolean(code) && code !== 'multi' && code !== 'auto';
}

/**
 * The Language row: the language the user set, or the one the engine
 * detected. Local Whisper does not report what it detected.
 */
export function formatHistoryLanguage(route: DictationHistoryEntry['route']): { tag: 'Set to' | 'Detected' | 'Detected automatically'; value: string } {
    if (isSpecificLanguage(route?.language)) {
        return { tag: 'Set to', value: languageName(route!.language) };
    }
    if (isSpecificLanguage(route?.detectedLanguage)) {
        return { tag: 'Detected', value: languageName(route!.detectedLanguage) };
    }
    // The engine did not say which language it heard: the tag alone.
    return { tag: 'Detected automatically', value: '' };
}

/** Quick Notes are written into Escribolt itself. */
export function historyApplicationName(entry: DictationHistoryEntry): string {
    if (entry.kind === 'quick-note') return 'Escribolt Quick Notes';
    return entry.targetApp?.name || '';
}

export function formatSeconds(ms: number | null | undefined): string {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    const seconds = ms / 1000;
    if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
    const minutes = Math.floor(seconds / 60);
    const rest = Math.round(seconds % 60);
    return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

/** "4.2 s speaking · 640 ms to paste". */
export function formatHistoryTiming(entry: DictationHistoryEntry): string {
    const parts: string[] = [];
    const speaking = formatSeconds(entry.durations.recordingMs);
    if (speaking) parts.push(`${speaking} speaking`);
    const processing = formatSeconds(entry.durations.processingMs);
    if (processing) {
        const verb = entry.status === 'failed' ? 'until it failed' : entry.kind === 'quick-note' ? 'to save' : 'to paste';
        parts.push(`${processing} ${verb}`);
    }
    return parts.join(' · ') || 'Unknown';
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
    const diff = Math.max(0, now - timestamp);
    const minute = 60 * 1000;
    if (diff < minute) return 'Just now';
    if (diff < 60 * minute) return `${Math.floor(diff / minute)}m ago`;
    if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))}h ago`;
    const days = Math.floor(diff / (24 * 60 * minute));
    return days === 1 ? 'Yesterday' : `${days}d ago`;
}

export function formatHistoryTime(timestamp: number): string {
    return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function startOfDay(timestamp: number): number {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
}

export function formatHistoryDay(timestamp: number, now = Date.now()): string {
    const day = startOfDay(timestamp);
    const today = startOfDay(now);
    if (day === today) return 'Today';
    if (day === startOfDay(today - 12 * 60 * 60 * 1000)) return 'Yesterday';
    const sameYear = new Date(day).getFullYear() === new Date(today).getFullYear();
    return new Date(day).toLocaleDateString(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        ...(sameYear ? {} : { year: 'numeric' }),
    });
}

/** Entries grouped by calendar day, newest first. */
export function groupHistoryByDay(entries: DictationHistoryEntry[], now = Date.now()): Array<{ key: number; label: string; entries: DictationHistoryEntry[] }> {
    const groups: Array<{ key: number; label: string; entries: DictationHistoryEntry[] }> = [];
    [...entries].sort((a, b) => b.createdAt - a.createdAt).forEach((entry) => {
        const key = startOfDay(entry.createdAt);
        const last = groups[groups.length - 1];
        if (last && last.key === key) {
            last.entries.push(entry);
        } else {
            groups.push({ key, label: formatHistoryDay(entry.createdAt, now), entries: [entry] });
        }
    });
    return groups;
}

export function matchesHistorySearch(entry: DictationHistoryEntry, query: string): boolean {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return true;
    return [entry.text, entry.rawText, historyApplicationName(entry), entry.error]
        .some((value) => value.toLocaleLowerCase().includes(needle));
}

/** The text a row shows: the result, or why there is none. */
export function historyEntryPreview(entry: DictationHistoryEntry): string {
    if (entry.status === 'failed') {
        return entry.rawText ? 'Nothing was pasted.' : 'The transcription failed.';
    }
    return (entry.text || entry.rawText).replace(/\s+/g, ' ').trim();
}

/** Whether clean-up changed anything worth showing the raw transcript for. */
export function hasDistinctRawTranscript(entry: DictationHistoryEntry): boolean {
    const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
    return Boolean(entry.rawText) && normalize(entry.rawText) !== normalize(entry.text);
}
