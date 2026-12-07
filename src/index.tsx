import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import StickyApp from './StickyApp';
import DashboardApp from './DashboardApp';
import ProcessingModeWidget from './ProcessingModeWidget';
import LiveMeetingApp from './LiveMeetingApp';
import { ipcRenderer, isElectronBridgeAvailable } from './electronBridge';

const root = ReactDOM.createRoot(
    document.getElementById('root') as HTMLElement
);

const { hash } = window.location;
const isSticky = hash.startsWith('#sticky');
const isDashboard = hash.startsWith('#dashboard');
const isProcessingWidget = hash.startsWith('#processing-widget');
const isLiveMeeting = hash.startsWith('#live-meeting');

function installDashboardRecordModeCommandBridge() {
    if (!isDashboard || !isElectronBridgeAvailable() || window.__escriboltRecordModeCommandBridgeInstalled) {
        return;
    }

    window.__escriboltRecordModeCommandBridgeInstalled = true;
    const queuedCommands: any[] = [];
    const handlers = new Set<(payload?: any) => void>();
    let consumePendingCommandInFlight = false;

    const consumePendingCommand = async () => {
        if (consumePendingCommandInFlight) {
            return;
        }
        consumePendingCommandInFlight = true;
        try {
            const result = await ipcRenderer.invoke('record-mode:consume-pending-command');
            if (result?.command) {
                window.__escriboltRecordModeCommandBridge?.enqueue(result.command);
            }
        } catch (_error) {
            // The full main-side handler may not be registered during very early startup.
        } finally {
            consumePendingCommandInFlight = false;
        }
    };

    window.__escriboltRecordModeCommandBridge = {
        enqueue(payload: any = {}) {
            if (handlers.size === 0) {
                queuedCommands.push(payload);
                return;
            }
            handlers.forEach((handler) => handler(payload));
        },
        register(handler: (payload?: any) => void) {
            handlers.add(handler);
            const pending = queuedCommands.splice(0);
            pending.forEach((payload) => handler(payload));
            void consumePendingCommand();
            return () => {
                handlers.delete(handler);
            };
        },
    };

    ipcRenderer.on('record-mode:command-from-tray', (_event: any, payload: any = {}) => {
        window.__escriboltRecordModeCommandBridge?.enqueue(payload);
    });
    ipcRenderer.send('record-mode:command-listener-ready');
    void consumePendingCommand();
    window.setInterval(() => {
        void consumePendingCommand();
    }, 500);
}

installDashboardRecordModeCommandBridge();

// Development only: http://localhost:3000/#onboarding-preview shows onboarding with a
// fake Electron bridge (see src/dev/OnboardingPreview.tsx). Production builds drop this branch.
if (process.env.NODE_ENV === 'development' && hash.startsWith('#onboarding-preview')) {
    void import('./dev/OnboardingPreview').then(({ default: OnboardingPreview, installPreviewBridge }) => {
        installPreviewBridge();
        root.render(<OnboardingPreview />);
    });
} else root.render(
    <React.StrictMode>
        {isDashboard ? <DashboardApp /> : (isLiveMeeting ? <LiveMeetingApp /> : (isProcessingWidget ? <ProcessingModeWidget /> : (isSticky ? <StickyApp /> : <App />)))}
    </React.StrictMode>
);
