import React from 'react';
import { Check, ChevronDown, ChevronRight, Plus, Search } from 'lucide-react';
import Modal from './Modal';

export type ModelPickerOption = { id: string; label: string; helperText?: string };

export type ModelPickerGroup = {
    id: string;
    label: string;
    models: ModelPickerOption[];
    /** False when the provider can't be used yet (no API key); it is listed under "Add a key" instead. */
    available: boolean;
    /** Show "Use a custom model ID…" for this provider. */
    allowCustomModel?: boolean;
};

export type ModelPickerSelection = { groupId: string; modelId: string };

const CUSTOM_ROW_ID = '__custom__';

function matches(query: string, ...values: string[]) {
    const clean = query.trim().toLowerCase();
    return !clean || values.some((value) => value.toLowerCase().includes(clean));
}

/**
 * The current model as a clickable pill ("Deepgram · Nova-3 ⌄") that opens its picker.
 * The border, chevron and hover state make it read as a control, not just a label.
 */
export function ModelPickerTrigger({
    provider,
    model,
    onClick,
    ariaLabel,
    warning = false,
}: {
    provider: string;
    model?: string;
    onClick: () => void;
    ariaLabel: string;
    /** Highlights the pill when the chosen provider has no key yet. */
    warning?: boolean;
}) {
    return (
        <button
            type="button"
            aria-label={ariaLabel}
            aria-haspopup="dialog"
            title="Change model"
            className={`group inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3 text-sm transition-colors es-general-item-hover ${
                warning ? 'border-amber-500/60' : 'es-global-outline hover:border-[var(--general-secondary-text)]'
            }`}
            onClick={onClick}
        >
            <span className="min-w-0 truncate es-general-text">
                {provider}
                {model ? <span className="es-general-secondary-text"> · {model}</span> : null}
            </span>
            <ChevronDown size={14} className="shrink-0 es-general-secondary-text transition-transform group-hover:translate-y-px" />
        </button>
    );
}

export function ChangeButton({ onClick, label = 'Change', ariaLabel }: { onClick: () => void; label?: string; ariaLabel?: string }) {
    return (
        <button
            type="button"
            className="h-9 shrink-0 rounded-full border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text"
            onClick={onClick}
            aria-label={ariaLabel}
        >
            {label}
        </button>
    );
}

/**
 * Searchable model picker: one collapsible row per provider (an accordion), so a long model list
 * stays out of the way. The provider in use starts open; searching opens every provider with a match.
 */
export function ModelPickerModal({
    open,
    onClose,
    title,
    description,
    groups,
    selected,
    onSelect,
    onAddKey,
}: {
    open: boolean;
    onClose: () => void;
    title: string;
    description?: React.ReactNode;
    groups: ModelPickerGroup[];
    selected: ModelPickerSelection;
    onSelect: (selection: ModelPickerSelection) => void;
    /** Called from "Add key" on a provider that has no key yet. */
    onAddKey?: (groupId: string) => void;
}) {
    const [query, setQuery] = React.useState('');
    const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set([selected.groupId]));
    const [customGroupId, setCustomGroupId] = React.useState<string | null>(null);
    const [customDraft, setCustomDraft] = React.useState('');

    React.useEffect(() => {
        if (open) {
            setExpanded(new Set([selected.groupId]));
        } else {
            setQuery('');
            setCustomGroupId(null);
            setCustomDraft('');
        }
    }, [open, selected.groupId]);

    const choose = (selection: ModelPickerSelection) => {
        onSelect(selection);
        onClose();
    };

    const toggleGroup = (groupId: string) => {
        if (customGroupId === groupId) setCustomGroupId(null);
        setExpanded((previous) => {
            const next = new Set(previous);
            if (next.has(groupId)) next.delete(groupId);
            else next.add(groupId);
            return next;
        });
    };

    const closeCustom = () => {
        setCustomGroupId(null);
        setCustomDraft('');
    };

    const commitCustom = (groupId: string) => {
        const modelId = customDraft.trim();
        if (!modelId) return;
        choose({ groupId, modelId });
    };

    const isSearching = query.trim().length > 0;
    const available = groups.filter((group) => group.available);
    const unavailable = groups.filter((group) => !group.available);
    const visibleGroups = available
        .map((group) => ({
            group,
            models: matches(query, group.label) ? group.models : group.models.filter((model) => matches(query, model.label, model.id)),
        }))
        .filter(({ group, models }) => models.length || (group.allowCustomModel && !isSearching));
    // With a single provider (Escribolt PRO) there is nothing to collapse.
    const singleGroup = visibleGroups.length === 1 && available.length === 1;

    const renderModels = (group: ModelPickerGroup, models: ModelPickerOption[]) => (
        <ul className={singleGroup ? 'space-y-0.5' : 'space-y-0.5 pb-2 pl-6'}>
            {models.map((model) => {
                const isSelected = selected.groupId === group.id && selected.modelId === model.id;
                // Show the ID under the name only when it adds something ("Hercules" over "hercules" does not).
                const secondary = model.helperText || (model.label.toLowerCase() !== model.id.toLowerCase() ? model.id : '');
                return (
                    <li key={`${group.id}-${model.id}`}>
                        <button
                            type="button"
                            aria-pressed={isSelected}
                            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${isSelected ? 'bg-emerald-600/10' : 'es-general-item-hover'}`}
                            onClick={() => choose({ groupId: group.id, modelId: model.id })}
                        >
                            <span className="min-w-0 flex-1">
                                <span className={`block truncate text-sm ${isSelected ? 'font-semibold text-emerald-700' : 'es-general-text'}`}>{model.label}</span>
                                {secondary ? <span className="block truncate text-xs es-general-secondary-text">{secondary}</span> : null}
                            </span>
                            {isSelected ? <Check size={15} className="shrink-0 text-emerald-600" /> : null}
                        </button>
                    </li>
                );
            })}
            {group.allowCustomModel ? (
                <li key={`${group.id}-${CUSTOM_ROW_ID}`}>
                    {customGroupId === group.id ? (
                        // Looks like the list row it replaces; clicking away, Escape or Cancel closes it.
                        <div
                            className="flex items-center gap-2 rounded-lg border es-global-outline px-3 py-1"
                            onBlur={(event) => {
                                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) closeCustom();
                            }}
                        >
                            <Plus size={13} className="shrink-0 es-general-secondary-text" />
                            <input
                                className="h-8 min-w-0 flex-1 border-0 text-sm es-general-text shadow-none outline-none placeholder:text-stone-500"
                                // The theme forces inputs to var(--general-background) with !important; pointing that
                                // variable at transparent here lets the input sit flush inside the row.
                                style={{ '--general-background': 'transparent', boxShadow: 'none' } as React.CSSProperties}
                                placeholder={`${group.label} model ID`}
                                aria-label={`Custom ${group.label} model ID`}
                                value={customDraft}
                                autoFocus
                                onChange={(event) => setCustomDraft(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') { event.preventDefault(); commitCustom(group.id); }
                                    if (event.key === 'Escape') { event.stopPropagation(); closeCustom(); }
                                }}
                            />
                            <button
                                type="button"
                                className="h-7 rounded-full px-2.5 text-xs font-medium es-general-item-hover es-general-secondary-text"
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={closeCustom}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="h-7 rounded-full bg-emerald-600 px-3 text-xs font-semibold text-white disabled:opacity-40"
                                disabled={!customDraft.trim()}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => commitCustom(group.id)}
                            >
                                Use
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm es-general-item-hover es-general-secondary-text"
                            onClick={() => { setCustomGroupId(group.id); setCustomDraft(query.trim()); }}
                        >
                            <Plus size={13} className="shrink-0" /> Other model…
                        </button>
                    )}
                </li>
            ) : null}
        </ul>
    );

    return (
        <Modal open={open} onClose={onClose} title={title} className="max-w-xl">
            {description ? <p className="mb-3 text-sm es-general-secondary-text">{description}</p> : null}
            <div className="relative mb-3">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                    className="h-10 w-full rounded-xl border es-global-outline bg-transparent pl-9 pr-3 text-sm es-general-text placeholder:text-stone-500"
                    placeholder="Search models..."
                    aria-label="Search models"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    autoFocus
                />
            </div>
            <div className="max-h-[460px] overflow-auto pr-1">
                {singleGroup ? (
                    <section aria-label={visibleGroups[0].group.label}>{renderModels(visibleGroups[0].group, visibleGroups[0].models)}</section>
                ) : (
                    <div className="divide-y es-global-separator">
                        {visibleGroups.map(({ group, models }) => {
                            const isOpen = isSearching || expanded.has(group.id);
                            const inUse = selected.groupId === group.id;
                            return (
                                <section key={group.id} aria-label={group.label}>
                                    <button
                                        type="button"
                                        aria-expanded={isOpen}
                                        className="flex w-full items-center gap-2 rounded-lg px-1 py-2.5 text-left es-general-item-hover"
                                        onClick={() => toggleGroup(group.id)}
                                    >
                                        <ChevronRight size={15} className={`shrink-0 es-general-secondary-text transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                                        <span className="flex-1 text-sm font-semibold es-general-text">{group.label}</span>
                                        {inUse ? <span className="rounded-full bg-emerald-600/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700">In use</span> : null}
                                        <span className="text-xs es-general-secondary-text">{group.models.length === 1 ? '1 model' : `${group.models.length} models`}</span>
                                    </button>
                                    {isOpen ? renderModels(group, models) : null}
                                </section>
                            );
                        })}
                    </div>
                )}
                {!visibleGroups.length ? (
                    <div className="py-6 text-center text-sm es-general-secondary-text">No models match your search.</div>
                ) : null}
                {unavailable.length ? (
                    <section aria-label="Providers without a key" className="mt-4">
                        <div className="mb-2 text-xs es-general-secondary-text">Add a key to use another provider</div>
                        <div className="flex flex-wrap gap-2">
                            {unavailable.map((group) => (
                                <button
                                    key={`unavailable-${group.id}`}
                                    type="button"
                                    className="inline-flex h-8 items-center gap-1.5 rounded-full border es-global-outline px-3 text-xs font-medium es-general-item-hover es-general-text disabled:cursor-default disabled:opacity-60"
                                    disabled={!onAddKey}
                                    onClick={() => { onAddKey?.(group.id); onClose(); }}
                                >
                                    <Plus size={12} /> {group.label}
                                </button>
                            ))}
                        </div>
                    </section>
                ) : null}
            </div>
        </Modal>
    );
}
