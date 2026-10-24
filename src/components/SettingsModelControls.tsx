import React from 'react';
import type { UiSettings } from '../types';
import { SettingsRow } from './SettingsLayout';

type ByokLlmProvider = 'openai' | 'groq' | 'xai' | 'anthropic' | 'gemini';

const BYOK_PROVIDER_OPTIONS: Array<{ id: ByokLlmProvider; label: string }> = [
    { id: 'openai', label: 'OpenAI' },
    { id: 'groq', label: 'Groq' },
    { id: 'xai', label: 'Grok (xAI)' },
    { id: 'anthropic', label: 'Anthropic Claude' },
    { id: 'gemini', label: 'Google Gemini' },
];

function getByokModelOptions(provider: string, providerCatalog: Record<string, Array<{ id: string; label?: string }>> = {}): Array<{ id: string; label: string }> {
    const discovered = Array.isArray(providerCatalog[provider]) ? providerCatalog[provider] : [];
    const seen = new Set<string>();
    return discovered.map((entry) => ({ id: String(entry.id || '').trim(), label: String(entry.label || entry.id || '').trim() }))
        .filter((entry) => entry.id && !seen.has(entry.id) && (seen.add(entry.id) || true));
}

function getDefaultByokModel(provider: string, providerCatalog: Record<string, Array<{ id: string; label?: string }>> = {}): string {
    const options = getByokModelOptions(provider, providerCatalog);
    return options[0]?.id || '';
}

function normalizeByokModel(provider: string, model: string, providerCatalog: Record<string, Array<{ id: string; label?: string }>> = {}): string {
    const normalized = String(model || '').trim();
    return normalized || getDefaultByokModel(provider, providerCatalog);
}

function formatProModelLabel(alias: string): string {
    const tokens = String(alias || '')
        .trim()
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .split(' ')
        .filter(Boolean);
    if (!tokens.length) return 'Model';
    return tokens
        .map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase())
        .join(' ');
}

function normalizeProModel(model: string, options: Array<{ id: string; label: string }>): string {
    const normalized = String(model || '').trim().toLowerCase();
    if (normalized && options.some((entry) => entry.id === normalized)) {
        return normalized;
    }
    return options[0]?.id || 'default';
}

function getEffectiveProModelOptions(settings: UiSettings, proModelOptions: Array<{ id: string; label: string; helperText?: string }>) {
    const normalizedIncomingProOptions = Array.isArray(proModelOptions)
        ? proModelOptions
            .map((entry) => ({
                id: String(entry?.id || '').trim().toLowerCase(),
                label: String(entry?.label || '').trim(),
            }))
            .filter((entry) => entry.id)
        : [];
    return normalizedIncomingProOptions.length
        ? normalizedIncomingProOptions
        : [{
            id: String(settings.aiEngine.llmModel || settings.aiEngine.summaryModel || 'default').trim().toLowerCase() || 'default',
            label: formatProModelLabel(String(settings.aiEngine.llmModel || settings.aiEngine.summaryModel || 'default')),
        }];
}

function resolveByokSelectableProviders(settings: UiSettings) {
    const enabledProviderOptions = BYOK_PROVIDER_OPTIONS.filter((entry) => settings.aiEngine.apiKeys[entry.id]?.present);
    return enabledProviderOptions.length ? enabledProviderOptions : BYOK_PROVIDER_OPTIONS;
}

function resolveByokProvider(currentProvider: string, selectableProviders: Array<{ id: ByokLlmProvider; label: string }>): ByokLlmProvider {
    return selectableProviders.some((entry) => entry.id === currentProvider)
        ? currentProvider as ByokLlmProvider
        : selectableProviders[0].id;
}

function hasProviderKey(settings: UiSettings, provider: string): boolean {
    return settings.aiEngine.apiKeys[provider as ByokLlmProvider]?.present === true;
}

function resolveCloudModelMode(settings: UiSettings, provider: string): 'byok' | 'pro' {
    return settings.mode === 'byok' || hasProviderKey(settings, provider) ? 'byok' : 'pro';
}

function getByokModelChoiceValue(provider: string, model: string): string {
    return `${provider}:${model}`;
}

function getByokModelChoices(settings: UiSettings, providerCatalog: Record<string, Array<{ id: string; label?: string }>> = {}, selectedProvider = settings.aiEngine.llmProvider, selectedModel = settings.aiEngine.llmModel) {
    const providers = resolveByokSelectableProviders(settings);
    return providers.flatMap((provider) => {
        const hasKey = settings.aiEngine.apiKeys[provider.id]?.present;
        const options = getByokModelOptions(provider.id, providerCatalog);
        const selected = provider.id === selectedProvider ? selectedModel : '';
        if (selected && !options.some((entry) => entry.id === selected)) options.push({ id: selected, label: `Custom · ${selected}` });
        return options.map((model) => ({
            id: getByokModelChoiceValue(provider.id, model.id),
            provider: provider.id,
            model: model.id,
            label: `${provider.label} · ${model.label}${hasKey ? '' : ' (No key yet)'}`,
        }));
    });
}

function parseByokModelChoice(value: string, fallbackProvider: ByokLlmProvider, fallbackModel: string) {
    const [provider, ...modelParts] = String(value || '').split(':');
    const model = modelParts.join(':');
    return {
        provider: BYOK_PROVIDER_OPTIONS.some((entry) => entry.id === provider)
            ? provider as ByokLlmProvider
            : fallbackProvider,
        model: model || fallbackModel,
    };
}

export interface SettingsModelRowsProps {
    settings: UiSettings;
    proModelOptions: Array<{ id: string; label: string; helperText?: string }>;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    byokProviderCatalog?: Record<string, Array<{ id: string; label?: string }>>;
}

export function AgentModelSettingsRows({ settings, proModelOptions, updateSettings, byokProviderCatalog = {} }: SettingsModelRowsProps) {
    const byokSelectableProviders = resolveByokSelectableProviders(settings);
    const selectedLlmProvider = resolveByokProvider(settings.aiEngine.llmProvider, byokSelectableProviders);
    const effectiveMode = settings.processingModes?.aiActions === 'local'
        ? 'local'
        : resolveCloudModelMode(settings, selectedLlmProvider);
    const isProMode = effectiveMode === 'pro';
    const isLocalMode = effectiveMode === 'local';
    const localModelLabel = settings.model === 'gemma' ? 'Gemma' : 'Qwen';
    const selectClass = 'h-9 min-w-[260px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text disabled:opacity-60';
    const selectedLlmModel = normalizeByokModel(selectedLlmProvider, settings.aiEngine.llmModel, byokProviderCatalog);
    const byokLlmModelChoices = getByokModelChoices(settings, byokProviderCatalog, selectedLlmProvider, selectedLlmModel);
    const selectedByokLlmChoice = getByokModelChoiceValue(selectedLlmProvider, selectedLlmModel);
    const effectiveProModelOptions = getEffectiveProModelOptions(settings, proModelOptions);
    const selectedProLlmModel = normalizeProModel(settings.aiEngine.llmModel, effectiveProModelOptions);

    return (
        <>
            <SettingsRow
                title="Agent model"
                description={isLocalMode && settings.model !== 'gemma'
                    ? 'Qwen runs on this Mac. First use downloads about 4 GB and can take several minutes.'
                    : 'Choose the model used for chat and assistant responses.'}
            >
                {isLocalMode ? (
                    <select
                        className={selectClass}
                        value={settings.model}
                        disabled
                    >
                        <option value={settings.model}>Local {localModelLabel} (On-device)</option>
                    </select>
                ) : isProMode ? (
                    <select
                        className={selectClass}
                        value={selectedProLlmModel}
                        onChange={(event) => updateSettings({ aiEngine: { llmModel: event.target.value } })}
                    >
                        {effectiveProModelOptions.map((option) => (
                            <option key={`pro-llm-model-${option.id}`} value={option.id}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                ) : (
                    <div className="flex flex-col items-end gap-2">
                        <select
                            className={selectClass}
                            value={selectedByokLlmChoice}
                            onChange={(event) => {
                                const choice = parseByokModelChoice(event.target.value, selectedLlmProvider, selectedLlmModel);
                                return updateSettings({ aiEngine: { llmProvider: choice.provider, llmModel: choice.model } });
                            }}
                        >
                            {byokLlmModelChoices.map((option) => <option key={`byok-llm-model-${option.id}`} value={getByokModelChoiceValue(selectedLlmProvider, option.id)}>{option.label}</option>)}
                        </select>
                        <input className={selectClass} value={settings.aiEngine.llmModel || ''} placeholder="Custom model ID" aria-label="Custom agent model ID" onChange={(event) => updateSettings({ aiEngine: { llmModel: event.target.value } })} />
                        <span className="max-w-[260px] text-right text-xs es-general-secondary-text">BYOK uses provider-native tools and streaming when supported. Custom IDs are sent only to the selected fixed provider endpoint.</span>
                    </div>
                )}
            </SettingsRow>
        </>
    );
}

export function SummaryModelSettingsRows({ settings, proModelOptions, updateSettings, byokProviderCatalog = {} }: SettingsModelRowsProps) {
    const byokSelectableProviders = resolveByokSelectableProviders(settings);
    const selectedSummaryProvider = resolveByokProvider(settings.aiEngine.summaryProvider, byokSelectableProviders);
    const effectiveMode = settings.processingModes?.summaries === 'local'
        ? 'local'
        : resolveCloudModelMode(settings, selectedSummaryProvider);
    const isProMode = effectiveMode === 'pro';
    const isLocalMode = effectiveMode === 'local';
    const localModelLabel = settings.model === 'gemma' ? 'Gemma' : 'Qwen';
    const selectClass = 'h-9 min-w-[260px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text disabled:opacity-60';
    const selectedSummaryModel = normalizeByokModel(selectedSummaryProvider, settings.aiEngine.summaryModel, byokProviderCatalog);
    const byokSummaryModelChoices = getByokModelChoices(settings, byokProviderCatalog, selectedSummaryProvider, selectedSummaryModel);
    const selectedByokSummaryChoice = getByokModelChoiceValue(selectedSummaryProvider, selectedSummaryModel);
    const effectiveProModelOptions = getEffectiveProModelOptions(settings, proModelOptions);
    const selectedProSummaryModel = normalizeProModel(settings.aiEngine.summaryModel, effectiveProModelOptions);

    return (
        <>
            <SettingsRow
                title="Summary model"
                description={isLocalMode && settings.model !== 'gemma'
                    ? 'Qwen runs on this Mac. First use downloads about 4 GB and can take several minutes.'
                    : 'Choose the model used to summarize recordings and long ask threads.'}
            >
                {isLocalMode ? (
                    <select
                        className={selectClass}
                        value={settings.model}
                        disabled
                    >
                        <option value={settings.model}>Local {localModelLabel} (On-device)</option>
                    </select>
                ) : isProMode ? (
                    <select
                        className={selectClass}
                        value={selectedProSummaryModel}
                        onChange={(event) => updateSettings({ aiEngine: { summaryModel: event.target.value } })}
                    >
                        {effectiveProModelOptions.map((option) => (
                            <option key={`pro-summary-model-${option.id}`} value={option.id}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                ) : (
                    <div className="flex flex-col items-end gap-2">
                        <select
                            className={selectClass}
                            value={selectedByokSummaryChoice}
                            onChange={(event) => {
                                const choice = parseByokModelChoice(event.target.value, selectedSummaryProvider, selectedSummaryModel);
                                return updateSettings({ aiEngine: { summaryProvider: choice.provider, summaryModel: choice.model } });
                            }}
                        >
                            {byokSummaryModelChoices.map((option) => <option key={`byok-summary-model-${option.id}`} value={getByokModelChoiceValue(selectedSummaryProvider, option.id)}>{option.label}</option>)}
                        </select>
                        <input className={selectClass} value={settings.aiEngine.summaryModel || ''} placeholder="Custom model ID" aria-label="Custom summary model ID" onChange={(event) => updateSettings({ aiEngine: { summaryModel: event.target.value } })} />
                        <span className="max-w-[260px] text-right text-xs es-general-secondary-text">Agent and summary model selections are independent.</span>
                    </div>
                )}
            </SettingsRow>
        </>
    );
}
