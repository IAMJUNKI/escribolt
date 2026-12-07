import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MeetingAskBar, MeetingChatArea, MeetingChatEmptyState, MeetingFloatingBadge, MEETING_CHAT_SHEET_MIN_HEIGHT } from './MeetingChat';

test('the ask bar sends the question and clears the field', () => {
    const onSend = jest.fn();
    render(<MeetingAskBar meetingTitle="Weekly sync" onSend={onSend} />);
    const input = screen.getByRole('textbox', { name: 'Ask about this meeting' }) as HTMLInputElement;
    expect(input.placeholder).toBe('Ask anything about Weekly sync…');
    fireEvent.change(input, { target: { value: '  What did we decide?  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(onSend).toHaveBeenCalledWith('What did we decide?');
    expect(input.value).toBe('');
});

function renderArea(overrides: Partial<React.ComponentProps<typeof MeetingChatArea>> = {}, sheetOverrides = {}) {
    const sheet = {
        conversations: [
            { id: 'a', title: 'Action items', updatedAt: Date.now(), messageCount: 2 },
            { id: 'b', title: 'Budget question', updatedAt: Date.now() - 86400000 * 3, messageCount: 4 },
        ],
        selectedConversationId: 'a',
        onSelectConversation: jest.fn(),
        onNewConversation: jest.fn(),
        onMinimize: jest.fn(),
        ...sheetOverrides,
    };
    render(
        <MeetingChatArea isOpen bar={<div>ask bar</div>} sheet={sheet} sheetBody={<div>chat body</div>} {...overrides}>
            <div>transcript</div>
        </MeetingChatArea>,
    );
    return sheet;
}

test('collapsed, the meeting shows the ask bar; expanded, the chat sheet replaces it', () => {
    const { unmount } = render(
        <MeetingChatArea isOpen={false} bar={<div>ask bar</div>} sheet={{ conversations: [], selectedConversationId: '', onSelectConversation: jest.fn(), onNewConversation: jest.fn(), onMinimize: jest.fn() }} sheetBody={<div>chat body</div>}>
            <div>transcript</div>
        </MeetingChatArea>,
    );
    expect(screen.getByText('ask bar')).toBeTruthy();
    expect(screen.queryByText('chat body')).toBeNull();
    unmount();

    renderArea();
    expect(screen.queryByText('ask bar')).toBeNull();
    expect(screen.getByRole('region', { name: 'Meeting chat' })).toBeTruthy();
    expect(screen.getByText('chat body')).toBeTruthy();
    expect(screen.getByText('transcript')).toBeTruthy();
});

test('the sheet header switches chats, starts a new one and minimizes', () => {
    const sheet = renderArea();
    fireEvent.click(screen.getByRole('button', { name: /Action items/ }));
    fireEvent.click(screen.getByRole('option', { name: /Budget question/ }));
    expect(sheet.onSelectConversation).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(sheet.onNewConversation).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Minimize chat' }));
    expect(sheet.onMinimize).toHaveBeenCalledTimes(1);
});

test('the sheet can be resized from its handle with the keyboard, never below the minimum', () => {
    renderArea();
    const sheet = screen.getByTestId('meeting-chat-sheet');
    const handle = screen.getByRole('separator', { name: 'Resize meeting chat' });
    const before = parseInt(sheet.style.height, 10);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(parseInt(sheet.style.height, 10)).toBeLessThanOrEqual(before);
    for (let i = 0; i < 20; i += 1) fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(parseInt(sheet.style.height, 10)).toBe(MEETING_CHAT_SHEET_MIN_HEIGHT);
});

test('suggestions send a prepared question', () => {
    const onPick = jest.fn();
    render(<MeetingChatEmptyState onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'List the action items and owners' }));
    expect(onPick).toHaveBeenCalledWith(expect.stringContaining('action items'));
});

test('clicking into the ask bar shows suggested questions that send directly', () => {
    const onSend = jest.fn();
    render(<MeetingAskBar meetingTitle="x" onSend={onSend} />);
    expect(screen.queryByRole('button', { name: 'What were the key decisions?' })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Ask about this meeting' }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Ask about this meeting' }));
    fireEvent.click(screen.getByRole('button', { name: 'What were the key decisions?' }));
    expect(onSend).toHaveBeenCalledWith('What were the key decisions made in this meeting?');
});

test('clicking outside the sheet minimizes it, but not clicks inside it or on the chat toggle', () => {
    const onMinimize = jest.fn();
    render(
        <div>
            <button type="button">transcript text</button>
            <button type="button" data-meeting-chat-toggle>toggle</button>
            <MeetingChatArea
                isOpen
                bar={<div>ask bar</div>}
                sheet={{ conversations: [], selectedConversationId: '', onSelectConversation: jest.fn(), onNewConversation: jest.fn(), onMinimize }}
                sheetBody={<button type="button">inside answer</button>}
            >
                <div>transcript</div>
            </MeetingChatArea>
        </div>,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'inside answer' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'toggle' }));
    expect(onMinimize).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'transcript text' }));
    expect(onMinimize).toHaveBeenCalledTimes(1);
});

test('a floating badge sits above the bar and makes way for suggestions while typing', () => {
    const onSummarize = jest.fn();
    render(
        <MeetingAskBar
            meetingTitle="x"
            onSend={jest.fn()}
            accessory={<MeetingFloatingBadge icon={null} label="Summarize" onClick={onSummarize} />}
        />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Summarize' }));
    expect(onSummarize).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Ask about this meeting' }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Ask about this meeting' }));
    expect(screen.queryByRole('button', { name: 'Summarize' })).toBeNull();
    expect(screen.getByRole('button', { name: 'What were the key decisions?' })).toBeTruthy();
});

test('suggestions stay hidden when focus is on Stop or comes back with the window', () => {
    render(
        <MeetingAskBar
            meetingTitle="x"
            onSend={jest.fn()}
            leading={<button type="button">Stop</button>}
        />,
    );
    // Clicking Stop leaves focus inside the bar's area: no suggestions.
    fireEvent.focus(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.queryByLabelText('Suggested questions')).toBeNull();
    // The window regaining focus re-focuses the text box without a relatedTarget.
    fireEvent.focus(screen.getByRole('textbox', { name: 'Ask about this meeting' }));
    expect(screen.queryByLabelText('Suggested questions')).toBeNull();
    // Tabbing in from Stop does show them.
    fireEvent.focus(screen.getByRole('textbox', { name: 'Ask about this meeting' }), {
        relatedTarget: screen.getByRole('button', { name: 'Stop' }),
    });
    expect(screen.getByLabelText('Suggested questions')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Ask about this meeting' }), { key: 'Escape' });
    expect(screen.queryByLabelText('Suggested questions')).toBeNull();
});
