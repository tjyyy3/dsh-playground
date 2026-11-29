import { isDeepStrictEqual } from 'node:util';
import { disciplineFacets, projectCompetitionTable } from './catalog.js';
import { COMPETITIONS, competitionStatus } from './competitions.js';

function homeCompetitions(baseUrl, seasons, hub, schedules, now, hubStale) {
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
    const startAt = (hubStale ? season?.startAt : undefined) ?? hubRow?.startAt ?? item.startAt;
    const endAt = (hubStale ? season?.endAt : undefined) ?? hubRow?.endAt ?? item.endAt;
    const byDate = competitionStatus({ startAt, endAt }, now);
    const status = hubRow
      ? hubRow.status === 'ended' || byDate === 'ended' ? 'ended'
        : hubRow.status === 'active' && !startAt ? 'live' : byDate
      : item.status;
    if (status !== 'live' && status !== 'upcoming') return [];
    if (hubRow && ['draft', 'archived'].includes(hubRow.status)) return [];
    const count = hubRow?.attachedChallengeCount ?? season?.challengeIds?.length ?? definition?.select?.challengeIds?.length;
    return [{ ...item, status, startAt, endAt, count }];
  }).sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live'));
}

export const HOME_SECTIONS = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];

export function createHomeReader(client) {
  const cache = new Map();
  const competitionSources = new Map();
  let revision = 0;

  async function readCompetitions(publicRead, started) {
    const [hubResult, seasonsResult, scheduleResult] = await Promise.allSettled([
      client.noticeHub(publicRead), client.listCompetitions({}, publicRead), client.getCompetitionSchedules({ revalidate: true }),
    ]);
    publicRead.signal?.throwIfAborted();

    // Keep successful source responses, including empty lists, so an outage does not erase membership or status.
    function useLastSuccess(source, result) {
      const previous = competitionSources.get(source);
      if (result.status === 'rejected') return previous?.value;
      if (!previous || previous.revision < started) {
        competitionSources.set(source, { value: result.value, revision: started });
      }
      return result.value;
    }
    const hub = useLastSuccess('hub', hubResult);
    const seasons = useLastSuccess('seasons', seasonsResult);
    // Without a previous response from a failed source, the competition list would be incomplete.
    if (!hub || !seasons || scheduleResult.status === 'rejected') return undefined;

    const hubStale = hubResult.status === 'rejected';
    const metadataStale = hubStale || seasonsResult.status === 'rejected';
    const value = homeCompetitions(client.baseUrl, seasons, hub, scheduleResult.value, Date.now(), hubStale);
    return { value, ...(metadataStale && { metadataStale }) };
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

      if (competition && !result.metadataStale && value.length && value.every(({ periodsStale }) => periodsStale)) {
        const previous = cache.get(name)?.entry;
        // Keep the existing retry and timestamp when every displayed schedule fell back and no card changed.
        const withoutStale = ({ periodsStale, ...item }) => item;
        if (previous && !previous.metadataStale && isDeepStrictEqual(previous.value.map(withoutStale), value.map(withoutStale))) {
          return { ok: false };
        }
      }

      const entry = { value, updatedAt: Date.now(), ...(competition && result.metadataStale && { metadataStale: true }) };
      // Concurrent Home views must keep the newest successful read of each section.
      if (!cache.has(name) || cache.get(name).revision < started) cache.set(name, { entry, revision: started });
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
