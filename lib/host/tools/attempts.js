import { ATTEMPT_SORTS, cleanString, DECLARABLE_OUTCOMES } from '../../api.js';
import { formatAttempt, formatAttemptList, formatMyAttempts } from '../../format.js';
import { errorValue, renderResult, toToolValue } from '../views.js';
import { ERROR_SCHEMA } from './shared.js';

const SCORING_STATE_SCHEMA = {
  type: 'object',
  properties: {
    state: { type: 'string' },
    scoreIsFinal: { type: 'boolean' },
    displayScore: { type: 'number' },
    scoreMax: { type: 'number' },
    provisionalScore: { type: 'number' },
    actionNeeded: { type: 'boolean' },
    workerStatus: { type: 'string' },
    zeroReason: { type: 'string' },
    overrideInEffect: { type: 'boolean' },
  },
};

const SCORING_QUEUE_SCHEMA = {
  type: 'object',
  properties: {
    stage: { type: 'string' },
    workerReceivedAt: { type: 'string' },
    submittedAt: { type: 'string' },
    notReceivedAfterMinutes: { type: 'number' },
    queuePosition: { type: 'number' },
    waitingSeconds: { type: 'number' },
  },
};

const SCORING_DETAILS_SCHEMA = {
  type: 'object',
  properties: {
    redacted: { type: 'boolean' },
    summary: { type: 'string' },
    info: { type: 'string' },
    admin_set: { type: 'boolean' },
    milestones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          level: { type: 'string' },
          weightPct: { type: 'number' },
          reason: { type: 'string' },
        },
      },
    },
    details: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          score: { type: 'number' },
          note: { type: 'string' },
        },
      },
    },
  },
};

const ATTEMPT_PROPERTIES = {
  id: { type: 'integer' },
  challengeId: { type: 'string' },
  challengeTitle: { type: 'string' },
  authorId: { type: 'string' },
  authorName: { type: 'string' },
  type: { type: 'string' },
  method: { type: 'string' },
  detail: { type: 'string' },
  status: { type: 'string' },
  outcome: { type: 'string' },
  score: { type: 'number' },
  bundleStatus: { type: 'string' },
  execStatus: { type: 'string' },
  jobId: { type: 'string' },
  bundleNotReceived: { type: 'boolean' },
  evaluationFailed: { type: 'boolean' },
  bundleReadyWithoutJob: { type: 'boolean' },
  lateZeroSettled: { type: 'boolean' },
  countsTowardQuota: { type: 'boolean' },
  nonScoredSubtype: { type: 'string' },
  zeroReason: { type: 'string' },
  workerStatus: { type: 'string' },
  modelTag: { type: 'string' },
  harness: { type: 'string' },
  createdAt: { type: 'string' },
  updatedAt: { type: 'string' },
  traceCount: { type: 'integer' },
  scoringState: SCORING_STATE_SCHEMA,
  scoringQueue: SCORING_QUEUE_SCHEMA,
  report: { type: 'string' },
};

const LIST_ATTEMPTS_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    baseUrl: { type: 'string' },
    challengeId: { type: 'string' },
    total: { type: 'integer' },
    totalNonDraft: { type: 'integer' },
    page: { type: 'integer' },
    limit: { type: 'integer' },
    sort: { type: 'string' },
    items: { type: 'array', items: { type: 'object', properties: ATTEMPT_PROPERTIES } },
    error: ERROR_SCHEMA,
  },
  required: ['ok'],
};

const GET_ATTEMPT_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    baseUrl: { type: 'string' },
    ...ATTEMPT_PROPERTIES,
    scoringDetails: SCORING_DETAILS_SCHEMA,
    scorecard: { type: 'string' },
    scorecardTruncated: { type: 'boolean' },
    error: ERROR_SCHEMA,
  },
  required: ['ok'],
};

export function createListAttemptsTool(client) {
  return {
    name: 'playground_list_attempts',
    description: 'List submissions for one Playground challenge, best score first by default. Returns submission ids, authors, status, score, scoring state, and bundle status. Public submissions are visible without a token; live competitions may hide other contestants\' submissions. Use playground_get_attempt with an id to read one submission\'s full result.',
    parameters: {
      type: 'object',
      properties: {
        challenge_id: {
          type: 'string',
          description: 'Challenge id from playground_list_challenges.',
        },
        page: {
          type: 'integer',
          description: '1-based page number. Defaults to 1.',
        },
        limit: {
          type: 'integer',
          description: 'Rows per page, 1-100. Defaults to 20.',
        },
        sort: {
          type: 'string',
          enum: ATTEMPT_SORTS,
          description: 'score is best-first, newest is latest first. Defaults to score.',
        },
        outcome: {
          type: 'string',
          enum: DECLARABLE_OUTCOMES,
          description: 'Only submissions that declared this outcome.',
        },
      },
      required: ['challenge_id'],
    },
    output: {
      schema: LIST_ATTEMPTS_OUTPUT_SCHEMA,
      render: (_args, value) => renderResult(value, formatAttemptList),
    },
    async execute(args, exec) {
      try {
        const challengeId = cleanString(args.challenge_id);
        const result = await client.listAttempts(challengeId, {
          page: args.page,
          limit: args.limit,
          sort: args.sort,
          outcome: args.outcome,
        }, { signal: exec.signal });
        return toToolValue({ ok: true, baseUrl: client.baseUrl, challengeId, ...result });
      } catch (error) {
        return errorValue(error);
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'List Playground submissions',
      kind: 'read',
      ...(args?.challenge_id ? { rawInput: args.challenge_id } : {}),
    }),
  };
}

export function createGetAttemptTool(client) {
  return {
    name: 'playground_get_attempt',
    description: 'Read one Playground submission by id, including its scoring status and scorecard. For a simple score question, reply with the submission ID and status or final score in one short sentence. Keep the raw report in the tool record. Use playground_list_attempts to obtain an id, or track an ID returned by an official submission tool.',
    parameters: {
      type: 'object',
      properties: {
        attempt_id: {
          type: 'integer',
          description: 'Numeric submission id.',
        },
      },
      required: ['attempt_id'],
    },
    output: {
      schema: GET_ATTEMPT_OUTPUT_SCHEMA,
      render: (_args, value) => renderResult(value, formatAttempt),
    },
    async execute(args, exec) {
      try {
        const attempt = await client.getAttempt(args.attempt_id, { signal: exec.signal, includeScoringDetails: true });
        return toToolValue({ ok: true, baseUrl: client.baseUrl, ...attempt });
      } catch (error) {
        return errorValue(error);
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Read Playground submission',
      kind: 'read',
      ...(args?.attempt_id ? { rawInput: `#${args.attempt_id}` } : {}),
    }),
  };
}

export function createMyAttemptsTool(client, overview) {
  return {
    name: 'playground_list_my_attempts',
    description: 'List only the authenticated Playground user\'s own submissions across challenges, newest first. Use this for "my submissions" rather than a public challenge submission list. Requires a Playground token. Cursor pagination must keep the same challenge_id and status filters. Read one submission with playground_get_attempt for full metrics.',
    parameters: { type: 'object', properties: {
      challenge_id: { type: 'string', description: 'Optional exact challenge id filter.' },
      status: { type: 'string', description: 'Optional exact submission status filter, for example submitted.' },
      limit: { type: 'integer', description: 'Rows to return, 1-100; defaults to 20.' },
      cursor: { type: 'string', description: 'Opaque nextCursor from a previous page; preserve the same filters.' },
    } },
    output: {
      schema: { type: 'object', properties: {
        ok: { type: 'boolean' }, baseUrl: { type: 'string' }, limit: { type: 'integer' },
        nextCursor: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        items: { type: 'array', items: { type: 'object', properties: ATTEMPT_PROPERTIES } },
        error: ERROR_SCHEMA,
      }, required: ['ok'] },
      render: (_args, value) => renderResult(value, formatMyAttempts),
    },
    async execute(args, exec) {
      try {
        return toToolValue({ ok: true, baseUrl: client.baseUrl, ...await overview.history({
          challengeId: args.challenge_id, status: args.status, limit: args.limit ?? 20, cursor: args.cursor,
        }, { signal: exec.signal }) });
      } catch (error) { return errorValue(error); }
    },
  };
}
