import { BOHR_PRODUCT_ID, FUTURE_INDUSTRIES_ID, PKU_ID, SCIENTIFIC_FACILITIES_ID } from '../competitions.js';
import { publicPageUrl } from '../links.js';
import { ANON_SCOPE, createReadCache } from '../read-cache.js';
import { bohrProductPeriods } from './bohr.js';
import { futureIndustriesPeriods, scientificFacilitiesPeriods } from './numbered-periods.js';
import { competitionOverview } from './overview.js';
import { freezePeriod } from './period-groups.js';
import { pkuPeriods } from './pku.js';
import { parseStaticBundle } from './static-bundle.js';

function moduleUrl(html, pageUrl) {
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|title|textarea|template)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const attributes = /\s+([^\s=/"'<>`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/gy;
  let entry;
  for (const [, tag, attrs] of html.matchAll(tags)) {
    if (tag?.toLowerCase() !== 'script') continue;
    const values = new Map();
    let attributeEnd = 0;
    for (const [attribute, key, doubleQuoted, singleQuoted, bare] of attrs.matchAll(attributes)) {
      attributeEnd += attribute.length;
      const name = key.toLowerCase();
      if (name !== 'src' && name !== 'type') continue;
      if (values.has(name)) throw new Error('Ambiguous module attributes');
      values.set(name, (doubleQuoted ?? singleQuoted ?? bare ?? '').trim());
    }
    const remainder = attrs.slice(attributeEnd).trim();
    if (remainder && remainder !== '/') continue;
    const src = values.get('src');
    if (values.get('type')?.toLowerCase() !== 'module' || !src) continue;
    const url = URL.parse(src, pageUrl);
    if (!url || !/^https?:$/.test(url.protocol) || url.origin !== pageUrl.origin ||
        url.username || url.password || !/\.m?js$/i.test(url.pathname)) continue;
    if (entry) throw new Error('Multiple same-origin entry modules');
    url.hash = '';
    entry = url;
  }
  if (!entry) throw new Error('No same-origin entry module');
  return entry;
}

const DECODE_RETRY_MS = 5 * 60 * 1000;
const SCHEDULE_TIMEOUT_MS = 15_000;
const SCHEDULE_DISK_FRESH_MS = 5 * 60 * 1000;
const SCHEDULE_DISK_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEDULE_DISK_STALE_IF_ERROR_MS = 30 * 24 * 60 * 60 * 1000;

export function createCompetitionSchedulesReader({
  baseUrl,
  readText,
  timeoutMs = SCHEDULE_TIMEOUT_MS,
  decodeRetryMs = DECODE_RETRY_MS,
  readCache,
  diskDir,
  persist = false,
  freshMs = SCHEDULE_DISK_FRESH_MS,
  staleMs = SCHEDULE_DISK_STALE_MS,
  staleIfErrorMs = SCHEDULE_DISK_STALE_IF_ERROR_MS,
}) {
  const pageUrl = new URL(publicPageUrl(baseUrl, 'contests'));
  const contests = [
    { id: BOHR_PRODUCT_ID, decode: bohrProductPeriods },
    { id: SCIENTIFIC_FACILITIES_ID, decode: scientificFacilitiesPeriods },
    { id: PKU_ID, decode: pkuPeriods },
    { id: FUTURE_INDUSTRIES_ID, decode: futureIndustriesPeriods },
  ];
  const overviewTable = { id: 'overview', decode: competitionOverview };
  const tables = [...contests, overviewTable];
  const validTableIds = new Set(tables.map(({ id }) => id));
  const cache = readCache ?? (diskDir || persist ? createReadCache({ diskDir, persist }) : null);
  const cacheDescriptor = cache ? {
    namespace: 'competition-schedules',
    key: 'bundle',
    baseUrl: pageUrl.href,
    visibility: 'public',
    scopeHash: ANON_SCOPE,
    validate(data) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
      if (typeof data.entryUrl !== 'string') return false;
      const parsedEntry = URL.parse(data.entryUrl);
      if (!parsedEntry || parsedEntry.origin !== pageUrl.origin) return false;
      if (!data.snapshots || typeof data.snapshots !== 'object' || Array.isArray(data.snapshots)) return false;
      const keys = Object.keys(data.snapshots);
      if (!keys.every((id) => validTableIds.has(id) && Array.isArray(data.snapshots[id]))) return false;
      let fallbackCount = 0;
      if (data.fallbacks !== undefined) {
        if (!data.fallbacks || typeof data.fallbacks !== 'object' || Array.isArray(data.fallbacks)) return false;
        for (const [id, fb] of Object.entries(data.fallbacks)) {
          if (!validTableIds.has(id) || Object.hasOwn(data.snapshots, id)) return false;
          if (!fb || typeof fb !== 'object' || Array.isArray(fb)) return false;
          if (typeof fb.entryUrl !== 'string' || fb.entryUrl === data.entryUrl) return false;
          const parsedFb = URL.parse(fb.entryUrl);
          if (!parsedFb || parsedFb.origin !== pageUrl.origin) return false;
          if (!Array.isArray(fb.snapshot)) return false;
          fallbackCount += 1;
        }
      }
      return keys.length > 0 || fallbackCount > 0;
    },
  } : null;
  const entries = new Map();
  const lastGoodEntries = new Map();
  const validatedAt = new Map();
  let entryUrl;
  let pendingFlight;
  let hydrated = !cache;
  let hydrating;
  let diskWrittenAt;
  let diskOnly = false;
  let hasNetworkChecked = false;
  const snapshot = (url, id) => entries.get(url)?.snapshots.get(id);

  function hydrateSnapshots(rawSnapshots) {
    const map = new Map();
    for (const { id } of tables) {
      const value = rawSnapshots[id];
      if (!Array.isArray(value)) continue;
      if (id === overviewTable.id) {
        map.set(id, Object.freeze(value.map((card) => Object.freeze({ ...card }))));
      } else {
        map.set(id, Object.freeze(value.map((period) => freezePeriod(period))));
      }
    }
    return map;
  }

  async function ensureHydrated() {
    if (hydrated || !cache || !cacheDescriptor) return;
    hydrating ??= (async () => {
      try {
        const hit = await cache.peekAsync(cacheDescriptor);
        if (hit?.value && Number.isFinite(hit.writtenAt)) {
          const age = Math.max(0, Date.now() - hit.writtenAt);
          if (age < staleIfErrorMs) {
            const snapshots = hydrateSnapshots(hit.value.snapshots);
            const hydratedFallbacks = [];
            if (hit.value.fallbacks && typeof hit.value.fallbacks === 'object') {
              for (const { id } of tables) {
                const fb = hit.value.fallbacks[id];
                if (!fb || snapshots.has(id) || typeof fb.entryUrl !== 'string' || fb.entryUrl === hit.value.entryUrl) continue;
                if (!Number.isFinite(fb.writtenAt) || Date.now() - fb.writtenAt >= staleIfErrorMs) continue;
                const hydratedFallback = hydrateSnapshots({ [id]: fb.snapshot }).get(id);
                if (hydratedFallback) hydratedFallbacks.push({ id, writtenAt: fb.writtenAt, entryUrl: fb.entryUrl, snapshot: hydratedFallback });
              }
            }
            if ((snapshots.size > 0 || hydratedFallbacks.length > 0) && !hasNetworkChecked) {
              if (snapshots.size > 0) {
                entries.set(hit.value.entryUrl, { snapshots, retryAt: 0 });
                for (const id of snapshots.keys()) {
                  lastGoodEntries.set(id, hit.value.entryUrl);
                  validatedAt.set(id, hit.writtenAt);
                }
              }
              for (const { id, writtenAt, entryUrl: fbUrl, snapshot: fbSnap } of hydratedFallbacks) {
                const fbEntry = entries.get(fbUrl) ?? { snapshots: new Map(), retryAt: 0 };
                fbEntry.snapshots.set(id, fbSnap);
                entries.set(fbUrl, fbEntry);
                lastGoodEntries.set(id, fbUrl);
                validatedAt.set(id, writtenAt);
              }
              entryUrl = hit.value.entryUrl;
              diskWrittenAt = hit.writtenAt;
              diskOnly = true;
            }
          }
        }
      } catch {
        // Ignore hydration errors and fall back to network fetch.
      } finally {
        hydrated = true;
        hydrating = undefined;
      }
    })();
    await hydrating;
  }

  function fallback(id) {
    if (Date.now() - validatedAt.get(id) >= staleIfErrorMs) return undefined;
    return snapshot(lastGoodEntries.get(id), id);
  }

  function current(includeOverview) {
    const schedules = Object.fromEntries(contests.map(({ id }) => {
      const periods = snapshot(entryUrl, id);
      return [id, periods ? { periods } : { periods: fallback(id), stale: true }];
    }));
    if (includeOverview) {
      const overview = snapshot(entryUrl, overviewTable.id);
      const diskOverviewStale = diskOnly && diskWrittenAt !== undefined && Math.max(0, Date.now() - diskWrittenAt) >= freshMs;
      if (overview) {
        schedules.overview = overview;
        if (diskOverviewStale) schedules.overviewStale = true;
      } else {
        const lastGoodOverview = fallback(overviewTable.id);
        if (lastGoodOverview) {
          schedules.overview = lastGoodOverview;
          schedules.overviewStale = true;
        }
      }
    }
    return schedules;
  }

  function persistDisk(currentEntryHref, currentSnapshots) {
    if (!cache || !cacheDescriptor) return;
    const fallbacks = {};
    for (const { id } of tables) {
      if (currentSnapshots.has(id)) continue;
      const fallbackUrl = lastGoodEntries.get(id);
      const fallbackSnapshot = fallback(id);
      if (fallbackUrl && fallbackUrl !== currentEntryHref && Array.isArray(fallbackSnapshot)) {
        fallbacks[id] = { entryUrl: fallbackUrl, writtenAt: validatedAt.get(id), snapshot: fallbackSnapshot };
      }
    }
    const fallbackKeys = Object.keys(fallbacks);
    if (currentSnapshots.size === 0 && fallbackKeys.length === 0) return;
    const writtenAt = currentSnapshots.size > 0 ? Date.now() : (diskWrittenAt ?? Date.now());
    diskWrittenAt = writtenAt;
    cache.set(cacheDescriptor, {
      entryUrl: currentEntryHref,
      snapshots: Object.fromEntries(currentSnapshots),
      ...(fallbackKeys.length ? { fallbacks } : {}),
    }, { writtenAt });
  }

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

  async function check(includeOverview, flightSignal) {
    try {
      // Both regular schedule reads and overview checks download the same ~2 MB public bundle on first visit.
      const timeoutSignal = AbortSignal.timeout(Math.ceil(includeOverview ? timeoutMs : Math.min(timeoutMs, SCHEDULE_TIMEOUT_MS)));
      const signal = flightSignal ? AbortSignal.any([timeoutSignal, flightSignal]) : timeoutSignal;
      const entry = moduleUrl(await readText(pageUrl, { signal }), pageUrl);
      signal.throwIfAborted();
      const results = entries.get(entry.href) ?? { snapshots: new Map(), retryAt: 0 };
      const pendingTables = tables.filter(({ id }) => !results.snapshots.has(id));
      if (Date.now() >= results.retryAt && pendingTables.some((table) => includeOverview || table !== overviewTable)) {
        let bundle;
        try {
          bundle = await readText(entry, { signal });
          signal.throwIfAborted();
        } catch (error) {
          if (!flightSignal?.aborted) persistDisk(entry.href, results.snapshots);
          throw error;
        }
        entries.set(entry.href, results);
        let source;
        try {
          source = parseStaticBundle(bundle);
        } catch (error) {
          results.retryAt = Date.now() + decodeRetryMs;
          persistDisk(entry.href, results.snapshots);
          throw error;
        }
        for (const { id, decode } of pendingTables) {
          try {
            results.snapshots.set(id, decode(source, pageUrl));
          } catch {
            // Other tables in this same script may still be usable.
          }
        }
        results.retryAt = results.snapshots.size < tables.length ? Date.now() + decodeRetryMs : 0;
      }
      if (flightSignal?.aborted) return;
      for (const { id } of tables) {
        if (results.snapshots.has(id)) {
          lastGoodEntries.set(id, entry.href);
          validatedAt.set(id, Date.now());
        }
      }
      hasNetworkChecked = true;
      entryUrl = entry.href;
      diskOnly = false;
      persistDisk(entry.href, results.snapshots);
    } catch {
      if (flightSignal?.aborted) return;
      hasNetworkChecked = true;
      entryUrl = undefined;
      diskOnly = false;
    } finally {
      const now = Date.now();
      for (const [url, results] of entries) {
        if (results.retryAt > now) continue;
        for (const id of results.snapshots.keys()) {
          if (lastGoodEntries.get(id) !== url) results.snapshots.delete(id);
        }
        if (!results.snapshots.size) entries.delete(url);
      }
    }
  }

  function startFlight(includeOverview, { background = false, signal } = {}) {
    if (!background) signal?.throwIfAborted();
    let flight = pendingFlight;
    if (flight && !flight.controller.signal.aborted) {
      if (background) flight.background = true;
      else flight.waiters += 1;
    } else {
      const controller = new AbortController();
      flight = {
        controller,
        background,
        waiters: background ? 0 : 1,
        settled: false,
        promise: null,
      };
      pendingFlight = flight;
      flight.promise = check(includeOverview, controller.signal)
        .catch(() => {})
        .finally(() => {
          flight.settled = true;
          if (pendingFlight === flight) pendingFlight = undefined;
        });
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
        if (pendingFlight === flight) pendingFlight = undefined;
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

  return {
    async read({ revalidate = true, includeOverview = false, refresh = false, signal } = {}) {
      signal?.throwIfAborted();
      await raceWithAbort(ensureHydrated(), signal);
      signal?.throwIfAborted();
      if (!revalidate && !refresh && (contests.some(({ id }) => lastGoodEntries.has(id))
        || (includeOverview && lastGoodEntries.has(overviewTable.id)))) {
        return current(includeOverview);
      }
      if (!refresh && !hasNetworkChecked && diskWrittenAt !== undefined) {
        const age = Math.max(0, Date.now() - diskWrittenAt);
        const hasNeeded = contests.some(({ id }) => snapshot(entryUrl, id))
          && (!includeOverview || Boolean(snapshot(entryUrl, overviewTable.id)));
        if (hasNeeded && age < freshMs) {
          return current(includeOverview);
        }
        if (hasNeeded && age < staleMs) {
          startFlight(includeOverview, { background: true });
          return current(includeOverview);
        }
      }
      await startFlight(includeOverview, { background: false, signal });
      signal?.throwIfAborted();
      return current(includeOverview);
    },
    pendingRevalidation: () => pendingFlight?.promise,
    flush: () => cache?.flush?.() ?? Promise.resolve(),
  };
}
