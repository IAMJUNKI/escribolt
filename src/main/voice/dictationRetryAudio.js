/**
 * Audio of dictations that could not be transcribed (network down, expired
 * key), kept on this Mac so the words can be transcribed again from history
 * instead of being lost. One file per history entry, removed with the entry,
 * after a successful retry, or once it is older than the history keeps entries.
 */

const MAX_KEPT_FILES = 50;
const MAX_KEPT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function safeEntryId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function createDictationRetryAudioStore({
  fs,
  path,
  getRoot = () => '',
  now = () => Date.now(),
  logger = console,
} = {}) {
  function fileFor(entryId, extension = '') {
    const root = getRoot();
    const id = safeEntryId(entryId);
    if (!root || !id) return '';
    return path.join(root, `${id}${extension}`);
  }

  async function find(entryId) {
    const root = getRoot();
    const id = safeEntryId(entryId);
    if (!root || !id) return '';
    const names = await fs.promises.readdir(root).catch(() => []);
    const name = names.find((candidate) => candidate === id || candidate.startsWith(`${id}.`));
    return name ? path.join(root, name) : '';
  }

  /**
   * Copy the recording before returning: the capture file is reused by the next
   * dictation. A copy-on-write clone (APFS) makes this instant.
   */
  async function keep(entryId, sourcePath) {
    if (!sourcePath) return false;
    const target = fileFor(entryId, path.extname(sourcePath) || '.wav');
    if (!target) return false;
    try {
      const stat = fs.statSync(sourcePath);
      if (!stat.isFile() || stat.size <= 44) return false;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(sourcePath, target, fs.constants.COPYFILE_FICLONE);
    } catch (error) {
      logger.warn('[dictation-history] Could not keep the failed dictation audio:', error.message);
      return false;
    }
    await prune();
    return true;
  }

  async function remove(entryId) {
    const file = await find(entryId);
    if (file) await fs.promises.rm(file, { force: true }).catch(() => {});
  }

  /** Drop files for entries that are gone, old ones, and all but the newest MAX_KEPT_FILES. */
  async function prune(existingEntryIds = null) {
    const root = getRoot();
    if (!root) return 0;
    const names = await fs.promises.readdir(root).catch(() => []);
    const files = [];
    for (const name of names) {
      const file = path.join(root, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (stat && stat.isFile()) files.push({ file, id: name.split('.')[0], mtimeMs: stat.mtimeMs });
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let removed = 0;
    for (let index = 0; index < files.length; index += 1) {
      const { file, id, mtimeMs } = files[index];
      const orphaned = existingEntryIds && !existingEntryIds.has(id);
      if (orphaned || index >= MAX_KEPT_FILES || now() - mtimeMs > MAX_KEPT_AGE_MS) {
        await fs.promises.rm(file, { force: true }).catch(() => {});
        removed += 1;
      }
    }
    return removed;
  }

  return { find, keep, prune, remove };
}

module.exports = {
  MAX_KEPT_AGE_MS,
  MAX_KEPT_FILES,
  createDictationRetryAudioStore,
};
