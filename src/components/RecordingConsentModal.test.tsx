import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import RecordingConsentModal from './RecordingConsentModal';

function renderModal(overrides: Partial<React.ComponentProps<typeof RecordingConsentModal>> = {}) {
    const onCancel = jest.fn();
    const onAccept = jest.fn();
    render(
        <RecordingConsentModal
            isOpen
            captureMode="system-audio"
            meetingTranscriptionMode="local"
            strictPrivacyMode={false}
            onCancel={onCancel}
            onAccept={onAccept}
            {...overrides}
        />,
    );
    return { onCancel, onAccept };
}

test('summarizes what a system-audio, local recording captures', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Before your first recording' })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'What this recording captures' });
    expect(within(list).getByText('System audio')).toBeTruthy();
    expect(within(list).getByText('On this Mac')).toBeTruthy();
    expect(within(list).getByText('Your saved preference')).toBeTruthy();
    expect(within(list).getByText('Deleted after processing')).toBeTruthy();
});

test('reflects microphone, cloud and device-only settings', () => {
    renderModal({ captureMode: 'all-audio', meetingTranscriptionMode: 'cloud', strictPrivacyMode: true });
    expect(screen.getByText('System audio + microphone')).toBeTruthy();
    expect(screen.getByText('Cloud transcription')).toBeTruthy();
    expect(screen.getByText('Device-only')).toBeTruthy();
});

test('accept, cancel, close and Escape call the right handlers', () => {
    const { onCancel, onAccept } = renderModal();
    const accept = screen.getByRole('button', { name: /I understand — start recording/ });
    expect(document.activeElement).toBe(accept);
    fireEvent.click(accept);
    expect(onAccept).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(3);
});

test('renders nothing when closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
});
