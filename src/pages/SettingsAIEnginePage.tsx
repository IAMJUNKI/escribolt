import React from 'react';
import { CheckCircle2, KeyRound, Pencil, ShieldCheck, Trash2, X } from 'lucide-react';
import type { AuthState, CustomByokProvider, UiSettings } from '../types';
import { AgentModelSettingsRows, SummaryModelSettingsRows } from '../components/SettingsModelControls';
import { SettingsPage, SettingsSection, SettingsRow } from '../components/SettingsLayout';

type ApiKeyProvider = 'deepgram' | 'openai' | 'groq' | 'xai' | 'anthropic' | 'gemini';
type ApiKeyDrafts = Record<ApiKeyProvider, string>;
type CustomProviderDraft = {
    providerId?: string;
    label: string;
    endpoint: string;
    apiKey: string;
    models: string[];
};

export interface SettingsAIEnginePageProps {
    settings: UiSettings;
    authState: AuthState;
    proModelOptions: Array<{ id: string; label: string; helperText?: string }>;
    byokProviderCatalog?: Record<string, Array<{ id: string; label?: string }>>;
    keyDrafts: ApiKeyDrafts;
    setKeyDrafts: React.Dispatch<React.SetStateAction<ApiKeyDrafts>>;
    isSavingKeys: boolean;
    saveApiKeys: (provider?: ApiKeyProvider) => Promise<boolean>;
    clearSavedApiKeys: (provider?: ApiKeyProvider) => Promise<boolean>;
    saveCustomProvider: (payload: CustomProviderDraft) => Promise<boolean>;
    removeCustomProvider: (providerId: string) => Promise<boolean>;
    addCustomProviderModel: (providerId: string, modelId: string) => Promise<boolean>;
    apiKeySaveMessage: string;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    sttPlan: any;
    llmPlan: any;
}

const STT_MODEL_OPTIONS: Record<'deepgram' | 'openai' | 'groq', Array<{ id: string; label: string }>> = {
    deepgram: [{ id: 'nova-3', label: 'Nova-3 (recommended)' }],
    openai: [{ id: 'whisper-1', label: 'Whisper-1 (default)' }],
    groq: [{ id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo (default)' }],
};

const STT_PROVIDER_LABELS: Record<'deepgram' | 'openai' | 'groq', string> = {
    deepgram: 'Deepgram',
    openai: 'OpenAI',
    groq: 'Groq',
};

const BYOK_PROVIDER_FIELDS: Array<{
    key: ApiKeyProvider;
    label: string;
    description: string;
}> = [
    { key: 'deepgram', label: 'Deepgram', description: 'Speech-to-text and realtime dictation.' },
    { key: 'openai', label: 'OpenAI', description: 'Chat, summaries, titles, and Whisper transcription.' },
    { key: 'anthropic', label: 'Anthropic', description: 'Claude chat, summaries, and title generation.' },
    { key: 'gemini', label: 'Gemini', description: 'Google Gemini chat, summaries, and title generation.' },
    { key: 'groq', label: 'Groq', description: 'Fast OpenAI-compatible chat and Whisper transcription.' },
    { key: 'xai', label: 'Grok (xAI)', description: 'Grok chat, summaries, and title generation.' },
];

function getMaskedKey(last4: string): string {
    const suffix = String(last4 || '').slice(-4) || '----';
    return `••••••••••••${suffix}`;
}

function getSttModelOptions(provider: 'deepgram' | 'openai' | 'groq', selectedModel: string) {
    const options = [...STT_MODEL_OPTIONS[provider]];
    const normalizedSelected = String(selectedModel || '').trim();
    if (normalizedSelected && !options.some((option) => option.id === normalizedSelected)) {
        options.push({ id: normalizedSelected, label: `Custom · ${normalizedSelected}` });
    }
    return options;
}

export default function SettingsAIEnginePage({
    settings,
    authState,
    proModelOptions,
    byokProviderCatalog = {},
    keyDrafts,
    setKeyDrafts,
    isSavingKeys,
    saveApiKeys,
    clearSavedApiKeys,
    saveCustomProvider,
    removeCustomProvider,
    addCustomProviderModel,
    apiKeySaveMessage,
    updateSettings,
}: SettingsAIEnginePageProps) {
    const [editingKeyProvider, setEditingKeyProvider] = React.useState<ApiKeyProvider | null>(null);
    const [editingCustomProviderId, setEditingCustomProviderId] = React.useState<string | null>(null);
    const [customProviderDraft, setCustomProviderDraft] = React.useState<CustomProviderDraft>({ label: '', endpoint: '', apiKey: '', models: [] });
    const [customModelDrafts, setCustomModelDrafts] = React.useState<Record<string, string>>({});
    const [customProviderMessage, setCustomProviderMessage] = React.useState('');
    const isProMode = settings.mode === 'pro';
    const isLocalMode = settings.mode === 'local';
    const isByokMode = settings.mode === 'byok';
    const selectClass = 'h-9 min-w-[260px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text disabled:opacity-60';
    const inputClass = 'h-9 w-full rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text placeholder:text-stone-500';
    const modeLabel = isLocalMode ? 'Local Mode' : isProMode ? 'PRO Mode' : 'BYOK Mode';
    const modeDescription = isLocalMode
        ? 'Processing defaults to on-device models. Workflow tabs control when a task can use cloud processing.'
        : isProMode
        ? 'Managed cloud routing is available for workflows that are set to cloud processing.'
        : 'Provider keys are stored on this device and used by workflows that are set to cloud processing.';
    const selectedSttProvider = (['deepgram', 'openai', 'groq'].includes(settings.aiEngine.sttProvider)
        ? settings.aiEngine.sttProvider
        : 'deepgram') as 'deepgram' | 'openai' | 'groq';
    const selectedSttModel = String(settings.aiEngine.sttModel || STT_MODEL_OPTIONS[selectedSttProvider][0].id).trim()
        || STT_MODEL_OPTIONS[selectedSttProvider][0].id;
    const selectedSttModelOptions = getSttModelOptions(selectedSttProvider, selectedSttModel);
    const hasSelectedSttKey = settings.aiEngine.apiKeys[selectedSttProvider]?.present === true;

    const handleSaveKey = async (provider: ApiKeyProvider) => {
        const saved = await saveApiKeys(provider);
        if (saved) setEditingKeyProvider(null);
    };

    const handleSaveAllKeys = async () => {
        const saved = await saveApiKeys();
        if (saved) setEditingKeyProvider(null);
    };

    const handleClearAllKeys = async () => {
        const cleared = await clearSavedApiKeys();
        if (cleared) setEditingKeyProvider(null);
    };

    const resetCustomProviderForm = () => {
        setEditingCustomProviderId(null);
        setCustomProviderDraft({ label: '', endpoint: '', apiKey: '', models: [] });
    };

    const handleSaveCustomProvider = async () => {
        setCustomProviderMessage('');
        const saved = await saveCustomProvider(customProviderDraft);
        if (saved) {
            setCustomProviderMessage(editingCustomProviderId ? 'Custom provider updated.' : 'Custom provider added.');
            resetCustomProviderForm();
        }
    };

    const editCustomProvider = (provider: CustomByokProvider) => {
        setEditingCustomProviderId(provider.id);
        setCustomProviderDraft({
            providerId: provider.id,
            label: provider.label,
            endpoint: provider.endpoint,
            apiKey: '',
            models: provider.models.map((model) => model.id),
        });
        setCustomProviderMessage('');
    };

    const handleSttProviderChange = (value: string) => {
        const provider = (['deepgram', 'openai', 'groq'].includes(value) ? value : 'deepgram') as 'deepgram' | 'openai' | 'groq';
        const nextMode = provider === 'deepgram' ? 'streaming' : 'prerecorded';
        void updateSettings({
            aiEngine: {
                sttProvider: provider,
                sttModel: STT_MODEL_OPTIONS[provider][0].id,
                sttTranscriptionMode: nextMode,
            },
        });
    };

    return (
        <SettingsPage
            title="AI Engine"
            description="Choose providers and models for each workflow. API keys stay on this device; BYOK requests go directly from the app to the selected provider."
        >
            <SettingsSection title="Engine Mode">
                <SettingsRow title="Current mode" description={modeDescription}>
                    <div className="text-right">
                        <div className="text-base font-semibold es-general-text">{modeLabel}</div>
                        <div className="mt-1 text-xs es-general-secondary-text">
                            {authState.isLoggedIn ? 'Connected account' : 'Device-only session'}
                        </div>
                    </div>
                </SettingsRow>
            </SettingsSection>

            <SettingsSection title="Speech Provider">
                <SettingsRow title="Speech-to-text provider" description="Choose the provider used by dictation and recording transcription when that workflow is set to cloud processing.">
                    {isLocalMode ? (
                        <select className={selectClass} value="local" disabled>
                            <option value="local">Local Whisper (On-device)</option>
                        </select>
                    ) : isProMode ? (
                        <select className={selectClass} value="deepgram" disabled>
                            <option value="deepgram">Managed Deepgram (PRO)</option>
                        </select>
                    ) : (
                        <select
                            className={selectClass}
                            value={selectedSttProvider}
                            onChange={(event) => handleSttProviderChange(event.target.value)}
                        >
                            <option value="deepgram">Deepgram</option>
                            <option value="openai">OpenAI (REST)</option>
                            <option value="groq">Groq (REST)</option>
                        </select>
                    )}
                </SettingsRow>

                <SettingsRow
                    title="Speech-to-text model"
                    description={isLocalMode
                        ? 'Local Whisper chooses its own on-device model.'
                        : isProMode
                            ? 'PRO uses the managed Deepgram Nova-3 model.'
                            : `${STT_PROVIDER_LABELS[selectedSttProvider]} model for this device. Custom model IDs are allowed; the provider endpoint remains fixed.`}
                >
                    {isLocalMode ? (
                        <select className={selectClass} value="local-whisper" disabled>
                            <option value="local-whisper">Local Whisper (On-device)</option>
                        </select>
                    ) : isProMode ? (
                        <select className={selectClass} value="nova-3" disabled>
                            <option value="nova-3">Nova-3 (Managed PRO)</option>
                        </select>
                    ) : (
                        <div className="flex flex-col items-end gap-2">
                            <select
                                className={selectClass}
                                value={selectedSttModel}
                                onChange={(event) => void updateSettings({ aiEngine: { sttModel: event.target.value } })}
                            >
                                {selectedSttModelOptions.map((option) => (
                                    <option key={`stt-model-${option.id}`} value={option.id}>{option.label}</option>
                                ))}
                            </select>
                            <input
                                className={selectClass}
                                value={selectedSttModel}
                                placeholder="Custom speech model ID"
                                aria-label="Custom speech-to-text model ID"
                                onChange={(event) => void updateSettings({ aiEngine: { sttModel: event.target.value } })}
                            />
                            <span className={`max-w-[300px] text-right text-xs ${hasSelectedSttKey ? 'es-general-secondary-text' : 'text-amber-500'}`}>
                                {hasSelectedSttKey
                                    ? `${STT_PROVIDER_LABELS[selectedSttProvider]} key is configured.`
                                    : `Add a ${STT_PROVIDER_LABELS[selectedSttProvider]} key below to use this model.`}
                            </span>
                        </div>
                    )}
                </SettingsRow>
            </SettingsSection>

            <SettingsSection title="Workflow Models">
                <div className="mb-3 rounded-lg border es-global-outline px-4 py-3 text-xs leading-relaxed es-general-secondary-text">
                    Chat responses and automatic chat titles use the agent model. Recording summaries use the summary model. They are independent selections, so changing one does not change the other.
                </div>
                <AgentModelSettingsRows
                    settings={settings}
                    proModelOptions={proModelOptions}
                    updateSettings={updateSettings}
                    byokProviderCatalog={byokProviderCatalog}
                />
                <SummaryModelSettingsRows
                    settings={settings}
                    proModelOptions={proModelOptions}
                    updateSettings={updateSettings}
                    byokProviderCatalog={byokProviderCatalog}
                />
            </SettingsSection>

            {isByokMode ? (
                <SettingsSection title="API Keys">
                    <div className="mb-4 flex items-start gap-3 rounded-lg border es-global-outline px-4 py-3">
                        <ShieldCheck size={18} className="mt-0.5 shrink-0 text-emerald-500" />
                        <div className="text-xs leading-relaxed es-general-secondary-text">
                            Keys are encrypted and stored locally. Keys belong to providers, not individual models: after saving a provider key, choose that provider in the workflow model controls and enter any supported custom model ID. We only show whether a key exists and its last four characters; the full secret is never returned to the renderer or written to chat history.
                        </div>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                        {BYOK_PROVIDER_FIELDS.map((field) => {
                            const metadata = settings.aiEngine.apiKeys[field.key];
                            const hasSavedKey = metadata?.present === true;
                            const isEditing = editingKeyProvider === field.key;
                            const draft = String(keyDrafts[field.key] || '');
                            return (
                                <div key={`api-key-${field.key}`} className="rounded-xl border es-global-outline p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex min-w-0 items-start gap-3">
                                            <div className="mt-0.5 rounded-md border es-global-outline p-2 es-general-item-hover">
                                                <KeyRound size={16} className="es-general-secondary-text" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-sm font-semibold es-general-text">{field.label}</div>
                                                <div className="mt-1 text-xs leading-relaxed es-general-secondary-text">{field.description}</div>
                                            </div>
                                        </div>
                                        <div className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] ${hasSavedKey ? 'border-emerald-500/40 text-emerald-500' : 'es-global-outline es-general-secondary-text'}`}>
                                            {hasSavedKey ? <CheckCircle2 size={12} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                                            {hasSavedKey ? 'Connected' : 'Not configured'}
                                        </div>
                                    </div>

                                    {hasSavedKey && !isEditing ? (
                                        <div className="mt-4 rounded-lg border es-global-outline px-3 py-2.5">
                                            <div className="flex items-center justify-between gap-3">
                                                <code className="text-xs tracking-wide es-general-text">{getMaskedKey(metadata.last4)}</code>
                                                <span className="text-[11px] es-general-secondary-text">Stored on this device</span>
                                            </div>
                                            <div className="mt-3 flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    className="inline-flex h-8 items-center gap-1.5 rounded-md border es-global-outline px-2.5 text-xs font-medium es-general-item-hover es-general-text"
                                                    onClick={() => setEditingKeyProvider(field.key)}
                                                    disabled={isSavingKeys}
                                                >
                                                    <Pencil size={13} /> Replace
                                                </button>
                                                <button
                                                    type="button"
                                                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-500/40 px-2.5 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-60"
                                                    onClick={() => void clearSavedApiKeys(field.key)}
                                                    disabled={isSavingKeys}
                                                >
                                                    <Trash2 size={13} /> Remove
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="mt-4">
                                            <input
                                                className={inputClass}
                                                placeholder={hasSavedKey ? `Replace ${field.label} API key` : `Paste ${field.label} API key`}
                                                type="password"
                                                autoComplete="new-password"
                                                value={draft}
                                                aria-label={`${field.label} API key`}
                                                onChange={(event) => setKeyDrafts((previous) => ({ ...previous, [field.key]: event.target.value }))}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' && draft.trim()) void handleSaveKey(field.key);
                                                }}
                                            />
                                            <div className="mt-3 flex justify-end gap-2">
                                                {isEditing ? (
                                                    <button
                                                        type="button"
                                                        className="inline-flex h-8 items-center gap-1.5 rounded-md border es-global-outline px-2.5 text-xs font-medium es-general-item-hover es-general-text"
                                                        onClick={() => {
                                                            setEditingKeyProvider(null);
                                                            setKeyDrafts((previous) => ({ ...previous, [field.key]: '' }));
                                                        }}
                                                        disabled={isSavingKeys}
                                                    >
                                                        <X size={13} /> Cancel
                                                    </button>
                                                ) : null}
                                                <button
                                                    type="button"
                                                    className="inline-flex h-8 items-center gap-1.5 rounded-md border es-global-outline px-2.5 text-xs font-medium es-general-item-hover es-general-text disabled:opacity-60"
                                                    onClick={() => void handleSaveKey(field.key)}
                                                    disabled={isSavingKeys || !draft.trim()}
                                                >
                                                    <CheckCircle2 size={13} /> {hasSavedKey ? 'Save replacement' : 'Save key'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    <SettingsRow title="Bulk key actions" description="Save every key currently entered above, or remove all saved provider keys from this device.">
                        <div className="flex flex-wrap justify-end gap-2">
                            <button
                                type="button"
                                className="h-9 rounded-md border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60"
                                onClick={() => void handleSaveAllKeys()}
                                disabled={isSavingKeys}
                            >
                                {isSavingKeys ? 'Saving...' : 'Save entered keys'}
                            </button>
                            <button
                                type="button"
                                className="h-9 rounded-md border border-red-500/40 px-3 text-sm font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-60"
                                onClick={() => void handleClearAllKeys()}
                                disabled={isSavingKeys}
                            >
                                Clear all saved keys
                            </button>
                        </div>
                        {apiKeySaveMessage ? (
                            <div className="mt-2 text-right text-xs es-general-secondary-text">{apiKeySaveMessage}</div>
                        ) : null}
                    </SettingsRow>

                    <div className="mt-6 border-t es-global-outline pt-6">
                        <div className="mb-3">
                            <div className="text-sm font-semibold es-general-text">Custom OpenAI-compatible providers</div>
                            <div className="mt-1 max-w-3xl text-xs leading-relaxed es-general-secondary-text">
                                Add a provider that is not listed above. Give it a name, enter its HTTPS API root, paste its Bearer-token API key, and add one model ID per line. This supports OpenAI-compatible chat completions, tools, streaming, and model discovery; it is for LLM workflows, not speech-to-text.
                            </div>
                        </div>

                        <div className="grid gap-3 rounded-xl border es-global-outline p-4 md:grid-cols-2">
                            <label className="text-xs es-general-secondary-text">
                                Provider name
                                <input className={`${inputClass} mt-1`} value={customProviderDraft.label} placeholder="My local gateway" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, label: event.target.value }))} />
                            </label>
                            <label className="text-xs es-general-secondary-text">
                                HTTPS API root
                                <input className={`${inputClass} mt-1`} value={customProviderDraft.endpoint} placeholder="https://api.example.com/v1" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, endpoint: event.target.value }))} />
                            </label>
                            <label className="text-xs es-general-secondary-text">
                                API key {editingCustomProviderId ? <span>(leave blank to keep the saved key)</span> : null}
                                <input className={`${inputClass} mt-1`} type="password" autoComplete="new-password" value={customProviderDraft.apiKey} placeholder="Bearer API key" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, apiKey: event.target.value }))} />
                            </label>
                            <label className="text-xs es-general-secondary-text md:row-span-2">
                                Model IDs (one per line)
                                <textarea className="mt-1 min-h-[92px] w-full rounded-md border es-global-outline bg-transparent px-3 py-2 text-sm es-general-text placeholder:text-stone-500" value={customProviderDraft.models.join('\n')} placeholder={'my-model\nmy-other-model'} onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, models: event.target.value.split(/\r?\n/).map((model) => model.trim()).filter(Boolean) }))} />
                            </label>
                            <div className="flex items-end justify-end gap-2">
                                {editingCustomProviderId ? <button type="button" className="h-9 rounded-md border es-global-outline px-3 text-sm es-general-item-hover es-general-text" onClick={resetCustomProviderForm}>Cancel</button> : null}
                                <button type="button" className="h-9 rounded-md border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60" onClick={() => void handleSaveCustomProvider()} disabled={isSavingKeys || !customProviderDraft.label.trim() || !customProviderDraft.endpoint.trim() || !customProviderDraft.models.length || (!editingCustomProviderId && !customProviderDraft.apiKey.trim())}>
                                    {editingCustomProviderId ? 'Update provider' : 'Add provider'}
                                </button>
                            </div>
                        </div>
                        {customProviderMessage ? <div className="mt-2 text-xs es-general-secondary-text">{customProviderMessage}</div> : null}

                        <div className="mt-4 grid gap-3 md:grid-cols-2">
                            {(settings.aiEngine.customProviders || []).map((provider) => {
                                const metadata = settings.aiEngine.apiKeys.custom?.[provider.id];
                                const modelDraft = customModelDrafts[provider.id] || '';
                                return (
                                    <div key={provider.id} className="rounded-xl border es-global-outline p-4">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="text-sm font-semibold es-general-text">{provider.label}</div>
                                                <code className="mt-1 block truncate text-[11px] es-general-secondary-text">{provider.endpoint}</code>
                                            </div>
                                            <span className="shrink-0 rounded-full border border-emerald-500/40 px-2 py-1 text-[11px] text-emerald-500">{metadata?.present ? 'Connected' : 'No key'}</span>
                                        </div>
                                        {metadata?.present ? <div className="mt-3 rounded-lg border es-global-outline px-3 py-2"><code className="text-xs tracking-wide es-general-text">{getMaskedKey(metadata.last4)}</code><span className="ml-2 text-[11px] es-general-secondary-text">Stored on this device</span></div> : null}
                                        <div className="mt-3 flex flex-wrap gap-1.5">
                                            {provider.models.map((model) => <code key={model.id} className="rounded border es-global-outline px-2 py-1 text-[11px] es-general-text">{model.id}</code>)}
                                        </div>
                                        <div className="mt-3 flex gap-2">
                                            <input className="h-8 min-w-0 flex-1 rounded-md border es-global-outline bg-transparent px-2.5 text-xs es-general-text" value={modelDraft} placeholder="Add model ID" onChange={(event) => setCustomModelDrafts((previous) => ({ ...previous, [provider.id]: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter' && modelDraft.trim()) { event.preventDefault(); void addCustomProviderModel(provider.id, modelDraft.trim()).then((saved) => { if (saved) setCustomModelDrafts((previous) => ({ ...previous, [provider.id]: '' })); }); } }} />
                                            <button type="button" className="h-8 rounded-md border es-global-outline px-2.5 text-xs es-general-item-hover es-general-text disabled:opacity-60" disabled={!modelDraft.trim() || isSavingKeys} onClick={() => void addCustomProviderModel(provider.id, modelDraft.trim()).then((saved) => { if (saved) setCustomModelDrafts((previous) => ({ ...previous, [provider.id]: '' })); })}>Add model</button>
                                        </div>
                                        <div className="mt-3 flex justify-end gap-2">
                                            <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-md border es-global-outline px-2.5 text-xs es-general-item-hover es-general-text" onClick={() => editCustomProvider(provider)}><Pencil size={13} /> Edit</button>
                                            <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-500/40 px-2.5 text-xs text-red-400 hover:bg-red-500/10" onClick={() => void removeCustomProvider(provider.id)}><Trash2 size={13} /> Remove</button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </SettingsSection>
            ) : null}
        </SettingsPage>
    );
}
