import assert from 'node:assert/strict';
import test from 'node:test';
import {
  codexSidebarFixture,
  deferred,
  findAll,
  raceMaterial,
  racePermissions,
  raceTicket,
  renderWithEffects,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  submitTaskState,
  text,
} from './harness.mjs';


const railAccount = 'rail-account';
const railBase = 'https://play.example.test';
const railChallenge = { id: 'rail-challenge', title: 'Rail challenge', baseUrl: railBase };
const railSession = 'submit-task';
const railMaterial = { requestId: 'rail-material', operation: 'submit', scopes: [{ path: '/external/package.zip', kind: 'file' }] };
const railQuota = { requestId: 'rail-quota', status: 'awaiting_user', policy: { askFirst: true },
  expectedAccount: { id: railAccount }, baseUrl: railBase, workspaceId: 'ws',
  counts: { scope: 'current_account', counted: 2, lifetime: 5 }, limits: [{ period: 'day', limit: 3 }] };

async function rightRailFixture(t, { rows, state, materials, submission, query, run, materialChanges, submissionChanges, refreshProjections, account = railAccount } = {}) {
  const child = { childId: railSession, label: 'Rail child', mode: 'continuable', challenge: railChallenge,
    state: 'ended', liveEnd: { stopReason: 'error' }, createdAt: '2026-11-26T10:00:00Z' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows ?? [child] });
  const { f } = panel;
  const component = (tree, name) => f.find(tree, (node) => node.type?.name === name);
  const render = (element, overrides) => f.render(element.type, { ...element.props, ...overrides });
  const button = (tree, label) => f.find(tree, (node) => node.type === 'button' && text(node) === label);
  const rail = panel.sidebar();
  const attention = component(rail, 'ControllerAttention');
  const workflowState = () => ({ task: { challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }, ...state?.() });
  const session = { id: railSession, workspaceId: 'ws' };
  const access = () => true;
  const workflowProps = { session, state: workflowState(), useSessionAccess: access, workspaceId: 'ws', controllerId: 'controller',
    account, platformBase: railBase, materials, submission, run, materialChanges, submissionChanges, refreshProjections };
  const attentionTree = () => render(attention, { ...workflowProps, tasks: [{ session, state: workflowState() }] });
  const workflow = (section) => {
    const node = f.find(attentionTree(), (item) => item.type?.name === 'RailTaskAction' && item.props.section === section);
    return node && component(render(node), 'TaskWorkflow');
  };
  const permissions = (overrides) => {
    const element = workflow('material');
    return element && component(render(element, overrides), 'MaterialPermissions');
  };
  const results = component(rail, 'ControllerRailResults');
  const schedule = component(rail, 'ControllerRailSchedule');
  return { ...panel, attentionTree, renderElement: render, button, rail, workflow, permissions,
    results: () => render(results, { query, account, platformBase: railBase }), schedule };
}

test('[right-rail] puts attention ahead of running work, results and the schedule', async (t) => {
  const { f, rail } = await rightRailFixture(t, { rows: [{ childId: 'running', state: 'running', provider: 'dsh', challenge: railChallenge }] });
  const content = f.find(rail, (node) => node.props?.className === 'pg-controller-task-content');
  const children = content.props.children.flat(Infinity).filter(Boolean);
  assert.deepEqual(children.slice(0, 4).map(({ type, props }) => type.name ?? props['data-rail-section']),
    ['ControllerAttention', 'running', 'ControllerRailResults', 'ControllerRailSchedule']);
});

test('[right-rail] renders only the quiet line when no action is required', async (t) => {
  const { rail, f, renderElement } = await rightRailFixture(t, { rows: [] });
  const attention = f.find(rail, (node) => node.type?.name === 'ControllerAttention');
  assert.equal(text(renderElement(attention)), '没有需要你处理的事');
});

test('[right-rail] authorizes via the original MaterialPermissions and the same Host ticket', async (t) => {
  const calls = [];
  const materials = async (input) => {
    calls.push(input);
    return input.action === 'status' ? racePermissions(railMaterial) : raceTicket(railMaterial);
  };
  const submission = async (input) => { calls.push(input); return { ok: true }; };
  const rail = await rightRailFixture(t, { state: () => ({ materialAccess: railMaterial }), materials, submission });
  const permissions = rail.permissions();
  const view = renderWithEffects({ ...rail.f, renderElement: rail.renderElement }, permissions);
  view.update({});
  await settle();
  await rail.button(view.update({}), '允许').props.onClick();
  const direct = calls.filter(({ action }) => action !== 'status');
  calls.length = 0;
  const detail = await submitFixture(t, { state: { ...submitTaskState, materialAccess: railMaterial }, materials, submission });
  const original = detail.renderElement(detail.workflow()).props.permissions;
  const detailView = renderWithEffects(detail, original);
  detailView.update({});
  await settle();
  await detail.btn(detailView.update({}), '允许引用并继续交接').props.onClick();
  assert.equal(permissions.type.name, original.type.name);
  assert.deepEqual(direct, calls.filter(({ action }) => action !== 'status'));
  assert.ok(direct.every(({ sessionId }) => sessionId === railSession));
  view.unmount();
  detailView.unmount();
});

test('[right-rail] confirms the existing quota request and displays the recorded count and limit', async (t) => {
  const calls = [];
  const submission = async (input) => { calls.push(input); return { ok: true, submission: { ...railQuota, status: 'dispatched' } }; };
  const rail = await rightRailFixture(t, { state: () => ({ submission: railQuota }), submission });
  const workflow = rail.workflow('quota');
  const card = rail.renderElement(workflow);
  assert.match(text(card), /今天已占名额\s+2\s*\/\s*3/);
  assert.match(text(card), /本题累计提交\s+5/);
  await rail.button(card, '确认提交').props.onClick();
  assert.deepEqual(calls, [{ action: 'confirm_quota', requestId: railQuota.requestId, sessionId: railSession }]);
  assert.equal(rail.button(rail.renderElement(workflow), '确认提交'), undefined);
});

const submitQuotaLabel = '知悉配额风险，继续本次提交';
const railQuotaLabel = '确认提交';

async function pairedSubmissionViews(t, { initial, reply, materials, rows }) {
  const snapshot = () => Object.freeze({
    task: Object.freeze({ challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }),
    ...Object.fromEntries(Object.entries(structuredClone(initial)).map(([key, value]) => [key, Object.freeze(value)])),
  });
  const detailState = snapshot();
  const railState = snapshot();
  const calls = [];
  const submission = async (input) => {
    calls.push(input);
    return typeof reply === 'function' ? reply(input) : reply;
  };
  const refreshes = [];
  const refreshing = deferred();
  const refresh = (source) => (sessionId) => {
    refreshes.push([source, sessionId]);
    return refreshing.promise;
  };
  const detail = await submitFixture(t, { state: detailState, account: railAccount, platformBase: railBase, workspaceId: 'ws',
    submission, materials, refreshProjections: refresh('submit') });
  const rail = await rightRailFixture(t, { rows, state: () => railState, submission, materials,
    materialChanges: detail.page.props.materialChanges, submissionChanges: detail.page.props.submissionChanges,
    refreshProjections: refresh('rail') });
  const detailWorkflow = detail.workflow();
  const submitButton = (label, overrides = {}) => {
    const tree = detail.renderElement(detailWorkflow, overrides);
    return detail.btn(tree.props.controls ?? tree, label);
  };
  const railButton = (label) => {
    const workflow = rail.workflow('quota');
    return workflow && rail.button(rail.renderElement(workflow), label);
  };
  // Ignore the initial DSH projection read from mounting SelectedTask.
  refreshes.length = 0;
  return { calls, refreshes, refreshing, detail, rail, detailState, detailWorkflow, submitButton, railButton };
}

for (const source of ['submit', 'rail']) {
  test(`[right-rail] ${source} confirmation clears both independent snapshots while refresh is pending`, async (t) => {
    const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
      reply: { ok: true, submission: { ...railQuota, status: 'dispatched' } } });
    const fromSubmit = f.submitButton(submitQuotaLabel);
    const fromRail = f.railButton(railQuotaLabel);
    assert.ok(fromSubmit && fromRail);
    await (source === 'submit' ? fromSubmit : fromRail).props.onClick();
    assert.deepEqual(f.refreshes, [[source, railSession]]);
    // Exercise the other entry's already-rendered handler before its next commit.
    await (source === 'submit' ? fromRail : fromSubmit).props.onClick();
    assert.deepEqual(f.calls, [{ action: 'confirm_quota', requestId: railQuota.requestId, sessionId: railSession }]);
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    assert.equal(f.railButton(railQuotaLabel), undefined);
    f.refreshing.resolve();
  });

  test(`[right-rail] ${source} material resume exposes the next quota decision in both independent snapshots`, async (t) => {
    const materials = async ({ action }) => action === 'status' ? racePermissions(railMaterial) : raceTicket(railMaterial);
    const f = await pairedSubmissionViews(t, { initial: { materialAccess: railMaterial }, materials,
      reply: { ok: true, submission: railQuota } });
    const fromRail = source === 'rail';
    const fixture = fromRail ? { ...f.rail.f, renderElement: f.rail.renderElement } : f.detail;
    const permissions = fromRail ? f.rail.permissions() : f.detail.renderElement(f.detailWorkflow).props.permissions;
    const view = renderWithEffects(fixture, permissions);
    t.after(() => view.unmount());
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    assert.equal(f.railButton(railQuotaLabel), undefined);
    view.update({});
    await settle();
    const button = fromRail ? f.rail.button(view.update({}), '允许')
      : f.detail.btn(view.update({}), '允许引用并继续交接');
    await button.props.onClick();
    assert.deepEqual(f.calls, [{ action: 'request', material_request_id: railMaterial.requestId, sessionId: railSession }]);
    assert.deepEqual(f.refreshes, [[source, railSession]]);
    assert.ok(f.submitButton(submitQuotaLabel));
    assert.ok(f.railButton(railQuotaLabel));
    f.refreshing.resolve();
  });
}

for (const presentation of ['Submit', 'task detail']) {
  test(`[right-rail] cancel in ${presentation} retracts the stale rail action before refresh`, async (t) => {
    const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
      reply: { ok: true, submission: { ...railQuota, status: 'not_created' } } });
    const fromRail = f.railButton(railQuotaLabel);
    assert.ok(fromRail);
    const cancel = f.submitButton('取消本次请求', { inline: presentation === 'Submit' });
    await cancel.props.onClick();
    assert.deepEqual(f.refreshes, [['submit', railSession]]);
    await fromRail.props.onClick();
    assert.deepEqual(f.calls, [{ action: 'cancel', requestId: railQuota.requestId, sessionId: railSession }]);
    assert.equal(f.railButton(railQuotaLabel), undefined);
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    f.refreshing.resolve();
  });
}

test('[right-rail] retains a cancellation across two consecutive transitions while one projection lags', async (t) => {
  const dispatched = Object.freeze({ ...railQuota, status: 'dispatched' });
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
    reply: ({ action }) => ({ ok: true, submission: action === 'confirm_quota' ? dispatched : { ...railQuota, status: 'not_created' } }) });
  await f.railButton(railQuotaLabel).props.onClick();
  const refreshedDetail = { state: Object.freeze({ ...f.detailState, submission: dispatched }) };
  await f.submitButton('取消本次请求', refreshedDetail).props.onClick();
  assert.deepEqual(f.refreshes, [['rail', railSession], ['submit', railSession]]);
  assert.equal(f.submitButton('取消本次请求', refreshedDetail), undefined);
  assert.equal(f.railButton(railQuotaLabel), undefined);
  assert.deepEqual(f.calls.map(({ action }) => action), ['confirm_quota', 'cancel']);
  f.refreshing.resolve();
});

test('[right-rail] merges season and hub deadlines and prefers the active round over its parent', async (t) => {
  const now = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date'], now });
  const at = (days) => new Date(now + days * 86_400_000).toISOString();
  const season = { key: 'season', source: 'seasons', title: 'Season', startAt: at(-2), endAt: at(3) };
  const hub = { ...season, source: 'hub', endAt: at(2) };
  const round = { ...season, key: 'round-1', parentKey: season.key, title: 'Round 1', endAt: at(1) };
  const read = async (items) => {
    const readNotices = async () => ({ ok: true, scope: railBase, sources: ['seasons', 'hub'], items });
    const f = await rightRailFixture(t);
    const view = renderWithEffects({ ...f.f, renderElement: f.renderElement }, f.schedule);
    try {
      view.update({ readNotices, platformBase: railBase });
      await settle();
      return findAll(view.update({ readNotices, platformBase: railBase }), (node) => node.type === 'li');
    } finally { view.unmount(); }
  };
  const parentRows = await read([season, hub]);
  assert.deepEqual(parentRows.map(({ props }) => props.key), [season.key]);
  assert.equal(findAll(parentRows[0], (node) => node.type === 'time')[0].props.dateTime, hub.endAt);
  const roundRows = await read([season, hub, round]);
  assert.deepEqual(roundRows.map(({ props }) => props.key), [round.key]);
  assert.match(text(roundRows[0]), /Round 1/);
  assert.deepEqual(await read([season, { ...hub, officialStatus: 'ended' }]), []);
});

test('[right-rail] invalidates the Submit material status when the rail denies access', async (t) => {
  const calls = [];
  let requests = [railMaterial];
  const grants = [{ path: '/external', kind: 'directory' }];
  let revision = 0;
  const materialChanges = {
    subscribe: () => () => {},
    revision: (sessionId) => sessionId === railSession ? revision : 0,
    publish: (sessionId) => { assert.equal(sessionId, railSession); revision++; },
  };
  const materials = async (input) => {
    calls.push(input);
    if (input.action === 'deny') requests = requests.filter(({ requestId }) => requestId !== input.requestId);
    return { ok: true, requests, grants };
  };
  const state = { ...submitTaskState, materialAccess: railMaterial };
  const rail = await rightRailFixture(t, { state: () => state, materials, materialChanges });
  const detail = await submitFixture(t, { state, materials, materialChanges });
  const railView = renderWithEffects({ ...rail.f, renderElement: rail.renderElement }, rail.permissions());
  const detailView = renderWithEffects(detail, detail.renderElement(detail.workflow()).props.permissions);
  railView.update({});
  detailView.update({});
  await settle();
  assert.ok(detail.btn(detailView.update({}), '允许引用并继续交接'));
  assert.ok(detail.btn(detailView.update({}), '拒绝本次请求'));
  await rail.button(railView.update({}), '拒绝本次请求').props.onClick();
  assert.deepEqual(calls.filter(({ action }) => action !== 'status'),
    [{ action: 'deny', sessionId: railSession, requestId: railMaterial.requestId }]);
  assert.equal(revision, 1);
  assert.equal(rail.button(railView.update({}), '允许'), undefined);
  assert.equal(detail.btn(detailView.update({}), '允许引用并继续交接'), undefined);
  await settle();
  assert.match(text(detailView.update({})), /本次任务已允许的范围.*\/external/);
  railView.unmount();
  detailView.unmount();
});

test('[right-rail] drops a late material authorization after changing accounts', async (t) => {
  const pending = Promise.withResolvers();
  const submissions = [];
  const rail = await rightRailFixture(t, { state: () => ({ materialAccess: railMaterial }),
    materials: (input) => input.action === 'status' ? Promise.resolve(racePermissions(railMaterial)) : pending.promise,
    submission: async (input) => { submissions.push(input); return { ok: true }; } });
  const view = renderWithEffects({ ...rail.f, renderElement: rail.renderElement }, rail.permissions());
  view.update({});
  await settle();
  const authorization = rail.button(view.update({}), '允许').props.onClick();
  view.update(rail.permissions({ account: 'other' }).props);
  await settle();
  const writes = rail.f.stateWrites.length;
  pending.resolve(raceTicket(railMaterial));
  await authorization;
  assert.deepEqual(submissions, []);
  assert.equal(rail.f.stateWrites.length, writes);
  view.unmount();
});

test('[right-rail] shows recent results only for a verified account and filters foreign records', async (t) => {
  const calls = [];
  const query = async (input) => {
    if (input.action !== 'my_attempts') return {};
    calls.push(input);
    return { ok: true, baseUrl: railBase, items: [
      { ...submitFinal, authorId: railAccount }, { ...submitOlder, authorId: 'other', challengeTitle: 'Foreign result' },
    ] };
  };
  const anonymous = await rightRailFixture(t, { account: null, query });
  assert.equal(anonymous.results(), null);
  anonymous.runEffects();
  assert.deepEqual(calls, []);
  const verified = await rightRailFixture(t, { query });
  verified.results(); verified.runEffects(); await settle();
  assert.deepEqual(calls, [{ action: 'my_attempts', allChallenges: true, limit: 4 }]);
  assert.match(text(verified.results()), /最终分.*71\.5|71\.5.*最终分/);
  assert.doesNotMatch(text(verified.results()), /Foreign result/);
});

test('[right-rail] keeps task details independent of the rail toggle', async (t) => {
  const { f, render, taskDetails } = await rightRailFixture(t);
  taskDetails();
  f.find(render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
  assert.equal(f.find(render(), (node) => node.props?.id === 'pg-controller-tasks'), undefined);
  assert.match(text(f.find(render(), (node) => node.props?.id === 'pg-controller-task-details')), /Rail child/);
});

test('[right-rail] guides a new workspace to the challenge catalog', async (t) => {
  const { f, rail, button, render } = await rightRailFixture(t, { rows: [] });
  assert.match(text(rail), /从这里开始/);
  button(rail, '浏览赛题').props.onClick();
  assert.equal(f.find(render(), (node) => node.props?.role === 'tab' && text(node) === '赛题').props['aria-selected'], true);
});

test('[right-rail-r2] opens the grouped task list in task details outside the rail', async (t) => {
  const { f, rail, render, button } = await rightRailFixture(t);
  assert.equal(f.find(rail, (node) => node.props?.['data-rail-section'] === 'all'), undefined);
  assert.doesNotMatch(text(rail), /Rail child/);
  button(render(), '任务详情').props.onClick();
  const details = f.find(render(), (node) => node.props?.id === 'pg-controller-task-details');
  assert.match(text(details), /Rail challenge.*Rail child/);
  f.find(details, (node) => node.props?.className === 'pg-controller-row').props.onClick();
  assert.ok(f.find(render(), (node) => node.props?.className === 'pg-controller-detail'));
});

test('[right-rail-r2] Later preserves the original confirmation in task details', async (t) => {
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
    reply: { ok: true, submission: { ...railQuota, status: 'dispatched' } } });
  const later = f.railButton('稍后');
  assert.ok(later);
  later.props.onClick();
  assert.deepEqual(f.calls, []);
  assert.ok(f.submitButton(submitQuotaLabel));
  assert.equal(f.railButton(railQuotaLabel), undefined);
  f.railButton('查看提交确认').props.onClick();
  assert.ok(f.railButton(railQuotaLabel));
  await f.submitButton(submitQuotaLabel).props.onClick();
  assert.deepEqual(f.calls.map(({ requestId }) => requestId), [railQuota.requestId]);
  assert.equal(f.railButton(railQuotaLabel), undefined);
  assert.equal(f.railButton('稍后'), undefined);
  f.refreshing.resolve();
});

test('[right-rail-r2] hides the empty message while a failure needs attention', async (t) => {
  const f = await rightRailFixture(t);
  const card = f.attentionTree();
  assert.match(text(card), /任务失败/);
  assert.doesNotMatch(text(card), /没有需要你处理的事/);
});

for (const [action, label, navigate] of [
  ['confirm_quota', railQuotaLabel, 'select'],
  ['cancel', '取消本次请求', 'hide'],
]) {
  test(`[right-rail-r2] publishes ${action} to the original task after ${navigate}`, async (t) => {
    const reply = deferred();
    const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
    const staleDetail = f.submitButton(submitQuotaLabel);
    const fromRail = f.railButton(label);
    assert.ok(staleDetail && fromRail);
    const pending = fromRail.props.onClick();
    if (navigate === 'select') {
      const actionCard = f.rail.f.find(f.rail.attentionTree(), (node) => node.type?.name === 'RailTaskAction');
      const next = f.rail.f.find(f.rail.renderElement(actionCard, { selectedTask: 'another-task' }),
        (node) => node.type?.name === 'TaskWorkflow');
      f.rail.renderElement(next);
    } else {
      f.rail.f.unmount(f.rail.workflow('quota').type);
    }
    reply.resolve({ ok: true, submission: { ...railQuota, status: action === 'cancel' ? 'not_created' : 'dispatched' } });
    await pending;
    await staleDetail.props.onClick();
    assert.deepEqual(f.calls, [{ action, requestId: railQuota.requestId, sessionId: railSession }]);
    assert.deepEqual(f.refreshes, [['rail', railSession]]);
    assert.equal(f.submitButton(submitQuotaLabel), undefined);
    f.refreshing.resolve();
  });
}

test('[right-rail-r2] retries a rejected projection when Refresh tasks is clicked', async (t) => {
  const f = await codexSidebarFixture(t, undefined, { taskRows: [{ childId: railSession, mode: 'continuable' }] });
  let reads = 0;
  Object.assign(f.props, { useSessionAccess: () => true, refreshProjections: async () => {
    if (++reads === 1) throw new Error('transient projection failure');
  } });
  const reader = () => f.f.find(f.sidebar(), (node) => node.type?.name === 'RailProjectionReader');
  const element = reader();
  const view = renderWithEffects({ ...f.f, renderElement: (node, props) => f.f.render(node.type, { ...node.props, ...props }) }, element);
  view.update({});
  await settle();
  assert.match(text(view.update({})), /无法读取任务状态/);
  f.f.find(f.sidebar(), (node) => node.props?.['aria-label'] === '刷新任务').props.onClick();
  view.update(reader().props);
  await settle();
  assert.equal(reads, 2);
  assert.doesNotMatch(text(view.update(reader().props)), /无法读取任务状态/);
  view.unmount();
});

test('[right-rail-r2] refreshes recent results after a task poll and a completed rail submission', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let count = 0;
  let state = 'running';
  const query = async () => ({ ok: true, baseUrl: railBase,
    items: [{ ...submitFinal, authorId: railAccount, challengeTitle: 'Result revision ' + ++count }] });
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota },
    rows: () => [{ childId: railSession, mode: 'continuable', state, challenge: railChallenge }],
    reply: { ok: true, submission: { ...railQuota, status: 'dispatched' } } });
  const results = () => f.rail.f.find(f.rail.sidebar(), (item) => item.type?.name === 'ControllerRailResults');
  const view = renderWithEffects({ ...f.rail.f, renderElement: f.rail.renderElement }, results());
  const props = () => ({ ...results().props, query, account: railAccount, platformBase: railBase,
    submissionChanges: f.detail.page.props.submissionChanges });
  view.update(props());
  await settle();
  assert.match(text(view.update(props())), /Result revision 1/);
  state = 'ended';
  t.mock.timers.tick(4000);
  await settle();
  view.update(props());
  await settle();
  assert.match(text(view.update(props())), /Result revision 2/);
  await f.railButton(railQuotaLabel).props.onClick();
  view.update(props());
  await settle();
  assert.match(text(view.update(props())), /Result revision 3/);
  f.refreshing.resolve();
  view.unmount();
});

test('[right-rail-r2] shows active round elapsed time, latest tool and the creation-only fallback', async (t) => {
  const now = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date'], now });
  const rows = [
    { childId: 'native', mode: 'continuable', label: 'Native', state: 'running',
      activeSince: now - 65000, activity: { phase: 'tool-running', toolName: 'read_file', args: 'private value' } },
    { childId: 'older', mode: 'external', label: 'Legacy', state: 'running', createdAt: now - 100000 },
  ];
  const f = await rightRailFixture(t, { rows });
  const running = () => f.f.find(f.sidebar(), (node) => node.props?.['data-rail-section'] === 'running');
  assert.match(text(running()), /本轮用时.*1.*05.*read_file/);
  assert.match(text(running()), /Legacy.*创建于/);
  assert.doesNotMatch(text(running()), /private value/);
});

test('[right-rail-r2] invalidates a completed material grant after the rail closes without resuming it', async (t) => {
  const approval = deferred();
  const invalidations = [];
  const submissions = [];
  const materialChanges = { subscribe: () => () => {}, revision: () => invalidations.length,
    publish: (sessionId) => invalidations.push(sessionId) };
  const rail = await rightRailFixture(t, { state: () => ({ materialAccess: railMaterial }), materialChanges,
    materials: ({ action }) => action === 'status' ? Promise.resolve(racePermissions(railMaterial)) : approval.promise,
    submission: async (input) => { submissions.push(input); return { ok: true }; } });
  const view = renderWithEffects({ ...rail.f, renderElement: rail.renderElement }, rail.permissions());
  view.update({});
  await settle();
  const grant = rail.button(view.update({}), '允许').props.onClick();
  view.unmount();
  approval.resolve(raceTicket(railMaterial));
  await grant;
  assert.deepEqual(submissions, []);
  assert.deepEqual(invalidations, [railSession]);
});

test('[right-rail-r2] automatically retries a projection on the next controller poll', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.UTC(2026, 10, 29, 12) });
  const child = { childId: railSession, mode: 'continuable', challenge: railChallenge };
  const f = await codexSidebarFixture(t, undefined, { taskRows: [child] });
  let reads = 0;
  let projectionsBySession = {};
  const ready = { state: 'ready', values: { workingDirectory: '/workspace', playgroundTask: {
    task: { challengeId: railChallenge.id, baseUrl: railBase }, materialAccess: railMaterial,
  } } };
  Object.assign(f.props, { useSessionAccess: () => true,
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession }),
    materials: async () => racePermissions(railMaterial),
    refreshProjections: async () => {
      if (++reads === 1) throw new Error('transient projection failure');
      projectionsBySession = { [railSession]: ready };
    } });
  const reader = () => f.f.find(f.sidebar(), (node) => node.type?.name === 'RailProjectionReader');
  const element = reader();
  const view = renderWithEffects({ ...f.f, renderElement: (node, props) => f.f.render(node.type, { ...node.props, ...props }) }, element);
  view.update({});
  await settle();
  assert.match(text(view.update({})), /无法读取任务状态/);
  t.mock.timers.tick(4000);
  await settle();
  view.update(reader().props);
  await settle();
  assert.equal(reads, 2);
  const attention = f.f.find(f.sidebar(), (node) => node.type?.name === 'ControllerAttention');
  assert.equal(attention.props.tasks[0].state.materialAccess.requestId, railMaterial.requestId);
  assert.equal(reader(), undefined);
  view.unmount();
});

function review146ControllerState(panel, projection, extra = {}) {
  const session = { id: railSession, workspaceId: 'ws', cwd: '/workspace',
    projectionValues: review146Ready(undefined).values };
  Object.assign(panel.props, {
    useSessionAccess: () => true,
    useSessions: (select) => select({ ids: [railSession], byId: { [railSession]: session },
      projectionsBySession: { [railSession]: projection() } }),
    ...extra,
  });
  const signIn = (account, platform = railBase) => {
    const auth = panel.f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel');
    auth.props.onStatusChange('authenticated', { id: account }, platform);
  };
  const details = () => {
    const tree = panel.taskDetails();
    const row = panel.f.find(tree, (node) => node.props?.className === 'pg-controller-row');
    if (row) row.props.onClick();
    return panel.taskDetails();
  };
  const workflow = () => {
    const entry = panel.f.find(details(), (node) => node.type?.name === 'RailTaskAction');
    return entry && panel.f.find(panel.renderElement(entry), (node) => node.type?.name === 'TaskWorkflow');
  };
  return { signIn, details, workflow };
}

const review146Ready = (submission) => ({ state: 'ready', values: { workingDirectory: '/workspace', playgroundTask: {
  task: { challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }, submission,
} } });

test('[review-146] task detail blocks another account from confirming or cancelling a quota request', async (t) => {
  const panel = await rightRailFixture(t);
  const calls = [];
  let quota = railQuota;
  const controller = review146ControllerState(panel, () => review146Ready(quota), {
    submission: async (input) => { calls.push(input); return { ok: true }; },
  });
  controller.signIn(railAccount);
  const before = panel.renderElement(controller.workflow());
  const staleConfirm = panel.button(before, submitQuotaLabel);
  const staleCancel = panel.button(before, '取消本次请求');
  assert.ok(staleConfirm && staleCancel);
  controller.signIn('account-b');
  const next = panel.renderElement(controller.workflow());
  for (const button of [staleConfirm, staleCancel, panel.button(next, submitQuotaLabel), panel.button(next, '取消本次请求')]) {
    await button?.props.onClick();
  }
  assert.deepEqual(calls, []);
  for (const [platform, workspaceId] of [['https://other.example.test', 'ws'], [railBase, 'other-ws']]) {
    quota = { ...railQuota, workspaceId };
    controller.signIn(railAccount, platform);
    const detail = panel.renderElement(controller.workflow());
    assert.equal(panel.button(detail, submitQuotaLabel), undefined);
    assert.equal(panel.button(detail, '取消本次请求'), undefined);
  }
});

test('[review-146] task detail reads and retries its projection with the right rail closed', async (t) => {
  for (const [initial, retry] of [[undefined, false], [{ state: 'idle' }, false], [{ state: 'error' }, true]]) {
    const panel = await rightRailFixture(t);
    let projection = initial;
    const reads = [];
    const controller = review146ControllerState(panel, () => projection, {
      submission: async () => assert.fail('loading a projection cannot submit'),
      refreshProjections: async (id) => {
        reads.push(id);
        if (retry && reads.length === 1) throw new Error('temporary projection failure');
        projection = review146Ready(railQuota);
      },
    });
    controller.signIn(railAccount);
    panel.f.find(panel.render(), (node) => node.props?.['aria-label'] === '隐藏任务侧栏').props.onClick();
    assert.equal(panel.sidebar(), undefined);
    const reader = () => panel.f.find(controller.details(), (node) =>
      node.props?.sessionId === railSession && node.props?.refreshProjections === panel.props.refreshProjections);
    assert.ok(reader(), `detail must read a projection in state ${initial?.state ?? 'missing'}`);
    const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, reader());
    view.update({});
    await settle();
    if (retry) {
      panel.f.find(controller.details(), (node) => node.props?.['aria-label'] === '刷新任务').props.onClick();
      view.update(reader().props);
      await settle();
    }
    assert.deepEqual(reads, retry ? [railSession, railSession] : [railSession]);
    assert.ok(panel.button(panel.renderElement(controller.workflow()), submitQuotaLabel));
    view.unmount();
  }
});

test('[review-146] a Submit confirmation updates the rail after returning to the controller', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  f.detail.renderElement(f.detail.page, { active: false });
  f.detail.unmount(f.detailWorkflow.type);
  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  assert.deepEqual(f.refreshes, [['submit', railSession]]);
  assert.equal(f.railButton(railQuotaLabel), undefined);
  f.refreshing.resolve();
});

test('[review-146] a former account’s delayed Submit confirmation stays out of the new account', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  const other = { ...railQuota, expectedAccount: { id: 'account-b' } };
  f.detail.renderElement(f.detail.page, { active: false, account: 'account-b' });
  f.detail.unmount(f.detailWorkflow.type);
  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  const current = f.detail.renderElement(f.detailWorkflow, { account: 'account-b',
    state: { ...f.detailState, submission: { ...railQuota, status: 'dispatched' } } });
  assert.equal(current.props.request, undefined);
  assert.ok(f.submitButton(submitQuotaLabel, { state: { ...f.detailState, submission: other }, account: 'account-b' }));
  assert.equal(f.detail.page.props.submissionChanges.getSnapshot().size, 0);
  f.refreshing.resolve();
});

test('[review-146] the rail keeps the second Host material request after approval enters quota confirmation', async (t) => {
  const record = { ...raceMaterial('record-reference'), operation: 'check' };
  let projection = { materialAccess: railMaterial };
  let requests = [railMaterial, record];
  const decisions = [];
  const submission = async () => {
    projection = { materialAccess: null, submission: railQuota };
    return { ok: true, submission: railQuota };
  };
  const materials = async ({ action, requestId }) => {
    if (action === 'status') return { ok: true, requests, grants: [] };
    decisions.push([action, requestId]);
    requests = requests.filter((request) => request.requestId !== requestId);
    return requestId === railMaterial.requestId ? raceTicket(railMaterial)
      : { ok: true, input: { action: 'materials', material_request_id: record.requestId } };
  };
  const recorded = [];
  const run = async (sessionId, input) => { recorded.push([sessionId, input]); return { ok: true }; };
  const panel = await rightRailFixture(t, { state: () => projection, materials, submission, run });
  const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, panel.permissions());
  view.update({});
  await settle();
  const cardFor = (tree, entry) => panel.f.find(tree, (node) => node.type === 'article' && text(node).includes(entry.scopes[0].path));
  await panel.button(cardFor(view.update({}), railMaterial), '允许').props.onClick();
  const permissions = panel.permissions();
  assert.ok(permissions, 'Host still has a material request after the projection cleared its hint');
  view.update(permissions.props);
  await settle();
  const remaining = cardFor(view.update(permissions.props), record);
  assert.ok(remaining);
  await panel.button(remaining, '允许').props.onClick();
  assert.deepEqual(decisions, [['authorize', railMaterial.requestId], ['authorize', record.requestId]]);
  assert.deepEqual(recorded, [[railSession, { action: 'materials', material_request_id: record.requestId }]]);
  assert.equal(cardFor(view.update(permissions.props), record), undefined);
  view.unmount();
});

test('[review-146c] a Host reply advances the controller detail after leaving Submit for scoring', async (t) => {
  const reply = deferred();
  const f = await pairedSubmissionViews(t, { initial: { submission: railQuota }, reply: () => reply.promise });
  let projected = { ...railQuota, status: 'dispatching' };
  const controller = review146ControllerState(f.rail, () => review146Ready(projected), {
    submissionChanges: f.detail.page.props.submissionChanges, submission: f.detailWorkflow.props.submission,
  });
  controller.signIn(railAccount);
  const pending = f.submitButton(submitQuotaLabel).props.onClick();
  assert.ok(f.detail.openScores());
  f.detail.unmount(f.detailWorkflow.type);
  const detailText = () => text(f.rail.renderElement(controller.workflow()));
  assert.match(detailText(), /正在交接/);

  reply.resolve({ ok: true, submission: { ...railQuota, status: 'dispatched' } });
  await pending;
  assert.deepEqual(f.refreshes, [['submit', railSession]]);
  assert.match(detailText(), /已派发给 Agent/);
  projected = { ...railQuota, status: 'uploaded' };
  assert.match(detailText(), /Agent 报告已上传/);
  projected = { ...railQuota, requestId: 'new-confirmation' };
  assert.match(detailText(), /等待配额答复/);
  f.refreshing.resolve();
});

test('[review-146c] a new material hint queues a status read behind the current read', async (t) => {
  const oldRead = deferred();
  const newRead = deferred();
  const next = raceMaterial('new-material');
  let hint = railMaterial;
  let reads = 0;
  const panel = await rightRailFixture(t, { state: () => ({ materialAccess: hint }),
    materials: () => (++reads === 1 ? oldRead.promise : newRead.promise) });
  const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, panel.permissions());
  t.after(() => view.unmount());
  const render = () => view.update(panel.permissions().props);
  render();
  await settle();
  hint = next;
  render();
  assert.equal(reads, 1);
  oldRead.resolve(racePermissions(railMaterial));
  await settle();
  assert.equal(reads, 2);
  newRead.resolve(racePermissions(next));
  await settle();
  assert.match(text(render()), /\/materials\/new-material/);
  assert.doesNotMatch(text(render()), /external\/package/);
});

test('[review-146c] the remaining material card unlocks when the first decision refresh finishes', async (t) => {
  const refreshing = deferred();
  const second = { ...raceMaterial('second-material'), operation: 'check' };
  const decisions = [];
  let reads = 0;
  const panel = await rightRailFixture(t, { state: () => ({ materialAccess: railMaterial }),
    materials: async ({ action, requestId }) => {
      if (action === 'status') {
        if (++reads === 1) return { ok: true, requests: [railMaterial, second], grants: [] };
        return reads === 2 ? refreshing.promise : { ok: true, requests: [], grants: [] };
      }
      decisions.push([action, requestId]);
      return { ok: true };
    } });
  const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, panel.permissions());
  t.after(() => view.unmount());
  const render = () => view.update(panel.permissions().props);
  const deny = (tree, request) => panel.button(panel.f.find(tree, (node) =>
    node.type === 'article' && text(node).includes(request.scopes[0].path)), '拒绝本次请求');
  render();
  await settle();
  const firstDenial = deny(render(), railMaterial).props.onClick();
  await settle();
  const waiting = render();
  assert.doesNotMatch(text(waiting), /external\/package/);
  assert.equal(deny(waiting, second).props.disabled, true);
  refreshing.resolve(racePermissions(second));
  await firstDenial;
  const next = deny(render(), second);
  assert.equal(next.props.disabled, false);
  await next.props.onClick();
  assert.deepEqual(decisions, [['deny', railMaterial.requestId], ['deny', second.requestId]]);
});

test('[review-146c] passive material status failure on an ended native task shows no attention item', async (t) => {
  const panel = await rightRailFixture(t, {
    rows: [{ childId: railSession, label: 'Historical child', mode: 'continuable', provider: 'dsh', state: 'ended', challenge: railChallenge }],
    state: () => ({ materialAccess: railMaterial }),
    materials: async () => ({ ok: false, error: { code: 'session_unavailable', message: '无法加载历史任务会话' } }),
  });
  const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, panel.permissions());
  t.after(() => view.unmount());
  view.update({});
  await settle();
  assert.doesNotMatch(text(view.update({})), /刷新权限|无法加载历史任务会话/);
  assert.match(text(panel.attentionTree()), /没有需要你处理的事/);
});

test('[review-146c] the rail displays a material continuation conflict and retains the quota action', async (t) => {
  let requests = [railMaterial];
  const calls = [];
  const panel = await rightRailFixture(t, { state: () => ({ materialAccess: railMaterial, submission: railQuota }),
    materials: async ({ action }) => {
      if (action === 'status') return { ok: true, requests, grants: [] };
      requests = [];
      return raceTicket(railMaterial);
    },
    submission: async (input) => {
      calls.push(input);
      requests = [{ ...railMaterial, resumable: true }];
      return { ok: false, error: { code: 'quota_confirmation_pending', message: '请先处理当前的提交确认，再继续材料提交。' } };
    } });
  const view = renderWithEffects({ ...panel.f, renderElement: panel.renderElement }, panel.permissions());
  t.after(() => view.unmount());
  view.update({});
  await settle();
  await panel.button(view.update({}), '允许').props.onClick();
  assert.deepEqual(calls, [{ action: 'request', material_request_id: railMaterial.requestId, sessionId: railSession }]);
  assert.match(text(view.update({})), /请先处理当前的提交确认/);
  assert.ok(panel.button(view.update({}), '继续交接'));
  assert.ok(panel.button(panel.renderElement(panel.workflow('quota')), '确认提交'));
});
