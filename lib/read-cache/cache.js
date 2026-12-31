import { resolve } from 'node:path';
import { createDiskStore, defaultReadCacheDir } from './disk.js';
import { createDescriptorNormalizer, normalizeCacheBaseUrl } from './identity.js';
import { abortError, createSingleflight, raceWithAbort } from './singleflight.js';

export const READ_CACHE_SCHEMA_VERSION = 1;

const DEFAULT_MAX_MEMORY_ENTRIES = 256;
const DEFAULT_MAX_DISK_ENTRIES = 128;
const DEFAULT_MAX_ENTRY_BYTES = 512 * 1024;
const MAX_CLOCK_SKEW_MS = 60_000;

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
  const normalizeDescriptor = createDescriptorNormalizer({ schemaVersion, resolvedDiskDir });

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

  const { readDisk, scheduleDiskWrite, scheduleDiskCleanup, flush } = createDiskStore({
    resolvedDiskDir,
    maxDiskEntries,
    maxEntryBytes,
    counters,
    generationSnapshot,
    isInvalidatedByCutoff,
    setMemory,
  });
  const startFetch = createSingleflight({
    inFlight,
    counters,
    currentNow,
    generationSnapshot,
    setMemory,
    scheduleDiskWrite,
  });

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

    if (deleteDisk && resolvedDiskDir) scheduleDiskCleanup(matches);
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
