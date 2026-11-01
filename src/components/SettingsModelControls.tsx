import React from 'react';
import type { UiSettings } from '../types';
import { SettingsRow } from './SettingsLayout';

type ByokLlmProvider = string;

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
    const customProviderOptions = (settings.aiEngine.customProviders || []).map((provider) => ({
        id: provider.id,
        label: provider.label,
    }));
    const allProviderOptions = [...BYOK_PROVIDER_OPTIONS, ...customProviderOptions];
    const enabledProviderOptions = allProviderOptions.filter((entry) => hasProviderKey(settings, entry.id));
    return enabledProviderOptions.length ? enabledProviderOptions : allProviderOptions;
}

function resolveByokProvider(currentProvider: string, selectableProviders: Array<{ id: string; label: string }>): string {
    return selectableProviders.some((entry) => entry.id === currentProvider)
        ? currentProvider
        : selectableProviders[0].id;
}

function hasProviderKey(settings: UiSettings, provider: string): boolean {
    return provider.startsWith('custom:')
        ? settings.aiEngine.apiKeys.custom?.[provider]?.present === true
        : settings.aiEngine.apiKeys[provider as keyof Omit<UiSettings['aiEngine']['apiKeys'], 'custom'>]?.present === true;
}

function resolveCloudModelMode(settings: UiSettings, provider: string): 'byok' | 'pro' {
    return settings.mode === 'byok' || hasProviderKey(settings, provider) ? 'byok' : 'pro';
}

function getByokModelOptionsWithSelected(provider: string, selectedModel: string, providerCatalog: Record<string, Array<{ id: string; label?: string }>> = {}) {
    const options = getByokModelOptions(provider, providerCatalog);
    const normalizedSelected = String(selectedModel || '').trim();
    if (normalizedSelected && !options.some((entry) => entry.id === normalizedSelected)) {
        options.push({ id: normalizedSelected, label: `Custom · ${normalizedSelected}` });
    }
    return options;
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
    const isWorkflowLocal = settings.processingModes?.aiActions === 'local';
    const isByokMode = settings.mode === 'byok';
    const effectiveMode = isByokMode
        ? 'byok'
        : isWorkflowLocal
        ? 'local'
        : resolveCloudModelMode(settings, selectedLlmProvider);
    const isProMode = effectiveMode === 'pro';
    const isLocalMode = effectiveMode === 'local';
    const localModelLabel = settings.model === 'gemma' ? 'Gemma' : 'Qwen';
    const selectClass = 'h-9 min-w-[260px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text disabled:opacity-60';
    const selectedLlmModel = normalizeByokModel(selectedLlmProvider, settings.aiEngine.llmModel, byokProviderCatalog);
    const byokLlmModelOptions = getByokModelOptionsWithSelected(selectedLlmProvider, selectedLlmModel, byokProviderCatalog);
    const effectiveProModelOptions = getEffectiveProModelOptions(settings, proModelOptions);
    const selectedProLlmModel = normalizeProModel(settings.aiEngine.llmModel, effectiveProModelOptions);

    return (
        <>
                <SettingsRow
                    title="Agent model"
                    description={isByokMode && isWorkflowLocal
                        ? 'Choose the BYOK model for chat responses, assistant actions, and automatic chat titles. Chat is currently set to Local; switch it to Cloud models to use this provider.'
                        : isLocalMode && settings.model !== 'gemma'
                        ? 'Qwen runs on this Mac. First use downloads about 4 GB and can take several minutes.'
                        : 'Choose the model used for chat responses, assistant actions, and automatic chat titles.'}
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
                            aria-label="Agent BYOK provider"
                            value={selectedLlmProvider}
                            onChange={(event) => {
                                const provider = event.target.value as ByokLlmProvider;
                                const model = getDefaultByokModel(provider, byokProviderCatalog) || selectedLlmModel;
                                return updateSettings({ aiEngine: { llmProvider: provider, llmModel: model } });
                            }}
                        >
                            {byokSelectableProviders.map((provider) => (
                                <option key={`byok-llm-provider-${provider.id}`} value={provider.id}>
                                    {provider.label}{hasProviderKey(settings, provider.id) ? '' : ' (No key yet)'}
                                </option>
                            ))}
                        </select>
                        <select
                            className={selectClass}
                            aria-label="Agent BYOK model"
                            value={selectedLlmModel}
                            onChange={(event) => updateSettings({ aiEngine: { llmModel: event.target.value } })}
                        >
                            {byokLlmModelOptions.map((option) => <option key={`byok-llm-model-${option.id}`} value={option.id}>{option.label}</option>)}
                        </select>
                        <input className={selectClass} value={settings.aiEngine.llmModel || ''} placeholder={`Any ${selectedLlmProvider} model ID`} aria-label="Custom agent model ID" onChange={(event) => updateSettings({ aiEngine: { llmModel: event.target.value } })} />
                        <span className="max-w-[260px] text-right text-xs es-general-secondary-text">Choose a listed model or enter any model ID supported by {selectedLlmProvider}. The provider endpoint and authentication remain fixed.</span>
                        {isByokMode && isWorkflowLocal ? (
                            <button
                                type="button"
                                className="h-8 rounded-md border border-amber-500/40 px-2.5 text-xs font-medium text-amber-500 hover:bg-amber-500/10"
                                onClick={() => void updateSettings({ processingModes: { aiActions: 'cloud' } })}
                            >
                                Use BYOK for chat
                            </button>
                        ) : null}
                    </div>
                )}
            </SettingsRow>
        </>
    );
}

export function SummaryModelSettingsRows({ settings, proModelOptions, updateSettings, byokProviderCatalog = {} }: SettingsModelRowsProps) {
    const byokSelectableProviders = resolveByokSelectableProviders(settings);
    const selectedSummaryProvider = resolveByokProvider(settings.aiEngine.summaryProvider, byokSelectableProviders);
    const isWorkflowLocal = settings.processingModes?.summaries === 'local';
    const isByokMode = settings.mode === 'byok';
    const effectiveMode = isByokMode
        ? 'byok'
        : isWorkflowLocal
        ? 'local'
        : resolveCloudModelMode(settings, selectedSummaryProvider);
    const isProMode = effectiveMode === 'pro';
    const isLocalMode = effectiveMode === 'local';
    const localModelLabel = settings.model === 'gemma' ? 'Gemma' : 'Qwen';
    const selectClass = 'h-9 min-w-[260px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text disabled:opacity-60';
    const selectedSummaryModel = normalizeByokModel(selectedSummaryProvider, settings.aiEngine.summaryModel, byokProviderCatalog);
    const byokSummaryModelOptions = getByokModelOptionsWithSelected(selectedSummaryProvider, selectedSummaryModel, byokProviderCatalog);
    const effectiveProModelOptions = getEffectiveProModelOptions(settings, proModelOptions);
    const selectedProSummaryModel = normalizeProModel(settings.aiEngine.summaryModel, effectiveProModelOptions);

    return (
        <>
            <SettingsRow
                title="Summary model"
                description={isByokMode && isWorkflowLocal
                    ? 'Choose the BYOK model for recording summaries. Summaries are currently set to Local; switch them to Cloud to use this provider.'
                    : isLocalMode && settings.model !== 'gemma'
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
                            aria-label="Summary BYOK provider"
                            value={selectedSummaryProvider}
                            onChange={(event) => {
                                const provider = event.target.value as ByokLlmProvider;
                                const model = getDefaultByokModel(provider, byokProviderCatalog) || selectedSummaryModel;
                                return updateSettings({ aiEngine: { summaryProvider: provider, summaryModel: model } });
                            }}
                        >
                            {byokSelectableProviders.map((provider) => (
                                <option key={`byok-summary-provider-${provider.id}`} value={provider.id}>
                                    {provider.label}{hasProviderKey(settings, provider.id) ? '' : ' (No key yet)'}
                                </option>
                            ))}
                        </select>
                        <select
                            className={selectClass}
                            aria-label="Summary BYOK model"
                            value={selectedSummaryModel}
                            onChange={(event) => updateSettings({ aiEngine: { summaryModel: event.target.value } })}
                        >
                            {byokSummaryModelOptions.map((option) => <option key={`byok-summary-model-${option.id}`} value={option.id}>{option.label}</option>)}
                        </select>
                        <input className={selectClass} value={settings.aiEngine.summaryModel || ''} placeholder={`Any ${selectedSummaryProvider} model ID`} aria-label="Custom summary model ID" onChange={(event) => updateSettings({ aiEngine: { summaryModel: event.target.value } })} />
                        <span className="max-w-[260px] text-right text-xs es-general-secondary-text">Choose a listed model or enter any model ID supported by {selectedSummaryProvider}. Agent and summary model selections are independent.</span>
                        {isByokMode && isWorkflowLocal ? (
                            <button
                                type="button"
                                className="h-8 rounded-md border border-amber-500/40 px-2.5 text-xs font-medium text-amber-500 hover:bg-amber-500/10"
                                onClick={() => void updateSettings({ processingModes: { summaries: 'cloud' } })}
                            >
                                Use BYOK for summaries
                            </button>
                        ) : null}
                    </div>
                )}
            </SettingsRow>
        </>
    );
}
