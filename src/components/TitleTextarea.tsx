import React, { forwardRef, useCallback, useLayoutEffect, useRef } from 'react';

type TitleTextareaProps = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'rows'> & {
    value: string;
    onChange: (value: string) => void;
};

/**
 * A page title that wraps onto more lines instead of being cut off in a narrow window.
 * It stays a single-line value: Enter leaves the field and pasted line breaks become spaces.
 */
const TitleTextarea = forwardRef<HTMLTextAreaElement, TitleTextareaProps>(function TitleTextarea(
    { value, onChange, onKeyDown, className = '', ...props },
    forwardedRef,
) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRefs = useCallback((node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
    }, [forwardedRef]);

    const fitHeight = useCallback(() => {
        const node = innerRef.current;
        if (!node) return;
        node.style.height = 'auto';
        node.style.height = `${node.scrollHeight}px`;
    }, []);

    useLayoutEffect(() => {
        fitHeight();
    }, [fitHeight, value]);

    useLayoutEffect(() => {
        const node = innerRef.current;
        if (!node || typeof ResizeObserver === 'undefined') return undefined;
        let lastWidth = node.clientWidth;
        const observer = new ResizeObserver(() => {
            if (node.clientWidth !== lastWidth) {
                lastWidth = node.clientWidth;
                fitHeight();
            }
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [fitHeight]);

    return (
        <textarea
            {...props}
            ref={setRefs}
            rows={1}
            value={value}
            className={`resize-none overflow-hidden ${className}`}
            onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
            onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.blur();
                }
                onKeyDown?.(event);
            }}
        />
    );
});

export default TitleTextarea;
