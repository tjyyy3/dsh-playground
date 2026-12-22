import { createHash } from 'node:crypto';
import { createChallengeGroupsReader } from './challenge-groups.js';
import { COMPETITIONS, GROUPED_COMPETITION_IDS, PUBLISHED_SCHEDULE_IDS, competitionList, competitionSelection, defaultPeriod, findCompetition, isOverviewCompetitionId } from './competitions.js';
import { challengeWebBase, publicChallengeUrl, publicPageUrl } from './links.js';
import { ANON_SCOPE, scopeHashFor } from './read-cache.js';
import { compact, fail } from './workflow-result.js';

// Statement characters (code points) the challenge detail drawer receives; longer statements are cut and flagged.
export const CHALLENGE_CONTENT_MAX = 50000;

// Page size of the Host-side paging of fixed-id competition lists.
const CATALOG_PAGE_SIZE = 12;
// Discipline facets (/challenges/facets) for the catalog's 学科 filter. One read is shared by all callers and
// kept for FACETS_TTL_MS; a failed read is remembered for FACETS_FAILED_TTL_MS, during which first pages do
// not read or wait again. A first-page catalog read waits at most FACETS_WAIT_MS after its own reads for an
// unfinished facets read, then answers without it (a later read picks it up).
const FACETS_TTL_MS = 10 * 60 * 1000;
const FACETS_FAILED_TTL_MS = 60 * 1000;
const FACETS_WAIT_MS = 1000;
const FACETS_FALLBACK_TOP = 10;
const FACETS_FORMAL_MAX = 30;
const FACETS_OTHER_KEYS = 200;
// Fixed-id views share these limits per API client and use only cards read under its current token.
const CARD_TTL_MS = 60 * 1000;
const CARD_CACHE_MAX = 500;

// How many challenges a period selection opens and, for an officially grouped period, how many distinct challenges
// its groups hold. One challenge can sit in several groups, so `groupedCount` counts ids, not the sum of group counts.
const selectionCounts = ({ challengeIds, groups }) => ({ count: challengeIds.length,
  ...(groups ? { groupedCount: new Set(groups.flatMap((group) => group.challengeIds)).size } : {}) });

// One grouping reader per API client, so the contests view and every catalog read share one cached grouping
// and one in-flight read per competition.
const groupReaders = new WeakMap();
function challengeGroupsReader(client) {
  const existing = groupReaders.get(client);
  if (existing) return existing;
  const reader = createChallengeGroupsReader({ client });
  groupReaders.set(client, reader);
  return reader;
}

/** The workbench competition table with page URLs, official period groups, and each period's counts. */
export function projectCompetitionTable(baseUrl, { seasons, now, publishedSchedules, challengeGroups } = {}) {
  return competitionList({ seasons, now, publishedSchedules, challengeGroups })
    .map(({ pagePath, ...item }) => (pagePath ? { ...item, webUrl: publicPageUrl(baseUrl, pagePath),
      ...(item.periods ? { periods: item.periods.map(({ pagePath: periodPath, ...period }) => ({ ...period,
        ...selectionCounts(competitionSelection(item.id, period.slug, publishedSchedules?.[item.id]?.periods, now)),
        webUrl: publicPageUrl(baseUrl, periodPath ?? pagePath, periodPath ? undefined : { period: period.slug }),
      })) } : {}) } : item));
}

/**
 * The same table a first-page catalog read builds, without reading challenge cards. It reads the official
 * groups of every competition the website groups without periods, so the controller can name them too.
 */
export async function readCompetitionTable(client, exec) {
  exec.signal?.throwIfAborted();
  const groups = challengeGroupsReader(client);
  let seasonsUnavailable = false;
  const [competitions, publishedSchedules, ...groupings] = await Promise.all([
    client.listCompetitions({}, { signal: exec.signal }).catch((error) => {
      if (exec.signal?.aborted) throw error;
      seasonsUnavailable = true;
      return undefined;
    }),
    client.getCompetitionSchedules?.({ revalidate: true, includeOverview: true }),
    ...GROUPED_COMPETITION_IDS.map((id) => groups.read(id)),
  ]);
  exec.signal?.throwIfAborted();
  return {
    ...(seasonsUnavailable ? { seasonsUnavailable: true } : {}),
    items: projectCompetitionTable(client.baseUrl, { seasons: competitions?.items, now: Date.now(), publishedSchedules,
      challengeGroups: Object.fromEntries(GROUPED_COMPETITION_IDS.map((id, index) => [id, groupings[index]]).filter(([, value]) => value)) }),
  };
}

/**
 * The 学科 filter's choices from a facets read. `top` is the platform's curated broad fields
 * (`formalDisciplines`, at most FACETS_FORMAL_MAX) by count, ties by key; when that set is missing or empty,
 * it is the FACETS_FALLBACK_TOP largest keys of `disciplines`. Every other `disciplines` key goes to 其他.
 * The list API matches `disc` exactly and has no "not one of these" form, so 其他 cannot be one query: the
 * Client turns it into a free-text discipline field, suggesting `otherKeys` (the first FACETS_OTHER_KEYS of
 * the rest by count). `otherCount` sums the rest; challenges without a discipline are in neither.
 */
export function disciplineFacets(raw) {
  const valid = (source) => Object.entries(source && typeof source === 'object' && !Array.isArray(source) ? source : {})
    .filter(([key, count]) => key.trim().length > 0 && key.length <= 100 && Number.isInteger(count) && count > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const entries = valid(raw && typeof raw === 'object' ? raw.disciplines : undefined);
  const formal = valid(raw && typeof raw === 'object' ? raw.formalDisciplines : undefined).slice(0, FACETS_FORMAL_MAX);
  const top = formal.length ? formal : entries.slice(0, FACETS_FALLBACK_TOP);
  const topKeys = new Set(top.map(([key]) => key));
  const rest = entries.filter(([key]) => !topKeys.has(key));
  return { top: top.map(([key, count]) => ({ key, count })),
    otherCount: rest.reduce((sum, [, count]) => sum + count, 0), otherKeys: rest.slice(0, FACETS_OTHER_KEYS).map(([key]) => key) };
}
const CARD_FIELDS = ['title', 'titleZh', 'discipline', 'difficulty', 'attempts', 'origin', 'status', 'startsAt', 'endsAt', 'deadline', 'tags', 'hasContent'];
// A challenge read by id, reduced to the fields a catalog card shows.
const challengeCard = (detail, id) => ({ id: detail.id || id,
  ...Object.fromEntries(CARD_FIELDS.filter((key) => detail[key] !== undefined).map((key) => [key, detail[key]])) });
function matchesCatalogFilters(card, { search, discipline, origin }) {
  const needle = typeof search === 'string' ? search.trim().toLowerCase() : '';
  if (needle && ![card.id, card.title, card.titleZh, card.discipline, card.origin, ...(card.tags || [])]
    .some((value) => typeof value === 'string' && value.toLowerCase().includes(needle))) return false;
  return (!discipline || card.discipline === discipline) && (!origin || card.origin === origin);
}

const cardCaches = new WeakMap();
async function readCards(client, ids, signal, refresh, tokenOverride) {
  if (!ids.length) return [];
  let cache = cardCaches.get(client);
  if (!cache) {
    cache = { latestRead: 0, account: undefined, cards: new Map(), pending: new Map() };
    cardCaches.set(client, cache);
  }
  const { cards, pending } = cache;
  const read = ++cache.latestRead;
  // A refresh invalidates earlier writers before credential lookup can yield. Ordinary reads advance the version on success.
  for (const id of ids) {
    let state = pending.get(id);
    if (!state) {
      state = { readers: 0, writeVersion: 0 };
      pending.set(id, state);
    }
    state.readers += 1;
    if (refresh) {
      state.writeVersion = read;
      cards.delete(id);
    }
  }
  const release = () => {
    for (const id of ids) {
      const state = pending.get(id);
      state.readers -= 1;
      if (state.readers === 0) pending.delete(id);
    }
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    const token = typeof tokenOverride === 'string' ? tokenOverride : ((await client.currentToken?.()) ?? '');
    signal.throwIfAborted();
    const owner = createHash('sha256').update(token).digest('hex');
    if (!cache.account || read > cache.account.latestResolvedRead) {
      if (cache.account?.owner !== owner) {
        cache.account = { owner, latestResolvedRead: read };
        cards.clear();
      } else {
        cache.account.latestResolvedRead = read;
      }
    }
    // Bind the read to this account object so a switch away and back cannot admit an old response.
    const account = cache.account.owner === owner ? cache.account : undefined;
    const canWrite = (state) => account === cache.account && read >= state.writeVersion;
    const startedAt = Date.now();
    return await Promise.allSettled(ids.map(async (id) => {
      const state = pending.get(id);
      const kept = account ? cards.get(id) : undefined;
      if (!refresh && kept && startedAt - kept.at < CARD_TTL_MS) return kept.card;
      if (canWrite(state)) cards.delete(id);
      const detail = await client.getChallenge(id, { signal, token });
      signal.throwIfAborted();
      if (!detail || typeof detail !== 'object') throw new Error(`challenge ${id} could not be read`);
      const card = challengeCard(detail, id);
      if (canWrite(state)) {
        state.writeVersion = read;
        cards.set(id, { card, at: Date.now() });
        if (cards.size > CARD_CACHE_MAX) cards.delete(cards.keys().next().value);
      }
      return card;
    }));
  } finally {
    signal.removeEventListener('abort', release);
    if (!signal.aborted) release();
  }
}

const CATALOG_LIST_FRESH_MS = 30 * 1000;
const CATALOG_LIST_STALE_MS = 5 * 60 * 1000;
const CATALOG_LIST_STALE_IF_ERROR_MS = 30 * 60 * 1000;
const CHALLENGE_DETAIL_FRESH_MS = 60 * 1000;
const CHALLENGE_DETAIL_STALE_MS = 10 * 60 * 1000;
const CHALLENGE_DETAIL_STALE_IF_ERROR_MS = 60 * 60 * 1000;
const UNCACHEABLE_RESULT = Symbol('uncacheableCatalogResult');

function normalizedCatalogKey(args) {
  return JSON.stringify({
    competition: args.competition ?? null,
    period: args.period ?? null,
    group: args.group ?? null,
    season: args.season ?? null,
    search: typeof args.search === 'string' ? args.search.trim() : '',
    discipline: typeof args.discipline === 'string' ? args.discipline.trim() : null,
    origin: args.origin ?? null,
    sort: args.sort || 'newest',
    page: Number.isInteger(args.page) && args.page > 0 ? args.page : 1,
    per_page: Number.isInteger(args.per_page) && args.per_page > 0 ? args.per_page : CATALOG_PAGE_SIZE,
    page_signature: args.page_signature ?? null,
    includeMembership: args.includeMembership === true,
    atlasPreview: args.atlasPreview === true,
  });
}

async function catalogCacheScope(client) {
  let token = '';
  try {
    const resolved = await client.currentToken?.();
    if (typeof resolved === 'string') token = resolved.trim();
  } catch {
    token = '';
  }
  return token
    ? { token, visibility: 'private', scopeHash: scopeHashFor(token) }
    : { token: '', visibility: 'public', scopeHash: ANON_SCOPE };
}

export function createCatalog({
  client,
  readCache = client?.readCache,
  listFreshMs = CATALOG_LIST_FRESH_MS,
  listStaleMs = CATALOG_LIST_STALE_MS,
  listStaleIfErrorMs = CATALOG_LIST_STALE_IF_ERROR_MS,
  detailFreshMs = CHALLENGE_DETAIL_FRESH_MS,
  detailStaleMs = CHALLENGE_DETAIL_STALE_MS,
  detailStaleIfErrorMs = CHALLENGE_DETAIL_STALE_IF_ERROR_MS,
}) {
  const challengeGroups = challengeGroupsReader(client);
  // Challenges of a built-in competition (lib/competitions.js). A tag or a season is one filtered API list.
  // Fixed ids (a competition's own, those of its periods, or those of one period group) are read one by one
  // in parallel and come back in table order; an id that fails is skipped and counted in `missing` (left out when every id was read),
  // so the list can say it is incomplete. A read where every id fails is an error. Fixed lists are filtered
  // and paged here, because the API cannot do it for them: search, origin and discipline apply to the cards
  // on the Host; sort `attempts` orders the list by attempts (most first, stable, unknown last), while the
  // default `newest` keeps the table order (a card read by id has no creation time). Every page builds the
  // whole list from the kept cards (readCards), reading only the missing or expired ones, then slices `page`;
  // a page past the end is empty with `hasMore: false`, like the API. All
  // reads share an internal AbortController that follows the caller's signal and is aborted when this read
  // ends, so nothing keeps running after a failure or a cancellation.
  async function competitionChallenges(selection, args, exec, token) {
    const { tag, season, challengeIds } = selection;
    const filters = { search: args.search, discipline: args.discipline, origin: args.origin, sort: args.sort };
    const reqOptions = token !== undefined ? { signal: exec.signal, token } : { signal: exec.signal };
    if (!challengeIds) {
      return client.listChallenges({ ...filters, tag, season, page: args.page, perPage: args.per_page }, reqOptions);
    }
    const internal = new AbortController();
    const stop = () => internal.abort(exec.signal?.reason);
    if (exec.signal?.aborted) stop();
    else exec.signal?.addEventListener?.('abort', stop, { once: true });
    const { signal } = internal;
    const cancelled = () => exec.signal?.reason ?? new Error('catalog read was cancelled');
    const readFixed = async () => {
      const settled = await readCards(client, challengeIds, signal, args.refresh === true, token);
      const read = [];
      let error;
      const unreadIds = [];
      settled.forEach((outcome, index) => {
        if (outcome.status === 'fulfilled') read.push(outcome.value);
        else { unreadIds.push(challengeIds[index]); error ??= outcome.reason ?? new Error(`challenge ${challengeIds[index]} could not be read`); }
      });
      return { cards: read, error, unreadIds };
    };
    // Settles as soon as the caller cancels, even if a read ignores its signal.
    const abandoned = new Promise((_, reject) => signal.addEventListener('abort', () => reject(cancelled()), { once: true }));
    abandoned.catch(() => {});
    try {
      if (signal.aborted) throw cancelled();
      const fixed = await Promise.race([readFixed(), abandoned]);
      if (exec.signal?.aborted) throw cancelled();
      // A read where nothing answered is an error.
      if (!fixed.cards.length && fixed.error) throw fixed.error;
      const matched = fixed.cards.filter((card) => matchesCatalogFilters(card, filters));
      const attempts = (item) => (Number.isFinite(item.attempts) ? item.attempts : -1);
      const items = args.sort === 'attempts' ? [...matched].sort((a, b) => attempts(b) - attempts(a)) : matched;
      const perPage = Number.isInteger(args.per_page) && args.per_page > 0 ? args.per_page : CATALOG_PAGE_SIZE;
      const pages = Math.max(1, Math.ceil(items.length / perPage));
      const page = Number.isInteger(args.page) && args.page > 0 ? args.page : 1;
      // Verify the ordered result before slicing. Card edits matter only if they change membership or order.
      const pageSignature = createHash('sha256').update(JSON.stringify([
        args.competition, args.period, args.group, filters, perPage, fixed.unreadIds, items.map((item) => item.id),
      ])).digest('hex');
      const missing = fixed.unreadIds.length;
      if (page > 1 && args.page_signature !== undefined && args.page_signature !== pageSignature) {
        const partial = missing ? `有 ${missing} 道赛题读取失败，列表不完整。` : '';
        return fail(`赛题列表已变化。${partial}请从第一页重新读取。`, 'catalog_changed');
      }
      return { total: items.length, page, perPage, pages, pageSignature, hasMore: page < pages, items: items.slice((page - 1) * perPage, page * perPage),
        ...(missing ? { missing } : {}) };
    } finally {
      exec.signal?.removeEventListener?.('abort', stop);
      internal.abort();
    }
  }

  // The shared facets read: the cached value while it is fresh, else one read per scope. It runs
  // without any caller's signal, so one cancelled catalog read cannot cancel it for the others; the API
  // client's own timeout bounds it. It never rejects: a failure gives undefined, and for FACETS_FAILED_TTL_MS
  // after it first pages answer without facets at once instead of reading (and waiting) again.
  // Keyed by scopeHash and passing the bound token explicitly so a mid-flight credential switch can never
  // poison the public/anonymous catalog cache with authenticated facets.
  const facetsStates = new Map();
  function readFacets(refresh, scope) {
    const scopeKey = scope?.scopeHash || ANON_SCOPE;
    const token = scope?.token;
    let state = facetsStates.get(scopeKey);
    if (!state) {
      state = { cache: undefined, failedAt: undefined, reading: undefined };
      facetsStates.set(scopeKey, state);
    }
    if (!refresh) {
      if (state.cache && Date.now() - state.cache.at < FACETS_TTL_MS) return state.cache.value;
      if (state.failedAt !== undefined && Date.now() - state.failedAt < FACETS_FAILED_TTL_MS) return undefined;
    }
    if (typeof client.getChallengeFacets !== 'function') return undefined;
    state.reading ??= Promise.resolve().then(() => (token !== undefined ? client.getChallengeFacets({ token }) : client.getChallengeFacets()))
      .then((raw) => { const value = disciplineFacets(raw); state.cache = { value, at: Date.now() }; state.failedAt = undefined; return value; },
        () => { state.failedAt = Date.now(); return undefined; })
      .finally(() => { state.reading = undefined; });
    return state.reading;
  }
  async function settleWithin(value, ms) {
    if (!(value instanceof Promise)) return value;
    let timer;
    const limit = new Promise((done) => { timer = setTimeout(done, ms); });
    try { return await Promise.race([value, limit]); } finally { clearTimeout(timer); }
  }

  function projectMembership(competition, selectedSchedule, selectedGrouping) {
    if (!competition) return undefined;
    const livePeriods = selectedSchedule?.periods ?? competition.periods;
    return {
      competitionId: competition.id,
      ...(competition.periods ? {
        periods: (livePeriods ?? []).map((period) => ({
          slug: period.slug,
          ...(period.labelZh ? { labelZh: period.labelZh } : {}),
          ...(period.labelEn ? { labelEn: period.labelEn } : {}),
          challengeIds: [...(period.challengeIds ?? [])],
          ...(Array.isArray(period.groups) && period.groups.length ? {
            groups: period.groups.map((item) => ({
              key: item.key,
              ...(item.labelZh ? { labelZh: item.labelZh } : {}),
              ...(item.labelEn ? { labelEn: item.labelEn } : {}),
              challengeIds: [...(item.challengeIds ?? [])],
            })),
          } : {}),
        })),
      } : {}),
      ...(!competition.periods && selectedGrouping?.groups?.length ? {
        groups: selectedGrouping.groups.map((item) => ({
          key: item.key,
          ...(item.labelZh ? { labelZh: item.labelZh } : {}),
          ...(item.labelEn ? { labelEn: item.labelEn } : {}),
          challengeIds: [...(item.select?.challengeIds ?? [])],
        })),
      } : {}),
    };
  }

  async function atlasSchedules(exec = {}) {
    exec.signal?.throwIfAborted();
    const [publishedSchedules, ...groupings] = await Promise.all([
      client.getCompetitionSchedules?.({ revalidate: false, signal: exec.signal }),
      ...GROUPED_COMPETITION_IDS.map((id) => challengeGroups.read(id, { signal: exec.signal }).catch(() => undefined)),
    ]);
    exec.signal?.throwIfAborted();
    const groupingById = Object.fromEntries(GROUPED_COMPETITION_IDS.map((id, idx) => [id, groupings[idx]]));
    const memberships = {};
    for (const comp of COMPETITIONS) {
      if (!PUBLISHED_SCHEDULE_IDS.includes(comp.id) && !GROUPED_COMPETITION_IDS.includes(comp.id)) continue;
      const entry = projectMembership(comp, publishedSchedules?.[comp.id], groupingById[comp.id]);
      if (entry && (entry.periods?.length || entry.groups?.length)) memberships[comp.id] = entry;
    }
    return { ok: true, webBase: challengeWebBase(client.baseUrl), memberships };
  }

  async function fetchCatalogUncached(args, exec, competition, scope) {
    const token = scope?.token;
    const atlasPreview = args.atlasPreview === true && Boolean(competition);
    // Only a first-page read carries the 学科 choices (`disciplineFacets`); "load more" pages do not. The
    // field is left out when facets are unavailable, so their failure never fails or blanks the catalog.
    // A "load more" page (page > 1) also skips the seasons read and carries no competition fields: the
    // Client keeps the selector of the first page.
    const firstPage = !(Number.isInteger(args.page) && args.page > 1);
    const overviewCompetition = isOverviewCompetitionId(args.competition);
    const hasPublishedSchedule = PUBLISHED_SCHEDULE_IDS.includes(competition?.id);
    exec.signal?.throwIfAborted();
    const schedulesRead = (atlasPreview ? hasPublishedSchedule : (firstPage || hasPublishedSchedule || overviewCompetition))
      ? client.getCompetitionSchedules?.({ revalidate: !atlasPreview && firstPage, includeOverview: !atlasPreview }) : undefined;
    const selectedSchedule = hasPublishedSchedule ? (await schedulesRead)?.[competition.id] : undefined;
    // The official grouping of the chosen competition, for the group row of a first page and for every page
    // of a chosen group, so a later page of a group still selects the same challenges.
    const selectedGrouping = GROUPED_COMPETITION_IDS.includes(competition?.id) && (firstPage || args.group !== undefined)
      ? await challengeGroups.read(competition.id, { refresh: args.refresh === true })
      : undefined;
    exec.signal?.throwIfAborted();
    const now = Date.now();
    const selection = competition && competitionSelection(competition.id, args.period, selectedSchedule?.periods, now);
    if (atlasPreview) {
      const livePeriods = selectedSchedule?.periods ?? competition.periods;
      const activePeriodSlug = competition.periods ? defaultPeriod(livePeriods, now) : undefined;
      const currentPeriodIds = activePeriodSlug
        ? [...(competitionSelection(competition.id, activePeriodSlug, selectedSchedule?.periods, now)?.challengeIds ?? [])]
        : [];
      const membership = args.includeMembership ? projectMembership(competition, selectedSchedule, selectedGrouping) : undefined;
      const limit = Math.min(20, Number.isInteger(args.per_page) && args.per_page > 0 ? args.per_page : 20);
      let challenges;
      if (selection?.challengeIds) {
        const total = selection.challengeIds.length;
        if (args.includeMembership) {
          challenges = { total, page: 1, perPage: limit, pages: Math.max(1, Math.ceil(total / limit)), hasMore: false, items: [] };
        } else {
          const previewIds = [];
          const seen = new Set();
          for (const id of [...currentPeriodIds, ...selection.challengeIds]) {
            if (seen.has(id)) continue;
            seen.add(id);
            previewIds.push(id);
            if (previewIds.length >= limit) break;
          }
          const internal = new AbortController();
          const stop = () => internal.abort(exec.signal?.reason);
          if (exec.signal?.aborted) stop();
          else exec.signal?.addEventListener?.('abort', stop, { once: true });
          try {
            const settled = await readCards(client, previewIds, internal.signal, args.refresh === true, token);
            exec.signal?.throwIfAborted();
            const items = settled.filter((outcome) => outcome.status === 'fulfilled').map((outcome) => outcome.value);
            challenges = { total, page: 1, perPage: limit, pages: Math.max(1, Math.ceil(total / limit)), hasMore: total > items.length, items };
          } finally {
            exec.signal?.removeEventListener?.('abort', stop);
            internal.abort();
          }
        }
      } else {
        const reqOptions = token !== undefined ? { signal: exec.signal, token } : { signal: exec.signal };
        const listed = await client.listChallenges({
          tag: selection?.tag,
          season: selection?.season,
          page: 1,
          perPage: args.includeMembership ? 1 : limit,
        }, reqOptions);
        exec.signal?.throwIfAborted();
        if (listed?.ok === false) return listed;
        challenges = args.includeMembership ? { ...listed, items: [] } : listed;
      }
      const items = Array.isArray(challenges?.items)
        ? challenges.items.map((item) => (item && typeof item === 'object' && item.id !== undefined && item.id !== null
          ? { ...item, webUrl: publicChallengeUrl(client.baseUrl, item.id) } : item))
        : challenges?.items;
      return {
        ok: true,
        webBase: challengeWebBase(client.baseUrl),
        ...(currentPeriodIds.length ? { currentPeriodIds } : {}),
        ...(membership ? { membership } : {}),
        challenges: { ...challenges, items },
      };
    }
    // Only a fresh official schedule gives a reason; a stale or bundled one may lag. `group_not_available` says
    // that the fresh schedule cannot give the group now, because the website dropped it or the period's grouping
    // could not be read this time.
    const reason = (unavailable) => (selectedSchedule?.periods && !selectedSchedule.stale ? unavailable : undefined);
    if (args.period !== undefined && !selection) {
      return fail('未知的分期。请从分期选择器中选择。', 'invalid_argument', reason('period_not_available'));
    }
    // A group narrows the ids before any of them is read, so a page reads only that group's challenges.
    // A period's group carries the ids it selects; a competition's own group carries how the website reads it.
    const periodGroup = args.period === undefined ? undefined : selection.groups?.find((item) => item.key === args.group);
    const competitionGroup = args.period !== undefined ? undefined : selectedGrouping?.groups?.find((item) => item.key === args.group);
    const group = args.group === undefined ? undefined : (periodGroup ? { challengeIds: periodGroup.challengeIds } : competitionGroup?.select);
    if (args.group !== undefined && !group) {
      // A grouping this read could not refresh may still hold the group, so the failure names the outage
      // instead of the group and carries no reason: the panel keeps the choice and offers 重试.
      if (args.period === undefined && selectedGrouping?.stale) {
        return fail('官方分类暂未同步，暂时无法按该分类筛选。请重试，或改为显示全部赛题。', 'invalid_argument');
      }
      return fail('未知的分组。请从分组选择器中选择。', 'invalid_argument',
        args.period === undefined ? 'group_not_available' : reason('group_not_available'));
    }
    const facetsRead = firstPage ? readFacets(args.refresh, scope) : undefined;
    // The selector is built in, so a failed seasons read does not blank the catalog: the table is listed
    // without API-only seasons, its season entries keep their own dates, and the result carries
    // `seasonsUnavailable: true` instead of `competitions`. A cancellation still fails the whole read.
    let seasonsUnavailable = false;
    const reqOptions = token !== undefined ? { signal: exec.signal, token } : { signal: exec.signal };
    const perPage = Number.isInteger(args.per_page) && args.per_page > 0 ? args.per_page : CATALOG_PAGE_SIZE;
    const page = Number.isInteger(args.page) && args.page > 0 ? args.page : 1;
    const needsSeasons = firstPage || overviewCompetition;
    const [competitions, challenges, publishedSchedules] = await Promise.all([
      needsSeasons ? client.listCompetitions({}, reqOptions).catch((error) => {
        if (exec.signal?.aborted) throw error;
        seasonsUnavailable = true;
        return undefined;
      }) : undefined,
      overviewCompetition
        ? Promise.resolve({ total: 0, page, perPage, pages: 1, hasMore: false, items: [] })
        : selection ? competitionChallenges(group ?? selection, args, exec, token) : client.listChallenges({
          search: args.search, discipline: args.discipline, origin: args.origin, season: args.season,
          sort: args.sort, page: args.page, perPage: args.per_page,
        }, reqOptions),
      schedulesRead,
    ]);
    const facets = firstPage ? await settleWithin(facetsRead, FACETS_WAIT_MS) : undefined;
    exec.signal?.throwIfAborted();
    if (challenges?.ok === false) return challenges;
    // The workbench opens these in the system browser; webBase also serves tasks recorded without webUrl.
    const items = Array.isArray(challenges?.items)
      ? challenges.items.map((item) => (item && typeof item === 'object' && item.id !== undefined && item.id !== null
        ? { ...item, webUrl: publicChallengeUrl(client.baseUrl, item.id) } : item))
      : challenges?.items;
    // Every page of one period carries that period's counts, so a later page still says how large the period is.
    const periodCounts = args.period !== undefined ? { periodCounts: selectionCounts(selection) } : {};
    if (!firstPage) {
      const matchedOverview = overviewCompetition
        ? projectCompetitionTable(client.baseUrl, { seasons: competitions?.items, now, publishedSchedules })
          .find((item) => item.id === args.competition && item.kind === 'overview')
        : undefined;
      return { ok: true, webBase: challengeWebBase(client.baseUrl),
        ...(matchedOverview ? { overviewOnly: true, competition: matchedOverview } : {}),
        challenges: { ...challenges, items }, ...periodCounts };
    }
    // Built-in competitions merged with the API seasons they do not represent and unknown overview cards; status is computed now.
    const competitionTable = projectCompetitionTable(client.baseUrl, { seasons: competitions?.items, now, publishedSchedules,
      ...(selectedGrouping ? { challengeGroups: { [competition.id]: selectedGrouping } } : {}) });
    const matchedOverview = overviewCompetition
      ? competitionTable.find((item) => item.id === args.competition && item.kind === 'overview')
      : undefined;
    const membership = args.includeMembership ? projectMembership(competition, selectedSchedule, selectedGrouping) : undefined;
    return { ok: true, webBase: challengeWebBase(client.baseUrl), ...(seasonsUnavailable ? { seasonsUnavailable: true } : { competitions }),
      competitionTable, ...(matchedOverview ? { overviewOnly: true, competition: matchedOverview } : {}),
      ...(membership ? { membership } : {}), ...(facets ? { disciplineFacets: facets } : {}), challenges: { ...challenges, items }, ...periodCounts };
  }

  async function catalog(args, exec = {}) {
    const competition = findCompetition(args.competition);
    const overviewCompetition = isOverviewCompetitionId(args.competition);
    if (args.competition !== undefined && !competition && !overviewCompetition) return fail('未知的比赛。请从比赛选择器中选择。');
    if (args.atlasPreview === true) {
      if (args.period !== undefined) {
        return fail('atlasPreview does not accept period.', 'invalid_argument', 'atlasPreview_does_not_accept_period');
      }
      if (args.group !== undefined) {
        return fail('atlasPreview does not accept group.', 'invalid_argument', 'atlasPreview_does_not_accept_group');
      }
    }
    if (args.period !== undefined) {
      if (!competition && !overviewCompetition) return fail('指定 period 时必须选择比赛。');
      if (overviewCompetition) return fail('Competition has no periods.', 'invalid_argument', 'competition_has_no_periods');
      if (!competition?.periods) return fail('所选比赛没有分期，不能指定 period。');
    }
    // A competition with periods groups inside one period; one without periods can carry its own groups.
    const groupsWithoutPeriod = args.group !== undefined && args.period === undefined;
    if (groupsWithoutPeriod && !GROUPED_COMPETITION_IDS.includes(competition?.id)) {
      if (overviewCompetition) return fail('Competition has no official groups.', 'invalid_argument', 'competition_has_no_groups');
      return fail(competition && !competition.periods ? '所选比赛没有官方分类，不能指定 group。' : '指定 group 时必须选择分期。');
    }
    if (!readCache) {
      return fetchCatalogUncached(args, exec, competition);
    }
    exec.signal?.throwIfAborted();
    const { token, visibility, scopeHash } = await catalogCacheScope(client);
    exec.signal?.throwIfAborted();
    try {
      const outcome = await readCache.read(
        {
          namespace: 'catalog-list',
          key: normalizedCatalogKey(args),
          baseUrl: client.baseUrl,
          visibility,
          scopeHash,
          persist: visibility === 'public',
          validate: (value) => Boolean(value && typeof value === 'object' && value.ok === true),
        },
        async () => {
          const result = await fetchCatalogUncached(args, {}, competition, { token, scopeHash });
          if (result?.ok === false) {
            const error = new Error('uncacheable catalog failure');
            error[UNCACHEABLE_RESULT] = result;
            throw error;
          }
          return result;
        },
        {
          freshMs: listFreshMs,
          staleMs: listStaleMs,
          staleIfErrorMs: listStaleIfErrorMs,
          refresh: args.refresh === true,
          signal: exec.signal,
        },
      );
      return outcome.value;
    } catch (error) {
      if (error && Object.hasOwn(error, UNCACHEABLE_RESULT)) return error[UNCACHEABLE_RESULT];
      throw error;
    }
  }

  // The catalog's challenge detail drawer. Read-only and session-free: it neither reads nor writes any
  // conversation and runs no command. Only the fields the drawer shows cross the wire.
  async function fetchChallengeUncached(challengeId, exec, token) {
    const reqOptions = token !== undefined ? { signal: exec.signal, token } : { signal: exec.signal };
    const detail = await client.getChallenge(challengeId, reqOptions);
    const text = (value) => (typeof value === 'string' && value ? value : undefined);
    const gated = detail.contentGated === true;
    const chars = gated || typeof detail.content !== 'string' ? [] : Array.from(detail.content);
    const truncated = chars.length > CHALLENGE_CONTENT_MAX;
    return compact({
      ok: true, id: detail.id, title: text(detail.title), titleZh: text(detail.titleZh), discipline: text(detail.discipline),
      origin: text(detail.origin), difficulty: Number.isFinite(detail.difficulty) ? detail.difficulty : undefined,
      status: text(detail.status), startsAt: text(detail.startsAt), endsAt: text(detail.endsAt), deadline: text(detail.deadline),
      attempts: Number.isFinite(detail.attempts) ? detail.attempts : undefined,
      // Deduplicated: the drawer keys its tag list by tag text.
      tags: Array.isArray(detail.tags) ? [...new Set(detail.tags.filter((tag) => typeof tag === 'string' && tag))] : [],
      resources: (Array.isArray(detail.resources) ? detail.resources : []).filter((item) => item && typeof item === 'object').map((item) => ({
        name: text(item.name), kind: text(item.kind), description: text(item.description), role: text(item.role), source: text(item.source),
      })),
      roundEndAt: detail.roundEndAt,
      contentGated: gated,
      content: truncated ? chars.slice(0, CHALLENGE_CONTENT_MAX).join('') : chars.join(''),
      truncated,
      // The cap travels with the result, so the drawer's truncation note never hardcodes the number.
      contentLimit: CHALLENGE_CONTENT_MAX,
      webUrl: publicChallengeUrl(client.baseUrl, detail.id || challengeId),
    });
  }

  async function challenge(challengeId, exec = {}) {
    if (!readCache) {
      return fetchChallengeUncached(challengeId, exec);
    }
    exec.signal?.throwIfAborted();
    const { token, visibility, scopeHash } = await catalogCacheScope(client);
    exec.signal?.throwIfAborted();
    try {
      const outcome = await readCache.read(
        {
          namespace: 'catalog-challenge',
          key: String(challengeId).trim(),
          baseUrl: client.baseUrl,
          visibility,
          scopeHash,
          persist: visibility === 'public',
          validate: (value) => Boolean(value && typeof value === 'object' && value.ok === true && value.contentGated !== true),
        },
        async () => {
          const result = await fetchChallengeUncached(challengeId, {}, token);
          if (result?.contentGated === true) {
            const error = new Error('uncacheable gated challenge');
            error[UNCACHEABLE_RESULT] = result;
            throw error;
          }
          return result;
        },
        {
          freshMs: detailFreshMs,
          staleMs: detailStaleMs,
          staleIfErrorMs: detailStaleIfErrorMs,
          refresh: exec.refresh === true,
          signal: exec.signal,
        },
      );
      return outcome.value;
    } catch (error) {
      if (error && Object.hasOwn(error, UNCACHEABLE_RESULT)) return error[UNCACHEABLE_RESULT];
      throw error;
    }
  }

  return { catalog, challenge, atlasSchedules };
}
