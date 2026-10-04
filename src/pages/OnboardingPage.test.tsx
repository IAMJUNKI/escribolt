import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('react-markdown', () => ({ children }: { children: React.ReactNode }) => <>{children}</>);
jest.mock('remark-gfm', () => () => undefined);

let permissionMode: 'granted' | 'denied' = 'granted';
const invokeIpc = async (channel: string) => {
    if (channel === 'microphone:get-access-status') return { status: permissionMode };
    if (channel === 'microphone:request-access') return { status: permissionMode, granted: permissionMode === 'granted' };
    if (channel === 'accessibility:get-access-status') return { status: 'granted' };
    if (channel === 'fn-listener:get-access-status') return { status: 'granted' };
    if (channel === 'screen:get-access-status') return { status: 'granted' };
    if (channel === 'byok:get-secure-storage-status') return { status: 'success', secureStoragePrimed: true };
    if (channel === 'byok:prime-secure-storage') return { status: 'success' };
    return { status: 'success' };
};
const mockIpc = {
    invoke: jest.fn(invokeIpc),
    on: jest.fn(),
    removeListener: jest.fn(),
    send: jest.fn(),
};
const mockOpenExternal = jest.fn(async () => ({ status: 'success' as const }));

Object.defineProperty(window, 'escribolt', {
    configurable: true,
    value: {
        request: (...args: any[]) => (mockIpc.invoke as any)(...args),
        command: (...args: any[]) => (mockIpc.send as any)(...args),
        subscribe: (channel: string, listener: (...args: any[]) => void) => {
            const wrapped = (_event: any, ...args: any[]) => listener(...args);
            mockIpc.on(channel, wrapped);
            return () => mockIpc.removeListener(channel, wrapped);
        },
        openExternal: mockOpenExternal,
    },
});

const OnboardingPage = require('./OnboardingPage').default;

const settings = {
    mode: 'local',
    theme: 'black',
    onboardingCompleted: false,
    productTourVersionSeen: 0,
    meetingPromptEnabled: false,
    shortcuts: {},
} as any;

const authState = {
    isLoggedIn: false,
    plan: 'free',
    secureStorageAvailable: true,
    usingFallbackStorage: false,
    lastLoginAt: null,
} as any;

const renderPage = () => render(
    <OnboardingPage
        settings={settings}
        updateSettings={jest.fn(async () => undefined)}
        onComplete={jest.fn()}
        authState={authState}
        notes={[]}
        recordings={[]}
        recordModeStatus="idle"
    />,
);

describe('OnboardingPage setup flow', () => {
    beforeEach(() => {
        permissionMode = 'granted';
        mockIpc.invoke.mockReset().mockImplementation(invokeIpc);
        mockIpc.send.mockClear();
        mockOpenExternal.mockClear();
    });

    it('opens the welcome link through the validated desktop bridge', () => {
        renderPage();
        fireEvent.click(screen.getByRole('link', { name: /learn more about escribolt/i }));
        expect(mockOpenExternal).toHaveBeenCalledWith('https://escribolt.app/');
    });

    it('uses real overall progress instead of starting at 25 percent', async () => {
        const { container } = renderPage();
        const progress = container.querySelector('.es-onboarding-progress-fill') as HTMLElement;
        expect(progress).toHaveStyle({ width: '0%' });

        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        expect(await screen.findByText('Application Permissions')).toBeInTheDocument();
        expect(progress).toHaveStyle({ width: '25%' });
    });

    it('requires an explicit account mode and exposes one primary action', async () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));

        const permissionsContinue = await screen.findByRole('button', { name: /^continue/i });
        // Keep the failure diagnostic compact if a permission mock stops matching a channel.
        await waitFor(() => expect(mockIpc.invoke.mock.calls.map(([channel]) => channel)).toContain('screen:get-access-status'), { timeout: 4000 });
        await waitFor(() => expect(permissionsContinue).toBeEnabled(), { timeout: 4000 });
        fireEvent.click(permissionsContinue);

        const chooseMode = await screen.findByRole('button', { name: /^continue$/i });
        expect(chooseMode).toBeDisabled();
        expect(screen.queryByRole('button', { name: /skip sign in/i })).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Local / BYOK'));
        expect(screen.getByRole('button', { name: /^continue$/i })).toBeEnabled();
    });

    it('uses the primary account action to start cloud authentication', async () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        const permissionsContinue = await screen.findByRole('button', { name: /^continue/i });
        await waitFor(() => expect(permissionsContinue).toBeEnabled(), { timeout: 4000 });
        fireEvent.click(permissionsContinue);

        fireEvent.click(await screen.findByText('Cloud — Starter access'));
        fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
        expect(mockIpc.send).toHaveBeenCalledWith('open-login-flow');
    });

    it('shows a contextual recovery action for denied microphone access', async () => {
        permissionMode = 'denied';
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));

        expect(await screen.findByRole('button', { name: /open system settings/i }, { timeout: 4000 })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^continue/i })).toBeDisabled();
    });
});
