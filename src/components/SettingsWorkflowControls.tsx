import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Cloud, Laptop, Lock, Pencil } from 'lucide-react';
import type { AuthState, ProcessingLocation, UiSettings, UsageSummary } from '../types';
import { SettingsRow, SettingsSection } from './SettingsLayout';
import { getProviderLabel } from './SettingsModelControls';
import { ipcRenderer } from '../electronBridge';

const DEFAULT_SHORTCUTS: NonNullable<UiSettings['shortcuts']> = {
    dictationHoldPreset: 'fn_hold',
    dictationHandsFreePreset: 'fn_space_toggle',
    quickNotePreset: 'ctrl_n',
    recordModePreset: 'ctrl_r',
};

const FALLBACK_CATALOG = {
    dictationHold: [
        { id: 'fn_hold', label: 'Fn/Globe hold', description: 'Hold Fn/Globe to talk, release to stop.' },
        { id: 'disabled', label: 'Disabled', description: 'Turn off hold-to-talk trigger.' },
    ],
    dictationHandsFree: [
        { id: 'fn_space_toggle', label: 'Fn+Space toggle', description: 'Press Fn+Space to start and press Fn to stop.' },
        { id: 'ctrl_space_toggle', label: 'Control+Space toggle', description: 'Press Control+Space to start and press again to stop.' },
        { id: 'cmd_ctrl_e_toggle', label: 'Command+Control+E toggle', description: 'Press Command+Control+E to start and press again to stop.' },
    ],
    quickNote: [
        { id: 'ctrl_n', label: 'Control+N', description: 'Capture quick note dictation.' },
        { id: 'fn_n_toggle', label: 'Fn/Globe + N', description: 'Press Fn/Globe + N to start a quick note, and press Fn to stop.' },
        { id: 'cmd_ctrl_n', label: 'Command+Control+N', description: 'Capture quick note dictation.' },
        { id: 'cmd_shift_n', label: 'Command+Shift+N', description: 'Capture quick note dictation.' },
        { id: 'opt_cmd_n', label: 'Option+Command+N', description: 'Capture quick note dictation.' },
    ],
    recordMode: [
        { id: 'ctrl_r', label: 'Control+R', description: 'Start or stop a meeting recording.' },
        { id: 'fn_r_toggle', label: 'Fn/Globe + R', description: 'Press Fn/Globe + R to start record mode, and press Fn to stop.' },
        { id: 'cmd_ctrl_r', label: 'Command+Control+R', description: 'Start or stop a meeting recording.' },
        { id: 'cmd_shift_r', label: 'Command+Shift+R', description: 'Start or stop a meeting recording.' },
        { id: 'opt_cmd_r', label: 'Option+Command+R', description: 'Start or stop a meeting recording.' },
    ],
};

type ShortcutCatalogEntry = {
    id: string;
    label: string;
    description: string;
};

type ShortcutCatalog = {
    dictationHold: ShortcutCatalogEntry[];
    dictationHandsFree: ShortcutCatalogEntry[];
    quickNote: ShortcutCatalogEntry[];
    recordMode: ShortcutCatalogEntry[];
};

type ShortcutCatalogKey = keyof ShortcutCatalog;
type ShortcutSettingKey = keyof NonNullable<UiSettings['shortcuts']>;
type ShortcutRuntimeKey = 'dictationHold' | 'dictationHandsFree' | 'quickNote' | 'recordMode';
export type ProcessingFeature = keyof UiSettings['processingModes'];

export function resolveShortcutCatalog(runtime: any): ShortcutCatalog {
    const catalog = runtime?.catalog;
    return {
        dictationHold: Array.isArray(catalog?.dictationHold) && catalog.dictationHold.length ? catalog.dictationHold : FALLBACK_CATALOG.dictationHold,
        dictationHandsFree: Array.isArray(catalog?.dictationHandsFree) && catalog.dictationHandsFree.length ? catalog.dictationHandsFree : FALLBACK_CATALOG.dictationHandsFree,
        quickNote: Array.isArray(catalog?.quickNote) && catalog.quickNote.length ? catalog.quickNote : FALLBACK_CATALOG.quickNote,
        recordMode: Array.isArray(catalog?.recordMode) && catalog.recordMode.length ? catalog.recordMode : FALLBACK_CATALOG.recordMode,
    };
}

function getOptionDescription(options: ShortcutCatalogEntry[], id: string): string {
    const match = options.find((entry) => entry.id === id);
    return match?.description || '';
}

function formatSecondsAsHoursMinutes(seconds: number) {
    const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
    const totalMinutes = Math.floor(safeSeconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function usageLabel(usage: UsageSummary | null, quota: 'stt' | 'ai') {
    if (!usage) return '';
    if (quota === 'stt') {
        const remaining = Math.max(0, Number(usage.stt.limit || 0) - Number(usage.stt.used || 0));
        return `${formatSecondsAsHoursMinutes(remaining)} cloud transcription remaining`;
    }
    const remaining = Math.max(0, Number(usage.aiActions.limit || 0) - Number(usage.aiActions.used || 0));
    return `${remaining.toLocaleString()} Cloud AI actions remaining`;
}

function isQuotaExhausted(usage: UsageSummary | null, quota: 'stt' | 'ai') {
    if (!usage) return false;
    const bucket = quota === 'stt' ? usage.stt : usage.aiActions;
    const remaining = Number(bucket.limit || 0) - Number(bucket.used || 0);
    // Under a minute of transcription renders as "0h 00m", so treat it as empty too.
    return quota === 'stt' ? remaining < 60 : remaining <= 0;
}

function hasByokKey(settings: UiSettings, provider: string): boolean {
    const keys = settings.aiEngine?.apiKeys || {};
    return keys[provider as keyof typeof keys]?.present === true;
}

function normalizeSttByokProvider(settings: UiSettings): keyof UiSettings['aiEngine']['apiKeys'] {
    const provider = settings.aiEngine?.sttProvider;
    return provider === 'openai' || provider === 'groq' ? provider : 'deepgram';
}

export interface ShortcutSelectRowProps {
    settings: UiSettings;
    shortcutsRuntime: any;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    title: string;
    catalogKey: ShortcutCatalogKey;
    settingKey: ShortcutSettingKey;
    runtimeKey: ShortcutRuntimeKey;
}

const KEY_DISPLAY: Record<string, string> = {
    fn: 'fn',
    'fn/globe': 'fn',
    globe: 'fn',
    control: '⌃ Ctrl',
    ctrl: '⌃ Ctrl',
    command: '⌘ Cmd',
    cmd: '⌘ Cmd',
    cmdorctrl: '⌘ Cmd',
    commandorcontrol: '⌘ Cmd',
    option: '⌥ Option',
    opt: '⌥ Option',
    alt: '⌥ Option',
    shift: '⇧ Shift',
    space: 'Space',
    enter: '↩ Return',
    return: '↩ Return',
    tab: '⇥ Tab',
    escape: 'Esc',
    esc: 'Esc',
};

/** Turns a preset label or accelerator ("Command+Control+E toggle", "Fn/Globe hold") into keycap labels. */
export function shortcutLabelToKeys(label: string): string[] {
    const cleaned = String(label || '')
        .replace(/\s+(toggle|hold)\s*$/i, '')
        .trim();
    if (!cleaned || /^(disabled|unavailable|unknown)$/i.test(cleaned)) return [];
    return cleaned
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => KEY_DISPLAY[part.toLowerCase()] || (part.length === 1 ? part.toUpperCase() : part));
}

export function Keycap({ children, size = 'md' }: { children: React.ReactNode; size?: 'sm' | 'md' }) {
    const sizeClass = size === 'sm' ? 'h-6 min-w-[24px] px-1.5 text-xs' : 'h-8 min-w-[32px] px-2.5 text-sm';
    return (
        <kbd
            className={`inline-flex items-center justify-center rounded-md border font-sans font-medium leading-none whitespace-nowrap es-general-text ${sizeClass}`}
            style={{
                backgroundColor: 'color-mix(in srgb, var(--global-outlines) 28%, var(--general-background))',
                borderColor: 'color-mix(in srgb, var(--global-outlines) 85%, transparent)',
                boxShadow: '0 1px 0 color-mix(in srgb, var(--global-outlines) 90%, transparent)',
            }}
        >
            {children}
        </kbd>
    );
}

export function ShortcutKeys({ label, size = 'md' }: { label: string; size?: 'sm' | 'md' }) {
    const keys = shortcutLabelToKeys(label);
    if (!keys.length) {
        return <span className="text-sm es-general-secondary-text">{label || 'Not set'}</span>;
    }
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            {keys.map((key, index) => (
                <Keycap key={`${key}-${index}`} size={size}>{key}</Keycap>
            ))}
        </span>
    );
}

const SHORTCUT_BOX_STYLE: React.CSSProperties = {
    backgroundColor: 'var(--input-background)',
    borderColor: 'var(--input-border)',
};

function ShortcutPicker({
    ariaLabel,
    options,
    value,
    onChange,
}: {
    ariaLabel: string;
    options: ShortcutCatalogEntry[];
    value: string;
    onChange: (id: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const selected = options.find((option) => option.id === value);

    useEffect(() => {
        if (!open) return undefined;
        const handlePointer = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    return (
        <div ref={containerRef} className="relative">
            <button
                type="button"
                aria-label={ariaLabel}
                aria-haspopup="listbox"
                aria-expanded={open}
                className="group flex h-12 w-full min-w-[300px] items-center justify-between gap-3 rounded-xl border pl-2 pr-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--global-selected-outlines)]"
                style={SHORTCUT_BOX_STYLE}
                onClick={() => setOpen((current) => !current)}
            >
                <ShortcutKeys label={selected?.label || value} />
                <Pencil className="h-4 w-4 shrink-0 es-general-secondary-text transition-opacity group-hover:opacity-100 opacity-70" />
            </button>
            {open ? (
                <div
                    role="listbox"
                    aria-label={ariaLabel}
                    className="absolute right-0 top-full z-30 mt-2 w-full min-w-[300px] overflow-hidden rounded-xl border p-1 shadow-lg"
                    style={SHORTCUT_BOX_STYLE}
                >
                    {options.map((option) => {
                        const isSelected = option.id === value;
                        return (
                            <button
                                key={option.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left es-general-item-hover ${isSelected ? 'es-general-selected-item' : ''}`}
                                onClick={() => {
                                    setOpen(false);
                                    if (!isSelected) onChange(option.id);
                                }}
                            >
                                <span className="min-w-0 space-y-1">
                                    <ShortcutKeys label={option.label} size="sm" />
                                    {option.description ? (
                                        <span className="block text-xs leading-snug es-general-secondary-text">{option.description}</span>
                                    ) : null}
                                </span>
                                {isSelected ? <Check className="h-4 w-4 shrink-0 es-general-text" /> : null}
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}

export function ShortcutSelectRow({
    settings,
    shortcutsRuntime,
    updateSettings,
    title,
    catalogKey,
    settingKey,
    runtimeKey,
}: ShortcutSelectRowProps) {
    const catalog = resolveShortcutCatalog(shortcutsRuntime);
    const shortcuts = settings.shortcuts || DEFAULT_SHORTCUTS;
    const options = catalog[catalogKey];
    const active = shortcutsRuntime?.active || {};
    const activeDisplay = String(active?.[runtimeKey]?.display || '');
    const fallbackActive = Boolean(active?.[runtimeKey]?.fallbackActive);
    const unavailable = activeDisplay === 'Unavailable';

    return (
        <SettingsRow
            title={title}
            description={getOptionDescription(options, shortcuts[settingKey])}
            align="start"
        >
            <div className="space-y-2">
                <ShortcutPicker
                    ariaLabel={`${title} shortcut`}
                    options={options}
                    value={shortcuts[settingKey]}
                    onChange={(id) => {
                        void updateSettings({
                            shortcuts: {
                                ...shortcuts,
                                [settingKey]: id,
                            },
                        });
                    }}
                />
                {fallbackActive && activeDisplay ? (
                    <p className="flex items-center gap-1.5 text-xs es-general-secondary-text">
                        Using fallback <ShortcutKeys label={activeDisplay} size="sm" />
                    </p>
                ) : null}
                {unavailable ? (
                    <p className="text-xs text-amber-600">This shortcut is currently unavailable.</p>
                ) : null}
            </div>
        </SettingsRow>
    );
}

export function PasteLastTranscriptionRow({ shortcutsRuntime }: { shortcutsRuntime: any }) {
    const active = shortcutsRuntime?.active || {};
    return (
        <SettingsRow
            title="Paste last transcription"
            description="Paste your most recent dictation again without replacing the contents of your normal system clipboard."
        >
            <div
                className="flex h-12 min-w-[300px] items-center rounded-xl border pl-2 pr-3"
                style={SHORTCUT_BOX_STYLE}
                aria-label="Paste last transcription shortcut"
            >
                <ShortcutKeys label={String(active?.pasteLastTranscription?.display || 'Cmd+Ctrl+V')} />
            </div>
        </SettingsRow>
    );
}

export function ShortcutRuntimeStatusSection({
    shortcutsRuntime,
    isRuntimeLoading,
    refreshRuntime,
}: {
    shortcutsRuntime: any;
    isRuntimeLoading: boolean;
    refreshRuntime: () => Promise<void>;
}) {
    const warnings: string[] = Array.isArray(shortcutsRuntime?.warnings) ? shortcutsRuntime.warnings : [];
    const runtimeError = shortcutsRuntime?.status === 'error'
        ? String(shortcutsRuntime?.message || 'Shortcuts runtime is unavailable.')
        : '';
    const capability = shortcutsRuntime?.capability || {};
    const needsInputMonitoring = Boolean(capability?.fnListenerEnabled && capability?.inputMonitoring?.status === 'denied');
    const inputMonitoringHost = String(capability?.inputMonitoring?.hostApp || 'Escribolt');

    return (
        <SettingsSection title="Shortcut Status">
            {runtimeError ? (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs es-general-text">
                    {runtimeError}
                </div>
            ) : null}
            {warnings.map((warning, index) => (
                <div key={`shortcut-warning-${index}`} className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs es-general-text">
                    {warning}
                </div>
            ))}
            <SettingsRow
                title="Fn/Globe listener"
                description={needsInputMonitoring
                    ? `macOS needs Accessibility turned on for ${inputMonitoringHost} before fn shortcuts can work.`
                    : 'Fn/Globe shortcuts need macOS Accessibility permission.'}
            >
                {needsInputMonitoring ? (
                    <button
                        type="button"
                        className="h-8 rounded-full px-3 text-xs font-semibold text-white"
                        style={{ backgroundColor: '#4CAE6B' }}
                        onClick={() => { void ipcRenderer.invoke('accessibility:open-settings'); }}
                    >
                        Open Accessibility
                    </button>
                ) : (
                    <div className="text-xs es-general-secondary-text">
                        {capability?.fnListenerSupported
                            ? (capability?.fnListenerEnabled
                                ? (capability?.fnListenerAvailable ? 'Enabled' : `Unavailable (${String(capability?.fnListenerReason || 'unknown reason')})`)
                                : 'Disabled for this preset')
                            : 'Not supported on this platform'}
                    </div>
                )}
            </SettingsRow>
            <div className="pt-1">
                <button
                    type="button"
                    className="h-8 rounded-full px-3 text-xs font-semibold border es-global-outline es-general-item-hover es-general-text"
                    onClick={() => { void refreshRuntime(); }}
                    disabled={isRuntimeLoading}
                >
                    {isRuntimeLoading ? 'Refreshing...' : 'Refresh status'}
                </button>
            </div>
        </SettingsSection>
    );
}

export function useProcessingSettings({
    settings,
    authState,
    updateSettings,
}: {
    settings: UiSettings;
    authState: AuthState;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}) {
    const [usage, setUsage] = useState<UsageSummary | null>(null);
    const [message, setMessage] = useState('');
    const [transientProcessingModes, setTransientProcessingModes] = useState<Partial<Record<ProcessingFeature, ProcessingLocation>>>({});

    const fetchUsage = useCallback(async () => {
        if (!authState.isLoggedIn || !authState.accessToken) {
            setUsage(null);
            return;
        }
        try {
            const result = await ipcRenderer.invoke('fetch-usage-summary');
            if (result && !result.error) {
                setUsage(result);
            }
        } catch (_error) {
            setUsage(null);
        }
    }, [authState.isLoggedIn, authState.accessToken]);

    useEffect(() => {
        void fetchUsage();
    }, [fetchUsage]);

    const byokProviderFor = (feature: ProcessingFeature): string => (
        feature === 'dictation' || feature === 'meetingTranscription'
            ? String(normalizeSttByokProvider(settings))
            : feature === 'summaries'
                ? settings.aiEngine?.summaryProvider || ''
                : settings.aiEngine?.llmProvider || ''
    );

    /**
     * Cloud needs a cloud provider (AI Engine): your own key for this workflow, or Escribolt PRO.
     * Without one ('local' mode), a signed-in user's Cloud choice switches the provider to PRO.
     */
    const canUseCloudProcessing = (feature: ProcessingFeature) => {
        if (settings.mode === 'byok') return hasByokKey(settings, byokProviderFor(feature));
        return authState.isLoggedIn === true;
    };

    const hasAnyOwnKey = () => Object.entries(settings.aiEngine?.apiKeys || {}).some(([provider, meta]: [string, any]) => (
        provider === 'custom'
            ? Object.values(meta || {}).some((entry: any) => entry?.present === true)
            : meta?.present === true
    ));

    const selectProcessingLocation = async (feature: ProcessingFeature, location: ProcessingLocation) => {
        if (location === 'cloud' && !canUseCloudProcessing(feature)) {
            // With your own keys, Cloud is still saved: the row says it runs on this Mac until the key is added.
            if (settings.mode === 'byok' || hasAnyOwnKey()) {
                await applyProcessingLocation(feature, location);
                setMessage(settings.mode === 'byok'
                    ? `Add a ${getProviderLabel(settings, byokProviderFor(feature))} key in AI Engine to use the cloud.`
                    : 'Choose “Your API keys” as the cloud provider in AI Engine to use the cloud.');
                return;
            }
            setMessage('Sign in or add your own API key to use the cloud.');
            ipcRenderer.send('open-login-flow');
            setTransientProcessingModes((prev) => ({ ...prev, [feature]: 'cloud' }));
            setTimeout(() => {
                setTransientProcessingModes((prev) => {
                    const next = { ...prev };
                    delete next[feature];
                    return next;
                });
            }, 600);
            return;
        }

        await applyProcessingLocation(feature, location);
    };

    const applyProcessingLocation = async (feature: ProcessingFeature, location: ProcessingLocation) => {
        setMessage('');
        await updateSettings({
            // Picking Cloud with no cloud provider yet means Escribolt PRO for a signed-in user.
            ...(location === 'cloud' && settings.mode === 'local' && authState.isLoggedIn ? { mode: 'pro' } : {}),
            processingModes: {
                [feature]: location,
            },
        });
        if (location === 'cloud') {
            void fetchUsage();
        }
    };

    const selectedProcessingLocation = (feature: ProcessingFeature) => {
        const transientLocation = transientProcessingModes[feature];
        if (transientLocation) return transientLocation;
        return settings.processingModes[feature] === 'cloud' ? 'cloud' : 'local';
    };

    /** Which provider or key a workflow's Cloud option uses, or what is missing; undefined means your Escribolt plan. */
    const cloudSource = (feature: ProcessingFeature): string | undefined => {
        if (settings.mode === 'local') {
            if (authState.isLoggedIn) return 'Uses Escribolt PRO.';
            return hasAnyOwnKey() ? 'Choose “Your API keys” in AI Engine to use the cloud.' : undefined;
        }
        if (settings.mode !== 'byok') return undefined;
        const provider = byokProviderFor(feature);
        if (!provider) return undefined;
        const label = getProviderLabel(settings, provider);
        return hasByokKey(settings, provider) ? `Uses your ${label} key.` : `Add a ${label} key in AI Engine to use the cloud.`;
    };

    const quotaFor = (feature: ProcessingFeature): 'stt' | 'ai' => (
        feature === 'dictation' || feature === 'meetingTranscription' ? 'stt' : 'ai'
    );
    /** Plan usage for Escribolt PRO ("12 of 60 minutes used"), or undefined. */
    const usageText = (feature: ProcessingFeature): string | undefined => usageLabel(usage, quotaFor(feature)) || undefined;
    const isUsageExhausted = (feature: ProcessingFeature) => Boolean(usageText(feature)) && isQuotaExhausted(usage, quotaFor(feature));

    return {
        usage,
        message,
        canUseCloudProcessing,
        cloudSource,
        usageText,
        isUsageExhausted,
        selectedProcessingLocation,
        selectProcessingLocation,
    };
}

/**
 * A workflow page's one line about where it runs ("Runs in the cloud. Uses your Deepgram key.").
 * Where it runs and which model it uses are chosen in AI Engine; this only reports and links there.
 */
export function WorkflowLocationSummaryRow({
    feature,
    processing,
    onThisMacDescription,
    localStatus,
    onOpenAiEngine,
}: {
    feature: ProcessingFeature;
    processing: ReturnType<typeof useProcessingSettings>;
    onThisMacDescription: string;
    /** Extra line when it runs on this Mac, such as the on-device engine status. */
    localStatus?: React.ReactNode;
    onOpenAiEngine?: () => void;
}) {
    const location = processing.selectedProcessingLocation(feature);
    const cloudUnavailable = location === 'cloud' && !processing.canUseCloudProcessing(feature);
    const inCloud = location === 'cloud' && !cloudUnavailable;
    const title = inCloud ? 'Runs in the cloud' : 'Runs on this Mac';
    const usageWarning = inCloud && !processing.cloudSource(feature) && processing.isUsageExhausted(feature);
    const description = inCloud
        ? (processing.cloudSource(feature) || processing.usageText(feature) || 'Uses your Escribolt plan.')
        : cloudUnavailable
            ? `Set to Cloud, but runs on this Mac for now. ${processing.cloudSource(feature) || 'Choose a cloud provider in AI Engine.'}`
            : onThisMacDescription;
    return (
        <SettingsRow
            title={title}
            description={(
                <>
                    <span className={cloudUnavailable ? 'text-amber-600' : usageWarning ? 'es-danger-text' : undefined}>{description}</span>
                    {!inCloud && localStatus ? <span className="mt-1 block">{localStatus}</span> : null}
                </>
            )}
        >
            <div className="flex items-center justify-end gap-3">
                <span className="inline-flex items-center gap-1 rounded-full es-surface px-2 py-0.5 text-[11px] font-medium es-general-text">
                    {inCloud ? <Cloud size={11} className="text-sky-500" /> : <Laptop size={11} />}
                    {inCloud ? 'Cloud' : 'On this Mac'}
                </span>
                {onOpenAiEngine ? (
                    <button
                        type="button"
                        className="h-9 rounded-full border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text"
                        onClick={onOpenAiEngine}
                    >
                        Change in AI Engine
                    </button>
                ) : null}
            </div>
        </SettingsRow>
    );
}

export function useStorageDefaultSettings({
    settings,
    authState,
    updateSettings,
}: {
    settings: UiSettings;
    authState: AuthState;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}) {
    const [message, setMessage] = useState('');
    const [transientCloudStorageActive, setTransientCloudStorageActive] = useState<boolean | null>(null);
    const isStorageLocalByDefault = settings.syncSettings?.strictPrivacyMode === true;
    const isCloudStorageDefaultActive = authState.isLoggedIn && !isStorageLocalByDefault;
    const isCloudStorageActive = transientCloudStorageActive !== null ? transientCloudStorageActive : isCloudStorageDefaultActive;

    const selectStorageDefault = async (targetStorage: 'local' | 'cloud') => {
        if (targetStorage === 'cloud' && !authState.isLoggedIn) {
            setMessage('Sign in to use cloud library storage.');
            ipcRenderer.send('open-login-flow');
            setTransientCloudStorageActive(true);
            setTimeout(() => {
                setTransientCloudStorageActive(null);
            }, 600);
            return;
        }

        setMessage('');
        // Only where new library items are stored; where workflows run is chosen in AI Engine.
        await updateSettings({
            syncSettings: {
                ...(settings.syncSettings || {}),
                strictPrivacyMode: targetStorage === 'local',
            },
        });
    };

    return {
        message,
        isCloudStorageActive,
        selectStorageDefault,
    };
}

export function StorageDefaultRow({
    title,
    description,
    authState,
    isCloudStorageActive,
    onSelect,
}: {
    title: string;
    description: string;
    authState: AuthState;
    isCloudStorageActive: boolean;
    onSelect: (targetStorage: 'local' | 'cloud') => Promise<void>;
}) {
    return (
        <SettingsRow
            title={title}
            description={description}
        >
            <div className="inline-flex items-center rounded-full es-surface p-1">
                <button
                    type="button"
                    className={`h-8 rounded-full px-3 inline-flex items-center gap-1.5 text-xs font-semibold transition-all duration-300 ease-in-out ${!isCloudStorageActive ? 'text-white shadow-sm' : 'es-general-item-hover es-general-text'}`}
                    onClick={() => { void onSelect('local'); }}
                    aria-label="Save new content to device storage by default"
                    style={{ backgroundColor: !isCloudStorageActive ? '#4CAE6B' : 'transparent' }}
                >
                    <Lock size={13} />
                    <span>Device-only storage</span>
                </button>
                <button
                    type="button"
                    className={`h-8 rounded-full px-3 inline-flex items-center gap-1.5 text-xs font-semibold transition-all duration-300 ease-in-out ${isCloudStorageActive ? 'text-white shadow-sm' : 'es-general-item-hover es-general-text'}`}
                    onClick={() => { void onSelect('cloud'); }}
                    aria-label={authState.isLoggedIn ? 'Save new content to cloud storage by default' : 'Sign in to use cloud storage'}
                    title={authState.isLoggedIn ? 'Cloud storage' : 'Sign in to use cloud storage'}
                    style={{ backgroundColor: isCloudStorageActive ? '#4CAE6B' : 'transparent' }}
                >
                    <Cloud size={13} className={!isCloudStorageActive ? 'text-sky-500' : ''} />
                    <span>Cloud storage</span>
                </button>
            </div>
        </SettingsRow>
    );
}
