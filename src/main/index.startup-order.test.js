const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('startup registers full IPC handlers before creating the dashboard window', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  const startupStart = source.indexOf('app.whenReady().then(async () => {');
  const startupEnd = source.indexOf("\n});\n\napp.on('will-quit'", startupStart);

  assert.notEqual(startupStart, -1);
  assert.notEqual(startupEnd, -1);

  const startupBody = source.slice(startupStart, startupEnd);
  const fullIpcRegistrationIndex = startupBody.indexOf('registerMainIpcHandlers({');
  const dashboardCreationIndex = startupBody.indexOf('\n  createDashboardWindow();');

  assert.notEqual(fullIpcRegistrationIndex, -1);
  assert.notEqual(dashboardCreationIndex, -1);
  assert.ok(
    fullIpcRegistrationIndex < dashboardCreationIndex,
    'Dashboard renderer must not be created before record-mode IPC listeners are registered.',
  );
});

