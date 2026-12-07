// Renderer helpers for the speech dictionary (see src/main/voice/speechDictionary.js).
export type DictionaryEntry = {
    term: string;
    heardAs?: string;
    addedAt: number | null;
};

export const MAX_DICTIONARY_WORDS = 50;
export const MAX_DICTIONARY_REPLACEMENTS = 200;
export const MAX_DICTIONARY_TEXT_LENGTH = 60;

const REPLACEMENT_ARROW = /\s*(?:->|=>|→)\s*/;

export function cleanDictionaryText(value: string): string {
    return String(value || '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, MAX_DICTIONARY_TEXT_LENGTH)
        .trim();
}

export function isReplacement(entry: DictionaryEntry): boolean {
    return Boolean(entry.heardAs);
}

/** A replacement with nothing to write: the words are removed, like a filler word. */
export function isRemoval(entry: DictionaryEntry): boolean {
    return Boolean(entry.heardAs) && !entry.term;
}

/** "escrow bolt → Escribolt", "you know → removed", or the word itself. */
export function describeDictionaryEntry(entry: DictionaryEntry): string {
    if (!entry.heardAs) return entry.term;
    return `${entry.heardAs} → ${entry.term || 'removed'}`;
}

export function normalizeDictionaryEntries(raw: unknown): DictionaryEntry[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((entry: any) => ({
            term: cleanDictionaryText(entry?.term),
            ...(cleanDictionaryText(entry?.heardAs) ? { heardAs: cleanDictionaryText(entry?.heardAs) } : {}),
            addedAt: Number.isFinite(Number(entry?.addedAt)) && Number(entry?.addedAt) > 0 ? Number(entry.addedAt) : null,
        }))
        .filter((entry) => entry.term || entry.heardAs);
}

/**
 * Parse typed, pasted or imported text. One entry per line; "heard -> Correct"
 * (also => or →) makes a replacement, otherwise commas and semicolons separate words.
 * "heard ->" with nothing after the arrow removes the words.
 */
export function parseDictionaryText(text: string): Array<Pick<DictionaryEntry, 'term' | 'heardAs'>> {
    const entries: Array<Pick<DictionaryEntry, 'term' | 'heardAs'>> = [];
    String(text || '').split(/\r?\n/).forEach((line) => {
        if (REPLACEMENT_ARROW.test(line)) {
            const [heardAs, term] = line.split(REPLACEMENT_ARROW).map(cleanDictionaryText);
            if (heardAs) entries.push({ heardAs, term: term || '' });
            return;
        }
        line.split(/[,;]+/).map(cleanDictionaryText).filter(Boolean).forEach((term) => entries.push({ term }));
    });
    return entries;
}

export type DictionaryAddResult = {
    next: DictionaryEntry[];
    addedWords: number;
    addedReplacements: number;
    duplicates: number;
    overLimit: number;
};

export function addDictionaryEntries(
    current: DictionaryEntry[],
    incoming: Array<Pick<DictionaryEntry, 'term' | 'heardAs'>>,
    now: number = Date.now(),
): DictionaryAddResult {
    const next = [...current];
    const words = new Set(current.filter((entry) => !isReplacement(entry)).map((entry) => entry.term.toLowerCase()));
    const heard = new Set(current.filter(isReplacement).map((entry) => String(entry.heardAs).toLowerCase()));
    let wordCount = words.size;
    let replacementCount = heard.size;
    const result = { addedWords: 0, addedReplacements: 0, duplicates: 0, overLimit: 0 };

    incoming.forEach((raw) => {
        const term = cleanDictionaryText(raw.term);
        const heardAs = cleanDictionaryText(raw.heardAs || '');
        if (!term && !heardAs) return;
        if (heardAs) {
            const key = heardAs.toLowerCase();
            if (heard.has(key) || key === term.toLowerCase()) {
                result.duplicates += 1;
                return;
            }
            if (replacementCount >= MAX_DICTIONARY_REPLACEMENTS) {
                result.overLimit += 1;
                return;
            }
            heard.add(key);
            replacementCount += 1;
            next.push({ term, heardAs, addedAt: now });
            result.addedReplacements += 1;
            return;
        }
        const key = term.toLowerCase();
        if (words.has(key)) {
            result.duplicates += 1;
            return;
        }
        if (wordCount >= MAX_DICTIONARY_WORDS) {
            result.overLimit += 1;
            return;
        }
        words.add(key);
        wordCount += 1;
        next.push({ term, addedAt: now });
        result.addedWords += 1;
    });

    return { next, ...result };
}

function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

export function describeDictionaryAddResult(result: DictionaryAddResult): string {
    const parts: string[] = [];
    const added = [
        result.addedWords ? plural(result.addedWords, 'word', 'words') : '',
        result.addedReplacements ? plural(result.addedReplacements, 'replacement', 'replacements') : '',
    ].filter(Boolean);
    if (added.length) parts.push(`Added ${added.join(' and ')}`);
    if (result.duplicates) parts.push(`${result.duplicates} already in your dictionary`);
    if (result.overLimit) parts.push(`${result.overLimit} over the limit`);
    return parts.join(' · ') || 'Nothing to add';
}

/** "Today", "Yesterday", "Oct 30", "Oct 30, 2025", or "Earlier" for migrated entries. */
export function formatDictionaryDate(addedAt: number | null, now: Date = new Date(), locale?: string): string {
    if (!addedAt) return 'Earlier';
    const date = new Date(addedAt);
    const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
    if (dayDiff <= 0) return 'Today';
    if (dayDiff === 1) return 'Yesterday';
    return date.toLocaleDateString(locale, date.getFullYear() === now.getFullYear()
        ? { month: 'short', day: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Newest first; migrated entries without a date go last, keeping their order. */
export function sortDictionaryEntries(entries: DictionaryEntry[]): DictionaryEntry[] {
    return entries
        .map((entry, index) => ({ entry, index }))
        .sort((a, b) => (b.entry.addedAt || 0) - (a.entry.addedAt || 0) || a.index - b.index)
        .map(({ entry }) => entry);
}

export function summarizeDictionary(entries: DictionaryEntry[]): string {
    const replacements = entries.filter(isReplacement).length;
    const words = entries.length - replacements;
    if (!entries.length) return 'No words yet';
    return [
        plural(words, 'word', 'words'),
        replacements ? plural(replacements, 'replacement', 'replacements') : '',
    ].filter(Boolean).join(' · ');
}
