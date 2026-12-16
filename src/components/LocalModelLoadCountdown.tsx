import React, { useEffect, useState } from 'react';

/**
 * The local AI model is unloaded after 10 idle minutes and loads again only when a request
 * needs it. The backend estimates how long that takes (the last load, or the model's size);
 * this counts that estimate down.
 */
export function formatLocalModelLoadCountdown(estimatedMs: number, startedAt: number, now: number): string {
    const remainingMs = estimatedMs - Math.max(0, now - startedAt);
    if (remainingMs <= 0) return 'Loading the local AI model · almost ready';
    const seconds = Math.ceil(remainingMs / 1000);
    return `Loading the local AI model · about ${seconds} s left`;
}

interface LocalModelLoadCountdownProps {
    estimatedMs: number;
    startedAt: number;
    className?: string;
}

export default function LocalModelLoadCountdown({ estimatedMs, startedAt, className }: LocalModelLoadCountdownProps) {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 250);
        return () => window.clearInterval(timer);
    }, []);

    return (
        // Not a live region: it changes every second. The line it sits in says what is happening.
        <span className={className}>
            {formatLocalModelLoadCountdown(estimatedMs, startedAt, now)}
        </span>
    );
}
