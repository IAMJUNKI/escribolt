import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsLocalModelsPage, { MODEL_REQUEST_URL } from './SettingsLocalModelsPage';
import { ipcRenderer, openExternal } from '../electronBridge';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
    },
    openExternal: jest.fn(),
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;
const openExternalMock = openExternal as jest.Mock;

function model(fields: Record<string, any>) {
    return {
        vendor: 'Vendor',
        summary: 'Summary.',
        sizeOnDiskBytes: 0,
        download: null,
        unsupportedLanguage: null,
        selected: false,
        downloaded: false,
        ...fields,
    };
}

const speechStats = (speed: string, languages: string, errors: string) => [
    { label: 'Speed', value: speed },
    { label: 'Languages', value: languages },
    { label: 'English errors', value: errors },
];
const aiStats = (speed: string, languages: string, context: string) => [
    { label: 'Speed', value: speed },
    { label: 'Languages', value: languages },
    { label: 'Context', value: context },
];

function payload(overrides: Record<string, any> = {}, extra: Record<string, any> = {}) {
    return {
        status: 'success',
        stt: [
            model({ id: 'parakeet-v3', kind: 'stt', label: 'Parakeet TDT 0.6B v3', shortLabel: 'Parakeet', downloadBytes: 2509044141, stats: speechStats('≈50× real time', '25 European', '6.3%'), languages: ['es', 'de', 'en'], ...(overrides['parakeet-v3'] || {}) }),
            model({ id: 'whisper-turbo', kind: 'stt', label: 'Whisper Large v3 Turbo', shortLabel: 'Whisper', downloadBytes: 464282421, stats: speechStats('≈10× real time', '99', '7.8%'), selected: true, downloaded: true, sizeOnDiskBytes: 464282421, ...(overrides['whisper-turbo'] || {}) }),
        ],
        llm: [
            model({ id: 'qwen35', kind: 'llm', label: 'Qwen 3.5 4B', shortLabel: 'Qwen 3.5', downloadBytes: 3061132920, recommended: true, stats: aiStats('≈31 tokens/s', '201', '262K tokens'), selected: true, downloaded: true, sizeOnDiskBytes: 3061132920, ...(overrides.qwen35 || {}) }),
            model({ id: 'qwen', kind: 'llm', label: 'Qwen 2.5 7B', shortLabel: 'Qwen 2.5', downloadBytes: 4295889861, stats: aiStats('≈20 tokens/s', '29+', '32K tokens'), downloaded: true, sizeOnDiskBytes: 4295889861, ...(overrides.qwen || {}) }),
        ],
        leftovers: [],
        ...extra,
    };
}

const settings = { model: 'qwen35', localSttModel: 'whisper-turbo', aiEngine: {} } as any;

function renderPage(listPayload: any, handlers: Record<string, (body: any) => any> = {}) {
    invokeMock.mockImplementation(async (channel: string, body: any) => {
        if (channel === 'local-models:list') return listPayload;
        return handlers[channel] ? handlers[channel](body) : { status: 'success' };
    });
    const updateSettings = jest.fn(async () => {});
    render(<SettingsLocalModelsPage settings={settings} updateSettings={updateSettings} />);
    return { updateSettings };
}

afterEach(() => {
    cleanup();
    invokeMock.mockReset();
});

test('each kind is one comparison table: the numbers across, the model in use checked', async () => {
    renderPage(payload());
    const whisper = await screen.findByTestId('local-model-whisper-turbo');
    expect(within(whisper).getByRole('radio', { name: 'Whisper Large v3 Turbo' }).getAttribute('aria-checked')).toBe('true');
    expect(within(whisper).getByText('In use')).toBeTruthy();
    expect(within(whisper).getByText('≈10× real time')).toBeTruthy();
    expect(within(whisper).getByText('464 MB')).toBeTruthy();
    expect(within(whisper).getByText('On this Mac')).toBeTruthy();

    const parakeet = screen.getByTestId('local-model-parakeet-v3');
    expect(within(parakeet).getByText('25 European')).toBeTruthy();
    expect(within(parakeet).getByText('Not downloaded')).toBeTruthy();

    expect(within(screen.getByTestId('local-model-qwen')).getByText('32K tokens')).toBeTruthy();
    // Space used by every model on this Mac: 0.46 + 3.06 + 4.30 GB.
    expect(screen.getByText('7.8 GB used on this Mac')).toBeTruthy();
});

test('picking a downloaded model saves it; one not downloaded must be downloaded first', async () => {
    const { updateSettings } = renderPage(payload({ 'parakeet-v3': { downloaded: false } }));
    const parakeetRadio = await screen.findByRole('radio', { name: 'Parakeet TDT 0.6B v3' });
    expect((parakeetRadio as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('radio', { name: 'Qwen 2.5 7B' }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ model: 'qwen' }));
});

test('Download starts the download and shows its progress', async () => {
    let list = payload();
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'local-models:list') return list;
        if (channel === 'local-models:download') {
            list = payload({ 'parakeet-v3': { download: { status: 'downloading', downloadedBytes: 1254522070, totalBytes: 2509044141, error: null } } });
            return { status: 'success' };
        }
        return { status: 'success' };
    });
    render(<SettingsLocalModelsPage settings={settings} updateSettings={jest.fn(async () => {})} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download Parakeet TDT 0.6B v3' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:download', { id: 'parakeet-v3' }));
    expect(await screen.findByRole('status', { name: 'Downloading Parakeet, 50%' })).toBeTruthy();
});

test('the model in use cannot be removed; another one is removed after confirming', async () => {
    renderPage(payload(), { 'local-models:delete': () => ({ status: 'success', freedBytes: 4295889861 }) });
    const inUse = await screen.findByRole('button', { name: 'Remove Whisper Large v3 Turbo from this Mac' });
    expect((inUse as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Qwen 2.5 7B from this Mac' }));
    expect(screen.getByText(/frees 4.3 GB/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:delete', { id: 'qwen' }));
    expect(await screen.findByText('Removed Qwen 2.5. 4.3 GB freed.')).toBeTruthy();
});

test('a model no longer offered, still on disk, gets one line to remove it', async () => {
    renderPage(
        payload({}, { leftovers: [{ id: 'gemma', kind: 'llm', label: 'Gemma 3 12B', shortLabel: 'Gemma 3', sizeOnDiskBytes: 8068027339 }] }),
        { 'local-models:delete': () => ({ status: 'success', freedBytes: 8068027339 }) },
    );
    const leftover = await screen.findByTestId('leftover-gemma');
    expect(within(leftover).getByText(/no longer offered, and still takes 8.1 GB/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Gemma 3 12B' })).toBeNull();
    fireEvent.click(within(leftover).getByRole('button', { name: 'Remove Gemma 3 12B from this Mac' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:delete', { id: 'gemma' }));
});

test('a speech model that cannot transcribe the picked language says so', async () => {
    renderPage(payload({ 'parakeet-v3': { unsupportedLanguage: 'ja', downloaded: true, sizeOnDiskBytes: 2509044141 } }));
    const parakeet = await screen.findByTestId('local-model-parakeet-v3');
    expect(within(parakeet).getByRole('note').textContent).toContain("Doesn't transcribe Japanese");
});

test('a model with a fixed set of languages lists them behind a help icon', async () => {
    renderPage(payload());
    const parakeet = await screen.findByTestId('local-model-parakeet-v3');
    expect(within(parakeet).getByRole('img', { name: 'Languages: English, German, Spanish' })).toBeTruthy();
    expect(within(screen.getByTestId('local-model-whisper-turbo')).queryByRole('img', { name: /Languages/ })).toBeNull();
});

test('Request a model opens the website form, with nothing about this Mac in the link', async () => {
    openExternalMock.mockResolvedValue({ status: 'success' });
    renderPage(payload());
    fireEvent.click(await screen.findByRole('button', { name: /Request a model/ }));
    expect(openExternalMock).toHaveBeenCalledWith('https://escribolt.com/request-model');
    expect(MODEL_REQUEST_URL).not.toContain('?');
});

test('if the browser cannot open, the page says where to go', async () => {
    openExternalMock.mockResolvedValue({ status: 'error', message: 'nope' });
    renderPage(payload());
    fireEvent.click(await screen.findByRole('button', { name: /Request a model/ }));
    expect(await screen.findByText(/Visit https:\/\/escribolt\.com\/request-model/)).toBeTruthy();
});

test('a download can be stopped from the table: the first press asks, the second stops it', async () => {
    let list = payload({ qwen: { downloaded: false, sizeOnDiskBytes: 0, download: { status: 'downloading', downloadedBytes: 1000, totalBytes: 4000, error: null } } });
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'local-models:list') return list;
        if (channel === 'local-models:cancel') {
            list = payload({ qwen: { downloaded: false, sizeOnDiskBytes: 0 } });
            return { status: 'success', cancelled: true, freedBytes: 1000 };
        }
        return { status: 'success' };
    });
    render(<SettingsLocalModelsPage settings={settings} updateSettings={jest.fn(async () => {})} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Stop downloading Qwen 2.5' }));
    expect(invokeMock).not.toHaveBeenCalledWith('local-models:cancel', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Stop downloading Qwen 2.5 and delete what was downloaded' }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('local-models:cancel', { id: 'qwen' }));
    expect(await screen.findByText('Stopped downloading Qwen 2.5.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Download Qwen 2.5 7B' })).toBeTruthy();
});
