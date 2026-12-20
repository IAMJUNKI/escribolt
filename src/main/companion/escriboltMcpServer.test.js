const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const test = require('node:test');

const {
  MCP_TOOLS,
  createMcpRequestHandler,
  runMcpStdioServer,
} = require('../../../bin/escribolt-mcp-server');
const {
  createCompanionCliServerController,
} = require('./companionCliServer');

test('MCP initialize negotiates protocol version and ignores notifications', async () => {
  const handle = createMcpRequestHandler({
    requestCompanion: async () => ({ status: 'ok' }),
    serverVersion: '1.4.0',
  });

  const initResp = await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  });
  assert.equal(initResp.id, 1);
  assert.equal(initResp.result.protocolVersion, '2025-06-18');
  assert.equal(initResp.result.serverInfo.name, 'escribolt');
  assert.equal(initResp.result.serverInfo.version, '1.4.0');
  assert.deepEqual(initResp.result.capabilities, { tools: {} });

  const notifResp = await handle({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notifResp, null);

  const pingResp = await handle({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingResp, { jsonrpc: '2.0', id: 2, result: {} });
});

test('MCP tools/list exposes all read-only tools with annotations', async () => {
  const handle = createMcpRequestHandler({ requestCompanion: async () => ({ status: 'ok' }) });
  const resp = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(resp.result.tools.length, MCP_TOOLS.length);
  for (const tool of resp.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
  }
  const names = new Set(resp.result.tools.map((t) => t.name));
  for (const expected of [
    'escribolt_status',
    'get_recent_activity',
    'search_escribolt',
    'list_spaces',
    'list_notes',
    'get_note',
    'list_recordings',
    'get_recording',
    'get_recording_transcript',
    'list_chats',
    'get_chat',
  ]) {
    assert.ok(names.has(expected), `Missing tool ${expected}`);
  }
});

test('MCP tools/call maps arguments, validates required fields, and formats unavailable errors', async () => {
  const calls = [];
  const handle = createMcpRequestHandler({
    requestCompanion: async (command, payload) => {
      calls.push([command, payload]);
      if (command === 'search') return { status: 'ok', query: payload.query, results: [] };
      if (command === 'notes.get') return { error: 'no_socket', message: 'Unix socket not found' };
      return { status: 'ok' };
    },
  });

  const searchResp = await handle({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'search_escribolt',
      arguments: { query: 'budget', folder_id: 'f1', types: ['note'], since: '2026-12-01', until: '2026-12-18', limit: 5 },
    },
  });
  assert.deepEqual(calls[0], ['search', {
    query: 'budget',
    folderId: 'f1',
    types: ['note'],
    since: '2026-12-01',
    until: '2026-12-18',
    limit: 5,
  }]);
  assert.equal(searchResp.result.isError, undefined);
  assert.deepEqual(JSON.parse(searchResp.result.content[0].text), { query: 'budget', results: [] });

  await handle({
    jsonrpc: '2.0',
    id: 101,
    method: 'tools/call',
    params: {
      name: 'get_recent_activity',
      arguments: { since: '2026-12-15', folder_id: 'f1', types: ['recording'], limit: 10 },
    },
  });
  assert.deepEqual(calls[1], ['activity.recent', {
    folderId: 'f1',
    types: ['recording'],
    since: '2026-12-15',
    limit: 10,
  }]);

  const missingArg = await handle({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'get_note', arguments: {} },
  });
  assert.equal(missingArg.result.isError, true);
  assert.match(missingArg.result.content[0].text, /"id"/);

  const unavailable = await handle({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'get_note', arguments: { id: 'n1' } },
  });
  assert.equal(unavailable.result.isError, true);
  assert.match(unavailable.result.content[0].text, /Escribolt is not running/i);

  const unknown = await handle({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: { name: 'delete_everything', arguments: {} },
  });
  assert.equal(unknown.error.code, -32602);
});

test('MCP stdio server works end-to-end over Unix socket and survives Escribolt restarts (token rotation)', async () => {
  const tempHome = fs.mkdtempSync(path.join('/tmp', 'escribolt-mcp-e2e-'));
  const notesData = {
    folders: [{ id: 'f1', name: 'Product', createdAt: 1, updatedAt: 1 }],
    notes: [{ id: 'n1', title: 'Launch Plan', text: 'Ship local MCP server', folderId: 'f1', createdAt: 1, lastModified: 10 }],
  };
  const controller = createCompanionCliServerController({
    fs,
    path,
    crypto,
    notesData,
    recordingsData: { recordings: [] },
    chatsData: { chats: [] },
    companionHome: tempHome,
    logger: { log() {}, error() {} },
  });

  const input = new PassThrough();
  const output = new PassThrough();
  const responses = [];
  let outputBuffer = '';
  const waiters = [];
  output.on('data', (chunk) => {
    outputBuffer += chunk.toString('utf8');
    let newlineIndex = outputBuffer.indexOf('\n');
    while (newlineIndex >= 0) {
      const line = outputBuffer.slice(0, newlineIndex).trim();
      outputBuffer = outputBuffer.slice(newlineIndex + 1);
      if (line) {
        const parsed = JSON.parse(line);
        responses.push(parsed);
        while (waiters.length) waiters.shift()();
      }
      newlineIndex = outputBuffer.indexOf('\n');
    }
  });

  const waitForCount = async (count) => {
    while (responses.length < count) {
      await new Promise((resolve) => waiters.push(resolve));
    }
  };

  const rl = runMcpStdioServer({ input, output, companionHome: tempHome, serverVersion: '1.4.0' });

  try {
    controller.initializeCompanionCliServer();
    // Wait a tick for the Unix socket to bind.
    await new Promise((resolve) => setTimeout(resolve, 30));

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_spaces', arguments: {} } })}\n`);
    await waitForCount(1);
    const spacesResult = JSON.parse(responses[0].result.content[0].text);
    assert.equal(spacesResult.folders[0].name, 'Product');

    // Simulate Escribolt restart: stop server, start again (rotates token!).
    const firstToken = controller.getCompanionCliServerToken();
    controller.cleanupCompanionCliServer();
    controller.initializeCompanionCliServer();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.notEqual(controller.getCompanionCliServerToken(), firstToken);

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_escribolt', arguments: { query: 'MCP' } } })}\n`);
    await waitForCount(2);
    const searchResult = JSON.parse(responses[1].result.content[0].text);
    assert.equal(searchResult.results[0].id, 'n1');

    // Simulate Escribolt closed: should return clean isError tool result.
    controller.cleanupCompanionCliServer();
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'escribolt_status', arguments: {} } })}\n`);
    await waitForCount(3);
    assert.equal(responses[2].result.isError, true);
    assert.match(responses[2].result.content[0].text, /Escribolt is not running/i);
  } finally {
    rl.close();
    input.end();
    controller.cleanupCompanionCliServer();
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});

test('packaged app config bundles all MCP bin files with zero external npm dependencies', () => {
  const { builtinModules } = require('node:module');
  const packageJson = require('../../../package.json');
  const binResource = packageJson.build.extraResources.find((entry) => entry.from === 'bin');
  assert.ok(binResource, 'package.json extraResources must bundle bin/');
  assert.equal(binResource.to, 'bin');
  assert.ok(
    packageJson.build.mac.binaries.includes('Contents/Resources/bin/escribolt-companion-cli'),
    'package.json mac.binaries must include Contents/Resources/bin/escribolt-companion-cli',
  );
  assert.ok(
    packageJson.build.files.includes('src/main/**/*'),
    'package.json files must bundle src/main/**/*',
  );

  const binDir = path.resolve(__dirname, '../../../bin');
  const launcherPath = path.join(binDir, 'escribolt-companion-cli');
  const launcherStat = fs.statSync(launcherPath);
  assert.ok((launcherStat.mode & 0o111) !== 0, 'bin/escribolt-companion-cli must be executable');
  const launcherSource = fs.readFileSync(launcherPath, 'utf8');
  assert.match(launcherSource, /ELECTRON_RUN_AS_NODE=1/);

  const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
  for (const fileName of ['escribolt-companion-cli.js', 'companion-socket-client.js', 'escribolt-mcp-server.js']) {
    const filePath = path.join(binDir, fileName);
    assert.ok(fs.existsSync(filePath), `Missing packaged bin file: ${fileName}`);
    const source = fs.readFileSync(filePath, 'utf8');
    const matches = [...source.matchAll(/require\(['"]([^'"]+)['"]\)/g)];
    for (const match of matches) {
      const target = match[1];
      if (target.startsWith('./')) {
        const resolved = target.endsWith('.js') ? path.join(binDir, target) : path.join(binDir, `${target}.js`);
        assert.ok(fs.existsSync(resolved), `${fileName} requires missing local file ${target}`);
      } else {
        assert.ok(builtins.has(target), `${fileName} must not depend on non-builtin module "${target}"`);
      }
    }
  }
});
