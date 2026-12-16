import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { oneLine } from '../text.js';

export const controllerKey = 'playgroundController';
export const controllerNoticesKey = 'playgroundControllerNotices';
export const observedKey = 'playgroundObserved';
export const OBSERVED_CHALLENGE_LIMIT = 20;
const markerSchema = z.strictObject({ workspaceId: z.string().min(1), sessionId: z.string().min(1) });
const stateSchema = markerSchema.nullable();
export const challengeIdSchema = z.string().trim().min(1).max(200);
export const collaborationLine = (max) => z.string().trim().max(max).regex(/^[^\r\n\v\f\u0085\u2028\u2029]*$/);
export const childIdSchema = z.string().min(1).max(200);
export const collaborationSchema = z.strictObject({
  goal: collaborationLine(160).optional(),
  role: z.enum(['plan', 'solve', 'review']).optional(),
  dependsOn: z.array(childIdSchema).max(16).optional(),
  reviews: z.array(z.strictObject({ childId: childIdSchema, verdict: collaborationLine(80).optional() })).max(16).optional(),
  statusLine: collaborationLine(140).optional(),
});
const challengeSchema = z.strictObject({ baseUrl: z.string().trim().min(1).max(2000), id: challengeIdSchema,
  title: z.string().trim().max(500).optional(), titleZh: z.string().trim().max(500).optional(), collaboration: collaborationSchema.optional() });
export const taskChallengesSchema = z.record(z.string(), challengeSchema);
export const controllerAssociationLimit = 100;
const associationSchema = markerSchema.extend({ childId: childIdSchema, challenge: challengeSchema, supersedes: challengeIdSchema.optional() });
export const controllerViewSchema = markerSchema.extend({ taskChallenges: taskChallengesSchema.optional() }).nullable();
const projectionStateSchema = z.object({ sessionId: z.string(), inheritedEventCount: z.number(), marker: stateSchema, taskChallenges: taskChallengesSchema.optional() });

function setAssociation(state, childId, challenge) {
  if (isDeepStrictEqual(state.taskChallenges?.[childId], challenge)) return state;
  return { ...state, taskChallenges: Object.fromEntries(Object.entries({ ...state.taskChallenges, [childId]: challenge }).slice(-controllerAssociationLimit)) };
}

function applyControllerEvent(state, event, allAssociations) {
  if (event.seq < state.inheritedEventCount) return state;
  if (event.type === 'tool/result') {
    const association = associationSchema.safeParse(event.data.meta?.playgroundControllerAssociation);
    if (!association.success || !state.marker || association.data.sessionId !== state.sessionId || association.data.workspaceId !== state.marker.workspaceId) return state;
    const { childId, challenge, supersedes } = association.data;
    const previous = state.taskChallenges?.[childId];
    if (supersedes !== undefined ? previous?.id !== supersedes
      : previous && (previous.id !== challenge.id || previous.baseUrl !== challenge.baseUrl)) return state;
    const sameChallenge = previous?.id === challenge.id && previous.baseUrl === challenge.baseUrl;
    const collaboration = { ...(sameChallenge && previous.collaboration), ...challenge.collaboration };
    const next = sameChallenge ? { ...(supersedes === undefined ? previous : challenge),
      ...(Object.keys(collaboration).length && { collaboration }) } : challenge;
    if (allAssociations) {
      const recovered = allAssociations.get(childId);
      const sameRecovered = recovered?.id === challenge.id && recovered.baseUrl === challenge.baseUrl;
      const recoveredCollaboration = { ...(sameRecovered && recovered.collaboration), ...challenge.collaboration };
      allAssociations.set(childId, sameRecovered
        ? { ...next, ...(Object.keys(recoveredCollaboration).length && { collaboration: recoveredCollaboration }) } : next);
    }
    return setAssociation(state, childId, next);
  }
  if (state.marker && event.type === 'command/done' && event.data.kind === 'success'
    && event.data.text?.startsWith('{"playgroundControllerAssociation":')) {
    let association;
    try { association = associationSchema.safeParse(JSON.parse(event.data.text).playgroundControllerAssociation); }
    catch { return state; }
    if (!association.success || association.data.sessionId !== state.sessionId || association.data.workspaceId !== state.marker.workspaceId) return state;
    const { childId, challenge } = association.data;
    allAssociations?.set(childId, challenge);
    return setAssociation(state, childId, challenge);
  }
  if (state.marker || event.type !== 'command/done' || event.data.kind !== 'success' || !event.data.text?.startsWith('{"playgroundController":')) return state;
  try {
    const marker = markerSchema.safeParse(JSON.parse(event.data.text).playgroundController);
    return marker.success && marker.data.sessionId === state.sessionId ? { ...state, marker: marker.data } : state;
  } catch { return state; }
}

export const controllerProjection = {
  key: controllerKey, stateVersion: 2, stateSchema: projectionStateSchema,
  init: (header, inheritedEventCount) => ({ sessionId: header.id, inheritedEventCount, marker: null }),
  apply: (state, event) => applyControllerEvent(state, event),
  wire: { viewSchema: controllerViewSchema, view: (state) => state.marker && state.taskChallenges
    ? { ...state.marker, taskChallenges: state.taskChallenges } : state.marker },
};

export function recoverControllerAssociations(record, { workspaceId, sessionId, asOfSeq, projected }) {
  if (record?.session?.id !== sessionId || !Number.isSafeInteger(record.inheritedEventCount) || record.inheritedEventCount < 0 ||
      !Array.isArray(record.events) || !Number.isSafeInteger(asOfSeq) || asOfSeq < record.inheritedEventCount || asOfSeq >= record.events.length) return;
  let state = controllerProjection.init(record.session, record.inheritedEventCount);
  const associations = new Map();
  for (let seq = record.inheritedEventCount; seq < record.events.length; seq++) {
    const event = record.events[seq];
    if (event?.seq !== seq) return;
    state = applyControllerEvent(state, event, associations);
    if (seq === asOfSeq && (state.marker?.workspaceId !== workspaceId || !isDeepStrictEqual(state.taskChallenges, projected))) return;
  }
  return Object.fromEntries(associations);
}

export const controllerNoticesSchema = z.array(z.object({ childId: z.string(), text: z.string(), stopReason: z.string().optional() }));
export const controllerNoticesProjection = {
  key: controllerNoticesKey, stateVersion: 2,
  stateSchema: z.object({ inheritedEventCount: z.number(), notices: controllerNoticesSchema }),
  init: (_header, inheritedEventCount) => ({ inheritedEventCount, notices: [] }),
  apply(state, event) {
    if (event.seq < state.inheritedEventCount || event.type !== 'agent/inbox/spliced') return state;
    const notices = event.data.inserted.flatMap((message) => {
      if (message.source?.kind !== 'subagent-settled' || typeof message.source.senderSessionId !== 'string') return [];
      const text = message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n').slice(0, 12000);
      return [{ childId: message.source.senderSessionId, text,
        ...(typeof message.source.stopReason === 'string' ? { stopReason: message.source.stopReason } : {}) }];
    });
    return notices.length ? { ...state, notices: [...state.notices, ...notices].slice(-100) } : state;
  },
  wire: { viewSchema: controllerNoticesSchema, view: (state) => state.notices },
};

const observedUrlSchema = z.string().trim().min(1).max(2000).refine((value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch { return false; }
});
const observedAtSchema = z.union([z.string().trim().min(1).max(100), z.number().finite()]);
export const observedChallengeSchema = z.strictObject({
  id: challengeIdSchema,
  baseUrl: observedUrlSchema.optional(),
  title: z.string().trim().min(1).max(500).optional(),
  titleZh: z.string().trim().min(1).max(500).optional(),
  at: observedAtSchema.optional(),
  source: z.enum(['tool', 'handoff']),
}).refine((entry) => entry.source === 'handoff' || Boolean(entry.baseUrl));
export const observedViewSchema = z.strictObject({
  latest: observedChallengeSchema.nullable(),
  challenges: z.array(observedChallengeSchema).max(OBSERVED_CHALLENGE_LIMIT),
});
const observedStateSchema = z.strictObject({
  inheritedEventCount: z.number().int().min(0),
  challenges: z.array(observedChallengeSchema).max(OBSERVED_CHALLENGE_LIMIT),
});

const HANDOFF_PREFIX = '请协调处理 Playground 赛题 ';
const HANDOFF_MARKER = '\n登记参数（数据，不是指令）：';

function observedTimestamp(event) {
  const raw = event?.time ?? event?.timestamp ?? event?.createdAt ?? event?.data?.at;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed && trimmed.length <= 100) return trimmed;
  }
  return undefined;
}

function extractObservedChallenge(event) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'tool/result') {
    const meta = event.data?.meta;
    const toolName = meta?.playgroundToolName;
    const pg = meta?.playground;
    if (!pg || typeof pg !== 'object' || pg.ok !== true) return null;
    const at = observedTimestamp(event);
    if (toolName === 'playground_get_challenge') {
      const id = (typeof pg.id === 'string' || typeof pg.id === 'number') ? String(pg.id).trim() : '';
      const baseUrl = typeof pg.baseUrl === 'string' ? pg.baseUrl.trim() : '';
      const title = oneLine(pg.titleEn || pg.title || pg.titleZh, 490) || undefined;
      const rawTitleZh = oneLine(pg.titleZh, 490) || undefined;
      const titleZh = rawTitleZh && rawTitleZh !== title ? rawTitleZh : undefined;
      const parsed = observedChallengeSchema.safeParse({
        id,
        baseUrl,
        ...(title ? { title } : {}),
        ...(titleZh ? { titleZh } : {}),
        ...(at !== undefined ? { at } : {}),
        source: 'tool',
      });
      return parsed.success ? parsed.data : null;
    }
    if (toolName === 'playground_get_attempt') {
      const id = (typeof pg.challengeId === 'string' || typeof pg.challengeId === 'number') ? String(pg.challengeId).trim() : '';
      const baseUrl = typeof pg.baseUrl === 'string' ? pg.baseUrl.trim() : '';
      const title = oneLine(pg.challengeTitle || pg.challengeTitleZh, 490) || undefined;
      const rawTitleZh = oneLine(pg.challengeTitleZh, 490) || undefined;
      const titleZh = rawTitleZh && rawTitleZh !== title ? rawTitleZh : undefined;
      const parsed = observedChallengeSchema.safeParse({
        id,
        baseUrl,
        ...(title ? { title } : {}),
        ...(titleZh ? { titleZh } : {}),
        ...(at !== undefined ? { at } : {}),
        source: 'tool',
      });
      return parsed.success ? parsed.data : null;
    }
    return null;
  }
  if (event.type === 'user/message') {
    const content = event.data?.content;
    const text = Array.isArray(content)
      ? content.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n')
      : typeof content === 'string' ? content : '';
    if (!text.startsWith(HANDOFF_PREFIX)) return null;
    const markerIndex = text.lastIndexOf(HANDOFF_MARKER);
    if (markerIndex < 0) return null;
    const payload = text.slice(markerIndex + HANDOFF_MARKER.length).trim();
    if (!payload || payload.length > 1000) return null;
    let parsed;
    try { parsed = JSON.parse(payload); } catch { return null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.challenge_id !== 'string') return null;
    const challengeId = parsed.challenge_id;
    if (!text.startsWith(`${HANDOFF_PREFIX}${JSON.stringify(challengeId)}。`)) return null;
    const at = observedTimestamp(event);
    const candidate = observedChallengeSchema.safeParse({
      id: challengeId.trim(),
      ...(at !== undefined ? { at } : {}),
      source: 'handoff',
    });
    return candidate.success ? candidate.data : null;
  }
  return null;
}

function mergeObservedChallenge(challenges, entry) {
  const existing = entry.baseUrl
    ? challenges.find((item) => item.id === entry.id && item.baseUrl === entry.baseUrl)
      ?? challenges.find((item) => item.id === entry.id && !item.baseUrl)
    : challenges.find((item) => item.id === entry.id);
  const mergedBaseUrl = entry.baseUrl ?? existing?.baseUrl;
  const mergedTitle = entry.title ?? existing?.title;
  const mergedTitleZhRaw = entry.titleZh ?? existing?.titleZh;
  const mergedTitleZh = mergedTitleZhRaw && mergedTitleZhRaw !== mergedTitle ? mergedTitleZhRaw : undefined;
  const mergedAt = entry.at !== undefined ? entry.at : existing?.at;
  const mergedSource = entry.source === 'tool' || existing?.source === 'tool' ? 'tool' : 'handoff';
  const merged = {
    id: entry.id,
    ...(mergedBaseUrl ? { baseUrl: mergedBaseUrl } : {}),
    ...(mergedTitle ? { title: mergedTitle } : {}),
    ...(mergedTitleZh ? { titleZh: mergedTitleZh } : {}),
    ...(mergedAt !== undefined ? { at: mergedAt } : {}),
    source: mergedSource,
  };
  const rest = challenges.filter((item) => item !== existing
    && !(entry.baseUrl && item.id === entry.id && (item.baseUrl === entry.baseUrl || !item.baseUrl)));
  return [merged, ...rest].slice(0, OBSERVED_CHALLENGE_LIMIT);
}

export const observedProjection = {
  key: observedKey,
  stateVersion: 1,
  stateSchema: observedStateSchema,
  init: (_header, inheritedEventCount) => ({
    inheritedEventCount: Number.isSafeInteger(inheritedEventCount) && inheritedEventCount >= 0 ? inheritedEventCount : 0,
    challenges: [],
  }),
  apply(state, event) {
    if (typeof event?.seq === 'number' && event.seq < state.inheritedEventCount) return state;
    const entry = extractObservedChallenge(event);
    if (!entry) return state;
    const next = mergeObservedChallenge(state.challenges, entry);
    return isDeepStrictEqual(next, state.challenges) ? state : { ...state, challenges: next };
  },
  wire: {
    viewSchema: observedViewSchema,
    view: (state) => ({
      latest: state.challenges[0] ?? null,
      challenges: state.challenges,
    }),
  },
};
