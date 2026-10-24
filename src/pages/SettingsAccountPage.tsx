import React, { useState, useEffect, useCallback } from 'react';
import type { UiSettings, AuthState, UsageSummary } from '../types';
import { SettingsPage, SettingsSection, SettingsRow } from '../components/SettingsLayout';
import { ipcRenderer } from '../electronBridge';
import { RefreshCw } from 'lucide-react';

const planComparison = [
    {
        id: 'free',
        name: 'Community',
        price: 'Free',
        cadence: 'forever',
        description: 'Local processing and BYOK for a device-first workflow.',
        features: ['Local and BYOK processing', 'Shared local vault', 'No recurring charge'],
    },
    {
        id: 'standard',
        name: 'Pioneer',
        price: '€15',
        annualPrice: '€12/mo yearly',
        cadence: 'monthly',
        description: 'Managed cloud processing for regular professional use.',
        features: ['15 hours cloud transcription/month', '3,000 cloud AI actions/month', 'Hercules model and cloud sync'],
    },
    {
        id: 'pro',
        name: 'Founder',
        price: '€30',
        annualPrice: '€24/mo yearly',
        cadence: 'monthly',
        description: 'Higher cloud limits and the full reasoning model lineup.',
        features: ['50 hours cloud transcription/month', 'Unlimited cloud AI actions', 'Hercules, Atlas, and Zeus models'],
    },
] as const;

type SubscriptionState = {
    plan?: 'free' | 'standard' | 'pro' | string;
    isPro?: boolean;
    isStandard?: boolean;
    status?: string;
    planId?: string;
    currency?: string;
    currentPeriodStart?: number | null;
    currentPeriodEnd?: number | null;
    cancelAtPeriodEnd?: boolean;
};

function formatUsagePeriod(usage: UsageSummary) {
    const parseDateValue = (value: unknown) => {
        const numeric = Number(value);
        if (Number.isFinite(numeric) && numeric > 0) {
            return new Date(numeric);
        }
        if (typeof value === 'string' && value.trim()) {
            const parsed = new Date(value);
            return Number.isNaN(parsed.getTime()) ? null : parsed;
        }
        return null;
    };

    let start = parseDateValue(usage.billingPeriodStart);
    let end = parseDateValue(usage.billingPeriodEnd);
    if ((!start || !end) && typeof usage.billingMonth === 'string' && usage.billingMonth.includes('__')) {
        const [rawStart, rawEnd] = usage.billingMonth.split('__');
        start = start || parseDateValue(rawStart);
        end = end || parseDateValue(rawEnd);
    }

    if (start && end) {
        const formatDate = new Intl.DateTimeFormat(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
        return `${formatDate.format(start)} – ${formatDate.format(end)}`;
    }

    if (/^\d{4}-\d{2}$/.test(usage.billingMonth || '')) {
        const monthDate = new Date(`${usage.billingMonth}-01T00:00:00Z`);
        if (!Number.isNaN(monthDate.getTime())) {
            return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(monthDate);
        }
    }

    return usage.billingMonth || 'Current period';
}

export interface SettingsAccountPageProps {
    settings: UiSettings;
    authState: AuthState;
    modeLabel: string;
    updateSettings: (patch: Record<string, any>) => Promise<void>;
    logout: () => void;
}

export default function SettingsAccountPage({
    settings,
    authState,
    modeLabel,
    updateSettings,
    logout,
}: SettingsAccountPageProps) {
    const [browserAuthMessage, setBrowserAuthMessage] = useState('');
    const [isModeInfoOpen, setIsModeInfoOpen] = useState(false);
    const [showByokPermissionModal, setShowByokPermissionModal] = useState(false);
    const [isByokPermissionRequestInFlight, setIsByokPermissionRequestInFlight] = useState(false);
    const [byokPermissionError, setByokPermissionError] = useState('');

    // Usage stats
    const [usage, setUsage] = useState<UsageSummary | null>(null);
    const [usageLoading, setUsageLoading] = useState(false);
    const [subscription, setSubscription] = useState<SubscriptionState | null>(null);
    const [subscriptionLoading, setSubscriptionLoading] = useState(false);
    const [isOpeningBillingPortal, setIsOpeningBillingPortal] = useState(false);
    const [isPlanTableOpen, setIsPlanTableOpen] = useState(false);
    const [isOpeningPlanCheckout, setIsOpeningPlanCheckout] = useState(false);
    const [planCheckoutMessage, setPlanCheckoutMessage] = useState('');

    const fetchUsage = useCallback(async () => {
        if (!authState.isLoggedIn || !authState.accessToken) return;
        setUsageLoading(true);
        try {
            const result = await ipcRenderer.invoke('fetch-usage-summary');
            if (result && !result.error) {
                setUsage(result);
            }
        } catch (err) {
            console.error('Failed to fetch usage:', err);
        } finally {
            setUsageLoading(false);
        }
    }, [authState.isLoggedIn, authState.accessToken]);

    const fetchSubscription = useCallback(async () => {
        if (!authState.isLoggedIn || !authState.accessToken) return;
        setSubscriptionLoading(true);
        setPlanCheckoutMessage('');
        try {
            const result = await ipcRenderer.invoke('billing:get-subscription');
            if (result && result.subscription && !result.error) {
                const rawSubscription = result.subscription;
                const resolvedPlan = rawSubscription.plan === 'pro' || rawSubscription.isPro === true
                    ? 'pro'
                    : rawSubscription.plan === 'standard' || rawSubscription.isStandard === true
                        ? 'standard'
                        : (result.plan === 'pro' || result.isPro === true
                            ? 'pro'
                            : result.plan === 'standard' || result.isStandard === true ? 'standard' : 'free');
                setSubscription({ ...rawSubscription, plan: resolvedPlan });
            } else if (result?.error) {
                setPlanCheckoutMessage(result.error);
            }
        } catch (error: any) {
            setPlanCheckoutMessage(error?.message || 'Unable to refresh plan.');
        } finally {
            setSubscriptionLoading(false);
        }
    }, [authState.isLoggedIn, authState.accessToken]);

    const refreshAccountData = useCallback(async () => {
        if (!authState.isLoggedIn || !authState.accessToken) return;
        setPlanCheckoutMessage('');
        // Refresh entitlement first so usage is calculated against the current
        // canonical plan when a Stripe webhook was delayed.
        await fetchSubscription();
        await fetchUsage();
    }, [authState.isLoggedIn, authState.accessToken, fetchSubscription, fetchUsage]);

    useEffect(() => {
        if (!authState.isLoggedIn) {
            setSubscription(null);
            return undefined;
        }
        void refreshAccountData();
        const handleFocus = () => { void refreshAccountData(); };
        window.addEventListener('focus', handleFocus);
        return () => window.removeEventListener('focus', handleFocus);
    }, [authState.isLoggedIn, refreshAccountData]);

    const openBrowserAuth = () => {
        try {
            ipcRenderer.send('open-login-flow');
            setBrowserAuthMessage('Browser opened. Complete sign up/login there, then return to Escribolt.');
        } catch (err: any) {
            setBrowserAuthMessage(err?.message || 'Unable to open browser sign up.');
        }
    };

    const handleOperationalModeChange = async (nextMode: string) => {
        if (nextMode === settings.mode) return;
        if (nextMode === 'byok' && settings.mode !== 'byok') {
            try {
                const secureStorageStatus = await ipcRenderer.invoke('byok:get-secure-storage-status');
                if (secureStorageStatus && secureStorageStatus.status === 'success' && secureStorageStatus.secureStoragePrimed) {
                    await updateSettings({ mode: 'byok' });
                    return;
                }
            } catch (_error) {
                // Fall through to confirmation modal.
            }
            setByokPermissionError('');
            setShowByokPermissionModal(true);
            return;
        }
        await updateSettings({ mode: nextMode });
    };

    const confirmByokModeSwitch = async () => {
        if (isByokPermissionRequestInFlight) return;
        setIsByokPermissionRequestInFlight(true);
        setByokPermissionError('');
        try {
            const probeResult = await ipcRenderer.invoke('byok:prime-secure-storage');
            if (!probeResult || probeResult.status !== 'success') {
                setByokPermissionError(probeResult?.message || 'Secure storage permission was not granted.');
                return;
            }
            await updateSettings({ mode: 'byok' });
            setShowByokPermissionModal(false);
        } catch (error: any) {
            setByokPermissionError(error?.message || 'Unable to enable BYOK mode.');
        } finally {
            setIsByokPermissionRequestInFlight(false);
        }
    };

    const renderUsageBar = (label: string, used: number, limit: number, unit: string) => {
        const safeLimit = Math.max(0, Number(limit) || 0);
        const safeUsed = Math.max(0, Number(used) || 0);
        const percent = safeLimit > 0 ? Math.min(100, Math.round((safeUsed / safeLimit) * 100)) : 0;
        const isHigh = percent > 80;
        const isCritical = percent > 95;
        return (
            <div className="mb-3">
                <div className="flex justify-between text-xs es-general-secondary-text mb-1">
                    <span>{label}</span>
                    <span>
                        {safeUsed.toLocaleString()} / {safeLimit.toLocaleString()} {unit}
                    </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--es-bg-tertiary, rgba(255,255,255,0.08))' }}>
                    <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                            width: `${percent}%`,
                            backgroundColor: isCritical ? '#ef4444' : isHigh ? '#f59e0b' : '#22c55e',
                        }}
                    />
                </div>
            </div>
        );
    };

    const formatSecondsAsHoursMinutes = (seconds: number) => {
        const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
        const totalMinutes = Math.floor(safeSeconds / 60);
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        return `${hours}h ${String(minutes).padStart(2, '0')}m`;
    };

    const openBillingPortal = async () => {
        if (isOpeningBillingPortal) return;
        setIsOpeningBillingPortal(true);
        setPlanCheckoutMessage('');
        try {
            const result = await ipcRenderer.invoke('billing:open-portal');
            if (!result || result.status !== 'success') {
                setPlanCheckoutMessage(result?.message || 'Unable to open billing management.');
                return;
            }
            setPlanCheckoutMessage('');
        } catch (error: any) {
            setPlanCheckoutMessage(error?.message || 'Unable to open billing management.');
        } finally {
            setIsOpeningBillingPortal(false);
        }
    };

    const openPlanCheckout = async (tier: 'standard' | 'pro') => {
        if (isOpeningPlanCheckout) return;
        setIsOpeningPlanCheckout(true);
        setPlanCheckoutMessage('');
        try {
            const result = await ipcRenderer.invoke('billing:open-checkout', {
                tier,
                plan: 'annual',
                currency: 'eur',
            });
            if (!result || result.status !== 'success') {
                setPlanCheckoutMessage(result?.message || 'Unable to open checkout.');
                return;
            }
            setPlanCheckoutMessage('Checkout opened in your browser. Return here and refresh after payment.');
        } catch (error: any) {
            setPlanCheckoutMessage(error?.message || 'Unable to open checkout.');
        } finally {
            setIsOpeningPlanCheckout(false);
        }
    };

    const isStandardEntitlement = subscription?.plan === 'standard' || subscription?.isStandard === true || authState.plan === 'standard' || usage?.plan === 'standard';
    const isProEntitlement = subscription?.plan === 'pro' || subscription?.isPro === true || authState.plan === 'pro' || usage?.plan === 'pro';
    const isSubscribed = isStandardEntitlement || isProEntitlement;
    const showTrialMeters = authState.isLoggedIn && !isSubscribed;
    const starterCreditsExhausted = showTrialMeters
        && usage?.meterMode === 'trial'
        && usage.trialEligible === false
        && (Number(usage.trialRemaining?.sttSeconds || 0) <= 0)
        && (Number(usage.trialRemaining?.aiActions || 0) <= 0);
    const subscriptionStatus = String(subscription?.status || '').toLowerCase();
    const subscriptionStatusMessage = subscriptionStatus === 'past_due' || subscriptionStatus === 'unpaid' || subscriptionStatus === 'payment_failed'
        ? 'Payment needs attention. Open Manage plan to update your payment method.'
        : subscriptionStatus === 'canceled' || subscriptionStatus === 'expired'
            ? 'This subscription has ended. Open Manage plan to restart access.'
        : subscriptionStatus === 'incomplete' || subscriptionStatus === 'incomplete_expired' || subscriptionStatus === 'pending'
                ? 'Checkout is still pending confirmation. Refresh after Stripe completes payment.'
                : '';
    const selectClass = 'h-9 min-w-[280px] rounded-md border es-global-outline bg-transparent px-3 text-sm es-general-text';
    const buttonClass = 'h-9 rounded-md border es-global-outline px-3 text-sm font-medium es-general-item-hover es-general-text disabled:opacity-60';
    const openPlanAction = async (tier: 'standard' | 'pro') => {
        if (isSubscribed) {
            await openBillingPortal();
            return;
        }
        await openPlanCheckout(tier);
    };
    const accountDescription = authState.isLoggedIn
        ? 'Manage your plan, session, and billing usage.'
        : 'Choose how Escribolt runs on this device or connect a PRO account.';
    return (
        <SettingsPage
            title="Account & Plan"
            description={accountDescription}
            headerAction={authState.isLoggedIn ? (
                <button
                    type="button"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-transparent es-general-item-hover es-general-text transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={() => void refreshAccountData()}
                    disabled={subscriptionLoading || usageLoading}
                    aria-label="Refresh account and usage"
                    title="Refresh account and usage"
                    aria-busy={subscriptionLoading || usageLoading}
                >
                    <RefreshCw size={15} className={subscriptionLoading || usageLoading ? 'animate-spin' : ''} />
                </button>
            ) : null}
        >
            <SettingsSection title="Plan">
                <SettingsRow
                    title="Current plan"
                    description={authState.email ? authState.email : 'This device is using the current local account mode.'}
                >
                    <div className="text-right">
                        <div className="text-base font-semibold es-general-text">
                            {isProEntitlement ? 'Founder Plan' : isStandardEntitlement ? 'Pioneer Plan' : modeLabel}
                        </div>
                        <div className="mt-1 text-xs es-general-secondary-text">
                            {authState.isLoggedIn ? (isProEntitlement ? 'Founder (Pro) active' : isStandardEntitlement ? 'Pioneer (Standard) active' : 'Cloud starter access — no card required') : 'Not signed in'}
                        </div>
                        {authState.isLoggedIn ? (
                            <button
                                type="button"
                                className="mt-2 text-xs font-medium text-sky-600 hover:text-sky-700 underline underline-offset-2"
                                onClick={() => setIsPlanTableOpen(true)}
                            >
                                Manage plan
                            </button>
                        ) : null}
                        {authState.isLoggedIn && subscription ? (
                            <div className="mt-2 text-xs es-general-secondary-text">
                                <div>Status: {String(subscription.status || 'unknown').replace(/_/g, ' ')}</div>
                                {subscription.currentPeriodEnd ? (
                                    <div>
                                        {subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                                    </div>
                                ) : null}
                                {subscription.cancelAtPeriodEnd ? <div className="text-amber-600">Cancellation scheduled at period end.</div> : null}
                                {subscriptionStatusMessage ? <div className="mt-1 text-amber-600">{subscriptionStatusMessage}</div> : null}
                            </div>
                        ) : authState.isLoggedIn && subscriptionLoading ? (
                            <div className="mt-2 text-xs es-general-secondary-text">Refreshing subscription status...</div>
                        ) : null}
                    </div>
                </SettingsRow>

                <SettingsRow title="Processing details" description="See how Local, BYOK, and PRO processing routes work.">
                    <button
                        type="button"
                        className={buttonClass}
                        onClick={() => setIsModeInfoOpen((previous) => !previous)}
                    >
                        {isModeInfoOpen ? 'Hide details' : 'Show details'}
                    </button>
                </SettingsRow>

                {isModeInfoOpen ? (
                    <div className="py-5 grid gap-3 md:grid-cols-3">
                        {[
                            ['Local Mode', 'Processing runs on your device. Audio and text do not leave your computer.'],
                            ['BYOK Mode', 'Processing uses your provider keys for speech, language, and voice features.'],
                            ['PRO Mode', 'Cloud processing through managed routing and account usage limits.'],
                        ].map(([title, description]) => (
                            <div key={title} className="rounded-md border es-global-outline p-3">
                                <div className="text-sm font-semibold es-general-text">{title}</div>
                                <p className="mt-1 text-xs leading-relaxed es-general-secondary-text">{description}</p>
                            </div>
                        ))}
                    </div>
                ) : null}
            </SettingsSection>

            {authState.isLoggedIn && usage ? (
                <SettingsSection title={usage.meterMode === 'trial' ? 'Cloud starter usage' : `Usage for ${formatUsagePeriod(usage)}`}>
                    <SettingsRow title="Cloud dictation & transcripts" description="Time used for cloud transcription this billing period." align="start">
                        <div className="w-[360px] max-w-full">
                            <div className="mb-1 flex justify-between text-xs es-general-secondary-text">
                                <span>{formatSecondsAsHoursMinutes(usage.stt.used)}</span>
                                <span>{formatSecondsAsHoursMinutes(usage.stt.limit)}</span>
                            </div>
                            <div className="h-2 rounded-full overflow-hidden bg-stone-500/20">
                                <div
                                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                                    style={{ width: `${usage.stt.limit > 0 ? Math.min(100, Math.round((usage.stt.used / usage.stt.limit) * 100)) : 0}%` }}
                                />
                            </div>
                        </div>
                    </SettingsRow>
                    <SettingsRow title="Cloud AI actions" description="Cloud action usage for generated answers and summaries." align="start">
                        <div className="w-[360px] max-w-full">{renderUsageBar('Actions', usage.aiActions.used, usage.aiActions.limit, usage.aiActions.unit)}</div>
                    </SettingsRow>
                    <SettingsRow
                        title="Usage data"
                        description={showTrialMeters ? `Starter credits remaining: ${usage.trialRemaining?.aiActions ?? 0} Cloud AI actions, ${formatSecondsAsHoursMinutes(usage.trialRemaining?.sttSeconds ?? 0)} cloud transcription. No card is required.` : 'Usage refreshes with Account data.'}
                    />
                    {starterCreditsExhausted ? (
                        <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm es-general-text" role="status">
                            <div className="font-semibold">Cloud starter credits used</div>
                            <div className="mt-1 text-xs es-general-secondary-text">
                                Cloud processing is paused. Your local vault remains available; open Manage plan when you are ready to continue.
                            </div>
                        </div>
                    ) : null}
                </SettingsSection>
            ) : null}

            {authState.isLoggedIn ? (
                <SettingsSection title="Session">
                    <SettingsRow
                        title="Secure storage"
                        description={authState.usingFallbackStorage ? 'Fallback storage is currently in use.' : 'Encrypted storage is available for account secrets.'}
                    >
                        <span className="text-sm font-medium es-general-text">
                            {authState.secureStorageAvailable ? 'Available' : 'Unavailable'}
                        </span>
                    </SettingsRow>
                    <SettingsRow title="Account actions" description="Manage the current authenticated session.">
                        <div className="flex flex-wrap justify-end gap-2 text-right">
                            <button className={buttonClass} onClick={() => setIsPlanTableOpen(true)}>
                                Manage plan
                            </button>
                            <button className={buttonClass} onClick={logout}>
                                Log out
                            </button>
                        </div>
                    </SettingsRow>
                </SettingsSection>
            ) : (
                <SettingsSection title="Sign in">
                    <SettingsRow title="Operational mode" description="Choose whether processing stays local or uses your own provider keys.">
                        <select
                            className={selectClass}
                            value={settings.mode}
                            onChange={(event) => { void handleOperationalModeChange(event.target.value); }}
                        >
                            <option value="local">Local Mode</option>
                            <option value="byok">BYOK Mode</option>
                        </select>
                    </SettingsRow>
                    <SettingsRow title="PRO account" description="Authentication opens in your browser. No credentials are entered inside the app.">
                        <button type="button" className={buttonClass} onClick={openBrowserAuth}>
                            Open sign up / login
                        </button>
                        {browserAuthMessage ? <div className="mt-2 text-right text-xs es-general-secondary-text">{browserAuthMessage}</div> : null}
                    </SettingsRow>
                </SettingsSection>
            )}

            {showByokPermissionModal ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/45 backdrop-blur-sm p-6"
                    onClick={() => {
                        if (isByokPermissionRequestInFlight) return;
                        setShowByokPermissionModal(false);
                        setByokPermissionError('');
                    }}
                >
                    <div
                        className="w-full max-w-lg rounded-xl border es-global-outline es-general-background shadow-xl p-5"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="text-sm font-semibold es-general-text mb-2">Enable BYOK Secure Storage</div>
                        <div className="text-sm es-general-secondary-text leading-relaxed space-y-2">
                            <p>
                                BYOK keys are encrypted at rest using macOS Keychain (`Chromium Safe Storage`).
                            </p>
                            <p>
                                To enable BYOK mode, the app will request permission to access secure key storage now.
                            </p>
                            <p>
                                Recommendation: click <strong>Always Allow</strong> in the system prompt so you do not have to approve Keychain access repeatedly.
                            </p>
                        </div>
                        {byokPermissionError ? (
                            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                                {byokPermissionError}
                            </div>
                        ) : null}
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                className="px-3 py-1.5 text-xs font-semibold rounded-md border es-global-outline bg-transparent es-general-item-hover transition-colors shadow-sm disabled:opacity-60"
                                onClick={() => {
                                    setShowByokPermissionModal(false);
                                    setByokPermissionError('');
                                }}
                                disabled={isByokPermissionRequestInFlight}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="px-3 py-1.5 text-xs font-semibold rounded-md bg-stone-900 text-white hover:bg-stone-800 transition-colors shadow-sm disabled:opacity-60"
                                onClick={() => { void confirmByokModeSwitch(); }}
                                disabled={isByokPermissionRequestInFlight}
                            >
                                {isByokPermissionRequestInFlight ? 'Requesting permission...' : 'I Understand, Continue'}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
            {isPlanTableOpen ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/45 backdrop-blur-sm p-4 sm:p-6"
                    role="presentation"
                    onClick={() => setIsPlanTableOpen(false)}
                >
                    <div
                        className="w-full max-w-4xl max-h-[min(760px,calc(100vh-2rem))] overflow-y-auto rounded-2xl border es-global-outline es-general-background shadow-2xl p-5 sm:p-6"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="manage-plan-title"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h2 id="manage-plan-title" className="text-lg font-semibold es-general-text">Manage your Escribolt plan</h2>
                                <p className="mt-1 max-w-2xl text-xs leading-relaxed es-general-secondary-text">
                                    Choose a plan below or manage your current plan.
                                </p>
                            </div>
                            <button
                                type="button"
                                className="h-8 w-8 shrink-0 rounded-md es-general-item-hover es-general-text"
                                onClick={() => setIsPlanTableOpen(false)}
                                aria-label="Close manage plan"
                            >
                                ×
                            </button>
                        </div>

                        <div className="mt-5 grid gap-3 md:grid-cols-3">
                            {planComparison.map((plan) => {
                                const isCurrent = plan.id === 'free'
                                    ? !isSubscribed
                                    : plan.id === 'standard' ? isStandardEntitlement : isProEntitlement;
                                return (
                                    <div
                                        key={plan.id}
                                        className={`relative flex flex-col rounded-xl border p-4 ${isCurrent ? 'border-sky-400 bg-sky-500/[0.06]' : 'es-global-outline'}`}
                                    >
                                        {isCurrent ? (
                                            <span className="absolute right-3 top-3 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700">Current</span>
                                        ) : null}
                                        <div className="text-sm font-semibold es-general-text">{plan.name}</div>
                                        <div className="mt-2 flex items-baseline gap-1">
                                            <span className="text-2xl font-semibold es-general-text">{plan.price}</span>
                                            {plan.id !== 'free' ? <span className="text-xs es-general-secondary-text">/ month</span> : null}
                                        </div>
                                        {'annualPrice' in plan ? <div className="mt-1 text-[11px] font-medium text-emerald-600">{plan.annualPrice} when billed annually</div> : <div className="mt-1 text-[11px] es-general-secondary-text">No card required</div>}
                                        <p className="mt-3 min-h-[42px] text-xs leading-relaxed es-general-secondary-text">{plan.description}</p>
                                        <ul className="mt-4 space-y-2 text-xs es-general-secondary-text">
                                            {plan.features.map((feature) => <li key={feature} className="flex gap-2"><span className="text-emerald-600">✓</span><span>{feature}</span></li>)}
                                        </ul>
                                        <div className="mt-5 flex-1" />
                                        {isCurrent ? (
                                            plan.id === 'free' ? (
                                                <button type="button" className={`${buttonClass} w-full`} onClick={() => setIsPlanTableOpen(false)}>Keep this plan</button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className={`${buttonClass} w-full`}
                                                    onClick={() => { void openBillingPortal(); }}
                                                    disabled={isOpeningBillingPortal}
                                                >
                                                    {isOpeningBillingPortal ? 'Opening...' : 'Manage billing'}
                                                </button>
                                            )
                                        ) : plan.id === 'standard' || plan.id === 'pro' ? (
                                            <button
                                                type="button"
                                                className="h-9 w-full rounded-md bg-sky-600 px-3 text-sm font-medium text-white shadow-sm transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
                                                disabled={isOpeningPlanCheckout || isOpeningBillingPortal}
                                                onClick={() => { void openPlanAction(plan.id); }}
                                            >
                                                {(isOpeningPlanCheckout || isOpeningBillingPortal)
                                                    ? 'Opening...'
                                                    : isSubscribed ? `Change to ${plan.name}` : `Subscribe to ${plan.name}`}
                                            </button>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                        {planCheckoutMessage ? (
                            <div className="mt-4 rounded-lg border es-global-separator bg-black/[0.03] px-3 py-2 text-xs es-general-secondary-text">
                                {planCheckoutMessage}
                            </div>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </SettingsPage>
    );
}
