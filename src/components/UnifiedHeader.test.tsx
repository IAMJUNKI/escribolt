import { getSyncBadge } from './UnifiedHeader';

describe('getSyncBadge', () => {
    it('shows paused when sync is off for the item', () => {
        expect(getSyncBadge(false, 'synced').label).toBe('Sync paused');
    });

    it('shows Synced once the cloud copy is current', () => {
        expect(getSyncBadge(true, 'synced').label).toBe('Synced');
    });

    it('shows Syncing while an upload is pending or state is unknown', () => {
        expect(getSyncBadge(true, 'pending').label).toBe('Syncing…');
        expect(getSyncBadge(true).label).toBe('Syncing…');
    });

    it('prefers cloudState over legacy syncStatus', () => {
        expect(getSyncBadge(true, 'pending', 'synced').label).toBe('Syncing…');
        expect(getSyncBadge(true, undefined, 'synced').label).toBe('Synced');
    });

    it('surfaces failures and conflicts', () => {
        expect(getSyncBadge(true, 'failed')).toMatchObject({ label: 'Sync failed', tone: 'danger' });
        expect(getSyncBadge(true, 'conflict')).toMatchObject({ label: 'Sync conflict', tone: 'warning' });
    });
});
