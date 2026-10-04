const CITATION_ID_PATTERN = /^[a-zA-Z0-9-]+$/;
const MAX_EXTERNAL_URL_LENGTH = 4096;
const ENCODED_CONTROL_CHARACTER_PATTERN = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;

export type SafeMarkdownDestination =
    | { kind: 'citation'; url: string; citationKind: 'note' | 'recording'; id: string }
    | { kind: 'external'; url: string };

function hasUnsafeCharacters(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const codePoint = value.charCodeAt(index);
        if (codePoint <= 0x1f || codePoint === 0x7f) return true;
    }
    return false;
}

function isLoopbackHostname(hostname: string): boolean {
    const normalized = hostname.toLowerCase().replace(/\.$/, '');
    return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]';
}

function isDevelopmentBuild(): boolean {
    return typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';
}

export function getSafeExternalUrl(value: unknown, {
    allowBareHostname = false,
    allowLoopbackHttp = isDevelopmentBuild(),
} = {}): string {
    let candidate = String(value || '').trim();
    if (!candidate || candidate.length > MAX_EXTERNAL_URL_LENGTH || hasUnsafeCharacters(candidate)
        || ENCODED_CONTROL_CHARACTER_PATTERN.test(candidate)) {
        return '';
    }

    if (allowBareHostname && !/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
        if (/\s/.test(candidate)) return '';
        candidate = `https://${candidate}`;
    }

    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'https:'
            && !(parsed.protocol === 'http:' && allowLoopbackHttp && isLoopbackHostname(parsed.hostname))) return '';
        if (parsed.username || parsed.password) return '';
        return parsed.toString();
    } catch (_error) {
        return '';
    }
}

export function classifyMarkdownUrl(value: unknown): SafeMarkdownDestination | null {
    const candidate = String(value || '').trim();
    if (!candidate || candidate.length > MAX_EXTERNAL_URL_LENGTH || hasUnsafeCharacters(candidate)
        || ENCODED_CONTROL_CHARACTER_PATTERN.test(candidate)) {
        return null;
    }

    const externalUrl = getSafeExternalUrl(candidate);
    if (externalUrl) {
        return { kind: 'external', url: externalUrl };
    }

    const citationMatch = /^citation:\/\/(note|recording)\/([a-zA-Z0-9-]+)$/i.exec(candidate);
    if (!citationMatch || !CITATION_ID_PATTERN.test(citationMatch[2])) return null;
    const citationKind = citationMatch[1].toLowerCase() as 'note' | 'recording';
    const id = citationMatch[2];
    return {
        kind: 'citation',
        citationKind,
        id,
        url: `citation://${citationKind}/${id}`,
    };
}

export function markdownUrlTransform(url: string, key: string): string {
    // Remote Markdown images are intentionally disabled. Besides reducing the
    // attack surface, this prevents a response from loading tracking pixels.
    if (key !== 'href') return '';
    return classifyMarkdownUrl(url)?.url || '';
}
