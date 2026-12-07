import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
        expect(mockOpenExternal).toHaveBeenCalledWith('https://docs.escribolt.com/');
    });

    it('uses real overall progress instead of starting at 25 percent', async () => {
        const { container } = renderPage();
        const progress = container.querySelector('.es-onboarding-progress-fill') as HTMLElement;
        expect(progress).toHaveStyle({ width: '0%' });

        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        expect(await screen.findByRole('heading', { name: 'Allow access' })).toBeInTheDocument();
        expect(progress).toHaveStyle({ width: '25%' });
    });

    it('keeps the Keychain check silent while it runs and shows it only when it fails', async () => {
        let failPrime: (value: any) => void = () => undefined;
        mockIpc.invoke.mockImplementation(async (channel: string): Promise<any> => {
            if (channel === 'byok:get-secure-storage-status') return { status: 'success', secureStoragePrimed: false };
            if (channel === 'byok:prime-secure-storage') return new Promise((resolve) => { failPrime = resolve; });
            return invokeIpc(channel);
        });
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        expect(await screen.findByRole('heading', { name: 'Allow access' })).toBeInTheDocument();
        await waitFor(() => expect(mockIpc.invoke).toHaveBeenCalledWith('byok:prime-secure-storage'));

        expect(screen.queryByText(/keychain|secure storage/i)).not.toBeInTheDocument();

        await act(async () => failPrime({ status: 'error' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/keychain/i);
        expect(screen.getByRole('button', { name: /retry security check/i })).toBeInTheDocument();
    });

    it('shows a just-allowed permission for a moment before moving on', async () => {
        let micAccess = 'not-determined';
        mockIpc.invoke.mockImplementation(async (channel: string): Promise<any> => {
            if (channel === 'microphone:get-access-status') return { status: micAccess };
            if (channel === 'microphone:request-access') {
                micAccess = 'granted';
                return { status: 'granted', granted: true };
            }
            return invokeIpc(channel);
        });
        const { container } = renderPage();
        const sceneLabel = () => container.querySelector('svg[role="img"][aria-label]')?.getAttribute('aria-label') || '';
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));

        fireEvent.click(await screen.findByRole('button', { name: /^allow$/i }));
        await waitFor(() => expect(screen.queryByRole('button', { name: /^allow$/i })).not.toBeInTheDocument());
        expect(sceneLabel()).toMatch(/microphone/i);

        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1000)); });
        expect(sceneLabel()).toMatch(/microphone/i);

        await waitFor(() => expect(sceneLabel()).toMatch(/system audio/i), { timeout: 2500 });
    });

    it('keeps showing an allowed permission when its row is clicked', async () => {
        const { container } = renderPage();
        const sceneLabel = () => container.querySelector('svg[role="img"][aria-label]')?.getAttribute('aria-label') || '';
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        await waitFor(() => expect(screen.getByRole('button', { name: /^continue/i })).toBeEnabled());

        await waitFor(() => expect(sceneLabel()).toMatch(/system audio/i));

        fireEvent.click(screen.getByRole('button', { name: /^microphone/i }));
        expect(sceneLabel()).toMatch(/microphone/i);

        // The permission poll runs every second; the selection must survive it.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
        expect(sceneLabel()).toMatch(/microphone/i);
        expect(screen.getByRole('button', { name: /^microphone/i })).toHaveAttribute('aria-pressed', 'true');
    });

    it('lists only the macOS permissions, without the meeting detection preference', async () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        expect(await screen.findByRole('heading', { name: 'Allow access' })).toBeInTheDocument();
        expect(screen.queryByText(/meeting detection/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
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

        fireEvent.click(screen.getByRole('radio', { name: /keep it on this mac/i }));
        expect(screen.getByRole('button', { name: /^continue$/i })).toBeEnabled();
    });

    it('uses the primary account action to start cloud authentication', async () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));
        const permissionsContinue = await screen.findByRole('button', { name: /^continue/i });
        await waitFor(() => expect(permissionsContinue).toBeEnabled(), { timeout: 4000 });
        fireEvent.click(permissionsContinue);

        fireEvent.click(await screen.findByRole('radio', { name: /use escribolt cloud/i }));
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

    it('shows speech model progress in a floating panel while the model loads', async () => {
        mockIpc.invoke.mockImplementation(async (channel: string): Promise<any> => {
            if (channel === 'runtime:local-stt-status' || channel === 'runtime:warm-local-stt') {
                return { localStt: { status: 'warming', warming: true, available: false, stage: 'loading-model' } };
            }
            return invokeIpc(channel);
        });
        renderPage();

        expect((await screen.findAllByText('Loading model')).length).toBeGreaterThan(0);
        expect(screen.getByText('Loading the speech model')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
        expect(screen.getByRole('button', { name: /speech model: .*show details/i })).toBeInTheDocument();
    });
});
