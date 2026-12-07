import React, { useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, RefreshCw, MoreHorizontal } from 'lucide-react';
import HoverTooltip from './HoverTooltip';

export interface UnifiedHeaderProps {
    title: string | React.ReactNode;
    onRenameClick?: () => void;
    renameTooltip?: string;

    // Cloud Sync
    isAuthenticated: boolean;
    isCloudSynced: boolean;
    /** The item's actual sync progress (`cloudState`, falling back to legacy `syncStatus`). */
    cloudState?: string;
    syncStatus?: string;
    onCloudSyncToggle: () => void;
    cloudSyncTooltip: string;

    // Optional right-side content (external link for notes, tab switcher for recordings, etc.)
    rightActions?: React.ReactNode;

    // Optional actions menu
    menuRef?: React.RefObject<HTMLDivElement | null>;
    isMenuOpen?: boolean;
    onMenuToggle?: () => void;
    menuTooltip?: string;
    menuContent?: React.ReactNode;
}

type SyncBadge = { label: string; icon: typeof Cloud; tone?: 'warning' | 'danger' };

/**
 * `isCloudSynced` only says sync is turned on for the item; `cloudState` says
 * whether its latest revision has actually reached the cloud.
 */
export function getSyncBadge(isCloudSynced: boolean, cloudState?: string, syncStatus?: string): SyncBadge {
    if (!isCloudSynced) return { label: 'Sync paused', icon: CloudOff };
    const state = cloudState || syncStatus || 'pending';
    switch (state) {
        case 'synced':
            return { label: 'Synced', icon: Cloud };
        case 'failed':
            return { label: 'Sync failed', icon: AlertTriangle, tone: 'danger' };
        case 'conflict':
            return { label: 'Sync conflict', icon: AlertTriangle, tone: 'warning' };
        case 'deletion-pending':
            return { label: 'Deleting remote copy', icon: RefreshCw, tone: 'warning' };
        default:
            return { label: 'Syncing…', icon: RefreshCw };
    }
}

const badgeToneColor = {
    warning: 'rgb(180 83 9)',
    danger: 'rgb(185 28 28)',
};

export default function UnifiedHeader({
    title,
    onRenameClick,
    renameTooltip,
    isAuthenticated,
    isCloudSynced,
    cloudState,
    syncStatus,
    onCloudSyncToggle,
    cloudSyncTooltip,
    rightActions,
    menuRef,
    isMenuOpen,
    onMenuToggle,
    menuTooltip = 'Actions',
    menuContent,
}: UnifiedHeaderProps) {
    const syncBadge = getSyncBadge(isCloudSynced, cloudState, syncStatus);
    const SyncIcon = syncBadge.icon;
    const headerRef = useRef<HTMLDivElement | null>(null);
    const [isCompact, setIsCompact] = useState(false);

    // In a narrow content area the sync and tab labels collapse to icons, so the title keeps room.
    useLayoutEffect(() => {
        const node = headerRef.current;
        if (!node) return undefined;
        const update = () => setIsCompact(node.clientWidth < 560);
        update();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    return (
        <div ref={headerRef} data-compact={isCompact ? 'true' : 'false'} className="pt-2 px-3 md:px-8 pb-4 es-general-background">
            <div className="flex items-center justify-between gap-4 min-h-[32px]">
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                        {typeof title === 'string' ? (
                            <button
                                type="button"
                                className="min-w-0 max-w-full shrink text-left text-sm font-medium text-stone-900 transition-opacity hover:opacity-75 h-8 inline-flex items-center"
                                onClick={onRenameClick}
                                title={renameTooltip}
                            >
                                <span className="block truncate">{title}</span>
                            </button>
                        ) : (
                            title
                        )}

                        <HoverTooltip label={cloudSyncTooltip}>
                            <button
                                type="button"
                                aria-label={syncBadge.label}
                                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 h-6 text-[11px] font-medium transition-opacity ${
                                    isAuthenticated ? 'hover:opacity-85' : 'cursor-not-allowed opacity-65'
                                }`}
                                onClick={onCloudSyncToggle}
                                disabled={!isAuthenticated}
                                style={{
                                    backgroundColor: 'color-mix(in srgb, var(--general-text) 10%, transparent)',
                                    color: syncBadge.tone
                                        ? badgeToneColor[syncBadge.tone]
                                        : 'color-mix(in srgb, var(--general-text) 68%, transparent)',
                                }}
                            >
                                <SyncIcon size={11} />
                                <span className="es-header-collapsible-label">{syncBadge.label}</span>
                            </button>
                        </HoverTooltip>
                    </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    {rightActions}

                    {menuContent && onMenuToggle && (
                        <div ref={menuRef} className="relative flex">
                            <HoverTooltip label={menuTooltip}>
                                <button
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-transparent es-general-item-hover es-general-text transition-colors"
                                    onClick={onMenuToggle}
                                    aria-label={menuTooltip}
                                >
                                    <MoreHorizontal size={16} className="opacity-90" />
                                </button>
                            </HoverTooltip>
                            {isMenuOpen && menuContent}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
