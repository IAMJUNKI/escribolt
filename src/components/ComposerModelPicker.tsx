import React, { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import HoverTooltip from './HoverTooltip';

export type ComposerModelOption = { id: string; label: string; helperText?: string };

/**
 * Compact "Auto ⌄" model picker that sits inside a chat composer, left of the send button.
 * The menu is fixed-positioned so it escapes containers with overflow hidden.
 */
export default function ComposerModelPicker({
    options,
    selectedId,
    onChange,
}: {
    options: ComposerModelOption[];
    selectedId: string;
    onChange: (optionId: string) => void;
}) {
    const [anchor, setAnchor] = useState<DOMRect | null>(null);
    const selected = options.find((option) => option.id === selectedId) || options[0];
    if (!selected) return null;

    const opensUp = anchor ? window.innerHeight - anchor.bottom < 200 : true;

    return (
        <>
            <HoverTooltip label="Model" disabled={!!anchor}>
                <button
                    type="button"
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[var(--general-secondary-text)] hover:text-[var(--general-text)] es-general-item-hover transition-colors"
                    onClick={(event) => setAnchor(anchor ? null : event.currentTarget.getBoundingClientRect())}
                    aria-haspopup="listbox"
                    aria-expanded={!!anchor}
                    aria-label={`Model: ${selected.label}`}
                >
                    <span className="max-w-[120px] truncate">{selected.label}</span>
                    <ChevronDown size={12} className={`shrink-0 transition-transform ${anchor ? 'rotate-180' : ''}`} />
                </button>
            </HoverTooltip>
            {anchor ? (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setAnchor(null)} />
                    <ul
                        role="listbox"
                        aria-label="Model"
                        className="fixed z-50 w-56 overflow-hidden rounded-xl border es-global-outline es-general-background p-1 shadow-2xl"
                        style={opensUp
                            ? { bottom: window.innerHeight - anchor.top + 6, right: window.innerWidth - anchor.right }
                            : { top: anchor.bottom + 6, right: window.innerWidth - anchor.right }}
                    >
                        {options.map((option) => {
                            const isSelected = option.id === selected.id;
                            return (
                                <li key={option.id}>
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={isSelected}
                                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left es-general-item-hover transition-colors"
                                        onClick={() => {
                                            onChange(option.id);
                                            setAnchor(null);
                                        }}
                                    >
                                        <span className="min-w-0 flex-1">
                                            <span className={`block truncate text-[12.5px] ${isSelected ? 'font-medium text-[var(--general-text)]' : 'text-[var(--general-text)]'}`}>{option.label}</span>
                                            {option.helperText ? (
                                                <span className="block truncate text-[11px] text-[var(--general-secondary-text)]">{option.helperText}</span>
                                            ) : null}
                                        </span>
                                        <span className="w-3.5 shrink-0 text-[var(--general-text)]">{isSelected ? <Check size={13} /> : null}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            ) : null}
        </>
    );
}
