import React from 'react';
import type { StickyNoteColorId, StickyNoteDefaultPlacement, UiSettings } from '../types';
import { SettingsPage, SettingsSection, SettingsRow, SettingsSwitch } from '../components/SettingsLayout';

export interface SettingsQuickNotesPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}

const STICKY_PLACEMENT_OPTIONS: Array<{ key: StickyNoteDefaultPlacement; label: string }> = [
    { key: 'top-left', label: 'Top left' },
    { key: 'top-right', label: 'Top right' },
    { key: 'bottom-left', label: 'Bottom left' },
    { key: 'bottom-right', label: 'Bottom right' },
];

const STICKY_COLOR_OPTIONS: Array<{ key: StickyNoteColorId; label: string; swatch: string; border: string }> = [
    { key: 'yellow', label: 'Yellow', swatch: '#fef08a', border: '#eab308' },
    { key: 'blue', label: 'Blue', swatch: '#bfdbfe', border: '#3b82f6' },
    { key: 'green', label: 'Green', swatch: '#bbf7d0', border: '#22c55e' },
    { key: 'pink', label: 'Pink', swatch: '#fbcfe8', border: '#ec4899' },
];

export default function SettingsQuickNotesPage({
    settings,
    updateSettings,
}: SettingsQuickNotesPageProps) {
    return (
        <div data-tour-id="quick-notes-settings">
            <SettingsPage
                title="Quick Notes"
                description="How new quick notes appear on screen."
            >
                <SettingsSection>
                    <SettingsRow
                        title="Show quick note popup"
                        description="New quick notes float on screen until you close them. When off, you get a macOS notification instead."
                    >
                        <SettingsSwitch
                            checked={settings.quickNotePopupEnabled !== false}
                            onChange={(checked) => updateSettings({ quickNotePopupEnabled: checked })}
                            ariaLabel="Show quick note popup"
                        />
                    </SettingsRow>
                    <SettingsRow
                        title="Default popup position"
                        description="Where the first sticky note appears."
                        align="start"
                    >
                        <div className="grid grid-cols-2 gap-1 rounded-2xl es-surface p-1">
                            {STICKY_PLACEMENT_OPTIONS.map((option) => {
                                const selected = settings.stickyNoteDefaultPlacement === option.key;
                                return (
                                    <button
                                        key={`sticky-placement-${option.key}`}
                                        type="button"
                                        className={`h-8 min-w-[112px] rounded-xl px-3 text-sm font-medium transition-colors ${selected ? 'es-general-background es-general-text shadow-sm' : 'es-general-item-hover es-general-text'}`}
                                        onClick={() => updateSettings({ stickyNoteDefaultPlacement: option.key })}
                                    >
                                        {option.label}
                                    </button>
                                );
                            })}
                        </div>
                    </SettingsRow>
                    <SettingsRow
                        title="Default sticky color"
                        description="Existing notes keep their color."
                        align="start"
                    >
                        <div className="grid grid-cols-2 gap-1 rounded-2xl es-surface p-1">
                            {STICKY_COLOR_OPTIONS.map((option) => {
                                const selected = settings.stickyNoteDefaultColorId === option.key;
                                return (
                                    <button
                                        key={`sticky-color-${option.key}`}
                                        type="button"
                                        className={`h-8 min-w-[112px] rounded-xl px-2.5 text-sm font-medium transition-colors inline-flex items-center justify-start gap-2 ${selected ? 'es-general-background es-general-text shadow-sm' : 'es-general-item-hover es-general-text'}`}
                                        onClick={() => updateSettings({ stickyNoteDefaultColorId: option.key })}
                                    >
                                        <span
                                            className="h-4 w-4 rounded-full border shadow-sm"
                                            style={{ backgroundColor: option.swatch, borderColor: option.border }}
                                        />
                                        {option.label}
                                    </button>
                                );
                            })}
                        </div>
                    </SettingsRow>
                </SettingsSection>
            </SettingsPage>
        </div>
    );
}
