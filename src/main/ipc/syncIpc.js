async function resolveSyncConflictHandler(payload = {}, {
  getPendingSyncConflicts = () => [],
  resolveSyncConflict = async () => {},
  removePendingSyncConflict = () => {},
  emitSyncStatus = () => {},
  scheduleSyncRun = () => {},
} = {}) {
  const entityType = typeof payload.entityType === 'string' ? payload.entityType : '';
  const entityId = typeof payload.entityId === 'string' ? payload.entityId : '';
  const resolution = payload.resolution === 'client_wins' ? 'client_wins' : 'server_wins';

  if (!entityType || !entityId) {
    return { status: 'error', message: 'entityType and entityId are required' };
  }

  const conflict = getPendingSyncConflicts().find((item) => (
    item.entityType === entityType && item.entityId === entityId
  ));
  if (!conflict) {
    return { status: 'error', message: 'Conflict not found' };
  }

  try {
    await resolveSyncConflict(conflict, resolution);
    removePendingSyncConflict(entityType, entityId);
    emitSyncStatus({
      level: 'warning',
      code: 'SYNC_CONFLICT',
      message: `Conflict resolved (${resolution.replace('_', ' ')}) for ${entityType}.`,
    });
    scheduleSyncRun(300);
    return {
      status: 'success',
      entityType,
      entityId,
      resolution,
    };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Failed to resolve conflict',
    };
  }
}

function registerSyncIpc({
  ipcMain,
  resetSyncBackoff = () => {},
  scheduleSyncRun = () => {},
  getPendingSyncConflicts = () => [],
  resolveSyncConflict = async () => {},
  removePendingSyncConflict = () => {},
  emitSyncStatus = () => {},
} = {}) {
  ipcMain.handle('sync:run-now', async () => {
    resetSyncBackoff();
    scheduleSyncRun(0);
    return { status: 'success' };
  });
  ipcMain.handle('sync:get-conflicts', () => {
    return {
      status: 'success',
      conflicts: getPendingSyncConflicts(),
    };
  });
  ipcMain.handle('sync:resolve-conflict', async (_event, payload = {}) => {
    return resolveSyncConflictHandler(payload, {
      getPendingSyncConflicts,
      resolveSyncConflict,
      removePendingSyncConflict,
      emitSyncStatus,
      scheduleSyncRun,
    });
  });
}

module.exports = {
  registerSyncIpc,
  resolveSyncConflictHandler,
};
