import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attemptsPage,
  confirmedReceipt,
  finalAttempt,
  findAll,
  historyFixture,
  historyRows,
  historyTask,
  localizedFixture,
  refreshHarness,
  text,
  twoMinutes,
  view,
  withReceipt,
} from './harness.mjs';

// Renders the workbench with one task session and returns the summary row, the drawer receipt
// summary and the score line of the drawer's attempt card.
function taskViews(f, playgroundTask, t, { running = false } = {}) {
  const session = { id: 's', displayTitle: 'Playground · Fixture', running, projectionValues: { playgroundTask } };
  const Main = f.registrations.get('playground.library').Component;
  const props = { useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask } } } }),
    useSessionAccess: () => true, refreshProjections: async () => {}, run: async () => ({ ok: true }), openTask: () => {}, openChat: () => {}, login: async () => {}, t };
  const rowElement = f.find(f.render(Main, props), (node) => node.type?.name === 'TaskSummaryRow');
  const row = f.render(rowElement.type, rowElement.props);
  const part = (className) => f.find(row, (node) => node.props?.className === className);
  part('pg-task-row-select').props.onClick();
  const drawer = f.find(f.render(Main, props), (node) => node.type?.name === 'TaskDetailDrawer');
  const selected = f.find(f.render(drawer.type, drawer.props), (node) => node.type?.name === 'SelectedTask');
  const workflow = f.render(selected.type, selected.props);
  const result = f.find(f.render(workflow.type, workflow.props), (node) => node.type === 'details' && node.props.className === 'pg-raw');
  const summary = result && f.find(result, (node) => node.type === 'summary');
  const card = result && f.find(result, (node) => node.type?.name === 'PlaygroundToolCard');
  const scoreLine = card && f.find(f.render(card.type, card.props), (node) => node.props?.className === 'pg-score');
  return {
    stage: text(part('pg-task-row-meta')).split('·').at(-1).trim(),
    badge: text(part('pg-badge')), tone: part('pg-badge').props['data-tone'],
    score: text(part('pg-task-row-score')), summary: summary && text(summary), card: scoreLine && text(scoreLine),
  };
}

const awaiting = '等待评分，暂无最终分数';

const finalLine = (score) => `最终分数: ${score}`;

const referenceLine = (score) => `参考分（未确认最终）: ${score}`;

test('task rows derive stage, badge and score from the platform state, consistently with the drawer', async (t) => {
  const task = { challengeId: 'fixture', title: 'Fixture', mode: 'participate' };
  const cases = [
    ['final score', { attemptId: 1, ok: true, status: 'scored', score: 87.5, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 87.5 } },
      view('已出最终分', '评分完成', 'scored', '87.5 分', finalLine(87.5))],
    ['final after deadline', { attemptId: 2, ok: true, status: 'late_scored', score: 64, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 64 } },
      view('已出最终分（赛后）', '评分完成', 'scored', '64 分', finalLine(64))],
    ['late_scored scoring state with another status', { attemptId: 23, ok: true, status: 'scored', score: 64, scoringState: { state: 'late_scored', scoreIsFinal: true, displayScore: 64 } },
      view('已出最终分（赛后）', '赛后已评分', 'scored', '64 分', finalLine(64))],
    ['a final score of zero is still final', { attemptId: 3, ok: true, status: 'scored', score: 0, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 } },
      view('已出最终分', '评分完成', 'scored', '0 分', finalLine(0))],
    ['scoring failed', { attemptId: 4, ok: true, status: 'pending_review', score: 0, scoringState: { state: 'failed', scoreIsFinal: false } },
      view('评测未通过', '失败', 'error', '—', undefined)],
    ['rejected', { attemptId: 5, ok: true, status: 'scored', score: 0, scoringState: { state: 'rejected', scoreIsFinal: false } },
      view('评测未通过', '未通过', 'error', '—', undefined)],
    ['bundle rejected', { attemptId: 6, ok: false, status: 'submitted', bundleStatus: 'failed' },
      view('评测未通过', '失败', 'error', '—', undefined)],
    ['queued with score 0', { attemptId: 7, ok: true, status: 'queued', score: 0, scoringState: { state: 'queued', scoreIsFinal: false, provisionalScore: 0 } },
      view('评测中', '排队中', 'evaluating', '—', awaiting)],
    ['evaluating with a provisional score', { attemptId: 8, ok: true, status: 'scoring', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 41 } },
      view('评测中', '评测中', 'evaluating', '参考 41', referenceLine(41))],
    ['pending review without a scoring state', { attemptId: 9, ok: true, status: 'pending_review' },
      view('评测中', '等待审核', 'evaluating', '—', awaiting)],
    // Failed and rejected attempts are terminal: a computed or provisional score is not shown as a reference.
    ['rejected with a non-zero score', { attemptId: 10, ok: true, status: 'scored', score: 72, scoringState: { state: 'rejected', scoreIsFinal: false, displayScore: 72 } },
      view('评测未通过', '未通过', 'error', '—', undefined)],
    ['failed with a provisional score', { attemptId: 11, ok: true, status: 'pending_review', score: 0, scoringState: { state: 'failed', scoreIsFinal: false, provisionalScore: 30 } },
      view('评测未通过', '失败', 'error', '—', undefined)],
    ['a final flag never overrides a rejection', { attemptId: 12, ok: true, status: 'scored', score: 72, scoringState: { state: 'rejected', scoreIsFinal: true, displayScore: 72 } },
      view('评测未通过', '未通过', 'error', '—', undefined)],
    ['unknown scoring state with pending review', { attemptId: 13, ok: true, status: 'pending_review', score: 0, scoringState: { state: 'unknown', scoreIsFinal: false } },
      view('评测中', '等待审核', 'evaluating', '—', awaiting)],
    // Status-only receipts never claim a final score, and the badge tone follows the stage.
    ['status-only scored', { attemptId: 14, ok: true, status: 'scored', score: 80 },
      view('已提交，等待结果', '已评分', 'neutral', '参考 80', referenceLine(80))],
    ['status-only late_scored', { attemptId: 15, ok: true, status: 'late_scored' },
      view('已提交，等待结果', '赛后已评分', 'neutral', '—', awaiting)],
    // CLI receipts may carry the scoring state as a bare string; it never implies a final score.
    ['CLI string final scoring state', { attemptId: 16, ok: true, status: 'scored', score: 87, scoringState: 'final' },
      view('已提交，等待结果', '评分完成', 'neutral', '参考 87', referenceLine(87))],
    ['CLI string rejected scoring state', { attemptId: 17, ok: true, status: 'scored', score: 55, scoringState: 'rejected' },
      view('评测未通过', '未通过', 'error', '—', undefined)],
    // Submissions the platform did not fully receive. Without a platform state the badge says "未提交".
    ['upload failed before the platform received the bundle', { attemptId: 18, ok: false, stage: 'upload', error: { message: 'network down' } },
      view('提交未完成', '未提交', 'error', '—', undefined)],
    // "查询结果" merges the platform attempt over a failed-upload receipt and keeps its stale `ok: false`;
    // the platform state wins. The attempt card still hides its score line for an `ok: false` result.
    ['stale ok: false after the platform reported the attempt', { attemptId: 19, ok: false, stage: 'upload', error: { message: 'network down' }, status: 'submitted' },
      view('已提交，等待结果', '已提交', 'neutral', '—', undefined)],
    // A draft has nothing to score, so the drawer card shows no score line.
    ['draft', { attemptId: 20, ok: true, status: 'draft', score: 0, scoringState: { state: 'draft', scoreIsFinal: false } },
      view('提交未完成', '草稿', 'error', '—', undefined)],
    // The platform accepted an incomplete bundle: the submission exists and no retry is offered.
    ['bundle accepted as incomplete', { attemptId: 21, ok: true, status: 'submitted', bundleStatus: 'incomplete' },
      view('已提交，等待结果', '材料不完整', 'warning', '—', awaiting)],
  ];
  for (const [name, receipt, expected] of cases) {
    const f = await localizedFixture(t);
    const views = taskViews(f, { task, prepared: null, receipt }, f.zh);
    assert.deepEqual({ stage: views.stage, badge: views.badge, tone: views.tone, score: views.score, card: views.card }, expected, name);
    assert.equal(views.summary, `提交 #${receipt.attemptId} · ${expected.badge} · ${expected.stage} · ${expected.score}`, name);
  }
  const f = await localizedFixture(t);
  const created = taskViews(f, { task, prepared: null, receipt: null }, f.zh);
  assert.deepEqual({ stage: created.stage, badge: created.badge, tone: created.tone, score: created.score, summary: created.summary },
    { stage: '任务已创建', badge: '未提交', tone: 'neutral', score: '—', summary: undefined });
  const english = await localizedFixture(t);
  const en = taskViews(english, { task, prepared: null, receipt: cases[1][1] }, english.en);
  assert.equal(en.summary, 'Submission #2 · Final · Final score available (after deadline) · 64 pts');
  assert.equal(en.card, 'Final score: 64');
});

test('a running task shows the agent stage with the receipt badge and score, in the row and the drawer', async (t) => {
  const task = { challengeId: 'fixture', title: 'Fixture', mode: 'participate' };
  for (const [receipt, expected] of [
    [{ attemptId: 1, ok: true, status: 'queued', score: 0, scoringState: { state: 'queued', scoreIsFinal: false } }, view('Agent 执行中', '排队中', 'evaluating', '—', awaiting)],
    [{ attemptId: 2, ok: true, status: 'scored', score: 90, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } }, view('Agent 执行中', '评分完成', 'scored', '90 分', finalLine(90))],
  ]) {
    const f = await localizedFixture(t);
    const views = taskViews(f, { task, prepared: null, receipt }, f.zh, { running: true });
    assert.deepEqual({ stage: views.stage, badge: views.badge, tone: views.tone, score: views.score, card: views.card }, expected);
    assert.equal(views.summary, `提交 #${receipt.attemptId} · ${expected.badge} · ${expected.stage} · ${expected.score}`);
  }
  const f = await localizedFixture(t);
  const idle = taskViews(f, { task, prepared: null, receipt: null }, f.zh, { running: true });
  assert.deepEqual({ stage: idle.stage, badge: idle.badge, tone: idle.tone }, { stage: 'Agent 执行中', badge: '未提交', tone: 'running' });
});

test('platform states rejected, late_scored, pending_review and scoring have zh and en names', async (t) => {
  const f = await localizedFixture(t);
  const Card = f.registrations.get('playground_list_my_attempts').Component;
  const items = [{ id: 1, scoringState: { state: 'rejected' } }, { id: 2, status: 'late_scored' }, { id: 3, status: 'pending_review' }, { id: 4, scoringState: { state: 'scoring' } }];
  for (const [translate, names] of [[f.zh, ['未通过', '赛后已评分', '等待审核', '评测中']], [f.en, ['Rejected', 'Scored after deadline', 'Pending review', 'Scoring']]]) {
    const card = f.render(Card, { phase: 'result', toolName: 'playground_list_my_attempts', t: translate, block: { meta: { playground: { ok: true, items } } } });
    const badges = findAll(f.find(card, (node) => node.props?.className === 'pg-list'), (node) => node.props?.className === 'pg-badge').map(text);
    assert.deepEqual(badges, names);
  }
  for (const [receipt, badge, stage] of [[{ status: 'scored', scoringState: { state: 'rejected' } }, '未通过', '评测未通过'],
    [{ status: 'late_scored' }, '赛后已评分', '已提交，等待结果'],
    [{ status: 'pending_review' }, '等待审核', '评测中'], [{ status: 'scoring', scoringState: { state: 'scoring' } }, '评测中', '评测中']]) {
    const fresh = await localizedFixture(t);
    const views = taskViews(fresh, { task: { challengeId: 'fixture', title: 'Fixture' }, prepared: null, receipt }, fresh.zh);
    assert.deepEqual({ badge: views.badge, stage: views.stage }, { badge, stage });
  }
});

test('attempt lists apply the same score rules as the task row', async (t) => {
  const f = await localizedFixture(t);
  const Card = f.registrations.get('playground_list_my_attempts').Component;
  const items = [
    { id: 1, status: 'scored', score: 80, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 80 } },
    { id: 2, status: 'queued', score: 0, scoringState: { state: 'queued', scoreIsFinal: false, provisionalScore: 0 } },
    { id: 3, status: 'scored', score: 72, scoringState: { state: 'rejected', scoreIsFinal: true, displayScore: 72 } },
    { id: 4, status: 'pending_review', score: 30, scoringState: { state: 'evaluating', scoreIsFinal: false } },
  ];
  const card = f.render(Card, { phase: 'result', toolName: 'playground_list_my_attempts', t: f.zh, block: { meta: { playground: { ok: true, items } } } });
  const rows = findAll(f.find(card, (node) => node.props?.className === 'pg-list'), (node) => node.props?.className === 'pg-row-sub').map(text);
  assert.match(rows[0], /最终分数: 80/);
  assert.match(rows[1], /等待评分，暂无最终分数/);
  assert.doesNotMatch(rows[2], /72|分数|参考|等待/);
  assert.match(rows[3], /参考分（未确认最终）: 30/);
});

// #58: the platform keeps a submission whose bundle never arrived queued, so only the plugin's receipt
// (`upload_failed`) can tell it apart from a queued one.
const uploadFailed = (attemptId, extra = {}) => ({ attemptId, ok: false, stage: 'upload',
  error: { code: 'upload_failed', reason: 'bundle_rejected', message: '评测包未通过评测 Worker 的校验。' }, ...extra });

test('#58: a submission whose upload failed shows "评测包未上传" in the task row and the drawer, also over a queued platform state', async (t) => {
  const task = { challengeId: 'fixture', title: 'Fixture', mode: 'participate' };
  const notUploaded = view('提交未完成', '评测包未上传', 'error', '—', undefined);
  for (const [name, receipt, expected] of [
    ['receipt only', uploadFailed(63167), notUploaded],
    ['"查询结果" merged the queued platform attempt', uploadFailed(63167, { status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false } }), notUploaded],
    ['the platform later marks it failed', uploadFailed(63116, { status: 'pending_review', score: 0, scoringState: { state: 'failed', scoreIsFinal: false } }),
      view('评测未通过', '失败', 'error', '—', undefined)],
    // An unknown outcome is not evidence that the bundle is missing; the platform's queued state stands.
    ['unknown outcome', { attemptId: 9, ok: false, stage: 'upload', error: { code: 'outcome_unknown', message: 'x' }, status: 'submitted', scoringState: { state: 'queued', scoreIsFinal: false } },
      view('评测中', '排队中', 'evaluating', '—', undefined)],
    ['a normal queued submission', { attemptId: 10, ok: true, status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false } },
      view('评测中', '排队中', 'evaluating', '—', awaiting)],
  ]) {
    const f = await localizedFixture(t);
    const views = taskViews(f, { task, prepared: null, receipt }, f.zh);
    assert.deepEqual({ stage: views.stage, badge: views.badge, tone: views.tone, score: views.score, card: views.card }, expected, name);
    assert.equal(views.summary, `提交 #${receipt.attemptId} · ${expected.badge} · ${expected.stage} · ${expected.score}`, name);
  }
  const english = await localizedFixture(t);
  assert.equal(taskViews(english, { task, prepared: null, receipt: uploadFailed(63167) }, english.en).summary,
    'Submission #63167 · Bundle not uploaded · Submission incomplete · —');
});

test('#58: history rows of submissions without a bundle show "评测包未上传"; other queued rows stay queued', async (t) => {
  const failed = (id, at) => confirmedReceipt(id, at, { ok: false, status: undefined, bundleStatus: undefined, stage: 'upload',
    error: { code: 'upload_failed', reason: 'bundle_rejected', message: '评测包未通过评测 Worker 的校验。' } });
  const state = withReceipt(withReceipt(historyTask(), failed(63116, '2026-11-05T04:03:30.000Z')), failed(63167, '2026-11-05T06:41:30.000Z'));
  assert.deepEqual(state.bundleMissingIds, [63116, 63167]);
  const queued = (id, at) => ({ id, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: 0, created_at: at });
  const f = await historyFixture(t, () => attemptsPage([queued(63167, '2026-11-05T06:41:22Z'), queued(63162, '2026-11-05T06:36:53Z'), queued(63116, '2026-11-05T04:03:27Z')]), state);
  const rows = historyRows(f.panel);
  assert.match(rows[0], /提交 #63167 .* · 提交未完成 · — 评测包未上传 本对话/);
  assert.match(rows[1], /提交 #63162 .* · 评测中 · — 排队中 未关联到对话/);
  assert.match(rows[2], /提交 #63116 .* · 提交未完成 · — 评测包未上传 本对话/);
  const tones = findAll(f.panel, (node) => node.type === 'li').map((li) => f.find(li, (node) => node.props?.className === 'pg-badge').props['data-tone']);
  assert.deepEqual(tones, ['error', 'evaluating', 'error']);
});

test('#58: a submission the platform closed as "bundle missing" shows "未收到评测包，需重新提交"; platform evidence of receipt drops "评测包未上传"', async (t) => {
  const task = { challengeId: 'fixture', title: 'Fixture', mode: 'participate' };
  for (const [name, receipt, expected] of [
    ['closed by the platform after the plugin\'s failed upload', uploadFailed(63116, { status: 'pending_review', score: 0, scoringState: { state: 'failed', scoreIsFinal: false }, bundleNotReceived: true }),
      view('提交未完成', '未收到评测包，需重新提交', 'error', '—', undefined)],
    ['the platform evaluates it after a re-upload elsewhere', uploadFailed(63167, { status: 'submitted', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false } }),
      view('评测中', '评测中', 'evaluating', '—', undefined)],
    ['the Worker received it', uploadFailed(63167, { status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false }, scoringQueue: { stage: 'queued', workerReceivedAt: '2026-11-05T06:50:00+00:00' } }),
      view('评测中', '排队中', 'evaluating', '—', undefined)],
    ['still awaiting receipt', uploadFailed(63167, { status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false }, scoringQueue: { stage: 'awaiting_receipt' } }),
      view('提交未完成', '评测包未上传', 'error', '—', undefined)],
  ]) {
    const f = await localizedFixture(t);
    const views = taskViews(f, { task, prepared: null, receipt }, f.zh);
    assert.deepEqual({ stage: views.stage, badge: views.badge, tone: views.tone, score: views.score, card: views.card }, expected, name);
  }
  const english = await localizedFixture(t);
  assert.equal(taskViews(english, { task, prepared: null, receipt: uploadFailed(63116, { scoringState: { state: 'failed' }, bundleNotReceived: true }) }, english.en).summary,
    'Submission #63116 · Bundle not received, submit again · Submission incomplete · —');
});

test('#58: the history row of the task\'s submission the platform closed agrees with the task row; a submission made elsewhere shows the platform\'s failure', async (t) => {
  const closed = confirmedReceipt(63116, '2026-11-05T04:03:30.000Z', { ok: false, status: 'pending_review', bundleStatus: undefined, stage: 'upload', score: 0,
    scoringState: { state: 'failed', scoreIsFinal: false }, bundleNotReceived: true,
    error: { code: 'upload_failed', reason: 'bundle_rejected', message: '评测包未通过评测 Worker 的校验。' } });
  const state = withReceipt(historyTask(), closed);
  // `/me/attempts` items carry no closure marker: both rows arrive as plain failures.
  const failedRow = (id, at) => ({ id, challenge_id: 'fixture', status: 'pending_review', scoring_state: 'failed', score: 0, created_at: at, updated_at: at });
  const f = await historyFixture(t, () => attemptsPage([failedRow(63116, '2026-11-05T04:03:27Z'), failedRow(62912, '2026-11-04T10:00:00Z')]), state);
  const rows = historyRows(f.panel);
  assert.match(rows[0], /提交 #63116 .* · 提交未完成 · — 未收到评测包，需重新提交 本对话/);
  assert.match(rows[1], /提交 #62912 .* · 评测未通过 · — 失败 未关联到对话/);
  const tones = findAll(f.panel, (node) => node.type === 'li').map((li) => f.find(li, (node) => node.props?.className === 'pg-badge').props['data-tone']);
  assert.deepEqual(tones, ['error', 'error']);
  // The task row and the drawer summary say the same for #63116.
  const g = await localizedFixture(t);
  const views = taskViews(g, state, g.zh);
  assert.equal(views.summary, '提交 #63116 · 未收到评测包，需重新提交 · 提交未完成 · —');
});

test('#58: an earlier submission of the task the platform closed keeps its history label after a newer submission, with an empty store', async (t) => {
  const closed = confirmedReceipt(63116, '2026-11-05T04:03:30.000Z', { ok: false, status: 'pending_review', bundleStatus: undefined, stage: 'upload', score: 0,
    scoringState: { state: 'failed', scoreIsFinal: false }, bundleNotReceived: true,
    error: { code: 'upload_failed', reason: 'bundle_rejected', message: '评测包未通过评测 Worker 的校验。' } });
  const state = withReceipt(withReceipt(historyTask(), closed), confirmedReceipt(63200, '2026-11-05T08:00:00.000Z'));
  assert.equal(state.receipt.attemptId, 63200);
  assert.deepEqual(state.bundleClosedIds, [63116]);
  const row = (id, scoring, at) => ({ id, challenge_id: 'fixture', status: scoring === 'failed' ? 'pending_review' : 'submitted', scoring_state: scoring, score: 0, created_at: at, updated_at: at });
  const f = await historyFixture(t, () => attemptsPage([row(63200, 'queued', '2026-11-05T08:00:00Z'), row(63116, 'failed', '2026-11-05T04:03:27Z')]), state);
  const rows = historyRows(f.panel);
  assert.match(rows[0], /提交 #63200 .* · 评测中 · — 排队中 本对话/);
  assert.match(rows[1], /提交 #63116 .* · 提交未完成 · — 未收到评测包，需重新提交 本对话/);
});

test('#58: a submission whose upload failed is polled until the platform closes it as "bundle missing" or scores it', async (t) => {
  const awaitingReceipt = { status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false }, scoringQueue: { stage: 'awaiting_receipt' } };
  const platform = new Map([[63167, awaitingReceipt], [63200, awaitingReceipt]]);
  const h = await refreshHarness(t, [['a', uploadFailed(63167)], ['b', uploadFailed(63200)],
    ['c', uploadFailed(63116, { status: 'pending_review', scoringState: { state: 'failed', scoreIsFinal: false }, bundleNotReceived: true })]], platform);
  h.flush();
  // The marked submissions are polled; the one the platform already closed is not.
  assert.deepEqual(h.calls.map((call) => call.id), [63167, 63200]);
  await h.settled();
  const badge = (id) => h.rows().find((row) => row.id === id).badge;
  assert.deepEqual(['a', 'b', 'c'].map(badge), ['评测包未上传', '评测包未上传', '未收到评测包，需重新提交']);
  h.tick(twoMinutes);
  assert.deepEqual(h.calls.map((call) => call.id), [63167, 63200, 63167, 63200]);
  await h.settled();
  // The platform closes #63167; #63200 was re-uploaded elsewhere and gets a final score.
  platform.set(63167, { status: 'pending_review', score: 0, scoringState: { state: 'failed', scoreIsFinal: false }, bundleNotReceived: true });
  platform.set(63200, finalAttempt(70));
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 6);
  await h.settled();
  assert.deepEqual(['a', 'b'].map(badge), ['未收到评测包，需重新提交', '评分完成']);
  // Nothing is left to wait for: polling stops.
  assert.equal(h.document.listeners.size, 0);
  h.tick(twoMinutes * 3);
  assert.equal(h.calls.length, 6);
});

test('evaluation_failed and transient late_scored 0-score render consistently in zh and en', async (t) => {
  const createdAt = '2026-12-10T10:00:00Z';
  const createdMs = Date.parse(createdAt);
  t.mock.timers.enable({ apis: ['Date'], now: createdMs + 60_000 });
  const task = { challengeId: 'fixture', title: 'Fixture', mode: 'participate' };

  const cases = [
    ['evaluation_failed status', { attemptId: 30, ok: true, status: 'evaluation_failed', score: 0, bundleStatus: 'ready' },
      view('评测未通过', '评测失败', 'error', '—', undefined)],
    ['evaluation_failed execStatus with ready bundle', { attemptId: 31, ok: true, status: 'submitted', score: 0, bundleStatus: 'ready', execStatus: 'evaluation_failed' },
      view('评测未通过', '评测失败', 'error', '—', undefined)],
    ['transient late_scored 0-score within 10 minutes', { attemptId: 32, ok: true, status: 'late_scored', score: 0, createdAt, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 } },
      view('评测中', '评测中', 'evaluating', '—', awaiting)],
    ['late_scored 0-score with execStatus settles immediately', { attemptId: 33, ok: true, status: 'late_scored', score: 0, createdAt, execStatus: 'succeeded', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 } },
      view('已出最终分（赛后）', '评分完成', 'scored', '0 分', finalLine(0))],
    ['late_scored 0-score with zeroReason settles immediately', { attemptId: 34, ok: true, status: 'late_scored', score: 0, createdAt, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0, zeroReason: 'timeout' } },
      view('已出最终分（赛后）', '评分完成', 'scored', '0 分', finalLine(0))],
  ];

  for (const [name, receipt, expected] of cases) {
    const f = await localizedFixture(t);
    const views = taskViews(f, { task, prepared: null, receipt }, f.zh);
    assert.deepEqual({ stage: views.stage, badge: views.badge, tone: views.tone, score: views.score, card: views.card }, expected, name);
  }

  const english = await localizedFixture(t);
  const enFailed = taskViews(english, { task, prepared: null, receipt: cases[0][1] }, english.en);
  assert.equal(enFailed.summary, 'Submission #30 · Evaluation failed · Evaluation not passed · —');

  // After 10 minutes, both raw and previously-normalized transient late_scored 0-score receipts settle as final (after deadline).
  t.mock.timers.setTime(createdMs + 11 * 60 * 1000);
  for (const receipt of [
    cases[2][1],
    { ...cases[2][1], scoringState: { state: 'final', scoreIsFinal: false } },
  ]) {
    const afterWindow = await localizedFixture(t);
    const settled = taskViews(afterWindow, { task, prepared: null, receipt }, afterWindow.zh);
    assert.deepEqual({ stage: settled.stage, badge: settled.badge, tone: settled.tone, score: settled.score, card: settled.card },
      view('已出最终分（赛后）', '评分完成', 'scored', '0 分', finalLine(0)));
  }

  // A future-dated createdAt (negative age) is never treated as transient, for both raw and normalized receipts.
  t.mock.timers.setTime(createdMs - 60_000);
  for (const receipt of [
    cases[2][1],
    { ...cases[2][1], scoringState: { state: 'final', scoreIsFinal: false } },
  ]) {
    const futureView = await localizedFixture(t);
    const futureSettled = taskViews(futureView, { task, prepared: null, receipt }, futureView.zh);
    assert.deepEqual({ stage: futureSettled.stage, badge: futureSettled.badge, tone: futureSettled.tone, score: futureSettled.score, card: futureSettled.card },
      view('已出最终分（赛后）', '评分完成', 'scored', '0 分', finalLine(0)));
  }

  // A receipt with lateZeroSettled: true stays final even if the clock is rolled back inside the 10-minute window.
  t.mock.timers.setTime(createdMs + 60_000);
  const rolledBackView = await localizedFixture(t);
  const latched = taskViews(rolledBackView, { task, prepared: null, receipt: { ...cases[2][1], lateZeroSettled: true } }, rolledBackView.zh);
  assert.deepEqual({ stage: latched.stage, badge: latched.badge, tone: latched.tone, score: latched.score, card: latched.card },
    view('已出最终分（赛后）', '评分完成', 'scored', '0 分', finalLine(0)));
});
