import React from 'react';
import { AlertTriangle, ArrowRight, ArrowRightLeft, ArrowUpDown, Check, CaseSensitive, ChevronDown, Eraser, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import type { UiSettings } from '../types';
import { SettingsPage } from '../components/SettingsLayout';
import { BUILT_IN_FILLER_WORDS } from '../utils/fillerWords';
import {
    MAX_DICTIONARY_REPLACEMENTS,
    MAX_DICTIONARY_WORDS,
    addDictionaryEntries,
    cleanDictionaryText,
    describeDictionaryAddResult,
    describeDictionaryEntry,
    formatDictionaryDate,
    isRemoval,
    isReplacement,
    normalizeDictionaryEntries,
    parseDictionaryText,
    sortDictionaryEntries,
    type DictionaryEntry,
} from '../utils/speechDictionary';

export interface SettingsDictionaryPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    /** Opens Settings > On-device models. */
    onOpenLocalModels?: () => void;
}

/**
 * Parakeet takes no word hints, so Words do nothing for Dictation or Meetings that
 * run on this Mac with it. Replacements are applied afterwards and still work.
 */
function wordsIgnoredOnThisMac(settings: UiSettings): string | null {
    if (settings.localSttModel !== 'parakeet-v3') return null;
    const modes = settings.processingModes || ({} as UiSettings['processingModes']);
    const local = (feature: 'dictation' | 'meetingTranscription') => settings.mode === 'local' || modes[feature] === 'local';
    if (local('dictation') && local('meetingTranscription')) return 'Dictation and Meetings';
    if (local('dictation')) return 'Dictation';
    if (local('meetingTranscription')) return 'Meetings';
    return null;
}

type DictionaryFilter = 'all' | 'words' | 'replacements';
type AddMode = 'word' | 'replacement';
type DictionarySort = 'newest' | 'oldest' | 'alphabetical';

const SORT_OPTIONS: Array<{ key: DictionarySort; label: string }> = [
    { key: 'newest', label: 'Newest first' },
    { key: 'oldest', label: 'Oldest first' },
    { key: 'alphabetical', label: 'Alphabetical (A-Z)' },
];

function sortEntries(entries: DictionaryEntry[], sort: DictionarySort): DictionaryEntry[] {
    const newestFirst = sortDictionaryEntries(entries);
    if (sort === 'oldest') return newestFirst.reverse();
    if (sort === 'alphabetical') {
        return newestFirst.sort((a, b) => (a.term || a.heardAs || '').localeCompare(b.term || b.heardAs || '', undefined, { sensitivity: 'base', numeric: true }));
    }
    return newestFirst;
}

const MAX_IMPORT_BYTES = 512 * 1024;

const ACCENT = '#4CAE6B';
const ACCENT_SOFT = `color-mix(in srgb, ${ACCENT} 16%, transparent)`;
const SURFACE = 'color-mix(in srgb, var(--general-text) 5%, transparent)';
const SURFACE_STRONG = 'color-mix(in srgb, var(--general-text) 9%, transparent)';

function entryKey(entry: DictionaryEntry): string {
    return `${entry.heardAs ? `r:${entry.heardAs.toLowerCase()}` : `w:${entry.term.toLowerCase()}`}`;
}

function matchesSearch(entry: DictionaryEntry, query: string): boolean {
    if (!query) return true;
    return `${entry.term} ${entry.heardAs || ''}`.toLowerCase().includes(query);
}

export default function SettingsDictionaryPage({ settings, updateSettings, onOpenLocalModels }: SettingsDictionaryPageProps) {
    const entries = React.useMemo(
        () => normalizeDictionaryEntries(settings.aiEngine.sttDictionary),
        [settings.aiEngine.sttDictionary],
    );
    const wordCount = entries.filter((entry) => !isReplacement(entry)).length;
    const replacementCount = entries.length - wordCount;

    const [adding, setAdding] = React.useState<AddMode | null>(null);
    const [termDraft, setTermDraft] = React.useState('');
    const [heardDraft, setHeardDraft] = React.useState('');
    const [filter, setFilter] = React.useState<DictionaryFilter>('all');
    const [search, setSearch] = React.useState('');
    const [message, setMessage] = React.useState('');
    const [sort, setSort] = React.useState<DictionarySort>('newest');
    const [sortOpen, setSortOpen] = React.useState(false);
    const [editing, setEditing] = React.useState<DictionaryEntry | null>(null);
    const [removing, setRemoving] = React.useState<DictionaryEntry | null>(null);
    // Built-in filler words stay folded away unless asked for (or searched).
    const [fillersOpen, setFillersOpen] = React.useState(false);
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);

    const wordsFull = wordCount >= MAX_DICTIONARY_WORDS;
    const replacementsFull = replacementCount >= MAX_DICTIONARY_REPLACEMENTS;

    const openAdd = (mode: AddMode) => {
        setTermDraft('');
        setHeardDraft('');
        setMessage('');
        setEditing(null);
        setAdding(mode);
    };

    const openEdit = (entry: DictionaryEntry) => {
        setTermDraft(entry.term);
        setHeardDraft(entry.heardAs || '');
        setMessage('');
        setEditing(entry);
        setAdding(isReplacement(entry) ? 'replacement' : 'word');
    };

    const closeAdd = () => {
        setAdding(null);
        setEditing(null);
    };

    React.useEffect(() => {
        if (!adding && !removing && !sortOpen) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                closeAdd();
                setRemoving(null);
                setSortOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [adding, removing, sortOpen]);

    const save = (next: DictionaryEntry[]) => {
        void updateSettings({ aiEngine: { sttDictionary: next } });
    };

    const addParsed = (incoming: Array<Pick<DictionaryEntry, 'term' | 'heardAs'>>) => {
        if (!incoming.length) {
            setMessage('Nothing to add');
            return false;
        }
        const result = addDictionaryEntries(entries, incoming);
        if (result.addedWords || result.addedReplacements) {
            save(result.next);
        }
        setMessage(describeDictionaryAddResult(result));
        return true;
    };

    const saveEdit = (original: DictionaryEntry) => {
        const term = cleanDictionaryText(termDraft);
        const heardAs = cleanDictionaryText(heardDraft);
        const replacement = isReplacement(original);
        // A replacement may leave "Write it as" empty: the words are removed.
        if (replacement ? !heardAs : !term) {
            setMessage(replacement ? 'Fill in what the transcript says' : 'Enter a word or phrase');
            return;
        }
        if (replacement && term && heardAs.toLowerCase() === term.toLowerCase()) {
            setMessage('The replacement must differ from what the transcript says');
            return;
        }
        const originalKey = entryKey(original);
        const updated: DictionaryEntry = replacement
            ? { term, heardAs, addedAt: original.addedAt }
            : { term, addedAt: original.addedAt };
        const updatedKey = entryKey(updated);
        if (updatedKey !== originalKey && entries.some((candidate) => entryKey(candidate) === updatedKey)) {
            setMessage('That is already in your dictionary');
            return;
        }
        if (term !== original.term || heardAs !== (original.heardAs || '')) {
            save(entries.map((candidate) => (entryKey(candidate) === originalKey ? updated : candidate)));
            setMessage(`Updated ${describeDictionaryEntry(updated)}`);
        }
        closeAdd();
    };

    const submit = () => {
        if (editing) {
            saveEdit(editing);
            return;
        }
        if (adding === 'replacement') {
            if (!heardDraft.trim()) {
                setMessage('Fill in what the transcript says');
                return;
            }
            if (addParsed([{ heardAs: heardDraft, term: termDraft }])) closeAdd();
            return;
        }
        if (addParsed(parseDictionaryText(termDraft))) closeAdd();
    };

    const remove = (entry: DictionaryEntry) => {
        const key = entryKey(entry);
        save(entries.filter((candidate) => entryKey(candidate) !== key));
        setMessage(`Removed ${describeDictionaryEntry(entry)}`);
        setRemoving(null);
    };

    const importFile = async (file: File | undefined) => {
        if (!file) return;
        if (file.size > MAX_IMPORT_BYTES) {
            setMessage('That file is too large. Import a text or CSV file under 512 KB.');
            return;
        }
        const text = await file.text();
        addParsed(parseDictionaryText(text));
    };

    const query = search.trim().toLowerCase();
    const visible = sortEntries(entries, sort).filter((entry) => (
        (filter === 'all' || (filter === 'words') === !isReplacement(entry)) && matchesSearch(entry, query)
    ));
    // Built-in replacements: filler words removed from every transcript.
    const visibleFillers = filter === 'words'
        ? []
        : BUILT_IN_FILLER_WORDS.filter((filler) => !query || `${filler.word} filler`.toLowerCase().includes(query));
    const fillersShown = fillersOpen || Boolean(query);
    const now = new Date();

    const filterButton = (key: DictionaryFilter, label: string, count: number) => {
        const active = filter === key;
        return (
            <button
                key={key}
                type="button"
                aria-pressed={active}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-all duration-150 ${
                    active ? 'es-general-text shadow-sm' : 'es-general-secondary-text hover:opacity-80'
                }`}
                style={active ? { backgroundColor: 'var(--general-background)' } : undefined}
                onClick={() => setFilter(key)}
            >
                {label}
                <span
                    className="rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums"
                    style={active
                        ? { backgroundColor: ACCENT_SOFT, color: ACCENT }
                        : { backgroundColor: SURFACE_STRONG }}
                >
                    {count}
                </span>
            </button>
        );
    };

    const addCard = (mode: AddMode) => {
        const isWord = mode === 'word';
        const count = isWord ? wordCount : replacementCount;
        const max = isWord ? MAX_DICTIONARY_WORDS : MAX_DICTIONARY_REPLACEMENTS;
        const full = isWord ? wordsFull : replacementsFull;
        const ratio = Math.min(1, count / max);
        return (
            <div className="flex flex-col rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                            {isWord
                                ? <CaseSensitive size={17} className="es-general-secondary-text" aria-hidden="true" />
                                : <ArrowRightLeft size={15} className="es-general-secondary-text" aria-hidden="true" />}
                            {isWord ? 'Words' : 'Replacements'}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">
                            {isWord
                                ? 'Guide recognition in the cloud and on this Mac. They work best when dictation uses one language.'
                                : 'Applied to every finished transcript, so they work in any language and mode.'}
                        </p>
                    </div>
                    <button
                        type="button"
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full pl-2.5 pr-3.5 text-[13px] font-semibold shadow-sm transition-all duration-150 hover:opacity-90 active:scale-[0.97] disabled:opacity-40"
                        style={{ backgroundColor: 'var(--general-text)', color: 'var(--general-background)' }}
                        aria-label={isWord ? 'Add word' : 'Add replacement'}
                        title={full ? `You've reached the limit of ${max}. Remove some to add more.` : undefined}
                        disabled={full}
                        onClick={() => openAdd(mode)}
                    >
                        <Plus size={14} strokeWidth={2.5} />
                        <span>Add</span>
                    </button>
                </div>
                <div className="mt-auto pt-4">
                    <div className="h-1 overflow-hidden rounded-full" style={{ backgroundColor: SURFACE_STRONG }}>
                        <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${ratio * 100}%`, backgroundColor: ratio >= 1 ? '#D9822B' : ACCENT }}
                        />
                    </div>
                    <div className="mt-1.5 text-[11px] tabular-nums es-general-secondary-text">
                        {count} of {max}{full ? ' · limit reached' : ''}
                    </div>
                </div>
            </div>
        );
    };

    const fieldClass = 'h-11 w-full rounded-xl border es-global-outline bg-transparent px-3.5 text-[15px] es-general-text outline-none transition-shadow placeholder:text-stone-500 focus:ring-2 focus:ring-[#4CAE6B]/40';

    return (
        <div data-tour-id="settings-dictionary">
            <SettingsPage
                title="Dictionary"
                description="Words Escribolt should always get right, in dictation and meeting transcripts."
                headerAction={(
                    <>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".txt,.csv,text/plain,text/csv"
                            className="hidden"
                            aria-label="Import dictionary file"
                            onChange={(event) => {
                                void importFile(event.target.files?.[0]);
                                event.target.value = '';
                            }}
                        />
                        <button
                            type="button"
                            className="h-9 rounded-full border es-global-outline px-4 inline-flex items-center gap-1.5 text-sm font-medium es-general-item-hover es-general-text transition-colors"
                            title="One entry per line. Write replacements as: heard -> Correct"
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <Upload size={14} />
                            <span>Import</span>
                        </button>
                    </>
                )}
            >
                <div className="space-y-6">
                    {wordsIgnoredOnThisMac(settings) ? (
                        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed es-general-text" role="note">
                            <AlertTriangle size={14} className="mt-px shrink-0 text-amber-600" />
                            <span>
                                {wordsIgnoredOnThisMac(settings)} on this Mac {wordsIgnoredOnThisMac(settings)!.includes(' and ') ? 'use' : 'uses'} Parakeet, which ignores Words. Replacements still apply.{' '}
                                {onOpenLocalModels ? (
                                    <button type="button" className="font-medium underline underline-offset-2" onClick={onOpenLocalModels}>
                                        Switch to Whisper
                                    </button>
                                ) : 'Switch to Whisper in On-device models'} to use them.
                            </span>
                        </div>
                    ) : null}
                    <div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {addCard('word')}
                            {addCard('replacement')}
                        </div>
                        {!adding && message ? (
                            <p className="mt-3 px-1 text-xs es-general-secondary-text" role="status">{message}</p>
                        ) : null}
                    </div>

                    {/* Entries, then the built-in filler words */}
                    {entries.length || BUILT_IN_FILLER_WORDS.length ? (
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <div
                                className="inline-flex items-center gap-0.5 rounded-full p-1"
                                style={{ backgroundColor: SURFACE }}
                                role="group"
                                aria-label="Filter dictionary"
                            >
                                {filterButton('all', 'All', entries.length)}
                                {filterButton('words', 'Words', wordCount)}
                                {filterButton('replacements', 'Replacements', replacementCount)}
                            </div>
                            <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
                            <div
                                className="relative min-w-0 flex-1 rounded-full border transition-shadow focus-within:ring-2 focus-within:ring-[#4CAE6B]/40 sm:w-60 sm:flex-none"
                                style={{ backgroundColor: 'var(--input-background)', borderColor: 'var(--input-border)' }}
                            >
                                <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 es-general-secondary-text" />
                                <input
                                    className="h-10 w-full rounded-full bg-transparent pl-9 pr-9 text-sm es-general-text outline-none placeholder:text-stone-500"
                                    placeholder="Search"
                                    aria-label="Search dictionary"
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                />
                                {search ? (
                                    <button
                                        type="button"
                                        className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full es-general-secondary-text es-general-item-hover"
                                        aria-label="Clear search"
                                        onClick={() => setSearch('')}
                                    >
                                        <X size={13} />
                                    </button>
                                ) : null}
                            </div>
                            <div className="relative shrink-0">
                                <button
                                    type="button"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg es-general-secondary-text es-general-item-hover transition-all duration-150"
                                    aria-label={`Sort: ${SORT_OPTIONS.find((option) => option.key === sort)?.label}`}
                                    aria-haspopup="menu"
                                    aria-expanded={sortOpen}
                                    title="Sort"
                                    onClick={() => setSortOpen((open) => !open)}
                                >
                                    <ArrowUpDown size={15} />
                                </button>
                                {sortOpen ? (
                                    <>
                                        <div className="fixed inset-0 z-10" onClick={() => setSortOpen(false)} aria-hidden="true" />
                                        <div
                                            role="menu"
                                            aria-label="Sort dictionary"
                                            className="absolute right-0 top-full z-20 mt-2 w-52 animate-fade-in rounded-xl border es-global-outline es-general-background p-1 shadow-xl"
                                        >
                                            {SORT_OPTIONS.map((option) => (
                                                <button
                                                    key={option.key}
                                                    type="button"
                                                    role="menuitemradio"
                                                    aria-checked={sort === option.key}
                                                    className="flex h-9 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm es-general-text es-general-item-hover"
                                                    onClick={() => {
                                                        setSort(option.key);
                                                        setSortOpen(false);
                                                    }}
                                                >
                                                    <span>{option.label}</span>
                                                    {sort === option.key ? <Check size={14} style={{ color: ACCENT }} aria-hidden="true" /> : null}
                                                </button>
                                            ))}
                                        </div>
                                    </>
                                ) : null}
                            </div>
                            </div>
                        </div>

                        {visible.length || visibleFillers.length ? (
                            <div className="space-y-6">
                                {visible.length ? (
                                <ul aria-label="Dictionary entries" className="overflow-hidden rounded-2xl border es-global-outline">
                                    {visible.map((entry) => {
                                        const replacement = isReplacement(entry);
                                        const label = describeDictionaryEntry(entry);
                                        return (
                                            <li
                                                key={entryKey(entry)}
                                                className="group flex animate-fade-in items-center gap-3 border-b es-global-outline px-4 py-3 transition-colors last:border-b-0 hover:bg-[color:var(--dictionary-row-hover)]"
                                                style={{ ['--dictionary-row-hover' as any]: SURFACE }}
                                            >
                                                <span
                                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                                                    style={{ backgroundColor: SURFACE_STRONG }}
                                                >
                                                    {replacement
                                                        ? <ArrowRightLeft size={15} className="es-general-secondary-text" aria-label="Replacement" />
                                                        : <CaseSensitive size={16} className="es-general-secondary-text" aria-label="Word" />}
                                                </span>
                                                <span className="flex min-w-0 flex-1 items-center gap-2 text-[15px] es-general-text" title={label}>
                                                    {replacement ? (
                                                        <>
                                                            <span className="min-w-0 truncate es-general-secondary-text line-through decoration-1">{entry.heardAs}</span>
                                                            <ArrowRight size={13} className="shrink-0 es-general-secondary-text" aria-label="becomes" />
                                                        </>
                                                    ) : null}
                                                    {isRemoval(entry)
                                                        ? <span className="italic es-general-secondary-text">removed</span>
                                                        : <span className="min-w-0 truncate font-medium">{entry.term}</span>}
                                                </span>
                                                <span className="shrink-0 text-xs tabular-nums es-general-secondary-text">{formatDictionaryDate(entry.addedAt, now)}</span>
                                                <button
                                                    type="button"
                                                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg es-general-secondary-text es-general-item-hover opacity-0 transition-all duration-150 focus-visible:opacity-100 group-hover:opacity-100"
                                                    onClick={() => openEdit(entry)}
                                                    aria-label={`Edit ${label}`}
                                                >
                                                    <Pencil size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="-ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[color:var(--general-secondary-text)] opacity-0 transition-all duration-150 hover:bg-[#FF3B30]/15 hover:text-[#FF3B30] focus-visible:opacity-100 group-hover:opacity-100"
                                                    onClick={() => setRemoving(entry)}
                                                    aria-label={`Remove ${label}`}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                                ) : null}

                                {visibleFillers.length ? (
                                    <section aria-label="Filler words">
                                        <button
                                            type="button"
                                            className="flex w-full items-center gap-3 rounded-2xl border es-global-outline px-4 py-3 text-left transition-colors es-general-item-hover"
                                            aria-expanded={fillersShown}
                                            aria-controls="dictionary-builtin-fillers"
                                            onClick={() => setFillersOpen((open) => !open)}
                                        >
                                            <span
                                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                                                style={{ backgroundColor: SURFACE_STRONG }}
                                            >
                                                <Eraser size={15} className="es-general-secondary-text" aria-hidden="true" />
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-sm font-medium es-general-text">Filler words</span>
                                                <span className="block text-xs es-general-secondary-text">
                                                    um, uh, erm and others are removed from every transcript, in every language.
                                                </span>
                                            </span>
                                            <span
                                                className="inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium es-general-secondary-text"
                                                style={{ backgroundColor: SURFACE_STRONG }}
                                            >
                                                {visibleFillers.length} built in
                                            </span>
                                            <ChevronDown
                                                size={16}
                                                className={`shrink-0 es-general-secondary-text transition-transform duration-150 ${fillersShown ? 'rotate-180' : ''}`}
                                                aria-hidden="true"
                                            />
                                        </button>
                                        {fillersShown ? (
                                        <ul id="dictionary-builtin-fillers" aria-label="Built-in filler words" className="mt-2 overflow-hidden rounded-2xl border es-global-outline">
                                            {visibleFillers.map((filler) => (
                                                <li
                                                    key={filler.word}
                                                    className="flex items-center gap-3 border-b es-global-outline px-4 py-3 last:border-b-0"
                                                    title={filler.note}
                                                >
                                                    <span
                                                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                                                        style={{ backgroundColor: SURFACE_STRONG }}
                                                    >
                                                        <Eraser size={15} className="es-general-secondary-text" aria-label="Built-in replacement" />
                                                    </span>
                                                    <span className="flex min-w-0 flex-1 flex-col">
                                                        <span className="flex min-w-0 items-center gap-2 text-[15px] es-general-text">
                                                            <span className="min-w-0 truncate es-general-secondary-text line-through decoration-1">{filler.word}</span>
                                                            <ArrowRight size={13} className="shrink-0 es-general-secondary-text" aria-label="becomes" />
                                                            <span className="italic es-general-secondary-text">removed</span>
                                                        </span>
                                                        {filler.note ? (
                                                            <span className="mt-0.5 text-xs leading-relaxed es-general-secondary-text">{filler.note}</span>
                                                        ) : null}
                                                    </span>
                                                    <span
                                                        className="inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium es-general-secondary-text"
                                                        style={{ backgroundColor: SURFACE_STRONG }}
                                                    >
                                                        Built-in
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                        ) : null}
                                    </section>
                                ) : null}
                            </div>
                            ) : (
                                <div className="rounded-2xl border es-global-outline px-6 py-10 text-center">
                                    <Search size={20} className="mx-auto es-general-secondary-text" aria-hidden="true" />
                                    <div className="mt-3 text-sm es-general-secondary-text">No entries match your search.</div>
                                </div>
                        )}
                    </div>
                    ) : null}
                </div>
            </SettingsPage>

            {adding ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(2px)' }}
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) closeAdd();
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="dictionary-add-title"
                        className={`w-full ${adding === 'replacement' ? 'max-w-lg' : 'max-w-md'} animate-fade-in rounded-2xl border es-global-outline es-general-background p-6 shadow-2xl`}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h2 id="dictionary-add-title" className="text-lg font-semibold tracking-tight es-general-text">
                                    {editing
                                        ? (adding === 'word' ? 'Edit word' : 'Edit replacement')
                                        : (adding === 'word' ? 'Add a word' : 'Add a replacement')}
                                </h2>
                                <p className="mt-1 text-sm es-general-secondary-text">
                                    {adding === 'word'
                                        ? 'A name, product, or acronym to recognize.'
                                        : 'Fix a word or phrase the transcript keeps getting wrong.'}
                                </p>
                            </div>
                            <button
                                type="button"
                                className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full es-general-secondary-text es-general-item-hover"
                                aria-label="Close"
                                onClick={() => closeAdd()}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form
                            className="mt-5"
                            onSubmit={(event) => {
                                event.preventDefault();
                                submit();
                            }}
                        >
                            {adding === 'replacement' ? (
                                <div className="flex items-end gap-2">
                                    <label className="block min-w-0 flex-1">
                                        <span className="mb-1.5 block text-xs font-medium es-general-secondary-text">When the transcript says</span>
                                        <input
                                            className={fieldClass}
                                            placeholder="escrow bolt"
                                            aria-label="When the transcript says"
                                            value={heardDraft}
                                            autoFocus
                                            onChange={(event) => setHeardDraft(event.target.value)}
                                        />
                                    </label>
                                    <span className="flex h-11 shrink-0 items-center es-general-secondary-text" aria-hidden="true">
                                        <ArrowRight size={18} />
                                    </span>
                                    <label className="block min-w-0 flex-1">
                                        <span className="mb-1.5 block text-xs font-medium es-general-secondary-text">Write it as</span>
                                        <input
                                            className={fieldClass}
                                            placeholder="Escribolt, or leave empty"
                                            aria-label="Write it as"
                                            value={termDraft}
                                            onChange={(event) => setTermDraft(event.target.value)}
                                        />
                                    </label>
                                </div>
                            ) : (
                                <input
                                    className={fieldClass}
                                    placeholder="Add a name, product, or acronym"
                                    aria-label="Word or phrase"
                                    value={termDraft}
                                    autoFocus
                                    onChange={(event) => setTermDraft(event.target.value)}
                                />
                            )}
                            <p className="mt-2.5 min-h-[1rem] text-xs es-general-secondary-text" role="status">
                                {message || (adding === 'word'
                                    ? (editing ? '' : 'Add several at once, separated by commas.')
                                    : 'Leave “Write it as” empty to remove the words, like a filler word.')}
                            </p>
                            <div className="mt-5 flex justify-end gap-2">
                                <button
                                    type="button"
                                    className="h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                                    onClick={() => closeAdd()}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="h-9 rounded-full px-5 text-sm font-semibold text-white transition-all duration-150 hover:brightness-110 active:scale-[0.98]"
                                    style={{ backgroundColor: ACCENT }}
                                >
                                    {editing ? 'Save' : 'Add'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            ) : null}

            {removing ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(2px)' }}
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setRemoving(null);
                    }}
                >
                    <div
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="dictionary-remove-title"
                        aria-describedby="dictionary-remove-body"
                        className="w-full max-w-sm animate-fade-in rounded-2xl border es-global-outline es-general-background p-6 shadow-2xl"
                    >
                        <span
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full"
                            style={{ backgroundColor: 'color-mix(in srgb, #FF3B30 15%, transparent)', color: '#FF3B30' }}
                            aria-hidden="true"
                        >
                            <Trash2 size={18} />
                        </span>
                        <h2 id="dictionary-remove-title" className="mt-4 text-lg font-semibold tracking-tight es-general-text">
                            {removing.heardAs ? 'Remove this replacement?' : 'Remove this word?'}
                        </h2>
                        <p id="dictionary-remove-body" className="mt-1.5 break-words text-sm leading-relaxed es-general-secondary-text">
                            <span className="font-medium es-general-text">
                                {describeDictionaryEntry(removing)}
                            </span>
                            {' '}will be removed from your dictionary.
                        </p>
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                className="h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                                autoFocus
                                onClick={() => setRemoving(null)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="h-9 rounded-full px-5 text-sm font-semibold text-white transition-all duration-150 hover:brightness-110 active:scale-[0.98]"
                                style={{ backgroundColor: '#FF3B30' }}
                                onClick={() => remove(removing)}
                            >
                                Remove
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
