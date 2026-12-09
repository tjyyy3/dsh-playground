import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlaygroundClient, normalizeAttempt } from '../../lib/api.js';
import { presentationMeta } from '../../lib/host/views.js';
import {
  clientFixture,
  deferred,
  findAll,
  focusDom,
  heading,
  historyRpc,
  homeFixture,
  homeReply,
  homeSectionReply,
  renderWithEffects,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  submitTaskState,
  taskDrawer,
  text,
  view,
} from './harness.mjs';

test('[scores] initialized Home shows the exact scale from current-account history', async (t) => {
  const { createSubmissionOverview } = await import("../../lib/submission/overview.js");
  const account = 'reader';
  const overview = createSubmissionOverview({
    getCurrentUser: async () => ({ authenticated: true, user: { id: account } }),
    getUserSubmissions: async () => [{ attemptId: 130696, authorId: account, challengeId: 'fixture',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 63.3333, scoreMax: 150 } }],
  });
  const page = await homeFixture(t, undefined, { query: async (input) => input.action === 'my_attempts_summary'
    ? { ok: true, ...await overview.historySummary({}) } : homeSectionReply(homeReply, input) });
  const tree = await page.mount({ controllerId: 'controller', workspace: { title: 'Fixture' },
    authStatus: 'authenticated', account });
  assert.match(text(tree), /最近提交 #130696 · 63\.3333 \/ 150/);
});

const submitRisk = { expectedAccount: { id: 'submit-account' }, requestId: 'quota-test', status: 'awaiting_user', latestAttemptId: 21, policy: { askFirst: true, reasons: ['quota_used_today'] } };

test('[submit-page] the count beside Submit shares one dated challenge history read and its pagination', async (t) => {
  const requests = [];
  const first = deferred();
  const counts = { scope: 'current_account', date: '2026-11-30', lifetime: 23, total: 2, counted: null, partialReasons: ['quota_unknown'] };
  const f = await submitFixture(t, { account: 'account-a', query: async (input) => {
    requests.push(input);
    if (!input.cursor) return first.promise;
    return { ok: true, items: [], submissionCounts: counts };
  } });
  const pane = f.renderElement(f.workflow());
  const view = renderWithEffects(f, pane);
  assert.match(text(view.update({})), /正在读取本题提交次数/);
  assert.deepEqual(requests, [{ action: 'my_attempts', challengeId: 'fixture', expectedAccountId: 'account-a', limit: 20 }]);
  first.resolve({ ok: true, items: [], nextCursor: 'next', submissionCounts: counts });
  await settle();
  const tree = view.update({});
  assert.match(text(tree), /2026-11-30 为本题已提交 2 次，占名额次数未知/);
  assert.doesNotMatch(text(tree), /今天/);
  const history = f.renderElement(f.component(tree, 'TaskHistory'));
  await f.btn(history, '加载更多').props.onClick();
  assert.match(text(view.update({})), /本题已提交 2 次/);
  assert.deepEqual(requests.map(({ challengeId, cursor }) => [challengeId, cursor]), [['fixture', undefined], ['fixture', 'next']]);
  view.unmount();
});

test('[submit-page] incomplete counts never claim zero and a late read cannot cross accounts', async (t) => {
  const second = deferred();
  const first = deferred();
  const requests = [];
  const f = await submitFixture(t, { account: 'account-a', query: (input) => {
    requests.push(input.expectedAccountId);
    return input.expectedAccountId === 'account-a' ? first.promise : second.promise;
  } });
  const pane = f.renderElement(f.workflow());
  const view = renderWithEffects(f, pane);
  view.update({});
  const next = { history: { ...pane.props.history, account: 'account-b' } };
  view.update(next);
  second.resolve({ ok: true, items: [], submissionCounts: { scope: 'current_account', date: '2026-12-01', total: 0, counted: null, partialReasons: ['time_unknown'] } });
  await settle();
  assert.match(text(view.update(next)), /本题已核实 0 次/);
  first.resolve({ ok: true, items: [], submissionCounts: { scope: 'current_account', date: '2026-12-01', total: 9, counted: 9 } });
  await settle();
  assert.deepEqual(requests, ['account-a', 'account-b']);
  const tree = view.update(next);
  assert.match(text(tree), /本题已核实 0 次，占名额次数未知（记录可能不完整）/);
  assert.doesNotMatch(text(tree), /已提交 0 次|9 次/);
  const expired = { history: { ...pane.props.history, query: async () => ({ ok: false, error: { code: 'authentication_required' } }) } };
  view.update(expired);
  await settle();
  assert.match(text(view.update(expired)), /登录后可查看本题提交次数/);
  const signedOut = view.update({ history: { ...pane.props.history, authStatus: 'unauthenticated', account: undefined } });
  assert.match(text(signedOut), /登录后可查看本题提交次数/);
  for (const [authStatus, message] of [['checking', /正在核对当前账号/], ['unavailable', /连接设置中重新检测/]]) {
    assert.match(text(view.update({ history: { ...pane.props.history, account: undefined, authStatus } })), message);
  }
  const scopedTask = { ...pane.props.state, task: { ...pane.props.state.task, baseUrl: 'https://example.test/api' } };
  assert.match(text(view.update({ state: scopedTask, platformBase: 'https://example.test/API' })), /无法核对本题或平台/);
  view.unmount();
});

test('[submit-page] history waits for identity and reports the latest retry outcome', async (t) => {
  const replies = [
    { error: { code: 'authentication_required' } },
    { error: { code: 'network_error', message: '读取失败' } },
    { error: { code: 'platform_changed' } },
  ];
  const accounts = [];
  const f = await submitFixture(t, { account: 'account-a', query: async (input) => {
    accounts.push(input.expectedAccountId);
    return { ok: false, ...replies.shift() };
  } });
  const pane = f.renderElement(f.workflow());
  const view = renderWithEffects(f, pane);
  for (const authStatus of ['checking', 'unavailable', 'unauthenticated']) {
    view.update({ history: { ...pane.props.history, authStatus, account: undefined } });
  }
  assert.deepEqual(accounts, []);
  view.update({});
  await settle();
  let tree = view.update({});
  assert.match(text(tree), /登录后可查看本题提交次数/);
  const history = () => f.component(tree, 'TaskHistory').props.history;
  await history().reload();
  tree = view.update({});
  assert.match(text(tree), /本题提交次数读取失败/);
  await history().reload();
  tree = view.update({});
  assert.match(text(tree), /核对平台/);
  assert.deepEqual(accounts, ['account-a', 'account-a', 'account-a']);
  view.unmount();
});

test('[submit-page] retry after a failed history page shows the count refreshing', async (t) => {
  const refresh = deferred();
  const counts = { scope: 'current_account', date: '2026-12-04', total: 2, counted: 1 };
  const replies = [{ ok: true, items: [], nextCursor: 'next', submissionCounts: counts },
    { ok: false, error: { message: '网络异常' } }, refresh.promise];
  const f = await submitFixture(t, { account: 'account-a', query: async () => replies.shift() });
  const view = renderWithEffects(f, f.renderElement(f.workflow()));
  const history = () => f.component(view.update({}), 'TaskHistory').props.history;
  view.update({});
  await settle();
  await history().loadMore();
  const done = history().reload();
  assert.match(text(view.update({})), /正在刷新本题提交次数/);
  refresh.resolve({ ok: true, items: [], submissionCounts: { ...counts, total: 3 } });
  await done;
  assert.match(text(view.update({})), /本题已提交 3 次/);
  view.unmount();
});

test('[submit-page] lifecycle uses evidence for the current request and excludes an older receipt', async (t) => {
  const f = await submitFixture(t, { state: { ...submitTaskState, submission: submitRisk, receipt: { ...submitFinal, attemptId: 21 } } });
  const pane = f.renderElement(f.renderElement(f.workflow()));
  const lifecycle = f.component(pane, 'Lifecycle');
  const steps = findAll(f.renderElement(lifecycle), (node) => node.type === 'li');
  assert.deepEqual(steps.map((step) => step.props['data-stage']), ['done', 'pending', 'current', 'pending', 'pending', 'pending']);
  assert.match(text(steps[3]), /取得编号.*尚未创建/);
  assert.match(text(steps[5]), /最终结果.*—/);
});

test('[submit-page] quota risk follows the persisted user-decision state', async (t) => {
  const f = await submitFixture(t, { account: submitRisk.expectedAccount.id });
  const workflow = f.workflow();
  const controls = (submissionState) => f.renderElement(workflow, { state: { ...submitTaskState, submission: submissionState } }).props.controls;
  assert.doesNotMatch(text(controls(undefined)), /本次提交有配额风险/);
  f.unmount(workflow.type);
  assert.doesNotMatch(text(controls({ ...submitRisk, status: 'dispatched' })), /本次提交有配额风险/);
  f.unmount(workflow.type);
  assert.match(text(controls(submitRisk)), /本次提交有配额风险/);
});

test('[submit-page] confirmation and cancellation call the existing handoff with the exact request ID', async (t) => {
  const calls = [];
  const f = await submitFixture(t, { state: { ...submitTaskState, submission: submitRisk }, submission: async (value) => { calls.push(value); return { ok: true }; } });
  const workflow = f.workflow();
  await f.btn(f.renderElement(workflow).props.controls, '知悉配额风险，继续本次提交').props.onClick();
  await f.btn(f.renderElement(workflow).props.controls, '取消本次请求').props.onClick();
  assert.deepEqual(calls, ['confirm_quota', 'cancel'].map((action) => ({ action, requestId: submitRisk.requestId, sessionId: f.session.id })));
});

test('[submit-page] status labels and symbols preserve the five evidenced outcomes', async (t) => {
  const f = await submitFixture(t);
  const cases = [
    [submitFinal, '评分完成', 'scored', 'square'],
    [{ status: 'evaluating', scoringState: { state: 'evaluating' } }, '评测中', 'evaluating', 'dot'],
    [{ status: 'failed', bundleNotReceived: true }, '未收到评测包，需重新提交', 'warning', 'dot'],
    [{ status: 'rejected' }, '未通过', 'error', 'ring'],
    [{ status: 'draft', submissionState: 'created' }, '已创建，上传未确认', 'warning', 'striped'],
  ];
  const items = cases.map(([item], index) => ({ challengeId: 'fixture', id: 21 + index, ...item }));
  const view = f.renderElement(f.openScores(), { history: { items } });
  const badges = findAll(view, (node) => node.props?.className === 'pg-badge pg-submit-status');
  assert.deepEqual(badges.map((badge) => [text(badge), badge.props['data-tone'], badge.props['data-shape']]), cases.map(([, ...expected]) => expected));
});

test('[review-138] the attention filter includes a failed submission without changing its status', async (t) => {
  const { createSubmissionOverview } = await import("../../lib/submission/overview.js");
  const account = 'fixture-account';
  const overview = createSubmissionOverview({
    baseUrl: 'https://play.example.test',
    getCurrentUser: async () => ({ authenticated: true, user: { id: account } }),
    getUserSubmissions: async () => [{
      attemptId: 21, challengeId: 'fixture', authorId: account, status: 'failed',
      time: '2026-11-26T16:00:00Z', scoringState: { state: 'failed', actionNeeded: true },
    }],
  });
  const history = await overview.history({ allChallenges: true, limit: 6 }, {});
  assert.equal(history.scoringTotals.attention, 1);

  const f = await submitFixture(t);
  const view = f.renderElement(f.openScores(), { history, status: 'attention' });
  const totals = f.find(view, (node) => node.props?.className === 'pg-submit-totals');
  assert.equal(text(findAll(totals, (node) => node.type === 'dd').at(-1)), '1');
  const badges = findAll(view, (node) => node.props?.className === 'pg-badge pg-submit-status');
  assert.deepEqual(badges.map(text), ['未通过']);
});

test('[submit-page] computes four totals on the Beijing day boundary and leaves unread counts blank', async (t) => {
  const date = new Date('2026-11-27T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const f = await submitFixture(t);
  const pane = f.openScores();
  const totals = (history) => findAll(f.renderElement(pane, { history }), (node) => node.type === 'dd').map(text);
  assert.deepEqual(totals({}), ['—', '—', '—', '—']);
  assert.deepEqual(totals({ items: [submitFinal, submitOlder, { ...submitOlder, id: 19, scoringState: undefined, status: 'failed', bundleNotReceived: true }] }), ['3', '1', '2', '1']);
});

test('[submit-page] compares two explicit final scores and omits dimensions without a scorecard', async (t) => {
  const f = await submitFixture(t);
  const pane = f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder] },
    compare: [JSON.stringify(['fixture', 21, null]), JSON.stringify(['fixture', 20, null])] });
  const scorecard = f.renderElement(f.component(pane, 'Scorecard'));
  assert.match(text(scorecard), /总分\s+\+8\.5/);
  assert.equal(findAll(scorecard, (node) => node.props?.className === 'pg-submit-dimensions').length, 0);
});

test('[submit-page] clicking a submission row opens its score while the comparison checkbox remains independent', async (t) => {
  const f = await submitFixture(t);
  const opened = [];
  let compare = [JSON.stringify(['fixture', 21, null])];
  const pane = f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder] }, compare,
    setCompare: (update) => { compare = typeof update === 'function' ? update(compare) : update; },
    setPicked: (attempt) => opened.push(attempt.id) });
  const row = f.find(pane, (node) => node.type === 'tr' && text(node).includes('#20'));
  row.props.onClick({ target: { closest: () => null } });
  row.props.onClick({ target: { closest: () => ({ tagName: 'INPUT' }) } });
  assert.deepEqual(opened, [20]);
  assert.deepEqual(compare, [JSON.stringify(['fixture', 21, null])]);
  const defaultCard = f.component(f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder] },
    picked: undefined, compare: [JSON.stringify(['fixture', 20, null])] }), 'Scorecard');
  assert.equal(defaultCard.props.row.attempt.id, 21);
  const third = { ...submitFinal, id: 22 };
  const card = f.component(f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder, third] },
    compare: [JSON.stringify(['fixture', 21, null]), JSON.stringify(['fixture', 22, null])], picked: submitOlder }), 'Scorecard');
  assert.equal(card.props.row.attempt.id, 20);
  assert.deepEqual(card.props.comparison.map(({ attempt }) => attempt.id), [21, 22]);
});

test('[submit-page] the linked scorecard starts a validation for the exact attempt and reuses the shared plan', async (t) => {
  const f = await submitFixture(t, { account: 'account-a' });
  const requests = [];
  const history = f.renderElement(f.openScores(), { history: { items: [submitFinal] } });
  const score = f.component(history, 'Scorecard');
  const row = { ...score.props.row, session: f.session };
  const previewDigest = 'a'.repeat(64);
  const context = { attemptId: 21, challengeId: 'fixture', taskId: f.session.id, score: 71.5 };
  let observation = { kind: 'blocked', code: 'controller_unavailable' };
  let startResult = { kind: 'blocked', code: 'preview_changed' };
  const flow = { enabled: true, entries: [], inspect: async () => observation,
    update: async (input) => { requests.push(input); return startResult; } };
  const panel = () => f.component(f.renderElement(score, { row, validationFlow: flow }), 'ValidationPanel');
  assert.equal(panel().props.start, undefined);
  await panel().props.previewRequest();
  assert.equal(panel().props.start, undefined);
  observation = { kind: 'preview', previewDigest, context: { ...context, score: 80 } };
  await panel().props.previewRequest();
  assert.equal(panel().props.start, undefined);
  assert.equal(panel().props.previewState.value.code, 'attempt_result_changed');
  observation = { kind: 'preview', previewDigest, context };
  await panel().props.previewRequest();
  await panel().props.start('只用 CPU');
  assert.deepEqual(requests, [{ action: 'start', attemptId: 21, constraint: '只用 CPU', previewDigest }]);
  assert.equal(panel().props.previewState.value.code, 'preview_changed');
  assert.equal(panel().props.start, undefined);
  startResult = { kind: 'ready' };
  observation = { ...observation, previewDigest: 'b'.repeat(64) };
  await panel().props.previewRequest();
  await panel().props.start('只用 CPU');
  assert.equal(requests.at(-1).previewDigest, observation.previewDigest);
  const plan = { id: 'plan-21', attemptId: 21, challengeId: 'fixture', status: 'plan_ready',
    plan: { summary: 'Reproduce one example', steps: ['Run the example'] } };
  flow.entries = [{ ...plan, id: 'unrelated', attemptId: 20 }, plan];
  const current = panel();
  assert.equal(current.props.entry, plan);
  assert.equal(current.props.start, undefined);
  await current.props.confirm();
  assert.deepEqual(requests.at(-1), { action: 'confirm', id: 'plan-21' });
});

test('[submit-page] a definitively refused execution offers an explicit retry of the confirmed plan', async (t) => {
  const f = await submitFixture(t);
  const score = f.component(f.renderElement(f.openScores(), { history: { items: [submitFinal] } }), 'Scorecard');
  const requests = [];
  const entry = { id: 'plan-21', attemptId: 21, challengeId: 'fixture', status: 'blocked', code: 'child_delivery_unavailable', retryExecution: true,
    plan: { summary: 'Check one example', steps: ['Run the check'] } };
  const flow = { entries: [entry], update: async (input) => { requests.push(input); return { kind: 'ready', entries: [] }; } };
  const panel = f.component(f.renderElement(score, { validationFlow: flow }), 'ValidationPanel');
  const show = (current = entry, pending = false) => f.renderElement(f.component(
    f.renderElement(panel, { entry: current, variant: 'controller', pending }), 'ValidationEntry'));
  const refused = show();
  assert.equal(f.find(refused, (node) => node.props?.className === 'pg-validation-content').props.hidden, false);
  const plan = f.component(refused, 'ValidationPlan');
  const retry = () => f.btn(f.renderElement(plan), '重试派工');
  assert.ok(retry());
  assert.deepEqual(requests, []);
  await retry().props.onClick();
  assert.deepEqual(requests, [{ action: 'confirm', id: entry.id }]);
  const busyPlan = f.component(show(entry, true), 'ValidationPlan');
  assert.equal(f.btn(f.renderElement(busyPlan), '重试派工').props.disabled, true);
  for (const current of [{ ...entry, retryExecution: undefined }, { ...entry, status: 'unknown' }]) {
    const unavailable = f.component(show(current), 'ValidationPlan');
    assert.equal(f.btn(f.renderElement(unavailable), '重试派工'), undefined);
    assert.equal(f.btn(f.renderElement(unavailable), '确认并派工'), undefined);
  }
});

test('[submit-page] the evaluation destination carries only the exact completed validation report into its task form', async (t) => {
  const f = await submitFixture(t);
  const entry = { id: 'verified-plan', challengeId: 'fixture', taskId: f.session.id, taskLabel: 'Original task', status: 'completed',
    result: { artifact: 'reported-output.zip' }, completedAt: '2026-12-01T10:00:00Z' };
  const destination = { challengeId: 'fixture', validationId: entry.id };
  const updates = [];
  const flow = { scope: {}, enabled: true, update: (input) => updates.push(input) };
  const render = (entries, scope = flow.scope, destinationError) => f.renderElement(f.page, { destination, destinationError, resolution: { kind: 'bound' },
    validationFlow: { ...flow, scope, entries } });
  assert.deepEqual(f.component(render([entry]), 'SelectedTask').props.evaluationReview, { id: entry.id, taskId: f.session.id, taskLabel: entry.taskLabel,
    artifact: entry.result.artifact, completedAt: entry.completedAt });
  for (const entries of [[], [{ ...entry, taskId: 'another-task' }], [{ ...entry, status: 'running' }]]) {
    const missing = render(entries);
    assert.match(text(missing), /暂时读不到这份验证记录或原任务/);
    assert.equal(f.component(missing, 'SelectedTask'), undefined);
    f.btn(missing, '重新读取验证记录').props.onClick();
  }
  assert.deepEqual(updates, Array.from({ length: 3 }, () => ({ action: 'list' })));
  const changed = render([entry], {});
  assert.match(text(changed), /账号或工作区已变化/);
  assert.equal(f.component(changed, 'SelectedTask'), undefined);
  const unavailable = render([], undefined, '原任务不可用');
  assert.match(text(unavailable), /原任务不可用/);
  assert.equal(f.component(unavailable, 'SelectedTask'), undefined);
  f.btn(unavailable, '返回提交记录').props.onClick();
  assert.ok(f.component(render([], undefined, '原任务不可用'), 'ScoringPane'));
});

test('[submit-page] evaluation review exposes current materials before the explicit existing submit request', async (t) => {
  const sent = [];
  const f = await submitFixture(t, { state: { ...submitTaskState, materials: { bundle_path: 'current.zip' } },
    submission: async (input) => { sent.push(input); return { ok: true }; } });
  const route = f.renderElement(f.workflow(), { evaluationReview: { id: 'completed-plan', taskId: f.session.id,
    taskLabel: 'Original task', artifact: 'reported-output.zip', completedAt: '2026-12-01T10:00:00Z' } });
  const review = f.find(route.props.controls, (node) => node.props?.['data-evaluation-review'] === 'completed-plan');
  assert.match(text(review), /Original task.*reported-output\.zip/);
  const bundle = f.find(review, (node) => node.type === 'input' && node.props.name === 'bundle_path');
  assert.equal(bundle.props.value, 'current.zip');
  assert.deepEqual(sent, []);
  await f.btn(review, '确认提交评测').props.onClick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'request');
  assert.equal(sent[0].bundle_path, 'current.zip');
  assert.equal(sent[0].exactMaterials, true);
});

test('[submit-page] evaluation review opens the exact native task without a browser submission', async (t) => {
  const f = await submitFixture(t, { submission: () => assert.fail('Opening the native chat must not submit') });
  let opened = false;
  const route = f.renderElement(f.workflow(), { evaluationReview: { id: 'completed-plan', taskId: f.session.id,
    taskLabel: 'Original task', artifact: 'reported-output.zip' }, openEvaluationChat: () => { opened = true; } });
  assert.match(text(route.props.controls), /reported-output\.zip/);
  assert.match(text(route.props.controls), /请提交当前评测产物/);
  assert.doesNotMatch(text(route.props.controls), /确认提交评测/);
  await f.btn(route.props.controls, '前往原任务对话提交').props.onClick();
  assert.equal(opened, true);
});

test('[submit-page] a native evaluation review keeps an outstanding browser request separate', async (t) => {
  const sent = [];
  const state = { ...submitTaskState, submission: { ...submitRisk, materials: { bundle_path: 'previous.zip' } } };
  const f = await submitFixture(t, { state,
    submission: async (input) => { sent.push(input); return { ok: true }; } });
  const route = f.renderElement(f.workflow(), { evaluationReview: { id: 'completed-plan', taskId: f.session.id,
    taskLabel: 'Original task', artifact: 'reported-output.zip' }, openEvaluationChat() {} });
  assert.match(text(route.props.controls), /现有提交请求.*previous\.zip/);
  assert.match(text(route.props.controls), /查看原任务对话/);
  assert.doesNotMatch(text(route.props.controls), /前往原任务对话提交|知悉配额风险，继续本次提交/);
  await f.btn(route.props.controls, '取消本次请求').props.onClick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'cancel');
  assert.equal(sent[0].requestId, submitRisk.requestId);
});

test('[submit-page] evaluation quota review displays and confirms the existing request’s exact materials', async (t) => {
  const sent = [];
  const saved = { bundle_path: 'old.zip', trace_path: 'saved.json' };
  const materialFields = { bundle_path: 'new.zip' };
  const pending = { ...submitRisk, materials: saved };
  const state = { ...submitTaskState, materials: materialFields, submission: pending };
  const f = await submitFixture(t, { state, submission: async (input) => { sent.push(input); return { ok: true }; } });
  const workflow = f.workflow();
  const evaluationReview = { id: 'completed-plan', taskId: f.session.id, taskLabel: 'Original task', artifact: 'reported-output.zip' };
  const review = (submission) => f.renderElement(workflow, { state: { ...state, submission }, evaluationReview }).props.controls;
  const confirm = (node) => f.btn(node, '知悉配额风险，继续本次提交');
  const first = review(pending);
  assert.match(text(first), /现有提交请求.*old\.zip.*saved\.json/);
  assert.doesNotMatch(text(first), /new\.zip/);
  await confirm(first).props.onClick();
  assert.equal(sent[0].action, 'confirm_quota');
  assert.equal(sent[0].requestId, pending.requestId);
  assert.deepEqual(sent[0].expectedMaterials, saved);
  const replacement = review({ ...pending, requestId: 'another-request', materials: { bundle_path: 'queued-later.zip' } });
  await confirm(first).props.onClick();
  assert.match(text(replacement), /queued-later\.zip/);
  assert.equal(sent.length, 1);
  const unavailable = review({ ...pending, requestId: 'legacy-request', materials: undefined });
  assert.match(text(unavailable), /无法核对现有请求的材料引用/);
  assert.doesNotMatch(text(unavailable), /知悉配额风险，继续本次提交/);
});

test('[submit-page] shows the prior validation and official scores without assuming a historical scale', async (t) => {
  const f = await submitFixture(t, { account: 'account-a' });
  const attempt = { ...submitFinal, createdAt: '2026-12-01T12:00:00Z',
    scoringState: { ...submitFinal.scoringState, displayScore: 80, scoreMax: 100 } };
  const pane = f.renderElement(f.openScores(), { history: { items: [attempt] }, query: async () => attempt });
  const score = f.component(pane, 'Scorecard');
  const card = renderWithEffects(f, score);
  const prior = { attemptId: 10, score: 60, scoreMax: 100, taskId: f.session.id, challengeId: attempt.challengeId,
    status: 'completed', sourceCreatedAt: '2026-11-29T12:00:00Z', completedAt: '2026-11-30T12:00:00Z',
    result: { summary: 'Reran the example', changes: ['Pinned the input'], outcome: 'Matched the reference' } };
  const render = (entry) => card.update({ row: { ...score.props.row, session: f.session }, validationFlow: { entries: [entry] } });
  render(prior);
  await settle();
  const result = render(prior);
  const comparable = text(result);
  assert.match(comparable, /上次验证 · #10/);
  assert.match(comparable, /验证前分数 60 · 本次分数 80/);
  assert.match(comparable, /无法核实分数差值/);
  assert.doesNotMatch(comparable, /\+20/);
  assert.deepEqual(findAll(result, (node) => node.type?.name === 'ValidationContent').map((node) => text(f.renderElement(node))),
    ['Reran the example', 'Pinned the input', 'Matched the reference']);
  assert.doesNotMatch(text(render({ ...prior, scoreMax: 150 })), /\+20/);
  for (const invalid of [{ taskId: 'another-task' }, { completedAt: '2026-12-02T12:00:00Z' }]) {
    assert.doesNotMatch(text(render({ ...prior, ...invalid })), /上次验证 · #10/);
  }
  card.unmount();
});

for (const scoreDestination of [true, false]) {
  test(`[submit-page] keyboard focus follows a recovered ${scoreDestination ? 'scorecard' : 'task'} destination`, async (t) => {
    const dom = focusDom(t);
    const f = await submitFixture(t);
    const destination = { challengeId: 'fixture', ...(scoreDestination && { attempt: submitFinal }) };
    const failed = { destination, destinationError: 'Fixture projection failed', resolution: { kind: 'pending' } };
    const error = dom.node('temporary error');
    const heading = dom.node('destination heading');
    const pending = f.renderElement(f.page, failed);
    f.find(pending, (node) => node.props?.role === 'alert' && text(node) === 'Fixture projection failed').props.ref.current = error;
    f.renderElement(f.page, failed);
    assert.equal(dom.active(), 'temporary error');

    dom.focus(dom.body);
    const recovered = { destination, resolution: { kind: 'bound' } };
    if (scoreDestination) f.component(f.renderElement(f.page, recovered), 'ScoringPane').props.headingRef.current = heading;
    else f.page.props.nav.heading = heading;
    f.renderElement(f.page, recovered);
    assert.equal(dom.active(), 'destination heading');
  });
}

for (const switchPlatform of [false, true]) {
  test(`[submit-page] shows the new summary during a detail read after changing ${switchPlatform ? 'platform' : 'submission'}`, async (t) => {
    const first = { ...submitFinal, baseUrl: 'https://first.example' };
    const next = { ...submitOlder, challengeTitle: 'New summary', ...(switchPlatform
      ? { id: first.id, baseUrl: 'https://second.example' } : { baseUrl: first.baseUrl }) };
    const earlier = deferred();
    const later = deferred();
    const inputs = [];
    const query = (input) => {
      inputs.push(input);
      return inputs.length === 1 ? earlier.promise : later.promise;
    };
    const f = await submitFixture(t);
    const pane = f.openScores();
    const scorecardFrom = (attempt) => f.component(f.renderElement(pane, { history: { items: [attempt] }, active: true, query }), 'Scorecard');
    let previousEffect;
    let cleanup;
    const renderScore = (attempt) => {
      const element = scorecardFrom(attempt);
      f.effects.length = 0;
      const card = f.renderElement(element);
      const [effect] = f.effects.splice(0);
      if (!previousEffect || effect.deps.some((dep, index) => dep !== previousEffect.deps[index])) {
        cleanup?.();
        cleanup = effect();
        previousEffect = effect;
      }
      return card;
    };
    renderScore(first);
    earlier.resolve({ ...first, challengeTitle: 'Old detail', authorName: 'Old submitter',
      scorecard: '{"dimensions":{"oldAccuracy":0.9}}', scoringState: { ...first.scoringState, displayScore: 99 } });
    await settle();
    assert.match(text(renderScore(first)), /Old detail.*99.*oldAccuracy.*Old submitter/);

    renderScore(next);
    await settle();
    const pending = text(renderScore(next));
    assert.match(pending, /New summary.*63\b/);
    assert.doesNotMatch(pending, /Old detail|\b99\b|oldAccuracy|Old submitter/);
    assert.deepEqual(inputs.map(({ attemptId, baseUrl }) => [attemptId, baseUrl]), [[first.id, first.baseUrl], [next.id, next.baseUrl]]);

    later.resolve({ ...next, challengeTitle: 'New detail' });
    await settle();
    assert.match(text(renderScore(next)), /New detail.*63\b/);
    cleanup?.();
  });
}

test('[submit-page] shows explicitly supplied numeric dimensions and ignores narrative fields', async (t) => {
  const f = await submitFixture(t);
  const view = f.renderElement(f.openScores(), { history: { items: [submitFinal] },
    query: async () => ({ ...submitFinal, scorecard: '{"dimensions":{"accuracy":0,"trace":0.8,"note":"text"}}' }) });
  const card = await f.mount(f.component(view, 'Scorecard'));
  const dimensions = f.find(card, (node) => node.props?.className === 'pg-submit-dimensions');
  assert.match(text(dimensions), /准确率.*0.*trace.*0.8/);
  assert.equal(findAll(dimensions, (node) => node.type === 'meter').length, 2);
  assert.doesNotMatch(text(dimensions), /note/);
});

test('[scores] the full drawer shows every dimension while the compact tool card shows eight', async (t) => {
  const f = await submitFixture(t);
  const metrics = Array.from({ length: 10 }, (_, i) => ({ label: `metric_${i + 1}`, score: i + 1 }));
  const attempt = { ...submitFinal, scorecard: JSON.stringify(Object.fromEntries(metrics.map(({ label, score }) => [label, score]))) };
  const view = f.renderElement(f.openScores(), { history: { items: [submitFinal] }, query: async () => attempt });
  const drawer = await f.mount(f.component(view, 'Scorecard'));
  const dimensions = f.find(drawer, (node) => node.props?.className === 'pg-submit-dimensions');
  assert.deepEqual(findAll(dimensions, (node) => node.type === 'li').map((row) => text(row).replace(/\s+/g, ' ')), metrics.map(({ label, score }) => `${label} ${score}`));
  assert.deepEqual(presentationMeta({}, { ok: true, ...attempt }).playground.metrics, metrics.slice(0, 8));
});

test('[scores] detail and tool card replay the same scale and numeric dimensions', async (t) => {
  const f = await submitFixture(t);
  const tool = f.registrations.get('playground_get_attempt').Component;
  const metrics = { executability: 0.5, packaging: 0.83, trace_quality: 1, custom: 17, note: 'text' };
  const pane = f.openScores();
  for (const [scorecard, truncated] of [[metrics, false], [{ dimensions: metrics }, false], [metrics, true]]) {
    const value = normalizeAttempt({ id: 130696, challengeId: 'fixture',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 63.3333, scoreMax: 150 }, scorecard, scorecardTruncated: truncated });
    const view = f.renderElement(pane, { history: { items: [{ ...value, scorecard: undefined }] }, query: async () => value });
    const card = await f.mount(f.component(view, 'Scorecard'));
    const snapshot = f.render(tool, { phase: 'result', toolName: 'playground_get_attempt', block: { meta: presentationMeta({}, { ok: true, ...value }) } });
    for (const tree of [card, snapshot]) {
      assert.match(text(tree), /63\.3333 \/ 150/);
      if (truncated) assert.doesNotMatch(text(tree), /可执行性|包装完整性|轨迹质量|custom/);
      else assert.match(text(tree), /可执行性\s+0\.5.*包装完整性\s+0\.83.*轨迹质量\s+1.*custom\s+17/);
    }
  }
  for (const [displayScore, scoreMax, scoreIsFinal, expected] of [
    [63.3333, undefined, true, '63.3333'], [103, 100, true, '103'], [0, true, true, '0'],
    [12, 150, false, '12 / 150'], [12, -1, false, '12'],
  ]) {
    const item = normalizeAttempt({ id: 1, challengeId: 'fixture', scoringState: { state: scoreIsFinal ? 'final' : 'provisional',
      scoreIsFinal, displayScore, scoreMax } });
    const view = f.renderElement(pane, { history: { items: [item] } });
    const card = f.renderElement(f.component(view, 'Scorecard'));
    assert.equal(text(f.find(card, (node) => node.type === 'strong')), expected);
    const snapshot = f.render(tool, { phase: 'result', toolName: 'playground_get_attempt', block: { meta: presentationMeta({}, { ok: true, ...item }) } });
    assert.equal(text(f.find(snapshot, (node) => node.props?.className === 'pg-score')),
      (scoreIsFinal ? '最终分数: ' : '参考分（未确认最终）: ') + expected);
  }
});

test('[score feedback] only the open detail receives bounded plain text and the current manual marker', async (t) => {
  const attempt = { ...submitFinal, id: 65600, scoringState: { ...submitFinal.scoringState, displayScore: 83, overrideInEffect: true } };
  const content = '<b>Evaluator score: 83</b> https://example.test/review ';
  let raw = { ...attempt, scoringDetails: { summary: content.repeat(70), info: content.repeat(70), admin_set: true, harbor_reward: 42 } };
  let status = 200;
  let reader = 'reader';
  const client = createPlaygroundClient({ baseUrl: 'https://example.test', resolveToken: () => 'synthetic-reader-token',
    fetchImpl: async (url, { method }) => {
      assert.equal(method, 'GET');
      if (url.pathname === '/api/auth/me') return Response.json({ id: reader });
      assert.equal(url.pathname, '/api/attempts/65600');
      return Response.json(raw, { status });
    } });
  assert.equal((await client.getAttempt(65600)).scoringDetails, undefined);
  assert.equal(normalizeAttempt(raw, { detailed: false, includeScoringDetails: true }).scoringDetails, undefined);
  const details = (await client.getAttempt(65600, { includeScoringDetails: true })).scoringDetails;
  assert.deepEqual(Object.keys(details).sort(), ['admin_set', 'info', 'summary']);
  for (const field of ['summary', 'info']) {
    assert.equal(details[field].length, 2000);
    assert.ok(details[field].startsWith(content) && details[field].endsWith('…'));
  }
  assert.equal(presentationMeta({}, raw).playground.scoringDetails, undefined);
  const rpc = historyRpc(client, []);
  const query = async (input, signal) => {
    const result = await rpc('/api', 'playgroundQueries/query', { args: { input } }, signal);
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };
  const f = await submitFixture(t, { query, account: 'reader' });
  const pane = f.renderElement(f.openScores(), { history: { items: [attempt] } });
  const card = f.component(pane, 'Scorecard');
  const view = renderWithEffects(f, card);
  assert.match(text(view.update()), /当前仅显示提交摘要/);
  assert.match(text(view.update()), /正在读取评分详情/);
  await settle();
  const visible = view.update();
  assert.match(text(visible), /83.*主办方手动设定.*平台评分说明/);
  const feedback = f.find(visible, (node) => node.props?.className === 'pg-submit-feedback');
  assert.deepEqual(findAll(feedback, (node) => node.type === 'p').map(text), [details.summary, details.info]);
  assert.equal(findAll(feedback, (node) => ['a', 'b'].includes(node.type) || node.props?.dangerouslySetInnerHTML).length, 0);

  const refresh = async () => {
    const read = f.btn(view.update(), '刷新结果').props.onClick();
    assert.doesNotMatch(text(view.update()), /主办方手动设定|Evaluator score|转人工评审/);
    await read;
    return text(view.update());
  };
  raw.scoringDetails = { ...raw.scoringDetails, redacted: true, info: '赛季结束后公开。' };
  const redacted = await refresh();
  assert.match(redacted, /评测细节暂不可见.*赛季结束后公开/);
  assert.doesNotMatch(redacted, /主办方手动设定|Evaluator score|平台评分说明/);
  raw = { ...attempt, scoringDetails: { gradable: false, info: '转人工评审' } };
  const manual = await refresh();
  assert.match(manual, /转人工评审/);
  assert.doesNotMatch(manual, /主办方手动设定|暂不可见/);
  raw = { ...attempt };
  assert.match(await refresh(), /当前记录暂无可见评分说明/);

  for (const denied of [401, 403, 404, 500]) {
    status = 200;
    raw = { ...attempt, author_name: 'Detail author', scoringDetails: { summary: content, admin_set: true } };
    assert.match(await refresh(), /主办方手动设定/);
    status = denied;
    const error = await refresh();
    assert.match(error, denied === 401 ? /请登录/ : denied === 500 ? /读取失败/ : /无法查看/);
    assert.doesNotMatch(error, /Detail author|主办方手动设定|Evaluator score|当前记录暂无可见评分说明/);
  }
  reader = 'other-reader';
  status = 200;
  assert.match(await refresh(), /账号已更改.*重新检测/);
  view.unmount();
});

test('[score feedback] switching readers or signing out invalidates detail for the same attempt immediately', async (t) => {
  const summary = { ...submitFinal, id: 130696, updatedAt: '2026-11-27T00:02:00Z' };
  const visible = { ...summary, scoringDetails: { summary: 'Reader A only', admin_set: true } };
  const info = '比赛进行中，其他选手的提交内容暂不可见；赛季结束后公开。';
  const hidden = normalizeAttempt({ ...visible, updatedAt: '2026-11-27T00:00:00Z', scoringState: { state: 'final', displayScore: 20, scoreIsFinal: true },
    scoringDetails: { ...visible.scoringDetails, redacted: true, info } }, { includeScoringDetails: true });
  assert.deepEqual(hidden.scoringDetails, { redacted: true, info });
  const old = deferred(), newer = deferred();
  const replies = [visible, old.promise, newer.promise, visible];
  const signals = [];
  const accounts = [];
  const query = ({ attemptId, includeScoringDetails, expectedAccountId }, signal) => {
    assert.equal(attemptId, summary.id);
    assert.equal(includeScoringDetails, true);
    signals.push(signal);
    accounts.push(expectedAccountId);
    return replies.shift();
  };
  const f = await submitFixture(t, { account: 'A', query });
  const pane = f.openScores();
  const card = (account) => f.component(f.renderElement(pane, { account, history: { items: [visible] } }), 'Scorecard');
  const view = renderWithEffects(f, card('A'));
  const render = (account) => view.update(card(account).props);
  assert.doesNotMatch(text(render('A')), /Reader A only|主办方手动设定/);
  await settle();
  assert.match(text(render('A')), /主办方手动设定.*Reader A only/);
  const pending = f.btn(render('A'), '刷新结果').props.onClick();
  assert.doesNotMatch(text(render('B')), /Reader A only|主办方手动设定/);
  assert.equal(signals[1].aborted, true);
  newer.resolve(hidden);
  await settle();
  assert.match(text(render('B')), /71\.5.*评测细节暂不可见.*比赛进行中/);
  const writes = f.stateWrites.length;
  old.resolve(visible);
  await pending;
  assert.equal(f.stateWrites.length, writes);
  assert.doesNotMatch(text(render('B')), /Reader A only|主办方手动设定/);
  render('A');
  await settle();
  assert.match(text(render('A')), /Reader A only/);
  assert.doesNotMatch(text(render(undefined)), /Reader A only|主办方手动设定/);
  assert.deepEqual(accounts, ['A', 'A', 'B', 'A']);
  view.unmount();
});

for (const [code, message] of [
  ['account_changed', /账号已更改.*重新检测/],
  ['authentication_required', /登录后可查看提交历史/],
  ['identity_unknown', /无法确认当前账号.*重新检测/],
]) {
  test(`[score feedback] a history page reporting ${code} closes the picked scorecard`, async (t) => {
    const late = deferred(), retry = deferred();
    const history = [
      { ok: true, items: [submitFinal, submitOlder], nextCursor: 'next-page' },
      { ok: false, error: { code } },
      retry.promise,
    ];
    const viewed = { ...submitOlder, scoringDetails: { summary: 'Previous reader feedback' } };
    const detailReads = [];
    const f = await submitFixture(t, { query: (input, signal) => {
      if (input.action === 'my_attempts') return history.shift();
      detailReads.push(signal);
      return detailReads.length === 1 ? viewed : late.promise;
    } });
    const page = renderWithEffects(f, f.page);
    t.after(() => page.unmount());
    f.btn(page.update(), '提交记录与评分').props.onClick();
    page.update();
    await settle();
    const scores = () => f.renderElement(f.component(page.update(), 'ScoringPane'));
    f.btn(scores(), '#20').props.onClick();
    const view = renderWithEffects(f, f.component(scores(), 'Scorecard'));
    t.after(() => view.unmount());
    view.update();
    await settle();
    assert.match(text(view.update()), /Previous reader feedback/);

    const pending = f.btn(view.update(), '刷新结果').props.onClick();
    await f.btn(scores(), '加载更多').props.onClick();
    const blocked = scores();
    const notice = f.renderElement(f.component(blocked, 'HistoryNotice'));
    assert.match(text(notice), message);
    assert.equal(f.component(blocked, 'Scorecard'), undefined);
    view.unmount();
    assert.equal(detailReads[1].aborted, true);
    late.resolve(viewed);
    await pending;

    const retrying = f.btn(notice, '重试').props.onClick();
    assert.equal(f.component(scores(), 'Scorecard'), undefined);
    retry.resolve({ ok: false, error: { message: 'Temporary history failure' } });
    await retrying;
    assert.equal(f.component(scores(), 'Scorecard'), undefined);
    assert.equal(detailReads.length, 2);
  });
}

test('[score feedback] an older score can supply feedback and equal revisions keep the known scale', async (t) => {
  const summary = { ...submitOlder, updatedAt: '2026-11-27T00:02:00Z', scoringState: { ...submitOlder.scoringState, scoreMax: 150 } };
  const matching = { ...summary, scoringState: submitOlder.scoringState };
  let detail = matching;
  const f = await submitFixture(t, { query: async () => detail });
  const element = f.openScores();
  const history = { items: [summary] };
  const pane = () => f.renderElement(element, { history });
  const card = () => f.component(pane(), 'Scorecard');
  const view = renderWithEffects(f, card());
  const draw = () => view.update(card().props);
  const header = (tree) => text(f.find(tree, (node) => node.type === 'header'));
  const refresh = () => f.btn(draw(), '刷新结果').props.onClick();
  draw();
  await settle();
  assert.match(header(draw()), /63 \/ 150/);

  detail = { ...matching, updatedAt: '2026-11-27T00:01:00Z',
    scoringState: { ...matching.scoringState, displayScore: 54 },
    scoringDetails: { summary: 'Earlier scoring feedback', admin_set: true } };
  await refresh();
  assert.match(header(draw()), /63 \/ 150/);
  assert.doesNotMatch(header(draw()), /主办方手动设定|\b54\b/);
  assert.match(text(draw()), /Earlier scoring feedback.*这份反馈对应主办方手动设定/);

  detail = matching;
  const reread = refresh();
  assert.doesNotMatch(text(draw()), /Earlier scoring feedback|主办方手动设定/);
  await reread;
  assert.match(header(draw()), /63 \/ 150/);
  assert.match(text(pane()), /63 \/ 150/);

  detail = { ...matching, updatedAt: '2026-11-27T00:03:00Z' };
  await refresh();
  assert.match(header(draw()), /\b63\b/);
  assert.doesNotMatch(text(draw()), /\/ 150/);
  assert.doesNotMatch(text(pane()), /\/ 150/);
  view.unmount();
});

test('[submit-race] refreshes score details when the same attempt gains a final summary', async (t) => {
  const evaluating = { ...submitFinal, status: 'evaluating', updatedAt: '2026-11-27T00:00:00Z', scoringState: { state: 'evaluating' } };
  const scored = { ...submitFinal, updatedAt: '2026-11-27T00:02:00Z' };
  const initial = deferred(), refresh = deferred(), afterFinal = deferred();
  const replies = [initial, refresh, afterFinal];
  const inputs = [];
  const query = (input) => { inputs.push(input); return replies.shift().promise; };
  const f = await submitFixture(t);
  const pane = f.openScores();
  const card = (attempt) => f.component(f.renderElement(pane, { history: { items: [attempt] }, query }), 'Scorecard');
  const view = renderWithEffects(f, card(evaluating));
  view.update(card(evaluating).props);
  const old = { ...evaluating, authorName: 'Earlier submitter label', scorecard: '{"dimensions":{"oldMetric":0.2}}' };
  initial.resolve(old);
  await settle();
  assert.match(text(view.update(card(evaluating).props)), /oldMetric/);
  const manual = f.btn(view.update(card(evaluating).props), '刷新结果').props.onClick();
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].sync, false);
  assert.equal(inputs[1].sync, undefined);
  const immediate = text(view.update(card(scored).props));
  assert.match(immediate, /评分完成/);
  assert.match(immediate, /最终分数\s+71\.5/);
  assert.doesNotMatch(immediate, /oldMetric|Earlier submitter label/);
  assert.equal(inputs.length, 3, 'a newer observation of the same attempt triggers a detail read');

  // Even the latest read can hit a stale platform replica.
  afterFinal.resolve(old);
  refresh.resolve(old);
  await manual;
  await settle();
  const settled = text(view.update(card(scored).props));
  assert.match(settled, /评分完成/);
  assert.match(settled, /最终分数\s+71\.5/);
  assert.doesNotMatch(settled, /oldMetric|Earlier submitter label/);
  view.unmount();
});

test('[submit-race] ignores detail for A arriving after the user selects B', async (t) => {
  const a = { ...submitFinal, challengeTitle: 'Submission A' };
  const b = { ...submitOlder, challengeTitle: 'Submission B' };
  const old = deferred(), latest = deferred();
  const query = ({ attemptId }) => attemptId === a.id ? old.promise : latest.promise;
  const f = await submitFixture(t);
  const pane = f.openScores();
  const card = (picked) => f.component(f.renderElement(pane, { history: { items: [a, b] }, query, picked }), 'Scorecard');
  const view = renderWithEffects(f, card(a));
  view.update(card(a).props);
  view.update(card(b).props);
  latest.resolve({ ...b, authorName: 'Submitter B' });
  await settle();
  const writes = f.stateWrites.length;
  old.resolve({ ...a, authorName: 'Submitter A' });
  await settle();
  const result = text(view.update(card(b).props));
  assert.match(result, /Submission B.*63\b.*Submitter B/);
  assert.doesNotMatch(result, /Submission A|Submitter A|71\.5/);
  assert.equal(f.stateWrites.length, writes);
  view.unmount();
});

test('[submit-race] discards a stale confirmation reply and rejects the earlier button callback', async (t) => {
  const older = deferred();
  const calls = [];
  const f = await submitFixture(t, {
    state: { ...submitTaskState, submission: submitRisk },
    submission: (input) => { calls.push(input); return older.promise; },
  });
  const workflow = f.workflow();
  const view = renderWithEffects(f, workflow);
  const a = view.update().props.controls;
  const confirm = f.btn(a, '知悉配额风险，继续本次提交').props.onClick;
  const inFlight = confirm();
  const b = { ...submitTaskState, submission: { ...submitRisk, requestId: 'second-quota' } };
  view.update({ state: b });
  const writes = f.stateWrites.length;
  older.resolve({ ok: false, error: { message: 'old confirmation failed' }, submission: { ...submitRisk, status: 'dispatched' } });
  await inFlight;
  assert.equal(f.stateWrites.length, writes);
  const current = view.update({ state: b });
  assert.equal(current.props.request.requestId, b.submission.requestId);
  assert.doesNotMatch(text(current.props.error), /old confirmation failed/);
  await confirm();
  assert.deepEqual(calls.map(({ requestId }) => requestId), [submitRisk.requestId]);
  view.unmount();
});

test('[submit-race] ignores an earlier projection read failing after a fresh session is shown', async (t) => {
  const previous = deferred(), current = deferred();
  const f = await submitFixture(t);
  const task = f.task();
  const view = renderWithEffects(f, task);
  const refresh = (id) => id === f.session.id ? previous.promise : current.promise;
  view.update({ refreshProjections: refresh });
  const next = { ...f.session, id: 'other-task' };
  view.update({ session: next, refreshProjections: refresh });
  current.resolve();
  await settle();
  const writes = f.stateWrites.length;
  previous.reject(new Error('previous projection failed'));
  await settle();
  assert.equal(view.update({ session: next, refreshProjections: refresh }).type.name, 'TaskWorkflow');
  assert.equal(f.stateWrites.length, writes);
  view.unmount();
});

test('[review-144] running task details keep submission and result lookup disabled', async (t) => {
  const f = await clientFixture(t);
  const state = {
    task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' },
    receipt: { attemptId: 41, submissionState: 'created' },
  };
  const workflow = taskDrawer(f, () => state, async () => ({ ok: true }), { running: true });
  const view = workflow();
  for (const label of ['提交', '查询结果 #41']) {
    const button = f.find(view, (node) => node.type === 'button' && text(node).trim() === label);
    assert.equal(button.props.disabled, true, label);
  }
});
