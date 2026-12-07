import React, { useEffect, useRef } from 'react';
import { Cloud, Cpu, HardDrive, Lock, Mic, ShieldCheck, Trash2, Users, Volume2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

type RecordingConsentModalProps = {
    isOpen: boolean;
    captureMode: 'all-audio' | string | undefined;
    meetingTranscriptionMode: 'cloud' | string | undefined;
    strictPrivacyMode: boolean;
    onCancel: () => void;
    onAccept: () => void;
};

type ConsentItem = {
    key: string;
    label: string;
    value: string;
    detail: string;
    icons: LucideIcon[];
};

function buildConsentItems({
    captureMode,
    meetingTranscriptionMode,
    strictPrivacyMode,
}: Pick<RecordingConsentModalProps, 'captureMode' | 'meetingTranscriptionMode' | 'strictPrivacyMode'>): ConsentItem[] {
    const capturesMic = captureMode === 'all-audio';
    const isCloud = meetingTranscriptionMode === 'cloud';
    return [
        {
            key: 'audio',
            label: 'Audio captured',
            value: capturesMic ? 'System audio + microphone' : 'System audio',
            detail: capturesMic ? 'What plays on this Mac and what your mic hears.' : 'What plays on this Mac. Your microphone stays off.',
            icons: capturesMic ? [Volume2, Mic] : [Volume2],
        },
        {
            key: 'processing',
            label: 'Processing',
            value: isCloud ? 'Cloud transcription' : 'On this Mac',
            detail: isCloud ? 'Meeting audio is sent to Escribolt Cloud for transcription.' : 'Meeting transcription runs locally.',
            icons: [isCloud ? Cloud : Cpu],
        },
        {
            key: 'storage',
            label: 'Storage',
            value: strictPrivacyMode ? 'Device-only' : 'Your saved preference',
            detail: strictPrivacyMode ? 'Recordings stay on this device.' : 'Recordings follow your current sync settings.',
            icons: [strictPrivacyMode ? Lock : HardDrive],
        },
        {
            key: 'raw-audio',
            label: 'Raw audio',
            value: 'Deleted after processing',
            detail: 'Temporary processing audio is not kept.',
            icons: [Trash2],
        },
    ];
}

export default function RecordingConsentModal({
    isOpen,
    captureMode,
    meetingTranscriptionMode,
    strictPrivacyMode,
    onCancel,
    onAccept,
}: RecordingConsentModalProps) {
    const acceptButtonRef = useRef<HTMLButtonElement | null>(null);
    const onCancelRef = useRef(onCancel);
    onCancelRef.current = onCancel;

    useEffect(() => {
        if (!isOpen) return undefined;
        acceptButtonRef.current?.focus();
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                // Capture phase + stopPropagation so Escape only dismisses this modal,
                // not the settings panel or menus underneath it.
                event.preventDefault();
                event.stopPropagation();
                onCancelRef.current();
            }
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [isOpen]);

    if (!isOpen) return null;

    const items = buildConsentItems({ captureMode, meetingTranscriptionMode, strictPrivacyMode });

    return (
        <div
            className="fixed inset-0 z-[140] flex items-center justify-center bg-stone-900/40 p-6 backdrop-blur-sm"
            onClick={onCancel}
        >
            <div
                className="relative w-full max-w-[440px] overflow-hidden rounded-2xl border es-global-outline es-general-background shadow-2xl"
                role="dialog"
                aria-modal="true"
                aria-labelledby="recording-consent-title"
                aria-describedby="recording-consent-description"
                onClick={(event) => event.stopPropagation()}
            >
                <button
                    type="button"
                    className="absolute right-3 top-3 rounded-md p-1.5 text-[var(--general-secondary-text)] transition-colors es-general-item-hover"
                    onClick={onCancel}
                    aria-label="Close"
                >
                    <X size={15} />
                </button>

                <div className="px-6 pb-4 pt-6">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
                        <ShieldCheck size={20} strokeWidth={1.75} />
                    </div>
                    <h2 id="recording-consent-title" className="mt-4 text-[17px] font-semibold tracking-[-0.01em] text-[var(--general-text)]">
                        Before your first recording
                    </h2>
                    <p id="recording-consent-description" className="mt-1.5 text-[13px] leading-5 text-[var(--general-secondary-text)]">
                        Escribolt only records when you start it. Here’s what this recording will capture.
                    </p>
                </div>

                <ul className="mx-6 divide-y rounded-xl border es-global-outline es-global-divider" aria-label="What this recording captures">
                    {items.map(({ key, label, value, detail, icons }) => (
                        <li key={key} className="flex items-center gap-3 px-3.5 py-2.5">
                            <div className="flex h-8 min-w-[2rem] shrink-0 items-center justify-center gap-0.5 rounded-lg border es-global-outline px-1.5 text-[var(--general-secondary-text)]">
                                {icons.map((Icon, index) => <Icon key={index} size={15} strokeWidth={1.75} aria-hidden="true" />)}
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-baseline justify-between gap-3">
                                    <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--general-secondary-text)]">{label}</span>
                                    <span className="truncate text-[13px] font-semibold text-[var(--general-text)]">{value}</span>
                                </div>
                                <p className="mt-0.5 text-[12px] leading-4 text-[var(--general-secondary-text)]">{detail}</p>
                            </div>
                        </li>
                    ))}
                </ul>

                <div className="mx-6 mt-4 flex items-start gap-2.5 text-[12px] leading-[18px] text-[var(--general-secondary-text)]">
                    <Users size={14} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <p>
                        <span className="font-medium text-[var(--general-text)]">Ask before you record others.</span>{' '}
                        You’re responsible for getting permission from other participants. Recording never starts automatically.
                    </p>
                </div>

                <div className="mt-5 flex justify-end gap-2 border-t es-global-separator px-6 py-4">
                    <button
                        type="button"
                        className="rounded-lg border es-global-outline px-3.5 py-2 text-[13px] font-medium text-[var(--general-text)] transition-colors es-general-item-hover"
                        onClick={onCancel}
                    >
                        Not now
                    </button>
                    <button
                        ref={acceptButtonRef}
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--general-text)] px-3.5 py-2 text-[13px] font-semibold text-[var(--general-background)] shadow-sm transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--global-selected-outlines)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--general-background)]"
                        onClick={onAccept}
                    >
                        <Mic size={14} strokeWidth={2} aria-hidden="true" />
                        I understand — start recording
                    </button>
                </div>
            </div>
        </div>
    );
}
