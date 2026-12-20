const defaultFs = require('fs');
const os = require('os');
const path = require('path');

const MCP_SERVER_KEY = 'escribolt';

function isTranslocatedOrDmgPath(targetPath = '') {
  const normalized = String(targetPath || '');
  return normalized.includes('/AppTranslocation/') || normalized.startsWith('/Volumes/');
}

function resolveMcpBinaryPath({
  isDev = false,
  appDir = '',
  resourcesPath = '',
  fs = defaultFs,
  applicationsDir = '/Applications',
} = {}) {
  if (isDev) {
    return path.resolve(path.join(appDir, '..', 'bin', 'escribolt-companion-cli'));
  }
  const directPath = path.resolve(path.join(resourcesPath, 'bin', 'escribolt-companion-cli'));
  if (isTranslocatedOrDmgPath(directPath)) {
    const installedPath = path.join(applicationsDir, 'Escribolt.app', 'Contents', 'Resources', 'bin', 'escribolt-companion-cli');
    try {
      if (fs && typeof fs.existsSync === 'function' && fs.existsSync(installedPath)) {
        return installedPath;
      }
    } catch (_error) {}
  }
  return directPath;
}

function buildMcpServerEntry(binaryPath, { entryFormat = 'standard', includeTypeStdio = false } = {}) {
  const command = String(binaryPath || '').trim();
  if (entryFormat === 'opencode') {
    return {
      type: 'local',
      command: [command, 'mcp'],
      enabled: true,
    };
  }
  if (entryFormat === 'vscode' || includeTypeStdio) {
    return {
      type: 'stdio',
      command,
      args: ['mcp'],
    };
  }
  return {
    command,
    args: ['mcp'],
  };
}

function buildManualConfigSnippet(binaryPath) {
  return JSON.stringify({
    mcpServers: {
      [MCP_SERVER_KEY]: buildMcpServerEntry(binaryPath),
    },
  }, null, 2);
}

/**
 * Every client below points to its user-global macOS configuration resolved
 * dynamically from `os.homedir()` so it works for every user on their Mac.
 */
function getSupportedClients({ homeDir = os.homedir(), applicationsDir = '/Applications' } = {}) {
  return [
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      description: 'Anthropic desktop app for macOS',
      configPath: path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(applicationsDir, 'Claude.app'),
        path.join(homeDir, 'Applications', 'Claude.app'),
        path.join(homeDir, 'Library', 'Application Support', 'Claude'),
      ],
      restartHint: 'Quit (⌘Q) and reopen Claude Desktop to apply the change.',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      description: 'Anthropic CLI & coding agent',
      configPath: path.join(homeDir, '.claude.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(homeDir, '.claude'),
        path.join(homeDir, '.claude.json'),
      ],
      restartHint: 'Start a new Claude Code session (or run /mcp) to apply the change.',
    },
    {
      id: 'codex',
      name: 'Codex',
      description: 'OpenAI Codex CLI & desktop app',
      configPath: path.join(homeDir, '.codex', 'config.toml'),
      configFormat: 'toml',
      serversKey: 'mcp_servers',
      entryFormat: 'codex',
      detectPaths: [
        path.join(applicationsDir, 'Codex.app'),
        path.join(homeDir, 'Applications', 'Codex.app'),
        path.join(homeDir, '.codex'),
        path.join(homeDir, '.codex', 'config.toml'),
      ],
      restartHint: 'Start a new Codex session (or run /mcp) to apply the change.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      description: 'AI code editor',
      configPath: path.join(homeDir, '.cursor', 'mcp.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(applicationsDir, 'Cursor.app'),
        path.join(homeDir, 'Applications', 'Cursor.app'),
        path.join(homeDir, '.cursor'),
      ],
      restartHint: 'Reload Cursor or refresh servers in Cursor Settings → MCP.',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      description: 'Google Antigravity agent & IDE',
      configPath: path.join(homeDir, '.gemini', 'config', 'mcp_config.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(applicationsDir, 'Antigravity.app'),
        path.join(homeDir, 'Applications', 'Antigravity.app'),
        path.join(homeDir, '.gemini', 'antigravity'),
        path.join(homeDir, '.gemini', 'config', 'mcp_config.json'),
      ],
      restartHint: 'Refresh MCP Servers in Antigravity (or start a new conversation) to apply the change.',
    },
    {
      id: 'vscode',
      name: 'VS Code',
      description: 'Visual Studio Code (Copilot & MCP)',
      configPath: path.join(homeDir, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
      serversKey: 'servers',
      entryFormat: 'vscode',
      detectPaths: [
        path.join(applicationsDir, 'Visual Studio Code.app'),
        path.join(homeDir, 'Applications', 'Visual Studio Code.app'),
        path.join(homeDir, 'Library', 'Application Support', 'Code', 'User'),
      ],
      restartHint: 'Reload your VS Code window (or run “MCP: List Servers”) to apply the change.',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      description: 'Open-source AI coding agent (CLI & desktop)',
      configPath: path.join(homeDir, '.config', 'opencode', 'opencode.json'),
      serversKey: 'mcp',
      entryFormat: 'opencode',
      schemaUrl: 'https://opencode.ai/config.json',
      detectPaths: [
        path.join(applicationsDir, 'OpenCode.app'),
        path.join(homeDir, 'Applications', 'OpenCode.app'),
        path.join(homeDir, '.config', 'opencode'),
        path.join(homeDir, '.local', 'share', 'opencode'),
      ],
      restartHint: 'Restart OpenCode (or start a new session) to apply the change.',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      description: 'Codeium AI editor (Cascade)',
      configPath: path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(applicationsDir, 'Windsurf.app'),
        path.join(homeDir, 'Applications', 'Windsurf.app'),
        path.join(homeDir, '.codeium', 'windsurf'),
      ],
      restartHint: 'Click Refresh in the Windsurf MCP panel or restart Windsurf.',
    },
    {
      id: 'lm-studio',
      name: 'LM Studio',
      description: 'Run local LLMs on your Mac',
      configPath: path.join(homeDir, '.lmstudio', 'mcp.json'),
      serversKey: 'mcpServers',
      includeTypeStdio: false,
      detectPaths: [
        path.join(applicationsDir, 'LM Studio.app'),
        path.join(homeDir, 'Applications', 'LM Studio.app'),
        path.join(homeDir, '.lmstudio'),
      ],
      restartHint: 'Restart LM Studio (or toggle Escribolt under Program → Integrations).',
    },
  ];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readConfigFile(fs, configPath, serversKey = 'mcpServers') {
  if (!fs.existsSync(configPath)) {
    return { exists: false, data: {}, valid: true };
  }
  let raw = '';
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (error) {
    return { exists: true, valid: false, error: `Could not read config: ${error.message}` };
  }
  if (!raw.trim()) {
    return { exists: true, data: {}, valid: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { exists: true, valid: false, error: `Config file contains invalid JSON: ${error.message}` };
  }
  if (!isPlainObject(parsed)) {
    return { exists: true, valid: false, error: 'Config file root must be a JSON object.' };
  }
  if (parsed[serversKey] !== undefined && !isPlainObject(parsed[serversKey])) {
    return { exists: true, valid: false, error: `Config "${serversKey}" field must be a JSON object.` };
  }
  return { exists: true, data: parsed, valid: true };
}

function writeTextAtomic(fs, filePath, serialized) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  let mode;
  try {
    if (fs.existsSync(filePath)) {
      mode = fs.statSync(filePath).mode & 0o777;
    }
  } catch (_error) {}

  const tmpPath = `${filePath}.escribolt-tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, serialized, mode ? { encoding: 'utf8', mode } : 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_cleanupErr) {}
    throw error;
  }
}

function writeJsonAtomic(fs, filePath, data) {
  writeTextAtomic(fs, filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function parseTomlStringValue(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"')) {
    try {
      const match = trimmed.match(/^"((?:[^"\\]|\\.)*)"/);
      return match ? JSON.parse(`"${match[1]}"`) : null;
    } catch (_error) {
      return null;
    }
  }
  if (trimmed.startsWith('\'')) {
    const match = trimmed.match(/^'([^']*)'/);
    return match ? match[1] : null;
  }
  return null;
}

function parseTomlStringArray(raw) {
  const trimmed = String(raw || '').trim();
  const bracketMatch = trimmed.match(/^\[([\s\S]*)\]/);
  if (!bracketMatch) return null;
  const inner = bracketMatch[1].trim();
  if (!inner) return [];
  const items = [];
  let cursor = inner;
  while (cursor.length > 0) {
    cursor = cursor.trimStart();
    if (!cursor || cursor.startsWith('#')) break;
    let parsed = null;
    let consumed = 0;
    if (cursor.startsWith('"')) {
      const m = cursor.match(/^"((?:[^"\\]|\\.)*)"/);
      if (!m) return null;
      try {
        parsed = JSON.parse(`"${m[1]}"`);
      } catch (_error) {
        return null;
      }
      consumed = m[0].length;
    } else if (cursor.startsWith('\'')) {
      const m = cursor.match(/^'([^']*)'/);
      if (!m) return null;
      parsed = m[1];
      consumed = m[0].length;
    } else {
      return null;
    }
    items.push(parsed);
    cursor = cursor.slice(consumed).trimStart();
    if (cursor.startsWith(',')) {
      cursor = cursor.slice(1);
    } else if (cursor && !cursor.startsWith('#')) {
      return null;
    }
  }
  return items;
}

function normalizeTomlTableName(rawHeader) {
  return String(rawHeader || '')
    .trim()
    .split('.')
    .map((part) => {
      const p = part.trim();
      if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith('\'') && p.endsWith('\''))) {
        return p.slice(1, -1);
      }
      return p;
    })
    .join('.');
}

function findCodexTomlSections(rawText, serverKey = MCP_SERVER_KEY) {
  const lines = String(rawText || '').split(/\r?\n/);
  const targetExact = `mcp_servers.${serverKey}`;
  const targetPrefix = `${targetExact}.`;
  let inMultiline = null;
  const headers = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inMultiline) {
      if (line.includes(inMultiline)) inMultiline = null;
      continue;
    }
    const tripleDouble = (line.match(/"""/g) || []).length;
    if (tripleDouble % 2 === 1) {
      inMultiline = '"""';
      continue;
    }
    const tripleSingle = (line.match(/'''/g) || []).length;
    if (tripleSingle % 2 === 1) {
      inMultiline = '\'\'\'';
      continue;
    }
    const headerMatch = line.match(/^\s*\[([^\[\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      headers.push({
        lineIndex: i,
        name: normalizeTomlTableName(headerMatch[1]),
      });
    }
  }

  if (inMultiline) {
    return { valid: false, error: 'Config file contains an unclosed multiline TOML string.' };
  }

  let mainSection = null;
  const allMatchingRanges = [];
  for (let idx = 0; idx < headers.length; idx += 1) {
    const start = headers[idx].lineIndex;
    const end = idx + 1 < headers.length ? headers[idx + 1].lineIndex : lines.length;
    const name = headers[idx].name;
    if (name === targetExact) {
      mainSection = { start, end, lines: lines.slice(start, end) };
      allMatchingRanges.push({ start, end });
    } else if (name.startsWith(targetPrefix)) {
      allMatchingRanges.push({ start, end });
    }
  }

  return { valid: true, lines, mainSection, allMatchingRanges };
}

function parseCodexSectionEntry(sectionLines = []) {
  let command = null;
  let args = null;
  let enabled = true;

  for (let i = 1; i < sectionLines.length; i += 1) {
    const line = sectionLines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1];
    const value = kv[2].replace(/\s+#.*$/, '').trim();
    if (key === 'command') {
      command = parseTomlStringValue(value);
    } else if (key === 'args') {
      args = parseTomlStringArray(value);
    } else if (key === 'enabled') {
      if (value === 'false') enabled = false;
      else if (value === 'true') enabled = true;
    }
  }

  return { command, args, enabled };
}

function buildCodexTomlBlock(binaryPath) {
  return [
    `[mcp_servers.${MCP_SERVER_KEY}]`,
    `command = ${JSON.stringify(String(binaryPath || '').trim())}`,
    'args = ["mcp"]',
  ].join('\n');
}

function readTomlConfigFile(fs, configPath) {
  if (!fs.existsSync(configPath)) {
    return { exists: false, raw: '', valid: true, parsed: { valid: true, lines: [], mainSection: null, allMatchingRanges: [] } };
  }
  let raw = '';
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (error) {
    return { exists: true, valid: false, error: `Could not read config: ${error.message}` };
  }
  const parsed = findCodexTomlSections(raw);
  if (!parsed.valid) {
    return { exists: true, valid: false, error: parsed.error };
  }
  return { exists: true, raw, valid: true, parsed };
}

function inspectTomlClient(client, { fs = defaultFs, binaryPath = '', detected = false } = {}) {
  const read = readTomlConfigFile(fs, client.configPath);
  if (!read.valid) {
    return {
      id: client.id,
      name: client.name,
      description: client.description,
      configPath: client.configPath,
      detected,
      status: 'invalid_config',
      error: read.error,
      restartHint: client.restartHint,
    };
  }
  if (!read.parsed.mainSection) {
    return {
      id: client.id,
      name: client.name,
      description: client.description,
      configPath: client.configPath,
      detected,
      status: 'not_connected',
      restartHint: client.restartHint,
    };
  }
  const entry = parseCodexSectionEntry(read.parsed.mainSection.lines);
  const expectedCommand = String(binaryPath || '').trim();
  const matches = entry.enabled !== false
    && entry.command === expectedCommand
    && Array.isArray(entry.args)
    && entry.args.length === 1
    && entry.args[0] === 'mcp';
  return {
    id: client.id,
    name: client.name,
    description: client.description,
    configPath: client.configPath,
    detected,
    status: matches ? 'connected' : 'outdated',
    configuredCommand: entry.command || '',
    restartHint: client.restartHint,
  };
}

function upsertCodexTomlBlock(raw, binaryPath) {
  const block = buildCodexTomlBlock(binaryPath);
  if (!raw || !raw.trim()) {
    return `${block}\n`;
  }
  const parsed = findCodexTomlSections(raw);
  if (!parsed.valid) {
    throw new Error(parsed.error);
  }
  const lines = [...parsed.lines];
  if (parsed.mainSection) {
    const before = lines.slice(0, parsed.mainSection.start);
    const after = lines.slice(parsed.mainSection.end);
    const blockLines = block.split('\n');
    const needsBlankAfter = after.length > 0 && after[0].trim() !== '';
    const merged = [
      ...before,
      ...blockLines,
      ...(needsBlankAfter ? [''] : []),
      ...after,
    ];
    return `${merged.join('\n').replace(/\n+$/, '')}\n`;
  }
  const trimmedEnd = raw.replace(/\s+$/, '');
  return `${trimmedEnd}\n\n${block}\n`;
}

function removeCodexTomlBlock(raw) {
  const parsed = findCodexTomlSections(raw);
  if (!parsed.valid) {
    throw new Error(parsed.error);
  }
  if (!parsed.allMatchingRanges.length) {
    return raw;
  }
  const skip = new Set();
  for (const range of parsed.allMatchingRanges) {
    for (let i = range.start; i < range.end; i += 1) {
      skip.add(i);
    }
  }
  const remaining = parsed.lines.filter((_line, index) => !skip.has(index));
  const joined = remaining.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return joined ? `${joined}\n` : '';
}

function isMatchingEntry(entry, expected, entryFormat = 'standard') {
  if (!isPlainObject(entry)) return false;
  if (entryFormat === 'opencode') {
    if (entry.type !== 'local') return false;
    if (entry.enabled === false) return false;
    if (!Array.isArray(entry.command) || entry.command.length !== expected.command.length) return false;
    return entry.command.every((part, index) => part === expected.command[index]);
  }
  if (entry.command !== expected.command) return false;
  if (expected.type && entry.type !== expected.type) return false;
  if (!Array.isArray(entry.args) || entry.args.length !== expected.args.length) return false;
  return entry.args.every((arg, index) => arg === expected.args[index]);
}

function inspectClient(client, { fs = defaultFs, binaryPath = '' } = {}) {
  const detected = client.detectPaths.some((target) => {
    try {
      return fs.existsSync(target);
    } catch (_error) {
      return false;
    }
  });
  if (client.configFormat === 'toml') {
    return inspectTomlClient(client, { fs, binaryPath, detected });
  }
  const serversKey = client.serversKey || 'mcpServers';
  const entryFormat = client.entryFormat || (client.includeTypeStdio ? 'vscode' : 'standard');
  const expected = buildMcpServerEntry(binaryPath, { entryFormat });
  const read = readConfigFile(fs, client.configPath, serversKey);
  if (!read.valid) {
    return {
      id: client.id,
      name: client.name,
      description: client.description,
      configPath: client.configPath,
      detected,
      status: 'invalid_config',
      error: read.error,
      restartHint: client.restartHint,
    };
  }
  const existingEntry = read.data[serversKey] && read.data[serversKey][MCP_SERVER_KEY];
  if (!existingEntry) {
    return {
      id: client.id,
      name: client.name,
      description: client.description,
      configPath: client.configPath,
      detected,
      status: 'not_connected',
      restartHint: client.restartHint,
    };
  }
  const matches = isMatchingEntry(existingEntry, expected, entryFormat);
  const configuredCommand = Array.isArray(existingEntry.command)
    ? String(existingEntry.command[0] || '')
    : (typeof existingEntry.command === 'string' ? existingEntry.command : '');
  return {
    id: client.id,
    name: client.name,
    description: client.description,
    configPath: client.configPath,
    detected,
    status: matches ? 'connected' : 'outdated',
    configuredCommand,
    restartHint: client.restartHint,
  };
}

function getMcpClientsStatus({
  fs = defaultFs,
  homeDir = os.homedir(),
  applicationsDir = '/Applications',
  binaryPath = '',
} = {}) {
  const clients = getSupportedClients({ homeDir, applicationsDir });
  return clients.map((client) => inspectClient(client, { fs, binaryPath }));
}

function connectMcpClient(clientId, {
  fs = defaultFs,
  homeDir = os.homedir(),
  applicationsDir = '/Applications',
  binaryPath = '',
} = {}) {
  const clients = getSupportedClients({ homeDir, applicationsDir });
  const client = clients.find((entry) => entry.id === clientId);
  if (!client) {
    return { status: 'error', code: 'unknown_client', message: `Unsupported MCP client: ${clientId}` };
  }
  if (!binaryPath || !String(binaryPath).trim()) {
    return { status: 'error', code: 'missing_binary', message: 'Could not locate Escribolt MCP binary path.' };
  }

  if (client.configFormat === 'toml') {
    const read = readTomlConfigFile(fs, client.configPath);
    if (!read.valid) {
      return {
        status: 'error',
        code: 'invalid_config',
        message: `${client.name} config was not modified because it could not be parsed safely (${read.error}).`,
      };
    }
    try {
      const nextRaw = upsertCodexTomlBlock(read.raw, binaryPath);
      writeTextAtomic(fs, client.configPath, nextRaw);
    } catch (error) {
      return {
        status: 'error',
        code: 'write_failed',
        message: `Failed to update ${client.name} config: ${error.message}`,
      };
    }
    return {
      status: 'success',
      clientId: client.id,
      configPath: client.configPath,
      message: `Connected ${client.name}. ${client.restartHint}`,
    };
  }

  const serversKey = client.serversKey || 'mcpServers';
  const entryFormat = client.entryFormat || (client.includeTypeStdio ? 'vscode' : 'standard');
  const read = readConfigFile(fs, client.configPath, serversKey);
  if (!read.valid) {
    return {
      status: 'error',
      code: 'invalid_config',
      message: `${client.name} config was not modified because it could not be parsed safely (${read.error}).`,
    };
  }

  const nextData = {
    ...(!read.exists && client.schemaUrl ? { $schema: client.schemaUrl } : {}),
    ...read.data,
    [serversKey]: {
      ...(read.data[serversKey] || {}),
      [MCP_SERVER_KEY]: buildMcpServerEntry(binaryPath, { entryFormat }),
    },
  };

  try {
    writeJsonAtomic(fs, client.configPath, nextData);
  } catch (error) {
    return {
      status: 'error',
      code: 'write_failed',
      message: `Failed to update ${client.name} config: ${error.message}`,
    };
  }

  return {
    status: 'success',
    clientId: client.id,
    configPath: client.configPath,
    message: `Connected ${client.name}. ${client.restartHint}`,
  };
}

function disconnectMcpClient(clientId, {
  fs = defaultFs,
  homeDir = os.homedir(),
  applicationsDir = '/Applications',
} = {}) {
  const clients = getSupportedClients({ homeDir, applicationsDir });
  const client = clients.find((entry) => entry.id === clientId);
  if (!client) {
    return { status: 'error', code: 'unknown_client', message: `Unsupported MCP client: ${clientId}` };
  }

  if (client.configFormat === 'toml') {
    const read = readTomlConfigFile(fs, client.configPath);
    if (!read.valid) {
      return {
        status: 'error',
        code: 'invalid_config',
        message: `${client.name} config was not modified because it could not be parsed safely (${read.error}).`,
      };
    }
    if (!read.exists || !read.parsed.allMatchingRanges.length) {
      return {
        status: 'success',
        clientId: client.id,
        configPath: client.configPath,
        message: `${client.name} is already disconnected.`,
      };
    }
    try {
      const nextRaw = removeCodexTomlBlock(read.raw);
      writeTextAtomic(fs, client.configPath, nextRaw);
    } catch (error) {
      return {
        status: 'error',
        code: 'write_failed',
        message: `Failed to update ${client.name} config: ${error.message}`,
      };
    }
    return {
      status: 'success',
      clientId: client.id,
      configPath: client.configPath,
      message: `Disconnected ${client.name}. ${client.restartHint}`,
    };
  }

  const serversKey = client.serversKey || 'mcpServers';
  const read = readConfigFile(fs, client.configPath, serversKey);
  if (!read.valid) {
    return {
      status: 'error',
      code: 'invalid_config',
      message: `${client.name} config was not modified because it could not be parsed safely (${read.error}).`,
    };
  }
  if (!read.exists || !read.data[serversKey] || !Object.prototype.hasOwnProperty.call(read.data[serversKey], MCP_SERVER_KEY)) {
    return {
      status: 'success',
      clientId: client.id,
      configPath: client.configPath,
      message: `${client.name} is already disconnected.`,
    };
  }

  const nextServers = { ...read.data[serversKey] };
  delete nextServers[MCP_SERVER_KEY];
  const nextData = {
    ...read.data,
    [serversKey]: nextServers,
  };

  try {
    writeJsonAtomic(fs, client.configPath, nextData);
  } catch (error) {
    return {
      status: 'error',
      code: 'write_failed',
      message: `Failed to update ${client.name} config: ${error.message}`,
    };
  }

  return {
    status: 'success',
    clientId: client.id,
    configPath: client.configPath,
    message: `Disconnected ${client.name}. ${client.restartHint}`,
  };
}

module.exports = {
  MCP_SERVER_KEY,
  buildManualConfigSnippet,
  buildMcpServerEntry,
  connectMcpClient,
  disconnectMcpClient,
  getMcpClientsStatus,
  getSupportedClients,
  isTranslocatedOrDmgPath,
  resolveMcpBinaryPath,
};
