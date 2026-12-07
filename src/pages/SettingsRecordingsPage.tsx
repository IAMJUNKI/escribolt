import React from 'react';
import { Lock } from 'lucide-react';
import type { AuthState, MeetingSpeakerLabels, RecordingSummaryStyle, UiSettings } from '../types';
import { SettingsPage, SettingsSection, SettingsRow, SettingsSwitch } from '../components/SettingsLayout';
import {
    ShortcutSelectRow,
    WorkflowLocationSummaryRow,
    useProcessingSettings,
} from '../components/SettingsWorkflowControls';
import Modal from '../components/Modal';
import { LocalSpeechStatusLine, useLocalSpeechStatus } from '../components/LocalSpeechStatus';
import { LanguageGrid, SearchField, SegmentedButton } from '../components/SpeechLanguageControls';
import { ChangeButton } from '../components/SettingsModelPicker';
import { findNova3MonolingualLanguageLabel } from '../utils/nova3Languages';
import { ipcRenderer, isElectronBridgeAvailable } from '../electronBridge';
import {
    RECORDING_SUMMARY_LANGUAGE_OPTIONS,
    normalizeRecordingSummaryLanguageCode,
} from '../utils/summaryLanguages';

const SUMMARY_INSTRUCTIONS_MAX_CHARS = 500;

const SUMMARY_STYLE_OPTIONS: { value: RecordingSummaryStyle; label: string; description: string }[] = [
    { value: 'concise', label: 'Concise', description: 'The main point and a handful of bullets, even for long meetings.' },
    { value: 'standard', label: 'Standard', description: 'Length follows the recording: short clips stay short, long meetings get full sections.' },
    { value: 'detailed', label: 'Detailed', description: 'Covers every topic, number, and example, with sub-bullets where they help.' },
];

export interface SettingsRecordingsPageProps {
    settings: UiSettings;
    authState: AuthState;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    shortcutsRuntime?: any;
    /** Opens Settings > AI Engine, where Cloud / On this Mac and models are chosen. */
    onOpenAiEngine?: () => void;
}

export default function SettingsRecordingsPage({
    settings,
    authState,
    updateSettings,
    shortcutsRuntime,
    onOpenAiEngine,
}: SettingsRecordingsPageProps) {
    const processing = useProcessingSettings({ settings, authState, updateSettings });
    const transcriptLocation = processing.selectedProcessingLocation('meetingTranscription');
    const localSpeech = useLocalSpeechStatus(transcriptLocation === 'local');
    const dictationUsesOneLanguage = settings.aiEngine.sttStreamingProfile === 'nova3-monolingual';
    const dictationLanguageLabel = findNova3MonolingualLanguageLabel(settings.aiEngine.sttNova3Language || 'en');
    const meetingsDetectLanguage = !dictationUsesOneLanguage || settings.aiEngine.meetingLanguageMode === 'auto';
    const capturesMic = (settings.recordingCaptureMode || 'system-only') === 'all-audio';
    const cloudTranscripts = transcriptLocation === 'cloud';
    const liveTranscript = cloudTranscripts && settings.meetingLiveTranscript === true;
    // On this Mac only You & Them can be told apart (no speaker detection locally).
    const speakerLabels: MeetingSpeakerLabels = !cloudTranscripts
        ? 'me-them'
        : (settings.meetingSpeakerLabels === 'me-them' ? 'me-them' : 'speakers');
    // Live Speaker 1, 2, 3 costs extra per minute: Founder, BYOK (own key) and the free trial get it.
    const liveSpeakerNumbersLocked = liveTranscript
        && settings.mode !== 'byok'
        && authState.isLoggedIn
        && authState.plan === 'standard';
    const speakerLabelsDescription = (() => {
        if (!capturesMic) return 'Capture your mic too so Escribolt can label you as You.';
        if (!cloudTranscripts) return 'On this Mac, your words are labelled You and everyone else Them. Speaker 1, 2, 3 needs cloud transcription.';
        if (speakerLabels === 'me-them') return 'Your words are labelled You and everyone else Them.';
        if (liveSpeakerNumbersLocked) return 'On your plan, live transcripts label You and Them. Turn off live transcript to get Speaker 1, 2, 3 after the meeting.';
        return 'Transcripts show You, Speaker 1, Speaker 2, and so on.';
    })();
    const recordingCaptureMode = settings.recordingCaptureMode || 'system-only';
    const recordingSummaryLanguage = normalizeRecordingSummaryLanguageCode(settings.recordingSummaryLanguage);
    const [isSummaryLanguagePickerOpen, setIsSummaryLanguagePickerOpen] = React.useState(false);
    const [summaryLanguageSearch, setSummaryLanguageSearch] = React.useState('');
    const summaryLanguageLabel = RECORDING_SUMMARY_LANGUAGE_OPTIONS.find((option) => option.code === recordingSummaryLanguage)?.label || recordingSummaryLanguage;
    const summaryStyle: RecordingSummaryStyle = SUMMARY_STYLE_OPTIONS.some((option) => option.value === settings.recordingSummaryStyle)
        ? settings.recordingSummaryStyle as RecordingSummaryStyle
        : 'standard';
    const savedSummaryInstructions = settings.recordingSummaryInstructions || '';
    const [summaryInstructionsDraft, setSummaryInstructionsDraft] = React.useState(savedSummaryInstructions);
    React.useEffect(() => {
        setSummaryInstructionsDraft(savedSummaryInstructions);
    }, [savedSummaryInstructions]);
    const saveSummaryInstructions = () => {
        const next = summaryInstructionsDraft.trim();
        if (next !== savedSummaryInstructions) {
            void updateSettings({ recordingSummaryInstructions: next });
        }
    };
    const closeSummaryLanguagePicker = () => {
        setIsSummaryLanguagePickerOpen(false);
        setSummaryLanguageSearch('');
    };
    const [meetingPromptModalOpen, setMeetingPromptModalOpen] = React.useState(false);
    const [meetingPromptPermissionMessage, setMeetingPromptPermissionMessage] = React.useState('');
    const [meetingPromptRequesting, setMeetingPromptRequesting] = React.useState(false);

    const disableMeetingPrompt = React.useCallback(async () => {
        setMeetingPromptModalOpen(false);
        setMeetingPromptPermissionMessage('');
        await updateSettings({
            meetingPromptEnabled: false,
            meetingPromptConsentGranted: false,
        });
    }, [updateSettings]);

    const requestMeetingPromptPermissions = React.useCallback(async () => {
        setMeetingPromptRequesting(true);
        setMeetingPromptPermissionMessage('');
        try {
            const result = isElectronBridgeAvailable()
                ? await ipcRenderer.invoke('meeting-prompt:request-permissions')
                : { canEnable: true, status: 'success' };

            if (result && result.canEnable === false) {
                setMeetingPromptPermissionMessage(
                    result.message || 'Meeting detection is unavailable on this Mac.',
                );
                return;
            }

            await updateSettings({
                meetingPromptConsentGranted: true,
                meetingPromptEnabled: true,
            });
            setMeetingPromptModalOpen(false);
        } catch (error) {
            setMeetingPromptPermissionMessage(
                error instanceof Error ? error.message : 'Unable to turn on meeting detection.',
            );
        } finally {
            setMeetingPromptRequesting(false);
        }
    }, [updateSettings]);

    const handleMeetingPromptToggle = React.useCallback(async (checked: boolean) => {
        if (!checked) {
            await disableMeetingPrompt();
            return;
        }
        setMeetingPromptPermissionMessage('');
        setMeetingPromptModalOpen(true);
    }, [disableMeetingPrompt]);

    return (
        <>
            <div data-tour-id="settings-recordings">
                <SettingsPage
                    title="Meetings"
                    description="Record calls and get a transcript with speakers and a summary."
                >
                <SettingsSection title="Where speech becomes text">
                    <WorkflowLocationSummaryRow
                        feature="meetingTranscription"
                        processing={processing}
                        onThisMacDescription="Private and works offline. No speaker labels."
                        localStatus={transcriptLocation === 'local' ? <LocalSpeechStatusLine {...localSpeech} /> : null}
                        onOpenAiEngine={onOpenAiEngine}
                    />
                </SettingsSection>

                <SettingsSection title="Language">
                    <SettingsRow
                        title="Meeting language"
                        description={dictationUsesOneLanguage
                            ? `Dictation uses ${dictationLanguageLabel}. Detect automatically if your meetings mix languages.`
                            : 'Dictation detects the language automatically, so meetings do too.'}
                    >
                        <div className="inline-flex items-center rounded-full es-surface p-1" role="group" aria-label="Meeting language">
                            <SegmentedButton
                                active={!meetingsDetectLanguage}
                                onClick={() => { void updateSettings({ aiEngine: { meetingLanguageMode: 'shared' } }); }}
                                icon={null}
                                label="Same as dictation"
                                disabled={!dictationUsesOneLanguage}
                            />
                            <SegmentedButton
                                active={meetingsDetectLanguage}
                                onClick={() => { void updateSettings({ aiEngine: { meetingLanguageMode: 'auto' } }); }}
                                icon={null}
                                label="Detect automatically"
                                disabled={!dictationUsesOneLanguage}
                            />
                        </div>
                    </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Recording">
                    <SettingsRow title="Show meeting recording prompt" description="Show a small prompt when a call starts in Zoom, Microsoft Teams, your browser, or another call app.">
                        <SettingsSwitch
                            checked={settings.meetingPromptEnabled === true}
                            onChange={(checked) => { void handleMeetingPromptToggle(checked); }}
                            ariaLabel="Show meeting recording prompt"
                        />
                    </SettingsRow>
                    <SettingsRow title="Capture" description="Include your microphone so Escribolt can tell your voice apart and label it You.">
                        <div className="inline-flex rounded-full es-surface p-1">
                            {([
                                {
                                    key: 'system-only',
                                    title: 'Call audio',
                                },
                                {
                                    key: 'all-audio',
                                    title: 'Call audio and my mic',
                                },
                            ] as const).map((option) => {
                                const selected = recordingCaptureMode === option.key;
                                return (
                                    <button
                                        key={`recording-capture-option-${option.key}`}
                                        type="button"
                                        className={`h-8 min-w-[112px] rounded-full px-3 text-sm font-medium transition-colors ${selected ? 'es-general-background es-general-text shadow-sm' : 'es-general-item-hover es-general-text'}`}
                                        onClick={() => void updateSettings({ recordingCaptureMode: option.key })}
                                    >
                                        {option.title}
                                    </button>
                                );
                            })}
                        </div>
                    </SettingsRow>
                    <SettingsRow
                        title="Recording consent"
                        description={settings.recordingConsentGranted === true
                            ? 'You have approved the first-use recording notice. Reset it to review the notice before recording again.'
                            : 'Escribolt will explain capture and privacy before the first live recording starts.'}
                    >
                        <button
                            type="button"
                            className="h-8 rounded-full border es-global-outline es-general-item-hover px-3 text-xs font-semibold es-general-text disabled:opacity-50"
                            disabled={settings.recordingConsentGranted !== true}
                            onClick={() => { void updateSettings({ recordingConsentGranted: false }); }}
                        >
                            Reset consent
                        </button>
                    </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Transcript">
                    <SettingsRow
                        title="Live transcript"
                        description={cloudTranscripts
                            ? 'Watch the transcript appear during the meeting. Live meetings use your meeting hours twice as fast.'
                            : 'Live transcripts need cloud transcription.'}
                    >
                        <SettingsSwitch
                            checked={liveTranscript}
                            disabled={!cloudTranscripts}
                            onChange={(checked) => { void updateSettings({ meetingLiveTranscript: checked }); }}
                            ariaLabel="Live transcript"
                        />
                    </SettingsRow>
                    <SettingsRow title="Speaker labels" description={speakerLabelsDescription}>
                        <div className="inline-flex items-center rounded-full es-surface p-1" role="group" aria-label="Speaker labels">
                            <SegmentedButton
                                active={speakerLabels === 'me-them'}
                                onClick={() => { void updateSettings({ meetingSpeakerLabels: 'me-them' }); }}
                                icon={null}
                                label="You & Them"
                                disabled={!cloudTranscripts || !capturesMic}
                            />
                            <SegmentedButton
                                active={speakerLabels === 'speakers'}
                                onClick={() => { void updateSettings({ meetingSpeakerLabels: 'speakers' }); }}
                                icon={liveSpeakerNumbersLocked ? <Lock size={11} aria-hidden="true" /> : null}
                                label={liveSpeakerNumbersLocked ? 'Speaker 1, 2, 3 · Founder' : 'You & Speaker 1, 2, 3'}
                                disabled={!cloudTranscripts}
                            />
                        </div>
                    </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Summaries">
                    <WorkflowLocationSummaryRow
                        feature="summaries"
                        processing={processing}
                        onThisMacDescription="Private: your transcript stays on this Mac."
                        onOpenAiEngine={onOpenAiEngine}
                    />
                    <SettingsRow title="Summary language" description="Always write recording summaries in this language.">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                            <div className="text-sm es-general-text">{summaryLanguageLabel}</div>
                            <ChangeButton onClick={() => setIsSummaryLanguagePickerOpen(true)} ariaLabel="Change summary language" />
                        </div>
                        <Modal open={isSummaryLanguagePickerOpen} onClose={closeSummaryLanguagePicker} title="Summary language" className="max-w-3xl">
                            <SearchField value={summaryLanguageSearch} onChange={setSummaryLanguageSearch} placeholder="Search languages..." />
                            <div className="max-h-[460px] overflow-auto pr-1">
                                <LanguageGrid
                                    idPrefix="summary-language"
                                    options={RECORDING_SUMMARY_LANGUAGE_OPTIONS.filter((option) => `${option.label} ${option.code}`.toLowerCase().includes(summaryLanguageSearch.trim().toLowerCase()))}
                                    isSelected={(code) => code === recordingSummaryLanguage}
                                    onToggle={(code) => {
                                        void updateSettings({ recordingSummaryLanguage: code });
                                        closeSummaryLanguagePicker();
                                    }}
                                />
                            </div>
                        </Modal>
                    </SettingsRow>
                    <SettingsRow
                        title="Summary length"
                        description={SUMMARY_STYLE_OPTIONS.find((option) => option.value === summaryStyle)?.description}
                    >
                        <div className="inline-flex items-center rounded-full es-surface p-1" role="group" aria-label="Summary length">
                            {SUMMARY_STYLE_OPTIONS.map((option) => (
                                <SegmentedButton
                                    key={option.value}
                                    active={summaryStyle === option.value}
                                    onClick={() => { void updateSettings({ recordingSummaryStyle: option.value }); }}
                                    icon={null}
                                    label={option.label}
                                />
                            ))}
                        </div>
                    </SettingsRow>
                    <SettingsRow
                        title="Summary instructions"
                        description="Optional. Tell the AI how you like your summaries, for example: put action items first, or use the names of the people in the meeting. Summaries still only include what was said."
                        align="start"
                        controlWidth="wide"
                    >
                        <div className="w-full lg:w-[420px]">
                            <textarea
                                aria-label="Summary instructions"
                                className="min-h-[96px] w-full rounded-xl border es-global-outline bg-transparent px-3 py-2 text-sm es-general-text placeholder:text-stone-500"
                                value={summaryInstructionsDraft}
                                maxLength={SUMMARY_INSTRUCTIONS_MAX_CHARS}
                                placeholder="Put action items first. Keep bullets short."
                                onChange={(event) => setSummaryInstructionsDraft(event.target.value)}
                                onBlur={saveSummaryInstructions}
                            />
                            <div className="mt-1 text-right text-xs es-general-secondary-text">
                                {summaryInstructionsDraft.length}/{SUMMARY_INSTRUCTIONS_MAX_CHARS}
                            </div>
                        </div>
                    </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Shortcuts">
                    <ShortcutSelectRow
                        settings={settings}
                        shortcutsRuntime={shortcutsRuntime}
                        updateSettings={updateSettings}
                        title="Record shortcut"
                        catalogKey="recordMode"
                        settingKey="recordModePreset"
                        runtimeKey="recordMode"
                    />
                </SettingsSection>
                </SettingsPage>
            </div>
            <Modal
                open={meetingPromptModalOpen}
                onClose={() => {
                    if (!meetingPromptRequesting) {
                        setMeetingPromptModalOpen(false);
                        setMeetingPromptPermissionMessage('');
                    }
                }}
                title="Enable meeting prompt"
            >
                <div className="space-y-4">
                    <p className="text-sm leading-relaxed es-general-secondary-text">
                        Escribolt can show a small popup when a call starts in Zoom, Microsoft Teams, your browser, or another call app, so you do not forget to record when you need to.
                    </p>
                    <p className="text-sm leading-relaxed es-general-secondary-text">
                        Recording never starts automatically. The popup only offers Start recording and Dismiss, and this setting can be disabled at any time.
                    </p>
                    <p className="text-sm leading-relaxed es-general-secondary-text">
                        Escribolt notices a call by checking which app is using the microphone. It does not listen to the audio or read your windows, and macOS needs no extra permission for it.
                    </p>
                    {meetingPromptPermissionMessage ? (
                        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-relaxed es-general-text">
                            <div>{meetingPromptPermissionMessage}</div>
                        </div>
                    ) : null}
                    <div className="flex justify-end gap-2 pt-1">
                        <button
                            type="button"
                            className="h-9 rounded-full px-3 text-sm font-semibold transition-colors hover:bg-stone-500/10 es-general-text"
                            disabled={meetingPromptRequesting}
                            onClick={() => {
                                setMeetingPromptModalOpen(false);
                                setMeetingPromptPermissionMessage('');
                            }}
                        >
                            Close
                        </button>
                        <button
                            type="button"
                            className="h-9 rounded-full bg-[#4CAE6B] px-3 text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-60"
                            disabled={meetingPromptRequesting}
                            onClick={() => { void requestMeetingPromptPermissions(); }}
                        >
                            {meetingPromptRequesting ? 'Checking...' : 'Continue'}
                        </button>
                    </div>
                </div>
            </Modal>
        </>
    );
}
