import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MeetingIdlePrompt from './MeetingIdlePrompt';

const colors = { bg: '#000', border: '#333', text: '#fff', muted: '#aaa' };

test('asks whether the meeting is still on, with a countdown and both answers', () => {
    const onKeep = jest.fn();
    const onStop = jest.fn();
    render(
        <MeetingIdlePrompt
            prompt={{ visible: true, silentSeconds: 600, stopsAt: 200_000 }}
            colors={colors}
            onKeep={onKeep}
            onStop={onStop}
            now={200_000 - 95_000}
        />,
    );
    expect(screen.getByRole('alertdialog', { name: 'Still in a meeting?' }).textContent)
        .toContain('No one has spoken for 10 min. The recording stops and is saved in 1:35.');
    fireEvent.click(screen.getByRole('button', { name: 'Keep recording' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop now' }));
    expect(onKeep).toHaveBeenCalled();
    expect(onStop).toHaveBeenCalled();
});

test('renders nothing when hidden', () => {
    const { container } = render(<MeetingIdlePrompt prompt={{ visible: false }} colors={colors} onKeep={() => {}} onStop={() => {}} />);
    expect(container.firstChild).toBeNull();
});
