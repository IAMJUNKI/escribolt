import React, { useEffect, useRef, useState } from 'react';

/**
 * Meeting transcripts are stored as "Label: text" paragraphs separated by blank
 * lines (see src/main/recordMode/speakerLabels.js). This view colours each
 * speaker, shows the name only when the speaker changes, and lets the reader
 * click a name to rename that speaker everywhere.
 */

export type SpeakerParagraph = { label: string | null; text: string };

const LABEL_PATTERN = /^([^\n:]{1,40}):\s+([\s\S]+)$/;
const AUTOMATIC_LABEL = /^(You|Them|Speaker \d+)$/;
const SELF_COLOR = '#3E9A5C';
// Distinct in light and dark themes; red is left out (it means "recording/stop").
const SPEAKER_COLORS = ['#3B82F6', '#A855F7', '#D97706', '#0D9488', '#DB2777', '#6366F1', '#65A30D', '#0284C7'];

function looksLikeName(label: string) {
    const clean = label.trim();
    return !!clean && clean.split(/\s+/).length <= 4 && !/[.?!,;"]/.test(clean);
}

/**
 * The paragraphs of a speaker-labelled transcript, or null when the text isn't
 * one (plain dictation-style text keeps the normal editor).
 */
export function parseSpeakerTranscript(text: string): SpeakerParagraph[] | null {
    const parts = String(text || '').split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (!parts.length) return null;
    let labelled = 0;
    const paragraphs = parts.map((part) => {
        const match = part.match(LABEL_PATTERN);
        if (match && looksLikeName(match[1])) {
            labelled += 1;
            return { label: match[1].trim(), text: match[2].trim() };
        }
        return { label: null, text: part };
    });
    // Mostly labelled, so an odd "Note: ..." line in a plain transcript doesn't count.
    if (!labelled || labelled / paragraphs.length < 0.6) return null;
    // A single labelled paragraph only counts with an automatic label ("Ratio: 2:1" is just text).
    if (labelled === 1 && !AUTOMATIC_LABEL.test(paragraphs.find((p) => p.label)?.label || '')) return null;
    return paragraphs;
}

export function cleanSpeakerName(name: string) {
    return String(name || '').replace(/[\r\n:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Rename "From: ..." paragraphs to "To: ..." (same rule as the main process). */
export function renameSpeakerInTranscript(text: string, from: string, to: string) {
    const source = cleanSpeakerName(from);
    const target = cleanSpeakerName(to);
    if (!source || !target || source === target) return String(text || '');
    return String(text || '')
        .split(/(\n{2,})/)
        .map((part) => (part.startsWith(`${source}: `) ? `${target}: ${part.slice(source.length + 2)}` : part))
        .join('');
}

/** label -> colour, in order of first appearance so a rename keeps its colour. */
export function buildSpeakerColors(paragraphs: SpeakerParagraph[]) {
    const colors = new Map<string, string>();
    let next = 0;
    paragraphs.forEach(({ label }) => {
        if (!label || colors.has(label)) return;
        if (label === 'You') {
            colors.set(label, SELF_COLOR);
            return;
        }
        colors.set(label, SPEAKER_COLORS[next % SPEAKER_COLORS.length]);
        next += 1;
    });
    return colors;
}

function SpeakerName({
    label,
    color,
    onRename,
}: {
    label: string;
    color: string;
    onRename?: (from: string, to: string) => void;
}) {
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState(label);
    const inputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (editing && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [editing]);

    const commit = () => {
        setEditing(false);
        const next = cleanSpeakerName(value);
        if (next && next !== label && onRename) onRename(label, next);
        else setValue(label);
    };

    if (editing) {
        return (
            <span className="inline-flex items-center">
                <input
                    ref={inputRef}
                    aria-label={`Rename ${label}`}
                    className="w-44 rounded-md border bg-transparent px-1.5 py-0.5 text-[13px] font-medium focus:outline-none"
                    style={{ color, borderColor: color }}
                    value={value}
                    maxLength={40}
                    onChange={(event) => setValue(event.target.value)}
                    onBlur={commit}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            commit();
                        } else if (event.key === 'Escape') {
                            event.preventDefault();
                            setValue(label);
                            setEditing(false);
                        }
                    }}
                />
            </span>
        );
    }

    if (!onRename) {
        return (
            <span className="text-[13px] font-medium" style={{ color }}>{label}</span>
        );
    }

    return (
        <button
            type="button"
            className="-mx-1.5 inline-flex items-center rounded-md px-1.5 py-0.5 text-[13px] font-medium es-general-item-hover"
            style={{ color }}
            title="Rename speaker"
            onClick={() => {
                setValue(label);
                setEditing(true);
            }}
        >
            {label}
        </button>
    );
}

/** One message-style bubble, as in a chat: the transcript reads turn by turn. */
export function TranscriptBubble({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
    return (
        <p
            className="w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl border px-4 py-2.5 text-[14px] leading-relaxed"
            style={{
                backgroundColor: 'var(--input-background)',
                borderColor: 'color-mix(in srgb, var(--global-outlines) 55%, transparent)',
                color: muted ? 'var(--es-muted)' : undefined,
            }}
        >
            {children}
        </p>
    );
}

/**
 * Speaker-labelled paragraphs as chat-style bubbles: the speaker's name (in
 * their colour, click to rename) once per turn, then one bubble per paragraph.
 * Text without speakers stays plain paragraphs.
 */
export function SpeakerParagraphs({
    paragraphs,
    onRename,
    colors,
}: {
    paragraphs: SpeakerParagraph[];
    onRename?: (from: string, to: string) => void;
    /** Pass when several blocks (e.g. before and after a resume) should share colours. */
    colors?: Map<string, string>;
}) {
    const speakerColors = colors || buildSpeakerColors(paragraphs);
    return (
        <div className="es-writing-text">
            {paragraphs.map((paragraph, index) => {
                const previous = index > 0 ? paragraphs[index - 1] : null;
                const newSpeaker = !!paragraph.label && (!previous || previous.label !== paragraph.label);
                const color = paragraph.label ? (speakerColors.get(paragraph.label) || 'var(--es-text)') : 'var(--es-text)';
                const spacing = index === 0 ? '' : newSpeaker || !paragraph.label ? 'mt-4' : 'mt-1.5';
                return (
                    <div key={index} className={spacing} data-speaker={paragraph.label || undefined}>
                        {newSpeaker && paragraph.label ? (
                            <div className="mb-1 pl-1">
                                <SpeakerName label={paragraph.label} color={color} onRename={onRename} />
                            </div>
                        ) : null}
                        {paragraph.label ? (
                            <TranscriptBubble>{paragraph.text}</TranscriptBubble>
                        ) : (
                            <p className="whitespace-pre-wrap text-sm leading-relaxed">{paragraph.text}</p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
