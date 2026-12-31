import { cleanString, compactObject, finiteNumber, plainObject, PlaygroundApiError, positiveInteger } from './shared.js';

export const COMPETITION_STATUSES = ['draft', 'active', 'ended', 'archived'];

function normalizeCompetition(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
    || !Number.isInteger(raw.id) || raw.id <= 0 || !cleanString(raw.slug)) {
    throw new PlaygroundApiError('competition response must contain an integer id and slug', { code: 'invalid_response' });
  }
  return compactObject({
    id: raw.id,
    slug: raw.slug,
    name: cleanString(raw.nameEn) || cleanString(raw.nameZh) || raw.slug,
    nameZh: cleanString(raw.nameZh) || undefined,
    seasonLabel: cleanString(raw.seasonLabelZh) || cleanString(raw.seasonLabelEn) || undefined,
    status: cleanString(raw.status) || undefined,
    startAt: cleanString(raw.startAt) || undefined,
    endAt: cleanString(raw.endAt) || undefined,
    visibility: cleanString(raw.visibility) || undefined,
    completionThreshold: finiteNumber(raw.completionThreshold),
    challengeIds: Array.isArray(raw.challengeIds)
      ? raw.challengeIds.filter((id) => typeof id === 'string' && id.length > 0)
      : undefined,
  });
}

const SEASON_SLUG = /^[A-Za-z0-9_-]{1,40}$/;

export function seasonSlug(value) {
  const slug = cleanString(value);
  if (!SEASON_SLUG.test(slug)) throw new PlaygroundApiError('season slug must be a plain word', { code: 'invalid_argument' });
  return slug;
}

export function createCompetitionMethods({ request, apiBase, defaultTimeoutMs, readText }, readCache) {
  let competitionSchedulesReader;

  return {
    async noticeSeasons({ signal }) {
      const rows = await request('/hackathon/seasons', { token: '', signal });
      if (!Array.isArray(rows) || rows.some((row) => !plainObject(row) || !cleanString(row.slug)
        || (row.rounds != null && (!Array.isArray(row.rounds) || row.rounds.some((round) => !Number.isSafeInteger(round?.seq) || round.seq < 1))))) {
        throw new PlaygroundApiError('Invalid competition notice seasons', { code: 'invalid_response' });
      }
      return rows;
    },
    async noticeHub({ signal }) {
      const rows = await request('/contests', { token: '', signal });
      if (!Array.isArray(rows) || rows.some((row) => !plainObject(row) || !SEASON_SLUG.test(row.slug ?? '') || typeof row.hasPage !== 'boolean')) {
        throw new PlaygroundApiError('Invalid competition hub', { code: 'invalid_response' });
      }
      return rows;
    },
    async getCompetitionSchedules(options) {
      options?.signal?.throwIfAborted();
      if (!competitionSchedulesReader) {
        const { createCompetitionSchedulesReader } = await import('../competition-schedules.js');
        competitionSchedulesReader ??= createCompetitionSchedulesReader({
          baseUrl: apiBase,
          timeoutMs: defaultTimeoutMs,
          readCache,
          readText,
        });
      }
      options?.signal?.throwIfAborted();
      return competitionSchedulesReader.read(options);
    },

    async getPublicParticipation({ signal } = {}) {
      const body = await request('/stats/participation', { token: '', signal });
      return body?.total;
    },

    async getPublicDiscussionCount({ signal } = {}) {
      const body = await request('/topics', { token: '', signal });
      return Array.isArray(body?.topics) ? body.topics.length : undefined;
    },

    async getPublicFeed({ signal } = {}) {
      const body = await request('/feed', { token: '', signal });
      if (!Array.isArray(body)) return undefined;
      return body.filter((item) => typeof item?.text === 'string' && item.text.trim())
        .slice(0, 8).map((item) => ({ text: item.text, time: cleanString(item.time) || undefined }));
    },

    async listCompetitions(params = {}, options = {}) {
      const status = cleanString(params.status);
      if (status && !COMPETITION_STATUSES.includes(status)) {
        throw new PlaygroundApiError(`unsupported competition status "${status}"`, { code: 'invalid_argument' });
      }
      const body = await request('/hackathon/seasons', { signal: options.signal, token: options.token });
      if (!Array.isArray(body)) {
        throw new PlaygroundApiError('competition list response is not an array', { code: 'invalid_response' });
      }
      const items = body.map(normalizeCompetition).filter((item) => !status || item.status === status);
      return { total: items.length, items };
    },

    async getCompetition(competitionId, options = {}) {
      const id = positiveInteger(competitionId, undefined);
      if (id === undefined) throw new PlaygroundApiError('competition_id is required', { code: 'invalid_argument' });
      return normalizeCompetition(await request(`/hackathon/seasons/${id}`, { signal: options.signal }));
    },
  };
}
