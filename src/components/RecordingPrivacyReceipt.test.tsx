import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import RecordingPrivacyReceipt from './RecordingPrivacyReceipt';

const recording = {
    id: 'recording-1',
    title: 'Planning meeting',
    transcript: 'Transcript',
    summary: 'Summary',
    isCloudSynced: true,
    cloudState: 'paused',
    cloudRemoteId: 'remote-recording-1',
    route: { mode: 'local', provider: 'local', transport: 'local' },
    summaryRoute: { mode: 'byok', provider: 'openai', transport: 'https' },
    captureMode: 'all-audio',
    stats: {},
    createdAt: 1,
    updatedAt: 1,
    summaryUpdatedAt: 1,
} as any;

function openReceipt() {
    fireEvent.click(screen.getByRole('button', { name: 'Privacy receipt' }));
}

test('stays collapsed behind a shield button until opened', () => {
    render(<RecordingPrivacyReceipt recording={recording} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    openReceipt();
    expect(screen.getByRole('dialog', { name: 'Privacy receipt' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
});

test('shows effective recording routes, storage, remote state, and deletion action', () => {
    const onDeleteRemoteCopy = jest.fn();
    render(<RecordingPrivacyReceipt recording={recording} onDeleteRemoteCopy={onDeleteRemoteCopy} />);
    openReceipt();

    expect(screen.getByText('System audio + mic')).toBeTruthy();
    expect(screen.getByText('On this Mac')).toBeTruthy();
    expect(screen.getByText('BYOK · openai')).toBeTruthy();
    expect(screen.getByText('Paused · remote copy exists')).toBeTruthy();
    expect(screen.getByText('Device copy + cloud copy')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete cloud copy' }));
    expect(onDeleteRemoteCopy).toHaveBeenCalledTimes(1);
});

test('shows pending deletion without offering a second delete action', () => {
    render(
        <RecordingPrivacyReceipt
            recording={{ ...recording, cloudState: 'deletion-pending', syncStatus: 'deletion-pending' }}
            onDeleteRemoteCopy={jest.fn()}
        />,
    );
    openReceipt();

    expect(screen.getByText('Deletion pending')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete cloud copy' })).toBeNull();
});
