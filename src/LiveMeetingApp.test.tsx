import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LiveMeetingView, formatMeetingClock, type LiveMeetingState } from './LiveMeetingApp';

// react-markdown ships as ESM only; render the markdown source as plain text here.
jest.mock('react-markdown', () => ({ children }: { children: string }) => <>{children}</>);
jest.mock('remark-gfm', () => () => undefined);

jest.mock('./electronBridge', () => ({
    ipcRenderer: { invoke: jest.fn(), send: jest.fn(), on: jest.fn(), removeListener: jest.fn() },
    isElectronBridgeAvailable: () => false,
}));

const meeting: LiveMeetingState = { recordingId: 'r1', title: 'Weekly sync', startedAt: 1_000_000, phase: 'live', update: null, chat: null };
const update = {
    state: 'live' as const,
    paragraphs: [{ label: 'You', text: 'Ship it Friday.' }, { label: 'Speaker 1', text: 'Agreed.' }],
    partial: null,
};

function renderView(overrides: Partial<React.ComponentProps<typeof LiveMeetingView>> = {}) {
    const props = {
        meeting,
        update,
        now: 1_000_000 + 754_000,
        stopping: false,
        onStop: jest.fn(),
        onResume: jest.fn(),
        onAsk: jest.fn(),
        onOpenMeeting: jest.fn(),
        onClose: jest.fn(),
        ...overrides,
    };
    const result = render(<LiveMeetingView {...props} />);
    return { ...result, props };
}

describe('Live meeting window', () => {
    test('shows the title, a running clock, the transcript, and Stop beside the ask bar', () => {
        const { props } = renderView();
        expect(screen.getByRole('heading', { name: 'Weekly sync' })).toBeTruthy();
        expect(screen.getByRole('timer').textContent).toBe('12:34');
        expect(screen.getByRole('region', { name: 'Live transcript' }).textContent).toContain('Ship it Friday.');
        expect(screen.getByRole('textbox', { name: 'Ask about this meeting' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
        expect(props.onStop).toHaveBeenCalled();
    });

    test('the ask bar says "Ask anything..." and shows no suggested questions', () => {
        renderView();
        const input = screen.getByRole('textbox', { name: 'Ask about this meeting' });
        expect(input.getAttribute('placeholder')).toBe('Ask anything...');
        fireEvent.focus(input);
        expect(screen.queryByLabelText('Suggested questions')).toBeNull();
    });

    test('clicking a speaker renames them', () => {
        const onRenameSpeaker = jest.fn();
        renderView({ onRenameSpeaker });
        fireEvent.click(screen.getByRole('button', { name: 'Speaker 1' }));
        const input = screen.getByRole('textbox', { name: 'Rename Speaker 1' });
        fireEvent.change(input, { target: { value: 'Eric' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onRenameSpeaker).toHaveBeenCalledWith('Speaker 1', 'Eric');
    });

    test('only the transcript until there is a chat; asking switches to it', () => {
        const { props, rerender } = renderView();
        expect(screen.queryByRole('tab', { name: 'Transcript' })).toBeNull();
        expect(screen.queryByRole('button', { name: /What did I miss/ })).toBeNull();
        fireEvent.change(screen.getByRole('textbox', { name: 'Ask about this meeting' }), { target: { value: 'Who owns the copy?' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
        expect(props.onAsk).toHaveBeenCalledWith('Who owns the copy?');
        rerender(<LiveMeetingView {...props} meeting={{ ...meeting, chat: { isLoading: false, messages: [
            { role: 'user', content: 'Who owns the copy?' },
            { role: 'assistant', content: 'Speaker 2 owns **the copy**.' },
        ] } }} />);
        expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
        expect(screen.getByLabelText('Meeting chat').textContent).toContain('the copy');
    });

    test('once the meeting ends, Stop becomes Resume', () => {
        const { props } = renderView({ meeting: { ...meeting, phase: 'saved' } });
        expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
        expect(props.onResume).toHaveBeenCalled();
        expect(screen.getByRole('timer').textContent).toBe('Ended');
    });

    test('can open the meeting in Escribolt or close the window', () => {
        const { props } = renderView();
        fireEvent.click(screen.getByRole('button', { name: 'Open in Escribolt' }));
        fireEvent.click(screen.getByRole('button', { name: 'Close window' }));
        expect(props.onOpenMeeting).toHaveBeenCalled();
        expect(props.onClose).toHaveBeenCalled();
    });

    test('formats long meetings with hours', () => {
        expect(formatMeetingClock(3_725_000)).toBe('1:02:05');
        expect(formatMeetingClock(65_000)).toBe('1:05');
    });
});

describe('when the meeting started', () => {
    test('a new meeting says Started, a resumed one says Resumed', () => {
        const { rerender, props } = renderView();
        expect(screen.getByText(/^Started · /)).toBeTruthy();
        rerender(<LiveMeetingView {...props} meeting={{ ...meeting, resumed: true }} />);
        expect(screen.getByText(/^Resumed · /)).toBeTruthy();
        expect(screen.queryByText(/Today ·/)).toBeNull();
    });
});

test('the live window copies the transcript so far, resumed part first', async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue(undefined) } });
    renderView({ update: { ...update, previousText: 'Eric: Earlier.', text: 'You: Ship it Friday.\n\nSpeaker 1: Agreed.' } as any });
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy transcript' }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Eric: Earlier.\n\nYou: Ship it Friday.\n\nSpeaker 1: Agreed.');
});
