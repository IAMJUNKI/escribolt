import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, Cpu, FileAudio, KeyRound, Lock, Mic, ShieldCheck, Sparkles, Trash2, Volume2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import HoverTooltip from './HoverTooltip';
import type { RecordingItem } from '../types';

type RecordingPrivacyReceiptProps = {
    recording: RecordingItem;
    onDeleteRemoteCopy?: () => void;
    isDeletingRemote?: boolean;
};

type RouteInfo = { label: string; icon: LucideIcon };
type Tone = 'default' | 'muted' | 'warning' | 'danger';
type RemoteState = { label: string; tone: Tone; hasRemoteCopy: boolean; needsAttention: boolean };

function routeInfo(route: RecordingItem['route'] | RecordingItem['summaryRoute'], fallback: string): RouteInfo {
    if (!route || typeof route !== 'object') return { label: fallback, icon: Cpu };
    const mode = String(route.mode || '').trim().toLowerCase();
    const provider = String(route.provider || '').trim();
    if (mode === 'local') return { label: 'On this Mac', icon: Cpu };
    if (mode === 'byok') return { label: provider ? `BYOK · ${provider}` : 'BYOK provider', icon: KeyRound };
    if (mode === 'cloud' || mode === 'pro') return { label: 'Escribolt Cloud', icon: Cloud };
    return { label: provider || fallback, icon: Cpu };
}

function remoteCopyState(recording: RecordingItem): RemoteState {
    if (recording.cloudState === 'deletion-pending' || recording.syncStatus === 'deletion-pending') {
        return { label: 'Deletion pending', tone: 'warning', hasRemoteCopy: true, needsAttention: true };
    }
    if (recording.cloudState === 'failed' || recording.syncStatus === 'failed') {
        return { label: 'Failed · retry available', tone: 'danger', hasRemoteCopy: Boolean(recording.cloudRemoteId), needsAttention: true };
    }
    if (recording.cloudState === 'paused') {
        return { label: 'Paused · remote copy exists', tone: 'warning', hasRemoteCopy: true, needsAttention: false };
    }
    const hasRemoteCopy = Boolean(recording.cloudRemoteId || recording.cloudState === 'synced');
    if (hasRemoteCopy) {
        return { label: 'Synced', tone: 'default', hasRemoteCopy, needsAttention: false };
    }
    return { label: 'None', tone: 'muted', hasRemoteCopy: false, needsAttention: false };
}

const toneStyle: Record<Tone, React.CSSProperties> = {
    default: { color: 'var(--general-text)' },
    muted: { color: 'var(--general-secondary-text)' },
    warning: { color: 'var(--es-warning-text, #b45309)' },
    danger: { color: 'var(--es-danger-text)' },
};

function ReceiptRow({ icons, label, value, tone = 'default' }: { icons: LucideIcon[]; label: string; value: string; tone?: Tone }) {
    return (
        <li className="flex items-center gap-2.5 py-2.5">
            <span className="inline-flex w-7 shrink-0 items-center gap-0.5 es-general-secondary-text">
                {icons.map((Icon, index) => <Icon key={index} size={14} strokeWidth={1.75} aria-hidden="true" />)}
            </span>
            <span className="shrink-0 whitespace-nowrap text-xs es-general-secondary-text">{label}</span>
            <span className="min-w-0 flex-1 text-right text-xs font-medium" style={toneStyle[tone]}>{value}</span>
        </li>
    );
}

function ReceiptGroup({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-3">
            <h3 className="px-1 text-[11px] font-medium es-general-secondary-text">{title}</h3>
            <ul className="mt-1 rounded-xl es-surface px-3 divide-y es-global-divider">
                {children}
            </ul>
        </section>
    );
}

/**
 * Shield button for the recording header. Opens a small popover that shows how this
 * recording was actually captured, processed and stored (the effective routes, not the
 * current settings), plus the cloud-copy deletion action when a remote copy exists.
 */
export default function RecordingPrivacyReceipt({
    recording,
    onDeleteRemoteCopy,
    isDeletingRemote = false,
}: RecordingPrivacyReceiptProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [panelStyle, setPanelStyle] = useState<React.CSSProperties | undefined>(undefined);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);

    // Keep the popover inside the content area (the sidebar sits above it) and inside the window.
    useLayoutEffect(() => {
        if (!isOpen) {
            setPanelStyle(undefined);
            return;
        }
        const container = containerRef.current;
        const panel = panelRef.current;
        if (!container || !panel) return;
        const anchor = container.getBoundingClientRect();
        const area = container.closest('main')?.getBoundingClientRect();
        const areaLeft = (area?.left ?? 0) + 8;
        const areaRight = (area?.right ?? window.innerWidth) - 8;
        const width = Math.min(320, Math.max(220, areaRight - areaLeft));
        let right = 0;
        if (anchor.right - width < areaLeft) right = anchor.right - areaLeft - width;
        if (anchor.right - right > areaRight) right = anchor.right - areaRight;
        const top = anchor.bottom + 6;
        setPanelStyle({
            width,
            right,
            maxHeight: Math.max(200, window.innerHeight - top - 8),
            overflowY: 'auto',
        });
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return undefined;
        const handlePointerDown = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handlePointerDown);
        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [isOpen]);

    const remote = remoteCopyState(recording);
    const isImported = recording.route?.source === 'file-upload';
    const capturesMic = recording.captureMode === 'all-audio';
    const captureLabel = isImported ? 'Imported file' : capturesMic ? 'System audio + mic' : 'System audio';
    const captureIcons: LucideIcon[] = isImported ? [FileAudio] : capturesMic ? [Volume2, Mic] : [Volume2];
    const transcription = routeInfo(recording.route, 'Not recorded');
    const summary = recording.summary
        ? routeInfo(recording.summaryRoute, 'Route not recorded')
        : { label: 'Not generated', icon: Sparkles };
    const hasCloudCopy = remote.hasRemoteCopy || recording.isCloudSynced;
    const storage = hasCloudCopy ? 'Device copy + cloud copy' : 'Device-only';
    const canDeleteRemote = remote.hasRemoteCopy && onDeleteRemoteCopy && remote.label !== 'Deletion pending';

    return (
        <div ref={containerRef} className="relative">
            <HoverTooltip label="Privacy receipt" disabled={isOpen}>
                <button
                    type="button"
                    className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg bg-transparent transition-colors es-general-item-hover ${isOpen ? 'es-general-selected-item' : 'text-[var(--general-secondary-text)]'}`}
                    onClick={() => setIsOpen((previous) => !previous)}
                    aria-label="Privacy receipt"
                    aria-expanded={isOpen}
                    aria-haspopup="dialog"
                >
                    <ShieldCheck size={15} strokeWidth={1.75} />
                    {remote.needsAttention ? (
                        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                    ) : null}
                </button>
            </HoverTooltip>

            {isOpen ? (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label="Privacy receipt"
                    className="absolute right-0 top-[calc(100%+6px)] z-[95] w-[320px] rounded-2xl border es-global-outline es-general-background p-4 shadow-xl"
                    style={panelStyle}
                >
                    <div className="flex items-start gap-3">
                        <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                            style={{ backgroundColor: 'var(--es-success-bg)', borderColor: 'var(--es-success-border)', color: 'var(--es-success-text)' }}
                        >
                            <ShieldCheck size={15} strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0">
                            <div className="text-sm font-semibold es-general-text">Privacy receipt</div>
                            <div className="mt-0.5 text-xs leading-relaxed es-general-secondary-text">What actually happened to this recording.</div>
                        </div>
                    </div>

                    <ReceiptGroup title="Processing">
                        <ReceiptRow icons={captureIcons} label="Captured" value={captureLabel} />
                        <ReceiptRow icons={[transcription.icon]} label="Transcribed" value={transcription.label} />
                        <ReceiptRow icons={[summary.icon]} label="Summarized" value={summary.label} tone={recording.summary ? 'default' : 'muted'} />
                    </ReceiptGroup>

                    <ReceiptGroup title="Storage">
                        <ReceiptRow icons={[hasCloudCopy ? Cloud : Lock]} label="Stored" value={storage} />
                        <ReceiptRow icons={[remote.hasRemoteCopy ? Cloud : CloudOff]} label="Cloud copy" value={remote.label} tone={remote.tone} />
                        <ReceiptRow icons={[Trash2]} label="Raw audio" value="Deleted after processing" />
                    </ReceiptGroup>

                    {remote.hasRemoteCopy && onDeleteRemoteCopy ? (
                        <div className="mt-3">
                            <p className="flex items-start gap-1.5 px-1 text-xs leading-relaxed es-general-secondary-text">
                                {remote.needsAttention ? <AlertTriangle size={13} className="mt-0.5 shrink-0" style={toneStyle.warning} aria-hidden="true" /> : null}
                                The recording stays on this Mac if you delete the cloud copy.
                            </p>
                            {canDeleteRemote ? (
                                <button
                                    type="button"
                                    className="mt-2.5 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60"
                                    style={{ backgroundColor: 'var(--es-danger-bg)', borderColor: 'var(--es-danger-border)', color: 'var(--es-danger-text)' }}
                                    onClick={onDeleteRemoteCopy}
                                    disabled={isDeletingRemote}
                                >
                                    <Trash2 size={13} />
                                    {isDeletingRemote ? 'Deleting cloud copy…' : remote.label.startsWith('Failed') ? 'Retry cloud deletion' : 'Delete cloud copy'}
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
