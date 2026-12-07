import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WidgetCreditsPrompt from './WidgetCreditsPrompt';

const colors = { bg: '#000', border: '#333', text: '#fff', muted: '#aaa' };

test('above the widget: says credits ran out and offers this Mac or an upgrade', () => {
    const onChoose = jest.fn();
    render(<WidgetCreditsPrompt prompt={{ visible: true, recordingId: 'r1', reason: 'trial-exhausted', choice: '' }} colors={colors} onChoose={onChoose} />);
    expect(screen.getByRole('alertdialog').textContent).toContain('Your free cloud minutes are used up');
    fireEvent.click(screen.getByRole('button', { name: 'On this Mac' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    expect(onChoose.mock.calls).toEqual([['local'], ['upgrade']]);
});

test('hidden when there is nothing to ask', () => {
    const { container } = render(<WidgetCreditsPrompt prompt={{ visible: false }} colors={colors} onChoose={() => {}} />);
    expect(container.firstChild).toBeNull();
});
