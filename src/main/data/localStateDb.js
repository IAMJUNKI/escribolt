const { app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

let BetterSqlite3 = null;
try {
  BetterSqlite3 = require('better-sqlite3');
} catch (error) {
  console.warn('[local-db] better-sqlite3 is not installed yet; local SQLite persistence is disabled.', error.message);
}

const DATA_PATH = app.getPath('userData');
const LOCAL_STATE_DB_PATH = path.join(DATA_PATH, 'local-private.db');
const LEGACY_SETTINGS_JSON_PATH = path.join(DATA_PATH, 'settings.json');
const LEGACY_AUTH_JSON_PATH = path.join(DATA_PATH, 'auth.json');
const LEGACY_SYNC_JSON_PATH = path.join(DATA_PATH, 'sync-state.json');
const NOTES_STATE_KEY = 'notes-data';
const RECORDINGS_STATE_KEY = 'recordings-data';
const CHATS_STATE_KEY = 'chats-data';

let localStateDb = null;
let localStateDbInitFailed = false;

function openLocalStateDb() {
  if (localStateDb || localStateDbInitFailed || !BetterSqlite3) {
    return localStateDb;
  }

  try {
    const dir = path.dirname(LOCAL_STATE_DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    localStateDb = new BetterSqlite3(LOCAL_STATE_DB_PATH);
    localStateDb.pragma('journal_mode = WAL');
    localStateDb.pragma('foreign_keys = ON');
    localStateDb.exec(`
      CREATE TABLE IF NOT EXISTS local_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  } catch (error) {
    console.error('[local-db] Failed to initialize local SQLite database:', error.message);
    localStateDb = null;
    localStateDbInitFailed = true;
  }

  return localStateDb;
}

function ensureLocalStateDbAvailableOrExit() {
  const db = openLocalStateDb();
  if (db) return true;

  const message = [
    'Escribolt could not initialize secure local storage (local-private.db).',
    '',
    'Data persistence and BYOK secret storage require SQLite to be available.',
    'If you are running from source, run: npm run rebuild:native',
    'Then restart the app.',
  ].join('\n');

  try {
    dialog.showErrorBox('Local Storage Initialization Failed', message);
  } catch (_error) {
    console.error(message);
  }
  app.exit(1);
  return false;
}

function deepClone(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_error) {
    return value;
  }
}

function readLocalStateValue(key, fallbackValue = null) {
  const db = openLocalStateDb();
  if (!db) {
    return deepClone(fallbackValue);
  }

  try {
    const row = db.prepare('SELECT value_json FROM local_state WHERE key = ?').get(key);
    if (!row || typeof row.value_json !== 'string') {
      return deepClone(fallbackValue);
    }
    const parsed = JSON.parse(row.value_json);
    return parsed === undefined ? deepClone(fallbackValue) : parsed;
  } catch (error) {
    console.error(`[local-db] Failed to read key "${key}":`, error.message);
    return deepClone(fallbackValue);
  }
}

function writeLocalStateValue(key, value) {
  const db = openLocalStateDb();
  if (!db) {
    return false;
  }

  try {
    db.prepare(`
      INSERT INTO local_state (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `).run(key, JSON.stringify(value ?? {}), Date.now());
    return true;
  } catch (error) {
    console.error(`[local-db] Failed to write key "${key}":`, error.message);
    return false;
  }
}

function hasLocalStateValue(key) {
  const db = openLocalStateDb();
  if (!db) return false;
  try {
    const row = db.prepare('SELECT 1 AS has_key FROM local_state WHERE key = ?').get(key);
    return !!(row && row.has_key === 1);
  } catch (error) {
    console.error(`[local-db] Failed to check key "${key}":`, error.message);
    return false;
  }
}

function createSqliteStateStore({ key, defaults = {} }) {
  let initial = readLocalStateValue(key, null);

  if (!initial || typeof initial !== 'object') {
    initial = {};
  }

  let cache = {
    ...(deepClone(defaults) || {}),
    ...initial,
  };
  writeLocalStateValue(key, cache);

  return {
    get store() {
      return cache;
    },
    get(name) {
      return cache ? cache[name] : undefined;
    },
    set(payload = {}) {
      if (!payload || typeof payload !== 'object') {
        return;
      }
      cache = {
        ...(cache || {}),
        ...payload,
      };
      writeLocalStateValue(key, cache);
    },
  };
}

function cleanupLegacyConversationsData() {
  const legacyPath = path.join(DATA_PATH, 'conversations.json');
  try {
    if (fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  } catch (e) {
    console.warn('Failed to remove legacy conversations.json:', e.message);
  }
}

function readJsonFileIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return null;
    return JSON.parse(raw);
  } catch (error) {
    console.warn(`[local-db] Failed to read legacy JSON file ${filePath}:`, error.message);
    return null;
  }
}

function removeFileIfExists(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.warn(`[local-db] Failed to remove legacy JSON file ${filePath}:`, error.message);
  }
}

function migrateLegacyJsonStateStores({ userSettingsStore, authStore, syncStore } = {}) {
  const marker = readLocalStateValue('legacy-json-migration', null);
  if (marker && marker.completed === true) {
    return;
  }

  const imported = {
    settings: false,
    auth: false,
    syncState: false,
  };

  const legacySettings = readJsonFileIfExists(LEGACY_SETTINGS_JSON_PATH);
  if (legacySettings && typeof legacySettings === 'object' && userSettingsStore) {
    userSettingsStore.set(legacySettings);
    imported.settings = true;
  }

  const legacyAuth = readJsonFileIfExists(LEGACY_AUTH_JSON_PATH);
  if (legacyAuth && typeof legacyAuth === 'object' && authStore) {
    authStore.set(legacyAuth);
    imported.auth = true;
  }

  const legacySync = readJsonFileIfExists(LEGACY_SYNC_JSON_PATH);
  if (legacySync && typeof legacySync === 'object' && syncStore) {
    syncStore.set(legacySync);
    imported.syncState = true;
  }

  removeFileIfExists(LEGACY_SETTINGS_JSON_PATH);
  removeFileIfExists(LEGACY_AUTH_JSON_PATH);
  removeFileIfExists(LEGACY_SYNC_JSON_PATH);

  writeLocalStateValue('legacy-json-migration', {
    completed: true,
    completedAt: Date.now(),
    imported,
  });
}

module.exports = {
  CHATS_STATE_KEY,
  DATA_PATH,
  LOCAL_STATE_DB_PATH,
  NOTES_STATE_KEY,
  RECORDINGS_STATE_KEY,
  cleanupLegacyConversationsData,
  createSqliteStateStore,
  deepClone,
  ensureLocalStateDbAvailableOrExit,
  hasLocalStateValue,
  migrateLegacyJsonStateStores,
  openLocalStateDb,
  readJsonFileIfExists,
  readLocalStateValue,
  removeFileIfExists,
  writeLocalStateValue,
};
