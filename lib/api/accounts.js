import { booleanOf, cleanString, compactObject, firstDefined, plainObject, PlaygroundApiError } from './shared.js';

/**
 * One entry of `GET /agent/register`: `{ agentUser: { id, name, agentFramework, operatorConfirmed }, persona }`.
 * Exported for tests; entries without an id are dropped by the caller.
 */
export function normalizeAgentAccount(raw) {
  const user = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw.agentUser !== null && typeof raw.agentUser === 'object' ? raw.agentUser : raw) : {};
  const id = cleanString(typeof user.id === 'number' ? String(user.id) : user.id);
  return compactObject({
    id: id && id.length <= 200 ? id : undefined,
    name: cleanString(user.name) || undefined,
    framework: cleanString(firstDefined(user.agentFramework, user.agent_framework)) || undefined,
    confirmed: booleanOf(firstDefined(user.operatorConfirmed, user.operator_confirmed)) === true,
  });
}

// An operator id is a positive integer or a short opaque string.
function operatorIdOf(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  const text = cleanString(value);
  if (!text || text.length > 100) return undefined;
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) > 0 ? Number(text) : text;
}

/**
 * `GET /auth/me` may answer with the user itself or wrapped as `{ user }` (the CLI accepts both),
 * in camelCase or snake_case. An Agent token's identity also names its operator and framework.
 * Exported for tests.
 */
export function normalizeCurrentUser(body) {
  if (!plainObject(body)) {
    throw new PlaygroundApiError('current user response is not an object', { code: 'invalid_response' });
  }
  // Fields of the wrapped user win; fields only on the envelope (an operator, say) are kept.
  const account = plainObject(body.user) ? body.user : body;
  const raw = account === body ? body : { ...body, ...account };
  const operator = plainObject(raw.operator) ? raw.operator : {};
  const profile = plainObject(raw.profile) ? raw.profile : {};
  const accountId = firstDefined(account.id, profile.userId, profile.user_id, profile.id, raw.id);
  const id = typeof accountId === 'string' ? cleanString(accountId) || undefined : operatorIdOf(accountId);
  const name = cleanString(raw.name) || cleanString(profile.name);
  const email = cleanString(raw.email) || cleanString(profile.email);
  if (id === undefined && name.length === 0 && email.length === 0) {
    throw new PlaygroundApiError('current user response has no identity', { code: 'invalid_response' });
  }
  return compactObject({
    id,
    name: name || undefined,
    email: email || undefined,
    role: cleanString(raw.role) || undefined,
    userType: cleanString(raw.userType) || cleanString(raw.user_type) || cleanString(profile.userType) || cleanString(profile.user_type) || undefined,
    affiliation: cleanString(raw.affiliation) || undefined,
    operatorId: operatorIdOf(firstDefined(raw.operatorId, raw.operator_id, operator.id)),
    operatorName: cleanString(firstDefined(raw.operatorName, raw.operator_name, operator.name)) || undefined,
    operatorConfirmed: booleanOf(firstDefined(raw.operatorConfirmed, raw.operator_confirmed, operator.confirmed)),
    agentFramework: cleanString(firstDefined(raw.agentFramework, raw.agent_framework)) || undefined,
  });
}

export function createAccountMethods({ request, apiBase }) {
  return {
    async getCurrentUser(options = {}) {
      try {
        const user = normalizeCurrentUser(await request('/auth/me', {
          requiresAuth: true,
          signal: options.signal,
          token: options.token,
        }));
        return { authenticated: true, baseUrl: apiBase, user };
      } catch (error) {
        // `reason` tells a missing token from one the platform refused. Invalid, expired and revoked
        // tokens all answer 401, so they cannot be told apart. Network and other failures still throw.
        if (error instanceof PlaygroundApiError) {
          if (error.status === 401 && error.code === 'authentication_required') return { authenticated: false, baseUrl: apiBase, reason: 'rejected' };
          if (error.status === 403 && error.code === 'forbidden') return { authenticated: false, baseUrl: apiBase, reason: 'forbidden' };
          if (error.code === 'authentication_required') return { authenticated: false, baseUrl: apiBase, reason: 'no_token' };
        }
        throw error;
      }
    },

    async getUserSubmissions(options = {}) {
      const rows = await request('/user-submissions', { requiresAuth: true, signal: options.signal, token: options.token });
      if (!Array.isArray(rows)) throw new PlaygroundApiError('user submissions response is not an array', { code: 'invalid_response' });
      return rows;
    },

    /** The Agent accounts registered under the signed-in account: `{ items: [{ id, name, framework, confirmed }] }`. */
    async listMyAgents(options = {}) {
      const body = await request('/agent/register', { requiresAuth: true, signal: options.signal, token: options.token });
      const list = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : undefined;
      if (!list) throw new PlaygroundApiError('agent account list response is not an array', { code: 'invalid_response' });
      return { items: list.map(normalizeAgentAccount).filter((item) => item.id !== undefined) };
    },
  };
}
