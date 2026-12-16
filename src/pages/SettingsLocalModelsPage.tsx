import React from 'react';
import { ExternalLink, HardDrive } from 'lucide-react';
import type { UiSettings } from '../types';
import { SettingsPage, SettingsSection } from '../components/SettingsLayout';
import LocalModelTable from '../components/LocalModelTable';
import { ModelMemoryLine, ModelMemoryTotal, useModelMemory } from '../components/ModelMemory';
import Modal from '../components/Modal';
import { ipcRenderer, openExternal } from '../electronBridge';
import {
    formatModelBytes,
    isDownloading,
    notifyLocalModelsChanged,
    onLocalModelsChanged,
    type LocalModel,
    type LocalModelLeftover,
    type LocalModelsPayload,
} from '../utils/localModels';

export const MODEL_REQUEST_URL = 'https://escribolt.com/request-model';

const POLL_WHILE_DOWNLOADING_MS = 1000;

const smallButton = 'inline-flex h-7 items-center gap-1.5 rounded-full border es-global-outline px-2.5 text-xs font-medium es-general-item-hover es-general-text disabled:opacity-50';
const dangerButton = 'h-9 rounded-full bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50';
const cancelButton = 'h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60';

type Removable = Pick<LocalModelLeftover, 'id' | 'label' | 'shortLabel' | 'sizeOnDiskBytes'>;

export interface SettingsLocalModelsPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}

/**
 * Settings > On-device models: the speech and AI models used by workflows set to
 * On this Mac, compared side by side, with download / pick / remove.
 */
export default function SettingsLocalModelsPage({ settings, updateSettings }: SettingsLocalModelsPageProps) {
    const [payload, setPayload] = React.useState<LocalModelsPayload | null>(null);
    const [busyId, setBusyId] = React.useState<string | null>(null);
    const [message, setMessage] = React.useState('');
    const [pendingRemoval, setPendingRemoval] = React.useState<Removable | null>(null);
    const mounted = React.useRef(true);
    const memory = useModelMemory();

    const refresh = React.useCallback(async () => {
        try {
            const next = await ipcRenderer.invoke('local-models:list');
            if (mounted.current && next) setPayload(next as LocalModelsPayload);
        } catch (_error) {
            // Keep the last list; the next refresh may succeed.
        }
    }, []);

    React.useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    // The floating download widget can stop a download too.
    React.useEffect(() => onLocalModelsChanged(() => { void refresh(); }), [refresh]);

    // The selection and the language warning are part of the payload, so refresh when they change.
    React.useEffect(() => {
        void refresh();
    }, [refresh, settings.model, settings.localSttModel, settings.aiEngine?.sttStreamingProfile, settings.aiEngine?.sttNova3Language]);

    const anyDownloading = !!payload && [...payload.stt, ...payload.llm].some(isDownloading);
    React.useEffect(() => {
        if (!anyDownloading) return undefined;
        const timer = window.setInterval(() => { void refresh(); }, POLL_WHILE_DOWNLOADING_MS);
        return () => window.clearInterval(timer);
    }, [anyDownloading, refresh]);

    const run = async (id: string, action: () => Promise<any>) => {
        setBusyId(id);
        setMessage('');
        try {
            const result = await action();
            if (result && result.status === 'error') setMessage(result.message || 'Something went wrong.');
            return result;
        } catch (error: any) {
            setMessage(error?.message || 'Something went wrong.');
            return null;
        } finally {
            if (mounted.current) setBusyId(null);
            await refresh();
        }
    };

    const runAndNotify = async (id: string, action: () => Promise<any>) => {
        const result = await run(id, action);
        notifyLocalModelsChanged();
        return result;
    };

    const select = (model: LocalModel) => run(model.id, () => updateSettings(model.kind === 'llm' ? { model: model.id } : { localSttModel: model.id }));
    const download = (model: LocalModel) => runAndNotify(model.id, () => ipcRenderer.invoke('local-models:download', { id: model.id }));
    const cancelDownload = async (model: LocalModel) => {
        const result = await runAndNotify(model.id, () => ipcRenderer.invoke('local-models:cancel', { id: model.id }));
        if (result && result.status === 'success' && result.cancelled) setMessage(`Stopped downloading ${model.shortLabel}.`);
    };
    const confirmRemoval = async () => {
        const model = pendingRemoval;
        if (!model) return;
        const result = await runAndNotify(model.id, () => ipcRenderer.invoke('local-models:delete', { id: model.id }));
        if (result && result.status === 'success') {
            setMessage(`Removed ${model.shortLabel}. ${formatModelBytes(result.freedBytes)} freed.`);
        }
        setPendingRemoval(null);
    };

    const leftovers = payload?.leftovers || [];
    const usedBytes = payload
        ? [...payload.stt, ...payload.llm].reduce((sum, model) => sum + (model.sizeOnDiskBytes || 0), 0)
            + leftovers.reduce((sum, model) => sum + model.sizeOnDiskBytes, 0)
        : 0;

    const table = (kind: 'stt' | 'llm', label: string, columnHints: Record<string, string>) => (
        <div className="pt-3">
            <LocalModelTable
                label={label}
                columnHints={columnHints}
                models={payload ? payload[kind] : []}
                busyId={busyId}
                onSelect={(model) => { void select(model); }}
                onDownload={(model) => { void download(model); }}
                onRemove={(model) => setPendingRemoval(model)}
                onCancel={(model) => { void cancelDownload(model); }}
                renderMemory={(model) => (
                    <ModelMemoryLine
                        memory={memory}
                        kind={kind === 'stt' ? 'speech' : 'llm'}
                        modelId={model.id}
                        modelLabel={model.shortLabel}
                        onUnloadResult={(result) => {
                            if (result.status !== 'success') setMessage(result.message || `Couldn't unload ${model.shortLabel}. Try again.`);
                        }}
                    />
                )}
            />
        </div>
    );

    // The form lives on the website, so asking for a model needs no logic in the app.
    const requestModel = async () => {
        const result = await openExternal(MODEL_REQUEST_URL);
        if (result?.status === 'error') setMessage(`Couldn't open the browser. Visit ${MODEL_REQUEST_URL} to request a model.`);
    };

    return (
        <SettingsPage
            title="On-device models"
            description="The models behind workflows set to On this Mac in AI Engine. Each downloads once, then runs offline."
            headerAction={usedBytes > 0 || memory.status ? (
                <div className="flex items-center gap-4 pt-2">
                    {usedBytes > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-xs es-general-secondary-text">
                            <HardDrive size={13} /> {formatModelBytes(usedBytes)} on disk
                        </span>
                    ) : null}
                    <ModelMemoryTotal memory={memory} />
                </div>
            ) : null}
        >
            {!payload ? (
                <div className="text-sm es-general-secondary-text">Checking the models on this Mac…</div>
            ) : (
                <>
                    {payload.status === 'error' && payload.message ? (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs es-general-text" role="status">{payload.message}</div>
                    ) : null}
                    {message ? <div className="text-xs es-general-secondary-text" role="status">{message}</div> : null}

                    <SettingsSection title="Speech to text">
                        <p className="text-xs es-general-secondary-text">Transcribes Dictation and Meetings.</p>
                        {table('stt', 'Speech model', {
                            Speed: 'Measured on an M4 Mac with 16 GB, on 10–70 second dictations.',
                            'English errors': 'Word error rate on the Open ASR Leaderboard.',
                        })}
                    </SettingsSection>

                    <SettingsSection title="AI model">
                        <p className="text-xs es-general-secondary-text">Runs Chats and Summaries.</p>
                        {table('llm', 'AI model', {
                            Speed: 'Measured on an M4 Mac with 16 GB, writing a summary.',
                            Context: 'How much text it reads at once.',
                        })}
                        {leftovers.map((leftover) => (
                            <div key={leftover.id} className="mt-3 flex items-center justify-between gap-3 rounded-xl border es-global-outline px-4 py-2.5" data-testid={`leftover-${leftover.id}`}>
                                <span className="text-xs es-general-secondary-text">
                                    <span className="font-medium es-general-text">{leftover.label}</span> is no longer offered, and still takes {formatModelBytes(leftover.sizeOnDiskBytes)} on this Mac.
                                </span>
                                <button type="button" className={smallButton} disabled={busyId !== null} aria-label={`Remove ${leftover.label} from this Mac`} onClick={() => setPendingRemoval(leftover)}>
                                    Remove
                                </button>
                            </div>
                        ))}
                    </SettingsSection>

                    <div className="flex items-center justify-between gap-3 rounded-xl border es-global-outline px-4 py-3">
                        <span className="text-xs es-general-secondary-text">
                            Missing a model you need? Tell us, and the ones that run well ship in a later update.
                        </span>
                        <button
                            type="button"
                            className={`${smallButton} inline-flex shrink-0 items-center gap-1.5`}
                            onClick={() => { void requestModel(); }}
                        >
                            Request a model <ExternalLink size={12} />
                        </button>
                    </div>
                </>
            )}

            <Modal
                open={pendingRemoval !== null}
                onClose={() => { if (!busyId) setPendingRemoval(null); }}
                title={pendingRemoval ? `Remove ${pendingRemoval.label}?` : 'Remove model?'}
            >
                <p className="text-sm leading-relaxed es-general-secondary-text">
                    This deletes the model from this Mac and frees {formatModelBytes(pendingRemoval?.sizeOnDiskBytes)}.
                    {pendingRemoval && leftovers.some((leftover) => leftover.id === pendingRemoval.id) ? '' : ' You can download it again here at any time.'}
                </p>
                <div className="mt-5 flex justify-end gap-2">
                    <button type="button" className={cancelButton} disabled={busyId !== null} onClick={() => setPendingRemoval(null)}>Cancel</button>
                    <button type="button" className={dangerButton} disabled={busyId !== null} onClick={() => { void confirmRemoval(); }}>
                        {busyId ? 'Removing…' : 'Remove'}
                    </button>
                </div>
            </Modal>
        </SettingsPage>
    );
}
