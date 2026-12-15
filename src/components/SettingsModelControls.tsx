import React from 'react';
import type { UiSettings } from '../types';
import { ModelPickerModal, ModelPickerTrigger, type ModelPickerGroup } from './SettingsModelPicker';
import { localLlmShortLabel } from '../utils/localModels';

type ProviderCatalog = Record<string, Array<{ id: string; label?: string }>>;
type ProModelOption = { id: string; label: string; helperText?: string };

/** Display names for every built-in provider, shared by the model rows and the API key cards. */
export const PROVIDER_LABELS: Record<string, string> = {
    deepgram: 'Deepgram',
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    gemini: 'Google Gemini',
    groq: 'Groq',
    xai: 'xAI Grok',
};

const BYOK_LLM_PROVIDER_IDS = ['openai', 'anthropic', 'gemini', 'groq', 'xai'];

const DEFAULT_PRO_MODEL_OPTIONS = [
    { id: 'hercules', label: 'Hercules' },
    { id: 'atlas', label: 'Atlas' },
    { id: 'zeus', label: 'Zeus' },
];

function getByokModelOptions(provider: string, providerCatalog: ProviderCatalog = {}): Array<{ id: string; label: string }> {
    const discovered = Array.isArray(providerCatalog[provider]) ? providerCatalog[provider] : [];
    const seen = new Set<string>();
    return discovered.map((entry) => ({ id: String(entry.id || '').trim(), label: String(entry.label || entry.id || '').trim() }))
        .filter((entry) => entry.id && !seen.has(entry.id) && (seen.add(entry.id) || true));
}

function getDefaultByokModel(provider: string, providerCatalog: ProviderCatalog = {}): string {
    return getByokModelOptions(provider, providerCatalog)[0]?.id || '';
}

function normalizeByokModel(provider: string, model: string, providerCatalog: ProviderCatalog = {}): string {
    const normalized = String(model || '').trim();
    return normalized || getDefaultByokModel(provider, providerCatalog);
}

function normalizeProModel(model: string, options: Array<{ id: string; label: string }>): string {
    const normalized = String(model || '').trim().toLowerCase();
    if (normalized && options.some((entry) => entry.id === normalized)) return normalized;
    return options[0]?.id || 'default';
}

function getEffectiveProModelOptions(proModelOptions: ProModelOption[]) {
    const normalized = Array.isArray(proModelOptions)
        ? proModelOptions
            .map((entry) => ({ id: String(entry?.id || '').trim().toLowerCase(), label: String(entry?.label || '').trim(), helperText: entry?.helperText }))
            .filter((entry) => entry.id)
        : [];
    return normalized.length ? normalized : DEFAULT_PRO_MODEL_OPTIONS;
}

export function hasProviderKey(settings: UiSettings, provider: string): boolean {
    return provider.startsWith('custom:')
        ? settings.aiEngine.apiKeys.custom?.[provider]?.present === true
        : settings.aiEngine.apiKeys[provider as keyof Omit<UiSettings['aiEngine']['apiKeys'], 'custom'>]?.present === true;
}

export function getProviderLabel(settings: UiSettings, provider: string): string {
    if (provider.startsWith('custom:')) {
        return (settings.aiEngine.customProviders || []).find((entry) => entry.id === provider)?.label || 'Custom provider';
    }
    return PROVIDER_LABELS[provider] || provider;
}

function getLlmProviderIds(settings: UiSettings): string[] {
    return [...BYOK_LLM_PROVIDER_IDS, ...(settings.aiEngine.customProviders || []).map((provider) => provider.id)];
}

/** Keep the saved provider unless it no longer exists; then prefer one that has a key. */
function resolveByokProvider(settings: UiSettings, currentProvider: string): string {
    const ids = getLlmProviderIds(settings);
    if (ids.includes(currentProvider)) return currentProvider;
    return ids.find((id) => hasProviderKey(settings, id)) || ids[0];
}

function withSelectedModel(options: Array<{ id: string; label: string; helperText?: string }>, selectedModel: string) {
    const normalized = String(selectedModel || '').trim();
    if (normalized && !options.some((entry) => entry.id === normalized)) {
        return [...options, { id: normalized, label: normalized, helperText: 'Custom model ID' }];
    }
    return options;
}

export type WorkflowModelKind = 'agent' | 'summary';

const WORKFLOW_MODEL_CONFIG = {
    agent: {
        title: 'Chat model',
        providerKey: 'llmProvider',
        modelKey: 'llmModel',
        processingKey: 'aiActions',
    },
    summary: {
        title: 'Summary model',
        providerKey: 'summaryProvider',
        modelKey: 'summaryModel',
        processingKey: 'summaries',
    },
} as const;

export type WorkflowModelSummary = {
    /** 'local' runs on this Mac; 'pro' uses Escribolt's managed models; 'byok' uses the user's own key. */
    mode: 'local' | 'pro' | 'byok';
    providerId: string;
    providerLabel: string;
    modelId: string;
    modelLabel: string;
    hasKey: boolean;
    /** The workflow is set to Cloud but no cloud provider is chosen, so it runs on this Mac. */
    cloudNotSetUp?: boolean;
};

/** What a workflow's model row currently resolves to, for the row itself and for overviews elsewhere. */
export function getWorkflowModelSummary(
    kind: WorkflowModelKind,
    settings: UiSettings,
    proModelOptions: ProModelOption[] = [],
    providerCatalog: ProviderCatalog = {},
): WorkflowModelSummary {
    const config = WORKFLOW_MODEL_CONFIG[kind];
    const isWorkflowLocal = settings.processingModes?.[config.processingKey] === 'local';
    if (settings.mode === 'byok') {
        const providerId = resolveByokProvider(settings, settings.aiEngine[config.providerKey]);
        const modelId = normalizeByokModel(providerId, settings.aiEngine[config.modelKey], providerCatalog);
        const modelLabel = getByokModelOptions(providerId, providerCatalog).find((entry) => entry.id === modelId)?.label || modelId;
        return { mode: 'byok', providerId, providerLabel: getProviderLabel(settings, providerId), modelId, modelLabel, hasKey: hasProviderKey(settings, providerId) };
    }
    if (isWorkflowLocal || settings.mode === 'local') {
        const label = localLlmShortLabel(settings.model);
        return {
            mode: 'local',
            providerId: 'local',
            providerLabel: 'On this Mac',
            modelId: settings.model,
            modelLabel: label,
            hasKey: true,
            cloudNotSetUp: !isWorkflowLocal,
        };
    }
    const options = getEffectiveProModelOptions(proModelOptions);
    const modelId = normalizeProModel(settings.aiEngine[config.modelKey], options);
    return {
        mode: 'pro',
        providerId: 'pro',
        providerLabel: 'Escribolt PRO',
        modelId,
        modelLabel: options.find((entry) => entry.id === modelId)?.label || modelId,
        hasKey: true,
    };
}

/** The cloud model chosen for a workflow (your own key or Escribolt PRO), whether or not the workflow runs in the cloud now. */
export function getCloudModelSummary(
    kind: WorkflowModelKind,
    settings: UiSettings,
    proModelOptions: ProModelOption[] = [],
    providerCatalog: ProviderCatalog = {},
): WorkflowModelSummary {
    const config = WORKFLOW_MODEL_CONFIG[kind];
    if (settings.mode === 'byok') return getWorkflowModelSummary(kind, settings, proModelOptions, providerCatalog);
    const options = getEffectiveProModelOptions(proModelOptions);
    const modelId = normalizeProModel(settings.aiEngine[config.modelKey], options);
    return {
        mode: 'pro',
        providerId: 'pro',
        providerLabel: 'Escribolt PRO',
        modelId,
        modelLabel: options.find((entry) => entry.id === modelId)?.label || modelId,
        hasKey: true,
    };
}

export interface SettingsModelRowsProps {
    settings: UiSettings;
    proModelOptions: ProModelOption[];
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    byokProviderCatalog?: ProviderCatalog;
    /** Opens Settings > API Keys from the picker's "Add a key". */
    onOpenApiKeys?: () => void;
}

/**
 * Cloud model for Chats or Summaries as a clickable pill plus its picker.
 * Used in AI Engine's workflow table, which is the only place models are chosen.
 */
export function WorkflowModelPicker({ kind, settings, proModelOptions, updateSettings, byokProviderCatalog = {}, onOpenApiKeys }: SettingsModelRowsProps & { kind: WorkflowModelKind }) {
    const [isPickerOpen, setIsPickerOpen] = React.useState(false);
    const config = WORKFLOW_MODEL_CONFIG[kind];
    const summary = getCloudModelSummary(kind, settings, proModelOptions, byokProviderCatalog);
    const groups: ModelPickerGroup[] = summary.mode === 'byok'
        ? getLlmProviderIds(settings).map((providerId) => ({
            id: providerId,
            label: getProviderLabel(settings, providerId),
            available: hasProviderKey(settings, providerId),
            allowCustomModel: true,
            models: withSelectedModel(
                getByokModelOptions(providerId, byokProviderCatalog),
                providerId === summary.providerId ? summary.modelId : '',
            ),
        }))
        : [{ id: 'pro', label: 'Escribolt PRO', available: true, models: getEffectiveProModelOptions(proModelOptions) }];

    return (
        <>
            <ModelPickerTrigger
                provider={summary.providerLabel}
                model={summary.modelLabel || 'Choose a model'}
                warning={summary.mode === 'byok' && !summary.hasKey}
                ariaLabel={`Change ${config.title.toLowerCase()}`}
                onClick={() => setIsPickerOpen(true)}
            />
            <ModelPickerModal
                open={isPickerOpen}
                onClose={() => setIsPickerOpen(false)}
                title={config.title}
                description={summary.mode === 'byok' ? 'Models from providers you have a key for. Add more providers in API Keys.' : undefined}
                groups={groups}
                selected={{ groupId: summary.providerId, modelId: summary.modelId }}
                onAddKey={onOpenApiKeys ? () => onOpenApiKeys() : undefined}
                onSelect={({ groupId, modelId }) => {
                    void updateSettings({
                        aiEngine: summary.mode === 'byok'
                            ? { [config.providerKey]: groupId, [config.modelKey]: modelId }
                            : { [config.modelKey]: modelId },
                    });
                }}
            />
        </>
    );
}

type SttProvider = 'deepgram' | 'openai' | 'groq';
const STT_PROVIDERS: SttProvider[] = ['deepgram', 'openai', 'groq'];
const STT_MODEL_OPTIONS: Record<SttProvider, Array<{ id: string; label: string; helperText: string }>> = {
    deepgram: [{ id: 'nova-3', label: 'Nova-3', helperText: 'Recommended · live transcription' }],
    openai: [{ id: 'whisper-1', label: 'Whisper', helperText: 'Transcribes after you stop' }],
    groq: [{ id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo', helperText: 'Transcribes after you stop' }],
};

/** The speech-to-text provider and model that Dictation and Meetings use with your own keys. */
export function getSpeechModelSummary(settings: UiSettings) {
    const providerId = (STT_PROVIDERS.includes(settings.aiEngine.sttProvider as SttProvider) ? settings.aiEngine.sttProvider : 'deepgram') as SttProvider;
    const modelId = String(settings.aiEngine.sttModel || '').trim() || STT_MODEL_OPTIONS[providerId][0].id;
    return {
        providerId,
        providerLabel: PROVIDER_LABELS[providerId],
        modelId,
        modelLabel: STT_MODEL_OPTIONS[providerId].find((option) => option.id === modelId)?.label || modelId,
        hasKey: hasProviderKey(settings, providerId),
    };
}

/** Speech-to-text model for your own keys as a clickable pill plus its picker. Dictation and Meetings share it. */
export function SpeechModelPicker({
    settings,
    updateSettings,
    onOpenApiKeys,
}: {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    onOpenApiKeys?: () => void;
}) {
    const [isPickerOpen, setIsPickerOpen] = React.useState(false);
    const speech = getSpeechModelSummary(settings);
    const groups: ModelPickerGroup[] = STT_PROVIDERS.map((provider) => ({
        id: provider,
        label: PROVIDER_LABELS[provider],
        available: hasProviderKey(settings, provider),
        allowCustomModel: true,
        models: withSelectedModel(STT_MODEL_OPTIONS[provider], provider === speech.providerId ? speech.modelId : ''),
    }));

    return (
        <>
            <ModelPickerTrigger
                provider={speech.providerLabel}
                model={speech.modelLabel}
                warning={!speech.hasKey}
                ariaLabel="Change speech-to-text model"
                onClick={() => setIsPickerOpen(true)}
            />
            <ModelPickerModal
                open={isPickerOpen}
                onClose={() => setIsPickerOpen(false)}
                title="Speech-to-text model"
                description="Dictation and Meetings share this model. Deepgram transcribes as you speak; OpenAI and Groq after you stop."
                groups={groups}
                selected={{ groupId: speech.providerId, modelId: speech.modelId }}
                onAddKey={onOpenApiKeys ? () => onOpenApiKeys() : undefined}
                onSelect={({ groupId, modelId }) => {
                    void updateSettings({
                        aiEngine: {
                            sttProvider: groupId,
                            sttModel: modelId,
                            sttTranscriptionMode: groupId === 'deepgram' ? 'streaming' : 'prerecorded',
                        },
                    });
                }}
            />
        </>
    );
}
