import React, { useCallback, useEffect, useId, useState } from 'react';
import {
    AlertTriangle,
    Check,
    ChevronDown,
    Code2,
    Copy,
    FileText,
    Folder,
    MessageCircle,
    Mic,
    Plug,
    Plus,
    RefreshCw,
    ShieldCheck,
    Sparkles,
    Unplug,
    Wrench,
    X,
} from 'lucide-react';
import type { McpClientInfo, McpStatusSnapshot, UiSettings } from '../types';
import { ipcRenderer } from '../electronBridge';
import { SettingsPage, SettingsSwitch } from '../components/SettingsLayout';

export interface SettingsMcpPageProps {
    settings: UiSettings;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
}

const ACCENT = '#4CAE6B';
const ACCENT_SOFT = `color-mix(in srgb, ${ACCENT} 16%, transparent)`;
const SURFACE = 'color-mix(in srgb, var(--general-text) 5%, transparent)';
const SURFACE_STRONG = 'color-mix(in srgb, var(--general-text) 9%, transparent)';
const WARNING = '#D97706';
const WARNING_SOFT = `color-mix(in srgb, ${WARNING} 16%, transparent)`;
const DANGER = '#FF3B30';
const DANGER_SOFT = `color-mix(in srgb, ${DANGER} 14%, transparent)`;
const CLAUDE_BRAND = '#D97757';
const CLAUDE_SOFT = `color-mix(in srgb, ${CLAUDE_BRAND} 14%, transparent)`;
const VSCODE_BRAND = '#0098FF';
const VSCODE_SOFT = `color-mix(in srgb, ${VSCODE_BRAND} 14%, transparent)`;
const WINDSURF_BRAND = '#09B6A2';
const WINDSURF_SOFT = `color-mix(in srgb, ${WINDSURF_BRAND} 15%, transparent)`;
const LMSTUDIO_BRAND = '#6366F1';
const LMSTUDIO_SOFT = `color-mix(in srgb, ${LMSTUDIO_BRAND} 15%, transparent)`;

const SCOPE_CHIPS = [
    { label: 'Notes', Icon: FileText },
    { label: 'Spaces', Icon: Folder },
    { label: 'Recordings', Icon: Mic },
    { label: 'Chats', Icon: MessageCircle },
] as const;

const EXPOSED_TOOLS = [
    { name: 'escribolt_status', summary: 'Connection status and local item counts' },
    { name: 'get_recent_activity', summary: 'Unified timeline across notes, recordings, and chats by date' },
    { name: 'search_escribolt', summary: 'Keyword search across notes, recordings, and chats with date filters' },
    { name: 'list_spaces', summary: 'List folders/spaces with item counts' },
    { name: 'list_notes', summary: 'List recent notes with space and date filters' },
    { name: 'get_note', summary: 'Read full text, space, and linked recordings of one note' },
    { name: 'list_recordings', summary: 'List meetings & recordings with duration, summary, and live status' },
    { name: 'get_recording', summary: 'Read metadata, AI summary, linked note, and transcript' },
    { name: 'get_recording_transcript', summary: 'Paginate through long recording transcripts' },
    { name: 'list_chats', summary: 'List past Escribolt AI chats with space and date filters' },
    { name: 'get_chat', summary: 'Read compressed or full chat history' },
] as const;

type ActionModalState = {
    kind: 'connected' | 'updated' | 'disconnected';
    client: McpClientInfo;
};

const CLIENT_NEXT_STEPS: Record<string, {
    restartTitle: string;
    restartDetail: string;
    disconnectDetail: string;
    samplePrompt: string;
}> = {
    'claude-desktop': {
        restartTitle: 'Quit and reopen Claude Desktop',
        restartDetail: 'Press ⌘Q in Claude Desktop and open it again so it loads Escribolt.',
        disconnectDetail: 'Press ⌘Q in Claude Desktop and reopen it so Escribolt is completely unloaded.',
        samplePrompt: 'Catch me up on what I worked on in Escribolt this week.',
    },
    'claude-code': {
        restartTitle: 'Start a new Claude Code session',
        restartDetail: 'Open a fresh Claude Code session (or run /mcp) to load Escribolt.',
        disconnectDetail: 'Start a new Claude Code session (or run /mcp) for the removal to take effect.',
        samplePrompt: 'Check my recent Escribolt notes and meetings and list any open action items.',
    },
    codex: {
        restartTitle: 'Start a new Codex session',
        restartDetail: 'Open a fresh Codex CLI or Codex desktop session (or run /mcp) to load Escribolt.',
        disconnectDetail: 'Start a new Codex session (or run /mcp) for the removal to take effect.',
        samplePrompt: 'Search my Escribolt notes and meeting transcripts for recent project decisions.',
    },
    cursor: {
        restartTitle: 'Reload Cursor',
        restartDetail: 'Reload your Cursor window (or refresh servers in Cursor Settings → MCP) to activate Escribolt.',
        disconnectDetail: 'Reload your Cursor window (or refresh Cursor Settings → MCP) to finish disconnecting.',
        samplePrompt: 'Search my Escribolt notes and recordings for project specs.',
    },
    antigravity: {
        restartTitle: 'Refresh MCP Servers in Antigravity',
        restartDetail: 'Open Additional Options (…) → MCP Servers in Antigravity (or start a new conversation) to load Escribolt.',
        disconnectDetail: 'Refresh MCP Servers in Antigravity (or start a new conversation) to finish disconnecting.',
        samplePrompt: 'Catch me up on my recent Escribolt notes and meeting recordings from this week.',
    },
    vscode: {
        restartTitle: 'Reload VS Code',
        restartDetail: 'Reload your VS Code window (or run “MCP: List Servers” from the Command Palette) to start Escribolt.',
        disconnectDetail: 'Reload your VS Code window to stop using Escribolt.',
        samplePrompt: 'Search my Escribolt notes and recent meeting transcripts for architecture decisions.',
    },
    opencode: {
        restartTitle: 'Restart OpenCode',
        restartDetail: 'Start a new OpenCode session (or reopen OpenCode Desktop) to load Escribolt.',
        disconnectDetail: 'Start a new OpenCode session (or reopen OpenCode Desktop) to finish disconnecting.',
        samplePrompt: 'Look through my recent Escribolt notes and meeting transcripts for open tasks.',
    },
    windsurf: {
        restartTitle: 'Refresh MCP in Windsurf',
        restartDetail: 'Click Refresh in the Cascade MCP panel (or restart Windsurf) to load Escribolt.',
        disconnectDetail: 'Click Refresh in the Cascade MCP panel (or restart Windsurf) to finish disconnecting.',
        samplePrompt: 'Summarize my latest Escribolt meeting recording and related notes.',
    },
    'lm-studio': {
        restartTitle: 'Restart LM Studio',
        restartDetail: 'Reopen LM Studio (or check Program → Integrations) so your local models can use Escribolt tools.',
        disconnectDetail: 'Restart LM Studio to finish removing Escribolt.',
        samplePrompt: 'List my Escribolt spaces and summarize my newest notes.',
    },
};

function getClientNextSteps(client: McpClientInfo) {
    return CLIENT_NEXT_STEPS[client.id] || {
        restartTitle: `Restart ${client.name}`,
        restartDetail: client.restartHint || `Restart ${client.name} to load Escribolt.`,
        disconnectDetail: client.restartHint || `Restart ${client.name} to finish disconnecting.`,
        samplePrompt: 'What did I work on in Escribolt this week?',
    };
}

function ClaudeStarburstSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 256 257"
            aria-hidden="true"
        >
            <path
                fill={CLAUDE_BRAND}
                d="m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z"
            />
        </svg>
    );
}

function CodexLogoSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="es-general-text"
        >
            <path d="M11.217 19.384a3.501 3.501 0 0 0 6.783 -1.217v-5.167l-6 -3.35" />
            <path d="M5.214 15.014a3.501 3.501 0 0 0 4.446 5.266l4.34 -2.534v-6.946" />
            <path d="M6 7.63c-1.391 -.236 -2.787 .395 -3.534 1.689a3.474 3.474 0 0 0 1.271 4.745l4.263 2.514l6 -3.348" />
            <path d="M12.783 4.616a3.501 3.501 0 0 0 -6.783 1.217v5.067l6 3.45" />
            <path d="M18.786 8.986a3.501 3.501 0 0 0 -4.446 -5.266l-4.34 2.534v6.946" />
            <path d="M18 16.302c1.391 .236 2.787 -.395 3.534 -1.689a3.474 3.474 0 0 0 -1.271 -4.745l-4.308 -2.514l-5.955 3.42" />
        </svg>
    );
}

function CursorLogoSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="es-general-text"
        >
            <path d="M12 1.5L21.09 6.75V17.25L12 22.5L2.91 17.25V6.75L12 1.5Z" fill="currentColor" fillOpacity="0.14" />
            <path d="M12 1.5L21.09 6.75L12 12L2.91 6.75L12 1.5Z" fill="currentColor" fillOpacity="0.34" />
            <path d="M2.91 6.75L12 12V22.5L2.91 17.25V6.75Z" fill="currentColor" fillOpacity="0.22" />
            <path d="M2.91 6.75L21.09 6.75L12 12L2.91 6.75Z" fill="currentColor" fillOpacity="0.95" />
            <path d="M21.09 6.75L12 22.5V12L21.09 6.75Z" fill="currentColor" fillOpacity="0.68" />
        </svg>
    );
}

const ANTIGRAVITY_ARCH_PATH = 'M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z';

function AntigravityLogoSvg({ size = 22 }: { size?: number }) {
    const uid = useId().replace(/:/g, '');
    const maskId = `agy-mask-${uid}`;
    const blurId = `agy-blur-${uid}`;
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 112 112"
            fill="none"
            aria-hidden="true"
        >
            <defs>
                <filter id={blurId} x="-40" y="-40" width="192" height="192" filterUnits="userSpaceOnUse">
                    <feGaussianBlur stdDeviation="14" />
                </filter>
                <mask id={maskId} maskUnits="userSpaceOnUse" x="12" y="18" width="88" height="80" style={{ maskType: 'alpha' }}>
                    <path d={ANTIGRAVITY_ARCH_PATH} fill="#000000" />
                </mask>
            </defs>
            <path d={ANTIGRAVITY_ARCH_PATH} fill="#3186FF" />
            <g mask={`url(#${maskId})`}>
                <g filter={`url(#${blurId})`}>
                    <ellipse
                        cx="22.7873"
                        cy="26.8098"
                        rx="22.7873"
                        ry="26.8098"
                        transform="matrix(-0.112784 0.99362 -0.99362 -0.112781 66.2473 -15.5344)"
                        fill="#FFE432"
                    />
                    <ellipse
                        cx="96.491"
                        cy="35.1231"
                        rx="29.5007"
                        ry="30.1492"
                        transform="rotate(76.9243 96.491 35.1231)"
                        fill="#FC413D"
                    />
                    <ellipse
                        cx="11.2212"
                        cy="42.8915"
                        rx="30.22"
                        ry="33.2695"
                        transform="rotate(45.6065 11.2212 42.8915)"
                        fill="#00B95C"
                    />
                    <ellipse
                        cx="75.7546"
                        cy="104.822"
                        rx="29.0177"
                        ry="27.943"
                        transform="rotate(76.9243 75.7546 104.822)"
                        fill="#3186FF"
                    />
                </g>
            </g>
        </svg>
    );
}

function VsCodeLogoSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
        >
            <path
                fill="#0065A9"
                d="M17.57 2.2 7.8 11.15 4.02 8.27 2.25 9.15v5.7l1.77.88 3.78-2.88 9.77 8.95 4.18-1.99V4.19L17.57 2.2Z"
            />
            <path
                fill="#007ACC"
                d="M21.75 4.19 17.57 2.2v19.6l4.18-1.99V4.19Z"
            />
            <path
                fill="#1F9CF0"
                d="M17.57 2.2 4.02 15.73l-1.77-.88V9.15l1.77-.88L17.57 21.8V2.2Z"
                fillOpacity="0.88"
            />
            <path
                fill="var(--general-background)"
                d="M17.57 7.6 11.95 12l5.62 4.4V7.6Z"
                fillOpacity="0.82"
            />
        </svg>
    );
}

function OpenCodeLogoSvg({ size = 18 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={Math.round((size * 321) / 256)}
            viewBox="0 0 256 321"
            aria-hidden="true"
            className="es-general-text"
        >
            <path fill="currentColor" fillOpacity="0.28" d="M191.985 256.287H63.983V128.144h128.002z" />
            <path fill="currentColor" fillRule="evenodd" d="M192.001 64.072H63.999v192.214h128.002zM256 320.357H0V0h256z" />
        </svg>
    );
}

function WindsurfLogoSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
        >
            <path
                fill={WINDSURF_BRAND}
                d="M4.5 5.2c0-.66.54-1.2 1.2-1.2h2.2c2.1 0 3.7 1.38 4.22 3.4l.78 3.06c.22.84.98 1.44 1.85 1.44h4.75c.55 0 1 .45 1 1v.9c0 1.45-1.18 2.63-2.63 2.63h-3.67c-2.08 0-3.68-1.36-4.2-3.36l-.78-3.05A1.92 1.92 0 0 0 7.36 8.6H5.7c-.66 0-1.2-.54-1.2-1.2V5.2Z"
            />
            <path
                fill={WINDSURF_BRAND}
                fillOpacity="0.58"
                d="M3.5 11.4c0-.66.54-1.2 1.2-1.2h1.95c1.7 0 3 1.12 3.44 2.76l.56 2.12c.24.9 1.06 1.52 1.99 1.52h3.86c.55 0 1 .45 1 1v.75c0 .91-.74 1.65-1.65 1.65H11.9c-2 0-3.54-1.3-4.05-3.22l-.55-2.1a1.7 1.7 0 0 0-1.65-1.28H4.7c-.66 0-1.2-.54-1.2-1.2v-.8Z"
            />
        </svg>
    );
}

function LmStudioLogoSvg({ size = 20 }: { size?: number }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox="0 0 24 24"
            aria-hidden="true"
        >
            <rect x="3" y="4" width="18" height="16" rx="4" fill={LMSTUDIO_BRAND} fillOpacity="0.18" stroke={LMSTUDIO_BRAND} strokeWidth="1.8" />
            <path d="M7.5 9.2v5.6h3.2" fill="none" stroke={LMSTUDIO_BRAND} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M12.6 14.8V9.2l2.1 3.1 2.1-3.1v5.6" fill="none" stroke={LMSTUDIO_BRAND} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function ClientBrandIcon({ clientId }: { clientId: string }) {
    if (clientId === 'claude-desktop') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: CLAUDE_SOFT }}
            >
                <ClaudeStarburstSvg size={20} />
            </span>
        );
    }

    if (clientId === 'claude-code') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: CLAUDE_SOFT }}
            >
                <ClaudeStarburstSvg size={19} />
                <span
                    className="absolute -bottom-0.5 -right-0.5 inline-flex h-4 items-center justify-center rounded px-1 font-mono text-[9px] font-bold leading-none shadow-sm"
                    style={{
                        backgroundColor: 'var(--general-text)',
                        color: 'var(--general-background)',
                    }}
                    aria-hidden="true"
                >
                    &gt;_
                </span>
            </span>
        );
    }

    if (clientId === 'codex') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: SURFACE_STRONG }}
            >
                <CodexLogoSvg size={20} />
            </span>
        );
    }

    if (clientId === 'cursor') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: SURFACE_STRONG }}
            >
                <CursorLogoSvg size={20} />
            </span>
        );
    }

    if (clientId === 'antigravity') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: SURFACE_STRONG }}
            >
                <AntigravityLogoSvg size={22} />
            </span>
        );
    }

    if (clientId === 'vscode') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: VSCODE_SOFT }}
            >
                <VsCodeLogoSvg size={20} />
            </span>
        );
    }

    if (clientId === 'opencode') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: SURFACE_STRONG }}
            >
                <OpenCodeLogoSvg size={16} />
            </span>
        );
    }

    if (clientId === 'windsurf') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: WINDSURF_SOFT }}
            >
                <WindsurfLogoSvg size={20} />
            </span>
        );
    }

    if (clientId === 'lm-studio') {
        return (
            <span
                data-testid={`mcp-client-icon-${clientId}`}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: LMSTUDIO_SOFT }}
            >
                <LmStudioLogoSvg size={20} />
            </span>
        );
    }

    return (
        <span
            data-testid={`mcp-client-icon-${clientId}`}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl es-general-secondary-text"
            style={{ backgroundColor: SURFACE_STRONG }}
        >
            <Plug size={18} aria-hidden="true" />
        </span>
    );
}

function statusBadgeStyle(client: McpClientInfo): {
    label: string;
    style: React.CSSProperties;
    className?: string;
} {
    if (client.status === 'connected') {
        return {
            label: 'Connected',
            style: { backgroundColor: ACCENT_SOFT, color: ACCENT },
        };
    }
    if (client.status === 'outdated') {
        return {
            label: 'Path outdated',
            style: { backgroundColor: WARNING_SOFT, color: WARNING },
        };
    }
    if (client.status === 'invalid_config') {
        return {
            label: 'Config needs attention',
            style: { backgroundColor: DANGER_SOFT, color: DANGER },
        };
    }
    return {
        label: client.detected ? 'Not connected' : 'Not detected',
        style: { backgroundColor: SURFACE_STRONG },
        className: 'es-general-secondary-text',
    };
}

export default function SettingsMcpPage({ settings, updateSettings }: SettingsMcpPageProps) {
    const [mcpStatus, setMcpStatus] = useState<McpStatusSnapshot | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [busyClientId, setBusyClientId] = useState<string | null>(null);
    const [isToggling, setIsToggling] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [actionModal, setActionModal] = useState<ActionModalState | null>(null);
    const [copiedSnippet, setCopiedSnippet] = useState(false);
    const [copiedPrompt, setCopiedPrompt] = useState(false);
    const [moreClientsOpen, setMoreClientsOpen] = useState(false);
    const [manualConfigOpen, setManualConfigOpen] = useState(false);
    const [toolsOpen, setToolsOpen] = useState(false);

    const enabled = settings.mcpServerEnabled !== false;

    useEffect(() => {
        if (!actionModal) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setActionModal(null);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [actionModal]);

    const refreshStatus = useCallback(async () => {
        setIsLoading(true);
        try {
            const snapshot = await ipcRenderer.invoke('mcp:get-status') as McpStatusSnapshot;
            setMcpStatus(snapshot);
        } catch (error: any) {
            setErrorMessage(error?.message || 'Unable to check local MCP status.');
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        void refreshStatus();
    }, [refreshStatus, enabled]);

    const handleToggleEnabled = async (nextEnabled: boolean) => {
        setIsToggling(true);
        setErrorMessage(null);
        try {
            await updateSettings({ mcpServerEnabled: nextEnabled });
            const snapshot = await ipcRenderer.invoke('mcp:get-status') as McpStatusSnapshot;
            setMcpStatus(snapshot);
        } catch (error: any) {
            setErrorMessage(error?.message || 'Failed to update MCP server setting.');
        } finally {
            setIsToggling(false);
        }
    };

    const handleConnectClient = async (client: McpClientInfo) => {
        const wasUpdate = client.status === 'outdated';
        setBusyClientId(client.id);
        setErrorMessage(null);
        try {
            const result = await ipcRenderer.invoke('mcp:connect-client', { clientId: client.id });
            const nextStatus = result?.mcpStatus as McpStatusSnapshot | undefined;
            if (nextStatus) setMcpStatus(nextStatus);
            if (result?.status === 'success') {
                const updatedClient = nextStatus?.clients?.find((entry) => entry.id === client.id) || {
                    ...client,
                    status: 'connected' as const,
                };
                setCopiedPrompt(false);
                setActionModal({ kind: wasUpdate ? 'updated' : 'connected', client: updatedClient });
            } else {
                setErrorMessage(result?.message || 'Could not update client configuration.');
            }
        } catch (error: any) {
            setErrorMessage(error?.message || 'Could not connect MCP client.');
        } finally {
            setBusyClientId(null);
        }
    };

    const handleDisconnectClient = async (client: McpClientInfo) => {
        setBusyClientId(client.id);
        setErrorMessage(null);
        try {
            const result = await ipcRenderer.invoke('mcp:disconnect-client', { clientId: client.id });
            const nextStatus = result?.mcpStatus as McpStatusSnapshot | undefined;
            if (nextStatus) setMcpStatus(nextStatus);
            if (result?.status === 'success') {
                const updatedClient = nextStatus?.clients?.find((entry) => entry.id === client.id) || {
                    ...client,
                    status: 'not_connected' as const,
                };
                setActionModal({ kind: 'disconnected', client: updatedClient });
            } else {
                setErrorMessage(result?.message || 'Could not disconnect client.');
            }
        } catch (error: any) {
            setErrorMessage(error?.message || 'Could not disconnect MCP client.');
        } finally {
            setBusyClientId(null);
        }
    };

    const handleCopySamplePrompt = async (prompt: string) => {
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(prompt);
            }
            setCopiedPrompt(true);
            setTimeout(() => setCopiedPrompt(false), 2000);
        } catch (_error) {
            // Keep modal clean if clipboard is unavailable.
        }
    };

    const handleCopySnippet = async () => {
        if (!mcpStatus?.configSnippet) return;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(mcpStatus.configSnippet);
            }
            setCopiedSnippet(true);
            setTimeout(() => setCopiedSnippet(false), 2000);
        } catch (_error) {
            setErrorMessage('Could not copy snippet to clipboard.');
        }
    };

    const isRunning = Boolean(mcpStatus?.running);
    const clients = mcpStatus?.clients || [];
    const connectedCount = clients.filter((client) => client.status === 'connected').length;
    const activeClients = clients.filter((client) => client.status !== 'not_connected');
    const availableClients = clients.filter((client) => client.status === 'not_connected');
    const hasActiveClients = activeClients.length > 0;

    const statusText = isLoading && !mcpStatus
        ? 'Checking status…'
        : isRunning
            ? 'Running (read-only)'
            : enabled
                ? 'Stopped'
                : 'Disabled';

    const renderClientRow = (client: McpClientInfo) => {
        const badge = statusBadgeStyle(client);
        const isBusy = busyClientId === client.id;
        return (
            <li
                key={client.id}
                className="flex flex-col gap-3 border-b es-global-outline px-4 py-3.5 transition-colors last:border-b-0 sm:flex-row sm:items-center hover:bg-[color:var(--mcp-row-hover)]"
                style={{ ['--mcp-row-hover' as any]: SURFACE }}
            >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <ClientBrandIcon clientId={client.id} />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[15px] font-medium es-general-text">
                                {client.name}
                            </span>
                            <span
                                data-testid={`mcp-client-status-${client.id}`}
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.className || ''}`}
                                style={badge.style}
                            >
                                {client.status === 'connected' ? <Check size={10} strokeWidth={3} aria-hidden="true" /> : null}
                                {badge.label}
                            </span>
                        </div>
                        <div className="mt-0.5 text-xs es-general-secondary-text">
                            {client.description}
                        </div>
                        {client.error ? (
                            <p className="mt-1 text-[11px]" style={{ color: DANGER }}>
                                {client.error}
                            </p>
                        ) : null}
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 sm:pl-2">
                    {client.status === 'connected' ? (
                        <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDisconnectClient(client)}
                            className="inline-flex h-8 items-center rounded-full border es-global-outline px-3.5 text-[13px] font-medium es-general-text transition-colors hover:border-[#FF3B30]/40 hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-40"
                        >
                            {isBusy ? 'Working…' : 'Disconnect'}
                        </button>
                    ) : (
                        <>
                            <button
                                type="button"
                                disabled={isBusy || client.status === 'invalid_config'}
                                onClick={() => void handleConnectClient(client)}
                                className="inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-semibold shadow-sm transition-all duration-150 hover:opacity-90 active:scale-[0.97] disabled:opacity-40"
                                style={{ backgroundColor: 'var(--general-text)', color: 'var(--general-background)' }}
                            >
                                {isBusy
                                    ? 'Working…'
                                    : client.status === 'outdated'
                                        ? 'Update path'
                                        : 'Connect'}
                            </button>
                            {client.status === 'outdated' ? (
                                <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDisconnectClient(client)}
                                    className="inline-flex h-8 items-center rounded-full border es-global-outline px-3 text-[13px] font-medium es-general-secondary-text transition-colors hover:border-[#FF3B30]/40 hover:bg-[#FF3B30]/10 hover:text-[#FF3B30] disabled:opacity-40"
                                >
                                    Disconnect
                                </button>
                            ) : null}
                        </>
                    )}
                </div>
            </li>
        );
    };

    const renderManualConfigPanel = () => (
        <div className="overflow-hidden rounded-2xl border es-global-outline">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                    <span
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg es-general-secondary-text"
                        style={{ backgroundColor: SURFACE_STRONG }}
                    >
                        <Code2 size={15} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <div className="text-sm font-semibold es-general-text">Other MCP clients</div>
                        <div className="text-xs es-general-secondary-text">
                            Paste into Zed, Raycast, or any desktop client that supports stdio MCP.
                        </div>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => void handleCopySnippet()}
                    disabled={!mcpStatus?.configSnippet}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border es-global-outline px-3.5 text-xs font-medium es-general-text es-general-item-hover transition-colors disabled:opacity-40"
                >
                    {copiedSnippet
                        ? <Check size={13} style={{ color: ACCENT }} aria-hidden="true" />
                        : <Copy size={13} aria-hidden="true" />}
                    <span>{copiedSnippet ? 'Copied' : 'Copy JSON'}</span>
                </button>
            </div>
            <pre
                data-testid="mcp-manual-snippet"
                className="overflow-x-auto border-t es-global-outline px-4 py-3.5 font-mono text-xs leading-relaxed es-general-text select-all"
                style={{ backgroundColor: SURFACE }}
            >
                {mcpStatus?.configSnippet || 'Loading configuration…'}
            </pre>
        </div>
    );

    const moreClientsPreview = availableClients.length > 0
        ? `${availableClients.slice(0, 3).map((c) => c.name).join(', ')}${availableClients.length > 3 ? ', and more' : ''}, or manual JSON`
        : 'Manual JSON for Zed, Raycast, or custom stdio clients';

    return (
        <SettingsPage
            title="MCP & AI Tools"
            description="Let desktop AI apps on this Mac search and read your local Escribolt library via the Model Context Protocol."
            headerAction={(
                <button
                    type="button"
                    onClick={() => void refreshStatus()}
                    disabled={isLoading}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border es-global-outline px-3.5 text-sm font-medium es-general-text es-general-item-hover transition-colors disabled:opacity-50"
                >
                    <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
                    <span>Refresh</span>
                </button>
            )}
        >
            <div className="space-y-6">
                {/* Summary cards — matches Dictionary's twin surface card layout */}
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                                    <Plug size={16} className="es-general-secondary-text" aria-hidden="true" />
                                    <span>Local MCP server</span>
                                </div>
                                <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">
                                    Runs on this Mac over an authenticated local socket while Escribolt is open. No separate Node.js install required.
                                </p>
                            </div>
                            <div className="shrink-0">
                                <SettingsSwitch
                                    checked={enabled}
                                    disabled={isToggling}
                                    onChange={(checked) => void handleToggleEnabled(checked)}
                                    ariaLabel="Enable local MCP server"
                                />
                            </div>
                        </div>
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                            <span
                                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                                style={isRunning
                                    ? { backgroundColor: ACCENT_SOFT, color: ACCENT }
                                    : { backgroundColor: SURFACE_STRONG }}
                            >
                                <span
                                    className="inline-block h-1.5 w-1.5 rounded-full"
                                    style={{ backgroundColor: isRunning ? ACCENT : 'var(--general-secondary-text)' }}
                                    aria-hidden="true"
                                />
                                <span data-testid="mcp-server-status" className={isRunning ? undefined : 'es-general-secondary-text'}>
                                    {statusText}
                                </span>
                            </span>
                            {clients.length > 0 ? (
                                <span className="text-[11px] tabular-nums es-general-secondary-text">
                                    {connectedCount} of {clients.length} connected
                                </span>
                            ) : null}
                        </div>
                    </div>

                    <div className="flex flex-col rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                                <ShieldCheck size={16} style={{ color: ACCENT }} aria-hidden="true" />
                                <span>Private &amp; read-only</span>
                            </div>
                            <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">
                                Connected apps can never edit or delete items, and never access dictation history, API keys, or account credentials.
                            </p>
                        </div>
                        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
                            {SCOPE_CHIPS.map(({ label, Icon }) => (
                                <span
                                    key={label}
                                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium es-general-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    <Icon size={11} className="es-general-secondary-text" aria-hidden="true" />
                                    <span>{label}</span>
                                </span>
                            ))}
                        </div>
                    </div>
                </div>

                {mcpStatus?.appNeedsApplicationsInstall ? (
                    <div
                        role="note"
                        className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed es-general-text"
                        style={{
                            borderColor: 'color-mix(in srgb, #D97706 40%, transparent)',
                            backgroundColor: WARNING_SOFT,
                        }}
                    >
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" style={{ color: WARNING }} aria-hidden="true" />
                        <span>
                            Escribolt is running from a temporary disk image or download location. Drag <strong className="font-semibold">Escribolt.app</strong> into your <strong className="font-semibold">Applications</strong> folder and reopen it before connecting MCP clients so connections stay valid after restart.
                        </span>
                    </div>
                ) : null}

                {errorMessage ? (
                    <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed"
                        style={{
                            borderColor: 'color-mix(in srgb, #FF3B30 40%, transparent)',
                            backgroundColor: DANGER_SOFT,
                            color: DANGER,
                        }}
                    >
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">{errorMessage}</span>
                        <button
                            type="button"
                            aria-label="Dismiss error"
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md opacity-70 hover:opacity-100"
                            onClick={() => setErrorMessage(null)}
                        >
                            <X size={13} />
                        </button>
                    </div>
                ) : null}

                {/* Desktop clients: show only connected/active when 1+ exist; show full list on first-time setup */}
                {isLoading && !mcpStatus ? (
                    <div className="rounded-2xl border es-global-outline px-6 py-10 text-center text-sm es-general-secondary-text">
                        Detecting installed clients…
                    </div>
                ) : hasActiveClients ? (
                    <>
                        <section aria-label="Connected clients" className="space-y-3">
                            <div className="flex items-center gap-2 px-0.5">
                                <h2 className="text-sm font-semibold es-general-text">Connected clients</h2>
                                <span
                                    className="rounded-full px-2 py-px text-[11px] font-semibold tabular-nums es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    {activeClients.length}
                                </span>
                            </div>
                            <ul className="overflow-hidden rounded-2xl border es-global-outline">
                                {activeClients.map(renderClientRow)}
                            </ul>
                        </section>

                        <section aria-label="Add another client">
                            <button
                                type="button"
                                className="flex w-full items-center gap-3 rounded-2xl border es-global-outline px-4 py-3 text-left transition-colors es-general-item-hover"
                                aria-expanded={moreClientsOpen}
                                onClick={() => setMoreClientsOpen((open) => !open)}
                            >
                                <span
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    <Plus size={15} aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-2">
                                        <span className="text-sm font-semibold es-general-text">Add another client</span>
                                        {availableClients.length > 0 ? (
                                            <span
                                                className="rounded-full px-2 py-px text-[11px] font-semibold tabular-nums es-general-secondary-text"
                                                style={{ backgroundColor: SURFACE_STRONG }}
                                            >
                                                {availableClients.length}
                                            </span>
                                        ) : null}
                                    </span>
                                    <span className="mt-0.5 block truncate text-xs es-general-secondary-text">
                                        {moreClientsPreview}
                                    </span>
                                </span>
                                <ChevronDown
                                    size={16}
                                    className={`shrink-0 es-general-secondary-text transition-transform duration-150 ${moreClientsOpen ? 'rotate-180' : ''}`}
                                    aria-hidden="true"
                                />
                            </button>

                            {moreClientsOpen ? (
                                <div className="mt-3 space-y-3">
                                    {availableClients.length > 0 ? (
                                        <ul className="overflow-hidden rounded-2xl border es-global-outline">
                                            {availableClients.map(renderClientRow)}
                                        </ul>
                                    ) : null}
                                    {renderManualConfigPanel()}
                                </div>
                            ) : null}
                        </section>
                    </>
                ) : (
                    <>
                        <section aria-label="Desktop AI clients" className="space-y-3">
                            <div className="flex items-center gap-2 px-0.5">
                                <h2 className="text-sm font-semibold es-general-text">Desktop clients</h2>
                                <span
                                    className="rounded-full px-2 py-px text-[11px] font-semibold tabular-nums es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    {clients.length}
                                </span>
                            </div>
                            <ul className="overflow-hidden rounded-2xl border es-global-outline">
                                {clients.map(renderClientRow)}
                            </ul>
                        </section>

                        <section aria-label="Manual configuration">
                            <button
                                type="button"
                                className="flex w-full items-center gap-3 rounded-2xl border es-global-outline px-4 py-3 text-left transition-colors es-general-item-hover"
                                aria-expanded={manualConfigOpen}
                                onClick={() => setManualConfigOpen((open) => !open)}
                            >
                                <span
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    <Code2 size={15} aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="text-sm font-semibold es-general-text">Other MCP clients</span>
                                    <span className="mt-0.5 block text-xs es-general-secondary-text">
                                        Manual JSON for Zed, Raycast, or custom stdio clients
                                    </span>
                                </span>
                                <ChevronDown
                                    size={16}
                                    className={`shrink-0 es-general-secondary-text transition-transform duration-150 ${manualConfigOpen ? 'rotate-180' : ''}`}
                                    aria-hidden="true"
                                />
                            </button>

                            {manualConfigOpen ? (
                                <div className="mt-2">
                                    {renderManualConfigPanel()}
                                </div>
                            ) : null}
                        </section>
                    </>
                )}

                {/* Collapsible tools inventory — matches Dictionary's collapsible Filler words panel */}
                <section aria-label="Available MCP tools">
                    <button
                        type="button"
                        className="flex w-full items-center gap-3 rounded-2xl border es-global-outline px-4 py-3 text-left transition-colors es-general-item-hover"
                        aria-expanded={toolsOpen}
                        onClick={() => setToolsOpen((open) => !open)}
                    >
                        <span
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg es-general-secondary-text"
                            style={{ backgroundColor: SURFACE_STRONG }}
                        >
                            <Wrench size={15} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                                <span className="text-sm font-semibold es-general-text">Available tools</span>
                                <span
                                    className="rounded-full px-2 py-px text-[11px] font-semibold tabular-nums es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                >
                                    {EXPOSED_TOOLS.length}
                                </span>
                            </span>
                            <span className="mt-0.5 block text-xs es-general-secondary-text">
                                Read-only tools exposed to connected clients
                            </span>
                        </span>
                        <ChevronDown
                            size={16}
                            className={`shrink-0 es-general-secondary-text transition-transform duration-150 ${toolsOpen ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                        />
                    </button>

                    {toolsOpen ? (
                        <div
                            className="mt-2 grid gap-2 rounded-2xl border es-global-outline p-3 sm:grid-cols-2"
                            style={{ backgroundColor: SURFACE }}
                        >
                            {EXPOSED_TOOLS.map((tool) => (
                                <div
                                    key={tool.name}
                                    className="rounded-xl px-3 py-2"
                                    style={{ backgroundColor: 'var(--general-background)' }}
                                >
                                    <div className="font-mono text-xs font-semibold es-general-text">{tool.name}</div>
                                    <div className="mt-0.5 text-[11px] leading-snug es-general-secondary-text">{tool.summary}</div>
                                </div>
                            ))}
                        </div>
                    ) : null}
                </section>
            </div>

            {actionModal ? (() => {
                const { kind, client } = actionModal;
                const steps = getClientNextSteps(client);
                const isDisconnect = kind === 'disconnected';
                return (
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center p-4"
                        style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(2px)' }}
                        onMouseDown={(event) => {
                            if (event.target === event.currentTarget) setActionModal(null);
                        }}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="mcp-action-title"
                            aria-describedby="mcp-action-desc"
                            className="w-full max-w-md animate-fade-in rounded-2xl border es-global-outline es-general-background p-6 shadow-2xl"
                        >
                            <div className="flex items-start justify-between gap-3">
                                <div className="relative inline-flex items-center">
                                    <ClientBrandIcon clientId={client.id} />
                                    <span
                                        className="absolute -bottom-1 -right-1 inline-flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
                                        style={isDisconnect
                                            ? { backgroundColor: SURFACE_STRONG, color: 'var(--general-text)' }
                                            : { backgroundColor: ACCENT, color: '#FFFFFF' }}
                                        aria-hidden="true"
                                    >
                                        {isDisconnect ? <Unplug size={11} /> : <Check size={12} strokeWidth={3} />}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full es-general-secondary-text es-general-item-hover"
                                    aria-label="Close"
                                    onClick={() => setActionModal(null)}
                                >
                                    <X size={16} />
                                </button>
                            </div>

                            <h2 id="mcp-action-title" className="mt-4 text-lg font-semibold tracking-tight es-general-text">
                                {isDisconnect
                                    ? `Disconnected from ${client.name}`
                                    : kind === 'updated'
                                        ? `${client.name} updated`
                                        : `Connected to ${client.name}`}
                            </h2>
                            <p id="mcp-action-desc" className="mt-1.5 text-sm leading-relaxed es-general-secondary-text">
                                {isDisconnect
                                    ? `Escribolt was removed from ${client.name}. Your other integrations were left untouched.`
                                    : `Escribolt is ready to use in ${client.name} with read-only access. Your other integrations were left untouched.`}
                            </p>

                            {isDisconnect ? (
                                <div className="mt-4 rounded-xl p-4 text-xs leading-relaxed" style={{ backgroundColor: SURFACE }}>
                                    <div className="font-semibold es-general-text">{steps.restartTitle}</div>
                                    <div className="mt-0.5 es-general-secondary-text">{steps.disconnectDetail}</div>
                                </div>
                            ) : (
                                <>
                                    {!enabled ? (
                                        <div
                                            className="mt-4 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs"
                                            style={{ borderColor: 'color-mix(in srgb, #D97706 40%, transparent)', backgroundColor: WARNING_SOFT }}
                                        >
                                            <span className="es-general-text leading-snug">
                                                Your local MCP server is currently turned off. Turn it on so {client.name} can reach Escribolt.
                                            </span>
                                            <button
                                                type="button"
                                                disabled={isToggling}
                                                onClick={() => void handleToggleEnabled(true)}
                                                className="h-7 shrink-0 rounded-full px-3 text-xs font-semibold text-white transition-all hover:brightness-110 disabled:opacity-50"
                                                style={{ backgroundColor: ACCENT }}
                                            >
                                                Turn on
                                            </button>
                                        </div>
                                    ) : null}

                                    <ol className="mt-4 space-y-3 rounded-xl p-4" style={{ backgroundColor: SURFACE }}>
                                        <li className="flex items-start gap-3">
                                            <span
                                                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums"
                                                style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                                            >
                                                1
                                            </span>
                                            <div className="min-w-0 text-xs leading-relaxed">
                                                <div className="font-semibold es-general-text">{steps.restartTitle}</div>
                                                <div className="mt-0.5 es-general-secondary-text">{steps.restartDetail}</div>
                                            </div>
                                        </li>
                                        <li className="flex items-start gap-3">
                                            <span
                                                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums"
                                                style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                                            >
                                                2
                                            </span>
                                            <div className="min-w-0 text-xs leading-relaxed">
                                                <div className="font-semibold es-general-text">Keep Escribolt open in the menu bar</div>
                                                <div className="mt-0.5 es-general-secondary-text">
                                                    Your library stays local on this Mac, so Escribolt needs to be running when {client.name} queries it.
                                                </div>
                                            </div>
                                        </li>
                                        <li className="flex items-start gap-3">
                                            <span
                                                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums"
                                                style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                                            >
                                                3
                                            </span>
                                            <div className="min-w-0 flex-1 text-xs leading-relaxed">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="inline-flex items-center gap-1 font-semibold es-general-text">
                                                        <Sparkles size={12} style={{ color: ACCENT }} aria-hidden="true" />
                                                        <span>Try asking {client.name}</span>
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleCopySamplePrompt(steps.samplePrompt)}
                                                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium es-general-secondary-text es-general-item-hover"
                                                    >
                                                        {copiedPrompt
                                                            ? <Check size={11} style={{ color: ACCENT }} aria-hidden="true" />
                                                            : <Copy size={11} aria-hidden="true" />}
                                                        <span>{copiedPrompt ? 'Copied' : 'Copy'}</span>
                                                    </button>
                                                </div>
                                                <div
                                                    className="mt-1.5 rounded-lg px-2.5 py-1.5 italic es-general-text"
                                                    style={{ backgroundColor: 'var(--general-background)' }}
                                                >
                                                    “{steps.samplePrompt}”
                                                </div>
                                            </div>
                                        </li>
                                    </ol>
                                </>
                            )}

                            <div className="mt-5 flex justify-end">
                                <button
                                    type="button"
                                    autoFocus
                                    onClick={() => setActionModal(null)}
                                    className="h-9 rounded-full px-5 text-sm font-semibold transition-all duration-150 hover:opacity-90 active:scale-[0.98]"
                                    style={isDisconnect
                                        ? { backgroundColor: 'var(--general-text)', color: 'var(--general-background)' }
                                        : { backgroundColor: ACCENT, color: '#FFFFFF' }}
                                >
                                    Done
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })() : null}
        </SettingsPage>
    );
}
