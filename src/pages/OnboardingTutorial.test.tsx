import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('react-markdown', () => (props: any) => <>{props.children}</>);
jest.mock('remark-gfm', () => () => undefined);

const ipcHandlers = new Map<string, (...args: any[]) => void>();
const mockIpc = {
    invoke: jest.fn(async (channel: string) => {
        if (channel === 'shortcuts:get-runtime') {
            return {
                active: {
                    dictationHold: { display: 'Fn hold' },
                    dictationHandsFree: { display: 'Fn + Space toggle' },
                    quickNote: { display: 'Control + N' },
                    recordMode: { display: 'Control + R' },
                },
                localSpeech: { isLocalRoute: false, available: true },
            };
        }
        return { status: 'success' };
    }),
    on: jest.fn((channel: string, handler: (...args: any[]) => void) => ipcHandlers.set(channel, handler)),
    removeListener: jest.fn((channel: string) => ipcHandlers.delete(channel)),
    send: jest.fn(),
};

Object.defineProperty(window, 'escribolt', {
    configurable: true,
    value: {
        request: (...args: any[]) => (mockIpc.invoke as any)(...args),
        command: (...args: any[]) => (mockIpc.send as any)(...args),
        subscribe: (channel: string, listener: (...args: any[]) => void) => {
            const wrapped = (_event: any, ...args: any[]) => listener(...args);
            mockIpc.on(channel, wrapped);
            return () => (mockIpc.removeListener as any)(channel, wrapped);
        },
        openExternal: jest.fn(async () => ({ status: 'success' })),
    },
});

Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
        getUserMedia: jest.fn(async () => { throw new Error('No test microphone'); }),
        enumerateDevices: jest.fn(async () => []),
    },
});

const OnboardingTutorial = require('./OnboardingTutorial').default;

const defaultProps = {
    notes: [],
    recordings: [],
    recordModeStatus: 'idle',
    onBack: jest.fn(),
    onComplete: jest.fn(),
};

describe('OnboardingTutorial', () => {
    beforeEach(() => {
        ipcHandlers.clear();
        mockIpc.invoke.mockReset().mockImplementation(async (channel: string) => {
            if (channel === 'shortcuts:get-runtime') {
                return {
                    active: {
                        dictationHold: { display: 'Fn hold' },
                        dictationHandsFree: { display: 'Fn + Space toggle' },
                        quickNote: { display: 'Control + N' },
                        recordMode: { display: 'Control + R' },
                    },
                    localSpeech: { isLocalRoute: false, available: true },
                };
            }
            return { status: 'success' };
        });
        mockIpc.on.mockReset().mockImplementation((channel: string, handler: (...args: any[]) => void) => ipcHandlers.set(channel, handler));
        mockIpc.removeListener.mockClear();
        mockIpc.send.mockClear();
        defaultProps.onBack.mockClear();
        defaultProps.onComplete.mockClear();
    });

    it('starts with only the first of three tasks available', () => {
        render(<OnboardingTutorial {...defaultProps} />);

        expect(screen.getByText('Dictate your first sentence')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /record a meeting/i })).toBeDisabled();
        expect(screen.getByRole('button', { name: /capture a quick note/i })).toBeDisabled();
        expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
    });

    it('does not complete dictation from ordinary typing', () => {
        render(<OnboardingTutorial {...defaultProps} />);

        const textbox = screen.getByRole('textbox');
        textbox.textContent = 'Typed manually';
        fireEvent.input(textbox);

        expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
        expect(screen.queryByText(/dictation is working/i)).not.toBeInTheDocument();
    });

    it('completes dictation only after a voice lifecycle produces text', async () => {
        render(<OnboardingTutorial {...defaultProps} />);
        await waitFor(() => expect(mockIpc.on).toHaveBeenCalledWith('voice-action:status', expect.any(Function)));
        const voiceHandler = mockIpc.on.mock.calls.find(([channel]) => channel === 'voice-action:status')?.[1];

        act(() => voiceHandler?.({}, { mode: 'dictation', state: 'listening' }));
        const textbox = screen.getByRole('textbox');
        textbox.textContent = 'Dictated text';
        fireEvent.input(textbox);

        await waitFor(() => expect(screen.getByRole('button', { name: /continue/i })).toBeInTheDocument());
        expect(screen.getByText(/dictation is working/i)).toBeInTheDocument();
    });

    it('marks a task for later and advances overall tutorial progress', async () => {
        const onProgressChange = jest.fn();
        render(<OnboardingTutorial {...defaultProps} onProgressChange={onProgressChange} />);

        fireEvent.click(screen.getByRole('button', { name: /do this later/i }));

        expect(await screen.findByText('Record a meeting sample')).toBeInTheDocument();
        expect(screen.getByText('Later')).toBeInTheDocument();
        expect(onProgressChange).toHaveBeenCalledWith(1 / 3);
    });

    it('reaches the ready screen after all three tasks are skipped', async () => {
        render(<OnboardingTutorial {...defaultProps} />);

        fireEvent.click(screen.getByRole('button', { name: /do this later/i }));
        fireEvent.click(await screen.findByRole('button', { name: /do this later/i }));
        fireEvent.click(await screen.findByRole('button', { name: /do this later/i }));

        expect(await screen.findByText("You’re ready")).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /open escribolt/i }));
        expect(defaultProps.onComplete).toHaveBeenCalled();
    });

    it('guides recording phases and completes when a new transcript arrives', async () => {
        const { rerender } = render(<OnboardingTutorial {...defaultProps} />);
        fireEvent.click(screen.getByRole('button', { name: /do this later/i }));

        expect(await screen.findByRole('button', { name: /play sample/i })).toBeDisabled();
        rerender(<OnboardingTutorial {...defaultProps} recordModeStatus="capturing" />);
        expect(screen.getByRole('button', { name: /play sample/i })).toBeEnabled();

        const recording = {
            id: 'tutorial-recording',
            title: 'Recording',
            transcript: 'A sample meeting transcript.',
            summary: '',
            isCloudSynced: false,
            summaryUpdatedAt: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            route: {},
            stats: {},
        };
        rerender(<OnboardingTutorial {...defaultProps} recordings={[recording]} recordModeStatus="done" />);

        await waitFor(() => expect(screen.getByRole('button', { name: /continue/i })).toBeEnabled());
        expect(screen.getByText('A sample meeting transcript.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /generate optional summary/i })).toBeEnabled();
    });

    it('completes quick notes only after a newly saved note is detected', async () => {
        const { rerender } = render(<OnboardingTutorial {...defaultProps} />);
        fireEvent.click(screen.getByRole('button', { name: /do this later/i }));
        fireEvent.click(await screen.findByRole('button', { name: /do this later/i }));

        const note = {
            id: 'tutorial-note',
            title: 'Quick thought',
            text: 'Send the project update tomorrow.',
            colorId: 'yellow',
            folderId: '',
            createdAt: Date.now(),
            lastModified: Date.now(),
        };
        rerender(<OnboardingTutorial {...defaultProps} notes={[note]} />);

        await waitFor(() => expect(screen.getByRole('button', { name: /finish practice/i })).toBeEnabled());
        expect(screen.getByText('Send the project update tomorrow.')).toBeInTheDocument();
    });

    it('surfaces local speech warm-up state instead of presenting a false ready state', async () => {
        mockIpc.invoke.mockImplementation(async (channel: string) => {
            if (channel === 'shortcuts:get-runtime') {
                return {
                    active: {
                        dictationHold: { display: 'Fn hold' },
                        dictationHandsFree: { display: 'Fn + Space toggle' },
                        quickNote: { display: 'Control + N' },
                        recordMode: { display: 'Control + R' },
                    },
                    localSpeech: { isLocalRoute: true, available: false, status: 'warming', stage: 'loading-model' },
                };
            }
            return { status: 'success' };
        });
        render(<OnboardingTutorial {...defaultProps} />);

        expect((await screen.findAllByText('Loading model')).length).toBeGreaterThan(0);
        expect(screen.getByText(/local speech is preparing/i)).toBeInTheDocument();
    });
});
