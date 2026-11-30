import { isDeepStrictEqual } from 'node:util';
import { disciplineFacets, projectCompetitionTable } from './catalog.js';
import { COMPETITIONS, competitionStatus } from './competitions.js';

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
    return [{ ...item, status, startAt, endAt, count }];
  }).sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live'));
}

export const HOME_SECTIONS = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];

export function createHomeReader(client) {
  const cache = new Map();
  const competitionSources = new Map();
  let revision = 0;
  let sourceRevision = 0;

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

  async function snapshot(signal) {
    signal?.throwIfAborted();
    const started = ++revision;
    const values = await Promise.allSettled(HOME_SECTIONS.map(async (section) => readers[section]({ token: '', signal }, started)));
    signal?.throwIfAborted();
    const [facets, knights, discussions, competitions, challenges, feed] = values.map((result) => result.value);
    return { ok: true, stats: { ...facets, discussions, knights }, competitions: competitions?.value, challenges, feed,
      ...(competitions?.metadataStale && { competitionMetadataStale: true }) };
  }

  async function section(name, signal) {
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

  return {
    snapshot,
    section,
    cached(signal) {
      signal?.throwIfAborted();
      return { ok: true, sections: Object.fromEntries([...cache].map(([name, { entry }]) => [name, entry])) };
    },
  };
}
