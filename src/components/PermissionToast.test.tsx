import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PermissionToast, usePermissionPrompts, INPUT_MONITORING_STATUS_EVENT } from './PermissionToast';
import { ipcRenderer } from '../electronBridge';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
        on: jest.fn(),
        removeListener: jest.fn(),
    },
    isElectronBridgeAvailable: () => true,
}));

const invoke = ipcRenderer.invoke as jest.Mock;
let listeners: Record<string, Function[]> = {};
const emit = (channel: string, payload: any) => (listeners[channel] || []).forEach((handler) => handler({}, payload));

function Harness() {
    const { prompts, openSettings, dismiss, showSystemAudioPrompt } = usePermissionPrompts();
    return (
        <div>
            <button type="button" onClick={showSystemAudioPrompt}>raise system audio</button>
            {prompts.map((prompt) => (
                <PermissionToast
                    key={prompt.kind}
                    prompt={prompt}
                    onOpenSettings={() => openSettings(prompt.kind)}
                    onDismiss={() => dismiss(prompt.kind)}
                />
            ))}
        </div>
    );
}

let inputMonitoringState: any = { status: 'granted' };
let screenStatus = 'denied';
let micStatus = 'denied';

beforeEach(() => {
    jest.useFakeTimers();
    inputMonitoringState = { status: 'granted' };
    screenStatus = 'denied';
    micStatus = 'denied';
    listeners = {};
    (ipcRenderer.on as jest.Mock).mockImplementation((channel: string, handler: Function) => {
        listeners[channel] = [...(listeners[channel] || []), handler];
    });
    (ipcRenderer.removeListener as jest.Mock).mockImplementation((channel: string, handler: Function) => {
        listeners[channel] = (listeners[channel] || []).filter((entry) => entry !== handler);
    });
    invoke.mockImplementation(async (channel: string) => {
        if (channel === 'input-monitoring:get-state') return inputMonitoringState;
        if (channel === 'permissions:get-host-app') return { hostApp: 'Escribolt', isDevelopment: false };
        if (channel === 'screen:get-access-status') return { status: screenStatus };
        if (channel === 'microphone:get-access-status') return { status: micStatus };
        return { success: true };
    });
});

afterEach(() => {
    jest.useRealTimers();
    invoke.mockReset();
});

async function renderHarness() {
    await act(async () => {
        render(<Harness />);
    });
}

describe('PermissionToast', () => {
    test('the fn prompt is one short sentence naming the app to allow', () => {
        render(
            <PermissionToast
                prompt={{ kind: 'input-monitoring', phase: 'needed', hostApp: 'Visual Studio Code', isDevelopment: true }}
                onOpenSettings={jest.fn()}
                onDismiss={jest.fn()}
                alternativeLabel="Change shortcut"
                onAlternative={jest.fn()}
            />,
        );
        const toast = screen.getByRole('status');
        expect(toast.textContent).toContain('Turn on fn shortcuts');
        expect(toast.textContent).toContain('Allow Visual Studio Code in Accessibility so the fn key can start dictation.');
        expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
        expect(toast.textContent).not.toContain('Development build');
        expect(toast.textContent).not.toContain('One-time setup');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual([
            'Open settings',
            'Change shortcut',
            'Dismiss Turn on fn shortcuts',
        ]);
    });

    test('call audio keeps its steps because the setting is hard to find', () => {
        render(
            <PermissionToast
                prompt={{ kind: 'system-audio', phase: 'needed', hostApp: 'Escribolt', isDevelopment: false }}
                onOpenSettings={jest.fn()}
                onDismiss={jest.fn()}
            />,
        );
        expect(screen.getByRole('list', { name: 'Steps' }).textContent).toContain('Turn on Escribolt');
        expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
    });
});

describe('usePermissionPrompts', () => {
    test('shows the fn toast when Input Monitoring is off, waits, then confirms', async () => {
        inputMonitoringState = { status: 'denied', hostApp: 'Escribolt', isDevelopment: false };
        await renderHarness();
        expect(screen.getByRole('heading', { name: 'Turn on fn shortcuts' })).toBeTruthy();

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
        });
        expect(invoke).toHaveBeenCalledWith('accessibility:open-settings');
        expect(screen.getByRole('status').textContent).toContain('Waiting for Accessibility');

        await act(async () => {
            emit(INPUT_MONITORING_STATUS_EVENT, { status: 'granted', hostApp: 'Escribolt' });
        });
        expect(screen.getByRole('heading', { name: 'Fn shortcuts are on' })).toBeTruthy();

        await act(async () => {
            jest.advanceTimersByTime(6000);
        });
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('dismissing hides the fn toast for the rest of the session', async () => {
        inputMonitoringState = { status: 'denied' };
        await renderHarness();
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss Turn on fn shortcuts' }));
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => {
            emit(INPUT_MONITORING_STATUS_EVENT, { status: 'denied' });
        });
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('a granted status with no toast showing stays quiet', async () => {
        await renderHarness();
        await act(async () => {
            emit(INPUT_MONITORING_STATUS_EVENT, { status: 'granted' });
        });
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('system audio toast notices when the user allows it', async () => {
        await renderHarness();
        fireEvent.click(screen.getByRole('button', { name: 'raise system audio' }));
        expect(screen.getByRole('heading', { name: 'Allow call audio' })).toBeTruthy();

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Open Privacy Settings' }));
        });
        expect(invoke).toHaveBeenCalledWith('screen:open-settings');

        screenStatus = 'granted';
        await act(async () => {
            jest.advanceTimersByTime(2000);
        });
        expect(screen.getByRole('heading', { name: 'Call audio is ready' })).toBeTruthy();
    });
});

describe('capture notices', () => {
    function NoticeHarness() {
        const { prompts, openSettings, dismiss, showSystemAudioDialog, hideSystemAudioDialog, showMicrophonePrompt } = usePermissionPrompts();
        return (
            <div>
                <button type="button" onClick={showSystemAudioDialog}>dialog</button>
                <button type="button" onClick={hideSystemAudioDialog}>ready</button>
                <button type="button" onClick={showMicrophonePrompt}>no mic</button>
                {prompts.map((prompt) => (
                    <PermissionToast key={prompt.kind} prompt={prompt} onOpenSettings={() => openSettings(prompt.kind)} onDismiss={() => dismiss(prompt.kind)} />
                ))}
            </div>
        );
    }

    test('while macOS asks about call audio, the card just explains and goes away when recording starts', async () => {
        await act(async () => { render(<NoticeHarness />); });
        fireEvent.click(screen.getByRole('button', { name: 'dialog' }));
        expect(screen.getByRole('heading', { name: 'Allow call audio' })).toBeTruthy();
        expect(screen.getByRole('status').textContent).toContain('Choose Allow in its dialog');
        expect(screen.queryByRole('button', { name: /Open/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'ready' }));
        expect(screen.queryByRole('heading', { name: 'Allow call audio' })).toBeNull();
    });

    test('a missing microphone points to Microphone settings and confirms when allowed', async () => {
        screenStatus = 'denied';
        await act(async () => { render(<NoticeHarness />); });
        fireEvent.click(screen.getByRole('button', { name: 'no mic' }));
        expect(screen.getByRole('heading', { name: 'Turn on your microphone' })).toBeTruthy();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
        });
        expect(invoke).toHaveBeenCalledWith('microphone:open-settings');
        micStatus = 'granted';
        await act(async () => { jest.advanceTimersByTime(2000); });
        expect(screen.getByRole('heading', { name: 'Microphone is on' })).toBeTruthy();
    });
});
