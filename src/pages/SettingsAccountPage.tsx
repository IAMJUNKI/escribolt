import React, { useState, useEffect, useCallback } from 'react';
import type { UiSettings, AuthState, UsageSummary } from '../types';
import { SettingsPage } from '../components/SettingsLayout';
import { ipcRenderer } from '../electronBridge';
import { ArrowRight, Check, CheckCircle2, Cloud, CloudOff, Cpu, KeyRound, Lock, LogOut, Mic, RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles, User, X } from 'lucide-react';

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
        annualPrice: '€12',
        annualTotal: '€144',
        cadence: 'monthly',
        description: 'Managed cloud processing for regular professional use.',
        features: ['15 hours cloud transcription/month', '3,000 cloud AI actions/month', 'Hercules model and cloud sync'],
    },
    {
        id: 'pro',
        name: 'Founder',
        price: '€30',
        annualPrice: '€24',
        annualTotal: '€288',
        cadence: 'monthly',
        description: 'Higher cloud limits and the full reasoning model lineup.',
        features: ['50 hours cloud transcription/month', 'Unlimited cloud AI actions', 'Hercules, Atlas, and Zeus models'],
    },
] as const;

const communityBenefits = [
    { label: 'Local models', detail: 'Run transcription and AI workflows on your Mac.', icon: Cpu },
    { label: 'Private local mode', detail: 'Keep audio and text on this Mac when you choose Local.', icon: ShieldCheck },
    { label: 'Works without Wi-Fi', detail: 'Use local workflows wherever you are.', icon: CloudOff },
    { label: 'Bring your own keys', detail: 'Connect your own provider when you want cloud models.', icon: KeyRound },
] as const;

const accountBenefits = [
    { label: 'Cloud starter access', detail: 'Try faster transcriptions and models, no card required.', icon: Cloud },
    { label: 'Sync across devices', detail: 'Keep your workspace available wherever you sign in.', icon: RefreshCw },
    { label: 'Switch modes anytime', detail: 'Choose Local, BYOK, or PRO in AI Engine.', icon: SlidersHorizontal },
    { label: 'Plan and usage controls', detail: 'Review limits and manage billing in one place.', icon: CheckCircle2 },
] as const;

const ACCENT = '#4CAE6B';
const ACCENT_SOFT = `color-mix(in srgb, ${ACCENT} 16%, transparent)`;
const SURFACE = 'color-mix(in srgb, var(--general-text) 5%, transparent)';
const SURFACE_STRONG = 'color-mix(in srgb, var(--general-text) 9%, transparent)';
const INVERTED = { backgroundColor: 'var(--general-text)', color: 'var(--general-background)' };

type IncludedTab = 'community' | 'account';
type BillingInterval = 'monthly' | 'annual';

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
    onOpenAIEngine?: () => void;
    /** Open "Manage your Escribolt plan" right away (e.g. credits ran out mid-meeting). */
    openPlanTable?: boolean;
    onPlanTableOpened?: () => void;
}

export default function SettingsAccountPage({
    settings,
    authState,
    modeLabel,
    updateSettings,
    logout,
    onOpenAIEngine,
    openPlanTable = false,
    onPlanTableOpened,
}: SettingsAccountPageProps) {
    // Usage stats
    const [usage, setUsage] = useState<UsageSummary | null>(null);
    const [usageLoading, setUsageLoading] = useState(false);
    const [subscription, setSubscription] = useState<SubscriptionState | null>(null);
    const [subscriptionLoading, setSubscriptionLoading] = useState(false);
    const [isOpeningBillingPortal, setIsOpeningBillingPortal] = useState(false);
    const [isPlanTableOpen, setIsPlanTableOpen] = useState(false);
    const [isOpeningPlanCheckout, setIsOpeningPlanCheckout] = useState(false);
    const [planCheckoutMessage, setPlanCheckoutMessage] = useState('');
    const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
    const [includedTab, setIncludedTab] = useState<IncludedTab | null>(null);

    useEffect(() => {
        if (!openPlanTable) return;
        setIsPlanTableOpen(true);
        if (onPlanTableOpened) onPlanTableOpened();
    }, [openPlanTable, onPlanTableOpened]);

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

    useEffect(() => {
        if (!isPlanTableOpen) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsPlanTableOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isPlanTableOpen]);

    const openBrowserAuth = () => {
        ipcRenderer.send('open-login-flow');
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
                plan: billingInterval,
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
    const openPlanAction = async (tier: 'standard' | 'pro') => {
        if (isSubscribed) {
            await openBillingPortal();
            return;
        }
        await openPlanCheckout(tier);
    };
    const currentPlanLabel = isProEntitlement
        ? 'Founder Plan'
        : isStandardEntitlement
            ? 'Pioneer Plan'
            : 'Community Plan';
    const currentPlanFeatures = isProEntitlement
        ? planComparison[2].features
        : isStandardEntitlement
            ? planComparison[1].features
            : planComparison[0].features;
    const accountStatusLabel = authState.isLoggedIn
        ? (isProEntitlement ? 'Founder active' : isStandardEntitlement ? 'Pioneer active' : 'Starter access')
        : 'Community access';
    const accountTabLabel = authState.isLoggedIn && isSubscribed ? 'Your plan' : 'With an account';
    const activeIncludedTab: IncludedTab = includedTab || (authState.isLoggedIn && isSubscribed ? 'account' : 'community');
    const includedRows: Array<{ label: string; detail?: string; icon: React.ComponentType<{ size?: number }> }> =
        activeIncludedTab === 'community'
            ? [...communityBenefits]
            : authState.isLoggedIn && isSubscribed
                ? currentPlanFeatures.map((feature) => ({ label: feature, icon: Check }))
                : [...accountBenefits];
    const includedCaption = activeIncludedTab === 'community'
        ? 'A capable private workspace before you ever need an account.'
        : authState.isLoggedIn && isSubscribed
            ? 'Your plan is ready when you want more managed cloud capacity.'
            : authState.isLoggedIn
                ? 'Your account adds optional cloud access while your local workspace stays available.'
                : 'Start locally, then add optional cloud access, sync, and plan controls when you need them.';
    const modeDisplay = modeLabel === 'Free / Local Mode' || modeLabel === 'Local Mode' ? 'Local' : modeLabel;
    const isRefreshing = subscriptionLoading || usageLoading;

    const pillButton = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-all duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50';
    const primaryButton = `${pillButton} shadow-sm hover:opacity-90`;
    const outlineButton = `${pillButton} border es-global-outline font-medium es-general-text es-general-item-hover`;
    const accentButton = `${pillButton} text-white hover:brightness-110`;

    const usageCard = (
        Icon: React.ComponentType<{ size?: number; className?: string }>,
        title: string,
        detail: string,
        used: number,
        limit: number,
        format: (value: number) => string,
        unit = '',
    ) => {
        const safeLimit = Math.max(0, Number(limit) || 0);
        const safeUsed = Math.max(0, Number(used) || 0);
        const percent = safeLimit > 0 ? Math.min(100, Math.round((safeUsed / safeLimit) * 100)) : 0;
        return (
            <div className="flex flex-col rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                    <Icon size={16} className="es-general-secondary-text" />
                    {title}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">{detail}</p>
                <div className="mt-auto pt-4">
                    <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xl font-semibold tabular-nums tracking-tight es-general-text">{format(safeUsed)}</span>
                        <span className="text-xs tabular-nums es-general-secondary-text">of {format(safeLimit)}{unit ? ` ${unit}` : ''}</span>
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded-full" style={{ backgroundColor: SURFACE_STRONG }}>
                        <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${percent}%`, backgroundColor: percent > 95 ? '#FF3B30' : percent > 80 ? '#D9822B' : ACCENT }}
                        />
                    </div>
                </div>
            </div>
        );
    };

    const includedTabButton = (key: IncludedTab, label: string) => {
        const active = activeIncludedTab === key;
        return (
            <button
                key={key}
                type="button"
                aria-pressed={active}
                className={`inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium transition-all duration-150 ${
                    active ? 'es-general-text shadow-sm' : 'es-general-secondary-text hover:opacity-80'
                }`}
                style={active ? { backgroundColor: 'var(--general-background)' } : undefined}
                onClick={() => setIncludedTab(key)}
            >
                {label}
            </button>
        );
    };

    return (
        <SettingsPage
            title="Account & Plan"
            description="Your plan, cloud usage, and what is included."
            headerAction={authState.isLoggedIn ? (
                <button
                    type="button"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg es-general-secondary-text es-general-item-hover transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={() => void refreshAccountData()}
                    disabled={isRefreshing}
                    aria-label="Refresh account and usage"
                    title="Refresh account and usage"
                    aria-busy={isRefreshing}
                >
                    <RefreshCw size={15} className={isRefreshing ? 'animate-spin' : ''} />
                </button>
            ) : null}
        >
            <div className="space-y-6">
                {/* Plan */}
                <div className="rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                    <div className="flex flex-wrap items-center gap-4">
                        <span
                            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-semibold"
                            style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                            aria-hidden="true"
                        >
                            {authState.email ? authState.email.trim().charAt(0).toUpperCase() : <User size={20} />}
                        </span>
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xl font-semibold tracking-tight es-general-text">{currentPlanLabel}</span>
                                <span
                                    className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                    style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                                >
                                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                    {accountStatusLabel}
                                </span>
                            </div>
                            <div className="mt-0.5 truncate text-sm es-general-secondary-text">
                                {authState.email || 'Not signed in. Everything runs on this Mac.'}
                            </div>
                        </div>
                        {authState.isLoggedIn ? (
                            <button type="button" className={primaryButton} style={INVERTED} onClick={() => setIsPlanTableOpen(true)}>
                                Manage plan
                            </button>
                        ) : (
                            <button type="button" className={primaryButton} style={INVERTED} onClick={openBrowserAuth}>
                                Sign in / create account
                            </button>
                        )}
                    </div>

                    {authState.isLoggedIn && subscription ? (
                        <div className="mt-4 border-t pt-3 text-xs es-general-secondary-text" style={{ borderColor: SURFACE_STRONG }}>
                            <span className="font-medium es-general-text">Billing:</span> {String(subscription.status || 'unknown').replace(/_/g, ' ')}
                            {subscription.currentPeriodEnd ? ` · ${subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${new Date(subscription.currentPeriodEnd).toLocaleDateString()}` : ''}
                            {subscription.cancelAtPeriodEnd ? <span className="ml-1 text-amber-500">Cancellation scheduled.</span> : null}
                            {subscriptionStatusMessage ? <div className="mt-1 text-amber-500">{subscriptionStatusMessage}</div> : null}
                        </div>
                    ) : authState.isLoggedIn && subscriptionLoading ? (
                        <div className="mt-4 border-t pt-3 text-xs es-general-secondary-text" style={{ borderColor: SURFACE_STRONG }}>
                            Refreshing subscription status...
                        </div>
                    ) : null}
                </div>

                {starterCreditsExhausted ? (
                    <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-5 py-4" role="status">
                        <div className="text-sm font-semibold es-general-text">Cloud starter credits used</div>
                        <div className="mt-1 text-xs leading-relaxed es-general-secondary-text">
                            Cloud processing is paused. Your local vault remains available; open Manage plan when you are ready to continue.
                        </div>
                    </div>
                ) : null}

                {/* Usage */}
                {authState.isLoggedIn && usage ? (
                    <div>
                        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-1">
                            <h2 className="text-sm font-semibold es-general-text">
                                {usage.meterMode === 'trial' ? 'Cloud starter usage' : `Usage for ${formatUsagePeriod(usage)}`}
                            </h2>
                            {showTrialMeters ? (
                                <span className="text-xs es-general-secondary-text">
                                    Starter credits remaining: {usage.trialRemaining?.aiActions ?? 0} Cloud AI actions, {formatSecondsAsHoursMinutes(usage.trialRemaining?.sttSeconds ?? 0)} cloud transcription. No card is required.
                                </span>
                            ) : null}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {usageCard(Mic, 'Cloud transcription', 'Dictation and meeting transcripts processed in the cloud.', usage.stt.used, usage.stt.limit, formatSecondsAsHoursMinutes)}
                            {usageCard(Sparkles, 'Cloud AI actions', 'Generated answers and summaries.', usage.aiActions.used, usage.aiActions.limit, (value) => value.toLocaleString(), usage.aiActions.unit)}
                        </div>
                    </div>
                ) : null}

                {/* Device */}
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className={`flex flex-col rounded-2xl p-5 ${authState.isLoggedIn ? '' : 'sm:col-span-2'}`} style={{ backgroundColor: SURFACE }}>
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                                    <ShieldCheck size={16} className="es-general-secondary-text" />
                                    Processing mode
                                </div>
                                <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">Where dictation, transcripts, and AI actions run.</p>
                            </div>
                            {onOpenAIEngine ? (
                                <button type="button" className={`${outlineButton} h-8 px-3 text-[13px]`} onClick={onOpenAIEngine}>
                                    <span>Configure</span>
                                    <ArrowRight size={13} />
                                </button>
                            ) : null}
                        </div>
                        <div className="mt-auto pt-4 text-xl font-semibold tracking-tight es-general-text">{modeDisplay}</div>
                    </div>
                    {authState.isLoggedIn ? (
                        <div className="flex flex-col rounded-2xl p-5" style={{ backgroundColor: SURFACE }}>
                            <div className="flex items-center gap-2 text-[15px] font-semibold es-general-text">
                                <Lock size={15} className="es-general-secondary-text" />
                                Secure storage
                            </div>
                            <p className="mt-1.5 text-xs leading-relaxed es-general-secondary-text">
                                {authState.usingFallbackStorage
                                    ? 'A fallback storage path is currently in use for account credentials and provider keys.'
                                    : 'OS-encrypted storage is available for account credentials and provider keys.'}
                            </p>
                            <div className={`mt-auto inline-flex items-center gap-2 pt-4 text-xl font-semibold tracking-tight ${authState.secureStorageAvailable ? 'es-general-text' : 'text-amber-500'}`}>
                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: authState.secureStorageAvailable ? ACCENT : '#D9822B' }} />
                                {authState.secureStorageAvailable ? 'Available' : 'Unavailable'}
                            </div>
                        </div>
                    ) : null}
                </div>

                {/* What's included */}
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <div
                            className="inline-flex items-center gap-0.5 rounded-full p-1"
                            style={{ backgroundColor: SURFACE }}
                            role="group"
                            aria-label="What is included"
                        >
                            {includedTabButton('community', 'Community')}
                            {includedTabButton('account', accountTabLabel)}
                        </div>
                        <span className="min-w-0 flex-1 text-xs es-general-secondary-text">{includedCaption}</span>
                    </div>
                    <ul className="overflow-hidden rounded-2xl border es-global-outline" aria-label="Included features">
                        {includedRows.map(({ label, detail, icon: Icon }) => (
                            <li key={label} className="flex items-center gap-3 border-b es-global-outline px-4 py-3 last:border-b-0">
                                <span
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg es-general-secondary-text"
                                    style={{ backgroundColor: SURFACE_STRONG }}
                                    aria-hidden="true"
                                >
                                    <Icon size={15} />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-[15px] font-medium es-general-text">{label}</span>
                                    {detail ? <span className="block text-xs es-general-secondary-text">{detail}</span> : null}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>

                {authState.isLoggedIn ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                        <span className="min-w-0 truncate text-xs es-general-secondary-text">
                            Signed in{authState.email ? ` as ${authState.email}` : ''}
                        </span>
                        <button
                            type="button"
                            className={`${pillButton} border border-[#FF3B30]/40 font-medium text-[#FF3B30] hover:bg-[#FF3B30]/10`}
                            onClick={logout}
                        >
                            <LogOut size={14} />
                            <span>Log out</span>
                        </button>
                    </div>
                ) : null}
            </div>

            {isPlanTableOpen ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(2px)' }}
                    role="presentation"
                    onClick={() => setIsPlanTableOpen(false)}
                >
                    <div
                        className="max-h-[min(760px,calc(100vh-2rem))] w-full max-w-4xl animate-fade-in overflow-y-auto rounded-2xl border es-global-outline es-general-background p-6 shadow-2xl"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="manage-plan-title"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h2 id="manage-plan-title" className="text-lg font-semibold tracking-tight es-general-text">Manage your Escribolt plan</h2>
                                <p className="mt-1 max-w-2xl text-sm es-general-secondary-text">
                                    Choose a plan below or manage your current plan.
                                </p>
                            </div>
                            <button
                                type="button"
                                className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full es-general-secondary-text es-general-item-hover"
                                onClick={() => setIsPlanTableOpen(false)}
                                aria-label="Close manage plan"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div
                            className="mt-5 inline-flex rounded-full p-1"
                            style={{ backgroundColor: SURFACE }}
                            role="radiogroup"
                            aria-label="Billing interval"
                        >
                            {([
                                { id: 'monthly', label: 'Monthly' },
                                { id: 'annual', label: 'Yearly · save 20%' },
                            ] as const).map((option) => {
                                const selected = billingInterval === option.id;
                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        className="rounded-full px-4 py-1.5 text-xs font-medium transition-colors"
                                        style={selected ? INVERTED : undefined}
                                        onClick={() => setBillingInterval(option.id)}
                                    >
                                        <span className={selected ? undefined : 'es-general-secondary-text'}>{option.label}</span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="mt-4 grid gap-3 md:grid-cols-3">
                            {planComparison.map((plan) => {
                                const isCurrent = plan.id === 'free'
                                    ? !isSubscribed
                                    : plan.id === 'standard' ? isStandardEntitlement : isProEntitlement;
                                return (
                                    <div
                                        key={plan.id}
                                        className="relative flex flex-col rounded-2xl border p-5"
                                        style={isCurrent
                                            ? { borderColor: ACCENT, backgroundColor: `color-mix(in srgb, ${ACCENT} 7%, transparent)` }
                                            : { borderColor: 'transparent', backgroundColor: SURFACE }}
                                    >
                                        {isCurrent ? (
                                            <span
                                                className="absolute right-4 top-4 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                                style={{ backgroundColor: ACCENT_SOFT, color: ACCENT }}
                                            >
                                                Current
                                            </span>
                                        ) : null}
                                        <div className="text-[15px] font-semibold es-general-text">{plan.name}</div>
                                        <div className="mt-2 flex items-baseline gap-1">
                                            <span className="text-3xl font-semibold tracking-tight es-general-text">
                                                {'annualPrice' in plan && billingInterval === 'annual' ? plan.annualPrice : plan.price}
                                            </span>
                                            {plan.id !== 'free' ? <span className="text-xs es-general-secondary-text">/ month</span> : null}
                                        </div>
                                        {'annualPrice' in plan
                                            ? billingInterval === 'annual'
                                                ? <div className="mt-1 text-xs font-medium" style={{ color: ACCENT }}>{plan.annualTotal} billed yearly</div>
                                                : <div className="mt-1 text-xs es-general-secondary-text">Billed monthly · {plan.annualPrice}/mo if billed yearly</div>
                                            : <div className="mt-1 text-xs es-general-secondary-text">No card required</div>}
                                        <p className="mt-3 min-h-[42px] text-xs leading-relaxed es-general-secondary-text">{plan.description}</p>
                                        <ul className="mt-4 space-y-2 text-[13px] es-general-text">
                                            {plan.features.map((feature) => (
                                                <li key={feature} className="flex items-start gap-2">
                                                    <Check size={14} className="mt-0.5 shrink-0" style={{ color: ACCENT }} aria-hidden="true" />
                                                    <span>{feature}</span>
                                                </li>
                                            ))}
                                        </ul>
                                        <div className="mt-5 flex-1" />
                                        {isCurrent ? (
                                            plan.id === 'free' ? (
                                                <button type="button" className={`${outlineButton} w-full`} onClick={() => setIsPlanTableOpen(false)}>Keep this plan</button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className={`${outlineButton} w-full`}
                                                    onClick={() => { void openBillingPortal(); }}
                                                    disabled={isOpeningBillingPortal}
                                                >
                                                    {isOpeningBillingPortal ? 'Opening...' : 'Manage billing'}
                                                </button>
                                            )
                                        ) : plan.id === 'standard' || plan.id === 'pro' ? (
                                            <button
                                                type="button"
                                                className={`${accentButton} w-full`}
                                                style={{ backgroundColor: ACCENT }}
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
                            <div className="mt-4 rounded-xl px-4 py-3 text-xs es-general-secondary-text" style={{ backgroundColor: SURFACE }} role="status">
                                {planCheckoutMessage}
                            </div>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </SettingsPage>
    );
}
