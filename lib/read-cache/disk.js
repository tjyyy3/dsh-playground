import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { isValidScopeHash } from './identity.js';

function userCacheSalt() {
  let identity = '';
  try {
    identity = userInfo().username || '';
  } catch {
    identity = '';
  }
  if (!identity) {
    try {
      identity = homedir() || '';
    } catch {
      identity = 'default';
    }
  }
  return createHash('sha256').update(identity, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Resolve a safe per-user cache directory outside any repository workspace.
 * Returns null when disabled via env or during direct unit test runs unless explicitly configured.
 */
export function defaultReadCacheDir({ env = process.env, argv = process.argv, platform = process.platform } = {}) {
  const override = env?.PLAYGROUND_READ_CACHE_DIR;
  if (typeof override === 'string' && override.trim().length > 0) {
    const trimmed = override.trim();
    if (['0', 'off', 'false', 'none'].includes(trimmed.toLowerCase())) return null;
    return resolve(trimmed);
  }
  if (env?.NODE_TEST_CONTEXT || /\.test\.[cm]?js$/i.test(String(argv?.[1] ?? ''))) {
    return null;
  }
  if (platform === 'win32') {
    const localAppData = typeof env?.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : '';
    if (localAppData) return join(localAppData, 'dsh-playground', 'read-cache');
  } else {
    const xdg = typeof env?.XDG_CACHE_HOME === 'string' ? env.XDG_CACHE_HOME.trim() : '';
    if (xdg) return join(xdg, 'dsh-playground', 'read-cache');
  }
  return join(tmpdir(), `dsh-playground-cache-${userCacheSalt()}`);
}

const CACHE_FILE_RE = /^[a-f0-9]{64}\.json$/;

function fileNameFor(entryKey) {
  return `${createHash('sha256').update(entryKey, 'utf8').digest('hex')}.json`;
}

function isOwnedCacheEnvelope(envelope, fileName) {
  if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)) return false;
  if (!Number.isInteger(envelope.schemaVersion) || envelope.schemaVersion < 1) return false;
  if (typeof envelope.baseUrl !== 'string' || !envelope.baseUrl) return false;
  if (envelope.visibility !== 'public' && envelope.visibility !== 'private') return false;
  if (!isValidScopeHash(envelope.visibility, envelope.scopeHash)) return false;
  if (typeof envelope.namespace !== 'string' || !envelope.namespace) return false;
  if (typeof envelope.key !== 'string') return false;
  if (!Number.isFinite(envelope.writtenAt) || !Object.hasOwn(envelope, 'data')) return false;
  const expectedKey = JSON.stringify([
    envelope.schemaVersion,
    envelope.baseUrl,
    envelope.visibility,
    envelope.scopeHash,
    envelope.namespace,
    envelope.key,
  ]);
  return fileNameFor(expectedKey) === fileName;
}

export function createDiskStore({
  resolvedDiskDir,
  maxDiskEntries,
  maxEntryBytes,
  counters,
  generationSnapshot,
  isInvalidatedByCutoff,
  setMemory,
}) {
  const diskReads = new Map();
  const pendingWrites = new Set();

  async function purgeDiskFile(filePath) {
    try {
      await unlink(filePath);
    } catch {
      // Ignore ENOENT / permission failures during best-effort purge.
    }
  }

  async function readDisk(meta, expectedGeneration) {
    if (!meta.persist || !resolvedDiskDir || !meta.entryKey) return undefined;
    const diskKey = `${meta.entryKey}\0${expectedGeneration ?? ''}`;
    const existingRead = diskReads.get(diskKey);
    if (existingRead) return existingRead;
    const readOp = (async () => {
      const filePath = join(resolvedDiskDir, fileNameFor(meta.entryKey));
      let raw;
      try {
        raw = await readFile(filePath, 'utf8');
      } catch {
        return undefined;
      }
      if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) {
        return undefined;
      }
      if (Buffer.byteLength(raw, 'utf8') > maxEntryBytes) {
        counters.diskCorruptPurged += 1;
        await purgeDiskFile(filePath);
        return undefined;
      }
      let envelope;
      try {
        envelope = JSON.parse(raw);
      } catch {
        counters.diskCorruptPurged += 1;
        await purgeDiskFile(filePath);
        return undefined;
      }
      const validEnvelope = envelope !== null
        && typeof envelope === 'object'
        && !Array.isArray(envelope)
        && envelope.schemaVersion === meta.schemaVersion
        && envelope.baseUrl === meta.baseUrl
        && envelope.visibility === meta.visibility
        && envelope.scopeHash === meta.scopeHash
        && envelope.namespace === meta.namespace
        && envelope.key === meta.key
        && Number.isFinite(envelope.writtenAt)
        && Object.hasOwn(envelope, 'data')
        && (!meta.validate || Boolean(meta.validate(envelope.data)));
      if (!validEnvelope) {
        counters.diskCorruptPurged += 1;
        await purgeDiskFile(filePath);
        return undefined;
      }
      if (isInvalidatedByCutoff(meta, envelope.writtenAt)) {
        await purgeDiskFile(filePath);
        return undefined;
      }
      if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) {
        return undefined;
      }
      counters.diskHits += 1;
      const entry = {
        meta,
        data: envelope.data,
        writtenAt: envelope.writtenAt,
        source: 'disk',
      };
      setMemory(meta.entryKey, entry);
      return entry;
    })().finally(() => {
      if (diskReads.get(diskKey) === readOp) diskReads.delete(diskKey);
    });
    diskReads.set(diskKey, readOp);
    return readOp;
  }

  async function readOwnedDiskEnvelope(full, name, metadata) {
    try {
      const info = metadata ?? await stat(full);
      if (!info.isFile() || info.size > maxEntryBytes) return null;
      const envelope = JSON.parse(await readFile(full, 'utf8'));
      if (!isOwnedCacheEnvelope(envelope, name)) return null;
      return { full, mtimeMs: info.mtimeMs, envelope };
    } catch {
      return null;
    }
  }

  let pruning;
  let pruneRequested = false;
  function pruneDiskIfNeeded() {
    pruneRequested = true;
    pruning ??= (async () => {
      try {
        while (pruneRequested) {
          pruneRequested = false;
          await pruneDisk();
        }
      } finally {
        pruning = undefined;
      }
    })();
    return pruning;
  }

  async function pruneDisk() {
    if (!resolvedDiskDir || maxDiskEntries <= 0) return;
    let names;
    try {
      names = (await readdir(resolvedDiskDir)).filter((name) => CACHE_FILE_RE.test(name));
    } catch {
      return;
    }
    if (names.length <= maxDiskEntries) return;
    const batchSize = 8;
    const candidates = [];
    for (let i = 0; i < names.length; i += batchSize) {
      await Promise.all(names.slice(i, i + batchSize).map(async (name) => {
        const full = join(resolvedDiskDir, name);
        const info = await stat(full).catch(() => null);
        if (info?.isFile() && info.size <= maxEntryBytes) candidates.push({ name, full, info });
      }));
    }
    candidates.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs);
    const ownedPaths = [];
    for (let i = 0; i < candidates.length; i += batchSize) {
      if (ownedPaths.length + candidates.length - i <= maxDiskEntries) return;
      const batch = candidates.slice(i, i + batchSize);
      const paths = await Promise.all(batch.map(async ({ full, name, info }) =>
        (await readOwnedDiskEnvelope(full, name, info))?.full));
      ownedPaths.push(...paths.filter(Boolean));
    }
    for (const full of ownedPaths.slice(0, -maxDiskEntries)) {
      await purgeDiskFile(full);
    }
  }

  function scheduleDiskWrite(meta, data, writtenAt, expectedGeneration) {
    if (!meta.persist || !resolvedDiskDir || !meta.entryKey) return;
    const envelope = {
      schemaVersion: meta.schemaVersion,
      baseUrl: meta.baseUrl,
      visibility: meta.visibility,
      scopeHash: meta.scopeHash,
      namespace: meta.namespace,
      key: meta.key,
      writtenAt,
      data,
    };
    let serialized;
    try {
      serialized = JSON.stringify(envelope);
    } catch {
      return;
    }
    if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > maxEntryBytes) return;

    const writeOp = (async () => {
      if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) return;
      try {
        await mkdir(resolvedDiskDir, { recursive: true, mode: 0o700 });
        if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) return;
        const target = join(resolvedDiskDir, fileNameFor(meta.entryKey));
        const temp = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
        await writeFile(temp, serialized, { encoding: 'utf8', mode: 0o600 });
        if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) {
          await purgeDiskFile(temp);
          return;
        }
        await rename(temp, target);
        if (expectedGeneration !== undefined && generationSnapshot(meta) !== expectedGeneration) {
          await purgeDiskFile(target);
          return;
        }
        counters.diskWrites += 1;
        await pruneDiskIfNeeded();
      } catch {
        // Disk errors must never crash or fail a Host read path.
      }
    })();
    pendingWrites.add(writeOp);
    writeOp.finally(() => pendingWrites.delete(writeOp));
  }

  function scheduleDiskCleanup(matches) {
    const cleanup = (async () => {
      try {
        const names = (await readdir(resolvedDiskDir)).filter((name) => CACHE_FILE_RE.test(name));
        await Promise.all(names.map(async (name) => {
          const full = join(resolvedDiskDir, name);
          const owned = await readOwnedDiskEnvelope(full, name);
          if (owned && matches(owned.envelope)) {
            await purgeDiskFile(full);
          }
        }));
      } catch {}
    })();
    pendingWrites.add(cleanup);
    cleanup.finally(() => pendingWrites.delete(cleanup));
  }

  async function flush() {
    while (pendingWrites.size > 0) {
      await Promise.allSettled([...pendingWrites]);
    }
  }

  return { readDisk, scheduleDiskWrite, scheduleDiskCleanup, flush };
}
