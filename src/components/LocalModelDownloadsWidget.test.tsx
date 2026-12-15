import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LocalModelDownloadsWidget from './LocalModelDownloadsWidget';
import { ipcRenderer } from '../electronBridge';
import { notifyLocalModelsChanged } from '../utils/localModels';

jest.mock('../electronBridge', () => ({
    ipcRenderer: { invoke: jest.fn(), send: jest.fn() },
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;

function qwen35(fields: Record<string, any> = {}) {
    return {
        id: 'qwen35', kind: 'llm', label: 'Qwen 3.5 4B', shortLabel: 'Qwen 3.5', vendor: 'Alibaba', summary: '',
        stats: [], downloadBytes: 3_000_000_000, selected: false, downloaded: false, sizeOnDiskBytes: 0, download: null,
        ...fields,
    };
}

function list(model: any) {
    return { status: 'success', stt: [], llm: [model], leftovers: [] };
}

const downloading = (bytes: number) => qwen35({ download: { status: 'downloading', downloadedBytes: bytes, totalBytes: 3_000_000_000, error: null } });

function renderWidget(initial: any, props: Record<string, any> = {}) {
    let current = initial;
    invokeMock.mockImplementation(async (channel: string) => (channel === 'local-models:list' ? current : { status: 'success', cancelled: true }));
    const onUse = jest.fn(async () => {});
    const onOpenModels = jest.fn();
    render(<LocalModelDownloadsWidget onUse={onUse} onOpenModels={onOpenModels} {...props} />);
    return {
        onUse,
        onOpenModels,
        setList: async (next: any) => {
            current = next;
            await act(async () => { notifyLocalModelsChanged(); });
        },
    };
}

afterEach(() => {
    cleanup();
    invokeMock.mockReset();
});

test('shows nothing when no model is downloading', async () => {
    renderWidget(list(qwen35({ downloaded: true })));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:list'));
    expect(screen.queryByRole('region', { name: 'Model downloads' })).toBeNull();
});

test('a download floats with its progress, and can be minimized', async () => {
    renderWidget(list(downloading(1_200_000_000)));
    expect(await screen.findByText('Downloading Qwen 3.5')).toBeTruthy();
    expect(screen.getByText('1.2 GB of 3.0 GB')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Qwen 3.5 download' }).getAttribute('aria-valuenow')).toBe('40');

    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    fireEvent.click(screen.getByRole('button', { name: 'Downloading Qwen 3.5, 40%. Show details' }));
    expect(screen.getByText('Downloading Qwen 3.5')).toBeTruthy();
});

test('Stop asks first, then stops the download and the widget goes away', async () => {
    const { setList } = renderWidget(list(downloading(1_200_000_000)));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop downloading Qwen 3.5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop downloading Qwen 3.5 and delete what was downloaded' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:cancel', { id: 'qwen35' }));

    await setList(list(qwen35()));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Model downloads' })).toBeNull());
});

test('a finished download says it is ready, with a button to use it', async () => {
    const { setList, onUse } = renderWidget(list(downloading(2_900_000_000)));
    await screen.findByText('Downloading Qwen 3.5');
    await setList(list(qwen35({ downloaded: true, sizeOnDiskBytes: 3_000_000_000 })));

    expect(await screen.findByText('Qwen 3.5 is ready')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use Qwen 3.5' }));
    await waitFor(() => expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: 'qwen35' })));
});

test('a failed download says why and offers to try again', async () => {
    const { setList } = renderWidget(list(downloading(100_000_000)));
    await screen.findByText('Downloading Qwen 3.5');
    await setList(list(qwen35({ download: { status: 'error', downloadedBytes: 0, totalBytes: null, error: 'Not enough disk space to download this model.' } })));

    expect(await screen.findByText("Couldn't download Qwen 3.5")).toBeTruthy();
    expect(screen.getByText('Not enough disk space to download this model.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:download', { id: 'qwen35' }));
});

test('stays hidden while On-device models is open', async () => {
    renderWidget(list(downloading(1_200_000_000)), { hidden: true });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:list'));
    expect(screen.queryByText('Downloading Qwen 3.5')).toBeNull();
});
