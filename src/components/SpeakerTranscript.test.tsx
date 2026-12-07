import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SpeakerParagraphs, buildSpeakerColors, parseSpeakerTranscript, renameSpeakerInTranscript } from './SpeakerTranscript';

const transcript = 'You: Hi all.\n\nYou: After a pause.\n\nSpeaker 1: Welcome back.\n\nSpeaker 2: Thanks.';

describe('Speaker transcript', () => {
    test('reads "Label: text" paragraphs, and leaves plain text alone', () => {
        expect(parseSpeakerTranscript(transcript)).toEqual([
            { label: 'You', text: 'Hi all.' },
            { label: 'You', text: 'After a pause.' },
            { label: 'Speaker 1', text: 'Welcome back.' },
            { label: 'Speaker 2', text: 'Thanks.' },
        ]);
        expect(parseSpeakerTranscript('We met today.\n\nNote: send the deck.\n\nThen we left.')).toBeNull();
        expect(parseSpeakerTranscript('Ratio: it was 2:1, really.')).toBeNull();
    });

    test('renaming changes only that speaker\'s labels and keeps their colour', () => {
        const renamed = renameSpeakerInTranscript(transcript, 'Speaker 1', 'Eric');
        expect(renamed).toBe('You: Hi all.\n\nYou: After a pause.\n\nEric: Welcome back.\n\nSpeaker 2: Thanks.');
        const before = buildSpeakerColors(parseSpeakerTranscript(transcript)!);
        const after = buildSpeakerColors(parseSpeakerTranscript(renamed)!);
        expect(after.get('Eric')).toBe(before.get('Speaker 1'));
        expect(before.get('You')).toBe('#3E9A5C');
    });

    test('shows each name once per turn and renames on click', () => {
        const onRename = jest.fn();
        render(<SpeakerParagraphs paragraphs={parseSpeakerTranscript(transcript)!} onRename={onRename} />);
        expect(screen.getAllByRole('button', { name: 'You' })).toHaveLength(1);
        // Two bubbles for You's two paragraphs, one name above them.
        expect(screen.getByText('Hi all.').closest('[data-speaker="You"]')).toBeTruthy();
        expect(screen.getByText('After a pause.').closest('[data-speaker="You"]')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Speaker 2' }));
        const input = screen.getByRole('textbox', { name: 'Rename Speaker 2' });
        fireEvent.change(input, { target: { value: 'Ana: PM' } });
        fireEvent.blur(input);
        expect(onRename).toHaveBeenCalledWith('Speaker 2', 'Ana PM');
    });
});
