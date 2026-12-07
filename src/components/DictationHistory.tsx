import React from 'react';
import { AlertCircle, Check, ChevronDown, Ear, History, Loader2, RefreshCw, Search, StickyNote, Trash2, X } from 'lucide-react';
import { ipcRenderer } from '../electronBridge';
import CopyTextButton from './CopyTextButton';
import { SettingsPage } from './SettingsLayout';
import {
    HISTORY_RETENTION_LABELS,
    HISTORY_RETENTION_ORDER,
    HISTORY_RETENTION_SHORT_LABELS,
    formatHistoryKind,
    formatHistoryLanguage,
    formatHistoryProcessing,
    formatHistorySpeechModel,
    formatHistoryTime,
    formatHistoryTiming,
    formatRelativeTime,
    groupHistoryByDay,
    hasDistinctRawTranscript,
    historyApplicationName,
    historyEntryPreview,
    matchesHistorySearch,
    type DictationHistoryEntry,
    type DictationHistoryRetention,
    type DictationHistorySnapshot,
} from '../utils/dictationHistory';

const SURFACE = 'color-mix(in srgb, var(--general-text) 5%, transparent)';
const SURFACE_STRONG = 'color-mix(in srgb, var(--general-text) 9%, transparent)';
const DANGER = '#FF3B30';
const WARNING = '#D97706';
const RETENTION_MS: Partial<Record<DictationHistoryRetention, number>> = {
    '1d': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
};

type ConfirmState = {
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => void;
} | null;

export interface DictationHistoryViewProps {
    snapshot: DictationHistorySnapshot | null;
    now: number;
    onDelete: (id: string) => void;
    onClear: () => void;
    onSetRetention: (retention: DictationHistoryRetention) => void;
    /** Transcribe a failed dictation again from its kept recording; resolves to an error message or ''. */
    onRetry?: (id: string) => Promise<string>;
}

function countRemovedBy(entries: DictationHistoryEntry[], retention: DictationHistoryRetention, now: number): number {
    if (retention === 'off') return entries.length;
    const maxAge = RETENTION_MS[retention];
    if (!maxAge) return 0;
    return entries.filter((entry) => entry.createdAt < now - maxAge).length;
}

function plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function KindIcon({ entry, size = 14 }: { entry: DictationHistoryEntry; size?: number }) {
    return entry.kind === 'quick-note'
        ? <StickyNote size={size} aria-hidden="true" />
        : <Ear size={size} aria-hidden="true" />;
}

export function DictationHistoryView({ snapshot, now, onDelete, onClear, onSetRetention, onRetry }: DictationHistoryViewProps) {
    const entries = React.useMemo(() => snapshot?.entries || [], [snapshot]);
    const retention = snapshot?.retention || '30d';
    const [query, setQuery] = React.useState('');
    const [selectedId, setSelectedId] = React.useState<string | null>(null);
    const [retentionOpen, setRetentionOpen] = React.useState(false);
    const [confirm, setConfirm] = React.useState<ConfirmState>(null);
    const listRef = React.useRef<HTMLDivElement | null>(null);

    const visible = React.useMemo(
        () => entries.filter((entry) => matchesHistorySearch(entry, query)),
        [entries, query],
    );
    const groups = React.useMemo(() => groupHistoryByDay(visible, now), [visible, now]);
    const ordered = React.useMemo(() => groups.flatMap((group) => group.entries), [groups]);
    const selected = ordered.find((entry) => entry.id === selectedId) || ordered[0] || null;

    React.useEffect(() => {
        if (!selected) return;
        const row = listRef.current?.querySelector<HTMLElement>(`[data-history-id="${selected.id}"]`);
        if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    }, [selected]);

    const moveSelection = (delta: number) => {
        if (!ordered.length) return;
        const index = selected ? ordered.findIndex((entry) => entry.id === selected.id) : -1;
        const next = ordered[Math.min(ordered.length - 1, Math.max(0, index + delta))];
        if (next) setSelectedId(next.id);
    };

    const deleteEntry = (entry: DictationHistoryEntry) => {
        const index = ordered.findIndex((candidate) => candidate.id === entry.id);
        const neighbour = ordered[index + 1] || ordered[index - 1] || null;
        setSelectedId(neighbour ? neighbour.id : null);
        onDelete(entry.id);
    };

    const chooseRetention = (next: DictationHistoryRetention) => {
        setRetentionOpen(false);
        if (next === retention) return;
        const removed = countRemovedBy(entries, next, now);
        if (!removed) {
            onSetRetention(next);
            return;
        }
        setConfirm(next === 'off'
            ? {
                title: 'Turn off history?',
                body: `Escribolt will stop saving dictations and delete the ${plural(removed, 'saved dictation')}.`,
                confirmLabel: 'Turn off and delete',
                onConfirm: () => onSetRetention(next),
            }
            : {
                title: `${HISTORY_RETENTION_LABELS[next]}?`,
                body: `${plural(removed, 'older dictation')} will be deleted now.`,
                confirmLabel: 'Delete older dictations',
                onConfirm: () => onSetRetention(next),
            });
    };

    const isOff = retention === 'off';

    const headerControls = (
        <div className="flex items-center gap-2">
            <div className="relative">
                <button
                    type="button"
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border es-global-outline px-3.5 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                    aria-haspopup="menu"
                    aria-expanded={retentionOpen}
                    aria-label={`History retention: ${HISTORY_RETENTION_SHORT_LABELS[retention]}`}
                    onClick={() => setRetentionOpen((open) => !open)}
                >
                    {HISTORY_RETENTION_SHORT_LABELS[retention]}
                    <ChevronDown size={14} className="es-general-secondary-text" aria-hidden="true" />
                </button>
                {retentionOpen ? (
                    <>
                        <div className="fixed inset-0 z-40" onClick={() => setRetentionOpen(false)} aria-hidden="true" />
                        <div
                            role="menu"
                            aria-label="Keep history for"
                            className="absolute right-0 z-50 mt-1.5 w-56 rounded-xl border es-global-outline es-general-background p-1 shadow-xl"
                        >
                            {HISTORY_RETENTION_ORDER.map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={retention === option}
                                    className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm es-general-item-hover ${option === 'off' ? '' : 'es-general-text'}`}
                                    style={option === 'off' ? { color: DANGER } : undefined}
                                    onClick={() => chooseRetention(option)}
                                >
                                    <span>{HISTORY_RETENTION_LABELS[option]}</span>
                                    {retention === option ? <Check size={14} aria-hidden="true" /> : null}
                                </button>
                            ))}
                        </div>
                    </>
                ) : null}
            </div>
            <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border es-global-outline px-3.5 text-sm font-medium es-general-text transition-colors hover:border-[#FF3B30]/40 hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:pointer-events-none disabled:opacity-40"
                disabled={!entries.length}
                onClick={() => setConfirm({
                    title: 'Clear all history?',
                    body: `${plural(entries.length, 'dictation')} will be deleted from this Mac. This can't be undone.`,
                    confirmLabel: 'Clear history',
                    onConfirm: () => {
                        setSelectedId(null);
                        onClear();
                    },
                })}
            >
                <Trash2 size={14} aria-hidden="true" />
                Clear
            </button>
        </div>
    );

    return (
        <>
        <SettingsPage
            title="History"
            description="Every dictation and Quick Note, kept only on this Mac and never synced."
            headerAction={headerControls}
        >
            <div aria-label="Dictation history">
            {!snapshot ? (
                <div className="py-16 text-center text-sm es-general-secondary-text">Loading history…</div>
            ) : !entries.length ? (
                <div className="flex items-center justify-center rounded-2xl border es-global-outline px-6 py-14">
                    <div className="max-w-sm text-center">
                        <span
                            className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl es-general-secondary-text"
                            style={{ backgroundColor: SURFACE_STRONG }}
                        >
                            <History size={22} aria-hidden="true" />
                        </span>
                        <h2 className="mt-4 text-base font-semibold es-general-text">
                            {isOff ? 'History is off' : 'No dictations yet'}
                        </h2>
                        <p className="mt-1.5 text-sm leading-relaxed es-general-secondary-text">
                            {isOff
                                ? 'Dictations are pasted and forgotten. Turn history back on to find past dictations here.'
                                : 'Hold fn and speak in any app. Everything you dictate shows up here, with the raw transcript and how it was processed.'}
                        </p>
                        {isOff ? (
                            <button
                                type="button"
                                className="mt-5 h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                                onClick={() => onSetRetention('30d')}
                            >
                                Keep history for 30 days
                            </button>
                        ) : null}
                    </div>
                </div>
            ) : (
                <div className="flex h-[calc(86vh-250px)] min-h-[360px] gap-6">
                    <div className="flex min-h-0 w-[42%] min-w-[260px] max-w-[440px] flex-col">
                        <label className="relative block shrink-0">
                            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 es-general-secondary-text" aria-hidden="true" />
                            {/* type="text": a search input also draws WebKit's own clear button. */}
                            <input
                                type="text"
                                role="searchbox"
                                className="h-10 w-full rounded-xl border es-global-outline bg-transparent pl-10 pr-9 text-sm es-general-text outline-none transition-shadow placeholder:text-stone-500 focus:ring-2 focus:ring-[#4CAE6B]/40"
                                placeholder="Search history"
                                aria-label="Search history"
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'ArrowDown') { event.preventDefault(); moveSelection(1); }
                                    if (event.key === 'ArrowUp') { event.preventDefault(); moveSelection(-1); }
                                    if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); }
                                }}
                            />
                            {query ? (
                                <button
                                    type="button"
                                    className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md es-general-secondary-text es-general-item-hover"
                                    aria-label="Clear search"
                                    onClick={() => setQuery('')}
                                >
                                    <X size={13} />
                                </button>
                            ) : null}
                        </label>

                        <div
                            ref={listRef}
                            className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1 outline-none"
                            role="listbox"
                            aria-label="Dictations"
                            tabIndex={0}
                            onKeyDown={(event) => {
                                if (event.key === 'ArrowDown') { event.preventDefault(); moveSelection(1); }
                                if (event.key === 'ArrowUp') { event.preventDefault(); moveSelection(-1); }
                                if ((event.key === 'Backspace' || event.key === 'Delete') && selected) {
                                    event.preventDefault();
                                    deleteEntry(selected);
                                }
                            }}
                        >
                            {groups.length ? groups.map((group) => (
                                <div key={group.key} className="mb-3" role="group" aria-label={group.label}>
                                    <div className="px-3 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] es-general-secondary-text">
                                        {group.label}
                                    </div>
                                    {group.entries.map((entry) => {
                                        const isSelected = selected?.id === entry.id;
                                        const failed = entry.status === 'failed';
                                        return (
                                            <div
                                                key={entry.id}
                                                data-history-id={entry.id}
                                                role="option"
                                                aria-selected={isSelected}
                                                className="flex cursor-default gap-3 rounded-xl px-3 py-2.5 transition-colors"
                                                style={{ backgroundColor: isSelected ? SURFACE_STRONG : undefined }}
                                                onMouseEnter={(event) => {
                                                    if (!isSelected) event.currentTarget.style.backgroundColor = SURFACE;
                                                }}
                                                onMouseLeave={(event) => {
                                                    event.currentTarget.style.backgroundColor = isSelected ? SURFACE_STRONG : '';
                                                }}
                                                onClick={() => setSelectedId(entry.id)}
                                            >
                                                <span className="w-[62px] shrink-0 pt-px text-xs tabular-nums es-general-secondary-text">
                                                    {formatHistoryTime(entry.createdAt)}
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className={`flex items-center gap-1.5 text-sm ${failed ? 'es-general-secondary-text' : 'es-general-text'}`}>
                                                        {failed ? <AlertCircle size={13} className="shrink-0" style={{ color: DANGER }} aria-label="Failed" /> : null}
                                                        <span className="truncate">{historyEntryPreview(entry)}</span>
                                                    </span>
                                                    <span className="mt-0.5 flex items-center gap-1 truncate text-xs es-general-secondary-text">
                                                        {formatHistoryKind(entry.kind)}
                                                        {entry.targetApp ? <> · {entry.targetApp.name}</> : null}
                                                    </span>
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            )) : (
                                <div className="px-3 py-10 text-center text-sm es-general-secondary-text">No dictations match your search.</div>
                            )}
                        </div>
                    </div>

                    <section
                        className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-2xl border es-global-outline"
                        aria-label="Dictation details"
                    >
                        {selected ? (
                            <HistoryDetail key={selected.id} entry={selected} now={now} onDelete={() => deleteEntry(selected)} onRetry={onRetry} />
                        ) : (
                            <div className="flex h-full items-center justify-center text-sm es-general-secondary-text">Select a dictation.</div>
                        )}
                    </section>
                </div>
            )}
            </div>
        </SettingsPage>

            {confirm ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(2px)' }}
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setConfirm(null);
                    }}
                >
                    <div
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="history-confirm-title"
                        aria-describedby="history-confirm-body"
                        className="w-full max-w-sm animate-fade-in rounded-2xl border es-global-outline es-general-background p-6 shadow-2xl"
                    >
                        <span
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full"
                            style={{ backgroundColor: `color-mix(in srgb, ${DANGER} 15%, transparent)`, color: DANGER }}
                            aria-hidden="true"
                        >
                            <Trash2 size={18} />
                        </span>
                        <h2 id="history-confirm-title" className="mt-4 text-lg font-semibold tracking-tight es-general-text">{confirm.title}</h2>
                        <p id="history-confirm-body" className="mt-1.5 text-sm leading-relaxed es-general-secondary-text">{confirm.body}</p>
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                className="h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                                autoFocus
                                onClick={() => setConfirm(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="h-9 rounded-full px-5 text-sm font-semibold text-white transition-all duration-150 hover:brightness-110 active:scale-[0.98]"
                                style={{ backgroundColor: DANGER }}
                                onClick={() => {
                                    confirm.onConfirm();
                                    setConfirm(null);
                                }}
                            >
                                {confirm.confirmLabel}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </>
    );
}

function HistoryDetail({ entry, now, onDelete, onRetry }: {
    entry: DictationHistoryEntry;
    now: number;
    onDelete: () => void;
    onRetry?: (id: string) => Promise<string>;
}) {
    const failed = entry.status === 'failed';
    const [retrying, setRetrying] = React.useState(false);
    const [retryError, setRetryError] = React.useState('');
    const canRetry = failed && entry.retryAudio === true && typeof onRetry === 'function';
    const retry = async () => {
        if (!onRetry) return;
        setRetrying(true);
        setRetryError('');
        const message = await onRetry(entry.id).catch((error: any) => error?.message || 'Could not transcribe it again.');
        setRetrying(false);
        setRetryError(message || '');
    };
    const pasteFailed = !failed && !entry.delivered && entry.kind !== 'quick-note' && Boolean(entry.error);
    const showRaw = hasDistinctRawTranscript(entry) || (failed && Boolean(entry.rawText));
    const language = formatHistoryLanguage(entry.route);
    const rows: Array<[string, React.ReactNode]> = [
        ['Application', historyApplicationName(entry) || 'Unknown'],
        ['Started with', formatHistoryKind(entry.kind)],
        ['Processing', formatHistoryProcessing(entry.route)],
        ['Speech model', formatHistorySpeechModel(entry.route)],
        ['Language', (
            <span className="inline-flex flex-wrap items-center gap-2">
                <span
                    className="inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium es-general-secondary-text"
                    style={{ backgroundColor: SURFACE_STRONG }}
                >
                    {language.tag}
                </span>
                {language.value ? <span>{language.value}</span> : null}
            </span>
        )],
        ['Timing', formatHistoryTiming(entry)],
    ];

    return (
        <article className="p-6">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-base font-semibold es-general-text">
                        <span className="es-general-secondary-text"><KindIcon entry={entry} /></span>
                        {formatHistoryKind(entry.kind)}
                    </h2>
                    <p className="mt-0.5 text-sm es-general-secondary-text">
                        <time dateTime={new Date(entry.createdAt).toISOString()}>
                            {new Date(entry.createdAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                        </time>
                        {' · '}
                        {formatRelativeTime(entry.createdAt, now)}
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <CopyTextButton
                        getText={() => entry.text || entry.rawText}
                        label="Copy text"
                        iconSize={15}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg es-general-secondary-text es-general-item-hover disabled:opacity-30"
                    />
                    <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[color:var(--general-secondary-text)] transition-colors hover:bg-[#FF3B30]/15 hover:text-[#FF3B30]"
                        aria-label="Delete dictation"
                        title="Delete dictation"
                        onClick={onDelete}
                    >
                        <Trash2 size={15} />
                    </button>
                </div>
            </div>

            {failed || pasteFailed ? (
                <div
                    className="mt-5 flex gap-2.5 rounded-xl px-3.5 py-3 text-sm"
                    role="status"
                    style={{
                        backgroundColor: `color-mix(in srgb, ${failed ? DANGER : WARNING} 10%, transparent)`,
                        color: failed ? DANGER : WARNING,
                    }}
                >
                    <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                        <span>
                            {failed
                                ? (entry.error || 'The transcription failed.')
                                : `${entry.error} The text is still here to copy.`}
                        </span>
                        {canRetry ? (
                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                <button
                                    type="button"
                                    className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium es-general-text disabled:opacity-60"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                    disabled={retrying}
                                    onClick={() => { void retry(); }}
                                >
                                    {retrying
                                        ? <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                        : <RefreshCw size={13} aria-hidden="true" />}
                                    {retrying ? 'Transcribing...' : 'Try again'}
                                </button>
                                <span className="text-xs es-general-secondary-text">The recording was kept.</span>
                            </div>
                        ) : null}
                        {retryError ? <p role="alert" className="mt-2 text-xs">{retryError}</p> : null}
                    </div>
                </div>
            ) : null}

            {entry.text ? (
                <p className="mt-5 whitespace-pre-wrap break-words text-[17px] leading-relaxed es-general-text select-text">
                    {entry.text}
                </p>
            ) : null}

            {showRaw ? (
                <div className="mt-6">
                    <h3 className="text-xs font-semibold es-general-secondary-text">Raw transcript</h3>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed es-general-secondary-text select-text">
                        {entry.rawText}
                    </p>
                </div>
            ) : null}

            <dl className="mt-7 border-t es-global-outline text-sm">
                {rows.map(([label, value]) => (
                    <div key={label} className="flex gap-4 border-b es-global-outline py-2.5 last:border-b-0">
                        <dt className="w-32 shrink-0 es-general-secondary-text">{label}</dt>
                        <dd className="min-w-0 flex-1 break-words es-general-text">{value}</dd>
                    </div>
                ))}
            </dl>
        </article>
    );
}

/** History tab content: loads entries from the main process and keeps them fresh. */
export default function DictationHistoryPanel() {
    const [snapshot, setSnapshot] = React.useState<DictationHistorySnapshot | null>(null);
    const [now, setNow] = React.useState(() => Date.now());

    const apply = React.useCallback((result: any) => {
        if (result && result.status === 'success') {
            setSnapshot({ entries: result.entries || [], retention: result.retention || '30d' });
        }
        setNow(Date.now());
    }, []);

    const refresh = React.useCallback(() => {
        ipcRenderer.invoke('dictation-history:get').then(apply).catch(() => undefined);
    }, [apply]);

    React.useEffect(() => {
        refresh();
        const handleUpdated = () => refresh();
        ipcRenderer.on('dictation-history:updated', handleUpdated);
        const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
        return () => {
            ipcRenderer.removeListener('dictation-history:updated', handleUpdated);
            clearInterval(timer);
        };
    }, [refresh]);

    return (
        <DictationHistoryView
            snapshot={snapshot}
            now={now}
            onDelete={(id) => {
                ipcRenderer.invoke('dictation-history:delete', id).then(apply).catch(() => undefined);
            }}
            onClear={() => {
                ipcRenderer.invoke('dictation-history:clear').then(apply).catch(() => undefined);
            }}
            onSetRetention={(retention) => {
                ipcRenderer.invoke('dictation-history:set-retention', retention).then(apply).catch(() => undefined);
            }}
            onRetry={async (id) => {
                const result = await ipcRenderer.invoke('dictation-history:retry', id);
                if (result && Array.isArray(result.entries)) {
                    setSnapshot({ entries: result.entries, retention: result.retention || '30d' });
                }
                return result && result.status === 'success' ? '' : (result?.message || 'Could not transcribe it again.');
            }}
        />
    );
}
