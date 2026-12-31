import { challengeStartTime, firstValidLifecycleTimestamp } from '../task/evidence.js';
import { validZonedTimestamp } from '../timestamp.js';
import { seasonSlug } from './competitions.js';
import {
  booleanOrUndefined, cleanString, compactObject, finiteNumber, plainObject, PlaygroundApiError, positiveInteger,
} from './shared.js';

// The most rows one challenge list page returns, on the platform list and on a built-in contest list alike.
export const CHALLENGE_PAGE_SIZE_MAX = 50;
// Pages of CHALLENGE_PAGE_SIZE_MAX that one grouping read of /challenges takes before it reports the
// filter incompletely read.
const CHALLENGE_LIST_MAX_PAGES = 6;
// `origin` values of /challenges that select something, and its two sorts (any other sort is a 400).
export const CHALLENGE_ORIGINS = ['community', 'benchmark', 'hackathon', 'arena'];
export const CHALLENGE_SORTS = ['newest', 'attempts'];

function normalizeCard(raw) {
  if (raw === null || typeof raw !== 'object') {
    throw new PlaygroundApiError('challenge list contained a non-object item', { code: 'invalid_response' });
  }
  const title = cleanString(raw.title) || cleanString(raw.title_zh) || cleanString(raw.id);
  return compactObject({
    id: cleanString(raw.id),
    title,
    titleZh: cleanString(raw.title_zh) && cleanString(raw.title_zh) !== title ? cleanString(raw.title_zh) : undefined,
    discipline: cleanString(raw.disc) || undefined,
    difficulty: finiteNumber(raw.difficulty),
    attempts: finiteNumber(raw.attempts),
    origin: cleanString(raw.origin) || undefined,
    status: cleanString(raw.status) || undefined,
    startsAt: challengeStartTime(raw),
    endsAt: firstValidLifecycleTimestamp(raw.endsAt, raw.endAt, raw.ends_at, raw.end_at),
    deadline: firstValidLifecycleTimestamp(raw.deadline, raw.deadlineAt, raw.deadline_at),
    tags: Array.isArray(raw.tags) && raw.tags.length > 0
      ? raw.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name)).filter(Boolean)
      : undefined,
    hasContent: raw.hasContent === true ? true : undefined,
  });
}

function normalizeResource(raw) {
  if (raw === null || typeof raw !== 'object') return undefined;
  return compactObject({
    name: cleanString(raw.name) || cleanString(raw.dataset_id) || undefined,
    kind: cleanString(raw.kind) || cleanString(raw.type) || undefined,
    description: cleanString(raw.description) || undefined,
    role: cleanString(raw.role) || undefined,
    source: cleanString(raw.source) || undefined,
  });
}

function normalizeChallengeDetail(raw) {
  const card = normalizeCard(raw);
  const content = typeof raw.content === 'string' ? raw.content : '';
  const resources = Array.isArray(raw.resources)
    ? raw.resources.map(normalizeResource).filter((entry) => entry && (entry.name || entry.description))
    : [];
  return {
    ...card,
    content,
    roundEndAt: validZonedTimestamp(raw.roundEndAt),
    contentGated: booleanOrUndefined(raw.contentGated),
    resources,
    reviewStatus: cleanString(raw.reviewStatus) || undefined,
    ...(typeof raw.visibility === 'string' && { visibility: raw.visibility }),
    submittedBy: cleanString(raw.submittedBy) || undefined,
    armiId: cleanString(raw.armiId) || undefined,
    // The website's "用智能体打开" inputs (#67): the challenge's own agent prompt and its season.
    agentPrompt: typeof raw.agentPrompt === 'string' && raw.agentPrompt.trim() ? raw.agentPrompt : undefined,
    hackathonSeasonId: Number.isInteger(raw.hackathonSeasonId) && raw.hackathonSeasonId > 0 ? raw.hackathonSeasonId : undefined,
  };
}

// The season a challenge row names, as the slug the list filter takes. The platform writes the number
// (`"season": 2` for `s2`), and leaves it out for a challenge that belongs to no season.
function rowSeasonSlug(hackathon) {
  const value = plainObject(hackathon) ? hackathon.season : undefined;
  if (typeof value === 'number') return Number.isInteger(value) ? `s${value}` : undefined;
  const text = cleanString(value).toLowerCase();
  if (!text) return undefined;
  return /^\d+$/.test(text) ? `s${text}` : text;
}

// One scoring round of a hackathon season. A round without a positive `seq` or without a challenge id list
// is dropped: the grouping it would describe cannot be queried.
function normalizeSeasonRound(raw) {
  if (!plainObject(raw) || !Number.isInteger(raw.seq) || raw.seq <= 0 || !Array.isArray(raw.challengeIds)) return undefined;
  const challengeIds = raw.challengeIds.filter((id) => typeof id === 'string' && id.length > 0);
  return compactObject({
    seq: raw.seq,
    phase: cleanString(raw.phase) || undefined,
    startAt: cleanString(raw.startAt) || undefined,
    endAt: cleanString(raw.endAt) || undefined,
    challengeCount: finiteNumber(raw.challengeCount) ?? challengeIds.length,
    challengeIds,
  });
}

export function createChallengeMethods(request) {
  /**
   * Every challenge one `/challenges` filter selects, with `row` applied to each item in list order and the
   * items it returns nothing for left out: `{ rows }`.
   *
   * The read is anonymous: an official grouping is public, and a read that carried the signed-in token could
   * answer one account the challenges of another, which the shared grouping cache would then hand to
   * everyone. A filter that holds more than CHALLENGE_LIST_MAX_PAGES pages, and a page that returns nothing
   * while the list still says `has_more`, both fail with `incomplete_list`: the rows describe fewer
   * challenges than the filter does, and a grouping built from them would miscount. The caller keeps the
   * last grouping it read instead of publishing a short one.
   */
  async function collectChallengeRows(query, row, options) {
    const rows = [];
    for (let page = 1; page <= CHALLENGE_LIST_MAX_PAGES; page += 1) {
      const body = await request('/challenges', {
        query: { ...query, page, per_page: CHALLENGE_PAGE_SIZE_MAX }, signal: options.signal, token: '',
      });
      if (!Array.isArray(body?.items)) {
        throw new PlaygroundApiError('challenge list response has no items array', { code: 'invalid_response' });
      }
      for (const item of body.items) {
        const value = plainObject(item) ? row(item) : undefined;
        if (value) rows.push(value);
      }
      if (body.has_more !== true) return { rows };
      if (body.items.length === 0) break;
    }
    throw new PlaygroundApiError('the challenge list filter could not be read completely', { code: 'incomplete_list' });
  }

  return {
    async listChallenges(params = {}, options = {}) {
      const page = positiveInteger(params.page, 1);
      const perPage = positiveInteger(params.perPage ?? params.per_page, 10, { min: 1, max: CHALLENGE_PAGE_SIZE_MAX });
      const sort = cleanString(params.sort) || 'newest';
      if (sort !== 'newest' && sort !== 'attempts') {
        throw new PlaygroundApiError(`unsupported sort "${sort}"; use newest or attempts`, { code: 'invalid_argument' });
      }
      const query = compactObject({
        search: cleanString(params.search),
        disc: cleanString(params.discipline ?? params.disc),
        origin: cleanString(params.origin),
        season: cleanString(params.season),
        tag: cleanString(params.tag),
        sort,
        page,
        per_page: perPage,
      });

      const body = await request('/challenges', { query, signal: options.signal, token: options.token });
      if (!Array.isArray(body?.items)) {
        throw new PlaygroundApiError('challenge list response has no items array', { code: 'invalid_response' });
      }
      const items = body.items.map(normalizeCard).filter((item) => item.id);
      return {
        total: Number.isFinite(Number(body.total)) ? Number(body.total) : items.length,
        page: Number.isFinite(Number(body.page)) ? Number(body.page) : page,
        perPage: Number.isFinite(Number(body.per_page)) ? Number(body.per_page) : perPage,
        pages: Number.isFinite(Number(body.pages)) ? Number(body.pages) : 1,
        hasMore: body.has_more === true,
        items,
      };
    },

    /**
     * The scoring rounds of one hackathon season as the platform numbers them:
     * `{ currentSeq?, rounds: [{ seq, phase?, startAt?, endAt?, challengeCount, challengeIds }] }`.
     *
     * The rounds keep the order the endpoint returns them in, which is the order of their time windows
     * (`s4` answers `seq` 1 to 7 with rising `startAt`, read 2026-11-24); the plugin does not renumber or
     * reorder them by `seq`. Each round's `challengeIds` keep the official order of that round as well.
     * `GET /api/challenges` ignores a round filter (checked 2026-11-24), so a round is read by its own
     * challenge ids. The read is anonymous: the rounds are public, and a shared grouping must not depend on
     * who is signed in.
     */
    async getSeasonRounds(season, options = {}) {
      const slug = seasonSlug(season);
      const body = await request(`/hackathon/seasons/by-slug/${slug}/rounds`, { signal: options.signal, token: '' });
      if (!Array.isArray(body?.rounds)) {
        throw new PlaygroundApiError('season rounds response has no rounds array', { code: 'invalid_response' });
      }
      return compactObject({ currentSeq: finiteNumber(body.currentSeq),
        rounds: body.rounds.map(normalizeSeasonRound).filter(Boolean) });
    },

    /**
     * The hackathon track of every challenge of one season, in list order: `{ rows: [{ id, track, trackZh? }] }`.
     * `GET /api/challenges` ignores a track filter (checked 2026-11-24), so tracks are grouped from this
     * read. A challenge without a track is left out, and a row that names another season fails the read with
     * `invalid_response` instead of grouping that season's challenges under this one.
     */
    async listSeasonTracks(season, options = {}) {
      const slug = seasonSlug(season);
      return collectChallengeRows({ season: slug }, (item) => {
        // An unknown `season` leaves `GET /api/challenges` unfiltered (checked 2026-11-24), so a row of
        // another season means the filter was ignored and these rows describe a season nobody asked for.
        const rowSeason = rowSeasonSlug(item.hackathon);
        if (rowSeason !== undefined && rowSeason !== slug.toLowerCase()) {
          throw new PlaygroundApiError(`the challenge list ignored the season filter "${slug}" and answered ${rowSeason}`, { code: 'invalid_response' });
        }
        const id = cleanString(item.id);
        const track = plainObject(item.hackathon) ? cleanString(item.hackathon.track) : '';
        if (!id || !track) return undefined;
        return compactObject({ id, track, trackZh: cleanString(item.hackathon.trackZh) || undefined });
      }, options);
    },

    /**
     * The tags of every challenge one tag selects, in list order: `{ rows: [{ id, tags }] }`.
     * A contest the website selects by its own tag groups those challenges by the other tags they carry,
     * so the group holds challenge ids of this contest only: a challenge outside it cannot join a group by
     * carrying the same tag. A row that does not carry the requested tag fails the read with
     * `invalid_response`: the filter was ignored, and grouping the answer would mix in other contests.
     */
    async listTaggedChallengeTags(tag, options = {}) {
      const value = cleanString(tag);
      if (!value) throw new PlaygroundApiError('tag must be a non-empty string', { code: 'invalid_argument' });
      return collectChallengeRows({ tag: value }, (item) => {
        const id = cleanString(item.id);
        if (!id) return undefined;
        const tags = Array.isArray(item.tags)
          ? item.tags.map((entry) => (typeof entry === 'string' ? cleanString(entry) : cleanString(entry?.name))).filter(Boolean)
          : [];
        // A row without the requested tag means the filter was ignored, which would let a challenge outside
        // the contest join one of its groups by carrying the same other tag.
        if (!tags.includes(value)) {
          throw new PlaygroundApiError(`the challenge list ignored the tag filter "${value}"`, { code: 'invalid_response' });
        }
        return { id, tags };
      }, options);
    },

    /**
     * Challenge counts per discipline key:
     * `{ total, unclassified, disciplines: { key: count }, formalDisciplines?: { key: count } }`.
     * The platform answers `{ attempts, disciplines, formalDisciplines, subDisciplines, total, unclassified }`.
     * `disciplines` holds every `disc` value the list accepts; `formalDisciplines` is the platform's curated
     * set of broad fields, kept when it is an object. Keys longer than 100 characters and counts that are
     * not positive integers are dropped.
     */
    async getChallengeFacets(options = {}) {
      const body = await request('/challenges/facets', { signal: options.signal, token: options.token });
      if (!plainObject(body) || !plainObject(body.disciplines)) {
        throw new PlaygroundApiError('challenge facets response has no disciplines object', { code: 'invalid_response' });
      }
      const counts = (source) => {
        const kept = {};
        for (const [key, count] of Object.entries(source)) {
          const name = key.trim();
          if (name.length === 0 || name.length > 100 || !Number.isInteger(count) || count <= 0) continue;
          kept[name] = count;
        }
        return kept;
      };
      return compactObject({ total: finiteNumber(body.total), attempts: finiteNumber(body.attempts), unclassified: finiteNumber(body.unclassified), disciplines: counts(body.disciplines),
        formalDisciplines: plainObject(body.formalDisciplines) ? counts(body.formalDisciplines) : undefined });
    },

    // The author list exposes sourceQuestionId only when the caller may see it.
    // A missing field, ambiguous match or incomplete response cannot identify a challenge.
    async findAuthoredChallenge(sourceQuestionId, { token, signal }) {
      let match;
      for (let page = 1; ; page++) {
        const body = await request('/users/me/challenges', { token, signal, requiresAuth: true, query: { page, per_page: 200 } });
        if (!Array.isArray(body?.items) || body.page !== page || typeof body.hasMore !== 'boolean') return;
        for (const item of body.items) {
          if (item?.sourceQuestionId !== sourceQuestionId) continue;
          const id = cleanString(item.id);
          if (!id || (match && match !== id)) return;
          match = id;
        }
        if (!body.hasMore) return match;
        if (!body.items.length) return;
      }
    },

    async getChallenge(id, options = {}) {
      const challengeId = cleanString(id);
      if (challengeId.length === 0) {
        throw new PlaygroundApiError('challenge id must not be empty', { code: 'invalid_argument' });
      }
      const body = await request(`/challenges/${encodeURIComponent(challengeId)}`, { signal: options.signal, token: options.token });
      if (body === null || typeof body !== 'object') {
        throw new PlaygroundApiError('challenge detail response is not an object', { code: 'invalid_response' });
      }
      return normalizeChallengeDetail(body);
    },
  };
}
