import assert from 'node:assert/strict';
import test from 'node:test';
import { workflowProjection } from '../../lib/workflow.js';
import {
  finalAttempt,
  findAll,
  historyRows,
  isHistory,
  refreshHarness,
  rerender,
  settle,
  text,
  twoMinutes,
  view,
  withReceipt,
} from './harness.mjs';

const queuedAttempt = { status: 'queued', score: 0, scoringState: { state: 'queued', scoreIsFinal: false, provisionalScore: 0 } };

const evaluatingAttempt = { status: 'scoring', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 41 } };

const receiptOf = (attemptId, attempt = queuedAttempt) => ({ attemptId, ok: true, ...attempt });

function replayResults(session, fields) {
  const state = session.projectionValues.playgroundTask;
  const receipt = { ...state.receipt, ...fields };
  const next = workflowProjection.apply(state, { type: 'tool/result', data: { meta: { playgroundWorkflow: { kind: 'results', receipt } } } });
  assert.equal(next.receipt, receipt);
  session.projectionValues.playgroundTask = next;
}

function openRefreshHistory(harness, sessionId, items) {
  const { f, view } = harness;
  const row = f.find(view.tree, (node) => node.type?.name === 'TaskSummaryRow' && node.props.session.id === sessionId);
  f.find(f.render(row.type, row.props), (node) => node.props?.className === 'pg-task-row-select').props.onClick();
  harness.flush();
  const query = async () => ({ items });
  return () => {
    const drawer = f.find(view.tree, (node) => node.type?.name === 'TaskDetailDrawer');
    return f.find(f.render(drawer.type, { ...drawer.props, query }), isHistory);
  };
}

test('queued Agent-reported attempts keep their report and poll until the platform scores them', async (t) => {
  const platform = new Map([[7, queuedAttempt], [8, queuedAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(7, { ...queuedAttempt, submissionState: 'created' })],
    ['b', receiptOf(8, { ...queuedAttempt, submissionState: 'uploaded' })]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.badge), ['已创建，上传未确认', 'Agent 报告已上传']);
  assert.deepEqual(h.calls.map((call) => call.id), [7, 8]);
  platform.set(7, finalAttempt(70)); platform.set(8, finalAttempt(80));
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['70 分', '80 分']);
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 4);
});

test('workbench refresh accepts stronger Worker evidence at the same attempt revision', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const workerReceivedAt = '2026-10-02T12:01:00Z';
  const queued = { ...queuedAttempt, updatedAt, scoringQueue: { stage: 'awaiting_receipt' } };
  const platform = new Map([[7, queued]]);
  const h = await refreshHarness(t, [['a', receiptOf(7, { ...queued, submissionState: 'created' })],
    ['b', receiptOf(7, { ...queued, submissionState: 'uploaded' })]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  const refresh = async (attempt) => {
    platform.set(7, { ...attempt, updatedAt });
    await h.button().props.onClick();
    await h.settled();
  };

  h.flush();
  await h.settled();
  assert.deepEqual(shown(), [['已创建，上传未确认', '—'], ['Agent 报告已上传', '—']]);

  await refresh({ ...queuedAttempt, scoringQueue: { stage: 'queued', workerReceivedAt } });
  assert.deepEqual(shown(), [['排队中', '—'], ['排队中', '—']]);
  await refresh({ ...queuedAttempt, scoringState: { state: 'queued', provisionalScore: 41 } });
  assert.deepEqual(shown(), [['排队中', '参考 41'], ['排队中', '参考 41']]);
  await refresh({ ...queuedAttempt, scoringQueue: { stage: 'queued', workerReceivedAt } });
  assert.deepEqual(shown(), [['排队中', '参考 41'], ['排队中', '参考 41']]);
  const evaluating = { ...evaluatingAttempt, scoringQueue: { stage: 'received', workerReceivedAt } };
  await refresh(evaluating);
  assert.deepEqual(shown(), [['评测中', '参考 41'], ['评测中', '参考 41']]);
  await refresh(queued);
  assert.deepEqual(shown(), [['评测中', '参考 41'], ['评测中', '参考 41']]);

  const provisional = { status: 'scoring', score: 0,
    scoringState: { state: 'provisional', scoreIsFinal: false, provisionalScore: 63, workerStatus: 'harbor_scored' } };
  await refresh(provisional);
  assert.deepEqual(shown(), [['暂存分', '参考 63'], ['暂存分', '参考 63']]);
  await refresh(evaluating);
  assert.deepEqual(shown(), [['暂存分', '参考 63'], ['暂存分', '参考 63']]);
  await refresh({ ...provisional, scoringState: { ...provisional.scoringState, provisionalScore: 0 } });
  assert.deepEqual(shown(), [['暂存分', '参考 0'], ['暂存分', '参考 0']]);
  await refresh({ status: 'scoring', score: 0, scoringQueue: { stage: 'received', workerReceivedAt },
    scoringState: { state: 'evaluating', scoreIsFinal: false, workerStatus: 'trace_scoring' } });
  assert.deepEqual(shown(), [['评测中', '—'], ['评测中', '—']]);
  await refresh(provisional);
  assert.deepEqual(shown(), [['评测中', '—'], ['评测中', '—']]);

  platform.set(7, { ...finalAttempt(80), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '80 分'], ['评分完成', '80 分']]);
  const before = h.calls.length;
  h.tick(twoMinutes);
  assert.equal(h.calls.length, before);

  await refresh(evaluating);
  await refresh(finalAttempt(60));
  assert.deepEqual(shown(), [['评分完成', '80 分'], ['评分完成', '80 分']]);
});

test('opening the workbench retains evaluating receipts against an older queue response', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const platform = new Map([[7, { ...queuedAttempt, updatedAt }]]);
  const h = await refreshHarness(t, [['task', receiptOf(7, { ...evaluatingAttempt, updatedAt })]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);
});

test('a later Worker job for the same submission reopens its final score and resumes polling', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const job = (received) => ({ status: 'submitted', updatedAt, scoringState: { state: 'queued', scoreIsFinal: false },
    scoringQueue: { stage: 'queued', submittedAt: updatedAt, workerReceivedAt: received } });
  const first = job('2026-10-02T12:01:00Z');
  const second = job('2026-10-02T13:02:00Z');
  const platform = new Map([[7, first]]);
  const h = await refreshHarness(t, [['task', receiptOf(7, first)]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  h.flush();
  await h.settled();
  platform.set(7, { ...finalAttempt(80), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '80 分']]);

  platform.set(7, second);
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(shown(), [['排队中', '—']]);
  platform.set(7, { ...first, ...evaluatingAttempt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['排队中', '—']]);
  platform.set(7, { ...finalAttempt(52), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '52 分']]);
});

test('an Agent result from the prior Worker job leaves the re-upload queued and polling', async (t) => {
  const firstAt = '2026-10-02T12:00:00Z';
  const secondAt = '2026-10-02T13:00:00Z';
  const firstWorker = '2026-10-02T12:01:00Z';
  const secondWorker = '2026-10-02T13:02:00Z';
  const first = { ...queuedAttempt, updatedAt: firstAt, scoringQueue: { stage: 'queued', workerReceivedAt: firstWorker } };
  const second = { ...queuedAttempt, updatedAt: secondAt, scoringQueue: { stage: 'queued', workerReceivedAt: secondWorker } };
  const finalizedFirst = { ...finalAttempt(81), updatedAt: firstAt };
  const platform = new Map([[7, second]]);
  const receipt = receiptOf(7, { ...first, trackedAt: firstAt, submissionState: 'running', agentReport: { state: 'uploaded', message: 'Uploaded' } });
  const h = await refreshHarness(t, [['task', receipt]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  h.flush();
  await h.settled();
  assert.deepEqual(shown(), [['排队中', '—']]);

  replayResults(h.sessions[0], { ...finalizedFirst, scoringQueue: undefined, lastWorkerReceivedAt: firstWorker, submissionState: 'final' });
  h.flush();
  assert.deepEqual(shown(), [['排队中', '—']]);
  const history = openRefreshHistory(h, 'task', [{ id: 7, ...finalizedFirst }]);
  assert.match(historyRows(await h.f.mount(history()))[0], /评测中 · — 排队中/);

  platform.set(7, finalizedFirst);
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(shown(), [['排队中', '—']]);
  platform.set(7, { ...finalAttempt(52), updatedAt: secondAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.calls.length, 3);
  assert.deepEqual(shown(), [['评分完成', '52 分']]);
  const scored = history();
  assert.match(historyRows(h.f.render(scored.type, scored.props))[0], /已出最终分 · 52 分/);
});

test('an equivalent Agent result preserves the final score in the loaded submission history', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const workerReceivedAt = '2026-10-02T12:01:00Z';
  const queued = { ...queuedAttempt, updatedAt, scoringQueue: { stage: 'queued', workerReceivedAt } };
  const final = { ...finalAttempt(81), updatedAt };
  const receipt = receiptOf(7, { ...queued, trackedAt: updatedAt, submissionState: 'running', agentReport: { state: 'uploaded', message: 'Uploaded' } });
  const h = await refreshHarness(t, [['task', receipt]], new Map([[7, final]]));
  h.flush();
  await h.settled();
  const history = openRefreshHistory(h, 'task', [{ id: 7, ...queued }, { id: 8, ...queued }]);
  const before = history();
  assert.match(historyRows(await h.f.mount(before))[1], /提交 #7 .* · 已出最终分 · 81 分/);
  const effects = h.f.effects.splice(0);

  replayResults(h.sessions[0], { ...final, scoringQueue: undefined, lastWorkerReceivedAt: workerReceivedAt, submissionState: 'final' });
  h.flush();
  const after = history();
  assert.equal(after.props.key, before.props.key);
  const rendered = rerender(h.f, after, effects);
  assert.equal(rendered.ran, 0);
  assert.match(historyRows(rendered.tree)[1], /提交 #7 .* · 已出最终分 · 81 分/);
  assert.match(historyRows(rendered.tree)[0], /提交 #8 .* · 评测中 · — 排队中/);
});

test('replaying a final Agent receipt without Worker timestamps preserves later jobs and their scores', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const job = (workerReceivedAt) => ({ ...queuedAttempt, updatedAt, scoringQueue: { stage: 'queued', workerReceivedAt } });
  const first = job('2026-10-02T12:01:00Z');
  const second = job('2026-10-02T13:02:00Z');
  const final = { ...finalAttempt(81), updatedAt };
  const receipt = receiptOf(7, { ...queuedAttempt, updatedAt, trackedAt: updatedAt, submissionState: 'uploaded' });
  const platform = new Map([[7, first]]);
  const h = await refreshHarness(t, [['task', receipt]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  const replay = (fields) => {
    replayResults(h.sessions[0], { ...final, submissionState: 'final', ...fields });
    h.flush();
  };
  h.flush();
  await h.settled();
  const history = openRefreshHistory(h, 'task', [{ id: 7, ...first }]);
  await h.f.mount(history());
  const historyRow = () => {
    const element = history();
    return historyRows(h.f.render(element.type, element.props))[0];
  };
  platform.set(7, final);
  h.tick(twoMinutes);
  await h.settled();
  platform.set(7, second);
  h.control.hold = true;
  const refresh = h.button().props.onClick();
  replay();
  assert.deepEqual(shown(), [['评分完成', '81 分']]);
  assert.match(historyRow(), /已出最终分 · 81 分/);

  h.control.hold = false;
  h.release();
  await refresh;
  await h.settled();
  replay({ updatedAt: '2026-10-02T20:00:00+08:00', scoringState: { displayScore: 81, scoreIsFinal: true, state: 'final' } });
  assert.deepEqual(shown(), [['排队中', '—']]);
  assert.match(historyRow(), /评测中 · — 排队中/);

  platform.set(7, { ...finalAttempt(52), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  replay();
  assert.deepEqual(shown(), [['评分完成', '52 分']]);
  assert.match(historyRow(), /已出最终分 · 52 分/);
  assert.equal(h.calls.length, 4);
});

test('an Agent final score can settle a provisional job before the workbench sees its re-upload', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const first = { ...queuedAttempt, updatedAt, scoringQueue: { stage: 'queued', workerReceivedAt: '2026-10-02T12:01:00Z' } };
  const second = { ...first, scoringQueue: { stage: 'queued', workerReceivedAt: '2026-10-02T13:02:00Z' } };
  const platform = new Map([[7, first]]);
  const receipt = receiptOf(7, { ...queuedAttempt, updatedAt, trackedAt: updatedAt, submissionState: 'uploaded' });
  const h = await refreshHarness(t, [['task', receipt]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  h.flush();
  await h.settled();
  const history = openRefreshHistory(h, 'task', [{ id: 7, ...first }, { id: 6, ...finalAttempt(67) }]);
  const initialHistory = history();
  await h.f.mount(initialHistory);
  const renderedHistory = () => {
    const element = history();
    assert.equal(element.props.key, initialHistory.props.key);
    return historyRows(h.f.render(element.type, element.props));
  };

  platform.set(7, { status: 'scoring', score: 0, updatedAt,
    scoringState: { state: 'provisional', scoreIsFinal: false, provisionalScore: 63 } });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['暂存分', '参考 63']]);

  replayResults(h.sessions[0], { ...finalAttempt(81), updatedAt, submissionState: 'final' });
  h.flush();
  assert.deepEqual(shown(), [['评分完成', '81 分']]);
  assert.match(renderedHistory()[0], /提交 #7 .* · 已出最终分 · 81 分/);

  platform.set(7, second);
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(shown(), [['排队中', '—']]);
  const queuedHistory = renderedHistory();
  assert.match(queuedHistory[0], /提交 #7 .* · 评测中 · — 排队中/);
  assert.match(queuedHistory[1], /提交 #6 .* · 已出最终分 · 67 分/);

  platform.set(7, { ...finalAttempt(52), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '52 分']]);
  assert.match(renderedHistory()[0], /提交 #7 .* · 已出最终分 · 52 分/);
  assert.equal(h.calls.length, 4);
});

test('a shared lookup begun before a reported re-upload cannot settle the new receipt', async (t) => {
  const updatedAt = '2026-10-02T12:00:00Z';
  const queued = { ...queuedAttempt, updatedAt, submissionState: 'uploaded' };
  const receipt = receiptOf(7, { ...queued, trackedAt: '2026-10-02T12:01:00Z' });
  const platform = new Map([[7, { ...finalAttempt(80), updatedAt }]]);
  const h = await refreshHarness(t, [['original', receipt], ['retry', receipt]], platform);
  const shown = () => h.rows().map(({ badge, score }) => [badge, score]);
  h.control.hold = true;
  h.flush();
  assert.equal(h.calls.length, 1);
  h.sessions[1].projectionValues.playgroundTask.receipt = { ...receipt, trackedAt: '2026-10-02T14:00:00Z' };
  h.flush();
  h.control.hold = false;
  h.release();
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '80 分'], ['Agent 报告已上传', '—']]);

  const history = openRefreshHistory(h, 'retry', [{ id: 7, ...queuedAttempt, updatedAt }]);
  const historyRow = async () => {
    return historyRows(await h.f.mount(history()))[0];
  };
  assert.match(await historyRow(), /评测中 · — 排队中/);

  platform.set(7, { ...evaluatingAttempt, updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '80 分'], ['评测中', '参考 41']]);
  platform.set(7, { ...finalAttempt(55), updatedAt });
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(shown(), [['评分完成', '80 分'], ['评分完成', '55 分']]);
  assert.match(await historyRow(), /已出最终分 · 55 分/);
});

test('workbench refresh isolates identical attempt numbers across platforms and challenges', async (t) => {
  const original = 'https://original.example/api';
  const active = 'https://active.example/api';
  const platform = new Map([[7, { id: 7, baseUrl: active, challengeId: 'fixture', ...finalAttempt(80) }]]);
  const h = await refreshHarness(t, [['old', receiptOf(7)], ['other-challenge', receiptOf(7)], ['current', receiptOf(7)]], platform);
  const [old, other, current] = h.sessions.map((session) => session.projectionValues.playgroundTask.task);
  old.baseUrl = original;
  other.baseUrl = active; other.challengeId = 'other';
  current.baseUrl = active;
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.id, row.score]), [['old', '—'], ['other-challenge', '—'], ['current', '80 分']]);
  assert.match(h.status(), /刷新失败/);
});

test('one workbench lookup refreshes both final and queued receipts for the same attempt', async (t) => {
  const platform = new Map([[7, finalAttempt(80)]]);
  const h = await refreshHarness(t, [['final', receiptOf(7, finalAttempt(70))], ['queued', receiptOf(7)]], platform);
  const saved = JSON.stringify(h.sessions);
  h.flush();
  await h.settled();
  assert.deepEqual(h.calls.map((call) => call.id), [7]);
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge, row.score]), [
    ['final', '评分完成', '80 分'], ['queued', '评分完成', '80 分'],
  ]);
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 1);
  assert.equal(JSON.stringify(h.sessions), saved);
});

test('one workbench lookup preserves the newer final receipt while updating a queued copy', async (t) => {
  const older = '2026-10-02T12:00:00Z';
  const newer = '2026-10-02T14:00:00Z';
  const platform = new Map([[7, { ...finalAttempt(70), updatedAt: older }]]);
  const h = await refreshHarness(t, [['final', receiptOf(7, { ...finalAttempt(90), updatedAt: newer })],
    ['queued', receiptOf(7, { ...queuedAttempt, updatedAt: older })]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.calls.map((call) => call.id), [7]);
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge, row.score]), [
    ['final', '评分完成', '90 分'], ['queued', '评分完成', '70 分'],
  ]);

  platform.set(7, { ...finalAttempt(70), updatedAt: '2026-10-02T22:00:00+08:00' });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['90 分', '70 分']);

  platform.set(7, { ...evaluatingAttempt, updatedAt: '2026-10-02T22:00:00+08:00' });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['90 分', '70 分']);

  platform.set(7, { ...evaluatingAttempt, updatedAt: '2026-10-03T14:00:00Z' });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['参考 41', '参考 41']);
  assert.deepEqual(h.calls.map((call) => call.id), [7, 7, 7, 7]);
});

test('workbench refresh keeps each accepted attempt revision through stale shared responses', async (t) => {
  const at = (hour) => `2026-10-02T${hour}:00:00Z`;
  const platform = new Map([[7, { ...finalAttempt(90), updatedAt: at('12') }]]);
  const h = await refreshHarness(t, [['final', receiptOf(7, { ...finalAttempt(90), updatedAt: at('08') })],
    ['other', receiptOf(7, { ...queuedAttempt, updatedAt: at('08') })]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['90 分', '90 分']);

  h.sessions[1].projectionValues.playgroundTask.receipt = receiptOf(7, { ...queuedAttempt, updatedAt: at('08'), trackedAt: at('13') });
  h.flush();
  platform.set(7, { ...queuedAttempt, updatedAt: at('09') });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['90 分', '—']);

  platform.set(7, { ...finalAttempt(70), updatedAt: at('12') });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['90 分', '70 分']);

  platform.set(7, { ...evaluatingAttempt, updatedAt: at('13') });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['参考 41', '参考 41']);

  platform.set(7, { ...queuedAttempt, updatedAt: at('13') });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.score), ['参考 41', '参考 41']);
  assert.deepEqual(h.calls.map((call) => call.id), [7, 7, 7, 7, 7]);
});

test('the workbench refreshes unscored submissions now and every two minutes, and stops once all have a result', async (t) => {
  const platform = new Map([[61, queuedAttempt], [63, evaluatingAttempt]]);
  const h = await refreshHarness(t, [
    ['a', receiptOf(61)], ['b', receiptOf(62, finalAttempt(80))], ['c', receiptOf(61)], ['d', receiptOf(63, evaluatingAttempt)],
    ['e', receiptOf(64, { status: 'failed', scoringState: { state: 'failed', scoreIsFinal: false } })],
    ['f', { attemptId: 65, ok: false, stage: 'upload' }], ['g', { ok: true, status: 'queued' }],
  ], platform);
  h.flush();
  // The first round runs when the workbench opens; each submission is requested once, and only unscored ones.
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63]);
  assert.ok(h.calls.every((call) => call.route === '/api' && call.endpoint === 'playgroundQueries/query'
    && JSON.stringify(call.payload) === JSON.stringify({ args: { input: { action: 'attempt', attemptId: call.id, challengeId: 'fixture' } } })));
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:05');
  h.tick(twoMinutes);
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63, 61, 63]);
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:07');
  platform.set(61, finalAttempt(80)); platform.set(63, finalAttempt(55));
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 6);
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:09');
  assert.deepEqual(h.rows().filter((row) => ['a', 'c', 'd'].includes(row.id)).map((row) => [row.badge, row.score]),
    [['评分完成', '80 分'], ['评分完成', '80 分'], ['评分完成', '55 分']]);
  // Nothing is left to wait for: the interval and the visibility listener are gone.
  assert.equal(h.document.listeners.size, 0);
  h.tick(twoMinutes * 5);
  assert.equal(h.calls.length, 6);
});

test('polling pauses while the page is hidden and resumes when it is visible again', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, queuedAttempt]]), { visibility: 'hidden' });
  h.flush();
  h.tick(twoMinutes * 2);
  assert.equal(h.calls.length, 0);
  h.document.setVisibility('visible');
  assert.equal(h.calls.length, 1);
  await h.settled();
  h.document.setVisibility('hidden');
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 1);
});

test('becoming visible starts a round only when the previous one began more than 30 seconds ago, and the interval is separate', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, queuedAttempt]]));
  h.flush();
  await h.settled();
  assert.equal(h.calls.length, 1);
  // 10 seconds after the opening round: switching tabs back and forth requests nothing.
  h.tick(10000);
  h.document.setVisibility('hidden');
  h.document.setVisibility('visible');
  assert.equal(h.calls.length, 1);
  // 35 seconds in, the event alone starts a round; the interval is still 85 seconds away.
  h.tick(25000);
  h.document.setVisibility('hidden');
  assert.equal(h.calls.length, 1);
  h.document.setVisibility('visible');
  assert.equal(h.calls.length, 2);
  await h.settled();
  // The interval keeps its own schedule: it fires 120 seconds after the opening, not after the event.
  h.tick(84000);
  assert.equal(h.calls.length, 2);
  h.tick(1000);
  assert.equal(h.calls.length, 3);
});

test('closing the workbench stops polling and cancels the request in flight', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, finalAttempt(80)]]));
  h.control.hold = true;
  h.flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].signal.aborted, false);
  h.unmount();
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.document.listeners.size, 0);
  h.tick(twoMinutes * 3);
  assert.equal(h.calls.length, 1);
  h.release();
  await settle();
  assert.equal(h.calls.length, 1);
});

test('a refresh never overlaps another, and the button is disabled while one is running', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, queuedAttempt]]));
  h.control.hold = true;
  h.flush();
  assert.equal(h.calls.length, 1);
  assert.deepEqual([h.button().props.disabled, text(h.button())], [true, '正在刷新…']);
  h.tick(twoMinutes);
  h.button().props.onClick();
  assert.equal(h.calls.length, 1);
  h.release();
  await h.settled();
  assert.deepEqual([h.button().props.disabled, text(h.button())], [false, '刷新']);
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 2);
});

test('the refresh button requests the latest submission of every task at once and never lowers a final result', async (t) => {
  const platform = new Map([[61, queuedAttempt], [62, queuedAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(61)], ['b', receiptOf(62, finalAttempt(80))]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.calls.map((call) => call.id), [61]);
  h.button().props.onClick();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 61, 62]);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge, row.score]), [['a', '排队中', '—'], ['b', '评分完成', '80 分']]);
});

test('archived tasks are neither polled nor read by the refresh button', async (t) => {
  const platform = new Map([[61, queuedAttempt], [62, queuedAttempt], [63, queuedAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(61)], ['b', receiptOf(62)], ['c', receiptOf(63)]], platform, { archived: ['b'] });
  h.flush();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63]);
  await h.settled();
  h.tick(twoMinutes);
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63, 61, 63]);
  await h.settled();
  h.button().props.onClick();
  assert.deepEqual(h.calls.map((call) => call.id).slice(4), [61, 63]);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.id), ['a', 'c']);
});

test('a task with a pending submission can be archived, is not polled while archived, and is polled again after restore', async (t) => {
  const archived = [];
  const uiWorkspace = {
    archiveSession: async (id) => { archived.push(id); },
    unarchiveSession: async (id) => { archived.splice(archived.indexOf(id), 1); },
  };
  const platform = new Map([[61, queuedAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(61)]], platform, { archived, uiWorkspace });
  const actions = h.f.registrations.get('playground.library').definition.inject();
  h.flush();
  assert.deepEqual(h.calls.map((call) => call.id), [61]);
  await h.settled();
  assert.deepEqual(await actions.archiveTask('a'), { ok: true });
  h.flush();
  assert.deepEqual(h.rows(), []);
  assert.equal(h.button(), undefined, 'no refresh button without a task in the overview');
  h.tick(twoMinutes);
  await h.settled();
  assert.deepEqual(h.calls.map((call) => call.id), [61], 'the interval does not read an archived task');
  assert.deepEqual(await actions.unarchiveTask('a'), { ok: true });
  h.flush();
  // The receipt is untouched by the archive: the card is back with its pending state.
  assert.deepEqual(h.rows(), [{ id: 'a', badge: '排队中', score: '—' }]);
  assert.equal(h.sessions[0].projectionValues.playgroundTask.receipt.attemptId, 61);
  h.tick(twoMinutes);
  assert.deepEqual(h.calls.map((call) => call.id), [61, 61], 'polling resumes after restore');
});

test('a failed refresh keeps the last results, reports the last good time without raw errors, and retries on the next interval', async (t) => {
  const platform = new Map([[61, evaluatingAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(61)]], platform);
  h.flush();
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:05');
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);
  platform.set(61, new Error('Bearer secret-token at C:\\Users\\someone\\.config'));
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.status(), '刷新失败，显示的是 09:05 的状态');
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);
  assert.doesNotMatch(text(h.view.tree), /secret-token|Users|Bearer/);
  platform.set(61, finalAttempt(80));
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 3);
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:09');
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评分完成', '80 分']]);
});

test('a refresh that fails before any success says the task records are shown', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, new Error('Bearer secret-token')]]));
  h.flush();
  await h.settled();
  assert.equal(h.status(), '刷新失败，显示的是任务记录中的状态');
  assert.doesNotMatch(text(h.view.tree), /secret-token/);
});

test('a refreshed final score reaches the task row and the drawer summary without touching any session', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, finalAttempt(80)]]));
  const before = JSON.stringify(h.sessions);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评分完成', '80 分']]);
  const element = findAll(h.view.tree, (node) => node.type?.name === 'TaskSummaryRow')[0];
  h.f.find(h.f.render(element.type, element.props), (node) => node.props?.className === 'pg-task-row-select').props.onClick();
  h.flush();
  const drawer = h.f.find(h.view.tree, (node) => node.type?.name === 'TaskDetailDrawer');
  const selected = h.f.find(h.f.render(drawer.type, drawer.props), (node) => node.type?.name === 'SelectedTask');
  const workflow = h.f.render(selected.type, selected.props);
  const summary = h.f.find(h.f.render(workflow.type, workflow.props), (node) => node.type === 'summary' && text(node).startsWith('提交 #'));
  assert.equal(text(summary), '提交 #61 · 评分完成 · 已出最终分 · 80 分');
  assert.equal(JSON.stringify(h.sessions), before);
});

test('a task finishing neither requests again nor resets the interval for the tasks still pending', async (t) => {
  const platform = new Map([[61, queuedAttempt], [63, queuedAttempt]]);
  const h = await refreshHarness(t, [['a', receiptOf(61)], ['b', receiptOf(63)]], platform);
  h.control.hold = true;
  h.flush();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63]);
  // The round takes 90 seconds; 61 comes back final and 63 does not.
  h.tick(90000);
  platform.set(61, finalAttempt(80));
  h.control.hold = false;
  h.release();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge]), [['a', '评分完成'], ['b', '排队中']]);
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63]);
  // The next round is still due 120 seconds after the first one began, and asks for 63 only.
  h.tick(29000);
  assert.equal(h.calls.length, 2);
  h.tick(1000);
  assert.deepEqual(h.calls.map((call) => call.id), [61, 63, 63]);
});

test('failed and rejected receipts stay failed or rejected against a lookup that is not final', async (t) => {
  const platform = new Map([[61, queuedAttempt], [62, evaluatingAttempt]]);
  const h = await refreshHarness(t, [
    ['a', receiptOf(61, { status: 'failed', scoringState: { state: 'failed', scoreIsFinal: false } })],
    ['b', receiptOf(62, { status: 'rejected', scoringState: { state: 'rejected', scoreIsFinal: false } })],
  ], platform);
  h.flush();
  assert.equal(h.calls.length, 0);
  h.button().props.onClick();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 62]);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['失败', '—'], ['未通过', '—']]);
});

test('a confirmed re-upload ignores the previous receipt cache even with the same tracking stamp', async (t) => {
  const platform = new Map([[61, { status: 'failed', scoringState: { state: 'failed', scoreIsFinal: false } }]]);
  const trackedAt = '2026-10-02T12:00:00Z';
  const receipt = receiptOf(61, { ...queuedAttempt, trackedAt, confirmedAt: trackedAt });
  const h = await refreshHarness(t, [['a', receipt]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => row.badge), ['失败']);
  const session = h.sessions[0];
  session.projectionValues.playgroundTask = withReceipt(session.projectionValues.playgroundTask, { ...receipt, confirmedAt: '2026-10-02T13:00:00Z' });
  h.flush();
  assert.deepEqual(h.rows().map((row) => row.badge), ['排队中']);
  // It is unscored again, so it is read again on the next round.
  platform.set(61, finalAttempt(80));
  h.tick(twoMinutes);
  assert.equal(h.calls.length, 2);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评分完成', '80 分']]);
});

test('a newer receipt saved by a result query is not overwritten by an older stored lookup', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, queuedAttempt]]));
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['排队中', '—']]);
  h.sessions[0].projectionValues.playgroundTask.receipt = receiptOf(61, evaluatingAttempt);
  h.flush();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);
});

test('an attempt that omits fields keeps the values of the receipt', async (t) => {
  const receipt = { attemptId: 61, ok: true, status: 'queued', bundleStatus: 'ready', scoringState: { state: 'evaluating', scoreIsFinal: false, provisionalScore: 41 } };
  const h = await refreshHarness(t, [['a', receipt]], new Map([[61, { status: 'scoring' }]]));
  h.flush();
  await h.settled();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);
});

test('awaiting_review is polled like pending_review, and an incomplete bundle is not', async (t) => {
  const h = await refreshHarness(t, [
    ['a', { attemptId: 61, ok: true, status: 'awaiting_review' }],
    ['b', { attemptId: 62, ok: true, status: 'submitted', scoringState: { state: 'awaiting_review' } }],
    ['c', { attemptId: 63, ok: true, status: 'pending_review' }],
    ['d', { attemptId: 64, ok: true, status: 'awaiting_review', bundleStatus: 'incomplete' }],
  ], new Map([[61, finalAttempt(70)], [62, finalAttempt(71)], [63, finalAttempt(72)]]));
  h.flush();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 62, 63]);
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.id, row.score]), [['a', '70 分'], ['b', '71 分'], ['c', '72 分'], ['d', '—']]);
});

test('pending submissions that appear after the workbench opened are read once, without a second opening round', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61, finalAttempt(80))]], new Map([[61, queuedAttempt]]));
  h.flush();
  assert.equal(h.calls.length, 0);
  h.sessions[0].projectionValues.playgroundTask.receipt = receiptOf(61);
  h.flush();
  assert.equal(h.calls.length, 1);
  await h.settled();
  h.sessions[0].projectionValues.playgroundTask.receipt = receiptOf(62);
  h.flush();
  assert.equal(h.calls.length, 1);
});

test('a refresh keeps at most four requests in flight', async (t) => {
  const ids = [61, 62, 63, 64, 65, 66];
  const h = await refreshHarness(t, ids.map((id) => [`s${id}`, receiptOf(id)]), new Map(ids.map((id) => [id, queuedAttempt])));
  h.control.hold = true;
  h.flush();
  assert.deepEqual(h.calls.map((call) => call.id), [61, 62, 63, 64]);
  h.release();
  await settle();
  assert.deepEqual(h.calls.map((call) => call.id), ids);
  h.control.hold = false;
  h.release();
  await h.settled();
  assert.equal(h.status(), '状态更新于 09:05');
  assert.equal(h.rows().length, 6);
  assert.ok(h.rows().every((row) => row.badge === '排队中'));
});

test('a partial failure does not claim every row is from the last full refresh', async (t) => {
  const platform = new Map([[61, queuedAttempt], [63, new Error('Bearer secret-token')]]);
  const h = await refreshHarness(t, [['a', receiptOf(61, { status: 'submitted' })], ['b', receiptOf(63, { status: 'submitted' })]], platform);
  h.flush();
  await h.settled();
  assert.equal(h.status(), '刷新失败，部分任务显示的不是最新状态');
  assert.deepEqual(h.rows().map((row) => row.badge), ['排队中', '已提交']);
  assert.doesNotMatch(text(h.view.tree), /secret-token|\d\d:\d\d/);
});

test('mounting, cleaning up and mounting again starts a fresh round and drops the first one', async (t) => {
  const h = await refreshHarness(t, [['a', receiptOf(61)]], new Map([[61, queuedAttempt]]));
  h.control.hold = true;
  h.flush();
  assert.equal(h.calls.length, 1);
  h.remount();
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].signal.aborted, false);
  assert.equal(h.document.listeners.size, 1);
  h.control.hold = false;
  h.release();
  await h.settled();
  assert.equal(h.calls.length, 2);
  assert.equal(h.status(), '状态更新于 09:05');
  assert.deepEqual(h.rows().map((row) => row.badge), ['排队中']);
});

test('transient late_scored 0-score keeps 2-minute polling within 10 minutes and transitions to running or real score', async (t) => {
  const start = new Date(2026, 10, 2, 9, 5).toISOString();
  const transient = {
    status: 'late_scored',
    score: 0,
    execStatus: undefined,
    createdAt: start,
    updatedAt: start,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 },
  };
  const platform = new Map([[71, transient]]);
  const h = await refreshHarness(t, [['a', receiptOf(71, transient)]], platform);
  h.flush();
  await h.settled();
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '—']]);
  assert.equal(h.calls.length, 1);

  // At 2 minutes: transitions cleanly to evaluating with provisional score at the same updatedAt.
  platform.set(71, { ...evaluatingAttempt, createdAt: start, updatedAt: start, execStatus: 'running' });
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评测中', '参考 41']]);

  // At 4 minutes: transitions to real final score and stops polling.
  platform.set(71, { ...finalAttempt(88), createdAt: start, updatedAt: start, execStatus: 'succeeded' });
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.rows().map((row) => [row.badge, row.score]), [['评分完成', '88 分']]);

  h.tick(twoMinutes * 2);
  assert.equal(h.calls.length, 3);
});

test('transient late_scored 0-score settles as final after 10 minutes and stops polling; immediate markers do not poll', async (t) => {
  const start = new Date(2026, 10, 2, 9, 5).toISOString();
  const futureCreated = new Date(2026, 10, 2, 10, 5).toISOString();
  const transient = {
    status: 'late_scored',
    score: 0,
    createdAt: start,
    updatedAt: start,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0 },
  };
  // Normalized shape produced by normalizeAttempt during the 10-minute grace window.
  const normalizedTransient = {
    ...transient,
    scoringState: { state: 'final', scoreIsFinal: false },
  };
  const futureTransient = { ...transient, createdAt: futureCreated, updatedAt: futureCreated };
  const withExec = { ...transient, execStatus: 'succeeded' };
  const withZeroReason = { ...transient, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0, zeroReason: 'wrong_output' } };
  const withScore = { ...transient, score: 55, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 55 } };
  const evalFailed = { status: 'evaluation_failed', score: 0, createdAt: start, scoringState: { state: 'evaluation_failed', scoreIsFinal: false } };

  const platform = new Map([[81, transient], [86, normalizedTransient]]);
  const h = await refreshHarness(t, [
    ['transient', receiptOf(81, transient)],
    ['normalized', receiptOf(86, normalizedTransient)],
    ['future', receiptOf(87, futureTransient)],
    ['withExec', receiptOf(82, withExec)],
    ['withZeroReason', receiptOf(83, withZeroReason)],
    ['withScore', receiptOf(84, withScore)],
    ['evalFailed', receiptOf(85, evalFailed)],
  ], platform);
  h.flush();
  await h.settled();

  // Only the two transient attempts (#81, #86) are polled; future-dated and settled/failed ones are not.
  assert.deepEqual(h.calls.map((call) => call.id), [81, 86]);
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge, row.score]), [
    ['transient', '评测中', '—'],
    ['normalized', '评测中', '—'],
    ['future', '评分完成', '0 分'],
    ['withExec', '评分完成', '0 分'],
    ['withZeroReason', '评分完成', '0 分'],
    ['withScore', '评分完成', '55 分'],
    ['evalFailed', '评测失败', '—'],
  ]);

  // Continues polling every 2 minutes through the 10-minute mark.
  for (let tick = 1; tick <= 5; tick += 1) {
    h.tick(twoMinutes);
    await h.settled();
  }
  assert.equal(h.calls.length, 12);
  assert.equal(h.rows().find((row) => row.id === 'transient').badge, '评测中');
  assert.equal(h.rows().find((row) => row.id === 'normalized').badge, '评测中');

  // At 12 minutes (> 10 minutes), both raw and previously-normalized receipts settle as final 0 and stop polling.
  platform.set(86, transient);
  h.tick(twoMinutes);
  await h.settled();
  assert.equal(h.calls.length, 14);
  assert.deepEqual(h.rows().find((row) => row.id === 'transient'), { id: 'transient', badge: '评分完成', score: '0 分' });
  assert.deepEqual(h.rows().find((row) => row.id === 'normalized'), { id: 'normalized', badge: '评分完成', score: '0 分' });
  assert.equal(h.document.listeners.size, 0);

  // Rolling the system clock back into the 10-minute window must NOT un-settle latched 0 scores or resume polling,
  // even after a manual refresh returning an unlatched pre-normalized late_scored 0-score at a newer updatedAt.
  t.mock.timers.setTime(Date.parse(start) + 3 * 60 * 1000);
  h.flush();
  assert.deepEqual(h.rows().find((row) => row.id === 'transient'), { id: 'transient', badge: '评分完成', score: '0 分' });
  assert.deepEqual(h.rows().find((row) => row.id === 'normalized'), { id: 'normalized', badge: '评分完成', score: '0 分' });
  assert.equal(h.document.listeners.size, 0);

  const laterUpdate = new Date(2026, 10, 2, 9, 8).toISOString();
  platform.set(81, { ...normalizedTransient, updatedAt: laterUpdate });
  platform.set(86, { ...normalizedTransient, updatedAt: laterUpdate });
  await h.button().props.onClick();
  await h.settled();
  assert.deepEqual(h.rows().find((row) => row.id === 'transient'), { id: 'transient', badge: '评分完成', score: '0 分' });
  assert.deepEqual(h.rows().find((row) => row.id === 'normalized'), { id: 'normalized', badge: '评分完成', score: '0 分' });
  assert.equal(h.document.listeners.size, 0);

  const callsAfterManual = h.calls.length;
  h.tick(twoMinutes * 3);
  assert.equal(h.calls.length, callsAfterManual);
});

test('scoring_state not_scored with stale status pending_review stops polling and renders as not scored', async (t) => {
  const updatedAt = '2026-12-13T07:02:35Z';
  const alreadyNotScored = {
    status: 'pending_review',
    execStatus: 'completed',
    countsTowardQuota: false,
    updatedAt,
    scoringState: { state: 'not_scored', scoreIsFinal: false, displayScore: null },
  };
  const pendingReview = {
    status: 'pending_review',
    updatedAt,
    scoringState: { state: 'evaluating', scoreIsFinal: false },
  };
  const platform = new Map([
    [158769, alreadyNotScored],
    [158770, alreadyNotScored],
  ]);
  const h = await refreshHarness(t, [
    ['settled', receiptOf(158769, alreadyNotScored)],
    ['active', receiptOf(158770, pendingReview)],
  ], platform);
  h.flush();
  await h.settled();

  // Only #158770 is polled; #158769 is already settled as not_scored despite status: pending_review.
  assert.deepEqual(h.calls.map((call) => call.id), [158770]);
  assert.deepEqual(h.rows().map((row) => [row.id, row.badge, row.score]), [
    ['settled', '不计入评测', '—'],
    ['active', '不计入评测', '—'],
  ]);

  // Once #158770 transitions to not_scored, polling stops completely.
  h.tick(twoMinutes * 2);
  await h.settled();
  assert.equal(h.calls.length, 1);
  assert.equal(h.document.listeners.size, 0);
});
