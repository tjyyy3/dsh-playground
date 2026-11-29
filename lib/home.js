import { disciplineFacets, projectCompetitionTable } from './catalog.js';
import { COMPETITIONS, competitionStatus } from './competitions.js';

function homeCompetitions(baseUrl, seasons, hub, schedules, now) {
  const publicSeasons = seasons?.items.filter((item) => (!item.visibility || item.visibility === 'public') && !['draft', 'archived'].includes(item.status)) ?? [];
  const publicHub = hub?.filter((item) => item.visibility === 'public' && item.hub?.listed !== false) ?? [];
  const seasonsBySlug = new Map(publicSeasons.map((item) => [item.slug, item]));
  const hubBySlug = new Map(publicHub.map((item) => [item.slug, item]));
  const builtIn = new Map(COMPETITIONS.map((item) => [item.id, item]));
  if (!publicSeasons.length && !publicHub.length && !schedules) return undefined;
  return projectCompetitionTable(baseUrl, { seasons: publicSeasons, now, publishedSchedules: schedules }).flatMap((item) => {
    const definition = builtIn.get(item.id);
    const season = seasonsBySlug.get(item.season);
    const hubRow = [item.season, item.id, definition?.pagePath?.split('/').at(-1)].map((slug) => hubBySlug.get(slug)).find(Boolean);
    const published = definition && schedules?.[definition.id];
    const freshSchedule = published?.periods?.length && !published.stale;
    // Keep only entries with a public source this round and a selection the catalog already supports.
    if (!season && !hubRow && !freshSchedule) return [];
    const startAt = hubRow?.startAt ?? item.startAt;
    const endAt = hubRow?.endAt ?? item.endAt;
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
  let revision = 0;

  async function readCompetitions(publicRead, allowPartial) {
    const results = await Promise.allSettled([
      client.noticeHub(publicRead), client.listCompetitions({}, publicRead), client.getCompetitionSchedules({ revalidate: false }),
    ]);
    const [hub, seasons, schedules] = results.map((result) => result.value);
    const items = homeCompetitions(client.baseUrl, seasons, hub, schedules, Date.now());
    if (allowPartial || items?.length) return items;
    return results.every(({ status }) => status === 'fulfilled') ? items ?? [] : undefined;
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
    const values = await Promise.allSettled(HOME_SECTIONS.map(async (section) => readers[section]({ token: '', signal }, true)));
    signal?.throwIfAborted();
    const [facets, knights, discussions, competitions, challenges, feed] = values.map((result) => result.value);
    return { ok: true, stats: { ...facets, discussions, knights }, competitions, challenges, feed };
  }

  async function section(name, signal) {
    signal?.throwIfAborted();
    const started = ++revision;
    try {
      const value = await readers[name]({ token: '', signal });
      signal?.throwIfAborted();
      const count = name === 'participation' || name === 'discussions';
      if (value === undefined || (count && (!Number.isSafeInteger(value) || value < 0))) return { ok: false };

      const entry = { value, updatedAt: Date.now() };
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
