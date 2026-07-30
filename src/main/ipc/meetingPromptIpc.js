function handleMeetingPromptDismiss(payload = {}, {
  dismissMeetingPrompt = () => {},
} = {}) {
  dismissMeetingPrompt(typeof payload.key === 'string' ? payload.key : '');
}

function handleMeetingPromptStartRecording(payload = {}, {
  startRecordingFromMeetingPrompt = () => {},
} = {}) {
  startRecordingFromMeetingPrompt(typeof payload.key === 'string' ? payload.key : '');
}

function registerMeetingPromptIpc({
  ipcMain,
  requestMeetingPromptPermissions,
  openMeetingPromptPermissionSettings,
  syncMeetingPromptWidget,
  dismissMeetingPrompt,
  startRecordingFromMeetingPrompt,
} = {}) {
  ipcMain.handle('meeting-prompt:request-permissions', async () => requestMeetingPromptPermissions());
  ipcMain.handle('meeting-prompt:open-permission-settings', async () => openMeetingPromptPermissionSettings());
  ipcMain.on('meeting-prompt:ready', () => {
    syncMeetingPromptWidget(true);
  });
  ipcMain.on('meeting-prompt:dismiss', (_event, payload = {}) => {
    handleMeetingPromptDismiss(payload, {
      dismissMeetingPrompt,
    });
  });
  ipcMain.on('meeting-prompt:start-recording', (_event, payload = {}) => {
    handleMeetingPromptStartRecording(payload, {
      startRecordingFromMeetingPrompt,
    });
  });
}

module.exports = {
  handleMeetingPromptDismiss,
  handleMeetingPromptStartRecording,
  registerMeetingPromptIpc,
};
