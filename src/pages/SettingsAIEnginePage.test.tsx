import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsAIEnginePage from './SettingsAIEnginePage';
import { ipcRenderer } from '../electronBridge';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
    },
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;
const sendMock = ipcRenderer.send as jest.Mock;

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
        updateSettings: jest.fn(async () => {}),
        onOpenSettingsTab: jest.fn(),
        authState: undefined as any,
        ...overrides,
    };
    render(
        <SettingsAIEnginePage
            settings={pageSettings}
            authState={props.authState || authState}
            proModelOptions={[{ id: 'hercules', label: 'Hercules' }, { id: 'atlas', label: 'Atlas' }]}
            updateSettings={props.updateSettings}
            onOpenSettingsTab={props.onOpenSettingsTab}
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

beforeEach(() => {
    invokeMock.mockReset();
    sendMock.mockReset();
});

test('the cloud provider is a choice between Escribolt PRO and your own keys, with nothing picked until set up', async () => {
    const { updateSettings } = renderPage(settings);
    const group = screen.getByRole('group', { name: 'Cloud provider' });
    expect(within(group).getAllByRole('button')).toHaveLength(2);
    expect(within(group).queryByRole('button', { name: /On this Mac/ })).toBeNull();
    within(group).getAllByRole('button').forEach((button) => expect(button.getAttribute('aria-pressed')).toBe('false'));
    expect(screen.getByText(/Not set up yet, so everything runs on this Mac/)).toBeTruthy();

    fireEvent.click(within(group).getByRole('button', { name: /Escribolt PRO/ }));
    expect(sendMock).toHaveBeenCalledWith('open-login-flow');
    expect(updateSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/Finish signing in/);

    invokeMock.mockResolvedValueOnce({ status: 'success', secureStoragePrimed: false });
    fireEvent.click(within(group).getByRole('button', { name: /Your API keys/ }));
    await waitFor(() => expect(screen.getByText('Allow Keychain access')).toBeTruthy());
    expect(updateSettings).not.toHaveBeenCalled();
});

/** Providers are collapsed rows in the picker; open one before choosing its model. */
function expandProvider(name: string) {
    fireEvent.click(within(screen.getByRole('region', { name })).getByRole('button', { expanded: false }));
}

function workflowRow(feature: string): HTMLElement {
    return screen.getByTestId(`workflow-row-${feature}`);
}

function toggle(feature: string, label: 'On this Mac' | 'Cloud'): HTMLElement {
    return within(workflowRow(feature)).getByRole('button', { name: new RegExp(label) });
}

test('one table: each workflow row has its Cloud / On this Mac toggle and, in the cloud, its model', () => {
    const mixed = { ...byokSettings, processingModes: { dictation: 'cloud', meetingTranscription: 'local', aiActions: 'cloud', summaries: 'cloud' } };
    renderPage(mixed);
    expect(screen.getByRole('heading', { name: 'Workflows' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Cloud models' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Run everything on this Mac/ })).toBeNull();

    expect(toggle('dictation', 'Cloud').getAttribute('aria-pressed')).toBe('true');
    expect(within(workflowRow('dictation')).getByRole('button', { name: 'Change speech-to-text model' })).toBeTruthy();
    expect(within(workflowRow('dictation')).getByText('Deepgram')).toBeTruthy();

    // On this Mac shows the on-device model and nothing to change.
    expect(toggle('meetingTranscription', 'On this Mac').getAttribute('aria-pressed')).toBe('true');
    expect(within(workflowRow('meetingTranscription')).getByText('Whisper')).toBeTruthy();
    expect(within(workflowRow('meetingTranscription')).queryByRole('button', { name: /Change/ })).toBeNull();

    expect(within(workflowRow('aiActions')).getByRole('button', { name: 'Change chat model' })).toBeTruthy();
    // Summaries use Team Gateway, which has no key yet, so they run on this Mac and say what is missing.
    expect(within(workflowRow('summaries')).getByText('Qwen 2.5')).toBeTruthy();
    expect(screen.getByText(/Set to Cloud, but runs on this Mac for now\. Add a Team Gateway key in AI Engine/)).toBeTruthy();
    expect(screen.getByText('Uses your Deepgram key.')).toBeTruthy();
});

test('the toggles change where a workflow runs right away; device-only storage plays no part', async () => {
    const deviceOnly = { ...byokSettings, processingModes: { ...byokSettings.processingModes, aiActions: 'local' }, syncSettings: { strictPrivacyMode: true } };
    const { updateSettings } = renderPage(deviceOnly);
    // With device-only storage, a workflow set to Cloud still shows as Cloud.
    expect(toggle('dictation', 'Cloud').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle('dictation', 'On this Mac'));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ processingModes: { dictation: 'local' } }));

    fireEvent.click(toggle('aiActions', 'Cloud'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Privacy-first mode keeps/)).toBeNull();
    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ processingModes: { aiActions: 'cloud' } }));
});

test('in the cloud the model is a clickable pill left of the toggle; on this Mac it is plain text', () => {
    renderPage({ ...byokSettings, processingModes: { ...byokSettings.processingModes, meetingTranscription: 'local' } });
    const chats = workflowRow('aiActions');
    const pill = within(chats).getByRole('button', { name: 'Change chat model' });
    const toggleGroup = within(chats).getByRole('group', { name: 'Where Chats runs' });
    // Model first, toggle last in the row.
    expect(pill.compareDocumentPosition(toggleGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pill.textContent).toContain('OpenAI');
    expect(within(workflowRow('meetingTranscription')).queryByRole('button', { name: /Change/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
});

test('with your own keys, Cloud needs that workflow\'s key; signed in with no provider, Cloud means Escribolt PRO', async () => {
    const noGroqKey = { ...byokSettings, aiEngine: { ...byokSettings.aiEngine, sttProvider: 'groq' }, processingModes: { ...byokSettings.processingModes, dictation: 'local' } };
    const first = renderPage(noGroqKey);
    fireEvent.click(toggle('dictation', 'Cloud'));
    // Cloud is saved; it runs on this Mac until the key is added.
    await waitFor(() => expect(first.updateSettings).toHaveBeenCalledWith({ processingModes: { dictation: 'cloud' } }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Add a Groq key in AI Engine to use the cloud.'));
    cleanup();

    const second = renderPage(
        { ...settings, syncSettings: { strictPrivacyMode: false, cloudProcessingOptIns: {} } },
        { authState: { ...authState, isLoggedIn: true, plan: 'pro' } },
    );
    fireEvent.click(toggle('aiActions', 'Cloud'));
    await waitFor(() => expect(second.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ mode: 'pro', processingModes: { aiActions: 'cloud' } })));
});

test('models are changed right in the row: speech, chat and summary pickers', () => {
    const { onOpenSettingsTab, updateSettings } = renderPage(byokSettings);
    fireEvent.click(within(workflowRow('dictation')).getByRole('button', { name: 'Change speech-to-text model' }));
    expandProvider('OpenAI');
    fireEvent.click(within(screen.getByRole('region', { name: 'OpenAI' })).getByRole('button', { name: /Whisper/ }));
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { sttProvider: 'openai', sttModel: 'whisper-1', sttTranscriptionMode: 'prerecorded' } });

    fireEvent.click(within(workflowRow('dictation')).getByRole('button', { name: 'Change speech-to-text model' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Providers without a key' })).getByRole('button', { name: /Groq/ }));
    expect(onOpenSettingsTab).toHaveBeenCalledWith('apiKeys');

    // Meetings share the Dictation speech model, and with your own keys their row offers the same picker.
    fireEvent.click(within(workflowRow('meetingTranscription')).getByRole('button', { name: 'Change speech-to-text model' }));
    expandProvider('OpenAI');
    fireEvent.click(within(screen.getByRole('region', { name: 'OpenAI' })).getByRole('button', { name: /Whisper/ }));
    expect(updateSettings).toHaveBeenLastCalledWith({ aiEngine: { sttProvider: 'openai', sttModel: 'whisper-1', sttTranscriptionMode: 'prerecorded' } });
    expect(screen.getByText('Uses your Deepgram key. Same speech model as Dictation.')).toBeTruthy();
});

test('with Escribolt PRO the speech model is fixed and the chat model offers the PRO models', () => {
    const pro = { ...settings, mode: 'pro', processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'cloud', summaries: 'cloud' }, syncSettings: { strictPrivacyMode: false, cloudProcessingOptIns: {} } };
    const { updateSettings } = renderPage(pro, { authState: { ...authState, isLoggedIn: true, plan: 'pro' } });
    expect(within(workflowRow('dictation')).queryByRole('button', { name: /Change/ })).toBeNull();
    expect(within(workflowRow('dictation')).queryByText(/Deepgram|Nova-3/)).toBeNull();
    expect(within(workflowRow('meetingTranscription')).queryByText(/Deepgram|Nova-3/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change chat model' }));
    fireEvent.click(screen.getByRole('button', { name: /Atlas/ }));
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { llmModel: 'atlas' } });
});

test('on this Mac, the model name opens On-device models, where it is chosen', () => {
    const { onOpenSettingsTab } = renderPage({ ...settings, localSttModel: 'parakeet-v3' });
    fireEvent.click(within(workflowRow('dictation')).getByRole('button', { name: 'Parakeet' }));
    expect(onOpenSettingsTab).toHaveBeenCalledWith('localModels');
    expect(screen.queryByText('On-device models')).toBeNull();
});

test('a workflow set to Cloud with no cloud provider is shown as running on this Mac', () => {
    renderPage({
        ...settings,
        processingModes: { dictation: 'local', meetingTranscription: 'local', aiActions: 'cloud', summaries: 'local' },
        syncSettings: { strictPrivacyMode: false, cloudProcessingOptIns: {} },
    });
    expect(toggle('aiActions', 'Cloud').getAttribute('aria-pressed')).toBe('true');
    expect(within(workflowRow('aiActions')).getByText('Qwen 2.5')).toBeTruthy();
    expect(screen.getByText(/Set to Cloud, but runs on this Mac for now\. Choose a cloud provider above\./)).toBeTruthy();
});

test('AI Engine has no API keys row; keys live in their own tab', () => {
    renderPage(byokSettings);
    expect(screen.queryByText(/keys? saved on this Mac/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage API keys' })).toBeNull();
});


