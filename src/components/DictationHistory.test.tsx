import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DictationHistoryView } from './DictationHistory';
import {
    formatHistoryLanguage,
    formatHistoryProcessing,
    formatHistorySpeechModel,
    formatHistoryTiming,
    groupHistoryByDay,
    hasDistinctRawTranscript,
    historyApplicationName,
    type DictationHistoryEntry,
} from '../utils/dictationHistory';

jest.mock('../electronBridge', () => ({
    ipcRenderer: { invoke: jest.fn(), send: jest.fn(), on: jest.fn(), removeListener: jest.fn() },
    isElectronBridgeAvailable: () => false,
}));

const NOW = new Date(2026, 10, 26, 15, 0, 0).getTime();
const MINUTE = 60 * 1000;

function entry(overrides: Partial<DictationHistoryEntry>): DictationHistoryEntry {
    return {
        id: 'e1',
        createdAt: NOW - 42 * MINUTE,
        kind: 'hold',
        status: 'completed',
        text: 'The deploy failed because the cache key changed.',
        rawText: 'so um the deploy failed because the the cache key changed',
        error: '',
        delivered: true,
        targetApp: { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' },
        route: { provider: 'deepgram', mode: 'pro', model: 'nova-3', language: 'multi', streaming: true },
        durations: { recordingMs: 4200, processingMs: 640, totalMs: 4840 },
        ...overrides,
    };
}

const entries: DictationHistoryEntry[] = [
    entry({ id: 'slack' }),
    entry({
        id: 'note',
        kind: 'quick-note',
        createdAt: NOW - 2 * MINUTE,
        text: 'Buy oat milk.',
        rawText: 'Buy oat milk.',
        targetApp: null,
        route: { provider: 'local', mode: 'local', model: '', language: 'auto', streaming: false },
    }),
    entry({
        id: 'failed',
        kind: 'hands-free',
        status: 'failed',
        createdAt: NOW - 26 * 60 * MINUTE,
        text: '',
        rawText: '',
        error: 'Transcription failed. Check your connection.',
        delivered: false,
        targetApp: { name: 'Firefox', bundleId: 'org.mozilla.firefox' },
    }),
];

function renderView(overrides: Partial<React.ComponentProps<typeof DictationHistoryView>> = {}) {
    const props = {
        snapshot: { entries, retention: '30d' as const },
        now: NOW,
        onDelete: jest.fn(),
        onClear: jest.fn(),
        onSetRetention: jest.fn(),
        ...overrides,
    };
    render(<DictationHistoryView {...props} />);
    return props;
}

describe('Dictation history', () => {
    test('lists dictations by day, newest first, with kind and app', () => {
        renderView();
        const list = screen.getByRole('listbox', { name: 'Dictations' });
        const today = within(list).getByRole('group', { name: 'Today' });
        const options = within(today).getAllByRole('option');
        expect(options.map((option) => option.textContent)).toEqual([
            expect.stringContaining('Buy oat milk.'),
            expect.stringContaining('The deploy failed because the cache key changed.'),
        ]);
        expect(options[1].textContent).toContain('Hold to talk · Slack');
        const yesterday = within(list).getByRole('group', { name: 'Yesterday' });
        expect(yesterday.textContent).toContain('The transcription failed.');
        expect(yesterday.textContent).toContain('Hands-free · Firefox');
    });

    test('shows the final text, raw transcript and metadata of the selected dictation', () => {
        renderView();
        fireEvent.click(screen.getByText('The deploy failed because the cache key changed.', { selector: 'span' }));
        const details = screen.getByRole('region', { name: 'Dictation details' });
        expect(details.textContent).toContain('42m ago');
        expect(within(details).getByText('Raw transcript')).toBeTruthy();
        expect(details.textContent).toContain('so um the deploy failed because the the cache key changed');
        expect(details.textContent).toContain('ApplicationSlack');
        expect(details.textContent).toContain('ProcessingEscribolt Pro · streamed');
        expect(details.textContent).toContain('Speech modelDeepgram Nova-3');
        expect(details.textContent).toContain('Timing4.2 s speaking · 640 ms to paste');
        expect(details.textContent).toContain('LanguageDetected automaticallyTiming');
        expect(within(details).getByRole('button', { name: 'Copy text' })).toBeTruthy();
    });

    test('a failed dictation shows why', () => {
        renderView();
        fireEvent.click(screen.getByText('The transcription failed.', { selector: 'span' }));
        const details = screen.getByRole('region', { name: 'Dictation details' });
        expect(within(details).getByRole('status').textContent).toContain('Transcription failed. Check your connection.');
        expect(within(details).queryByText('Raw transcript')).toBeNull();
    });

    test('search filters by text and app', () => {
        renderView();
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search history' }), { target: { value: 'firefox' } });
        expect(screen.getAllByRole('option')).toHaveLength(1);
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search history' }), { target: { value: 'nothing like this' } });
        expect(screen.getByText('No dictations match your search.')).toBeTruthy();
    });

    test('delete removes the selected dictation and moves to the next one', () => {
        const props = renderView();
        const details = screen.getByRole('region', { name: 'Dictation details' });
        fireEvent.click(within(details).getByRole('button', { name: 'Delete dictation' }));
        expect(props.onDelete).toHaveBeenCalledWith('note');
    });

    test('clearing history asks first', () => {
        const props = renderView();
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        const dialog = screen.getByRole('alertdialog');
        expect(dialog.textContent).toContain('3 dictations will be deleted from this Mac.');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Clear history' }));
        expect(props.onClear).toHaveBeenCalled();
    });

    test('shortening retention confirms how many dictations go; turning it off too', () => {
        const props = renderView();
        fireEvent.click(screen.getByRole('button', { name: 'History retention: Kept 30 days' }));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Keep for 7 days' }));
        expect(props.onSetRetention).toHaveBeenCalledWith('7d');

        fireEvent.click(screen.getByRole('button', { name: 'History retention: Kept 30 days' }));
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Keep for 1 day' }));
        expect(screen.getByRole('alertdialog').textContent).toContain('1 older dictation will be deleted now.');
        fireEvent.click(screen.getByRole('button', { name: 'Delete older dictations' }));
        expect(props.onSetRetention).toHaveBeenCalledWith('1d');

        fireEvent.click(screen.getByRole('button', { name: 'History retention: Kept 30 days' }));
        fireEvent.click(screen.getByRole('menuitemradio', { name: "Don't keep history" }));
        expect(screen.getByRole('alertdialog').textContent).toContain('delete the 3 saved dictations');
    });

    test('empty and off states', () => {
        const { unmount } = render(
            <DictationHistoryView snapshot={{ entries: [], retention: '30d' }} now={NOW} onDelete={jest.fn()} onClear={jest.fn()} onSetRetention={jest.fn()} />,
        );
        expect(screen.getByText('No dictations yet')).toBeTruthy();
        unmount();
        const onSetRetention = jest.fn();
        render(<DictationHistoryView snapshot={{ entries: [], retention: 'off' }} now={NOW} onDelete={jest.fn()} onClear={jest.fn()} onSetRetention={onSetRetention} />);
        expect(screen.getByText('History is off')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Keep history for 30 days' }));
        expect(onSetRetention).toHaveBeenCalledWith('30d');
    });
});

describe('dictation history formatting', () => {
    test('processing and model labels', () => {
        expect(formatHistoryProcessing({ provider: 'local', mode: 'local', model: '', language: '', streaming: false })).toBe('On this Mac');
        expect(formatHistoryProcessing({ provider: 'openai', mode: 'byok', model: 'whisper-1', language: '', streaming: false })).toBe('Your OpenAI key');
        expect(formatHistorySpeechModel({ provider: 'openai', mode: 'byok', model: 'whisper-1', language: '', streaming: false })).toBe('OpenAI whisper-1');
        expect(formatHistorySpeechModel(null)).toBe('Unknown');
    });

    test('language row says whether it was set or detected', () => {
        expect(formatHistoryLanguage({ provider: 'deepgram', mode: 'pro', model: 'nova-3', language: 'es', streaming: true }))
            .toEqual({ tag: 'Set to', value: 'Spanish' });
        expect(formatHistoryLanguage({ provider: 'deepgram', mode: 'pro', model: 'nova-3', language: 'multi', detectedLanguage: 'de', streaming: true }))
            .toEqual({ tag: 'Detected', value: 'German' });
    });

    test('Quick Notes are written into Escribolt Quick Notes', () => {
        expect(historyApplicationName(entry({ kind: 'quick-note', targetApp: null }))).toBe('Escribolt Quick Notes');
        expect(historyApplicationName(entry({}))).toBe('Slack');
    });

    test('timing wording depends on the outcome', () => {
        expect(formatHistoryTiming(entry({ kind: 'quick-note' }))).toBe('4.2 s speaking · 640 ms to save');
        expect(formatHistoryTiming(entry({ status: 'failed' }))).toBe('4.2 s speaking · 640 ms until it failed');
    });

    test('raw transcript is only shown when clean-up changed something', () => {
        expect(hasDistinctRawTranscript(entry({}))).toBe(true);
        expect(hasDistinctRawTranscript(entry({ text: 'Same.', rawText: 'Same. ' }))).toBe(false);
    });

    test('groups by calendar day', () => {
        expect(groupHistoryByDay(entries, NOW).map((group) => group.label)).toEqual(['Today', 'Yesterday']);
    });
});
