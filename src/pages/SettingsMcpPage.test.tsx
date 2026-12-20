import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsMcpPage from './SettingsMcpPage';
import { ipcRenderer } from '../electronBridge';
import type { McpStatusSnapshot, UiSettings } from '../types';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
    },
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;

function makeSnapshot(overrides: Partial<McpStatusSnapshot> = {}): McpStatusSnapshot {
    return {
        enabled: true,
        running: true,
        binaryPath: '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli',
        socketPath: '/Users/me/.escribolt/escribolt-companion-cli.sock',
        configSnippet: JSON.stringify({
            mcpServers: {
                escribolt: {
                    command: '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli',
                    args: ['mcp'],
                },
            },
        }, null, 2),
        clients: [
            {
                id: 'claude-desktop',
                name: 'Claude Desktop',
                description: 'Anthropic desktop app for macOS',
                configPath: '/Users/me/Library/Application Support/Claude/claude_desktop_config.json',
                detected: true,
                status: 'not_connected',
                restartHint: 'Quit (⌘Q) and reopen Claude Desktop to apply the change.',
            },
            {
                id: 'claude-code',
                name: 'Claude Code',
                description: 'Anthropic CLI & coding agent',
                configPath: '/Users/me/.claude.json',
                detected: true,
                status: 'not_connected',
                restartHint: 'Start a new Claude Code session (or run /mcp) to apply the change.',
            },
            {
                id: 'codex',
                name: 'Codex',
                description: 'OpenAI Codex CLI & desktop app',
                configPath: '/Users/me/.codex/config.toml',
                detected: true,
                status: 'not_connected',
                restartHint: 'Start a new Codex session (or run /mcp) to apply the change.',
            },
            {
                id: 'cursor',
                name: 'Cursor',
                description: 'AI code editor',
                configPath: '/Users/me/.cursor/mcp.json',
                detected: true,
                status: 'connected',
                restartHint: 'Reload Cursor.',
            },
            {
                id: 'antigravity',
                name: 'Antigravity',
                description: 'Google Antigravity agent & IDE',
                configPath: '/Users/me/.gemini/config/mcp_config.json',
                detected: true,
                status: 'not_connected',
                restartHint: 'Refresh MCP Servers in Antigravity.',
            },
            {
                id: 'vscode',
                name: 'VS Code',
                description: 'Visual Studio Code (Copilot & MCP)',
                configPath: '/Users/me/Library/Application Support/Code/User/mcp.json',
                detected: true,
                status: 'not_connected',
                restartHint: 'Reload VS Code.',
            },
            {
                id: 'opencode',
                name: 'OpenCode',
                description: 'Open-source AI coding agent (CLI & desktop)',
                configPath: '/Users/me/.config/opencode/opencode.json',
                detected: true,
                status: 'not_connected',
                restartHint: 'Restart OpenCode.',
            },
            {
                id: 'windsurf',
                name: 'Windsurf',
                description: 'Codeium AI editor (Cascade)',
                configPath: '/Users/me/.codeium/windsurf/mcp_config.json',
                detected: false,
                status: 'not_connected',
                restartHint: 'Restart Windsurf.',
            },
            {
                id: 'lm-studio',
                name: 'LM Studio',
                description: 'Run local LLMs on your Mac',
                configPath: '/Users/me/.lmstudio/mcp.json',
                detected: false,
                status: 'not_connected',
                restartHint: 'Restart LM Studio.',
            },
        ],
        ...overrides,
    };
}

const baseSettings = { mcpServerEnabled: true } as UiSettings;

afterEach(() => {
    cleanup();
    invokeMock.mockReset();
});

test('when 1+ clients are connected, shows only connected clients up top and tucks remaining + JSON into Add another client', async () => {
    invokeMock.mockResolvedValue(makeSnapshot());
    const updateSettings = jest.fn(async () => {});

    render(<SettingsMcpPage settings={baseSettings} updateSettings={updateSettings} />);

    expect(await screen.findByText('Running (read-only)')).toBeTruthy();
    expect(screen.getByText('1 of 9 connected')).toBeTruthy();
    expect(screen.getByTestId('mcp-client-icon-cursor').querySelector('svg')).toBeTruthy();
    // Unconnected clients and manual JSON are collapsed by default.
    expect(screen.queryByTestId('mcp-client-icon-claude-desktop')).toBeNull();
    expect(screen.queryByTestId('mcp-manual-snippet')).toBeNull();

    // Expand "Add another client" to reveal remaining 8 clients + manual JSON.
    fireEvent.click(screen.getByRole('button', { name: /Add another client/i }));
    for (const id of ['claude-desktop', 'claude-code', 'codex', 'antigravity', 'vscode', 'opencode', 'windsurf', 'lm-studio']) {
        expect(screen.getByTestId(`mcp-client-icon-${id}`).querySelector('svg')).toBeTruthy();
    }
    expect(screen.getByTestId('mcp-manual-snippet').textContent).toContain('"escribolt"');
    expect(screen.queryByText(/claude_desktop_config\.json/)).toBeNull();
});

test('when 0 clients are connected, shows all desktop clients immediately and keeps manual JSON collapsible', async () => {
    const emptySnapshot = makeSnapshot({
        clients: makeSnapshot().clients.map((c) => ({ ...c, status: 'not_connected' as const })),
    });
    invokeMock.mockResolvedValue(emptySnapshot);
    const updateSettings = jest.fn(async () => {});

    render(<SettingsMcpPage settings={baseSettings} updateSettings={updateSettings} />);

    expect(await screen.findByTestId('mcp-client-icon-claude-desktop')).toBeTruthy();
    expect(screen.getByTestId('mcp-client-icon-cursor')).toBeTruthy();
    expect(screen.queryByTestId('mcp-manual-snippet')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Other MCP clients/i }));
    expect(screen.getByTestId('mcp-manual-snippet').textContent).toContain('"escribolt"');
});

test('toggling local MCP server calls updateSettings and refreshes status', async () => {
    invokeMock
        .mockResolvedValueOnce(makeSnapshot({ enabled: true, running: true }))
        .mockResolvedValueOnce(makeSnapshot({ enabled: false, running: false }));
    const updateSettings = jest.fn(async () => {});

    render(<SettingsMcpPage settings={baseSettings} updateSettings={updateSettings} />);
    await screen.findByText('Running (read-only)');

    fireEvent.click(screen.getByRole('switch', { name: 'Enable local MCP server' }));

    await waitFor(() => {
        expect(updateSettings).toHaveBeenCalledWith({ mcpServerEnabled: false });
    });
    expect(await screen.findByText('Stopped')).toBeTruthy();
});

test('connect and disconnect buttons open clear confirmation popups without raw config paths', async () => {
    const initial = makeSnapshot();
    const afterConnect = makeSnapshot({
        clients: initial.clients.map((c) => (c.id === 'claude-desktop' ? { ...c, status: 'connected' } : c)),
    });
    const afterDisconnect = makeSnapshot({
        clients: afterConnect.clients.map((c) => (c.id === 'cursor' ? { ...c, status: 'not_connected' } : c)),
    });

    invokeMock.mockImplementation(async (channel: string, payload?: any) => {
        if (channel === 'mcp:get-status') return initial;
        if (channel === 'mcp:connect-client' && payload?.clientId === 'claude-desktop') {
            return { status: 'success', mcpStatus: afterConnect };
        }
        if (channel === 'mcp:disconnect-client' && payload?.clientId === 'cursor') {
            return { status: 'success', mcpStatus: afterDisconnect };
        }
        return { status: 'error', message: 'unexpected' };
    });

    const updateSettings = jest.fn(async () => {});
    render(<SettingsMcpPage settings={baseSettings} updateSettings={updateSettings} />);

    await screen.findByTestId('mcp-client-status-cursor');
    fireEvent.click(screen.getByRole('button', { name: /Add another client/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Connect' })[0]);

    const connectDialog = await screen.findByRole('dialog');
    expect(connectDialog.textContent).toContain('Connected to Claude Desktop');
    expect(connectDialog.textContent).toContain('Quit and reopen Claude Desktop');
    expect(connectDialog.textContent).not.toContain('Config updated:');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Now disconnect Cursor (second Disconnect button in Connected clients).
    fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' })[1]);
    const disconnectDialog = await screen.findByRole('dialog');
    expect(disconnectDialog.textContent).toContain('Disconnected from Cursor');
    expect(disconnectDialog.textContent).toContain('Reload Cursor');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
});

test('copies manual configuration JSON and expands available tools panel', async () => {
    const writeText = jest.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
    });
    invokeMock.mockResolvedValue(makeSnapshot());
    const updateSettings = jest.fn(async () => {});

    render(<SettingsMcpPage settings={baseSettings} updateSettings={updateSettings} />);
    await screen.findByText('Running (read-only)');

    fireEvent.click(screen.getByRole('button', { name: /Add another client/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"mcpServers"'));
    });
    expect(await screen.findByText('Copied')).toBeTruthy();

    expect(screen.queryByText('search_escribolt')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Available tools/i }));
    expect(screen.getByText('get_recent_activity')).toBeTruthy();
    expect(screen.getByText('search_escribolt')).toBeTruthy();
    expect(screen.getByText('get_recording_transcript')).toBeTruthy();
});
