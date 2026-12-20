const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  buildManualConfigSnippet,
  connectMcpClient,
  disconnectMcpClient,
  getMcpClientsStatus,
  isTranslocatedOrDmgPath,
  resolveMcpBinaryPath,
} = require('./mcpClientConfig');

function createTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-mcp-cfg-'));
  const homeDir = path.join(root, 'home');
  const applicationsDir = path.join(root, 'Applications');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(applicationsDir, { recursive: true });
  return { root, homeDir, applicationsDir };
}

test('connect creates config cleanly, preserves existing servers, and detects outdated paths', () => {
  const { root, homeDir, applicationsDir } = createTempEnv();
  const binaryPath = '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';
  const movedBinaryPath = '/Users/me/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';

  try {
    const claudeDir = path.join(homeDir, 'Library', 'Application Support', 'Claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeConfigPath = path.join(claudeDir, 'claude_desktop_config.json');
    fs.writeFileSync(claudeConfigPath, JSON.stringify({
      theme: 'dark',
      mcpServers: {
        other: { command: '/usr/local/bin/other-mcp', args: [] },
      },
    }, null, 2));

    const connectRes = connectMcpClient('claude-desktop', { fs, homeDir, applicationsDir, binaryPath });
    assert.equal(connectRes.status, 'success');

    const written = JSON.parse(fs.readFileSync(claudeConfigPath, 'utf8'));
    assert.equal(written.theme, 'dark');
    assert.deepEqual(written.mcpServers.other, { command: '/usr/local/bin/other-mcp', args: [] });
    assert.deepEqual(written.mcpServers.escribolt, { command: binaryPath, args: ['mcp'] });

    const statuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath });
    const claude = statuses.find((c) => c.id === 'claude-desktop');
    assert.equal(claude.status, 'connected');
    assert.equal(claude.detected, true);

    const movedStatuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath: movedBinaryPath });
    assert.equal(movedStatuses.find((c) => c.id === 'claude-desktop').status, 'outdated');

    const disconnectRes = disconnectMcpClient('claude-desktop', { fs, homeDir, applicationsDir });
    assert.equal(disconnectRes.status, 'success');
    const afterDisconnect = JSON.parse(fs.readFileSync(claudeConfigPath, 'utf8'));
    assert.equal(afterDisconnect.mcpServers.escribolt, undefined);
    assert.deepEqual(afterDisconnect.mcpServers.other, { command: '/usr/local/bin/other-mcp', args: [] });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('supports VS Code servers root key with stdio type, plus Windsurf and LM Studio global configs', () => {
  const { root, homeDir, applicationsDir } = createTempEnv();
  const binaryPath = '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';

  try {
    const vscodeRes = connectMcpClient('vscode', { fs, homeDir, applicationsDir, binaryPath });
    assert.equal(vscodeRes.status, 'success');
    const vscodePath = path.join(homeDir, 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
    const vscodeJson = JSON.parse(fs.readFileSync(vscodePath, 'utf8'));
    assert.deepEqual(vscodeJson.servers.escribolt, {
      type: 'stdio',
      command: binaryPath,
      args: ['mcp'],
    });

    assert.equal(connectMcpClient('antigravity', { fs, homeDir, applicationsDir, binaryPath }).status, 'success');
    assert.equal(connectMcpClient('opencode', { fs, homeDir, applicationsDir, binaryPath }).status, 'success');
    assert.equal(connectMcpClient('windsurf', { fs, homeDir, applicationsDir, binaryPath }).status, 'success');
    assert.equal(connectMcpClient('lm-studio', { fs, homeDir, applicationsDir, binaryPath }).status, 'success');

    const agyPath = path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
    const agyJson = JSON.parse(fs.readFileSync(agyPath, 'utf8'));
    assert.deepEqual(agyJson.mcpServers.escribolt, { command: binaryPath, args: ['mcp'] });

    const opencodePath = path.join(homeDir, '.config', 'opencode', 'opencode.json');
    const opencodeJson = JSON.parse(fs.readFileSync(opencodePath, 'utf8'));
    assert.equal(opencodeJson.$schema, 'https://opencode.ai/config.json');
    assert.deepEqual(opencodeJson.mcp.escribolt, {
      type: 'local',
      command: [binaryPath, 'mcp'],
      enabled: true,
    });

    const statuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath });
    assert.equal(statuses.find((c) => c.id === 'antigravity').status, 'connected');
    assert.equal(statuses.find((c) => c.id === 'opencode').status, 'connected');
    assert.equal(statuses.find((c) => c.id === 'vscode').status, 'connected');
    assert.equal(statuses.find((c) => c.id === 'windsurf').status, 'connected');
    assert.equal(statuses.find((c) => c.id === 'lm-studio').status, 'connected');

    assert.equal(disconnectMcpClient('opencode', { fs, homeDir, applicationsDir }).status, 'success');
    const opencodeAfter = JSON.parse(fs.readFileSync(opencodePath, 'utf8'));
    assert.equal(opencodeAfter.mcp.escribolt, undefined);

    assert.equal(disconnectMcpClient('vscode', { fs, homeDir, applicationsDir }).status, 'success');
    const afterDisconnect = JSON.parse(fs.readFileSync(vscodePath, 'utf8'));
    assert.equal(afterDisconnect.servers.escribolt, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('supports OpenAI Codex TOML config creation, updates, comment preservation, and clean disconnect', () => {
  const { root, homeDir, applicationsDir } = createTempEnv();
  const binaryPath = '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';
  const movedPath = '/Users/me/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';

  try {
    const codexDir = path.join(homeDir, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    const codexPath = path.join(codexDir, 'config.toml');
    fs.writeFileSync(codexPath, [
      '# User Codex settings',
      'model = "gpt-5-codex"',
      '',
      '[mcp_servers.other]',
      'command = "npx"',
      'args = ["-y", "other-server"]',
      '',
    ].join('\n'));

    const res = connectMcpClient('codex', { fs, homeDir, applicationsDir, binaryPath });
    assert.equal(res.status, 'success');

    const written = fs.readFileSync(codexPath, 'utf8');
    assert.match(written, /# User Codex settings/);
    assert.match(written, /model = "gpt-5-codex"/);
    assert.match(written, /\[mcp_servers\.other\]/);
    assert.match(written, /\[mcp_servers\.escribolt\]/);
    assert.ok(written.includes(`command = "${binaryPath}"`));
    assert.ok(written.includes('args = ["mcp"]'));

    const statuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath });
    assert.equal(statuses.find((c) => c.id === 'codex').status, 'connected');

    // Outdated detection and in-place update without duplicating the section.
    const movedStatuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath: movedPath });
    assert.equal(movedStatuses.find((c) => c.id === 'codex').status, 'outdated');
    assert.equal(connectMcpClient('codex', { fs, homeDir, applicationsDir, binaryPath: movedPath }).status, 'success');
    const updated = fs.readFileSync(codexPath, 'utf8');
    assert.equal((updated.match(/\[mcp_servers\.escribolt\]/g) || []).length, 1);
    assert.ok(updated.includes(`command = "${movedPath}"`));

    // Disconnect removes only escribolt and preserves comments + sibling servers.
    assert.equal(disconnectMcpClient('codex', { fs, homeDir, applicationsDir }).status, 'success');
    const afterDisconnect = fs.readFileSync(codexPath, 'utf8');
    assert.doesNotMatch(afterDisconnect, /\[mcp_servers\.escribolt\]/);
    assert.match(afterDisconnect, /# User Codex settings/);
    assert.match(afterDisconnect, /\[mcp_servers\.other\]/);
    assert.equal(getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath: movedPath }).find((c) => c.id === 'codex').status, 'not_connected');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('refuses to overwrite malformed client JSON config', () => {
  const { root, homeDir, applicationsDir } = createTempEnv();
  const binaryPath = '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';
  try {
    const cursorDir = path.join(homeDir, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    const cursorPath = path.join(cursorDir, 'mcp.json');
    fs.writeFileSync(cursorPath, '{ invalid json');

    const statuses = getMcpClientsStatus({ fs, homeDir, applicationsDir, binaryPath });
    assert.equal(statuses.find((c) => c.id === 'cursor').status, 'invalid_config');

    const res = connectMcpClient('cursor', { fs, homeDir, applicationsDir, binaryPath });
    assert.equal(res.status, 'error');
    assert.equal(res.code, 'invalid_config');
    assert.equal(fs.readFileSync(cursorPath, 'utf8'), '{ invalid json');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('manual config snippet formats valid mcpServers JSON', () => {
  const binaryPath = '/Applications/Escribolt.app/Contents/Resources/bin/escribolt-companion-cli';
  const snippet = JSON.parse(buildManualConfigSnippet(binaryPath));
  assert.deepEqual(snippet, {
    mcpServers: {
      escribolt: {
        command: binaryPath,
        args: ['mcp'],
      },
    },
  });
});

test('prefers installed Applications binary when running from AppTranslocation or mounted DMG', () => {
  const { root, applicationsDir } = createTempEnv();
  const translocatedResources = '/private/var/folders/xx/yy/AppTranslocation/ABC/d/Escribolt.app/Contents/Resources';
  try {
    assert.equal(isTranslocatedOrDmgPath(translocatedResources), true);
    assert.equal(isTranslocatedOrDmgPath('/Volumes/Escribolt/Escribolt.app/Contents/Resources'), true);
    assert.equal(isTranslocatedOrDmgPath('/Applications/Escribolt.app/Contents/Resources'), false);

    // Before installing to Applications, resolves to translocated path (so UI can warn user).
    const beforeInstall = resolveMcpBinaryPath({
      isDev: false,
      resourcesPath: translocatedResources,
      fs,
      applicationsDir,
    });
    assert.equal(isTranslocatedOrDmgPath(beforeInstall), true);

    // Once installed in Applications, automatically resolves to stable Applications path.
    const installedBin = path.join(applicationsDir, 'Escribolt.app', 'Contents', 'Resources', 'bin', 'escribolt-companion-cli');
    fs.mkdirSync(path.dirname(installedBin), { recursive: true });
    fs.writeFileSync(installedBin, '#!/bin/sh\n');

    const afterInstall = resolveMcpBinaryPath({
      isDev: false,
      resourcesPath: translocatedResources,
      fs,
      applicationsDir,
    });
    assert.equal(afterInstall, installedBin);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
