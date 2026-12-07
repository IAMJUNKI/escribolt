import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CopyTextButton from './CopyTextButton';

beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue(undefined) } });
});

test('copies the latest text and confirms with Copied', async () => {
    let text = 'Eric: Hello.';
    render(<CopyTextButton label="Copy transcript" getText={() => text} />);
    text = 'Eric: Hello.\n\nYou: Hi.';
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy transcript' }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Eric: Hello.\n\nYou: Hi.');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
});

test('is disabled with nothing to copy', () => {
    render(<CopyTextButton label="Copy transcript" getText={() => '  '} />);
    expect((screen.getByRole('button', { name: 'Copy transcript' }) as HTMLButtonElement).disabled).toBe(true);
});
