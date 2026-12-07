import React from 'react';

const TRAILING_DETAILS = /^([\s\S]*\S)\s*\(([^()]{1,80})\)\s*$/;

/**
 * `li` renderer for react-markdown. In a task list item written as
 * "- [ ] Task (Owner, timing)", the trailing "(Owner, timing)" becomes a
 * small muted chip so the task itself reads first. Everything else renders as-is.
 */
export default function MarkdownListItem({ node: _node, className, children, ...props }: any) {
    const isTask = typeof className === 'string' && className.split(/\s+/).includes('task-list-item');
    if (!isTask) {
        return <li className={className} {...props}>{children}</li>;
    }

    const parts = React.Children.toArray(children);
    const lastIndex = parts.length - 1;
    const last = parts[lastIndex];
    const match = typeof last === 'string' ? last.match(TRAILING_DETAILS) : null;
    if (!match) {
        return <li className={className} {...props}>{children}</li>;
    }

    return (
        <li className={className} {...props}>
            {parts.slice(0, lastIndex)}
            {match[1]}
            <span className="es-task-meta">{match[2].trim()}</span>
        </li>
    );
}
