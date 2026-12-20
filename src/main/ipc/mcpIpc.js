const {
  buildManualConfigSnippet,
  connectMcpClient,
  disconnectMcpClient,
  getMcpClientsStatus,
  isTranslocatedOrDmgPath,
  resolveMcpBinaryPath,
} = require('../companion/mcpClientConfig');

function registerMcpIpc({
  ipcMain,
  fs,
  appDir,
  resourcesPath,
  isDev = false,
  getSettings = () => ({}),
  isCompanionCliServerRunning = () => false,
  getCompanionCliServerSocketPath = () => '',
} = {}) {
  const getBinaryPath = () => resolveMcpBinaryPath({ isDev, appDir, resourcesPath, fs });

  const buildStatusSnapshot = () => {
    const settings = getSettings() || {};
    const binaryPath = getBinaryPath();
    return {
      enabled: settings.mcpServerEnabled !== false,
      running: Boolean(isCompanionCliServerRunning()),
      binaryPath,
      socketPath: getCompanionCliServerSocketPath() || '',
      appNeedsApplicationsInstall: Boolean(!isDev && isTranslocatedOrDmgPath(binaryPath)),
      configSnippet: buildManualConfigSnippet(binaryPath),
      clients: getMcpClientsStatus({ fs, binaryPath }),
    };
  };

  ipcMain.handle('mcp:get-status', () => buildStatusSnapshot());

  ipcMain.handle('mcp:connect-client', (_event, payload = {}) => {
    const clientId = typeof payload.clientId === 'string' ? payload.clientId.trim() : '';
    const result = connectMcpClient(clientId, { fs, binaryPath: getBinaryPath() });
    return {
      ...result,
      mcpStatus: buildStatusSnapshot(),
    };
  });

  ipcMain.handle('mcp:disconnect-client', (_event, payload = {}) => {
    const clientId = typeof payload.clientId === 'string' ? payload.clientId.trim() : '';
    const result = disconnectMcpClient(clientId, { fs });
    return {
      ...result,
      mcpStatus: buildStatusSnapshot(),
    };
  });
}

module.exports = {
  registerMcpIpc,
};
