function installApplicationMenu({
  app,
  Menu,
  platform = process.platform,
  sendDashboardMenuCommand = () => {},
} = {}) {
  if (platform !== 'darwin') {
    return;
  }

  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Note',
          accelerator: 'Command+Shift+N',
          click: () => sendDashboardMenuCommand('new-note'),
        },
        {
          label: 'New Chat',
          accelerator: 'Command+N',
          click: () => sendDashboardMenuCommand('new-chat'),
        },
        {
          label: 'Reopen Last Closed Tab',
          accelerator: 'Command+Shift+T',
          click: () => sendDashboardMenuCommand('reopen-last-closed-tab'),
        },
        { type: 'separator' },
        {
          label: 'Close Tab',
          accelerator: 'Command+W',
          click: () => sendDashboardMenuCommand('close-tab'),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    {
      label: 'Help',
      submenu: [],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

module.exports = {
  installApplicationMenu,
};
