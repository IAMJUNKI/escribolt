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
} = {}) {
  ipcMain.removeHandler('pro:get-model-options');
  ipcMain.handle('pro:get-model-options', () => getProModelOptions({
    providerId,
    defaultModelAlias,
    models,
  }));
}

module.exports = {
  getProModelOptions,
  registerProModelsIpc,
};
