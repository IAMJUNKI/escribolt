import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveTranscriptView from './LiveTranscriptPanel';

describe('LiveTranscriptView (meeting Transcript tab)', () => {
    test('shows labelled paragraphs, unfinished words, and the live status', () => {
        render(
            <LiveTranscriptView
                update={{
                    recordingId: 'r1',
                    state: 'live',
                    seconds: 75,
                    paragraphs: [
                        { label: 'You', text: 'Let us ship it Friday.' },
                        { label: 'Them', text: 'Sounds good.' },
                    ],
                    partial: { text: 'and the' },
                    complete: true,
                }}
            />,
        );
        const view = screen.getByRole('region', { name: 'Live transcript' });
        expect(view.textContent).toContain('YouLet us ship it Friday.');
        expect(view.textContent).toContain('and the');
        expect(screen.getByRole('status').textContent).toBe('Live · 1:15');
    });

    test('waits for words before the first update arrives', () => {
        render(<LiveTranscriptView update={null} />);
        expect(screen.getByRole('status').textContent).toBe('Connecting…');
        expect(screen.getByText(/Listening/)).toBeTruthy();
    });

    test('says the recording will be transcribed when live audio was missed', () => {
        render(<LiveTranscriptView update={{ state: 'reconnecting', paragraphs: [{ label: null, text: 'Hello' }], partial: null, complete: false }} />);
        expect(screen.getByText(/The full recording will be transcribed when you stop/)).toBeTruthy();
    });
});

describe('following the newest words', () => {
    function renderInScroller(update: any) {
        const utils = render(<div data-live-scroll="" data-testid="scroller"><LiveTranscriptView update={update} /></div>);
        const scroller = utils.getByTestId('scroller');
        // jsdom has no layout: a 600px view of 2000px of transcript (incl. space for the ask bar).
        Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });
        Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 });
        return { ...utils, scroller };
    }
    const at = (words: string) => ({ state: 'live', partial: null, paragraphs: [{ label: 'You', text: words }] });

    test('keeps the end in view as words arrive, until the reader scrolls up', () => {
        const { scroller, rerender } = renderInScroller(at('One.'));
        rerender(<div data-live-scroll="" data-testid="scroller"><LiveTranscriptView update={at('One. Two.') as any} /></div>);
        expect(scroller.scrollTop).toBe(2000);
        // Stays on even though the bottom padding is still below the last line.
        scroller.scrollTop = 1400;
        fireEvent.scroll(scroller);
        rerender(<div data-live-scroll="" data-testid="scroller"><LiveTranscriptView update={at('One. Two. Three.') as any} /></div>);
        expect(scroller.scrollTop).toBe(2000);
        // Reading earlier lines: stop following.
        scroller.scrollTop = 300;
        fireEvent.scroll(scroller);
        rerender(<div data-live-scroll="" data-testid="scroller"><LiveTranscriptView update={at('One. Two. Three. Four.') as any} /></div>);
        expect(scroller.scrollTop).toBe(300);
    });
});

describe('credits running out during a meeting', () => {
    const paused = { state: 'unavailable', partial: null, paragraphs: [], complete: false, unavailableReason: 'trial-exhausted' };

    test('explains it right away and offers local transcription or an upgrade', () => {
        const onUseLocal = jest.fn();
        const onUpgrade = jest.fn();
        const { container } = render(<LiveTranscriptView update={{ ...paused, paragraphs: [{ label: 'You', text: 'Hello.' }] } as any} showCreditsNotice onUseLocal={onUseLocal} onUpgrade={onUpgrade} />);
        expect(screen.getByRole('alert').textContent).toContain('Your free cloud minutes are used up');
        // Under the transcript, not above it.
        const alert = screen.getByRole('alert');
        expect(screen.getByText('Hello.').compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(container).toBeTruthy();
        expect(screen.queryByText(/Some audio was missed live/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Transcribe on this Mac' }));
        fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
        expect(onUseLocal).toHaveBeenCalled();
        expect(onUpgrade).toHaveBeenCalled();
    });

    test('after choosing local it confirms instead of asking', () => {
        render(<LiveTranscriptView update={{ ...paused, creditsChoice: 'local' } as any} showCreditsNotice />);
        expect(screen.getByText('This meeting will be transcribed on this Mac')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Transcribe on this Mac' })).toBeNull();
    });

    test('plan hours used up reads differently', () => {
        render(<LiveTranscriptView update={{ ...paused, unavailableReason: 'quota' } as any} showCreditsNotice />);
        expect(screen.getByRole('alert').textContent).toContain("You've used this period's meeting hours");
    });

    test('the main app\'s meeting tab leaves it to the toast', () => {
        render(<LiveTranscriptView update={paused as any} />);
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

test('after Change plan was picked it becomes the green, first button', () => {
    render(<LiveTranscriptView update={{ state: 'unavailable', partial: null, paragraphs: [], unavailableReason: 'trial-exhausted', creditsChoice: 'upgrade' } as any} showCreditsNotice />);
    const buttons = screen.getByRole('alert').querySelectorAll('button');
    expect(buttons[0].textContent).toBe('Change plan');
    expect(buttons[0].className).toContain('bg-[#4CAE6B]');
    expect(buttons[1].textContent).toBe('Transcribe on this Mac');
    expect(screen.queryByText('Open plans again')).toBeNull();
});
