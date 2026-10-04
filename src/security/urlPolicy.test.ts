import {
    classifyMarkdownUrl,
    getSafeExternalUrl,
    markdownUrlTransform,
} from './urlPolicy';

describe('renderer URL policy', () => {
    it.each([
        'javascript:alert(document.domain)',
        'JaVaScRiPt:alert(1)',
        '\u0000javascript:alert(1)',
        'https://example.com/%0a',
        'data:text/html,<script>alert(1)</script>',
        'file:///etc/passwd',
        'blob:https://example.com/id',
        'vbscript:msgbox(1)',
        'escribolt://auth?token=attacker',
        '//example.com/path',
        '/relative/path',
        'https://user:password@example.com/',
    ])('rejects unsafe Markdown destination %s', (value) => {
        expect(classifyMarkdownUrl(value)).toBeNull();
        expect(markdownUrlTransform(value, 'href')).toBe('');
    });

    it('allows HTTPS and only development loopback HTTP links', () => {
        expect(getSafeExternalUrl('HTTPS://Example.com/path?q=1')).toBe('https://example.com/path?q=1');
        expect(getSafeExternalUrl('http://example.com')).toBe('');
        expect(getSafeExternalUrl('http://localhost:3000/path', { allowLoopbackHttp: true })).toBe('http://localhost:3000/path');
        expect(getSafeExternalUrl('http://example.com', { allowLoopbackHttp: true })).toBe('');
        expect(classifyMarkdownUrl('http://example.com')).toBeNull();
    });

    it('allows only canonical note and recording citations', () => {
        expect(classifyMarkdownUrl('citation://note/abc-123')).toEqual({
            kind: 'citation',
            citationKind: 'note',
            id: 'abc-123',
            url: 'citation://note/abc-123',
        });
        expect(classifyMarkdownUrl('citation://chat/abc-123')).toBeNull();
        expect(classifyMarkdownUrl('citation://note/../../secret')).toBeNull();
        expect(classifyMarkdownUrl('citation://note/abc?redirect=javascript:alert(1)')).toBeNull();
    });

    it('disables all Markdown image sources', () => {
        expect(markdownUrlTransform('https://example.com/tracker.gif', 'src')).toBe('');
    });

    it('can safely normalize a user-entered bare hostname', () => {
        expect(getSafeExternalUrl('example.com/docs', { allowBareHostname: true })).toBe('https://example.com/docs');
        expect(getSafeExternalUrl('example.com/a b', { allowBareHostname: true })).toBe('');
    });
});
