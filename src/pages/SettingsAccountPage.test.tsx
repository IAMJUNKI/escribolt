import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsAccountPage from './SettingsAccountPage';
import { ipcRenderer } from '../electronBridge';

jest.mock('../electronBridge', () => ({
    ipcRenderer: {
        invoke: jest.fn(),
        send: jest.fn(),
    },
}));

const invokeMock = ipcRenderer.invoke as jest.Mock;

const settings = {
    mode: 'pro',
    theme: 'white',
    onboardingCompleted: true,
    productTourVersionSeen: 0,
    launchAtLogin: false,
    quickNotePopupEnabled: true,
    meetingPromptEnabled: false,
    stickyNoteDefaultPlacement: 'top-right',
    stickyNoteDefaultColorId: 'yellow',
    model: 'qwen',
    aiEngine: { apiKeys: {} },
    processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'cloud', summaries: 'cloud' },
} as any;

function authState(plan: 'free' | 'standard' | 'pro') {
    return {
        isLoggedIn: true,
        plan,
        email: 'member@example.com',
        accessToken: 'access-token',
        secureStorageAvailable: true,
        usingFallbackStorage: false,
        lastLoginAt: Date.now(),
    } as any;
}

const usage = {
    plan: 'free',
    meterMode: 'trial',
    billingMonth: '2026-09',
    stt: { used: 0, limit: 3600 },
    aiActions: { used: 0, limit: 100, unit: 'actions' },
    trialRemaining: { aiActions: 100, sttSeconds: 3600 },
};

test('shows subscription status and routes subscribed billing actions through Manage plan', async () => {
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') {
            return {
                status: 'success',
                subscription: {
                    plan: 'pro',
                    isPro: true,
                    status: 'active',
                    currentPeriodEnd: Date.UTC(2026, 9, 1),
                    cancelAtPeriodEnd: false,
                },
            };
        }
        if (channel === 'fetch-usage-summary') return usage;
        if (channel === 'billing:open-portal') return { status: 'success' };
        return { status: 'success' };
    });

    render(
        <SettingsAccountPage
            settings={settings}
            authState={authState('pro')}
            modeLabel="PRO Mode"
            updateSettings={async () => {}}
            logout={() => {}}
        />,
    );

    expect((await screen.findAllByText('Manage plan')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('Billing:')).toBeTruthy());
    expect(screen.getByText(/Renews/)).toBeTruthy();
    fireEvent.click(screen.getAllByText('Manage plan')[0]);
    expect(await screen.findByText('Manage billing')).toBeTruthy();
    fireEvent.click(screen.getByText('Manage billing'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('billing:open-portal'));
});

test('keeps Manage plan and Account data refresh actions visible for free accounts', async () => {
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') {
            return { status: 'success', subscription: { plan: 'free', status: 'inactive' } };
        }
        if (channel === 'fetch-usage-summary') return usage;
        return { status: 'success' };
    });

    render(
        <SettingsAccountPage
            settings={settings}
            authState={authState('free')}
            modeLabel="Local Mode"
            updateSettings={async () => {}}
            logout={() => {}}
        />,
    );

    expect((await screen.findAllByText('Manage plan')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByLabelText('Refresh account and usage')).toBeTruthy());
    expect(screen.queryByText('Upgrade to Pioneer')).toBeNull();
    expect(screen.queryByText('Upgrade to Founder')).toBeNull();
});

test('opens Manage plan and routes existing subscribers to Stripe billing management', async () => {
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') {
            return { status: 'success', subscription: { plan: 'standard', isStandard: true, status: 'active' } };
        }
        if (channel === 'fetch-usage-summary') return usage;
        return { status: 'success' };
    });

    render(
        <SettingsAccountPage
            settings={settings}
            authState={authState('standard')}
            modeLabel="PRO Mode"
            updateSettings={async () => {}}
            logout={() => {}}
        />,
    );

    fireEvent.click((await screen.findAllByText('Manage plan'))[0]);
    expect(await screen.findByText('Manage your Escribolt plan')).toBeTruthy();
    expect(screen.getByText(/€12\/mo if billed yearly/)).toBeTruthy();
    expect(screen.getByText('Change to Founder')).toBeTruthy();
    expect(screen.getByText('Manage billing')).toBeTruthy();
    fireEvent.click(screen.getByText('Change to Founder'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('billing:open-portal'));
});

test('opens Stripe Checkout for a selected paid plan from a free account', async () => {
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') {
            return { status: 'success', subscription: { plan: 'free', status: 'inactive' } };
        }
        if (channel === 'fetch-usage-summary') return usage;
        if (channel === 'billing:open-checkout') return { status: 'success' };
        return { status: 'success' };
    });

    render(
        <SettingsAccountPage
            settings={settings}
            authState={authState('free')}
            modeLabel="Local Mode"
            updateSettings={async () => {}}
            logout={() => {}}
        />,
    );

    fireEvent.click((await screen.findAllByText('Manage plan'))[0]);
    fireEvent.click(await screen.findByText('Subscribe to Pioneer'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('billing:open-checkout', {
        tier: 'standard',
        plan: 'monthly',
        currency: 'eur',
    }));

    fireEvent.click(screen.getByRole('radio', { name: /Yearly/ }));
    fireEvent.click(await screen.findByText('Subscribe to Founder'));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('billing:open-checkout', {
        tier: 'pro',
        plan: 'annual',
        currency: 'eur',
    }));
});

test('shows the active processing mode and links mode changes to AI Engine', async () => {
    const onOpenAIEngine = jest.fn();
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') return { status: 'success', subscription: { plan: 'free', status: 'inactive' } };
        if (channel === 'fetch-usage-summary') return usage;
        return { status: 'success' };
    });

    render(
        <SettingsAccountPage
            settings={settings}
            authState={{ ...authState('free'), isLoggedIn: false, email: undefined, accessToken: undefined }}
            modeLabel="Local Mode"
            updateSettings={async () => {}}
            logout={() => {}}
            onOpenAIEngine={onOpenAIEngine}
        />,
    );

    expect(screen.getByText('Community Plan')).toBeTruthy();
    expect(screen.getByText('Local')).toBeTruthy();
    fireEvent.click(screen.getByText('Configure'));
    expect(onOpenAIEngine).toHaveBeenCalledTimes(1);
});

test('opens "Manage your Escribolt plan" right away when asked (Change plan from a meeting)', async () => {
    invokeMock.mockImplementation(async (channel: string) => {
        if (channel === 'billing:get-subscription') {
            return { status: 'success', subscription: { plan: 'free', status: 'inactive' } };
        }
        if (channel === 'fetch-usage-summary') return usage;
        return { status: 'success' };
    });
    const onPlanTableOpened = jest.fn();
    render(
        <SettingsAccountPage
            settings={settings}
            authState={authState('free')}
            modeLabel="PRO Mode"
            updateSettings={async () => {}}
            logout={() => {}}
            openPlanTable
            onPlanTableOpened={onPlanTableOpened}
        />,
    );
    expect(await screen.findByRole('dialog', { name: 'Manage your Escribolt plan' })).toBeTruthy();
    expect(onPlanTableOpened).toHaveBeenCalled();
});
