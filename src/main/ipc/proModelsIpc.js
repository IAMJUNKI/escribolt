function getProModelOptions({
  providerId = '',
  defaultModelAlias = '',
  models = [],
} = {}) {
  return {
    status: 'success',
    provider: providerId,
    defaultModelAlias,
    models: models.map((entry) => ({
      id: entry.id,
      label: entry.label,
      helperText: entry.helperText || '',
      contextWindowTokens: entry.contextWindowTokens || null,
    })),
  };
}

function registerProModelsIpc({
  ipcMain,
  providerId,
  defaultModelAlias,
  models,
  resolveFeatureRoute,
  getSettings = () => ({}),
  getAuthState = () => ({}),
  listByokKeyStatus = () => ({}),
} = {}) {
  ipcMain.removeHandler('pro:get-model-options');
  ipcMain.handle('pro:get-model-options', () => getProModelOptions({
    providerId,
    defaultModelAlias,
    models,
  }));

  ipcMain.removeHandler('routing:v2:resolve');
  ipcMain.handle('routing:v2:resolve', (_event, payload = {}) => {
    const feature = ['chat', 'chat-title', 'summary', 'dictation'].includes(payload.feature)
      ? payload.feature
      : 'chat';
    return resolveFeatureRoute({
      feature,
      settings: getSettings(),
      authState: getAuthState(),
      keyStatus: listByokKeyStatus(),
      explicitSelection: payload.explicitSelection || null,
    });
  });
}

module.exports = {
  getProModelOptions,
  registerProModelsIpc,
};
