#!/usr/bin/env node

const { sendCompanionRequest } = require('./companion-socket-client');
const { runMcpStdioServer } = require('./escribolt-mcp-server');

const args = process.argv.slice(2);

if (args[0] === 'mcp') {
  runMcpStdioServer();
} else {
  runCli();
}

function fail(error, message, extra = {}) {
  console.error(JSON.stringify({ error, message, ...extra }));
  process.exit(1);
}

function option(name, { required = false } = {}) {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : '';
  if (required && (!value || value.startsWith('--'))) fail('invalid_args', `Missing ${name} value`);
  return value || '';
}

function parseLimit() {
  const value = option('--limit');
  if (!value) return 100;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 500) {
    fail('invalid_args', '--limit must be between 1 and 500');
  }
  return parsed;
}

function printHelp() {
  console.log(`Escribolt Companion CLI

Usage:
  escribolt-companion-cli mcp
  escribolt-companion-cli status
  escribolt-companion-cli recent [--since <iso>] [--until <iso>] [--limit <1-100>]
  escribolt-companion-cli folders list
  escribolt-companion-cli notes list [--limit <1-500>]
  escribolt-companion-cli notes get --id <uuid>
  escribolt-companion-cli recordings list [--limit <1-500>]
  escribolt-companion-cli recordings get --id <uuid>
  escribolt-companion-cli recordings transcript --id <uuid>
  escribolt-companion-cli chats list [--limit <1-500>]
  escribolt-companion-cli chats get --id <uuid> [--full]
  escribolt-companion-cli spaces search --id <folder-id> --query <text>
  escribolt-companion-cli search --query <text> [--limit <1-25>]

The deprecated "notes transcript get" alias remains available for compatibility.`);
}

function parseRequest() {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  const [group, action, third] = args;
  if (group === 'status' && !action) return { command: 'status', payload: {} };
  if (group === 'recent' && (!action || action.startsWith('--'))) {
    const since = option('--since');
    const until = option('--until');
    const rawLimit = option('--limit');
    return {
      command: 'activity.recent',
      payload: {
        ...(since ? { since } : {}),
        ...(until ? { until } : {}),
        ...(rawLimit ? { limit: parseLimit() } : {}),
      },
    };
  }
  if ((group === 'folders' || group === 'spaces') && action === 'list') return { command: 'folders.list', payload: {} };
  if (group === 'notes' && action === 'list') return { command: 'notes.list', payload: { limit: parseLimit() } };
  if (group === 'notes' && action === 'get') return { command: 'notes.get', payload: { id: option('--id', { required: true }) } };
  if (group === 'notes' && action === 'transcript' && third === 'get') {
    return { command: 'notes.transcript.get', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'recordings' && action === 'list') {
    return { command: 'recordings.list', payload: { limit: parseLimit() } };
  }
  if (group === 'recordings' && action === 'get') {
    return { command: 'recordings.get', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'recordings' && action === 'transcript') {
    return { command: 'recordings.transcript', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'chats' && action === 'list') return { command: 'chats.list', payload: { limit: parseLimit() } };
  if (group === 'chats' && action === 'get') {
    return {
      command: 'chats.get',
      payload: { id: option('--id', { required: true }), full: args.includes('--full') },
    };
  }
  if ((group === 'spaces' || group === 'space') && action === 'search') {
    return {
      command: 'space.search',
      payload: {
        folderId: option('--id', { required: true }),
        query: option('--query', { required: true }),
      },
    };
  }
  if (group === 'search') {
    const rawLimit = option('--limit');
    return {
      command: 'search',
      payload: {
        query: option('--query', { required: true }),
        ...(rawLimit ? { limit: parseLimit() } : {}),
      },
    };
  }
  fail('invalid_args', `Unknown command: ${args.join(' ')}`);
}

async function runCli() {
  const { command, payload } = parseRequest();
  const response = await sendCompanionRequest(command, payload);
  const isError = !!response.error || (response.status && !['ok', 'success'].includes(response.status));
  const output = JSON.stringify(response, null, 2);
  if (isError) console.error(output); else console.log(output);
  process.exit(isError ? 1 : 0);
}
