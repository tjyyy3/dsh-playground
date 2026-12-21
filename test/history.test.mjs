import assert from 'node:assert/strict';
import test from 'node:test';
import { historyCatalog, historyCatalogFor, historySeasonSlugs, participantHistory } from '../lib/history/participant.js';
import { COMPETITIONS } from '../lib/competitions.js';
import { createSubmissionOverview } from '../lib/submission/overview.js';
import { registerWorkbenchQueries } from '../lib/queries.js';
import { createWorkflow } from '../lib/workflow.js';

// 玻尔产品周赛第二期 ids, shared with PKU 学术效率第一期 — the first-wins fixture below relies on them.
const BOHR_PERIOD_2_FIRST = 'product-arena-08-3027d350';
const PKU_SCIENCE_1_FIRST = 'design-the-best-delta-winglet-insert-for-a-heated-44e4c665';

const at = (day, hour = 10) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+00:00`;
const scored = (id, challengeId, score, created, extra = {}) => ({ id, challengeId, createdAt: created, status: 'scored',
  scoringState: { scoreIsFinal: true, displayScore: score }, score, ...extra });
const unscored = (id, challengeId, created, extra = {}) => ({ id, challengeId, createdAt: created, status: 'submitted',
  scoringState: { scoreIsFinal: false }, ...extra });

test('historySeasonSlugs lists the seasons the built-in table selects, once each', () => {
  assert.deepEqual(historySeasonSlugs(), ['s4', 's3', 's2', 's1']);
});

test('historyCatalog maps the table without reading the platform', () => {
  const catalog = historyCatalog();
  const keys = catalog.map((entry) => entry.key);
  // The table order, minus the tag-selected entry and the not-yet-open empty period.
  assert.equal(keys.includes('light-chasing'), false, 'a tag-selected competition names no ids');
  assert.equal(keys.includes('scientific-facilities/2'), false, 'an empty period contributes no entry');
  assert.deepEqual(keys.filter((key) => key.startsWith('bohr-product/')), ['bohr-product/1', 'bohr-product/2']);
  assert.deepEqual(catalog.find((entry) => entry.key === 'bohr-product/2'),
    { key: 'bohr-product/2', competitionId: 'bohr-product', labelZh: '玻尔AI产品周赛 · 第二期',
      startAt: '2026-11-04T16:00:00+08:00', endAt: '2026-11-11T16:00:00+08:00',
      rounds: [{ challengeIds: COMPETITIONS[0].periods[1].challengeIds }] });
  assert.deepEqual(catalog.find((entry) => entry.key === 'llm-deploy'),
    { key: 'llm-deploy', competitionId: 'llm-deploy', labelZh: '模型部署赛', startAt: '2026-09-18',
      rounds: [{ challengeIds: ['llm-challenge-arena-v1', 'llm-challenge-arena-v2'] }] });
  assert.equal(new Set(keys).size, keys.length, 'entry keys are unique');
  assert.equal(keys.some((key) => key.startsWith('season:')), false, 'no season entry without fetched rounds');
});

test('historyCatalog adds a season entry per fetched season, in table order', () => {
  const rounds = [
    { seq: 1, startAt: '2026-07-27T00:00:00Z', endAt: '2026-08-10T00:00:00Z', challengeIds: ['a', 'b'] },
    { seq: 2, phase: '第二阶段', challengeIds: ['c'] },
    { seq: 'x', challengeIds: [] },
  ];
  const catalog = historyCatalog({ seasonRounds: { s4: rounds, s1: [] } });
  const entry = catalog.find((item) => item.competitionId === 'knight-s4');
  assert.deepEqual(entry, { key: 'knight-s4', competitionId: 'knight-s4', labelZh: '科学骑士大师赛',
    startAt: '2026-07-27T00:00:00Z', endAt: '2027-01-31T23:59:59Z',
    rounds: [
      { seq: 1, startAt: '2026-07-27T00:00:00Z', endAt: '2026-08-10T00:00:00Z', challengeIds: ['a', 'b'] },
      { seq: 2, label: '第二阶段', challengeIds: ['c'] },
      { challengeIds: [] },
    ] });
  assert.equal(catalog.some((item) => item.competitionId === 'paper2arm-s1'), false, 'a season without rounds contributes no entry');
  assert.equal(catalog.some((item) => item.competitionId === 'season:s9'), false, 'a season the table does not select is not invented');
});

test('historyCatalogFor reads each season and survives a failing one', async () => {
  const calls = [];
  const client = { getSeasonRounds: async (slug, options) => {
    calls.push([slug, options]);
    if (slug === 's3') throw new Error('network down');
    return { currentSeq: 1, rounds: [{ seq: 1, challengeIds: ['s4-only'] }] };
  } };
  const catalog = await historyCatalogFor(client, { signal: undefined });
  assert.deepEqual(calls.map(([slug]) => slug), ['s4', 's3', 's2', 's1']);
  assert.deepEqual(catalog.find((item) => item.competitionId === 'knight-s4').rounds, [{ seq: 1, challengeIds: ['s4-only'] }]);
  assert.equal(catalog.some((item) => item.competitionId === 'paper2arm-s3'), false, 'a failed season read only leaves it out');
  await assert.rejects(historyCatalogFor({ getSeasonRounds: async () => { throw Object.assign(new Error('closed'), { code: 'cancelled' }); } }),
    /closed/, 'cancellation propagates instead of reading a partial catalog');
});

test('participantHistory groups one challenge trail with deltas, best and recency', () => {
  const challenge = 'product-arena-01-5a9928c1';
  const items = [
    scored(11, challenge, 60, at(2)),
    scored(12, challenge, 80, at(4)),
    unscored(13, challenge, at(7)),
    scored(14, challenge, 72, at(6)),
  ];
  const result = participantHistory({ items, catalog: historyCatalog() });
  const entry = result.entries.find((item) => item.key === 'bohr-product/2');
  assert.ok(entry, 'the challenge lands in its period');
  assert.equal(result.entries.length, 1);
  assert.equal(result.standalone, undefined);
  assert.deepEqual(entry, { key: 'bohr-product/2', competitionId: 'bohr-product', labelZh: '玻尔AI产品周赛 · 第二期',
    startAt: '2026-11-04T16:00:00+08:00', endAt: '2026-11-11T16:00:00+08:00',
    rounds: [{ challenges: [{
      challengeId: challenge, submissionCount: 4, firstAt: at(2), lastAt: at(7),
      attempts: [{ id: 13, at: at(7), status: 'submitted' }, { id: 14, at: at(6), score: 72, status: 'scored' },
        { id: 12, at: at(4), score: 80, status: 'scored' }, { id: 11, at: at(2), score: 60, status: 'scored' }],
      firstScored: { id: 11, at: at(2), score: 60 },
      best: { id: 12, at: at(4), score: 80 },
      latestScored: { id: 14, at: at(6), score: 72 },
      scores: [{ id: 11, at: at(2), score: 60 }, { id: 12, at: at(4), score: 80 }, { id: 14, at: at(6), score: 72 }],
      deltas: [{ from: 11, to: 12, delta: 20 }, { from: 12, to: 14, delta: -8 }],
    }], submissionCount: 4 }],
    submissionCount: 4 });
  // The unscored attempt is the latest activity but joins no trail.
  const group = entry.rounds[0].challenges[0];
  assert.equal(group.lastAt, at(7));
  assert.equal(group.scores.length, 3);
});

test('participantHistory places a shared challenge in the first round that lists it', () => {
  const items = [
    scored(1, BOHR_PERIOD_2_FIRST, 50, at(3)),
    scored(2, PKU_SCIENCE_1_FIRST, 90, at(3, 12)),
  ];
  const result = participantHistory({ items, catalog: historyCatalog() });
  const bohr = result.entries.find((item) => item.key === 'bohr-product/2');
  const pku = result.entries.find((item) => item.key === 'pku/science-1');
  assert.deepEqual(bohr.rounds[0].challenges.map((group) => group.challengeId), [BOHR_PERIOD_2_FIRST]);
  assert.deepEqual(pku.rounds[0].challenges.map((group) => group.challengeId), [PKU_SCIENCE_1_FIRST]);
  assert.equal(result.submissionCount, 2);
  assert.equal(result.challengeCount, 2);
});

test('participantHistory keeps standalone challenges and sorts by recency', () => {
  const items = [
    scored(1, 'unknown-late', 70, at(8)),
    scored(2, 'unknown-early', 40, at(2)),
    scored(3, 'llm-challenge-arena-v1', 30, at(4)),
  ];
  const result = participantHistory({ items, catalog: historyCatalog() });
  assert.deepEqual(result.standalone.challenges.map((group) => group.challengeId), ['unknown-late', 'unknown-early']);
  assert.deepEqual(result.standalone.submissionCount, 2);
  const deploy = result.entries.find((item) => item.key === 'llm-deploy');
  assert.deepEqual(deploy.rounds[0].challenges.map((group) => group.challengeId), ['llm-challenge-arena-v1']);
  assert.equal(result.challengeCount, 3);
});

test('participantHistory keeps the earlier submission on a best-score tie and orders challenges by activity', () => {
  const first = 'product-arena-02-7051d92d';
  const second = 'product-arena-03-429cc14d';
  const items = [
    scored(1, first, 88, at(2)),
    scored(2, first, 88, at(3)),
    scored(3, second, 77, at(4)),
    scored(4, second, 99, at(2, 8)),
  ];
  const result = participantHistory({ items, catalog: historyCatalog() });
  const groups = result.entries.find((item) => item.key === 'bohr-product/2').rounds[0].challenges;
  // product-arena-03 was last active at 11-04, product-arena-02 at 11-03.
  assert.deepEqual(groups.map((group) => group.challengeId), [second, first]);
  assert.deepEqual(groups.find((group) => group.challengeId === first).best, { id: 1, at: at(2), score: 88 });
  assert.deepEqual(groups.find((group) => group.challengeId === second).best, { id: 4, at: at(2, 8), score: 99 });
});

test('participantHistory carries titles and leaves out empty groups', () => {
  const items = [
    { ...scored(1, 'challenge-x', 10, at(2)), challengeTitle: 'Challenge X', challengeTitleZh: '赛题甲' },
    scored(2, 'challenge-x', 20, at(3), { challengeTitle: 'Challenge X' }),
  ];
  const result = participantHistory({ items, catalog: historyCatalog() });
  assert.equal(result.entries.length, 0, 'a challenge no round lists is standalone, not an entry');
  assert.deepEqual(result.standalone.challenges[0], { challengeId: 'challenge-x', title: 'Challenge X', titleZh: '赛题甲',
    submissionCount: 2, firstAt: at(2), lastAt: at(3),
    attempts: [{ id: 2, at: at(3), score: 20, status: 'scored' }, { id: 1, at: at(2), score: 10, status: 'scored' }],
    firstScored: { id: 1, at: at(2), score: 10 }, best: { id: 2, at: at(3), score: 20 },
    latestScored: { id: 2, at: at(3), score: 20 },
    scores: [{ id: 1, at: at(2), score: 10 }, { id: 2, at: at(3), score: 20 }],
    deltas: [{ from: 1, to: 2, delta: 10 }] });
  assert.deepEqual(participantHistory({ items: [], catalog: historyCatalog() }),
    { entries: [], submissionCount: 0, challengeCount: 0, authored: { count: 0, papers: [] } });
  assert.deepEqual(participantHistory({}), { entries: [], submissionCount: 0, challengeCount: 0, authored: { count: 0, papers: [] } });
});

test('a group lists every submission newest first with the evidence a status tag needs', () => {
  const items = [
    scored(1, 'challenge-x', 0, at(2), { zeroReason: 'late: after the deadline', lateZeroSettled: true, scoringState: { state: 'late_scored', scoreIsFinal: true, displayScore: 0 } }),
    unscored(2, 'challenge-x', at(3), { bundleNotReceived: true, bundleStatus: 'failed', status: 'bundle_failed' }),
    unscored(3, 'challenge-x', at(4), { evaluationFailed: true, scoringState: { state: 'evaluation_failed', scoreIsFinal: false }, nonScoredSubtype: 'reference' }),
    unscored(4, 'challenge-x', at(5), { scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 40 }, identity: 'agent', outcome: 'success' }),
    unscored(5, 'challenge-x', at(5), { scoringState: { state: 'queued', scoreIsFinal: false, actionNeeded: true, workerStatus: 'stalled' }, bundleReadyWithoutJob: true }),
  ];
  const [group] = participantHistory({ items, catalog: historyCatalog() }).standalone.challenges;
  assert.deepEqual(group.attempts.map((attempt) => attempt.id), [5, 4, 3, 2, 1], 'newest first; equal times by id');
  assert.deepEqual(group.attempts[4], { id: 1, at: at(2), score: 0, status: 'scored', state: 'late_scored', lateZeroSettled: true, reason: 'late: after the deadline' });
  assert.deepEqual(group.attempts[3], { id: 2, at: at(3), status: 'bundle_failed', bundle: 'failed', bundleNotReceived: true });
  assert.deepEqual(group.attempts[2], { id: 3, at: at(4), status: 'submitted', state: 'evaluation_failed', subtype: 'reference', evaluationFailed: true });
  assert.deepEqual(group.attempts[1], { id: 4, at: at(5), status: 'submitted', state: 'evaluating', provisional: 40, outcome: 'success', identity: 'agent' });
  assert.deepEqual(group.attempts[0], { id: 5, at: at(5), status: 'submitted', state: 'queued', actionNeeded: true, worker: 'stalled', bundleReadyWithoutJob: true });
  assert.deepEqual(group.scores, [{ id: 1, at: at(2), score: 0 }], 'the trail still holds only final scores');
  const [bounded] = participantHistory({ items: [{ ...unscored(9, 'challenge-y', at(2)), zeroReason: 'x'.repeat(600) }], catalog: historyCatalog() }).standalone.challenges;
  assert.equal(bounded.attempts[0].reason.length, 201, 'a zero reason is bounded');
  assert.ok(bounded.attempts[0].reason.endsWith('…'));
});

test('authored paper rows sit next to the participating history, newest first and bounded', () => {
  const papers = [{ at: at(1), title: 'Paper A', status: 'accepted' }, { at: at(3), title: 'Paper B', type: 'paper' }, { at: at(2) }, null, 'junk'];
  const result = participantHistory({ items: [], catalog: historyCatalog(), papers });
  assert.deepEqual(result.authored, { count: 3, papers: [{ at: at(3), title: 'Paper B', type: 'paper' }, { at: at(2) }, { at: at(1), title: 'Paper A', status: 'accepted' }] },
    'rows that are not objects are dropped before counting');
  const many = participantHistory({ items: [], catalog: historyCatalog(), papers: Array.from({ length: 60 }, (_, index) => ({ at: at((index % 28) + 1), title: `P${index}` })) });
  assert.equal(many.authored.count, 60);
  assert.equal(many.authored.papers.length, 50);
});

test('history rows keep a bounded changelog, and evidence reads keep none', async () => {
  const long = '改'.repeat(600);
  const row = (attemptId, changelog) => ({ attemptId, challengeId: 'challenge-a', authorId: 17,
    time: at(2), status: 'scored', scoringState: { scoreIsFinal: true, displayScore: 50 }, changelog });
  const client = { baseUrl: 'https://fixture', currentToken: async () => undefined,
    getCurrentUser: async () => ({ authenticated: true, user: { id: 17 } }),
    getUserSubmissions: async () => [row(1, 'kept one change'), row(2, '  '), row(3, long)] };
  const overview = createSubmissionOverview(client);
  const history = await overview.history({ challengeId: 'challenge-a' }, {});
  assert.equal(history.items.length, 3);
  // Items sort newest first; equal times fall back to the id, so attempt 3 comes first.
  assert.equal(history.items[2].changelog, 'kept one change', 'a short changelog passes through');
  assert.equal(history.items[1].changelog, undefined, 'a blank changelog adds no field');
  const clipped = history.items[0].changelog;
  assert.equal(clipped.length, 501, 'a long changelog clips to the limit plus a marker');
  assert.ok(clipped.endsWith('…') && clipped.startsWith('改'.repeat(250)));
  const evidence = await overview.history({ challengeId: 'challenge-a', includeAttemptEvidence: true,
    expectedAccountId: '17' }, {});
  assert.equal(evidence.items.some((item) => item.changelog !== undefined), false,
    'the whitelisted evidence view carries no changelog');
});

const wiring = (client) => {
  let service, contribution;
  const ctx = { provide: (_, value) => { service = value; }, typert: { register: (value) => { contribution = value; } } };
  registerWorkbenchQueries(ctx, createWorkflow({ ctx, client }));
  const schema = contribution.invocations.find((item) => item.method === 'query').parameters[0].codec.create();
  return { service, schema };
};

test('[participant-history] one query groups owned submissions by competition, round and challenge', async () => {
  const seasonCalls = [];
  const row = (attemptId, challengeId, score, authorId = 'member') => ({ attemptId, challengeId, authorId,
    time: at(attemptId), status: 'scored', scoringState: { scoreIsFinal: true, displayScore: score } });
  const client = {
    baseUrl: 'https://example.test/api',
    currentToken: async () => 'fixture-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [row(1, BOHR_PERIOD_2_FIRST, 50), row(2, BOHR_PERIOD_2_FIRST, 80),
      row(3, 'unknown-challenge', 90), row(4, BOHR_PERIOD_2_FIRST, 30, 'other-account')],
    async getSeasonRounds(slug) { seasonCalls.push(slug); throw new Error('offline'); },
  };
  const { service, schema } = wiring(client);
  assert.equal(schema.safeParse({ action: 'participant_history' }).success, true);
  assert.equal(schema.safeParse({ action: 'participant_history', expectedAccountId: 'member' }).success, true);
  assert.equal(schema.safeParse({ action: 'participant_history', expectedAccountId: '' }).success, false);
  assert.equal(schema.safeParse({ action: 'participant_history', extra: 1 }).success, false);
  const result = await service.query(schema.parse({ action: 'participant_history', expectedAccountId: 'member' }), new AbortController().signal);
  assert.equal(result.ok, true);
  assert.equal(result.accountId, 'member');
  assert.deepEqual(seasonCalls, ['s4', 's3', 's2', 's1'], 'the catalog reads each table season once');
  const bohr = result.entries.find((entry) => entry.key === 'bohr-product/2');
  assert.equal(bohr.submissionCount, 2);
  assert.deepEqual(bohr.rounds[0].challenges[0].deltas, [{ from: 1, to: 2, delta: 30 }]);
  assert.deepEqual(result.standalone.challenges.map((group) => group.challengeId), ['unknown-challenge']);
  assert.deepEqual([result.submissionCount, result.challengeCount], [3, 2]);
});

test('[participant-history] the query refuses a changed account and a signed-out reader', async () => {
  const row = (attemptId, challengeId, score) => ({ attemptId, challengeId, authorId: 'member', time: at(attemptId),
    status: 'scored', scoringState: { scoreIsFinal: true, displayScore: score } });
  const signedIn = { baseUrl: 'https://example.test/api', currentToken: async () => 'fixture-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [row(1, BOHR_PERIOD_2_FIRST, 50)],
    getSeasonRounds: async () => ({ rounds: [] }) };
  const { service, schema } = wiring(signedIn);
  const changed = await service.query(schema.parse({ action: 'participant_history', expectedAccountId: 'ghost' }), new AbortController().signal);
  assert.equal(changed.ok, false);
  assert.equal(changed.error.code, 'account_changed');
  const signedOut = { baseUrl: 'https://example.test/api', currentToken: async () => undefined,
    getCurrentUser: async () => ({ authenticated: false }) };
  const out = wiring(signedOut);
  const anonymous = await out.service.query(out.schema.parse({ action: 'participant_history' }), new AbortController().signal);
  assert.equal(anonymous.ok, false);
  assert.equal(anonymous.error.code, 'authentication_required');
});

test('[participant-history] the query carries the account\'s authored paper rows', async () => {
  const row = (attemptId, challengeId, score) => ({ attemptId, challengeId, authorId: 'member', time: at(attemptId),
    status: 'scored', scoringState: { scoreIsFinal: true, displayScore: score } });
  const client = { baseUrl: 'https://example.test/api', currentToken: async () => 'fixture-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'member' } }),
    getUserSubmissions: async () => [row(1, BOHR_PERIOD_2_FIRST, 50),
      { method: 'submitted', time: at(3), paper: 'A proposal', paperZh: '一个提案', status: 'under_review', type: 'paper', disc: 'cs.AI' }],
    getSeasonRounds: async () => ({ rounds: [] }) };
  const { service, schema } = wiring(client);
  const result = await service.query(schema.parse({ action: 'participant_history', expectedAccountId: 'member' }), new AbortController().signal);
  assert.deepEqual(result.authored, { count: 1, papers: [{ at: at(3), title: 'A proposal', titleZh: '一个提案', status: 'under_review', type: 'paper', discipline: 'cs.AI' }] });
  assert.equal(result.submissionCount, 1, 'a paper row is not a submission');
});

test('[challenge-disciplines] one public query indexes every listed challenge by discipline', async () => {
  const calls = [];
  // Cards as listChallenges normalizes them.
  const card = (id, disc, extra = {}) => ({ id, title: `T ${id}`, titleZh: `题 ${id}`, discipline: disc, origin: 'community', tags: ['a', 'b'], ...extra });
  const client = { baseUrl: 'https://example.test/api',
    async getChallengeFacets() { return { total: 4, attempts: 9, unclassified: 1, disciplines: { 'cs.AI': 2, physics: 1, 'math.OC': 1 }, formalDisciplines: { 'cs.AI': 2, physics: 1 } }; },
    async listChallenges({ discipline, perPage, page }, { token }) {
      calls.push([discipline, perPage, page, token]);
      const rows = { 'cs.AI': [card('a', 'cs.AI'), card('b', 'cs.AI', { difficulty: 3 })], physics: [card('c', 'physics'), card('b', 'cs.AI')],
        'math.OC': [card('d', undefined)] }[discipline] ?? [];
      const items = rows.slice((page - 1) * perPage, page * perPage);
      return { items, hasMore: page * perPage < rows.length };
    } };
  const { service, schema } = wiring(client);
  assert.equal(schema.safeParse({ action: 'challenge_disciplines' }).success, true);
  assert.equal(schema.safeParse({ action: 'challenge_disciplines', refresh: true }).success, true);
  assert.equal(schema.safeParse({ action: 'challenge_disciplines', refresh: 'yes' }).success, false);
  assert.equal(schema.safeParse({ action: 'challenge_disciplines', discipline: 'x' }).success, false);
  const result = await service.query(schema.parse({ action: 'challenge_disciplines' }), new AbortController().signal);
  assert.equal(result.ok, true);
  assert.deepEqual(result.disciplines, [{ key: 'cs.AI', count: 2, listed: 2 }, { key: 'physics', count: 1, listed: 2 }, { key: 'math.OC', listed: 1 }],
    'a discipline beyond the top list is read in facets order without a facets count');
  assert.deepEqual(Object.keys(result.byId), ['a', 'b', 'c', 'd']);
  assert.deepEqual(result.byId.b, { discipline: 'cs.AI', origin: 'community', difficulty: 3, tags: ['a', 'b'], title: 'T b', titleZh: '题 b' },
    'a challenge two disciplines list keeps the first discipline and its richest card');
  assert.deepEqual(result.byId.d, { discipline: 'math.OC', origin: 'community', tags: ['a', 'b'], title: 'T d', titleZh: '题 d' },
    'a card without a discipline lands in the discipline whose list named it');
  assert.ok(calls.every(([key, perPage, page, token]) => token === '' && perPage === 50 && page >= 1),
    'the reads are anonymous, full pages from the first page');
  assert.equal(calls.length, 3, 'each discipline is read by one full-page request here');
  const again = await service.query(schema.parse({ action: 'challenge_disciplines' }), new AbortController().signal);
  assert.deepEqual(again, result, 'a fresh index is served from the cache');
  assert.equal(calls.length, 3, 'a cached read lists nothing again');
  await service.query(schema.parse({ action: 'challenge_disciplines', refresh: true }), new AbortController().signal);
  assert.equal(calls.length, 6, 'a refresh reads every discipline again');
});

test('[challenge-disciplines] a discipline that cannot be read completely is marked, a failed facets read is an error', async () => {
  const client = { baseUrl: 'https://example.test/api',
    async getChallengeFacets() { return { total: 2, attempts: 2, unclassified: 0, disciplines: { 'cs.AI': 2 } }; },
    async listChallenges({ discipline, perPage, page }) {
      if (discipline === 'math.OC') throw new Error('offline');
      // Always a full page that says there is more: longer than the page limit.
      return { items: Array.from({ length: perPage }, (_, index) => ({ id: `${page}-${index}`, title: `${page}-${index}`, discipline })), hasMore: true };
    } };
  const { service, schema } = wiring(client);
  const result = await service.query(schema.parse({ action: 'challenge_disciplines' }), new AbortController().signal);
  assert.equal(result.ok, true);
  assert.deepEqual(result.disciplines, [{ key: 'cs.AI', count: 2, listed: 300, incomplete: true }]);
  assert.equal(Object.keys(result.byId).length, 300);
  const broken = wiring({ ...client, getChallengeFacets: async () => { throw new Error('offline'); } });
  const failed = await broken.service.query(broken.schema.parse({ action: 'challenge_disciplines' }), new AbortController().signal);
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'unavailable');
});
