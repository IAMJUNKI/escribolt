function registerShortcutsIpc({
  ipcMain,
  getShortcutsRuntimePayload,
} = {}) {
  ipcMain.handle('shortcuts:get-runtime', () => getShortcutsRuntimePayload());
}

module.exports = {
  registerShortcutsIpc,
};
