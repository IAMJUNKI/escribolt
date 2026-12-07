import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Copies plain text and shows a check with "Copied" for a moment. */
export default function CopyTextButton({
    getText,
    label,
    className = '',
    style,
    iconSize = 13,
    showLabel = false,
}: {
    /** Read when clicked, so it always copies the latest text. */
    getText: () => string;
    /** e.g. "Copy transcript". */
    label: string;
    className?: string;
    style?: React.CSSProperties;
    iconSize?: number;
    /** Show the label next to the icon (otherwise only as tooltip / accessible name). */
    showLabel?: boolean;
}) {
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current);
    }, []);

    const text = getText();
    const copy = async () => {
        const value = getText();
        if (!value.trim()) return;
        try {
            await navigator.clipboard.writeText(value);
        } catch (_error) {
            return;
        }
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1800);
    };

    return (
        <button
            type="button"
            className={className}
            style={style}
            onClick={() => { void copy(); }}
            disabled={!text.trim()}
            aria-label={copied ? 'Copied' : label}
            title={copied ? 'Copied' : label}
        >
            {copied ? <Check size={iconSize} aria-hidden="true" /> : <Copy size={iconSize} aria-hidden="true" />}
            {showLabel ? <span>{copied ? 'Copied' : label}</span> : null}
        </button>
    );
}
