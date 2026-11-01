import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentModelSettingsRows, SummaryModelSettingsRows } from './SettingsModelControls';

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
        summaryProvider: 'gemini',
        summaryModel: 'gemini-2.0-flash',
        apiKeys: {
            openai: { present: true, last4: '1111' },
            groq: { present: true, last4: '2222' },
            xai: { present: true, last4: '3333' },
            anthropic: { present: true, last4: '4444' },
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
    openai: [{ id: 'custom-openai-model', label: 'Custom OpenAI model' }],
    groq: [{ id: 'custom-groq-model', label: 'Custom Groq model' }],
    xai: [{ id: 'custom-grok-model', label: 'Custom Grok model' }],
    anthropic: [{ id: 'custom-claude-model', label: 'Custom Claude model' }],
    'custom:gateway': [{ id: 'team-model', label: 'Team model' }],
};

test('BYOK provider/model choices are selectable for agent and summary workflows', () => {
    const updateSettings = jest.fn().mockResolvedValue(undefined);

    render(
        <>
            <AgentModelSettingsRows
                settings={settings}
                proModelOptions={[]}
                updateSettings={updateSettings}
                byokProviderCatalog={providerCatalog}
            />
            <SummaryModelSettingsRows
                settings={settings}
                proModelOptions={[]}
                updateSettings={updateSettings}
                byokProviderCatalog={providerCatalog}
            />
        </>,
    );

    const agentProvider = screen.getByLabelText('Agent BYOK provider') as HTMLSelectElement;
    const agentModel = screen.getByLabelText('Agent BYOK model') as HTMLSelectElement;
    const summaryProvider = screen.getByLabelText('Summary BYOK provider') as HTMLSelectElement;
    const summaryModel = screen.getByLabelText('Summary BYOK model') as HTMLSelectElement;
    expect(agentProvider.value).toBe('gemini');
    expect(agentModel.value).toBe('gemini-2.0-flash');
    expect(summaryProvider.value).toBe('gemini');
    expect(summaryModel.value).toBe('gemini-2.0-flash');
    expect(screen.getAllByRole('option', { name: 'OpenAI' })).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: 'Anthropic Claude' })).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: 'Google Gemini' })).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: 'Groq' })).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: 'Grok (xAI)' })).toHaveLength(2);
    expect(screen.getAllByRole('option', { name: 'Team Gateway' })).toHaveLength(2);

    fireEvent.change(agentModel, { target: { value: 'gemini-1.5-pro' } });
    expect(updateSettings).toHaveBeenCalledWith({
        aiEngine: { llmModel: 'gemini-1.5-pro' },
    });

    fireEvent.change(summaryModel, { target: { value: 'gemini-1.5-pro' } });
    expect(updateSettings).toHaveBeenCalledWith({
        aiEngine: { summaryModel: 'gemini-1.5-pro' },
    });

    fireEvent.change(agentProvider, { target: { value: 'xai' } });
    expect(updateSettings).toHaveBeenCalledWith({
        aiEngine: { llmProvider: 'xai', llmModel: 'custom-grok-model' },
    });

    fireEvent.change(agentProvider, { target: { value: 'custom:gateway' } });
    expect(updateSettings).toHaveBeenCalledWith({
        aiEngine: { llmProvider: 'custom:gateway', llmModel: 'team-model' },
    });

    fireEvent.change(screen.getByLabelText('Custom agent model ID'), { target: { value: 'provider-specific-model-not-listed' } });
    expect(updateSettings).toHaveBeenCalledWith({
        aiEngine: { llmModel: 'provider-specific-model-not-listed' },
    });
});
