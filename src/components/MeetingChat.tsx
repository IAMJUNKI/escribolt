import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, Check, ChevronDown, Edit, ExternalLink, ListChecks, Mail, Minus, Target, HelpCircle } from 'lucide-react';
import HoverTooltip from './HoverTooltip';
import ComposerModelPicker, { ComposerModelOption } from './ComposerModelPicker';

export type MeetingConversation = {
    id: string;
    title: string;
    updatedAt: number;
    messageCount: number;
};

/** Ready-made questions. `label` is what the user sees; `prompt` is what is sent. */
export const MEETING_CHAT_SUGGESTIONS: Array<{ label: string; prompt: string; icon: React.ComponentType<{ size?: number; className?: string }> }> = [
    { label: 'What were the key decisions?', prompt: 'What were the key decisions made in this meeting?', icon: Target },
    { label: 'List the action items and owners', prompt: 'List the action items from this meeting, with owners and deadlines when they were mentioned.', icon: ListChecks },
    { label: 'What questions are still open?', prompt: 'Which questions or topics were left open or unresolved?', icon: HelpCircle },
    { label: 'Draft a follow-up email', prompt: 'Draft a short follow-up email that recaps this meeting and its next steps.', icon: Mail },
];

/** Placeholder shared by the ask bar and the open sheet's composer. */
export function meetingAskPlaceholder(meetingTitle: string): string {
    return `Ask anything about ${meetingTitle}…`;
}

/** Same width for the ask bar and the sheet it expands into. */
const MEETING_CHAT_BAR_MAX_WIDTH = 680;
const MEETING_CHAT_MAX_WIDTH_CLASS = 'max-w-[680px]';
// The sheet's composer must land exactly where the bar was: same width, same bottom.
// Bar: page padding 32px each side, 20px from the bottom. Sheet composer: 16px padding + 1px border.
const SHEET_COMPOSER_INSET = 17;
const MEETING_CHAT_SHEET_WIDTH = `min(${MEETING_CHAT_BAR_MAX_WIDTH + SHEET_COMPOSER_INSET * 2}px, calc(100% - ${64 - SHEET_COMPOSER_INSET * 2}px))`;
const MEETING_CHAT_SHEET_BOTTOM = 20 - SHEET_COMPOSER_INSET;
export const MEETING_CHAT_SHEET_MIN_HEIGHT = 240;
const MEETING_CHAT_SHEET_GAP = 16;

function SuggestionChip({ label, icon: Icon, onClick, compact = false }: {
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    onClick: () => void;
    compact?: boolean;
}) {
    return (
        <button
            type="button"
            className={`group inline-flex items-center gap-2 rounded-full border es-global-outline bg-[var(--general-background)] text-left text-[var(--general-text)] transition-colors es-general-item-hover ${compact ? 'px-3 py-1.5 text-[12px]' : 'w-full px-3.5 py-2 text-[12.5px]'}`}
            onClick={onClick}
        >
            <Icon size={13} className="shrink-0 text-[var(--general-secondary-text)]" />
            <span className={compact ? 'whitespace-nowrap' : 'min-w-0 flex-1'}>{label}</span>
            {!compact ? <ArrowUpRight size={13} className="shrink-0 text-[var(--general-secondary-text)] opacity-0 transition-opacity group-hover:opacity-100" /> : null}
        </button>
    );
}

function formatConversationDate(timestamp: number): string {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const sameDay = new Date().toDateString() === date.toDateString();
    return sameDay
        ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
        : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * Composer docked at the bottom of a meeting page (the collapsed chat). Sending expands the chat sheet.
 */
/** Stop a live meeting, or resume a finished one, from beside the ask bar. */
export function MeetingRecordButton({
    mode,
    onClick,
    disabled = false,
}: {
    mode: 'stop' | 'resume';
    onClick: () => void;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            aria-label={mode === 'stop' ? 'Stop' : 'Resume'}
            className="inline-flex h-[46px] shrink-0 items-center gap-2 rounded-2xl border border-[var(--global-outlines)] bg-[var(--input-background)] px-4 text-[13px] font-semibold text-[var(--general-text)] shadow-lg transition-colors es-general-item-hover disabled:opacity-50"
            onClick={onClick}
            disabled={disabled}
        >
            {mode === 'stop' ? (
                // Same red stop square as the recording widget.
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px] bg-[#ef4444]" />
            ) : (
                <svg aria-hidden="true" width="11" height="12" viewBox="0 0 11 12"><path d="M1 1.2v9.6c0 .6.6.9 1.1.6l7.6-4.8c.5-.3.5-.9 0-1.2L2.1.6C1.6.3 1 .6 1 1.2Z" fill="#4CAE6B" /></svg>
            )}
            {/* Icon only in a narrow window, so the ask field keeps room for its text. */}
            <span className="hidden md:inline">{mode === 'stop' ? 'Stop' : 'Resume'}</span>
        </button>
    );
}

export function MeetingAskBar({
    meetingTitle,
    disabled = false,
    onSend,
    modelOptions = [],
    selectedModelOptionId = '',
    onModelOptionChange,
    accessory,
    leading,
    className = 'px-8',
    placeholder,
    suggestions = true,
}: {
    /** Shown to the left of the bar (Stop / Resume). */
    leading?: React.ReactNode;
    /** Overrides "Ask about <meeting>". */
    placeholder?: string;
    /** The question chips shown when the empty bar is focused. */
    suggestions?: boolean;
    /** Horizontal padding; narrow windows use less. */
    className?: string;
    /** Floating control shown centered above the bar (e.g. Summarize on the Summary tab). */
    accessory?: React.ReactNode;
    meetingTitle: string;
    disabled?: boolean;
    onSend: (prompt: string) => void;
    modelOptions?: ComposerModelOption[];
    selectedModelOptionId?: string;
    onModelOptionChange?: (optionId: string) => void;
}) {
    const [draft, setDraft] = useState('');
    // Suggestions open only when the user goes into the text box (click or Tab),
    // not when focus is on Stop/Resume or comes back with the window.
    const [isFocused, setIsFocused] = useState(false);
    useEffect(() => {
        setIsFocused(false);
    }, [suggestions]);
    const send = (value = draft) => {
        const text = value.trim();
        if (!text || disabled) return;
        onSend(text);
        setDraft('');
    };
    const showSuggestions = suggestions && isFocused && !draft.trim() && !disabled;

    return (
        <div className={`pointer-events-none absolute inset-x-0 bottom-0 flex justify-center ${className} pb-5 pt-10 bg-gradient-to-t from-[var(--general-background)] via-[var(--general-background)] to-transparent`}>
            <div
                className={`pointer-events-auto w-full ${MEETING_CHAT_MAX_WIDTH_CLASS}`}
                onFocus={(event) => {
                    // Focus on anything but the text box or a suggestion (e.g. Stop) closes them.
                    const target = event.target as HTMLElement;
                    if (!target.closest('input, [aria-label="Suggested questions"]')) setIsFocused(false);
                }}
                onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsFocused(false);
                }}
            >
                {showSuggestions ? (
                    <div className="mb-2 flex flex-wrap justify-center gap-1.5" aria-label="Suggested questions">
                        {MEETING_CHAT_SUGGESTIONS.map(({ label, prompt, icon }) => (
                            <SuggestionChip key={label} label={label} icon={icon} compact onClick={() => send(prompt)} />
                        ))}
                    </div>
                ) : accessory ? (
                    <div className="mb-2 flex justify-center">{accessory}</div>
                ) : null}
                <div className="flex items-center gap-2">
                {leading}
                <form
                    className="flex min-w-0 flex-1 items-center gap-1 rounded-2xl border border-[var(--global-outlines)] bg-[var(--input-background)] py-1.5 pl-4 pr-1.5 shadow-lg transition-[border-color,box-shadow] focus-within:border-[#4CAE6B] focus-within:ring-1 focus-within:ring-[#4CAE6B]"
                    onSubmit={(event) => {
                        event.preventDefault();
                        send();
                    }}
                >
                    <input
                        className="es-bare-input min-w-0 flex-1 bg-transparent py-1.5 text-[13px] text-[var(--general-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none"
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onPointerDown={() => setIsFocused(true)}
                        onFocus={(event) => {
                            // Tab from another control; a window regaining focus has no relatedTarget.
                            if (event.relatedTarget) setIsFocused(true);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') setIsFocused(false);
                        }}
                        placeholder={placeholder || meetingAskPlaceholder(meetingTitle)}
                        aria-label="Ask about this meeting"
                    />
                    {modelOptions.length && onModelOptionChange ? (
                        <ComposerModelPicker options={modelOptions} selectedId={selectedModelOptionId} onChange={onModelOptionChange} />
                    ) : null}
                    <button
                        type="submit"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--general-text)] text-[var(--general-background)] transition-opacity disabled:opacity-30"
                        disabled={!draft.trim() || disabled}
                        aria-label="Send question"
                    >
                        <ArrowUp size={15} strokeWidth={2.25} />
                    </button>
                </form>
                </div>
            </div>
        </div>
    );
}

type MeetingChatSheetProps = {
    conversations: MeetingConversation[];
    selectedConversationId: string;
    onSelectConversation: (conversationId: string) => void;
    onNewConversation: () => void;
    onOpenInThreads?: () => void;
    onMinimize: () => void;
};

function MeetingChatSheetHeader({
    conversations,
    selectedConversationId,
    onSelectConversation,
    onNewConversation,
    onOpenInThreads,
    onMinimize,
    onResizeStart,
    onResizeKey,
}: MeetingChatSheetProps & {
    onResizeStart: (event: React.PointerEvent<HTMLDivElement>) => void;
    onResizeKey: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
    const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
    const selected = conversations.find((conversation) => conversation.id === selectedConversationId) || null;
    const iconButton = 'inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--general-secondary-text)] hover:text-[var(--general-text)] es-general-item-hover transition-colors';

    return (
        <div className="relative shrink-0">
            <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize meeting chat"
                tabIndex={0}
                className="flex h-3 cursor-ns-resize touch-none items-center justify-center focus:outline-none"
                onPointerDown={onResizeStart}
                onKeyDown={onResizeKey}
            >
                <span className="h-1 w-9 rounded-full bg-[var(--global-outlines)]" />
            </div>
            <div className="flex items-center gap-1 px-2.5 pb-1.5">
                <button
                    type="button"
                    className="inline-flex min-w-0 items-center gap-1 rounded-lg px-2 py-1 text-left es-general-item-hover transition-colors disabled:cursor-default disabled:hover:bg-transparent"
                    onClick={() => setIsSwitcherOpen((previous) => !previous)}
                    disabled={conversations.length < 2 && !!selected}
                    aria-haspopup="listbox"
                    aria-expanded={isSwitcherOpen}
                >
                    <span className="truncate text-[12px] font-medium text-[var(--general-secondary-text)]">
                        {selected ? selected.title || 'Untitled chat' : 'New chat'}
                    </span>
                    {conversations.length > 1 || (!selected && conversations.length > 0) ? (
                        <ChevronDown size={12} className="shrink-0 text-[var(--general-secondary-text)]" />
                    ) : null}
                </button>
                <div className="ml-auto flex items-center gap-0.5">
                    {onOpenInThreads ? (
                        <HoverTooltip label="Open in Threads">
                            <button type="button" className={iconButton} onClick={onOpenInThreads} aria-label="Open in Threads">
                                <ExternalLink size={13} />
                            </button>
                        </HoverTooltip>
                    ) : null}
                    <HoverTooltip label="New chat">
                        <button
                            type="button"
                            className={iconButton}
                            onClick={() => {
                                setIsSwitcherOpen(false);
                                onNewConversation();
                            }}
                            aria-label="New chat"
                        >
                            <Edit size={13} />
                        </button>
                    </HoverTooltip>
                    <HoverTooltip label="Minimize">
                        <button type="button" className={iconButton} onClick={onMinimize} aria-label="Minimize chat">
                            <Minus size={14} />
                        </button>
                    </HoverTooltip>
                </div>
            </div>

            {isSwitcherOpen ? (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsSwitcherOpen(false)} />
                    <ul
                        role="listbox"
                        aria-label="Chats about this meeting"
                        className="absolute left-2.5 top-[calc(100%-2px)] z-50 max-h-64 w-72 overflow-y-auto rounded-xl border es-global-outline es-general-background p-1 shadow-xl"
                    >
                        {conversations.map((conversation) => {
                            const isSelected = conversation.id === selectedConversationId;
                            return (
                                <li key={conversation.id}>
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={isSelected}
                                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left es-general-item-hover transition-colors"
                                        onClick={() => {
                                            setIsSwitcherOpen(false);
                                            onSelectConversation(conversation.id);
                                        }}
                                    >
                                        <span className="w-3.5 shrink-0 text-[var(--general-text)]">{isSelected ? <Check size={13} /> : null}</span>
                                        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--general-text)]">{conversation.title || 'Untitled chat'}</span>
                                        <span className="shrink-0 text-[11px] text-[var(--general-secondary-text)]">{formatConversationDate(conversation.updatedAt)}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            ) : null}
        </div>
    );
}

/**
 * The meeting column with its chat. Collapsed, the chat is the ask bar at the bottom.
 * Expanded, it is a sheet that rises from the bottom over the transcript (resizable by its
 * handle); the transcript gets matching bottom padding so its end stays readable.
 *
 * Children should use `pb-[var(--meeting-chat-offset)]` on their scroll container.
 */
export function MeetingChatArea({
    isOpen,
    bar,
    sheet,
    sheetBody,
    children,
}: {
    isOpen: boolean;
    bar: React.ReactNode;
    sheet: MeetingChatSheetProps;
    sheetBody: React.ReactNode;
    children: React.ReactNode;
}) {
    const areaRef = useRef<HTMLDivElement | null>(null);
    const sheetRef = useRef<HTMLElement | null>(null);
    const [areaHeight, setAreaHeight] = useState(0);
    const [sheetHeight, setSheetHeight] = useState<number | null>(null);

    useLayoutEffect(() => {
        const element = areaRef.current;
        if (!element) return undefined;
        setAreaHeight(element.getBoundingClientRect().height);
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver((entries) => {
            const height = entries[0]?.contentRect.height;
            if (typeof height === 'number') setAreaHeight(height);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const maxHeight = Math.max(MEETING_CHAT_SHEET_MIN_HEIGHT, areaHeight - MEETING_CHAT_SHEET_GAP * 2);
    const clampHeight = useCallback(
        (value: number) => Math.min(maxHeight, Math.max(MEETING_CHAT_SHEET_MIN_HEIGHT, value)),
        [maxHeight],
    );
    // Default: a bit over half of the meeting column, so the transcript stays in view above.
    const effectiveHeight = clampHeight(sheetHeight ?? Math.round((areaHeight || 640) * 0.58));

    const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
    const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragRef.current = { startY: event.clientY, startHeight: effectiveHeight };
        const handleMove = (moveEvent: PointerEvent) => {
            if (!dragRef.current) return;
            setSheetHeight(clampHeight(dragRef.current.startHeight + (dragRef.current.startY - moveEvent.clientY)));
        };
        const handleUp = () => {
            dragRef.current = null;
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
        };
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
    };
    const handleResizeKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            setSheetHeight(clampHeight(effectiveHeight + (event.key === 'ArrowUp' ? 40 : -40)));
        }
    };

    const onMinimizeRef = useRef(sheet.onMinimize);
    onMinimizeRef.current = sheet.onMinimize;
    useEffect(() => {
        if (!isOpen) return undefined;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && areaRef.current?.contains(document.activeElement)) {
                onMinimizeRef.current();
            }
        };
        // A click anywhere outside the sheet minimizes it. Controls that toggle the chat
        // themselves (data-meeting-chat-toggle) are ignored so they don't reopen it.
        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Element | null;
            if (!target || !target.isConnected) return;
            if (sheetRef.current?.contains(target)) return;
            if (target.closest('[data-meeting-chat-toggle]')) return;
            onMinimizeRef.current();
        };
        window.addEventListener('keydown', handleKeyDown);
        document.addEventListener('pointerdown', handlePointerDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('pointerdown', handlePointerDown);
        };
    }, [isOpen]);

    // Closed: room for the bar plus a floating badge or suggestion chips above it.
    const offset = isOpen ? effectiveHeight + MEETING_CHAT_SHEET_BOTTOM + MEETING_CHAT_SHEET_GAP : 156;

    return (
        <div
            ref={areaRef}
            className="relative flex min-h-0 flex-1 flex-col"
            style={{ ['--meeting-chat-offset' as string]: `${offset}px` }}
        >
            {children}
            {isOpen ? (
                <section
                    aria-label="Meeting chat"
                    ref={sheetRef}
                    className={`absolute inset-x-0 mx-auto flex flex-col overflow-hidden rounded-2xl border es-global-outline bg-[var(--es-surface)] shadow-2xl es-sheet-rise animate-[esSheetRise_0.18s_ease-out]`}
                    style={{ bottom: MEETING_CHAT_SHEET_BOTTOM, width: MEETING_CHAT_SHEET_WIDTH, height: effectiveHeight }}
                    data-testid="meeting-chat-sheet"
                >
                    <MeetingChatSheetHeader {...sheet} onResizeStart={handleResizeStart} onResizeKey={handleResizeKey} />
                    <div className="flex min-h-0 flex-1 flex-col">
                        {sheetBody}
                    </div>
                </section>
            ) : bar}
        </div>
    );
}

/** Empty state shown in the sheet before the first question of a chat. */
export function MeetingChatEmptyState({ onPick }: { onPick: (prompt: string) => void }) {
    return (
        <div className="flex flex-col gap-4 pt-2">
            <div>
                <div className="text-[15px] font-semibold text-[var(--general-text)]">Ask about this meeting</div>
                <p className="mt-1 text-[12px] leading-5 text-[var(--general-secondary-text)]">
                    Answers use this meeting’s transcript. Chats are saved with the meeting and in Threads.
                </p>
            </div>
            <div className="grid gap-1.5" aria-label="Suggested questions">
                {MEETING_CHAT_SUGGESTIONS.map(({ label, prompt, icon }) => (
                    <SuggestionChip key={label} label={label} icon={icon} onClick={() => onPick(prompt)} />
                ))}
            </div>
        </div>
    );
}

/** Pill-shaped floating action that sits above the ask bar. */
export function MeetingFloatingBadge({
    icon,
    label,
    onClick,
    disabled = false,
    busy = false,
}: {
    icon: React.ReactNode;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    busy?: boolean;
}) {
    return (
        <button
            type="button"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--global-outlines)] bg-[var(--es-surface)] px-3.5 text-[12px] font-medium text-[var(--general-text)] shadow-md transition-colors es-general-item-hover disabled:cursor-default disabled:opacity-60"
            onClick={onClick}
            disabled={disabled}
            aria-busy={busy}
        >
            <span className={busy ? 'animate-pulse' : ''}>{icon}</span>
            {label}
        </button>
    );
}
