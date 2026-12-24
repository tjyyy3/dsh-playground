import { isDeepStrictEqual } from 'node:util';
import { disciplineFacets, projectCompetitionTable } from './catalog.js';
import { COMPETITIONS, competitionSelection, competitionStatus } from './competitions.js';
import { ANON_SCOPE, scopeHashFor } from './read-cache.js';

const HOME_FRESH_MS = 30 * 1000;
const HOME_STALE_MS = 24 * 60 * 60 * 1000;
const HOME_STALE_IF_ERROR_MS = 7 * 24 * 60 * 60 * 1000;
const HOME_ACCOUNT_FRESH_MS = 30 * 1000;
const HOME_ACCOUNT_STALE_MS = 5 * 60 * 1000;
const HOME_ACCOUNT_STALE_IF_ERROR_MS = 30 * 60 * 1000;
const PRESERVED_FAILURE = Symbol('homePreservedFailure');

function homeCompetitions(baseUrl, seasons, hub, schedules, now, { hubStale, seasonsStale }) {
  const publicSeasons = seasons?.items.filter((item) => (!item.visibility || item.visibility === 'public') && !['draft', 'archived'].includes(item.status)) ?? [];
  const publicHub = hub?.filter((item) => item.visibility === 'public' && item.hub?.listed !== false) ?? [];
  const seasonsBySlug = new Map(publicSeasons.map((item) => [item.slug, item]));
  const hubBySlug = new Map(publicHub.map((item) => [item.slug, item]));
  const builtIn = new Map(COMPETITIONS.map((item) => [item.id, item]));
  return projectCompetitionTable(baseUrl, { seasons: publicSeasons, now, publishedSchedules: schedules }).flatMap((item) => {
    const definition = builtIn.get(item.id);
    const season = seasonsBySlug.get(item.season);
    const hubRow = [item.season, item.id, definition?.pagePath?.split('/').at(-1)].map((slug) => hubBySlug.get(slug)).find(Boolean);
    const published = definition && schedules?.[definition.id];
    // The schedule reader keeps the last successful periods for each failed competition.
    if (!season && !hubRow && !published?.periods?.length) return [];
    if (hubStale && season?.status === 'ended') return [];
    const freshLivePeriod = !published?.stale && published?.periods?.length
      && item.periods?.some(({ status }) => status === 'live');
    // Use the catalog's window when current evidence shows a live competition during a lobby outage.
    const lobbySchedule = hubStale && item.status === 'live' && (freshLivePeriod || (season && !seasonsStale))
      ? undefined : hubRow;
    const startAt = lobbySchedule ? (hubStale ? season?.startAt : undefined) ?? lobbySchedule.startAt ?? item.startAt : item.startAt;
    const endAt = lobbySchedule ? (hubStale ? season?.endAt : undefined) ?? lobbySchedule.endAt ?? item.endAt : item.endAt;
    const byDate = competitionStatus({ startAt, endAt }, now);
    const status = lobbySchedule
      ? lobbySchedule.status === 'ended' || byDate === 'ended' ? 'ended'
        : lobbySchedule.status === 'active' && !startAt ? 'live' : byDate
      : item.status;
    if (status !== 'live' && status !== 'upcoming') return [];
    if (lobbySchedule && ['draft', 'archived'].includes(lobbySchedule.status)) return [];
    const count = hubRow?.attachedChallengeCount ?? season?.challengeIds?.length ?? definition?.select?.challengeIds?.length;
    // Use the same public selection as the Home card's catalog link, including
    // the opening time rules for periods whose challenges are still locked.
    const challengeIds = season?.challengeIds ?? competitionSelection(item.id, item.defaultPeriod, published?.periods, now)?.challengeIds;
    return [{ ...item, status, startAt, endAt, count, ...(challengeIds && { challengeIds }) }];
  }).sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live'));
}

export const HOME_SECTIONS = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];

export function createHomeReader(client, {
  readCache = client?.readCache,
  freshMs = HOME_FRESH_MS,
  staleMs = HOME_STALE_MS,
  staleIfErrorMs = HOME_STALE_IF_ERROR_MS,
  accountFreshMs = HOME_ACCOUNT_FRESH_MS,
  accountStaleMs = HOME_ACCOUNT_STALE_MS,
  accountStaleIfErrorMs = HOME_ACCOUNT_STALE_IF_ERROR_MS,
} = {}) {
  const cache = new Map();
  const competitionSources = new Map();
  let revision = 0;
  let sourceRevision = 0;

  function publicDescriptor(name) {
    return {
      namespace: 'home',
      key: name,
      baseUrl: client?.baseUrl,
      visibility: 'public',
      scopeHash: ANON_SCOPE,
      persist: true,
      validate: (entry) => Boolean(
        entry && typeof entry === 'object' && !Array.isArray(entry)
        && Object.hasOwn(entry, 'value') && Number.isFinite(entry.updatedAt),
      ),
    };
  }

  async function readCompetitions(publicRead, started) {
    async function readSource(source, read) {
      const value = await read();
      publicRead.signal?.throwIfAborted();
      // Publish each success as it arrives, including empty lists, while sibling reads are pending.
      if ((competitionSources.get(source)?.revision ?? 0) < started) {
        competitionSources.set(source, { value, revision: started });
        sourceRevision++;
      }
    }
    const [hubResult, seasonsResult, scheduleResult] = await Promise.allSettled([
      readSource('hub', () => client.noticeHub(publicRead)),
      readSource('seasons', () => client.listCompetitions({}, publicRead)),
      readSource('schedules', () => client.getCompetitionSchedules({ revalidate: true })),
    ]);
    publicRead.signal?.throwIfAborted();
    if (scheduleResult.status === 'rejected') return undefined;

    const hubStale = hubResult.status === 'rejected';
    const seasonsStale = seasonsResult.status === 'rejected';
    const hub = competitionSources.get('hub')?.value;
    const seasons = competitionSources.get('seasons')?.value;
    const schedules = competitionSources.get('schedules').value;
    const value = homeCompetitions(client.baseUrl, seasons, hub, schedules, Date.now(), { hubStale, seasonsStale });
    return { value, sourceRevision, metadataStale: hubStale || seasonsStale };
  }

  const readers = {
    async facets(publicRead) {
      const facets = await client.getChallengeFacets(publicRead);
      return { challenges: facets.total, attempts: facets.attempts, disciplines: disciplineFacets(facets).top.length };
    },
    participation: (publicRead) => client.getPublicParticipation(publicRead),
    discussions: (publicRead) => client.getPublicDiscussionCount(publicRead),
    competitions: readCompetitions,
    async challenges(publicRead) {
      const challenges = await client.listChallenges({ perPage: 6, sort: 'newest' }, publicRead);
      return challenges.items.slice(0, 6).map(({ id, title, titleZh, attempts }) => ({ id, title, titleZh, attempts }));
    },
    feed: (publicRead) => client.getPublicFeed(publicRead),
  };

  async function readSectionDirect(name, signal) {
    signal?.throwIfAborted();
    const started = ++revision;
    try {
      const result = await readers[name]({ token: '', signal }, started);
      signal?.throwIfAborted();
      const competition = name === 'competitions';
      const value = competition ? result?.value : result;
      const count = name === 'participation' || name === 'discussions';
      if (value === undefined || (count && (!Number.isSafeInteger(value) || value < 0))) return { ok: false };
      const cached = cache.get(name);

      if (competition && !result.metadataStale && value.length && value.every(({ periodsStale }) => periodsStale)) {
        const previous = cached?.entry;
        // Return the shared entry for mounted views while preserving its timestamp and offering a retry.
        const withoutStale = ({ periodsStale, ...item }) => item;
        if (previous && !previous.metadataStale && isDeepStrictEqual(previous.value.map(withoutStale), value.map(withoutStale))) {
          return { ok: false, ...previous };
        }
      }

      const entry = { value, updatedAt: Date.now(), ...(competition && result.metadataStale && { metadataStale: true }) };
      const dataRevision = competition ? result.sourceRevision : 0;
      if (!cached || dataRevision > cached.dataRevision || (dataRevision === cached.dataRevision && started > cached.revision)) {
        cache.set(name, { entry, revision: started, dataRevision });
      }
      return { ok: true, ...entry };
    } catch {
      signal?.throwIfAborted();
      return { ok: false };
    }
  }

  async function section(name, signal, { refresh = false } = {}) {
    signal?.throwIfAborted();
    if (!readCache) return readSectionDirect(name, signal);
    try {
      const outcome = await readCache.read(
        publicDescriptor(name),
        async () => {
          const started = ++revision;
          const result = await readers[name]({ token: '' }, started);
          const competition = name === 'competitions';
          const value = competition ? result?.value : result;
          const count = name === 'participation' || name === 'discussions';
          if (value === undefined || (count && (!Number.isSafeInteger(value) || value < 0))) {
            throw new Error(`home section ${name} unavailable`);
          }
          const cached = cache.get(name);
          if (competition && !result.metadataStale && value.length && value.every(({ periodsStale }) => periodsStale)) {
            const previous = cached?.entry;
            const withoutStale = ({ periodsStale, ...item }) => item;
            if (previous && !previous.metadataStale && isDeepStrictEqual(previous.value.map(withoutStale), value.map(withoutStale))) {
              const error = new Error('home competitions stale schedule');
              error[PRESERVED_FAILURE] = { ok: false, ...previous };
              throw error;
            }
          }
          const entry = { value, updatedAt: Date.now(), ...(competition && result.metadataStale && { metadataStale: true }) };
          const dataRevision = competition ? result.sourceRevision : 0;
          if (!cached || dataRevision > cached.dataRevision || (dataRevision === cached.dataRevision && started > cached.revision)) {
            cache.set(name, { entry, revision: started, dataRevision });
          }
          return entry;
        },
        {
          freshMs,
          staleMs,
          staleIfErrorMs,
          refresh,
          signal,
        },
      );
      if (!cache.has(name)) cache.set(name, { entry: outcome.value, revision: 0, dataRevision: 0 });
      return {
        ok: true,
        ...outcome.value,
        ...(outcome.stale ? { stale: true } : {}),
        ...(outcome.revalidating ? { revalidating: true } : {}),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (error && Object.hasOwn(error, PRESERVED_FAILURE)) return error[PRESERVED_FAILURE];
      return { ok: false };
    }
  }

  /**
   * Read an authenticated, account-scoped Home section strictly isolated by `scopeHash`
   * (never shared with public 'anon' or other accounts).
   */
  async function accountSection(name, fetcher, { accountId, token, signal, refresh = false, persist = true } = {}) {
    signal?.throwIfAborted();
    const identity = accountId !== undefined && accountId !== null && String(accountId).trim()
      ? String(accountId).trim()
      : (typeof token === 'string' && token.trim() ? token.trim() : '');
    if (!identity) return { ok: false };
    if (!readCache) {
      try {
        const value = await fetcher({ signal });
        signal?.throwIfAborted();
        return value === undefined ? { ok: false } : { ok: true, value, updatedAt: Date.now() };
      } catch {
        signal?.throwIfAborted();
        return { ok: false };
      }
    }
    const scopeHash = scopeHashFor(identity);
    try {
      const outcome = await readCache.read(
        {
          namespace: 'home-account',
          key: String(name),
          baseUrl: client?.baseUrl,
          visibility: 'private',
          scopeHash,
          persist,
          validate: (entry) => Boolean(
            entry && typeof entry === 'object' && !Array.isArray(entry)
            && Object.hasOwn(entry, 'value') && Number.isFinite(entry.updatedAt),
          ),
        },
        async () => {
          const value = await fetcher({});
          if (value === undefined) throw new Error(`account home section ${name} unavailable`);
          return { value, updatedAt: Date.now() };
        },
        {
          freshMs: accountFreshMs,
          staleMs: accountStaleMs,
          staleIfErrorMs: accountStaleIfErrorMs,
          refresh,
          signal,
        },
      );
      return {
        ok: true,
        ...outcome.value,
        ...(outcome.stale ? { stale: true } : {}),
        ...(outcome.revalidating ? { revalidating: true } : {}),
      };
    } catch {
      signal?.throwIfAborted();
      return { ok: false };
    }
  }

  async function snapshot(signal, { refresh = false, accountId, token, readAccount } = {}) {
    signal?.throwIfAborted();
    if (!readCache) {
      const started = ++revision;
      const values = await Promise.allSettled(HOME_SECTIONS.map(async (item) => readers[item]({ token: '', signal }, started)));
      signal?.throwIfAborted();
      const [facets, knights, discussions, competitions, challenges, feed] = values.map((result) => result.value);
      return { ok: true, stats: { ...facets, discussions, knights }, competitions: competitions?.value, challenges, feed,
        ...(competitions?.metadataStale && { competitionMetadataStale: true }) };
    }
    const results = await Promise.all(HOME_SECTIONS.map((name) => section(name, signal, { refresh })));
    signal?.throwIfAborted();
    const byName = Object.fromEntries(HOME_SECTIONS.map((name, index) => [name, results[index]]));
    const facets = byName.facets?.ok ? byName.facets.value : undefined;
    const knights = byName.participation?.ok ? byName.participation.value : undefined;
    const discussions = byName.discussions?.ok ? byName.discussions.value : undefined;
    const competitions = byName.competitions?.ok ? byName.competitions : undefined;
    const challenges = byName.challenges?.ok ? byName.challenges.value : undefined;
    const feed = byName.feed?.ok ? byName.feed.value : undefined;
    const accountSummary = typeof readAccount === 'function' && (accountId || token)
      ? await accountSection('summary', readAccount, { accountId, token, signal, refresh })
      : undefined;
    return {
      ok: true,
      stats: { ...facets, discussions, knights },
      competitions: competitions?.value,
      challenges,
      feed,
      ...(competitions?.metadataStale && { competitionMetadataStale: true }),
      ...(accountSummary?.ok && { accountSummary: accountSummary.value }),
    };
  }

  function cached(signal) {
    signal?.throwIfAborted();
    const memorySections = Object.fromEntries([...cache].map(([name, { entry }]) => [name, entry]));
    if (!readCache) return { ok: true, sections: memorySections };
    return (async () => {
      const sections = { ...memorySections };
      await Promise.all(HOME_SECTIONS.map(async (name) => {
        if (sections[name]) return;
        const hit = await readCache.peekAsync(publicDescriptor(name), { signal });
        if (hit?.value) {
          sections[name] = hit.value;
          if (!cache.has(name)) cache.set(name, { entry: hit.value, revision: 0, dataRevision: 0 });
        }
      }));
      signal?.throwIfAborted();
      return { ok: true, sections };
    })();
  }

  return {
    snapshot,
    section,
    accountSection,
    cached,
  };
}
