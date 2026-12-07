import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { AuthState, UiSettings } from '../types';
import { SettingsPage, SettingsSection, SettingsRow, SettingsSwitch } from '../components/SettingsLayout';
import { StorageDefaultRow, useStorageDefaultSettings } from '../components/SettingsWorkflowControls';

export interface SettingsGeneralPageProps {
    settings: UiSettings;
    authState: AuthState;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    onReplayProductTour: () => void;
}

export default function SettingsGeneralPage({ settings, authState, updateSettings, onReplayProductTour }: SettingsGeneralPageProps) {
    const storage = useStorageDefaultSettings({ settings, authState, updateSettings });
    const effectiveThemeLabel = settings.effectiveTheme === 'white' ? 'Light' : 'Dark';

    return (
        <SettingsPage
            title="General"
            description="Appearance, startup, and storage for this device."
        >
            <SettingsSection>
                <SettingsRow title="Theme" description={`System follows your Mac, currently ${effectiveThemeLabel}.`}>
                    <div className="inline-flex rounded-full es-surface p-1">
                        {([
                            { key: 'system', label: 'System', Icon: Monitor },
                            { key: 'black', label: 'Dark', Icon: Moon },
                            { key: 'white', label: 'Light', Icon: Sun },
                        ] as const).map((option) => {
                            const selected = settings.theme === option.key;
                            const Icon = option.Icon;
                            return (
                                <button
                                    key={`theme-option-${option.key}`}
                                    type="button"
                                    className={`inline-flex h-8 min-w-[82px] items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors ${selected ? 'es-general-background es-general-text shadow-sm' : 'es-general-item-hover es-general-text'}`}
                                    onClick={() => updateSettings({ theme: option.key })}
                                >
                                    <Icon size={14} />
                                    <span>{option.label}</span>
                                </button>
                            );
                        })}
                    </div>
                </SettingsRow>
                <SettingsRow title="Launch at login" description="Open Escribolt automatically when you sign in to this computer.">
                    <SettingsSwitch
                        checked={settings.launchAtLogin}
                        onChange={(checked) => updateSettings({ launchAtLogin: checked })}
                        ariaLabel="Launch Escribolt at login"
                    />
                </SettingsRow>
                <div data-tour-id="settings-storage-sync">
                    <StorageDefaultRow
                        title="New library items"
                        description={authState.isLoggedIn
                            ? 'Where new notes, quick notes, recordings, and chats are kept. Device-only does not delete copies already synced, and does not change where dictation, meetings, or chats run.'
                            : 'Cloud storage requires sign in. Existing local content stays on this device.'}
                        authState={authState}
                        isCloudStorageActive={storage.isCloudStorageActive}
                        onSelect={storage.selectStorageDefault}
                    />
                    {storage.message ? (
                        <div className="pb-2 text-xs es-general-secondary-text" role="status">{storage.message}</div>
                    ) : null}
                </div>
                <SettingsRow title="Product tour" description="Replay the guided walkthrough.">
                    <button
                        type="button"
                        className="h-9 rounded-full border es-global-outline px-4 text-sm font-medium es-general-text es-general-item-hover transition-colors"
                        onClick={onReplayProductTour}
                    >
                        Replay product tour
                    </button>
                </SettingsRow>
            </SettingsSection>
        </SettingsPage>
    );
}
