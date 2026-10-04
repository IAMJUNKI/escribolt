const { app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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
const LEGACY_MIGRATION_KEY = 'legacy-json-migration-v2';
const LEGACY_BACKUP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const LOCAL_SCHEMA_BACKUP_PATTERN = /^local-private\.db\.pre-v2\.\d+\.bak$/;

let localStateDb = null;
let localStateDbInitFailed = false;
let localStateTransactionDepth = 0;

function openLocalStateDb() {
  if (localStateDb || localStateDbInitFailed || !BetterSqlite3) {
    return localStateDb;
  }

  try {
    const dir = path.dirname(LOCAL_STATE_DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const hadExistingDatabase = fs.existsSync(LOCAL_STATE_DB_PATH);
    localStateDb = new BetterSqlite3(LOCAL_STATE_DB_PATH);
    localStateDb.pragma('journal_mode = WAL');
    localStateDb.pragma('foreign_keys = ON');
    const alreadyMigrated = Boolean(localStateDb.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cloud_bindings'",
    ).get());
    if (!alreadyMigrated && hadExistingDatabase) {
      try {
        localStateDb.pragma('wal_checkpoint(TRUNCATE)');
        const snapshotPath = `${LOCAL_STATE_DB_PATH}.pre-v2.${Date.now()}.bak`;
        fs.copyFileSync(LOCAL_STATE_DB_PATH, snapshotPath);
      } catch (error) {
        // A failed snapshot must not make the existing local vault unusable;
        // schema creation remains transactional and will fail closed below.
        console.warn('[local-db] Could not create pre-v2 schema snapshot:', error.message);
      }
    }
    localStateDb.exec(`
      CREATE TABLE IF NOT EXISTS local_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloud_bindings (
        account_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        local_id TEXT NOT NULL,
        remote_id TEXT NOT NULL,
        policy TEXT NOT NULL DEFAULT 'enabled'
          CHECK (policy IN ('enabled', 'paused')),
        sync_state TEXT NOT NULL DEFAULT 'local-only'
          CHECK (sync_state IN ('local-only', 'pending', 'synced', 'paused', 'conflict', 'failed')),
        acknowledged_version INTEGER NOT NULL DEFAULT 0,
        observed_version INTEGER NOT NULL DEFAULT 0,
        observed_payload_json TEXT,
        dirty_revision INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, entity_type, remote_id),
        UNIQUE (entity_type, local_id)
      );

      CREATE TABLE IF NOT EXISTS sync_outbox_v2 (
        mutation_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        local_id TEXT NOT NULL,
        local_revision INTEGER NOT NULL,
        base_version INTEGER NOT NULL DEFAULT 0,
        operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
        payload_json TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sync_outbox_v2_account_idx
        ON sync_outbox_v2 (account_id, created_at, mutation_id);

      CREATE TABLE IF NOT EXISTS sync_cursors_v2 (
        account_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        updated_at_cursor INTEGER NOT NULL DEFAULT 0,
        id_cursor TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, entity_type)
      );

      CREATE TABLE IF NOT EXISTS legacy_sync_quarantine (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload_json TEXT NOT NULL,
        quarantined_at INTEGER NOT NULL,
        review_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (review_status IN ('pending', 'reviewed'))
      );
    `);
    const outboxColumns = localStateDb.prepare('PRAGMA table_info(sync_outbox_v2)').all();
    if (!outboxColumns.some((column) => column.name === 'base_version')) {
      localStateDb.exec('ALTER TABLE sync_outbox_v2 ADD COLUMN base_version INTEGER NOT NULL DEFAULT 0');
    }
    const bindingColumns = localStateDb.prepare('PRAGMA table_info(cloud_bindings)').all();
    if (!bindingColumns.some((column) => column.name === 'observed_payload_json')) {
      localStateDb.exec('ALTER TABLE cloud_bindings ADD COLUMN observed_payload_json TEXT');
    }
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

function writeLocalStateValueOrThrow(key, value) {
  if (!writeLocalStateValue(key, value)) {
    throw new Error(`Failed to persist local state key "${key}"`);
  }
  return true;
}

function runLocalStateTransaction(callback) {
  const db = openLocalStateDb();
  if (!db) {
    throw new Error('Local SQLite database is unavailable');
  }
  if (typeof callback !== 'function') {
    throw new TypeError('A transaction callback is required');
  }
  // better-sqlite3 rejects nested transactions.  Treat nested persistence
  // calls as part of the outer transaction so a pull page or multi-entity
  // mutation can commit domain state, bindings, outbox, and cursors together.
  if (localStateTransactionDepth > 0) return callback();
  return db.transaction(() => {
    localStateTransactionDepth += 1;
    try {
      return callback();
    } finally {
      localStateTransactionDepth -= 1;
    }
  })();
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
  writeLocalStateValueOrThrow(key, cache);

  function reload() {
    const stored = readLocalStateValue(key, null);
    cache = {
      ...(deepClone(defaults) || {}),
      ...(stored && typeof stored === 'object' ? stored : {}),
    };
    return cache;
  }

  return {
    get store() {
      return cache;
    },
    get(name) {
      return cache ? cache[name] : undefined;
    },
    set(payload = {}) {
      if (!payload || typeof payload !== 'object') {
        return false;
      }
      const nextCache = {
        ...(cache || {}),
        ...payload,
      };
      writeLocalStateValueOrThrow(key, nextCache);
      cache = nextCache;
      return true;
    },
    reload,
    key,
  };
}

function normalizeScopeId(scopeId) {
  const normalized = typeof scopeId === 'string' ? scopeId.trim() : '';
  return normalized && normalized.length <= 256 ? normalized : 'guest';
}

function createScopedSqliteStateStore({ keyPrefix, scopeId = 'guest', defaults = {} } = {}) {
  if (typeof keyPrefix !== 'string' || !keyPrefix.trim()) {
    throw new TypeError('keyPrefix is required');
  }
  let currentScopeId = normalizeScopeId(scopeId);
  let delegate = createSqliteStateStore({
    key: `${keyPrefix}:${encodeURIComponent(currentScopeId)}`,
    defaults,
  });

  function setScope(nextScopeId) {
    const normalized = normalizeScopeId(nextScopeId);
    if (normalized === currentScopeId) return false;
    currentScopeId = normalized;
    delegate = createSqliteStateStore({
      key: `${keyPrefix}:${encodeURIComponent(currentScopeId)}`,
      defaults,
    });
    return true;
  }

  return {
    get store() {
      return delegate.store;
    },
    get key() {
      return delegate.key;
    },
    getScope: () => currentScopeId,
    get: (name) => delegate.get(name),
    reload: () => delegate.reload(),
    set: (payload) => delegate.set(payload),
    setScope,
  };
}

function quarantineLegacySyncStateValue({ legacyKey = 'sync-state' } = {}) {
  const db = openLocalStateDb();
  if (!db) throw new Error('Cannot quarantine legacy sync state without SQLite');
  const markerKey = 'legacy-sync-state-quarantine-v2';
  const marker = readLocalStateValue(markerKey, null);
  if (marker && marker.completed === true) return marker;
  const legacyValue = readLocalStateValue(legacyKey, null);
  const completedAt = Date.now();
  runLocalStateTransaction(() => {
    if (legacyValue && typeof legacyValue === 'object') {
      db.prepare(`
        INSERT INTO legacy_sync_quarantine (id, payload_json, quarantined_at, review_status)
        VALUES (1, ?, ?, 'pending')
        ON CONFLICT(id) DO UPDATE SET
          payload_json = excluded.payload_json,
          quarantined_at = excluded.quarantined_at,
          review_status = 'pending'
      `).run(JSON.stringify(legacyValue), completedAt);
    }
    writeLocalStateValueOrThrow(markerKey, {
      completed: true,
      completedAt,
      hadLegacyState: !!(legacyValue && typeof legacyValue === 'object'),
    });
  });
  return readLocalStateValue(markerKey, null);
}

function cleanupLegacyConversationsData() {
  const legacyPath = path.join(DATA_PATH, 'conversations.json');
  try {
    if (fs.existsSync(legacyPath)) {
      const backupPath = `${legacyPath}.migrated.bak`;
      if (!fs.existsSync(backupPath)) {
        fs.renameSync(legacyPath, backupPath);
      }
    }
  } catch (e) {
    console.warn('Failed to back up legacy conversations.json:', e.message);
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

function hashBuffer(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function readLegacyJsonSource(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath);
  if (!raw.length || !raw.toString('utf8').trim()) {
    throw new Error(`Legacy JSON file is empty: ${filePath}`);
  }
  let value;
  try {
    value = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    throw new Error(`Legacy JSON file is invalid (${filePath}): ${error.message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Legacy JSON file must contain an object: ${filePath}`);
  }
  return {
    filePath,
    hash: hashBuffer(raw),
    value,
  };
}

function backupMigratedSource(source, completedAt) {
  if (!source || !source.filePath || !fs.existsSync(source.filePath)) return null;
  const current = fs.readFileSync(source.filePath);
  if (hashBuffer(current) !== source.hash) {
    throw new Error(`Legacy source changed during migration: ${source.filePath}`);
  }
  const preferred = `${source.filePath}.migrated.bak`;
  const backupPath = fs.existsSync(preferred)
    ? `${source.filePath}.migrated.${completedAt}.bak`
    : preferred;
  fs.renameSync(source.filePath, backupPath);
  return backupPath;
}

function pruneExpiredLegacyBackups({ now = Date.now(), retentionMs = LEGACY_BACKUP_RETENTION_MS } = {}) {
  let entries = [];
  try {
    entries = fs.readdirSync(DATA_PATH, { withFileTypes: true });
  } catch (_error) {
    return [];
  }
  const removed = [];
  for (const entry of entries) {
    if (!entry.isFile() || (!/\.migrated(?:\.\d+)?\.bak$/.test(entry.name)
      && !LOCAL_SCHEMA_BACKUP_PATTERN.test(entry.name))) continue;
    const filePath = path.join(DATA_PATH, entry.name);
    try {
      const stat = fs.statSync(filePath);
      if ((now - stat.mtimeMs) < retentionMs) continue;
      fs.unlinkSync(filePath);
      removed.push(filePath);
    } catch (error) {
      console.warn(`[local-db] Failed to prune migration backup ${filePath}:`, error.message);
    }
  }
  return removed;
}

function migrateLegacyJsonStateStores({ userSettingsStore, authStore, syncStore } = {}) {
  const db = openLocalStateDb();
  if (!db) {
    throw new Error('Cannot migrate legacy state without SQLite');
  }
  const marker = readLocalStateValue(LEGACY_MIGRATION_KEY, null);
  if (marker && marker.completed === true) {
    // A rename can fail independently of the transactional import (for
    // example, a locked file).  Retry outstanding backups on the next start
    // while keeping the already-validated data available.
    const pending = Array.isArray(marker.pendingBackupPaths) ? marker.pendingBackupPaths : [];
    if (pending.length) {
      const completedAt = Number(marker.completedAt || Date.now());
      const remaining = [];
      for (const filePath of pending) {
        if (!fs.existsSync(filePath)) continue;
        try {
          const raw = fs.readFileSync(filePath);
          backupMigratedSource({ filePath, hash: hashBuffer(raw) }, completedAt);
        } catch (error) {
          remaining.push(filePath);
          console.warn('[local-db] Failed to retry migration backup:', error.message);
        }
      }
      if (remaining.length !== pending.length) {
        writeLocalStateValueOrThrow(LEGACY_MIGRATION_KEY, { ...marker, pendingBackupPaths: remaining });
      }
    }
    pruneExpiredLegacyBackups();
    return marker;
  }

  const imported = {
    settings: false,
    auth: false,
    syncState: false,
  };

  const sources = {
    settings: readLegacyJsonSource(LEGACY_SETTINGS_JSON_PATH),
    auth: readLegacyJsonSource(LEGACY_AUTH_JSON_PATH),
    syncState: readLegacyJsonSource(LEGACY_SYNC_JSON_PATH),
  };
  const completedAt = Date.now();
  const hashes = Object.fromEntries(Object.entries(sources)
    .filter(([, source]) => !!source)
    .map(([name, source]) => [name, source.hash]));

  runLocalStateTransaction(() => {
    if (sources.settings && userSettingsStore) {
      const existing = readLocalStateValue(userSettingsStore.key || 'settings', {});
      writeLocalStateValueOrThrow(userSettingsStore.key || 'settings', { ...existing, ...sources.settings.value });
      imported.settings = true;
    }
    if (sources.auth && authStore) {
      const existing = readLocalStateValue(authStore.key || 'auth', {});
      writeLocalStateValueOrThrow(authStore.key || 'auth', { ...existing, ...sources.auth.value });
      imported.auth = true;
    }
    if (sources.syncState && syncStore) {
      db.prepare(`
        INSERT INTO legacy_sync_quarantine (id, payload_json, quarantined_at, review_status)
        VALUES (1, ?, ?, 'pending')
        ON CONFLICT(id) DO UPDATE SET
          payload_json = excluded.payload_json,
          quarantined_at = excluded.quarantined_at,
          review_status = 'pending'
      `).run(JSON.stringify(sources.syncState.value), completedAt);
      imported.syncState = true;
    }
    // Read back every imported value before the marker is written.  This keeps
    // a crash, malformed adapter, or partial write fail-closed and retryable.
    const assertMergedFields = (store, source) => {
      if (!store || !source) return;
      const storeKey = store.key || 'settings';
      const actual = readLocalStateValue(storeKey, {});
      for (const [field, value] of Object.entries(source.value || {})) {
        if (JSON.stringify(actual && actual[field]) !== JSON.stringify(value)) {
          throw new Error(`Legacy migration readback mismatch for ${storeKey}.${field}`);
        }
      }
    };
    assertMergedFields(userSettingsStore, sources.settings);
    assertMergedFields(authStore, sources.auth);
    if (sources.syncState && syncStore) {
      const row = db.prepare('SELECT payload_json FROM legacy_sync_quarantine WHERE id = 1').get();
      if (!row || JSON.stringify(JSON.parse(row.payload_json)) !== JSON.stringify(sources.syncState.value)) {
        throw new Error('Legacy migration readback mismatch for sync quarantine');
      }
    }
    writeLocalStateValueOrThrow(LEGACY_MIGRATION_KEY, {
      completed: true,
      completedAt,
      imported,
      hashes,
      backupRetentionUntil: completedAt + LEGACY_BACKUP_RETENTION_MS,
      pendingBackupPaths: Object.values(sources).filter(Boolean).map((source) => source.filePath),
    });
  });

  const pendingBackupPaths = [];
  for (const source of Object.values(sources)) {
    if (!source) continue;
    try {
      backupMigratedSource(source, completedAt);
    } catch (error) {
      pendingBackupPaths.push(source.filePath);
      console.warn('[local-db] Migration committed but source backup rename failed:', error.message);
    }
  }

  if (pendingBackupPaths.length) {
    const committedMarker = readLocalStateValue(LEGACY_MIGRATION_KEY, {});
    writeLocalStateValueOrThrow(LEGACY_MIGRATION_KEY, {
      ...committedMarker,
      pendingBackupPaths,
    });
  }

  for (const store of [userSettingsStore, authStore, syncStore]) {
    if (store && typeof store.reload === 'function') store.reload();
  }
  return readLocalStateValue(LEGACY_MIGRATION_KEY, null);
}

module.exports = {
  CHATS_STATE_KEY,
  DATA_PATH,
  LOCAL_STATE_DB_PATH,
  LEGACY_BACKUP_RETENTION_MS,
  LOCAL_SCHEMA_BACKUP_PATTERN,
  LEGACY_MIGRATION_KEY,
  NOTES_STATE_KEY,
  RECORDINGS_STATE_KEY,
  cleanupLegacyConversationsData,
  createScopedSqliteStateStore,
  createSqliteStateStore,
  deepClone,
  ensureLocalStateDbAvailableOrExit,
  hasLocalStateValue,
  migrateLegacyJsonStateStores,
  openLocalStateDb,
  quarantineLegacySyncStateValue,
  readJsonFileIfExists,
  readLocalStateValue,
  removeFileIfExists,
  runLocalStateTransaction,
  pruneExpiredLegacyBackups,
  writeLocalStateValue,
  writeLocalStateValueOrThrow,
};
