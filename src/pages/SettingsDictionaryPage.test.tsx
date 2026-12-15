import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SettingsDictionaryPage from './SettingsDictionaryPage';
import {
    MAX_DICTIONARY_WORDS,
    addDictionaryEntries,
    describeDictionaryAddResult,
    formatDictionaryDate,
    parseDictionaryText,
    sortDictionaryEntries,
    summarizeDictionary,
} from '../utils/speechDictionary';

const NOW = new Date(2026, 10, 9, 12, 0, 0);
const DAY = 86400000;

function renderPage(sttDictionary: any[] = []) {
    const updateSettings = jest.fn().mockResolvedValue(undefined);
    render(<SettingsDictionaryPage settings={{ aiEngine: { sttDictionary } } as any} updateSettings={updateSettings} />);
    return updateSettings;
}

function savedEntries(updateSettings: jest.Mock) {
    return updateSettings.mock.calls[updateSettings.mock.calls.length - 1][0].aiEngine.sttDictionary;
}

describe('dictionary helpers', () => {
    test('parses words, lists, and arrow replacements', () => {
        expect(parseDictionaryText('like ->')).toEqual([{ heardAs: 'like', term: '' }]);
        expect(parseDictionaryText('Okonkwo, Quillbridge\nescrow bolt -> Escribolt\ncue three => Q3; Zed\nゾーベクサ → Zarvexa')).toEqual([
            { term: 'Okonkwo' },
            { term: 'Quillbridge' },
            { heardAs: 'escrow bolt', term: 'Escribolt' },
            { heardAs: 'cue three', term: 'Q3; Zed' },
            { heardAs: 'ゾーベクサ', term: 'Zarvexa' },
        ]);
    });

    test('adds entries with a date, skipping duplicates and anything over the word limit', () => {
        const full = Array.from({ length: MAX_DICTIONARY_WORDS - 1 }, (_, i) => ({ term: `Word ${i}`, addedAt: null }));
        const result = addDictionaryEntries(full, [
            { term: 'word 0' },
            { term: 'New' },
            { term: 'Too many' },
            { heardAs: 'escrow bolt', term: 'Escribolt' },
        ], NOW.getTime());
        expect(result.addedWords).toBe(1);
        expect(result.addedReplacements).toBe(1);
        expect(result.duplicates).toBe(1);
        expect(result.overLimit).toBe(1);
        expect(result.next.slice(-2)).toEqual([
            { term: 'New', addedAt: NOW.getTime() },
            { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: NOW.getTime() },
        ]);
        expect(describeDictionaryAddResult(result)).toBe('Added 1 word and 1 replacement · 1 already in your dictionary · 1 over the limit');
    });

    test('formats added dates like a list of recent items', () => {
        expect(formatDictionaryDate(NOW.getTime(), NOW)).toBe('Today');
        expect(formatDictionaryDate(NOW.getTime() - DAY, NOW)).toBe('Yesterday');
        expect(formatDictionaryDate(new Date(2026, 9, 30).getTime(), NOW, 'en-US')).toBe('Oct 30');
        expect(formatDictionaryDate(new Date(2025, 9, 30).getTime(), NOW, 'en-US')).toBe('Oct 30, 2025');
        expect(formatDictionaryDate(null, NOW)).toBe('Earlier');
    });

    test('sorts newest first and keeps undated entries last', () => {
        const sorted = sortDictionaryEntries([
            { term: 'Old', addedAt: null },
            { term: 'Mid', addedAt: 2 },
            { term: 'New', addedAt: 3 },
        ]);
        expect(sorted.map((entry) => entry.term)).toEqual(['New', 'Mid', 'Old']);
        expect(summarizeDictionary(sorted)).toBe('3 words');
    });
});

describe('SettingsDictionaryPage', () => {
    test('shows each entry with when it was added', () => {
        renderPage([
            { term: 'Okonkwo', addedAt: Date.now() },
            { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: null },
        ]);
        const list = screen.getByRole('list', { name: 'Dictionary entries' });
        const rows = within(list).getAllByRole('listitem');
        expect(rows[0].textContent).toContain('Okonkwo');
        expect(rows[0].textContent).toContain('Today');
        expect(rows[1].textContent).toContain('escrow bolt');
        expect(rows[1].textContent).toContain('Escribolt');
        expect(rows[1].textContent).toContain('Earlier');
    });

    test('adds several words pasted into the box', () => {
        const updateSettings = renderPage([{ term: 'Acme', addedAt: null }]);
        fireEvent.click(screen.getByRole('button', { name: 'Add word' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Word or phrase' }), { target: { value: 'Okonkwo, acme, Quillbridge' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(savedEntries(updateSettings).map((entry: any) => entry.term)).toEqual(['Acme', 'Okonkwo', 'Quillbridge']);
        expect(screen.getByRole('status').textContent).toBe('Added 2 words · 1 already in your dictionary');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('adds a replacement from the two fields', () => {
        const updateSettings = renderPage();
        fireEvent.click(screen.getByRole('button', { name: 'Add replacement' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'When the transcript says' }), { target: { value: 'escrow bolt' } });
        fireEvent.change(screen.getByRole('textbox', { name: 'Write it as' }), { target: { value: 'Escribolt' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(savedEntries(updateSettings)).toEqual([
            expect.objectContaining({ term: 'Escribolt', heardAs: 'escrow bolt' }),
        ]);
    });

    test('a replacement needs what the transcript says', () => {
        const updateSettings = renderPage();
        fireEvent.click(screen.getByRole('button', { name: 'Add replacement' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Write it as' }), { target: { value: 'Escribolt' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(updateSettings).not.toHaveBeenCalled();
        expect(screen.getByRole('status').textContent).toBe('Fill in what the transcript says');
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('a replacement with an empty "Write it as" removes the words, like a filler word', () => {
        const updateSettings = renderPage();
        fireEvent.click(screen.getByRole('button', { name: 'Add replacement' }));
        expect(screen.getByRole('dialog').textContent).toContain('Leave “Write it as” empty to remove the words');
        fireEvent.change(screen.getByRole('textbox', { name: 'When the transcript says' }), { target: { value: 'you know' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(savedEntries(updateSettings)).toEqual([
            expect.objectContaining({ term: '', heardAs: 'you know' }),
        ]);
    });

    test('a removal shows as "removed" and counts as a replacement', () => {
        renderPage([{ term: '', heardAs: 'you know', addedAt: 1 }]);
        const list = screen.getByRole('list', { name: 'Dictionary entries' });
        expect(within(list).getByRole('listitem').textContent).toContain('you know');
        expect(within(list).getByRole('listitem').textContent).toContain('removed');
        expect(screen.getByRole('button', { name: 'Edit you know → removed' })).toBeTruthy();
        expect(screen.getByRole('button', { name: /^Replacements/ }).textContent).toBe('Replacements1');
    });

    test('edits an entry in place, keeping its date', () => {
        const updateSettings = renderPage([
            { term: 'Okonkwo', addedAt: 3 },
            { term: 'Quilbridge', addedAt: 2 },
        ]);
        fireEvent.click(screen.getByRole('button', { name: 'Edit Quilbridge' }));
        const field = screen.getByRole('textbox', { name: 'Word or phrase' }) as HTMLInputElement;
        expect(field.value).toBe('Quilbridge');
        fireEvent.change(field, { target: { value: 'okonkwo' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(updateSettings).not.toHaveBeenCalled();
        expect(screen.getByRole('status').textContent).toBe('That is already in your dictionary');

        fireEvent.change(field, { target: { value: 'Quillbridge' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(savedEntries(updateSettings)).toEqual([
            { term: 'Okonkwo', addedAt: 3 },
            { term: 'Quillbridge', addedAt: 2 },
        ]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('sorts newest first by default, and by oldest or alphabetical on request', () => {
        renderPage([
            { term: 'Quillbridge', addedAt: 1 },
            { term: 'Zarvexa', addedAt: 3 },
            { term: 'acme', addedAt: 2 },
        ]);
        const terms = () => within(screen.getByRole('list', { name: 'Dictionary entries' }))
            .getAllByRole('listitem').map((row) => row.textContent?.replace(/Jan 1, 1970|Dec 31, 1969/, ''));
        expect(terms()).toEqual(['Zarvexa', 'acme', 'Quillbridge']);

        fireEvent.click(screen.getByRole('button', { name: 'Sort: Newest first' }));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Oldest first' }));
        expect(terms()).toEqual(['Quillbridge', 'acme', 'Zarvexa']);
        expect(screen.queryByRole('menu')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Sort: Oldest first' }));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Alphabetical (A-Z)' }));
        expect(terms()).toEqual(['acme', 'Quillbridge', 'Zarvexa']);
    });

    test('built-in filler words are folded into one row that opens on click or when searched', () => {
        renderPage([{ term: 'Escribolt', heardAs: 'escrow bolt', addedAt: 1 }]);
        const toggle = screen.getByRole('button', { name: /Filler words/ });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.textContent).toContain('14 built in');
        expect(screen.queryByRole('list', { name: 'Built-in filler words' })).toBeNull();
        // Your own counts don't include them.
        expect(screen.getByRole('button', { name: /^Replacements/ }).textContent).toBe('Replacements1');

        fireEvent.click(toggle);
        const builtIn = screen.getByRole('list', { name: 'Built-in filler words' });
        const items = within(builtIn).getAllByRole('listitem');
        expect(items).toHaveLength(14);
        expect(items[0].textContent).toContain('removed');
        expect(items[0].textContent).toContain('Built-in');
        expect(within(builtIn).queryByRole('button')).toBeNull();
        fireEvent.click(toggle);
        expect(screen.queryByRole('list', { name: 'Built-in filler words' })).toBeNull();

        fireEvent.change(screen.getByRole('textbox', { name: 'Search dictionary' }), { target: { value: 'euh' } });
        expect(within(screen.getByRole('list', { name: 'Built-in filler words' })).getAllByRole('listitem')).toHaveLength(1);
        expect(screen.getByRole('list', { name: 'Built-in filler words' }).textContent).not.toContain('English');

        fireEvent.change(screen.getByRole('textbox', { name: 'Search dictionary' }), { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: /^Words/ }));
        expect(screen.queryByRole('button', { name: /Filler words/ })).toBeNull();
    });

    test('filters and searches entries, and removes one', () => {
        const updateSettings = renderPage([
            { term: 'Okonkwo', addedAt: 3 },
            { term: 'Quillbridge', addedAt: 2 },
            { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: 1 },
        ]);
        fireEvent.click(screen.getByRole('button', { name: /^Replacements/ }));
        expect(within(screen.getByRole('list', { name: 'Dictionary entries' })).getAllByRole('listitem')).toHaveLength(1);

        fireEvent.click(screen.getByRole('button', { name: /^All/ }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Search dictionary' }), { target: { value: 'quill' } });
        expect(within(screen.getByRole('list', { name: 'Dictionary entries' })).getAllByRole('listitem')).toHaveLength(1);

        fireEvent.click(screen.getByRole('button', { name: 'Remove Quillbridge' }));
        expect(updateSettings).not.toHaveBeenCalled();
        fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(savedEntries(updateSettings).map((entry: any) => entry.term)).toEqual(['Okonkwo', 'Escribolt']);
    });

    test('an empty dictionary shows only the built-in filler words', () => {
        renderPage();
        expect(screen.queryByText('Teach Escribolt your words')).toBeNull();
        expect(screen.queryByRole('list', { name: 'Dictionary entries' })).toBeNull();
        expect(screen.getByRole('button', { name: /Filler words/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Add word' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Add replacement' })).toBeTruthy();
    });
});

describe('with Parakeet on this Mac', () => {
    const local = { dictation: 'local', meetingTranscription: 'cloud', aiActions: 'local', summaries: 'local' };

    test('the page says Words are ignored, and links to switch models', () => {
        const onOpenLocalModels = jest.fn();
        render(
            <SettingsDictionaryPage
                settings={{ mode: 'pro', localSttModel: 'parakeet-v3', processingModes: local, aiEngine: { sttDictionary: [] } } as any}
                updateSettings={jest.fn()}
                onOpenLocalModels={onOpenLocalModels}
            />,
        );
        const note = screen.getByRole('note');
        expect(note.textContent).toContain('Dictation on this Mac uses Parakeet, which ignores Words. Replacements still apply.');
        fireEvent.click(within(note).getByRole('button', { name: 'Switch to Whisper' }));
        expect(onOpenLocalModels).toHaveBeenCalled();
    });

    test('nothing is said with Whisper, or when speech runs in the cloud', () => {
        const { unmount } = render(
            <SettingsDictionaryPage settings={{ mode: 'pro', localSttModel: 'whisper-turbo', processingModes: local, aiEngine: { sttDictionary: [] } } as any} updateSettings={jest.fn()} />,
        );
        expect(screen.queryByRole('note')).toBeNull();
        unmount();
        render(
            <SettingsDictionaryPage
                settings={{ mode: 'pro', localSttModel: 'parakeet-v3', processingModes: { ...local, dictation: 'cloud' }, aiEngine: { sttDictionary: [] } } as any}
                updateSettings={jest.fn()}
            />,
        );
        expect(screen.queryByRole('note')).toBeNull();
    });
});
