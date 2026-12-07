const crypto = require('crypto');

const ENTITY_TYPES = new Set(['folders', 'recordings', 'transcripts', 'notes', 'chats']);
const CLOUD_POLICIES = new Set(['enabled', 'paused']);
const CLOUD_STATES = new Set(['local-only', 'pending', 'synced', 'paused', 'conflict', 'failed']);

function requireIdentifier(value, label) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > 256) {
    throw new TypeError(`${label} is required`);
  }
  return normalized;
}

function requireEntityType(value) {
  const normalized = requireIdentifier(value, 'entityType');
  if (!ENTITY_TYPES.has(normalized)) {
    throw new TypeError(`Unsupported sync entity type: ${normalized}`);
  }
  return normalized;
}

function normalizeVersion(value) {
  const version = Number.parseInt(value, 10);
  return Number.isFinite(version) && version > 0 ? version : 0;
}

function mapBindingRow(row) {
  if (!row) return null;
  let observedPayload = null;
  if (row.observed_payload_json) {
    try { observedPayload = JSON.parse(row.observed_payload_json); } catch (_error) { observedPayload = null; }
  }
  return {
    accountId: row.account_id,
    entityType: row.entity_type,
    localId: row.local_id,
    remoteId: row.remote_id,
    policy: row.policy,
    syncState: row.sync_state,
    acknowledgedVersion: Number(row.acknowledged_version || 0),
    observedVersion: Number(row.observed_version || 0),
    observedPayload,
    dirtyRevision: Number(row.dirty_revision || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function createCloudSyncStore({ openLocalStateDb, now = Date.now, randomUUID = crypto.randomUUID } = {}) {
  function getDb() {
    const db = typeof openLocalStateDb === 'function' ? openLocalStateDb() : null;
    if (!db) throw new Error('Local SQLite database is unavailable');
    return db;
  }

  function getBindingForLocal(entityType, localId) {
    const type = requireEntityType(entityType);
    const id = requireIdentifier(localId, 'localId');
    return mapBindingRow(getDb().prepare(`
      SELECT * FROM cloud_bindings WHERE entity_type = ? AND local_id = ?
    `).get(type, id));
  }

  function getBindingForRemote(accountId, entityType, remoteId) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const id = requireIdentifier(remoteId, 'remoteId');
    return mapBindingRow(getDb().prepare(`
      SELECT * FROM cloud_bindings
      WHERE account_id = ? AND entity_type = ? AND remote_id = ?
    `).get(account, type, id));
  }

  function removeBinding(entityType, localId) {
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    getDb().prepare('DELETE FROM cloud_bindings WHERE entity_type = ? AND local_id = ?').run(type, local);
  }

  function upsertBinding({
    accountId,
    entityType,
    localId,
    remoteId,
    policy = 'enabled',
    syncState = policy === 'paused' ? 'paused' : 'pending',
    acknowledgedVersion = 0,
    observedVersion = acknowledgedVersion,
    observedPayload = null,
    dirtyRevision = 0,
  } = {}) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    const remote = requireIdentifier(remoteId || local, 'remoteId');
    if (!CLOUD_POLICIES.has(policy)) throw new TypeError(`Unsupported cloud policy: ${policy}`);
    if (!CLOUD_STATES.has(syncState)) throw new TypeError(`Unsupported cloud state: ${syncState}`);

    const existingLocal = getBindingForLocal(type, local);
    if (existingLocal && existingLocal.accountId !== account) {
      throw new Error('Local entity is already bound to another cloud account');
    }
    const existingRemote = getBindingForRemote(account, type, remote);
    if (existingRemote && existingRemote.localId !== local) {
      // A remote identity is immutable within an account.  Ordinary pulls
      // must never silently move it to a different local entity; collision
      // remapping requires an explicit migration/duplication operation.
      throw new Error('Remote entity is already bound to another local entity');
    }

    const timestamp = Number(now());
    getDb().prepare(`
      INSERT INTO cloud_bindings (
        account_id, entity_type, local_id, remote_id, policy, sync_state,
        acknowledged_version, observed_version, observed_payload_json, dirty_revision, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, entity_type, remote_id) DO UPDATE SET
        local_id = excluded.local_id,
        policy = excluded.policy,
        sync_state = excluded.sync_state,
        acknowledged_version = excluded.acknowledged_version,
        observed_version = MAX(cloud_bindings.observed_version, excluded.observed_version),
        observed_payload_json = CASE
          WHEN excluded.observed_version >= cloud_bindings.observed_version
            THEN COALESCE(excluded.observed_payload_json, cloud_bindings.observed_payload_json)
          ELSE cloud_bindings.observed_payload_json
        END,
        dirty_revision = MAX(cloud_bindings.dirty_revision, excluded.dirty_revision),
        updated_at = excluded.updated_at
    `).run(
      account,
      type,
      local,
      remote,
      policy,
      syncState,
      normalizeVersion(acknowledgedVersion),
      normalizeVersion(observedVersion),
      observedPayload && typeof observedPayload === 'object' ? JSON.stringify(observedPayload) : null,
      Math.max(0, Number.parseInt(dirtyRevision, 10) || 0),
      timestamp,
    );
    return getBindingForRemote(account, type, remote);
  }

  function setPolicy(entityType, localId, policy) {
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    if (!CLOUD_POLICIES.has(policy)) throw new TypeError(`Unsupported cloud policy: ${policy}`);
    const result = getDb().prepare(`
      UPDATE cloud_bindings
      SET policy = ?, sync_state = ?, updated_at = ?
      WHERE entity_type = ? AND local_id = ?
    `).run(policy, policy === 'paused' ? 'paused' : 'pending', Number(now()), type, local);
    return result.changes > 0 ? getBindingForLocal(type, local) : null;
  }

  function observeRemoteVersion(accountId, entityType, remoteId, version, payload = null) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const remote = requireIdentifier(remoteId, 'remoteId');
    getDb().prepare(`
      UPDATE cloud_bindings
      SET observed_version = MAX(observed_version, ?),
          observed_payload_json = CASE
            WHEN ? >= observed_version THEN COALESCE(?, observed_payload_json)
            ELSE observed_payload_json
          END,
          updated_at = ?
      WHERE account_id = ? AND entity_type = ? AND remote_id = ?
    `).run(
      normalizeVersion(version),
      normalizeVersion(version),
      payload && typeof payload === 'object' ? JSON.stringify(payload) : null,
      Number(now()),
      account,
      type,
      remote,
    );
    return getBindingForRemote(account, type, remote);
  }

  function queueMutation({
    mutationId = randomUUID(),
    accountId,
    entityType,
    localId,
    localRevision,
    baseVersion = 0,
    operation = 'upsert',
    payload = null,
  } = {}) {
    const mutation = requireIdentifier(mutationId, 'mutationId');
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    const revision = Math.max(1, Number.parseInt(localRevision, 10) || 1);
    if (!['upsert', 'delete'].includes(operation)) throw new TypeError(`Unsupported operation: ${operation}`);
    const timestamp = Number(now());
    getDb().prepare(`
      DELETE FROM sync_outbox_v2
      WHERE account_id = ? AND entity_type = ? AND local_id = ? AND mutation_id <> ?
    `).run(account, type, local, mutation);
    getDb().prepare(`
      INSERT INTO sync_outbox_v2 (
        mutation_id, account_id, entity_type, local_id, local_revision, base_version,
        operation, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(mutation_id) DO NOTHING
    `).run(
      mutation,
      account,
      type,
      local,
      revision,
      normalizeVersion(baseVersion),
      operation,
      payload === null ? null : JSON.stringify(payload),
      timestamp,
      timestamp,
    );
    return mutation;
  }

  function listOutbox(accountId, { limit = 100 } = {}) {
    const account = requireIdentifier(accountId, 'accountId');
    const boundedLimit = Math.max(1, Math.min(500, Number.parseInt(limit, 10) || 100));
    return getDb().prepare(`
      SELECT * FROM sync_outbox_v2
      WHERE account_id = ?
      ORDER BY created_at ASC, mutation_id ASC
      LIMIT ?
    `).all(account, boundedLimit).map((row) => ({
      mutationId: row.mutation_id,
      accountId: row.account_id,
      entityType: row.entity_type,
      localId: row.local_id,
      localRevision: Number(row.local_revision),
      baseVersion: Number(row.base_version || 0),
      operation: row.operation,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      retryCount: Number(row.retry_count || 0),
      lastError: row.last_error || '',
    }));
  }

  function acknowledgeMutation(mutationId) {
    const mutation = requireIdentifier(mutationId, 'mutationId');
    return getDb().prepare('DELETE FROM sync_outbox_v2 WHERE mutation_id = ?').run(mutation).changes > 0;
  }

  function recordMutationFailure(mutationId, message = '') {
    const mutation = requireIdentifier(mutationId, 'mutationId');
    return getDb().prepare(`
      UPDATE sync_outbox_v2
      SET retry_count = retry_count + 1, last_error = ?, updated_at = ?
      WHERE mutation_id = ?
    `).run(String(message || '').slice(0, 1000), Number(now()), mutation).changes > 0;
  }

  function rebasePendingMutations(accountId, entityType, localId, baseVersion) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    return getDb().prepare(`
      UPDATE sync_outbox_v2
      SET base_version = ?, updated_at = ?
      WHERE account_id = ? AND entity_type = ? AND local_id = ?
    `).run(normalizeVersion(baseVersion), Number(now()), account, type, local).changes;
  }

  function setBindingSyncState(entityType, localId, syncState) {
    const type = requireEntityType(entityType);
    const local = requireIdentifier(localId, 'localId');
    if (!CLOUD_STATES.has(syncState)) throw new TypeError(`Unsupported cloud state: ${syncState}`);
    const result = getDb().prepare(`
      UPDATE cloud_bindings SET sync_state = ?, updated_at = ?
      WHERE entity_type = ? AND local_id = ?
    `).run(syncState, Number(now()), type, local);
    return result.changes > 0 ? getBindingForLocal(type, local) : null;
  }

  function getCursor(accountId, entityType) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const row = getDb().prepare(`
      SELECT * FROM sync_cursors_v2 WHERE account_id = ? AND entity_type = ?
    `).get(account, type);
    return {
      updatedAt: Number(row && row.updated_at_cursor || 0),
      id: String(row && row.id_cursor || ''),
    };
  }

  function setCursor(accountId, entityType, cursor = {}) {
    const account = requireIdentifier(accountId, 'accountId');
    const type = requireEntityType(entityType);
    const updatedAtCursor = Math.max(0, Number.parseInt(cursor.updatedAt, 10) || 0);
    const idCursor = typeof cursor.id === 'string' ? cursor.id.slice(0, 256) : '';
    getDb().prepare(`
      INSERT INTO sync_cursors_v2 (
        account_id, entity_type, updated_at_cursor, id_cursor, updated_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account_id, entity_type) DO UPDATE SET
        updated_at_cursor = excluded.updated_at_cursor,
        id_cursor = excluded.id_cursor,
        updated_at = excluded.updated_at
    `).run(account, type, updatedAtCursor, idCursor, Number(now()));
    return getCursor(account, type);
  }

  function getLegacySyncReview() {
    const row = getDb().prepare('SELECT * FROM legacy_sync_quarantine WHERE id = 1').get();
    if (!row) return null;
    return {
      payload: JSON.parse(row.payload_json),
      quarantinedAt: Number(row.quarantined_at),
      reviewStatus: row.review_status,
    };
  }

  function getLegacySyncReviewStatus() {
    const row = getDb().prepare('SELECT quarantined_at, review_status, length(payload_json) AS payload_bytes FROM legacy_sync_quarantine WHERE id = 1').get();
    if (!row) return { status: 'clear', quarantinedAt: 0, reviewStatus: 'none', payloadBytes: 0 };
    return {
      status: row.review_status === 'reviewed' ? 'reviewed' : 'review',
      quarantinedAt: Number(row.quarantined_at || 0),
      reviewStatus: row.review_status,
      payloadBytes: Number(row.payload_bytes || 0),
    };
  }

  function markLegacySyncReviewReviewed() {
    const db = getDb();
    db.prepare(`
      UPDATE legacy_sync_quarantine
      SET review_status = 'reviewed'
      WHERE id = 1
    `).run();
    return getLegacySyncReviewStatus();
  }

  return Object.freeze({
    acknowledgeMutation,
    getBindingForLocal,
    getBindingForRemote,
    getCursor,
    getLegacySyncReview,
    getLegacySyncReviewStatus,
    markLegacySyncReviewReviewed,
    listOutbox,
    removeBinding,
    observeRemoteVersion,
    queueMutation,
    rebasePendingMutations,
    recordMutationFailure,
    setCursor,
    setBindingSyncState,
    setPolicy,
    upsertBinding,
  });
}

module.exports = {
  CLOUD_POLICIES,
  CLOUD_STATES,
  ENTITY_TYPES,
  createCloudSyncStore,
  mapBindingRow,
  normalizeVersion,
  requireEntityType,
  requireIdentifier,
};
