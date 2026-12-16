import React from 'react';
import { AlertTriangle, Download, Loader2, Trash2 } from 'lucide-react';
import HoverTooltip from './HoverTooltip';
import StopDownloadButton from './StopDownloadButton';
import { formatModelBytes, isDownloading, localModelDownloadPercent, type LocalModel } from '../utils/localModels';

/**
 * Model, one column per stat, size, action. Widths in px; the model column takes the rest
 * but never less than MODEL_MIN_WIDTH, so a narrow window drops columns instead of squeezing them.
 */
const STAT_WIDTHS = [112, 100, 118];
const SIZE_WIDTH = 96;
const ACTION_WIDTH = 104;
const MODEL_MIN_WIDTH = 220;
const COLUMN_GAP = 12;
const ROW_PADDING_X = 32;
const GRID = 'grid gap-x-3';

/** Which columns fit in `width`: Size goes first, then the stats from the last one; the first stat (Speed) stays. */
function fitColumns(width: number, statCount: number): { stats: number; size: boolean } {
    const needed = (stats: number, size: boolean) => {
        const widths = [MODEL_MIN_WIDTH, ...STAT_WIDTHS.slice(0, stats), ...(size ? [SIZE_WIDTH] : []), ACTION_WIDTH];
        return ROW_PADDING_X + widths.reduce((sum, w) => sum + w, 0) + COLUMN_GAP * (widths.length - 1);
    };
    // Not measured yet (or in tests): show everything.
    if (!width) return { stats: statCount, size: true };
    if (needed(statCount, true) <= width) return { stats: statCount, size: true };
    let stats = statCount;
    while (stats > 1 && needed(stats, false) > width) stats -= 1;
    return { stats, size: false };
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
    const [width, setWidth] = React.useState(0);
    React.useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return undefined;
        setWidth(element.getBoundingClientRect().width);
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return width;
}

const smallButton = 'inline-flex h-7 items-center gap-1.5 rounded-full border es-global-outline px-2.5 text-xs font-medium es-general-item-hover es-general-text disabled:cursor-not-allowed disabled:opacity-50';
const smallPrimaryButton = 'inline-flex h-7 items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 text-xs font-semibold text-white disabled:opacity-50';
const iconButton = 'inline-flex h-7 w-7 items-center justify-center rounded-full border es-global-outline es-general-item-hover es-general-text disabled:cursor-not-allowed disabled:opacity-40';

function languageName(code: string): string {
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
    } catch (_error) {
        return code;
    }
}

/** "Bulgarian, Croatian, …" in alphabetical order. */
function languageList(codes: string[]): string {
    return codes.map(languageName).sort((a, b) => a.localeCompare(b)).join(', ');
}

/** A model can be picked once it is on this Mac (or when the engine can't say). */
function canSelect(model: LocalModel) {
    return model.downloaded !== false;
}

function DiskState({ model }: { model: LocalModel }) {
    if (model.download?.status === 'cancelling') return <span>Stopping</span>;
    if (isDownloading(model)) return <span>Downloading</span>;
    if (model.downloaded === true) return <span className="text-emerald-700">On this Mac</span>;
    if (model.downloaded === false) {
        if (model.sizeOnDiskBytes > 0) return <span>Partly downloaded</span>;
        return <span>Not downloaded</span>;
    }
    return <span>Unknown</span>;
}

function RowAction({
    model,
    busy,
    onDownload,
    onRemove,
    onCancel,
}: {
    model: LocalModel;
    busy: boolean;
    onDownload: () => void;
    onRemove: () => void;
    onCancel: () => void;
}) {
    if (isDownloading(model)) {
        const percent = localModelDownloadPercent(model);
        return (
            <div className="w-full">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-500/20" role="status" aria-label={`Downloading ${model.shortLabel}, ${percent}%`}>
                    <div className="h-full rounded-full bg-emerald-600 transition-[width] duration-500" style={{ width: `${percent}%` }} />
                </div>
                <div className="mt-1 flex h-6 items-center justify-end gap-1.5 text-[11px] tabular-nums es-general-secondary-text">
                    {model.download?.status === 'cancelling' ? null : <span>{percent}%</span>}
                    <StopDownloadButton
                        compact
                        modelLabel={model.shortLabel}
                        stopping={model.download?.status === 'cancelling'}
                        onStop={onCancel}
                    />
                </div>
            </div>
        );
    }
    const failed = model.download?.status === 'error';
    if (model.downloaded === false) {
        return (
            <button
                type="button"
                className={model.selected ? smallPrimaryButton : smallButton}
                disabled={busy}
                onClick={onDownload}
                aria-label={`Download ${model.label}`}
            >
                <Download size={12} /> {failed ? 'Try again' : 'Download'}
            </button>
        );
    }
    if (model.downloaded === true) {
        const label = model.selected ? 'In use. Pick another model to remove this one.' : `Remove from this Mac (${formatModelBytes(model.sizeOnDiskBytes)})`;
        return (
            <HoverTooltip label={label}>
                <button
                    type="button"
                    className={iconButton}
                    disabled={busy || model.selected}
                    aria-label={`Remove ${model.label} from this Mac`}
                    onClick={onRemove}
                >
                    <Trash2 size={13} />
                </button>
            </HoverTooltip>
        );
    }
    return null;
}

/**
 * One kind of on-device model as a comparison table: pick one with the radio,
 * compare the numbers across, download or remove at the right.
 */
export default function LocalModelTable({
    label,
    models,
    busyId,
    onSelect,
    onDownload,
    onRemove,
    onCancel,
    renderMemory,
    columnHints,
}: {
    /** Names the radio group, e.g. "Speech model". */
    label: string;
    /** What a column measures, shown on hovering its title, keyed by column label. */
    columnHints?: Record<string, string>;
    models: LocalModel[];
    busyId: string | null;
    onSelect: (model: LocalModel) => void;
    onDownload: (model: LocalModel) => void;
    onRemove: (model: LocalModel) => void;
    onCancel: (model: LocalModel) => void;
    /** A line under the model while it is loaded in memory. */
    renderMemory?: (model: LocalModel) => React.ReactNode;
}) {
    const allColumns = models[0]?.stats.map((stat) => stat.label) || [];
    const busy = busyId !== null;
    const containerRef = React.useRef<HTMLDivElement>(null);
    const fit = fitColumns(useWidth(containerRef), allColumns.length);
    const columns = allColumns.slice(0, fit.stats);
    const dataColumnCount = columns.length + (fit.size ? 1 : 0);
    const gridStyle: React.CSSProperties = {
        gridTemplateColumns: [
            `minmax(${MODEL_MIN_WIDTH}px,1fr)`,
            ...STAT_WIDTHS.slice(0, columns.length).map((w) => `${w}px`),
            ...(fit.size ? [`${SIZE_WIDTH}px`] : []),
            `${ACTION_WIDTH}px`,
        ].join(' '),
    };

    return (
        <div ref={containerRef} className="overflow-x-auto rounded-2xl border es-global-outline">
            <div role="radiogroup" aria-label={label}>
                <div style={gridStyle} className={`${GRID} es-surface px-4 py-2 text-[11px] font-medium uppercase tracking-wide es-general-secondary-text`} aria-hidden="true">
                    <div>Model</div>
                    {columns.map((column) => (
                        <div key={column}>
                            {columnHints?.[column] ? (
                                <HoverTooltip multiline label={columnHints[column]}>
                                    <span className="cursor-help underline decoration-dotted underline-offset-2">{column}</span>
                                </HoverTooltip>
                            ) : column}
                        </div>
                    ))}
                    {fit.size ? <div>Size</div> : null}
                    <div />
                </div>
                {models.map((model) => {
                    const selectable = canSelect(model) && !busy;
                    const failed = model.download?.status === 'error';
                    return (
                        <div
                            key={model.id}
                            style={gridStyle}
                            className={`${GRID} gap-y-1 border-t es-global-outline px-4 py-3 ${model.selected ? 'bg-emerald-600/5' : ''}`}
                            data-testid={`local-model-${model.id}`}
                        >
                            <button
                                type="button"
                                role="radio"
                                aria-checked={model.selected}
                                aria-label={model.label}
                                disabled={!model.selected && !selectable}
                                title={canSelect(model) ? undefined : 'Download it first.'}
                                className="flex min-w-0 items-center gap-2.5 text-left disabled:cursor-not-allowed"
                                onClick={() => { if (!model.selected) onSelect(model); }}
                            >
                                <span
                                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${model.selected ? 'border-emerald-600' : 'es-global-outline'} ${!model.selected && !canSelect(model) ? 'opacity-40' : ''}`}
                                    aria-hidden="true"
                                >
                                    {model.selected ? <span className="h-2 w-2 rounded-full bg-emerald-600" /> : null}
                                </span>
                                <span className="min-w-0 truncate text-sm font-semibold es-general-text">{model.label}</span>
                                {model.selected ? (
                                    <span className="shrink-0 rounded-full bg-emerald-600/15 px-1.5 py-px text-[11px] font-semibold text-emerald-700">In use</span>
                                ) : model.recommended ? (
                                    <span className="shrink-0 rounded-full border es-global-outline px-1.5 py-px text-[11px] font-medium es-general-secondary-text">Recommended</span>
                                ) : null}
                            </button>
                            {model.stats.slice(0, columns.length).map((stat) => (
                                <div key={stat.label} className="self-center truncate text-sm tabular-nums es-general-text">
                                    {stat.label === 'Languages' && model.languages?.length ? (
                                        <HoverTooltip multiline label={languageList(model.languages)}>
                                            <span className="cursor-help underline decoration-dotted underline-offset-2">{stat.value}</span>
                                        </HoverTooltip>
                                    ) : stat.value}
                                </div>
                            ))}
                            {fit.size ? (
                                <div className="self-center text-sm tabular-nums es-general-text">
                                    {formatModelBytes(model.downloaded === true && model.sizeOnDiskBytes ? model.sizeOnDiskBytes : model.downloadBytes)}
                                </div>
                            ) : null}
                            <div className="row-span-2 flex items-center justify-end">
                                <RowAction
                                    model={model}
                                    busy={busy}
                                    onDownload={() => onDownload(model)}
                                    onRemove={() => onRemove(model)}
                                    onCancel={() => onCancel(model)}
                                />
                            </div>

                            <div style={{ gridColumn: `span ${dataColumnCount} / span ${dataColumnCount}` }} className="pl-[26px] text-xs leading-relaxed es-general-secondary-text">
                                <span>{model.vendor} · {model.summary}</span>
                                {renderMemory ? renderMemory(model) : null}
                                {model.unsupportedLanguage ? (
                                    <span className="mt-1 flex items-start gap-1.5 text-amber-600" role="note">
                                        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                                        Doesn't transcribe {languageName(model.unsupportedLanguage)}, your speech language.
                                    </span>
                                ) : null}
                                {failed ? (
                                    <span className="mt-1 block es-danger-text" role="alert">{model.download?.error || 'The download failed.'}</span>
                                ) : null}
                            </div>
                            <div className="whitespace-nowrap text-[11px] es-general-secondary-text">
                                {busyId === model.id ? <Loader2 size={11} className="animate-spin" aria-label="Working" /> : <DiskState model={model} />}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
