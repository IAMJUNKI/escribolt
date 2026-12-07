import React from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { CustomByokProvider, UiSettings } from '../types';
import { PROVIDER_LABELS, getSpeechModelSummary, getWorkflowModelSummary } from '../components/SettingsModelControls';
import { SettingsPage, SettingsSection, SettingsRow } from '../components/SettingsLayout';
import HoverTooltip from '../components/HoverTooltip';
import Modal from '../components/Modal';
import { ipcRenderer } from '../electronBridge';

type ApiKeyProvider = 'deepgram' | 'openai' | 'groq' | 'xai' | 'anthropic' | 'gemini';
type ApiKeyDrafts = Record<ApiKeyProvider, string>;
type KeyCheck = { status: 'checking' | 'ok' | 'failed'; message?: string };
type PendingRemoval =
    | { kind: 'all' }
    | { kind: 'key'; provider: ApiKeyProvider; label: string }
    | { kind: 'custom'; providerId: string; label: string };
/** The one modal used to add a provider, enter or replace a key, or add/edit a custom provider. */
type KeyModalState =
    | { step: 'choose' }
    | { step: 'key'; provider: ApiKeyProvider; fromChooser: boolean }
    | { step: 'custom'; editingId: string | null; fromChooser: boolean };
type CustomProviderDraft = {
    providerId?: string;
    label: string;
    endpoint: string;
    apiKey: string;
    models: string[];
};

export interface SettingsApiKeysPageProps {
    settings: UiSettings;
    proModelOptions: Array<{ id: string; label: string; helperText?: string }>;
    byokProviderCatalog?: Record<string, Array<{ id: string; label?: string }>>;
    keyDrafts: ApiKeyDrafts;
    setKeyDrafts: React.Dispatch<React.SetStateAction<ApiKeyDrafts>>;
    isSavingKeys: boolean;
    saveApiKeys: (provider?: ApiKeyProvider) => Promise<boolean>;
    clearSavedApiKeys: (provider?: ApiKeyProvider) => Promise<boolean>;
    saveCustomProvider: (payload: CustomProviderDraft) => Promise<boolean>;
    removeCustomProvider: (providerId: string) => Promise<boolean>;
    apiKeySaveMessage: string;
}

const KEY_PROVIDERS: Array<{ key: ApiKeyProvider; capability: string }> = [
    { key: 'deepgram', capability: 'Speech-to-text' },
    { key: 'openai', capability: 'Chat, summaries, and speech-to-text' },
    { key: 'anthropic', capability: 'Chat and summaries' },
    { key: 'gemini', capability: 'Chat and summaries' },
    { key: 'groq', capability: 'Chat, summaries, and speech-to-text' },
    { key: 'xai', capability: 'Chat and summaries' },
];

/** Deepgram has no model-list check, so its key can only show as saved. */
const VERIFIABLE_PROVIDERS = new Set<string>(['openai', 'groq', 'xai', 'anthropic', 'gemini']);

const EMPTY_CUSTOM_DRAFT: CustomProviderDraft = { label: '', endpoint: '', apiKey: '', models: [] };
const iconButton = 'inline-flex h-8 w-8 items-center justify-center rounded-full border es-global-outline es-general-item-hover es-general-text disabled:opacity-50';
const inputClass = 'h-10 w-full rounded-xl border es-global-outline bg-transparent px-3 text-sm es-general-text placeholder:text-stone-500';
const secondaryButton = 'h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60';
const primaryButton = 'h-9 rounded-full bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50';

function KeyStatusBadge({ hasKey, check }: { hasKey: boolean; check?: KeyCheck }) {
    const base = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium';
    if (!hasKey) return <span className={`${base} es-surface es-general-secondary-text`}>No key</span>;
    if (check?.status === 'checking') {
        return <span className={`${base} es-surface es-general-secondary-text`}><Loader2 size={11} className="animate-spin" />Checking…</span>;
    }
    if (check?.status === 'failed') {
        return <span className={`${base} bg-amber-500/10 text-amber-600`} title={check.message}><AlertTriangle size={11} />Couldn't verify</span>;
    }
    return (
        <span className={`${base} bg-emerald-500/10 text-emerald-600`}>
            <CheckCircle2 size={11} />{check?.status === 'ok' ? 'Connected' : 'Key saved'}
        </span>
    );
}

function IconAction({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
    return (
        <HoverTooltip label={label}>
            <button
                type="button"
                aria-label={label}
                className={danger ? `${iconButton} text-red-400 hover:bg-red-500/10` : iconButton}
                onClick={onClick}
                disabled={disabled}
            >
                {children}
            </button>
        </HoverTooltip>
    );
}

function listWorkflows(workflows: string[]): string {
    if (workflows.length <= 1) return workflows.join('');
    return `${workflows.slice(0, -1).join(', ')} and ${workflows[workflows.length - 1]}`;
}

/** Settings > API Keys: only shown when the cloud provider is "Your API keys". */
export default function SettingsApiKeysPage({
    settings,
    proModelOptions,
    byokProviderCatalog = {},
    keyDrafts,
    setKeyDrafts,
    isSavingKeys,
    saveApiKeys,
    clearSavedApiKeys,
    saveCustomProvider,
    removeCustomProvider,
    apiKeySaveMessage,
}: SettingsApiKeysPageProps) {
    const [keyModal, setKeyModal] = React.useState<KeyModalState | null>(null);
    const [customProviderDraft, setCustomProviderDraft] = React.useState<CustomProviderDraft>(EMPTY_CUSTOM_DRAFT);
    const [keyChecks, setKeyChecks] = React.useState<Record<string, KeyCheck>>({});
    const [pendingRemoval, setPendingRemoval] = React.useState<PendingRemoval | null>(null);

    const hasKey = (provider: ApiKeyProvider) => settings.aiEngine.apiKeys[provider]?.present === true;
    const customProviders = settings.aiEngine.customProviders || [];
    const configuredProviders = KEY_PROVIDERS.filter((provider) => hasKey(provider.key));
    const unconfiguredProviders = KEY_PROVIDERS.filter((provider) => !hasKey(provider.key));
    const hasAnySavedKey = configuredProviders.length > 0
        || Object.values(settings.aiEngine.apiKeys.custom || {}).some((entry) => entry?.present === true);

    const speechProviderId = getSpeechModelSummary(settings).providerId;
    const agentSummary = getWorkflowModelSummary('agent', settings, proModelOptions, byokProviderCatalog);
    const summarySummary = getWorkflowModelSummary('summary', settings, proModelOptions, byokProviderCatalog);

    /** Which workflows send requests with this provider's key. */
    const usedBy = (provider: string): string[] => {
        const workflows: string[] = [];
        if (speechProviderId === provider) workflows.push('Dictation', 'Meetings');
        if (agentSummary.providerId === provider) workflows.push('Chats');
        if (summarySummary.providerId === provider) workflows.push('Summaries');
        return workflows;
    };

    // Saving a key only stores it; ask the provider for its model list to confirm the key actually works.
    const verifyKey = async (provider: string) => {
        if (!VERIFIABLE_PROVIDERS.has(provider) && !provider.startsWith('custom:')) return;
        setKeyChecks((previous) => ({ ...previous, [provider]: { status: 'checking' } }));
        let check: KeyCheck;
        try {
            const result = await ipcRenderer.invoke('byok:discover-models', { provider, refresh: true });
            check = result?.status === 'success' && !result.failed
                ? { status: 'ok' }
                : { status: 'failed', message: result?.error || result?.message || 'The provider did not accept this key.' };
        } catch (error: any) {
            check = { status: 'failed', message: error?.message || 'The provider could not be reached.' };
        }
        setKeyChecks((previous) => ({ ...previous, [provider]: check }));
    };

    const closeKeyModal = () => {
        if (keyModal?.step === 'key') setKeyDrafts((previous) => ({ ...previous, [keyModal.provider]: '' }));
        setCustomProviderDraft(EMPTY_CUSTOM_DRAFT);
        setKeyModal(null);
    };

    const openKeyEntry = (provider: string, fromChooser = false) => {
        if (!KEY_PROVIDERS.some((entry) => entry.key === provider)) return;
        setKeyModal({ step: 'key', provider: provider as ApiKeyProvider, fromChooser });
    };

    const openCustomForm = (provider?: CustomByokProvider, fromChooser = false) => {
        setCustomProviderDraft(provider
            ? { providerId: provider.id, label: provider.label, endpoint: provider.endpoint, apiKey: '', models: provider.models.map((model) => model.id) }
            : EMPTY_CUSTOM_DRAFT);
        setKeyModal({ step: 'custom', editingId: provider?.id || null, fromChooser });
    };

    const handleSaveKey = async (provider: ApiKeyProvider) => {
        const saved = await saveApiKeys(provider);
        if (saved) {
            setKeyModal(null);
            void verifyKey(provider);
        }
    };

    const handleSaveCustomProvider = async (editingId: string | null) => {
        const saved = await saveCustomProvider(customProviderDraft);
        if (saved) {
            setKeyModal(null);
            setCustomProviderDraft(EMPTY_CUSTOM_DRAFT);
            if (editingId) void verifyKey(editingId);
        }
    };

    const confirmPendingRemoval = async () => {
        const removal = pendingRemoval;
        if (!removal) return;
        let removed = false;
        if (removal.kind === 'all') removed = await clearSavedApiKeys();
        else if (removal.kind === 'key') removed = await clearSavedApiKeys(removal.provider);
        else removed = await removeCustomProvider(removal.providerId);
        if (removed) {
            setKeyChecks((previous) => {
                if (removal.kind === 'all') return {};
                const next = { ...previous };
                delete next[removal.kind === 'key' ? removal.provider : removal.providerId];
                return next;
            });
        }
        setPendingRemoval(null);
    };

    /** "Used by Dictation and Meetings" (or what the provider can do when nothing uses it yet), plus any check error. */
    const keyRowDescription = (provider: string, fallback: string) => {
        const workflows = usedBy(provider);
        const check = keyChecks[provider];
        return (
            <>
                {workflows.length ? `Used by ${listWorkflows(workflows)}.` : `${fallback}. Not used yet.`}
                {check?.status === 'failed' && check.message ? <span className="block text-amber-600">{check.message}</span> : null}
            </>
        );
    };

    const renderKeyRow = ({ key, capability }: { key: ApiKeyProvider; capability: string }) => {
        const label = PROVIDER_LABELS[key];
        const check = keyChecks[key];
        return (
            <SettingsRow key={`api-key-${key}`} title={label} description={keyRowDescription(key, capability)}>
                <div className="flex items-center justify-end gap-2" data-testid={`key-row-${key}`}>
                    <code className="mr-1 text-xs es-general-secondary-text">••••{String(settings.aiEngine.apiKeys[key]?.last4 || '').slice(-4)}</code>
                    <KeyStatusBadge hasKey check={check} />
                    {VERIFIABLE_PROVIDERS.has(key) ? (
                        <IconAction label={`Test ${label} key`} onClick={() => void verifyKey(key)} disabled={isSavingKeys || check?.status === 'checking'}>
                            <RefreshCw size={13} />
                        </IconAction>
                    ) : null}
                    <IconAction label={`Replace ${label} key`} onClick={() => openKeyEntry(key)} disabled={isSavingKeys}>
                        <Pencil size={13} />
                    </IconAction>
                    <IconAction label={`Remove ${label} key`} danger onClick={() => setPendingRemoval({ kind: 'key', provider: key, label })} disabled={isSavingKeys}>
                        <Trash2 size={13} />
                    </IconAction>
                </div>
            </SettingsRow>
        );
    };

    const renderCustomRow = (provider: CustomByokProvider) => {
        const metadata = settings.aiEngine.apiKeys.custom?.[provider.id];
        const check = keyChecks[provider.id];
        return (
            <SettingsRow key={provider.id} title={provider.label} description={keyRowDescription(provider.id, `Custom provider at ${provider.endpoint}`)}>
                <div className="flex items-center justify-end gap-2" data-testid={`key-row-${provider.id}`}>
                    {metadata?.present ? <code className="mr-1 text-xs es-general-secondary-text">••••{String(metadata.last4 || '').slice(-4)}</code> : null}
                    <KeyStatusBadge hasKey={metadata?.present === true} check={check} />
                    {metadata?.present ? (
                        <IconAction label={`Test ${provider.label} key`} onClick={() => void verifyKey(provider.id)} disabled={check?.status === 'checking'}>
                            <RefreshCw size={13} />
                        </IconAction>
                    ) : null}
                    <IconAction label={`Edit ${provider.label}`} onClick={() => openCustomForm(provider)}>
                        <Pencil size={13} />
                    </IconAction>
                    <IconAction label={`Remove ${provider.label}`} danger onClick={() => setPendingRemoval({ kind: 'custom', providerId: provider.id, label: provider.label })}>
                        <Trash2 size={13} />
                    </IconAction>
                </div>
            </SettingsRow>
        );
    };

    const renderKeyModalBody = () => {
        if (!keyModal) return null;
        const backButton = (keyModal.step !== 'choose' && keyModal.fromChooser) ? (
            <button type="button" className="mb-3 inline-flex items-center gap-1 text-xs font-medium es-general-secondary-text hover:underline" onClick={() => setKeyModal({ step: 'choose' })}>
                <ArrowLeft size={12} /> All providers
            </button>
        ) : null;

        if (keyModal.step === 'choose') {
            return (
                <>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {unconfiguredProviders.map((provider) => (
                            <button
                                key={`add-${provider.key}`}
                                type="button"
                                className="min-h-[58px] rounded-lg border es-global-outline es-general-background es-general-item-hover px-3 py-2 text-left text-sm es-general-text"
                                onClick={() => openKeyEntry(provider.key, true)}
                            >
                                <div className="font-medium">{PROVIDER_LABELS[provider.key]}</div>
                                <div className="text-xs es-general-secondary-text">{provider.capability}</div>
                            </button>
                        ))}
                        <button
                            type="button"
                            className="min-h-[58px] rounded-lg border border-dashed es-global-outline es-general-item-hover px-3 py-2 text-left text-sm es-general-text"
                            onClick={() => openCustomForm(undefined, true)}
                        >
                            <div className="font-medium">Custom provider</div>
                            <div className="text-xs es-general-secondary-text">Any service that works like the OpenAI API</div>
                        </button>
                    </div>
                    <div className="mt-5 flex justify-end">
                        <button type="button" className={secondaryButton} onClick={closeKeyModal}>Cancel</button>
                    </div>
                </>
            );
        }

        if (keyModal.step === 'key') {
            const { provider } = keyModal;
            const label = PROVIDER_LABELS[provider];
            const draft = String(keyDrafts[provider] || '');
            return (
                <>
                    {backButton}
                    <input
                        className={inputClass}
                        placeholder={`Paste your ${label} API key`}
                        type="password"
                        autoComplete="new-password"
                        autoFocus
                        value={draft}
                        aria-label={`${label} API key`}
                        onChange={(event) => setKeyDrafts((previous) => ({ ...previous, [provider]: event.target.value }))}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && draft.trim()) void handleSaveKey(provider);
                        }}
                    />
                    <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed es-general-secondary-text">
                        <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-600" />
                        Encrypted with the macOS Keychain and stored only on this Mac. Escribolt only shows the last four characters.
                    </p>
                    {apiKeySaveMessage ? <div className="mt-2 text-xs text-amber-600">{apiKeySaveMessage}</div> : null}
                    <div className="mt-5 flex justify-end gap-2">
                        <button type="button" className={secondaryButton} onClick={closeKeyModal} disabled={isSavingKeys}>Cancel</button>
                        <button type="button" className={primaryButton} onClick={() => void handleSaveKey(provider)} disabled={isSavingKeys || !draft.trim()}>
                            {isSavingKeys ? 'Saving…' : 'Save key'}
                        </button>
                    </div>
                </>
            );
        }

        const { editingId } = keyModal;
        return (
            <>
                {backButton}
                <p className="text-xs leading-relaxed es-general-secondary-text">
                    Connect any service that works like the OpenAI API, such as a company gateway or a model server you run. Works for chats and summaries, not speech-to-text.
                </p>
                <div className="mt-4 grid gap-3">
                    <label className="text-xs es-general-secondary-text">
                        Name
                        <input className={`${inputClass} mt-1`} value={customProviderDraft.label} placeholder="Team gateway" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, label: event.target.value }))} />
                    </label>
                    <label className="text-xs es-general-secondary-text">
                        API address
                        <input className={`${inputClass} mt-1`} value={customProviderDraft.endpoint} placeholder="https://api.example.com/v1" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, endpoint: event.target.value }))} />
                    </label>
                    <label className="text-xs es-general-secondary-text">
                        API key {editingId ? <span>(leave blank to keep the saved key)</span> : null}
                        <input className={`${inputClass} mt-1`} type="password" autoComplete="new-password" value={customProviderDraft.apiKey} placeholder="API key" onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, apiKey: event.target.value }))} />
                    </label>
                    <label className="text-xs es-general-secondary-text">
                        Model IDs, one per line
                        <textarea className="mt-1 min-h-[92px] w-full rounded-xl border es-global-outline bg-transparent px-3 py-2 text-sm es-general-text placeholder:text-stone-500" value={customProviderDraft.models.join('\n')} placeholder={'my-model\nmy-other-model'} onChange={(event) => setCustomProviderDraft((previous) => ({ ...previous, models: event.target.value.split(/\r?\n/).map((model) => model.trim()).filter(Boolean) }))} />
                    </label>
                </div>
                {apiKeySaveMessage ? <div className="mt-2 text-xs text-amber-600">{apiKeySaveMessage}</div> : null}
                <div className="mt-5 flex justify-end gap-2">
                    <button type="button" className={secondaryButton} onClick={closeKeyModal}>Cancel</button>
                    <button
                        type="button"
                        className={primaryButton}
                        onClick={() => void handleSaveCustomProvider(editingId)}
                        disabled={isSavingKeys || !customProviderDraft.label.trim() || !customProviderDraft.endpoint.trim() || !customProviderDraft.models.length || (!editingId && !customProviderDraft.apiKey.trim())}
                    >
                        {editingId ? 'Save changes' : 'Add provider'}
                    </button>
                </div>
            </>
        );
    };

    const keyModalTitle = !keyModal
        ? undefined
        : keyModal.step === 'choose'
            ? 'Add a provider'
            : keyModal.step === 'key'
                ? `${hasKey(keyModal.provider) ? 'Replace' : 'Add'} ${PROVIDER_LABELS[keyModal.provider]} key`
                : keyModal.editingId ? 'Edit custom provider' : 'Add a custom provider';

    const addProviderButton = (
        <button
            type="button"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border es-global-outline px-3 text-sm font-semibold es-general-item-hover es-general-text"
            onClick={() => setKeyModal({ step: 'choose' })}
        >
            <Plus size={14} /> Add provider
        </button>
    );

    return (
        <SettingsPage
            title="API Keys"
            description="Your own keys for the workflows you set to Cloud. They are encrypted and stay on this Mac."
            headerAction={addProviderButton}
        >
            <SettingsSection>
            {configuredProviders.map(renderKeyRow)}
            {customProviders.map(renderCustomRow)}
            {!configuredProviders.length && !customProviders.length ? (
                <SettingsRow title="No API keys yet" description="Add a key so workflows set to Cloud can run.">
                    <button type="button" className={primaryButton} onClick={() => setKeyModal({ step: 'choose' })}>Add provider</button>
                </SettingsRow>
            ) : null}
            {hasAnySavedKey ? (
                <SettingsRow title="Remove all keys" description="Delete every API key saved on this Mac.">
                    <button
                        type="button"
                        className="h-9 rounded-full border border-red-500/40 px-4 text-sm font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-60"
                        onClick={() => setPendingRemoval({ kind: 'all' })}
                        disabled={isSavingKeys}
                    >
                        Remove all
                    </button>
                </SettingsRow>
            ) : null}
            {apiKeySaveMessage && !keyModal ? (
                <div className="pb-2 text-xs es-general-secondary-text" role="status">{apiKeySaveMessage}</div>
            ) : null}
            </SettingsSection>

            <Modal open={keyModal !== null} onClose={closeKeyModal} title={keyModalTitle} className={keyModal?.step === 'choose' ? 'max-w-2xl' : 'max-w-lg'}>
                {renderKeyModalBody()}
            </Modal>

            <Modal
                open={pendingRemoval !== null}
                onClose={() => { if (!isSavingKeys) setPendingRemoval(null); }}
                title={pendingRemoval?.kind === 'all'
                    ? 'Remove all saved keys?'
                    : pendingRemoval?.kind === 'custom'
                        ? `Remove ${pendingRemoval.label}?`
                        : `Remove ${pendingRemoval?.label || ''} key?`}
            >
                <p className="text-sm leading-relaxed es-general-secondary-text">
                    {pendingRemoval?.kind === 'all'
                        ? 'Every API key saved on this Mac will be deleted, including keys for custom providers. Workflows set to Cloud stop working until you add a key again.'
                        : pendingRemoval?.kind === 'custom'
                            ? 'The provider, its saved key, and its model list will be deleted from this Mac.'
                            : 'The key will be deleted from this Mac. Workflows that use this provider stop working until you add a key again.'}
                </p>
                <div className="mt-5 flex justify-end gap-2">
                    <button type="button" className={secondaryButton} onClick={() => setPendingRemoval(null)} disabled={isSavingKeys}>
                        Cancel
                    </button>
                    <button type="button" className="h-9 rounded-full bg-red-500 px-4 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-60" onClick={() => void confirmPendingRemoval()} disabled={isSavingKeys}>
                        {pendingRemoval?.kind === 'all' ? 'Remove all keys' : 'Remove'}
                    </button>
                </div>
            </Modal>

        </SettingsPage>
    );
}
