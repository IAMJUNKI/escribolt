import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SettingsDictationPage from './SettingsDictationPage';
import SettingsRecordingsPage from './SettingsRecordingsPage';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn().mockResolvedValue(null),
        send: jest.fn(),
        on: jest.fn(),
        removeListener: jest.fn(),
    },
    isElectronBridgeAvailable: () => false,
}));

function buildSettings(overrides: Record<string, any> = {}) {
    const { aiEngine: aiEngineOverrides = {}, ...rest } = overrides;
    return {
        mode: 'pro',
        recordingCaptureMode: 'all-audio',
        aiEngine: {
            sttProvider: 'deepgram',
            summaryProvider: 'openai',
            llmProvider: 'openai',
            sttStreamingProfile: 'nova3-monolingual',
            sttNova3Language: 'es',
            meetingLanguageMode: 'shared',
            sttDictionary: [{ term: 'Okonkwo', addedAt: null }],
            apiKeys: {},
            customProviders: [],
            ...aiEngineOverrides,
        },
        processingModes: { dictation: 'local', meetingTranscription: 'cloud', aiActions: 'local', summaries: 'local' },
        syncSettings: { strictPrivacyMode: true, cloudProcessingOptIns: { meetingTranscription: true } },
        ...rest,
    } as any;
}

const authState = { isLoggedIn: true, plan: 'pro', accessToken: 'token' } as any;

async function renderDictation(settings = buildSettings()) {
    const updateSettings = jest.fn().mockResolvedValue(undefined);
    await act(async () => {
        render(
            <SettingsDictationPage
                settings={settings}
                authState={authState}
                updateSettings={updateSettings}
            />,
        );
    });
    return { updateSettings };
}

async function renderMeetings(settings = buildSettings()) {
    const updateSettings = jest.fn().mockResolvedValue(undefined);
    await act(async () => {
        render(
            <SettingsRecordingsPage
                settings={settings}
                authState={authState}
                updateSettings={updateSettings}
                onOpenAiEngine={jest.fn()}
            />,
        );
    });
    return { updateSettings };
}

describe('Dictation tab', () => {
    test('shows where dictation runs and sends you to AI Engine to change it', async () => {
        const onOpenAiEngine = jest.fn();
        await act(async () => {
            render(<SettingsDictationPage settings={buildSettings({ mode: 'byok', processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'local', summaries: 'local' }, syncSettings: { strictPrivacyMode: false }, aiEngine: { apiKeys: { deepgram: { present: true, last4: '1234' } } } })} authState={authState} updateSettings={jest.fn()} onOpenAiEngine={onOpenAiEngine} />);
        });
        expect(screen.getByText('Runs in the cloud')).toBeTruthy();
        expect(screen.getByText('Uses your Deepgram key.')).toBeTruthy();
        expect(screen.queryAllByRole('radio')).toHaveLength(0);
        expect(screen.queryByText('Speech-to-text model')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Change in AI Engine' }));
        expect(onOpenAiEngine).toHaveBeenCalled();
    });

    test('on this Mac it says so, with the on-device description', async () => {
        await renderDictation();
        expect(screen.getByText('Runs on this Mac')).toBeTruthy();
        expect(screen.getByText('Private and works offline. Text appears when you stop talking.')).toBeTruthy();
    });

    test('shows language, with no dictionary link', async () => {
        await renderDictation();
        expect(screen.getByText('Spanish')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Open dictionary/ })).toBeNull();
    });
});

describe('Meetings tab', () => {
    test('shows where transcripts and summaries are made, with no location or model controls here', async () => {
        await renderMeetings();
        expect(screen.getByText('Runs in the cloud')).toBeTruthy();
        expect(screen.getByText('Runs on this Mac')).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Change in AI Engine' })).toHaveLength(2);
        expect(screen.queryByText('Summary model')).toBeNull();
        expect(screen.queryAllByRole('radio')).toHaveLength(0);
    });

    test('is titled Meetings and offers a meeting language override', async () => {
        const { updateSettings } = await renderMeetings();
        expect(screen.getByRole('heading', { name: 'Meetings' })).toBeTruthy();
        expect(screen.getByText(/Dictation uses Spanish/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Detect automatically' }));
        expect(updateSettings).toHaveBeenCalledWith({ aiEngine: { meetingLanguageMode: 'auto' } });
    });

    test('meeting language follows dictation when dictation detects automatically', async () => {
        await renderMeetings(buildSettings({
            aiEngine: { sttStreamingProfile: 'nova3-multilingual' },
        }));
        const detect = screen.getByRole('button', { name: 'Detect automatically' }) as HTMLButtonElement;
        expect(detect.disabled).toBe(true);
        expect(detect.getAttribute('aria-pressed')).toBe('true');
    });

    test('speaker labels offer You & Them and You & Speaker 1, 2, 3 (no Off)', async () => {
        const { updateSettings } = await renderMeetings(buildSettings({ recordingCaptureMode: 'all-audio' }));
        const group = screen.getByRole('group', { name: 'Speaker labels' });
        expect(group.textContent).not.toContain('Off');
        expect(group.querySelectorAll('button')).toHaveLength(2);
        expect(screen.getByRole('button', { name: 'You & Speaker 1, 2, 3' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByText('Transcripts show You, Speaker 1, Speaker 2, and so on.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'You & Them' }));
        expect(updateSettings).toHaveBeenCalledWith({ meetingSpeakerLabels: 'me-them' });
    });

    test('You & Them needs the mic', async () => {
        await renderMeetings(buildSettings({ recordingCaptureMode: 'system-only' }));
        expect((screen.getByRole('button', { name: 'You & Them' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByText('Capture your mic too so Escribolt can label you as You.')).toBeTruthy();
    });

    test('on this Mac, meetings get You & Them; Speaker 1, 2, 3 and live transcripts need the cloud', async () => {
        await renderMeetings(buildSettings({
            recordingCaptureMode: 'all-audio',
            processingModes: { dictation: 'local', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' },
        }));
        expect(screen.getByText(/On this Mac, your words are labelled You and everyone else Them/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'You & Them' }).getAttribute('aria-pressed')).toBe('true');
        expect((screen.getByRole('button', { name: 'You & Speaker 1, 2, 3' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('switch', { name: 'Live transcript' }) as HTMLButtonElement).disabled).toBe(true);
    });

    test('live transcript explains it uses meeting hours twice as fast', async () => {
        const { updateSettings } = await renderMeetings();
        expect(screen.getByText(/Live meetings use your meeting hours twice as fast/)).toBeTruthy();
        fireEvent.click(screen.getByRole('switch', { name: 'Live transcript' }));
        expect(updateSettings).toHaveBeenCalledWith({ meetingLiveTranscript: true });
    });

    test('live Speaker 1, 2, 3 is marked Founder-only on Pioneer', async () => {
        const settings = buildSettings({ recordingCaptureMode: 'all-audio', meetingLiveTranscript: true });
        const updateSettings = jest.fn().mockResolvedValue(undefined);
        await act(async () => {
            render(
                <SettingsRecordingsPage
                    settings={settings}
                    authState={{ isLoggedIn: true, plan: 'standard', accessToken: 'token' } as any}
                    updateSettings={updateSettings}
                />,
            );
        });
        expect(screen.getByRole('button', { name: /Speaker 1, 2, 3 · Founder/ })).toBeTruthy();
        expect(screen.getByText(/On your plan, live transcripts label You and Them/)).toBeTruthy();
    });
});
