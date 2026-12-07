import React from 'react';
import type { AuthState, UiSettings } from '../types';
import { SettingsPage, SettingsSection } from '../components/SettingsLayout';
import {
    ShortcutSelectRow,
    WorkflowLocationSummaryRow,
    useProcessingSettings,
} from '../components/SettingsWorkflowControls';
import { LocalSpeechStatusLine, useLocalSpeechStatus } from '../components/LocalSpeechStatus';
import { SpeechLanguageRows } from '../components/SpeechLanguageControls';

export interface SettingsDictationPageProps {
    settings: UiSettings;
    authState: AuthState;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    shortcutsRuntime?: any;
    /** Opens Settings > AI Engine, where Cloud / On this Mac and models are chosen. */
    onOpenAiEngine?: () => void;
}

export default function SettingsDictationPage({
    settings,
    authState,
    updateSettings,
    shortcutsRuntime,
    onOpenAiEngine,
}: SettingsDictationPageProps) {
    const processing = useProcessingSettings({ settings, authState, updateSettings });
    const selected = processing.selectedProcessingLocation('dictation');
    const localSpeech = useLocalSpeechStatus(selected === 'local');

    return (
        <div data-tour-id="settings-dictation">
            <SettingsPage
                title="Dictation"
                description="Speak in any app and your words appear where your cursor is."
            >
                <SettingsSection title="Where speech becomes text">
                    <WorkflowLocationSummaryRow
                        feature="dictation"
                        processing={processing}
                        onThisMacDescription="Private and works offline. Text appears when you stop talking."
                        localStatus={selected === 'local' ? <LocalSpeechStatusLine {...localSpeech} /> : null}
                        onOpenAiEngine={onOpenAiEngine}
                    />
                </SettingsSection>

                <SettingsSection title="Language">
                    <SpeechLanguageRows settings={settings} updateSettings={updateSettings} />
                </SettingsSection>

                <SettingsSection title="Shortcuts">
                    <ShortcutSelectRow
                        settings={settings}
                        shortcutsRuntime={shortcutsRuntime}
                        updateSettings={updateSettings}
                        title="Hold to talk"
                        catalogKey="dictationHold"
                        settingKey="dictationHoldPreset"
                        runtimeKey="dictationHold"
                    />
                    <ShortcutSelectRow
                        settings={settings}
                        shortcutsRuntime={shortcutsRuntime}
                        updateSettings={updateSettings}
                        title="Hands-free dictation"
                        catalogKey="dictationHandsFree"
                        settingKey="dictationHandsFreePreset"
                        runtimeKey="dictationHandsFree"
                    />
                </SettingsSection>
            </SettingsPage>
        </div>
    );
}
