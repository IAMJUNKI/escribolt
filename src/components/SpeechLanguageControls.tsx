import React from 'react';
import { Check, Languages, Search } from 'lucide-react';
import type { UiSettings } from '../types';
import { SettingsRow } from './SettingsLayout';
import Modal from './Modal';
import {
    MAX_STT_LANGUAGE_HINTS,
    NOVA3_MONOLINGUAL_LANGUAGE_OPTIONS,
    NOVA3_MULTILINGUAL_LANGUAGE_OPTIONS,
    findNova3MonolingualLanguageLabel,
    findNova3MultilingualLanguageLabel,
    type Nova3LanguageOption,
} from '../utils/nova3Languages';

type SpeechLanguageMode = 'auto' | 'single';

const ACTIVE_COLOR = '#4CAE6B';

function filterLanguageOptions(options: Nova3LanguageOption[], query: string): Nova3LanguageOption[] {
    const clean = query.trim().toLowerCase();
    if (!clean) return options;
    return options.filter((entry) => `${entry.label} ${entry.code}`.toLowerCase().includes(clean));
}

export function SegmentedButton({
    active,
    onClick,
    icon,
    label,
    disabled = false,
}: {
    active: boolean;
    onClick: () => void;
    icon: React.ReactNode;
    label: string;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            disabled={disabled}
            className={`h-8 rounded-full px-3 inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                active ? 'text-white shadow-sm' : 'es-general-item-hover es-general-text'
            }`}
            style={active ? { backgroundColor: ACTIVE_COLOR } : undefined}
            onClick={onClick}
        >
            {icon}
            <span>{label}</span>
        </button>
    );
}

export function LanguageGrid({
    options,
    isSelected,
    isDisabled = () => false,
    onToggle,
    idPrefix,
}: {
    options: Nova3LanguageOption[];
    isSelected: (code: string) => boolean;
    isDisabled?: (code: string) => boolean;
    onToggle: (code: string) => void;
    idPrefix: string;
}) {
    if (!options.length) {
        return <div className="py-6 text-center text-sm es-general-secondary-text">No languages match your search.</div>;
    }
    return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {options.map((entry) => {
                const selected = isSelected(entry.code);
                return (
                    <button
                        key={`${idPrefix}-${entry.code}`}
                        type="button"
                        aria-pressed={selected}
                        className={`min-h-[54px] rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            selected
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'es-global-outline es-general-background es-general-item-hover es-general-text'
                        }`}
                        onClick={() => onToggle(entry.code)}
                        disabled={!selected && isDisabled(entry.code)}
                    >
                        <div className="font-medium">{entry.label}</div>
                        <div className={`text-xs ${selected ? 'text-white/80' : 'es-general-secondary-text'}`}>{entry.code}</div>
                    </button>
                );
            })}
        </div>
    );
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
    return (
        <div className="relative mb-3">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
                className="h-10 w-full rounded-xl border es-global-outline bg-transparent pl-9 pr-3 text-sm es-general-text placeholder:text-stone-500"
                placeholder={placeholder}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                autoFocus
            />
        </div>
    );
}

/**
 * Shared speech language rows. Used for dictation; meetings follow it unless
 * they opt into automatic detection.
 */
export function SpeechLanguageRows({
    settings,
    updateSettings,
}: {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}) {
    const aiEngine = settings.aiEngine;
    const mode: SpeechLanguageMode = aiEngine.sttStreamingProfile === 'nova3-monolingual' ? 'single' : 'auto';
    const language = aiEngine.sttNova3Language || 'en';
    const languageHints = Array.isArray(aiEngine.sttLanguageHints) ? aiEngine.sttLanguageHints : [];
    const [isLanguagePickerOpen, setIsLanguagePickerOpen] = React.useState(false);
    const [isHintsPickerOpen, setIsHintsPickerOpen] = React.useState(false);
    const [languageSearch, setLanguageSearch] = React.useState('');

    const closePickers = () => {
        setIsLanguagePickerOpen(false);
        setIsHintsPickerOpen(false);
        setLanguageSearch('');
    };

    const setMode = (nextMode: SpeechLanguageMode) => {
        if (nextMode === mode) return;
        void updateSettings({
            aiEngine: { sttStreamingProfile: nextMode === 'single' ? 'nova3-monolingual' : 'nova3-multilingual' },
        });
    };

    const selectLanguage = (code: string) => {
        void updateSettings({
            aiEngine: { sttStreamingProfile: 'nova3-monolingual', sttNova3Language: code },
        });
        closePickers();
    };

    const toggleLanguageHint = (code: string) => {
        const isSelected = languageHints.includes(code);
        if (!isSelected && languageHints.length >= MAX_STT_LANGUAGE_HINTS) return;
        void updateSettings({
            aiEngine: {
                sttLanguageHints: isSelected
                    ? languageHints.filter((entry) => entry !== code)
                    : [...languageHints, code],
            },
        });
    };

    return (
        <>
            <SettingsRow
                title="Languages you speak"
                description="Detect automatically handles several languages, even mixed in one sentence. One language is the most accurate and gets the most out of your dictionary."
                align="start"
            >
                <div className="flex justify-end">
                    <div className="inline-flex items-center rounded-full es-surface p-1" role="group" aria-label="Speech language mode">
                        <SegmentedButton active={mode === 'auto'} onClick={() => setMode('auto')} icon={<Languages size={13} />} label="Detect automatically" />
                        <SegmentedButton active={mode === 'single'} onClick={() => setMode('single')} icon={<Check size={13} />} label="One language" />
                    </div>
                </div>
            </SettingsRow>

            {mode === 'single' ? (
                <SettingsRow title="Language" description="Used in the cloud and on this Mac.">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <div className="text-sm es-general-text">
                            {findNova3MonolingualLanguageLabel(language)} <span className="es-general-secondary-text">({language})</span>
                        </div>
                        <button
                            type="button"
                            className="h-9 rounded-full border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text"
                            onClick={() => setIsLanguagePickerOpen(true)}
                        >
                            Change
                        </button>
                    </div>
                </SettingsRow>
            ) : (
                <SettingsRow
                    title="Preferred languages"
                    description={`Optional. Up to ${MAX_STT_LANGUAGE_HINTS} languages you use most; cloud recognition leans toward them. On this Mac the language is detected per recording.`}
                >
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <div className="text-sm es-general-text text-right">
                            {languageHints.length
                                ? languageHints.map((code) => findNova3MultilingualLanguageLabel(code)).join(', ')
                                : <span className="es-general-secondary-text">Any language</span>}
                        </div>
                        <button
                            type="button"
                            className="h-9 rounded-full border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text"
                            onClick={() => setIsHintsPickerOpen(true)}
                        >
                            Choose
                        </button>
                    </div>
                </SettingsRow>
            )}

            <Modal open={isLanguagePickerOpen} onClose={closePickers} title="Language" className="max-w-3xl">
                <SearchField value={languageSearch} onChange={setLanguageSearch} placeholder="Search languages..." />
                <div className="max-h-[460px] overflow-auto pr-1">
                    <LanguageGrid
                        idPrefix="speech-language"
                        options={filterLanguageOptions(NOVA3_MONOLINGUAL_LANGUAGE_OPTIONS, languageSearch)}
                        isSelected={(code) => code === language}
                        onToggle={selectLanguage}
                    />
                </div>
            </Modal>

            <Modal open={isHintsPickerOpen} onClose={closePickers} title="Preferred Languages" className="max-w-3xl">
                <p className="mb-3 text-sm es-general-secondary-text">
                    Pick up to {MAX_STT_LANGUAGE_HINTS} ({languageHints.length} selected). Other languages are still recognized.
                </p>
                <SearchField value={languageSearch} onChange={setLanguageSearch} placeholder="Search languages..." />
                <div className="max-h-[420px] overflow-auto pr-1">
                    <LanguageGrid
                        idPrefix="speech-hint"
                        options={filterLanguageOptions(NOVA3_MULTILINGUAL_LANGUAGE_OPTIONS, languageSearch)}
                        isSelected={(code) => languageHints.includes(code)}
                        isDisabled={() => languageHints.length >= MAX_STT_LANGUAGE_HINTS}
                        onToggle={toggleLanguageHint}
                    />
                </div>
                <div className="mt-5 flex items-center justify-end">
                    <button
                        type="button"
                        className="h-9 rounded-full border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text"
                        onClick={closePickers}
                    >
                        Done
                    </button>
                </div>
            </Modal>
        </>
    );
}
