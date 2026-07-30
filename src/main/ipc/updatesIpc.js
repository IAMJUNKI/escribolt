function registerUpdatesIpc({
  ipcMain,
  getUpdateStateSnapshot,
  checkForUpdates,
  downloadAvailableUpdate,
  installDownloadedUpdate,
} = {}) {
  ipcMain.handle('updates:get-state', () => getUpdateStateSnapshot());
  ipcMain.handle('updates:check', () => checkForUpdates({ manual: true }));
  ipcMain.handle('updates:download', () => downloadAvailableUpdate());
  ipcMain.handle('updates:install', () => installDownloadedUpdate());
}

module.exports = {
  registerUpdatesIpc,
};
