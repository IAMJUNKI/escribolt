import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SpeechModelPicker, WorkflowModelPicker, getWorkflowModelSummary } from './SettingsModelControls';

const settings = {
    mode: 'byok',
    model: 'qwen',
    processingModes: {
        aiActions: 'cloud',
        summaries: 'cloud',
    },
    aiEngine: {
        llmProvider: 'gemini',
        llmModel: 'gemini-2.0-flash',
        summaryProvider: 'openai',
        summaryModel: 'gpt-5-nano',
        apiKeys: {
            openai: { present: true, last4: '1111' },
            groq: { present: false, last4: '' },
            xai: { present: true, last4: '3333' },
            anthropic: { present: false, last4: '' },
            gemini: { present: true, last4: '1234' },
            custom: { 'custom:gateway': { present: true, last4: '5678' } },
        },
        customProviders: [{
            id: 'custom:gateway',
            label: 'Team Gateway',
            endpoint: 'https://gateway.example.com/v1',
            models: [{ id: 'team-model', label: 'Team model' }],
        }],
    },
} as any;

const providerCatalog = {
    gemini: [
        { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
        { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
    ],
    openai: [{ id: 'gpt-5-nano', label: 'GPT-5 Nano' }],
    xai: [{ id: 'grok-4', label: 'Grok 4' }],
    anthropic: [{ id: 'claude-sonnet', label: 'Claude Sonnet' }],
    'custom:gateway': [{ id: 'team-model', label: 'Team model' }],
};

/** Providers are collapsed rows in the picker; open one before choosing its model. */
function expandProvider(name: string) {
    fireEvent.click(within(screen.getByRole('region', { name })).getByRole('button', { expanded: false }));
}

function renderPicker(kind: 'agent' | 'summary', overrides: Record<string, any> = {}) {
    const props: Record<string, any> = { updateSettings: jest.fn().mockResolvedValue(undefined), onOpenApiKeys: jest.fn(), ...overrides };
    render(
        <div>
            <WorkflowModelPicker
                kind={kind}
                settings={props.settings || settings}
                proModelOptions={props.proModelOptions || []}
                updateSettings={props.updateSettings}
                byokProviderCatalog={providerCatalog}
                onOpenApiKeys={props.onOpenApiKeys}
            />
        </div>,
    );
    return props;
}

test('a model is one value with a Change button, not stacked selects and inputs', () => {
    renderPicker('agent');
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.getByText('Google Gemini')).toBeTruthy();
    expect(screen.getByText('· Gemini 2.0 Flash')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change chat model' })).toBeTruthy();
});

test('the picker groups models by provider, switches provider and model together, and lists keyless providers separately', () => {
    const { updateSettings, onOpenApiKeys } = renderPicker('agent');
    fireEvent.click(screen.getByRole('button', { name: 'Change chat model' }));
    const gemini = screen.getByRole('region', { name: 'Google Gemini' });
    expect(within(gemini).getByRole('button', { name: /Gemini 2.0 Flash/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: 'Team Gateway' })).toBeTruthy();
    const keyless = screen.getByRole('region', { name: 'Providers without a key' });
    expect(within(keyless).getByRole('button', { name: /Anthropic/ })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Anthropic' })).toBeNull();

    // Accordion: only the provider in use starts open.
    expect(within(gemini).getByRole('button', { expanded: true })).toBeTruthy();
    expect(within(gemini).getByText('In use')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Team Gateway' })).queryByRole('button', { name: /Team model/ })).toBeNull();

    expandProvider('xAI Grok');
    fireEvent.click(within(screen.getByRole('region', { name: 'xAI Grok' })).getByRole('button', { name: /Grok 4/ }));
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { llmProvider: 'xai', llmModel: 'grok-4' } });

    fireEvent.click(screen.getByRole('button', { name: 'Change chat model' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Providers without a key' })).getByRole('button', { name: /Anthropic/ }));
    expect(onOpenApiKeys).toHaveBeenCalled();
});

test('a custom model ID is saved once, when confirmed, not on every keystroke', () => {
    const { updateSettings } = renderPicker('summary');
    fireEvent.click(screen.getByRole('button', { name: 'Change summary model' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'OpenAI' })).getByRole('button', { name: /Other model…/ }));
    const input = screen.getByLabelText('Custom OpenAI model ID');
    fireEvent.change(input, { target: { value: 'gpt-5' } });
    fireEvent.change(input, { target: { value: 'gpt-5-mini-2026' } });
    expect(updateSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { summaryProvider: 'openai', summaryModel: 'gpt-5-mini-2026' } });
});

test('search narrows the models and an empty custom ID cannot be used', () => {
    renderPicker('agent');
    fireEvent.click(screen.getByRole('button', { name: 'Change chat model' }));
    // Searching opens every provider with a match, even collapsed ones.
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'grok' } });
    expect(screen.getByRole('button', { name: /Grok 4/ })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'OpenAI' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: '1.5' } });
    expect(screen.getByRole('button', { name: /Gemini 1.5 Pro/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Gemini 2.0 Flash/ })).toBeNull();
    fireEvent.click(within(screen.getByRole('region', { name: 'Google Gemini' })).getByRole('button', { name: /Other model…/ }));
    const input = screen.getByLabelText('Custom Google Gemini model ID') as HTMLInputElement;
    expect(input.value).toBe('1.5');
    fireEvent.change(input, { target: { value: '  ' } });
    expect((screen.getByRole('button', { name: 'Use' }) as HTMLButtonElement).disabled).toBe(true);
});

test('with Escribolt PRO the picker offers only the managed models, even while the workflow runs on this Mac', () => {
    const { updateSettings } = renderPicker('summary', {
        settings: { ...settings, mode: 'pro', processingModes: { aiActions: 'cloud', summaries: 'local' } },
        proModelOptions: [{ id: 'hercules', label: 'Hercules' }, { id: 'atlas', label: 'Atlas' }],
    });
    expect(screen.getByText('Escribolt PRO')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change summary model' }));
    expect(screen.queryByRole('region', { name: 'Google Gemini' })).toBeNull();
    expect(screen.queryByText(/Other model…/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Atlas/ }));
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { summaryModel: 'atlas' } });

    const localSummary = getWorkflowModelSummary('summary', { ...settings, mode: 'local', processingModes: { summaries: 'local' } } as any);
    expect(localSummary).toMatchObject({ mode: 'local', providerLabel: 'On this Mac', modelLabel: 'Qwen 2.5' });
});

test('the speech picker sets provider, model and transcription mode together, and links to API Keys for missing keys', () => {
    const speechSettings = { ...settings, aiEngine: { ...settings.aiEngine, sttProvider: 'deepgram', sttModel: 'nova-3', apiKeys: { ...settings.aiEngine.apiKeys, deepgram: { present: true, last4: '9999' } } } } as any;
    const updateSettings = jest.fn().mockResolvedValue(undefined);
    const onOpenApiKeys = jest.fn();
    render(<div><SpeechModelPicker settings={speechSettings} updateSettings={updateSettings} onOpenApiKeys={onOpenApiKeys} /></div>);

    expect(screen.getByText('Deepgram')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change speech-to-text model' }));
    expandProvider('OpenAI');
    fireEvent.click(within(screen.getByRole('region', { name: 'OpenAI' })).getByRole('button', { name: /Whisper/ }));
    expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { sttProvider: 'openai', sttModel: 'whisper-1', sttTranscriptionMode: 'prerecorded' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change speech-to-text model' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Providers without a key' })).getByRole('button', { name: /Groq/ }));
    expect(onOpenApiKeys).toHaveBeenCalled();
});

test('the custom model entry closes when you click away, press Escape or Cancel', () => {
    const { updateSettings } = renderPicker('summary');
    fireEvent.click(screen.getByRole('button', { name: 'Change summary model' }));
    const openai = () => within(screen.getByRole('region', { name: 'OpenAI' }));

    fireEvent.click(openai().getByRole('button', { name: /Other model…/ }));
    fireEvent.blur(screen.getByLabelText('Custom OpenAI model ID'), { relatedTarget: screen.getByLabelText('Search models') });
    expect(screen.queryByLabelText('Custom OpenAI model ID')).toBeNull();
    expect(openai().getByRole('button', { name: /Other model…/ })).toBeTruthy();

    fireEvent.click(openai().getByRole('button', { name: /Other model…/ }));
    fireEvent.keyDown(screen.getByLabelText('Custom OpenAI model ID'), { key: 'Escape' });
    expect(screen.queryByLabelText('Custom OpenAI model ID')).toBeNull();

    fireEvent.click(openai().getByRole('button', { name: /Other model…/ }));
    fireEvent.click(openai().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Custom OpenAI model ID')).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
});
