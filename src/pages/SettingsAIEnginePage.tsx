import React from 'react';
import { Cloud, KeyRound, Laptop, Sparkles } from 'lucide-react';
import type { AppMode, AuthState, UiSettings } from '../types';
import { SpeechModelPicker, WorkflowModelPicker } from '../components/SettingsModelControls';
import { SettingsPage, SettingsSection, SettingsRow } from '../components/SettingsLayout';
import { SegmentedButton } from '../components/SpeechLanguageControls';
import { useProcessingSettings, type ProcessingFeature } from '../components/SettingsWorkflowControls';
import Modal from '../components/Modal';
import { localLlmShortLabel, localSttShortLabel } from '../utils/localModels';
import { ipcRenderer } from '../electronBridge';

export type SettingsTabTarget = 'apiKeys' | 'localModels';

export interface SettingsAIEnginePageProps {
    settings: UiSettings;
    authState: AuthState;
    proModelOptions: Array<{ id: string; label: string; helperText?: string }>;
    byokProviderCatalog?: Record<string, Array<{ id: string; label?: string }>>;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    /** Opens another Settings tab (API Keys, On-device models). */
    onOpenSettingsTab?: (tab: SettingsTabTarget) => void;
}

/** Who runs the workflows set to Cloud. Where each workflow runs, and with which model, is the Workflows table below. */
const CLOUD_PROVIDER_OPTIONS: Array<{ id: AppMode; label: string; icon: React.ReactNode; description: string }> = [
    { id: 'pro', label: 'Escribolt PRO', icon: <Sparkles size={13} />, description: 'Escribolt runs your Cloud workflows, using your plan.' },
    { id: 'byok', label: 'Your API keys', icon: <KeyRound size={13} />, description: 'Cloud workflows go straight to each provider, billed to your own keys.' },
];
const NO_CLOUD_PROVIDER_DESCRIPTION = 'Not set up yet, so everything runs on this Mac. Choose who runs the workflows you set to Cloud.';

/** The one place to choose, per workflow, where it runs and which cloud model it uses. */
const WORKFLOWS: Array<{ feature: ProcessingFeature; title: string; onThisMac: string }> = [
    { feature: 'dictation', title: 'Dictation', onThisMac: 'Private and works offline. Text appears when you stop talking.' },
    { feature: 'meetingTranscription', title: 'Meetings', onThisMac: 'Private and works offline. No speaker labels.' },
    { feature: 'aiActions', title: 'Chats', onThisMac: 'Private and works offline.' },
    { feature: 'summaries', title: 'Summaries', onThisMac: 'Private: your transcript stays on this Mac.' },
];

const secondaryButton = 'h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60';
const primaryButton = 'h-9 rounded-full bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50';

export default function SettingsAIEnginePage({
    settings,
    authState,
    proModelOptions,
    byokProviderCatalog = {},
    updateSettings,
    onOpenSettingsTab,
}: SettingsAIEnginePageProps) {
    const [modePickerMessage, setModePickerMessage] = React.useState('');
    const [showByokPermissionModal, setShowByokPermissionModal] = React.useState(false);
    const [isByokPermissionRequestInFlight, setIsByokPermissionRequestInFlight] = React.useState(false);
    const [byokPermissionError, setByokPermissionError] = React.useState('');

    const isByokMode = settings.mode === 'byok';
    const openApiKeys = onOpenSettingsTab ? () => onOpenSettingsTab('apiKeys') : undefined;
    const currentCloudOption = CLOUD_PROVIDER_OPTIONS.find((option) => option.id === settings.mode);
    const processing = useProcessingSettings({ settings, authState, updateSettings });

    const handleModeChange = async (nextMode: AppMode) => {
        setModePickerMessage('');
        if (nextMode === settings.mode) return;

        if (nextMode === 'pro' && !authState.isLoggedIn) {
            setModePickerMessage('Finish signing in in your browser to use Escribolt PRO.');
            ipcRenderer.send('open-login-flow');
            return;
        }

        if (nextMode === 'byok') {
            try {
                const secureStorageStatus = await ipcRenderer.invoke('byok:get-secure-storage-status');
                if (secureStorageStatus?.status === 'success' && secureStorageStatus.secureStoragePrimed) {
                    await updateSettings({ mode: 'byok' });
                    return;
                }
            } catch (_error) {
                // Fall through to the secure-storage explanation modal.
            }
            setByokPermissionError('');
            setShowByokPermissionModal(true);
            return;
        }

        await updateSettings({ mode: nextMode });
    };

    const confirmByokModeSwitch = async () => {
        if (isByokPermissionRequestInFlight) return;
        setIsByokPermissionRequestInFlight(true);
        setByokPermissionError('');
        try {
            const probeResult = await ipcRenderer.invoke('byok:prime-secure-storage');
            if (!probeResult || probeResult.status !== 'success') {
                setByokPermissionError(probeResult?.message || 'macOS did not allow access to the Keychain.');
                return;
            }
            await updateSettings({ mode: 'byok' });
            setShowByokPermissionModal(false);
        } catch (error: any) {
            setByokPermissionError(error?.message || 'Could not turn on your own API keys.');
        } finally {
            setIsByokPermissionRequestInFlight(false);
        }
    };

    const localModelLabel = localLlmShortLabel(settings.model);
    const localSpeechLabel = localSttShortLabel(settings.localSttModel);

    /** Where a workflow runs right now, and the description under its row. */
    const describeWorkflow = (workflow: typeof WORKFLOWS[number]) => {
        const { feature } = workflow;
        const location = processing.selectedProcessingLocation(feature);
        if (location === 'local') {
            return { location, runsInCloud: false, warning: false, description: workflow.onThisMac };
        }
        if (settings.mode === 'local' || !processing.canUseCloudProcessing(feature)) {
            const missing = processing.cloudSource(feature) || (settings.mode === 'local' ? 'Choose a cloud provider above.' : 'Sign in to use Escribolt PRO.');
            return { location, runsInCloud: false, warning: true, description: `Set to Cloud, but runs on this Mac for now. ${missing}` };
        }
        const source = processing.cloudSource(feature) || processing.usageText(feature) || 'Uses your Escribolt plan.';
        const shared = feature === 'meetingTranscription' && isByokMode ? ' Same speech model as Dictation.' : '';
        const warning = !processing.cloudSource(feature) && processing.isUsageExhausted(feature);
        return { location, runsInCloud: true, warning, description: `${source}${shared}` };
    };

    /**
     * The model shown left of a row's toggle. In the cloud it is a clickable pill that opens the
     * picker; on this Mac it is plain text. Cloud speech rows show the picker only with your own keys.
     */
    const renderModel = (feature: ProcessingFeature, runsInCloud: boolean) => {
        const isSpeech = feature === 'dictation' || feature === 'meetingTranscription';
        if (!runsInCloud) {
            const label = isSpeech ? localSpeechLabel : localModelLabel;
            if (!onOpenSettingsTab) return <span className="truncate text-sm es-general-secondary-text">{label}</span>;
            // The on-device model's name opens On-device models, where it is chosen.
            return (
                <button
                    type="button"
                    className="truncate rounded-full px-2 py-1 text-sm es-general-secondary-text es-general-item-hover hover:underline"
                    title="Change in On-device models"
                    onClick={() => onOpenSettingsTab('localModels')}
                >
                    {label}
                </button>
            );
        }
        if (isSpeech) {
            // With Escribolt PRO the speech model is fixed, so there is nothing to show. With your own keys,
            // Dictation and Meetings share one speech model, and both rows show the same picker.
            if (isByokMode) {
                return <SpeechModelPicker settings={settings} updateSettings={updateSettings} onOpenApiKeys={openApiKeys} />;
            }
            return null;
        }
        return (
            <WorkflowModelPicker
                kind={feature === 'aiActions' ? 'agent' : 'summary'}
                settings={settings}
                proModelOptions={proModelOptions}
                updateSettings={updateSettings}
                byokProviderCatalog={byokProviderCatalog}
                onOpenApiKeys={openApiKeys}
            />
        );
    };

    return (
        <div data-tour-id="settings-ai-engine">
            <SettingsPage
                title="AI Engine"
                description="Choose where each workflow runs, who runs the cloud ones, and which models they use."
            >
                <SettingsSection title="Cloud">
                    <SettingsRow title="Cloud provider" description={currentCloudOption?.description || NO_CLOUD_PROVIDER_DESCRIPTION}>
                        <div className="flex flex-col items-end gap-2">
                            <div className="inline-flex items-center rounded-full es-surface p-1" role="group" aria-label="Cloud provider">
                                {CLOUD_PROVIDER_OPTIONS.map((option) => (
                                    <SegmentedButton
                                        key={option.id}
                                        active={settings.mode === option.id}
                                        onClick={() => { void handleModeChange(option.id); }}
                                        icon={option.icon}
                                        label={option.label}
                                    />
                                ))}
                            </div>
                            {modePickerMessage ? (
                                <div className="max-w-[360px] text-right text-xs es-general-secondary-text" role="status">{modePickerMessage}</div>
                            ) : null}
                        </div>
                    </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Workflows">
                    {WORKFLOWS.map((workflow) => {
                        const state = describeWorkflow(workflow);
                        return (
                            <SettingsRow
                                key={workflow.feature}
                                title={workflow.title}
                                controlWidth="wide"
                                description={<span className={state.warning ? 'text-amber-600' : undefined}>{state.description}</span>}
                            >
                                {/* The toggle sits on the right edge (same width every row), the model just left of it. */}
                                <div className="flex w-[510px] max-w-full items-center justify-end gap-3" data-testid={`workflow-row-${workflow.feature}`}>
                                    <div className="flex min-w-0 flex-1 justify-end">
                                        {renderModel(workflow.feature, state.runsInCloud)}
                                    </div>
                                    <div className="inline-flex shrink-0 items-center rounded-full es-surface p-1" role="group" aria-label={`Where ${workflow.title} runs`}>
                                        <SegmentedButton
                                            active={state.location === 'local'}
                                            onClick={() => { void processing.selectProcessingLocation(workflow.feature, 'local'); }}
                                            icon={<Laptop size={13} />}
                                            label="On this Mac"
                                        />
                                        <SegmentedButton
                                            active={state.location === 'cloud'}
                                            onClick={() => { void processing.selectProcessingLocation(workflow.feature, 'cloud'); }}
                                            icon={<Cloud size={13} />}
                                            label="Cloud"
                                        />
                                    </div>
                                </div>
                            </SettingsRow>
                        );
                    })}
                    {processing.message ? (
                        <div className="pb-2 text-xs es-general-secondary-text" role="status">{processing.message}</div>
                    ) : null}
                </SettingsSection>


                <Modal
                    open={showByokPermissionModal}
                    onClose={() => {
                        if (isByokPermissionRequestInFlight) return;
                        setShowByokPermissionModal(false);
                        setByokPermissionError('');
                    }}
                    title="Allow Keychain access"
                >
                    <div className="space-y-2 text-sm leading-relaxed es-general-secondary-text">
                        <p>Your API keys are encrypted with the macOS Keychain (the entry is named “Chromium Safe Storage”).</p>
                        <p>macOS will ask to let Escribolt use that Keychain entry, so your keys can be used without ever being shown in the app. Choose <strong>Always Allow</strong> to avoid being asked again.</p>
                    </div>
                    {byokPermissionError ? (
                        <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs es-general-text" role="alert">{byokPermissionError}</div>
                    ) : null}
                    <div className="mt-5 flex justify-end gap-2">
                        <button
                            type="button"
                            className={secondaryButton}
                            onClick={() => { setShowByokPermissionModal(false); setByokPermissionError(''); }}
                            disabled={isByokPermissionRequestInFlight}
                        >
                            Cancel
                        </button>
                        <button type="button" className={primaryButton} onClick={() => { void confirmByokModeSwitch(); }} disabled={isByokPermissionRequestInFlight}>
                            {isByokPermissionRequestInFlight ? 'Waiting for macOS…' : 'Continue'}
                        </button>
                    </div>
                </Modal>
            </SettingsPage>
        </div>
    );
}
