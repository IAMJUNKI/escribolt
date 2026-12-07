import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsApiKeysPage from './SettingsApiKeysPage';
import { ipcRenderer } from '../electronBridge';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
    },
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;

const settings = {
    mode: 'local',
    theme: 'white',
    onboardingCompleted: true,
    productTourVersionSeen: 0,
    launchAtLogin: false,
    quickNotePopupEnabled: true,
    meetingPromptEnabled: false,
    model: 'qwen',
    aiEngine: {
        sttProvider: 'deepgram',
        sttModel: 'nova-3',
        llmProvider: 'openai',
        summaryProvider: 'openai',
        llmModel: 'gpt-5-nano',
        summaryModel: 'gpt-5-nano',
        sttTranscriptionMode: 'streaming',
        sttStreamingProfile: 'nova3-multilingual',
        sttNova3Language: 'en',
        customProviders: [],
        apiKeys: {
            deepgram: { present: false, last4: '' },
            openai: { present: false, last4: '' },
            groq: { present: false, last4: '' },
            xai: { present: false, last4: '' },
            anthropic: { present: false, last4: '' },
            gemini: { present: false, last4: '' },
            custom: {},
        },
    },
    processingModes: { dictation: 'local', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' },
    syncSettings: { strictPrivacyMode: true, cloudProcessingOptIns: {} },
} as any;

const authState = {
    isLoggedIn: false,
    plan: 'free',
    secureStorageAvailable: false,
    usingFallbackStorage: false,
    lastLoginAt: null,
} as any;

function renderPage(pageSettings: any, overrides: Record<string, any> = {}) {
    const props = {
        clearSavedApiKeys: jest.fn(async () => true),
        removeCustomProvider: jest.fn(async () => true),
        saveApiKeys: jest.fn(async () => true),
        saveCustomProvider: jest.fn(async () => true),
        ...overrides,
    };
    render(
        <SettingsApiKeysPage
            settings={pageSettings}
            proModelOptions={[]}
            keyDrafts={{ deepgram: '', openai: '', groq: '', xai: '', anthropic: '', gemini: 'AIza-test' }}
            setKeyDrafts={jest.fn()}
            isSavingKeys={false}
            saveApiKeys={props.saveApiKeys}
            clearSavedApiKeys={props.clearSavedApiKeys}
            saveCustomProvider={props.saveCustomProvider}
            removeCustomProvider={props.removeCustomProvider}
            apiKeySaveMessage=""
        />,
    );
    return props;
}

const byokSettings = {
    ...settings,
    mode: 'byok',
    processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'cloud', summaries: 'cloud' },
    syncSettings: { strictPrivacyMode: false, cloudProcessingOptIns: {} },
    aiEngine: {
        ...settings.aiEngine,
        llmProvider: 'openai',
        summaryProvider: 'custom:gateway',
        summaryModel: 'team-model',
        customProviders: [{ id: 'custom:gateway', label: 'Team Gateway', endpoint: 'https://gateway.example.com/v1', models: [{ id: 'team-model', label: 'team-model' }] }],
        apiKeys: {
            ...settings.aiEngine.apiKeys,
            deepgram: { present: true, last4: '7Q2c' },
            openai: { present: true, last4: 'a91F' },
            custom: {},
        },
    },
};

function keyRow(id: string): HTMLElement {
    return screen.getByTestId(`key-row-${id}`).closest('div.py-5') as HTMLElement;
}

beforeEach(() => {
    invokeMock.mockReset();
});

test('API Keys is its own page of rows that say what uses each key; Add provider opens a modal', async () => {
    const { saveApiKeys } = renderPage(byokSettings);
    expect(within(keyRow('deepgram')).getByText('Used by Dictation and Meetings.')).toBeTruthy();
    expect(within(keyRow('openai')).getByText('Used by Chats.')).toBeTruthy();
    expect(within(keyRow('custom:gateway')).getByText('Used by Summaries.')).toBeTruthy();
    expect(screen.queryByTestId('key-row-gemini')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('heading', { name: 'API Keys' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add provider' }));
    expect(screen.getByText('Add a provider')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Deepgram/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Google Gemini/ }));
    expect(screen.getByText('Add Google Gemini key')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /All providers/ }));
    fireEvent.click(screen.getByRole('button', { name: /Custom provider/ }));
    expect(screen.getByText('Add a custom provider')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /All providers/ }));
    fireEvent.click(screen.getByRole('button', { name: /Google Gemini/ }));

    invokeMock.mockResolvedValueOnce({ status: 'success', provider: 'gemini', models: [], failed: true, error: 'Invalid API key.' });
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    await waitFor(() => expect(saveApiKeys).toHaveBeenCalledWith('gemini'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('byok:discover-models', { provider: 'gemini', refresh: true }));
    await waitFor(() => expect(screen.queryByText('Add Google Gemini key')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Replace OpenAI key' }));
    expect(screen.getByText('Replace OpenAI key')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /All providers/ })).toBeNull();
});

test('removing all keys, one key, or a custom provider asks for confirmation first', async () => {
    const { clearSavedApiKeys, removeCustomProvider } = renderPage(byokSettings);

    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    expect(clearSavedApiKeys).not.toHaveBeenCalled();
    expect(screen.getByText('Remove all saved keys?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Remove all saved keys?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove all keys' }));
    await waitFor(() => expect(clearSavedApiKeys).toHaveBeenCalledWith());

    fireEvent.click(screen.getByRole('button', { name: 'Remove Deepgram key' }));
    expect(clearSavedApiKeys).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(clearSavedApiKeys).toHaveBeenCalledWith('deepgram'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove Team Gateway' }));
    expect(removeCustomProvider).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removeCustomProvider).toHaveBeenCalledWith('custom:gateway'));
});

test('saved keys read "Key saved" until checked, then Connected or Couldn\'t verify', async () => {
    renderPage(byokSettings);
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.getAllByText('Key saved')).toHaveLength(2);
    expect(within(keyRow('custom:gateway')).getByText('No key')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test Deepgram key' })).toBeNull();

    invokeMock.mockResolvedValueOnce({ status: 'success', provider: 'openai', models: [{ id: 'gpt-5' }], cached: false });
    fireEvent.click(screen.getByRole('button', { name: 'Test OpenAI key' }));
    await waitFor(() => expect(within(keyRow('openai')).getByText('Connected')).toBeTruthy());

    invokeMock.mockResolvedValueOnce({ status: 'success', provider: 'openai', models: [], failed: true, error: 'Invalid API key.' });
    fireEvent.click(screen.getByRole('button', { name: 'Test OpenAI key' }));
    await waitFor(() => expect(within(keyRow('openai')).getByText("Couldn't verify")).toBeTruthy());
    expect(within(keyRow('openai')).getByText('Invalid API key.')).toBeTruthy();
});

test('helper copy uses plain language instead of internal terms', () => {
    renderPage(byokSettings);
    const text = document.body.textContent || '';
    expect(text).not.toMatch(/renderer|Bearer|\(REST\)|BYOK/);
});
