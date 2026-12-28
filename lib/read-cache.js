import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';

export const READ_CACHE_SCHEMA_VERSION = 1;
export const ANON_SCOPE = 'anon';

const SCOPE_HASH_RE = /^[a-f0-9]{16}$/;
const DEFAULT_MAX_MEMORY_ENTRIES = 256;
const DEFAULT_MAX_DISK_ENTRIES = 128;
const DEFAULT_MAX_ENTRY_BYTES = 512 * 1024;
const MAX_CLOCK_SKEW_MS = 60_000;

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolvePromise(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        rejectPromise(error);
      },
    );
  });
}

/**
 * Derive a fixed-length, non-reversible scope hash for an account ID or token.
 * Raw tokens or account secrets are never stored in cache keys, memory, or disk.
 */
export function scopeHashFor(identity) {
  if (identity === undefined || identity === null) return ANON_SCOPE;
  const text = String(identity).trim();
  if (!text) return ANON_SCOPE;
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

/** Normalize a base URL so equivalent spellings share one cache partition. */
export function normalizeCacheBaseUrl(baseUrl) {
  const raw = String(baseUrl ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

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

function isValidScopeHash(visibility, scopeHash) {
  if (visibility === 'public') return scopeHash === ANON_SCOPE;
  if (visibility === 'private') return typeof scopeHash === 'string' && SCOPE_HASH_RE.test(scopeHash);
  return false;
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

/**
 * Shared Host Read Cache providing:
 * - Singleflight request coalescing with per-caller AbortSignal isolation
 * - Bounded in-memory LRU + persistent atomic Disk SWR + Stale-If-Error
 * - 4-layer cross-account & cross-environment isolation:
 *   1. Composite key (schemaVersion, normalizedBaseUrl, visibility, scopeHash, namespace, key)
 *   2. Strict public ('anon') vs private (sha256-hashed) separation
 *   3. Generation counters & invalidation dropping stale in-flight writes
 *   4. Envelope validation on disk read (corrupt or mismatched files purged silently)
 */
export function createReadCache({
  diskDir = null,
  persist = false,
  schemaVersion = READ_CACHE_SCHEMA_VERSION,
  maxMemoryEntries = DEFAULT_MAX_MEMORY_ENTRIES,
  maxDiskEntries = DEFAULT_MAX_DISK_ENTRIES,
  maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES,
  now = () => Date.now(),
} = {}) {
  const resolvedDiskDir = typeof diskDir === 'string' && diskDir.trim().length > 0
    ? resolve(diskDir.trim())
    : (diskDir === false || diskDir === '' ? null : (persist ? defaultReadCacheDir() : null));

  const memory = new Map();
  const inFlight = new Map();
  const diskReads = new Map();
  const pendingWrites = new Set();
  const namespaceGenerations = new Map();
  const baseGenerations = new Map();
  const scopeGenerations = new Map();
  const invalidationRules = [];
  let globalGeneration = 0;

  const counters = {
    hits: 0,
    misses: 0,
    swrHits: 0,
    staleIfErrorHits: 0,
    coalesced: 0,
    diskHits: 0,
    diskWrites: 0,
    diskCorruptPurged: 0,
    staleInFlightDropped: 0,
  };

  const currentNow = () => (typeof now === 'function' ? now() : Date.now());

  function normalizeDescriptor(descriptor) {
    const visibility = descriptor?.visibility === 'private'
      ? 'private'
      : descriptor?.visibility === 'public'
        ? 'public'
        : '';
    const baseUrl = normalizeCacheBaseUrl(descriptor?.baseUrl);
    const namespace = String(descriptor?.namespace ?? 'default');
    const key = String(descriptor?.key ?? '');
    const rawScope = visibility === 'public' ? ANON_SCOPE : descriptor?.scopeHash;
    const scopeHash = visibility === 'public'
      ? ANON_SCOPE
      : visibility === 'private' && typeof rawScope === 'string' && SCOPE_HASH_RE.test(rawScope)
        ? rawScope
        : '';
    const isolated = Boolean(visibility) && isValidScopeHash(visibility, scopeHash);
    const entryKey = isolated
      ? JSON.stringify([schemaVersion, baseUrl, visibility, scopeHash, namespace, key])
      : null;
    return {
      schemaVersion,
      baseUrl,
      visibility,
      scopeHash,
      namespace,
      key,
      isolated,
      entryKey,
      persist: isolated && Boolean(baseUrl) && descriptor?.persist !== false && Boolean(resolvedDiskDir),
      validate: typeof descriptor?.validate === 'function' ? descriptor.validate : undefined,
    };
  }

  function generationSnapshot(meta) {
    const scopeKey = `${meta.baseUrl}\0${meta.visibility}\0${meta.scopeHash}`;
    return `${globalGeneration}:${namespaceGenerations.get(meta.namespace) ?? 0}:${baseGenerations.get(meta.baseUrl) ?? 0}:${scopeGenerations.get(scopeKey) ?? 0}`;
  }

  function isInvalidatedByCutoff(meta, writtenAt) {
    for (const rule of invalidationRules) {
      if (writtenAt <= rule.cutoff && rule.matches(meta)) return true;
    }
    return false;
  }

  function setMemory(entryKey, entry) {
    memory.delete(entryKey);
    memory.set(entryKey, entry);
    while (memory.size > maxMemoryEntries) {
      const oldest = memory.keys().next().value;
      if (oldest === undefined) break;
      memory.delete(oldest);
    }
  }

  function getMemory(entryKey) {
    const entry = memory.get(entryKey);
    if (!entry) return undefined;
    memory.delete(entryKey);
    memory.set(entryKey, entry);
    return entry;
  }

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

  function startFetch(meta, fetcher, { background = false, expectedGeneration, signal } = {}) {
    if (!background) signal?.throwIfAborted();
    const generation = expectedGeneration ?? generationSnapshot(meta);
    let flight = inFlight.get(meta.entryKey);
    const coalesced = Boolean(flight && flight.generation === generation && !flight.controller.signal.aborted);
    if (coalesced) {
      counters.coalesced += 1;
      if (background) flight.background = true;
      else flight.waiters += 1;
    } else {
      const controller = new AbortController();
      flight = {
        meta,
        generation,
        background,
        controller,
        waiters: background ? 0 : 1,
        settled: false,
        promise: null,
      };
      if (generationSnapshot(meta) === generation) {
        inFlight.set(meta.entryKey, flight);
      }
      const invoke = () => {
        try {
          return Promise.resolve(fetcher({ signal: controller.signal }));
        } catch (error) {
          return Promise.reject(error);
        }
      };
      flight.promise = invoke()
        .then((value) => {
          if (controller.signal.aborted) {
            counters.staleInFlightDropped += 1;
            throw abortError(controller.signal);
          }
          if (meta.validate && !meta.validate(value)) {
            throw new Error(`read-cache value failed validation for ${meta.namespace}:${meta.key}`);
          }
          const writtenAt = currentNow();
          if (!controller.signal.aborted && generationSnapshot(meta) === generation && inFlight.get(meta.entryKey) === flight) {
            setMemory(meta.entryKey, { meta, data: value, writtenAt, source: 'memory' });
            scheduleDiskWrite(meta, value, writtenAt, generation);
          } else {
            counters.staleInFlightDropped += 1;
          }
          return { value, writtenAt };
        })
        .finally(() => {
          flight.settled = true;
          if (inFlight.get(meta.entryKey) === flight) inFlight.delete(meta.entryKey);
        });
      // Prevent unhandled rejection if every foreground waiter aborts and detaches.
      flight.promise.catch(() => {});
    }

    if (background) {
      return flight.promise;
    }

    let released = false;
    const release = (aborted, reason) => {
      if (released) return;
      released = true;
      flight.waiters = Math.max(0, flight.waiters - 1);
      if (aborted && !flight.settled && !flight.background && flight.waiters === 0) {
        if (inFlight.get(meta.entryKey) === flight) inFlight.delete(meta.entryKey);
        flight.controller.abort(reason);
      }
    };

    if (!signal) {
      return flight.promise.finally(() => release(false));
    }
    if (signal.aborted) {
      const err = abortError(signal);
      release(true, err);
      return Promise.reject(err);
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => {
        const err = abortError(signal);
        release(true, err);
        rejectPromise(err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      flight.promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          resolvePromise(value);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          rejectPromise(error);
        },
      );
    });
  }

  function peek(descriptor) {
    const meta = normalizeDescriptor(descriptor);
    if (!meta.isolated) return undefined;
    const entry = getMemory(meta.entryKey);
    return entry ? { value: entry.data, writtenAt: entry.writtenAt, source: entry.source } : undefined;
  }

  async function peekAsync(descriptor, { signal } = {}) {
    signal?.throwIfAborted();
    const meta = normalizeDescriptor(descriptor);
    if (!meta.isolated) return undefined;
    const mem = getMemory(meta.entryKey);
    if (mem) return { value: mem.data, writtenAt: mem.writtenAt, source: mem.source };
    const startGeneration = generationSnapshot(meta);
    const disk = await raceWithAbort(readDisk(meta, startGeneration), signal);
    if (!disk || generationSnapshot(meta) !== startGeneration) return undefined;
    return { value: disk.data, writtenAt: disk.writtenAt, source: 'disk' };
  }

  function set(descriptor, data, { writtenAt = currentNow() } = {}) {
    const meta = normalizeDescriptor(descriptor);
    if (!meta.isolated) return false;
    if (meta.validate && !meta.validate(data)) return false;
    const generation = generationSnapshot(meta);
    setMemory(meta.entryKey, { meta, data, writtenAt, source: 'memory' });
    scheduleDiskWrite(meta, data, writtenAt, generation);
    return true;
  }

  async function read(descriptor, fetcher, {
    freshMs = 0,
    staleMs = 0,
    staleIfErrorMs = 0,
    refresh = false,
    staleIfErrorOnRefresh = false,
    signal,
    onRevalidateError,
  } = {}) {
    signal?.throwIfAborted();
    const meta = normalizeDescriptor(descriptor);
    // Layer 2: refuse private cache reads/writes without a valid scoped account hash.
    if (!meta.isolated) {
      counters.misses += 1;
      const controller = new AbortController();
      const onAbort = () => controller.abort(abortError(signal));
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const value = await raceWithAbort(
          Promise.resolve().then(() => fetcher({ signal: controller.signal })),
          signal,
        );
        return { value, hit: false, stale: false, revalidating: false, source: 'network', writtenAt: currentNow() };
      } finally {
        signal?.removeEventListener?.('abort', onAbort);
      }
    }

    const startGeneration = generationSnapshot(meta);
    let entry = getMemory(meta.entryKey);
    if (!entry && meta.persist) {
      entry = await raceWithAbort(readDisk(meta, startGeneration), signal);
      if (generationSnapshot(meta) !== startGeneration) {
        // An invalidation occurred while disk I/O was in flight: drop the disk result and keep the
        // pre-invalidation generation so this older read cannot write back after invalidation.
        entry = undefined;
      } else if (!entry) {
        // Re-check memory in case a coalesced sibling populated it while disk lookup awaited.
        entry = getMemory(meta.entryKey);
      }
    }

    const nowMs = currentNow();
    const rawAge = entry ? nowMs - entry.writtenAt : Number.POSITIVE_INFINITY;
    const validAge = entry && rawAge >= -MAX_CLOCK_SKEW_MS ? Math.max(0, rawAge) : Number.POSITIVE_INFINITY;

    if (!refresh && entry && validAge < freshMs) {
      counters.hits += 1;
      return {
        value: entry.data,
        hit: true,
        stale: false,
        revalidating: false,
        source: entry.source,
        writtenAt: entry.writtenAt,
      };
    }

    if (!refresh && entry && validAge < staleMs) {
      counters.hits += 1;
      counters.swrHits += 1;
      const revalidation = startFetch(meta, fetcher, { background: true, expectedGeneration: startGeneration }).then(
        () => true,
        (error) => {
          onRevalidateError?.(error);
          return false;
        },
      );
      return {
        value: entry.data,
        hit: true,
        stale: true,
        revalidating: true,
        source: entry.source,
        writtenAt: entry.writtenAt,
        revalidation,
      };
    }

    counters.misses += 1;
    try {
      const fetched = await startFetch(meta, fetcher, { background: false, expectedGeneration: startGeneration, signal });
      return {
        value: fetched.value,
        hit: false,
        stale: false,
        revalidating: false,
        source: 'network',
        writtenAt: fetched.writtenAt,
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (entry && validAge < staleIfErrorMs && (!refresh || staleIfErrorOnRefresh)) {
        counters.staleIfErrorHits += 1;
        return {
          value: entry.data,
          hit: true,
          stale: true,
          staleIfError: true,
          revalidating: false,
          source: entry.source,
          writtenAt: entry.writtenAt,
          error,
        };
      }
      throw error;
    }
  }

  /**
   * Invalidate cached entries and advance generation counters so in-flight responses
   * started before this invalidation are dropped and never written back to cache.
   */
  function invalidate({ baseUrl, visibility, scopeHash, namespace, key, deleteDisk = false } = {}) {
    const hasBase = baseUrl !== undefined;
    const normBase = hasBase ? normalizeCacheBaseUrl(baseUrl) : undefined;
    const hasVisibility = visibility !== undefined;
    const hasScope = scopeHash !== undefined;
    const hasNamespace = namespace !== undefined;
    const hasKey = key !== undefined;

    if (!hasBase && !hasVisibility && !hasScope && !hasNamespace && !hasKey) {
      globalGeneration += 1;
    } else {
      if (hasNamespace && !hasBase && !hasVisibility && !hasScope && !hasKey) {
        namespaceGenerations.set(String(namespace), (namespaceGenerations.get(String(namespace)) ?? 0) + 1);
      } else if (hasBase && !hasVisibility && !hasScope && !hasNamespace && !hasKey) {
        baseGenerations.set(normBase, (baseGenerations.get(normBase) ?? 0) + 1);
      } else if (hasBase && hasVisibility && hasScope && !hasNamespace && !hasKey) {
        const scopeKey = `${normBase}\0${visibility}\0${scopeHash}`;
        scopeGenerations.set(scopeKey, (scopeGenerations.get(scopeKey) ?? 0) + 1);
      } else {
        // Mixed filter: bump global generation so every matching in-flight write is dropped safely.
        globalGeneration += 1;
      }
    }

    const matches = (meta) => {
      if (!meta) return false;
      if (hasBase && meta.baseUrl !== normBase) return false;
      if (hasVisibility && meta.visibility !== visibility) return false;
      if (hasScope && meta.scopeHash !== scopeHash) return false;
      if (hasNamespace && meta.namespace !== String(namespace)) return false;
      if (hasKey && meta.key !== String(key)) return false;
      return true;
    };
    invalidationRules.push({ cutoff: currentNow(), matches });
    if (invalidationRules.length > 64) invalidationRules.shift();

    for (const [entryKey, entry] of memory) {
      if (matches(entry.meta)) {
        memory.delete(entryKey);
      }
    }
    for (const [entryKey, flight] of inFlight) {
      if (matches(flight.meta)) inFlight.delete(entryKey);
    }

    if (deleteDisk && resolvedDiskDir) {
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
  }

  async function flush() {
    while (pendingWrites.size > 0) {
      await Promise.allSettled([...pendingWrites]);
    }
  }

  return {
    diskDir: resolvedDiskDir,
    schemaVersion,
    read,
    peek,
    peekAsync,
    set,
    invalidate,
    flush,
    stats: () => ({ ...counters, memoryEntries: memory.size, inFlight: inFlight.size }),
  };
}
