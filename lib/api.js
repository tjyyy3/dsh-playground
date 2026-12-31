/**
 * Client for the Playground competition API.
 *
 * Read endpoints (no token required for public challenges):
 *   GET /challenges                        list challenges
 *   GET /challenges/facets                 challenge counts per discipline
 *   GET /challenges/{id}                   one challenge with markdown content
 *   GET /challenges/{id}/attempts          submissions for one challenge
 *   GET /attempts/{id}                     one submission with score and scorecard
 *
 * Uses the Harness runtime's global fetch.
 */

import { createAccountMethods } from './api/accounts.js';
import { createAttemptMethods } from './api/attempts.js';
import { createChallengeMethods } from './api/challenges.js';
import { createCompetitionMethods } from './api/competitions.js';
import { createTransport, DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS, readManifestVersion } from './api/transport.js';

export { challengeLifecycleState } from './task/evidence.js';
export { normalizeAgentAccount, normalizeCurrentUser } from './api/accounts.js';
export { ATTEMPT_SORTS, DECLARABLE_OUTCOMES, normalizeAttempt } from './api/attempts.js';
export { CHALLENGE_ORIGINS, CHALLENGE_PAGE_SIZE_MAX, CHALLENGE_SORTS } from './api/challenges.js';
export { COMPETITION_STATUSES } from './api/competitions.js';
export { cleanString, PlaygroundApiError } from './api/shared.js';
export {
  buildUserAgent, DEFAULT_BASE_URL, DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS,
  normalizeApiBase, PLUGIN_REPOSITORY_URL, readBoundedResponse, readManifestVersion,
} from './api/transport.js';

/**
 * Create a client bound to one API root. `fetchImpl` and `resolveToken` are
 * injectable for tests and for the Host credential seam.
 *
 * `resolveToken` is called before every request: the Harness resolves
 * credentials per operation so a changed token reaches the next call without a
 * restart. Its non-empty result wins over the static `token` option.
 * `maxResponseBytes` bounds each decoded response body before JSON parsing.
 * `fetchImpl` must return a Response with a readable `body` stream; a text()-only stub decodes as an empty body.
 *
 * Methods that accept a string `token` option skip the credential lookup, so a
 * caller can use the same token from `currentToken()` for related reads.
 */
export function createPlaygroundClient({
  baseUrl,
  token,
  resolveToken,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  fetchImpl,
  now,
  readCache,
  readVersion = readManifestVersion,
} = {}) {
  const transport = createTransport({ baseUrl, token, resolveToken, timeoutMs, maxResponseBytes, fetchImpl, readVersion });
  const { apiBase, currentToken, request } = transport;
  const competitions = createCompetitionMethods(transport, readCache);
  const accounts = createAccountMethods(transport);

  return {
    baseUrl: apiBase,
    ...(readCache ? { readCache } : {}),

    /** The token the next request would use ('' when there is none). Never logged or returned to tools. */
    currentToken,

    noticeSeasons: competitions.noticeSeasons,
    noticeHub: competitions.noticeHub,
    getCompetitionSchedules: competitions.getCompetitionSchedules,
    getPublicParticipation: competitions.getPublicParticipation,
    getPublicDiscussionCount: competitions.getPublicDiscussionCount,
    getPublicFeed: competitions.getPublicFeed,
    listCompetitions: competitions.listCompetitions,
    getCurrentUser: accounts.getCurrentUser,
    getCompetition: competitions.getCompetition,
    getUserSubmissions: accounts.getUserSubmissions,
    listMyAgents: accounts.listMyAgents,
    ...createChallengeMethods(request),
    ...createAttemptMethods(request, now),
  };
}
