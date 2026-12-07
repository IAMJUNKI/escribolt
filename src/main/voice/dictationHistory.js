/**
 * Dictation history: every dictation (hold-to-talk, hands-free) and Quick
 * Note capture, kept on this Mac only.
 *
 * History is never synced, whatever the sync settings say: it holds
 * everything the user said into other apps. Entries are pruned by the
 * user's retention choice and capped at MAX_HISTORY_ENTRIES.
 */

const HISTORY_RETENTION_OPTIONS = ['off', '1d', '7d', '30d', 'forever'];
const DEFAULT_HISTORY_RETENTION = '30d';
const MAX_HISTORY_ENTRIES = 2000;
const MAX_HISTORY_TEXT_LENGTH = 20000;
const MAX_PENDING_ATTEMPTS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = {
  '1d': DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
};

const HISTORY_KINDS = new Set(['hold', 'hands-free', 'shortcut', 'quick-note']);
const HISTORY_STATUSES = new Set(['completed', 'failed']);

function normalizeHistoryRetention(value) {
  return HISTORY_RETENTION_OPTIONS.includes(value) ? value : DEFAULT_HISTORY_RETENTION;
}

function resolveHistoryKind({ actionMode, activationSource } = {}) {
  if (actionMode === 'quick-note') return 'quick-note';
  if (activationSource === 'fn-hold') return 'hold';
  if (activationSource === 'hands-free-toggle') return 'hands-free';
  return 'shortcut';
}

function cleanText(value) {
  return typeof value === 'string' ? value.slice(0, MAX_HISTORY_TEXT_LENGTH) : '';
}

function cleanShortText(value, max = 120) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function toTimestamp(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function toDuration(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

/**
 * The speech route a dictation used, reduced to what the history shows.
 */
function describeSpeechRoute(route, { streaming = false } = {}) {
  if (!route || typeof route !== 'object') return null;
  const provider = cleanShortText(route.provider, 40);
  const mode = cleanShortText(route.mode, 40);
  if (!provider && !mode) return null;
  return {
    provider,
    mode,
    model: cleanShortText(route.model, 80),
    // What the user chose ('multi'/'auto' when detecting) and what the
    // engine reported hearing, when it reports it.
    language: cleanShortText(route.language, 20),
    detectedLanguage: cleanShortText(route.detectedLanguage, 20),
    streaming: streaming === true,
  };
}

function normalizeHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanShortText(raw.id, 80);
  const createdAt = toTimestamp(raw.createdAt);
  if (!id || !createdAt) return null;
  const status = HISTORY_STATUSES.has(raw.status) ? raw.status : 'completed';
  const targetApp = raw.targetApp && typeof raw.targetApp === 'object' && cleanShortText(raw.targetApp.name)
    ? { name: cleanShortText(raw.targetApp.name), bundleId: cleanShortText(raw.targetApp.bundleId, 200) }
    : null;
  const durations = raw.durations && typeof raw.durations === 'object' ? raw.durations : {};
  return {
    id,
    createdAt,
    kind: HISTORY_KINDS.has(raw.kind) ? raw.kind : 'shortcut',
    status,
    text: cleanText(raw.text),
    rawText: cleanText(raw.rawText),
    error: cleanShortText(raw.error, 500),
    delivered: raw.delivered === true,
    // A failed dictation whose audio was kept, so it can be transcribed again.
    retryAudio: status === 'failed' && raw.retryAudio === true,
    targetApp,
    route: describeSpeechRoute(raw.route, { streaming: raw.route && raw.route.streaming === true }),
    durations: {
      recordingMs: toDuration(durations.recordingMs),
      processingMs: toDuration(durations.processingMs),
      totalMs: toDuration(durations.totalMs),
    },
  };
}

function pruneHistoryEntries(entries, retention, now = Date.now()) {
  const normalizedRetention = normalizeHistoryRetention(retention);
  if (normalizedRetention === 'off') return [];
  const maxAge = RETENTION_MS[normalizedRetention];
  const cutoff = maxAge ? now - maxAge : 0;
  return entries
    .filter((entry) => entry.createdAt >= cutoff)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_HISTORY_ENTRIES);
}

/**
 * Persistent history. `store` is a local SQLite state store
 * ({ get, set, reload }); it keeps { entries, retention }.
 */
function createDictationHistoryStore({
  store,
  now = () => Date.now(),
  onChange = () => {},
} = {}) {
  let entries = (Array.isArray(store.get('entries')) ? store.get('entries') : [])
    .map(normalizeHistoryEntry)
    .filter(Boolean);
  let retention = normalizeHistoryRetention(store.get('retention'));

  function persist() {
    store.set({ entries, retention });
    onChange();
  }

  function prune() {
    const next = pruneHistoryEntries(entries, retention, now());
    if (next.length === entries.length) {
      entries = next;
      return false;
    }
    entries = next;
    persist();
    return true;
  }

  function add(rawEntry) {
    if (retention === 'off') return null;
    const entry = normalizeHistoryEntry(rawEntry);
    if (!entry) return null;
    entries = pruneHistoryEntries([entry, ...entries.filter((existing) => existing.id !== entry.id)], retention, now());
    persist();
    return entry;
  }

  function list() {
    prune();
    return entries.slice();
  }

  function get(id) {
    return entries.find((entry) => entry.id === id) || null;
  }

  /** Replace an entry's fields (e.g. after a retry); returns the updated entry. */
  function update(id, patch = {}) {
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const next = normalizeHistoryEntry({ ...entries[index], ...patch, id, createdAt: entries[index].createdAt });
    if (!next) return null;
    entries = entries.map((entry, entryIndex) => (entryIndex === index ? next : entry));
    persist();
    return next;
  }

  function remove(id) {
    const next = entries.filter((entry) => entry.id !== id);
    if (next.length === entries.length) return false;
    entries = next;
    persist();
    return true;
  }

  function clear() {
    entries = [];
    persist();
  }

  function setRetention(value) {
    retention = normalizeHistoryRetention(value);
    entries = pruneHistoryEntries(entries, retention, now());
    persist();
    return retention;
  }

  function getLatestDeliveredDictation() {
    prune();
    return entries.find((entry) => entry.status === 'completed'
      && entry.delivered
      && entry.kind !== 'quick-note'
      && entry.text) || null;
  }

  return {
    add,
    clear,
    get,
    getLatestDeliveredDictation,
    getRetention: () => retention,
    list,
    prune,
    remove,
    setRetention,
    update,
  };
}

/**
 * Collects what each dictation did between start and finish, then writes
 * one history entry. Attempts that never reach an outcome (released too
 * early, no audio) are dropped without an entry.
 */
function createDictationHistoryRecorder({
  historyStore,
  readTargetApp = async () => null,
  finalizeTranscript = (text) => ({ text: String(text || '').trim(), message: '' }),
  createId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  now = () => Date.now(),
  onEntryAdded = () => {},
  // (entryId, audioPath) => Promise<boolean>: keep a failed dictation's audio for a retry.
  keepFailedAudio = async () => false,
  logger = console,
} = {}) {
  const attempts = new Map();

  function begin({ sessionId, actionMode, activationSource, activationStartedAtMs, dashboardWasFocused } = {}) {
    if (!sessionId) return;
    const startedAt = toTimestamp(activationStartedAtMs) || now();
    const attempt = {
      sessionId,
      kind: resolveHistoryKind({ actionMode, activationSource }),
      startedAt,
      processingStartedAt: 0,
      targetApp: null,
      targetAppPromise: null,
    };
    if (actionMode !== 'quick-note') {
      attempt.targetAppPromise = Promise.resolve()
        .then(() => (dashboardWasFocused ? { name: 'Escribolt', bundleId: '' } : readTargetApp()))
        .then((app) => {
          attempt.targetApp = app && app.name ? app : null;
          return attempt.targetApp;
        })
        .catch(() => null);
    }
    attempts.set(sessionId, attempt);
    while (attempts.size > MAX_PENDING_ATTEMPTS) {
      attempts.delete(attempts.keys().next().value);
    }
  }

  function markProcessing(sessionId) {
    const attempt = attempts.get(sessionId);
    if (attempt && !attempt.processingStartedAt) {
      attempt.processingStartedAt = now();
    }
  }

  function discard(sessionId) {
    attempts.delete(sessionId);
  }

  /**
   * @param {object} outcome
   * @param {string} outcome.sessionId
   * @param {'completed'|'failed'|'cancelled'} outcome.status
   * @param {string} [outcome.rawText] transcript straight from the engine
   * @param {object} [outcome.route] speech route (provider, mode, model)
   * @param {boolean} [outcome.streaming]
   * @param {object} [outcome.deliveryResult] paste result ({ status, message })
   * @param {string} [outcome.error]
   */
  async function record(outcome = {}) {
    const attempt = attempts.get(outcome.sessionId);
    if (!attempt) return null;
    attempts.delete(outcome.sessionId);
    // Released too early or no audio: nothing worth keeping.
    if (outcome.status === 'cancelled') return null;
    const entryId = createId();
    // Copy right away: the next dictation reuses the capture file.
    const keptAudioPromise = outcome.status === 'failed' && typeof outcome.audioPath === 'string' && outcome.audioPath
      ? Promise.resolve(keepFailedAudio(entryId, outcome.audioPath)).catch(() => false)
      : Promise.resolve(false);
    try {
      if (attempt.targetAppPromise) await attempt.targetAppPromise;
      const finishedAt = now();
      const rawText = String(outcome.rawText || '').trim();
      let status = outcome.status === 'failed' ? 'failed' : 'completed';
      let text = '';
      let error = cleanShortText(outcome.error, 500);
      if (rawText) {
        const finalized = finalizeTranscript(rawText) || {};
        text = String(finalized.text || '');
        if (!text) {
          status = 'failed';
          error = error || finalized.message || 'Nothing was left to paste after clean-up.';
        }
      }
      if (status === 'completed' && !rawText) {
        return null;
      }
      const delivery = outcome.deliveryResult;
      const deliveryFailed = status === 'completed' && delivery && delivery.status && delivery.status !== 'success';
      if (deliveryFailed) {
        error = cleanShortText(delivery.message, 500) || 'Transcribed, but paste failed.';
      }
      const processingStartedAt = attempt.processingStartedAt || finishedAt;
      const retryAudio = status === 'failed' && (await keptAudioPromise) === true;
      const entry = historyStore.add({
        id: entryId,
        retryAudio,
        createdAt: attempt.startedAt,
        kind: attempt.kind,
        status,
        text,
        rawText,
        error,
        delivered: status === 'completed' && !deliveryFailed,
        targetApp: attempt.targetApp,
        route: describeSpeechRoute(outcome.route, { streaming: outcome.streaming === true }),
        durations: {
          recordingMs: Math.max(0, processingStartedAt - attempt.startedAt),
          processingMs: Math.max(0, finishedAt - processingStartedAt),
          totalMs: Math.max(0, finishedAt - attempt.startedAt),
        },
      });
      if (entry) onEntryAdded(entry);
      return entry;
    } catch (error) {
      logger.warn('[dictation-history] Could not save history entry:', error && error.message ? error.message : error);
      return null;
    }
  }

  return {
    begin,
    discard,
    markProcessing,
    record,
    hasAttempt: (sessionId) => attempts.has(sessionId),
  };
}

/**
 * The app the user was typing into, read without any permission prompt
 * (`lsappinfo` ships with macOS). Returns null elsewhere or on failure.
 */
function createFrontmostAppReader({
  platform = process.platform,
  execFile,
  timeoutMs = 800,
} = {}) {
  if (platform !== 'darwin' || typeof execFile !== 'function') {
    return async () => null;
  }
  const run = (args) => new Promise((resolve) => {
    execFile('/usr/bin/lsappinfo', args, { timeout: timeoutMs }, (error, stdout) => {
      resolve(error ? '' : String(stdout || ''));
    });
  });
  return async function readFrontmostApp() {
    const asn = (await run(['front'])).trim();
    if (!asn) return null;
    const info = await run(['info', '-only', 'name', '-only', 'bundleid', asn]);
    return parseLsappinfoOutput(info);
  };
}

function parseLsappinfoOutput(output = '') {
  const text = String(output || '');
  const name = (text.match(/"(?:LSDisplayName|name)"\s*=\s*"([^"]*)"/) || [])[1] || '';
  const bundleId = (text.match(/"CFBundleIdentifier"\s*=\s*"([^"]*)"/) || [])[1] || '';
  return name ? { name, bundleId } : null;
}

module.exports = {
  DEFAULT_HISTORY_RETENTION,
  HISTORY_RETENTION_OPTIONS,
  MAX_HISTORY_ENTRIES,
  createDictationHistoryRecorder,
  createDictationHistoryStore,
  createFrontmostAppReader,
  describeSpeechRoute,
  normalizeHistoryEntry,
  normalizeHistoryRetention,
  parseLsappinfoOutput,
  pruneHistoryEntries,
  resolveHistoryKind,
};
