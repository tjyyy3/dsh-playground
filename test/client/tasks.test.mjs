import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorkflow, workflowProjection } from '../../lib/workflow.js';
import {
  buttonLabeled,
  clientFixture,
  fakeDrawer,
  findAll,
  focusDom,
  press,
  settle,
  text,
} from './harness.mjs';


test('each Client apply owns its stores while its registered consumers share them', async (t) => {
  const { plugin, registrations: first } = await clientFixture(t);
  const second = new Map();
  plugin.apply({ effect: () => {}, slots: {
    inject: (_name, register) => { const result = register(); if (result?.next) [...result]; },
    register: (definition) => { second.set(definition.name === 'main' ? 'main' : definition.id || definition.key || definition.name, { definition }); },
    entries: () => [],
  } });
  const actions = (registrations, key) => registrations.get(key).definition.inject();
  const firstMain = actions(first, 'main');
  const secondMain = actions(second, 'main');
  const firstOverlay = actions(first, 'playground.task-start');
  const secondOverlay = actions(second, 'playground.task-start');
  assert.notEqual(firstMain.controllerSelection, secondMain.controllerSelection);
  assert.notEqual(firstMain.hooks.controllerTarget, secondMain.hooks.controllerTarget);
  assert.notEqual(firstOverlay.hooks.taskRequest, secondOverlay.hooks.taskRequest);
  assert.equal(firstMain.controllerSelection, actions(first, 'playground.library').controllerSelection);
  const request = { id: 'fixture', title: 'Fixture' };
  actions(first, 'playground_start_task').requestTask(request);
  assert.equal(firstOverlay.hooks.taskRequest.getSnapshot(), request);
  assert.equal(secondOverlay.hooks.taskRequest.getSnapshot(), null);
  firstMain.controllerSelection.workspaceId = 'workspace-one';
  assert.equal(actions(first, 'playground.library').controllerSelection.workspaceId, 'workspace-one');
  assert.equal(secondMain.controllerSelection.workspaceId, '');
  const target = { workspaceId: 'workspace-one', sessionId: 'controller-one' };
  firstMain.hooks.controllerTarget.set(target);
  assert.equal(secondMain.hooks.controllerTarget.getSnapshot(), null);
  actions(first, 'playground.library').clearControllerTarget(target);
  assert.equal(firstMain.hooks.controllerTarget.getSnapshot(), null);
});

test('F-01: opening a task drawer dispatches one submit request and closes correctly', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const Main = registrations.get('playground.library').Component;
  const calls = [];
  const session = { id: 's', displayTitle: 'Playground · Fixture', retainedBy: { mainView: 1 } };
  const state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' }, prepared: {
    checkId: 'checked', challenge: { id: 'fixture', title: 'Fixture' }, args: {}, files: [],
  }, receipt: null };
  const props = { useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask: state } } } }),
    useSessionAccess: () => true, refreshProjections: async () => {}, submission: async (...args) => { calls.push(args); return { ok: true }; }, run: async () => assert.fail('old command executed'), openTask: () => {}, openChat: () => {}, login: async () => {}, t: (s) => s };
  const tree = render(Main, props);
  assert.equal(find(tree, (n) => n.type?.name === 'TaskDetailDrawer'), undefined);
  const row = find(tree, (n) => n.type?.name === 'TaskSummaryRow');
  find(render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const drawer = find(render(Main, props), (n) => n.type?.name === 'TaskDetailDrawer');
  const drawerTree = render(drawer.type, drawer.props);
  const selected = find(drawerTree, (n) => n.type?.name === 'SelectedTask');
  const task = render(selected.type, selected.props);
  const taskTree = render(task.type, task.props);
  const button = find(taskTree, (n) => n.type === 'button' && n.props.children.includes('提交'));
  await button.props.onClick();
  assert.deepEqual(calls, [[{ action: 'request', sessionId: 's' }]]);
  find(drawerTree, (n) => n.type === 'button' && n.props['aria-label'] === '关闭任务详情').props.onClick();
  assert.equal(find(render(Main, props), (n) => n.type?.name === 'TaskDetailDrawer'), undefined);
});

// Open the task drawer for one session in the given workflow state and render its TaskWorkflow.
function taskDrawer(f, getState, run, { access = true, running = false, materials, submission } = {}) {
  const Main = f.registrations.get('playground.library').Component;
  const session = { id: 's', displayTitle: 'Playground · Fixture', retainedBy: { mainView: 1 }, running };
  const props = { useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask: getState() } } } }),
    useSessionAccess: () => access, refreshProjections: async () => {}, run, materials, submission, openTask: () => {}, openChat: () => {}, login: async () => {}, t: (s) => s };
  const row = f.find(f.render(Main, props), (n) => n.type?.name === 'TaskSummaryRow');
  f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  return () => {
    const drawer = f.find(f.render(Main, props), (n) => n.type?.name === 'TaskDetailDrawer');
    const selected = f.find(f.render(drawer.type, drawer.props), (n) => n.type?.name === 'SelectedTask');
    const task = f.render(selected.type, selected.props);
    return f.render(task.type, task.props);
  };
}

test('#74 r2: stranded handoffs offer browser cancellation and retain the visible attempt', async (t) => {
  for (const status of ['dispatching', 'dispatched', 'created', 'unknown']) {
    const f = await clientFixture(t);
    const calls = [];
    const state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' },
      submission: { status, requestId: 'request', attemptId: 41 }, receipt: { attemptId: 41, submissionState: 'created' } };
    const render = taskDrawer(f, () => state, () => assert.fail('legacy command called'), {
      submission: async (input) => { calls.push(input); return { ok: true, submission: { ...state.submission, status: 'not_created', message: '不撤回服务器写入。提交 #41 仍保留。' } }; },
    });
    const before = render();
    const cancel = buttonLabeled(f, before, '取消本次请求');
    assert.ok(cancel, status);
    assert.equal(cancel.props.disabled, false);
    await cancel.props.onClick();
    assert.deepEqual(calls, [{ action: 'cancel', sessionId: 's', requestId: 'request' }]);
    const after = render();
    assert.match(text(after), /#41/);
    assert.equal(f.find(after, (node) => node.type === 'button' && node.props.children.includes('提交')).props.disabled, false);
  }
});

test('#74 r2: internal submission records have a label and a submission status fact', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  for (const status of ['dispatching', 'dispatched', 'unknown', 'not_created']) {
    const card = f.render(Card, { node: { name: 'playground', args: '{"action":"record_submission","id":"internal-record"}',
      outcome: { kind: 'success', text: JSON.stringify({ playgroundWorkflow: { kind: 'submission', submission: { status } }, ok: true }) } } });
    assert.match(text(card), /提交请求状态/);
    const facts = JSON.parse(text(f.find(card, (node) => node.type === 'pre')));
    assert.equal(facts.交接状态, status);
    assert.doesNotMatch(text(card), /internal-record/);
  }
});

test('#74 r1: historical confirm commands use their registered sanitizing renderer', async (t) => {
  const f = await clientFixture(t);
  const registration = f.registrations.get('playground-confirm');
  assert.ok(registration, 'historical command-view slot is registered');
  assert.equal(registration.definition.name, 'conversation.chat.commandview');
  const card = f.render(registration.Component, { node: { name: 'playground-confirm', outcome: { kind: 'error',
    text: JSON.stringify({ playgroundWorkflow: { kind: 'receipt', receipt: { attemptId: 41 } }, ok: false,
      error: { code: 'upload_failed', message: 'Bearer historical-private-token' }, checkId: 'private-card-code', trace: 'private-material-content' }) } } });
  assert.match(text(card), /确认提交/);
  assert.doesNotMatch(text(card), /historical-private-token|private-card-code|private-material-content/);
  assert.equal(f.find(card, (node) => node.type === 'button'), undefined);
});

test('external material UI defaults to one operation and only a click grants and resumes the check', async (t) => {
  const f = await clientFixture(t);
  const calls = [];
  const request = { requestId: 'synthetic-request', operation: 'check', purpose: 'challenge-materials',
    scopes: [{ path: '/synthetic/outside', kind: 'directory', recursive: false }] };
  const state = { task: { challengeId: 'fixture', title: 'Fixture' }, materialAccess: request };
  let pending = true;
  const materials = async (input) => {
    calls.push(input);
    if (input.action === 'status') return { ok: true, requests: pending ? [request] : [], grants: [] };
    pending = false;
    return { ok: true, operation: 'check', input: { action: 'materials', challenge_id: 'fixture', material_request_id: request.requestId } };
  };
  const run = async (...args) => { calls.push(args); return { ok: true }; };
  const workflow = taskDrawer(f, () => state, run, { materials });
  const panel = f.find(workflow(), (node) => node.type?.name === 'MaterialPermissions');
  const view = await f.mount(panel);
  assert.equal(f.find(view, (node) => node.type === 'select').props.value, 'operation');
  assert.equal(f.find(view, (node) => node.props?.type === 'checkbox').props.checked, false);
  assert.match(text(view), /仅直接文件.*仅本次操作允许/s);
  assert.match(text(view), /此授权不代表同意提交/);
  assert.deepEqual(calls, [{ action: 'status', sessionId: 's' }]);
  await buttonLabeled(f, view, '允许引用并继续记录').props.onClick();
  assert.deepEqual(calls[1], { action: 'authorize', requestId: request.requestId, scope: 'operation', recursive: false, sessionId: 's' });
  assert.deepEqual(calls[2], ['s', { action: 'materials', challenge_id: 'fixture', material_request_id: request.requestId }]);
});

test('external material UI names recursive task scope and lets the user revoke it', async (t) => {
  const f = await clientFixture(t);
  const calls = [];
  const request = { requestId: 'synthetic-request', operation: 'check', scopes: [{ path: '/synthetic/outside', kind: 'directory', recursive: false }] };
  const materials = async (input) => {
    calls.push(input);
    if (input.action === 'status') return { ok: true, requests: [request], grants: [{ ...request.scopes[0], recursive: true }] };
    return { ok: true, operation: 'check', input: { action: 'check' } };
  };
  const workflow = taskDrawer(f, () => ({ task: { challengeId: 'fixture' }, materialAccess: request }), async () => ({ ok: true }), { materials });
  const panel = f.find(workflow(), (node) => node.type?.name === 'MaterialPermissions');
  let view = await f.mount(panel);
  f.find(view, (node) => node.type === 'select').props.onChange({ target: { value: 'task' } });
  f.find(view, (node) => node.props?.type === 'checkbox').props.onChange({ target: { checked: true } });
  view = f.render(panel.type, panel.props);
  await buttonLabeled(f, view, '允许引用并继续记录').props.onClick();
  assert.equal(calls[1].scope, 'task');
  assert.equal(calls[1].recursive, true);
  assert.match(text(view), /目录（含子目录）/);
  await buttonLabeled(f, f.render(panel.type, panel.props), '撤销本任务全部材料授权').props.onClick();
  assert.ok(calls.some((input) => input.action === 'revoke' && input.sessionId === 's'));
});

test('task details offer no working-mode selector for a participation task', async (t) => {
  const f = await clientFixture(t);
  const state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' }, prepared: null, receipt: null };
  const tree = taskDrawer(f, () => state, async () => ({ ok: true }))();
  assert.equal(f.find(tree, (n) => n.type === 'select'), undefined);
  assert.doesNotMatch(text(tree), /工作模式|切回参赛/);
  assert.ok(buttonLabeled(f, tree, '提交'));
});

test('an author-mode task shows its note and switches back to participation through the mode action', async (t) => {
  const f = await clientFixture(t);
  const calls = [];
  let state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'author' }, prepared: null, receipt: null };
  const run = async (...args) => { calls.push(args); state = { ...state, task: { ...state.task, mode: args[1].mode } }; return { ok: true }; };
  const workflow = taskDrawer(f, () => state, run);
  let tree = workflow();
  assert.equal(f.find(tree, (n) => n.type === 'select'), undefined);
  assert.match(text(tree), /出题模式目前只支持本地准备/);
  assert.equal(buttonLabeled(f, tree, '提交'), undefined);
  await buttonLabeled(f, tree, '切回参赛').props.onClick();
  assert.deepEqual(calls, [['s', { action: 'mode', mode: 'participate' }]]);
  tree = workflow();
  assert.equal(buttonLabeled(f, tree, '切回参赛'), undefined);
  assert.ok(buttonLabeled(f, tree, '提交'));
});

test('切回参赛 is disabled without session access or while the agent is running', async (t) => {
  const f = await clientFixture(t);
  const state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'author' }, prepared: null, receipt: null };
  const run = async () => assert.fail('a disabled switch-back ran a session command');
  const enabled = buttonLabeled(f, taskDrawer(f, () => state, run)(), '切回参赛');
  assert.equal(enabled.props.disabled, false);
  for (const [label, options, note] of [
    ['no access', { access: false }, /没有此会话的操作权限/],
    ['running', { running: true }, /此会话正在执行任务/],
  ]) {
    const tree = taskDrawer(f, () => state, run, options)();
    assert.equal(buttonLabeled(f, tree, '切回参赛').props.disabled, true, label);
    assert.match(text(tree), note, label);
  }
});

test('the workbench usage help names controller handoff', async (t) => {
  const f = await clientFixture(t);
  const main = f.registrations.get('playground.library');
  const tree = f.render(main.Component, { ...main.definition.inject(),
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {} }), useSessionAccess: () => true, refreshProjections: async () => {} });
  const help = f.find(tree, (n) => n.type === 'details' && n.props.className === 'pg-help');
  assert.match(text(help), /交给主控/);
  assert.doesNotMatch(text(help), /开始出题任务/);
});

// Shared setup for the "open conversation" tests: one task session in the workbench, openTask recorded.
// Navigation is deferred by one microtask, so callers await settle() before reading `opened`.
// `options.reject` and `options.throws` are read at call time, so a test can change the outcome between clicks.
async function openTaskFixture(t, options = {}) {
  const f = await clientFixture(t);
  const Main = f.registrations.get('playground.library').Component;
  const opened = [];
  const openTask = (id) => {
    opened.push(id);
    if (options.throws) throw Error('openSession threw');
    return options.reject ? Promise.reject(Error('session gone')) : undefined;
  };
  const session = { id: 's', displayTitle: 'Playground · Fixture' };
  const state = { task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' }, prepared: null, receipt: null };
  session.projectionValues = { playgroundTask: state };
  const props = { useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask: state } } } }),
    useSessionAccess: () => true, refreshProjections: async () => {}, run: async () => ({ ok: true }), openTask, openChat: () => {}, login: async () => {}, t: (s) => s };
  const drawer = () => f.find(f.render(Main, props), (n) => n.type?.name === 'TaskDetailDrawer');
  const row = () => { const element = f.find(f.render(Main, props), (n) => n.type?.name === 'TaskSummaryRow'); return f.render(element.type, element.props); };
  const announcement = () => text(f.find(f.render(Main, props), (n) => n.props?.role === 'status'));
  const visibleError = () => f.find(f.render(Main, props), (n) => n.props?.className?.includes?.('pg-open-error'));
  return { ...f, opened, drawer, row, announcement, visibleError };
}

test('a task row has two sibling buttons and "打开对话" opens the conversation without the drawer', async (t) => {
  const { opened, drawer, row } = await openTaskFixture(t);
  const tree = row();
  assert.notEqual(tree.type, 'button', 'the row itself is a container, not a button');
  assert.equal(tree.props.role, 'listitem');
  const buttons = findAll(tree, (n) => n.type === 'button');
  assert.equal(buttons.length, 2);
  // Neither button contains another button.
  for (const button of buttons) assert.equal(findAll(button, (n) => n.type === 'button').length, 1);
  const [select, open] = buttons;
  assert.equal(select.props.className, 'pg-task-row-select');
  // The only task is selected by default, so the main area keeps aria-pressed.
  assert.equal(select.props['aria-pressed'], true);
  assert.ok(text(select).includes('Fixture'));
  assert.equal(open.props['aria-label'], '打开对话：Fixture');
  assert.equal(text(open), '打开对话');
  open.props.onClick();
  await settle();
  assert.deepEqual(opened, ['s']);
  assert.equal(drawer(), undefined);
  select.props.onClick();
  assert.ok(drawer());
  assert.deepEqual(opened, ['s']);
});

test('the task drawer header opens the task conversation next to "关闭"', async (t) => {
  const { opened, drawer, row, render, find } = await openTaskFixture(t);
  find(row(), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const element = drawer();
  const header = find(render(element.type, element.props), (n) => n.props?.className === 'pg-drawer-header');
  const labels = findAll(header, (n) => n.type === 'button').map((n) => n.props['aria-label']);
  assert.deepEqual(labels, ['打开任务对话：Fixture', '关闭任务详情']);
  find(header, (n) => n.type === 'button' && n.props['aria-label'] === '打开任务对话：Fixture').props.onClick();
  assert.equal(drawer(), undefined, 'the drawer closes once navigation starts');
  await settle();
  assert.deepEqual(opened, ['s']);
});

test('a rejected task conversation navigation is caught and announced from both buttons', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { opened, drawer, row, render, find, announcement } = await openTaskFixture(t, { reject: true });
  find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
  await settle();
  assert.deepEqual(opened, ['s']);
  assert.equal(announcement(), '无法打开任务对话，请重试。');
  assert.equal(drawer(), undefined);
  find(row(), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  assert.equal(announcement(), '已打开任务：Playground · Fixture');
  const element = drawer();
  find(render(element.type, element.props), (n) => n.type === 'button' && n.props['aria-label'] === '打开任务对话：Fixture').props.onClick();
  await settle();
  assert.deepEqual(opened, ['s', 's']);
  assert.equal(announcement(), '无法打开任务对话，请重试。');
  assert.equal(warn.mock.callCount(), 2);
});

test('a synchronous throw from openTask is caught and the drawer still closes', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { opened, drawer, row, render, find, announcement } = await openTaskFixture(t, { throws: true });
  find(row(), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const element = drawer();
  const open = find(render(element.type, element.props), (n) => n.type === 'button' && n.props['aria-label'] === '打开任务对话：Fixture');
  assert.doesNotThrow(() => open.props.onClick());
  assert.equal(drawer(), undefined, 'close() runs even though openTask throws');
  await settle();
  assert.deepEqual(opened, ['s']);
  assert.equal(announcement(), '无法打开任务对话，请重试。');
  assert.equal(warn.mock.callCount(), 1);
});

test('two consecutive failures from the same button both announce', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { opened, row, find, announcement } = await openTaskFixture(t, { reject: true });
  for (const attempt of [1, 2]) {
    find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
    // The live region is emptied before navigating, so the same message is a fresh change each time.
    assert.equal(announcement(), '', `attempt ${attempt} clears the previous announcement`);
    await settle();
    assert.equal(announcement(), '无法打开任务对话，请重试。', `attempt ${attempt} is announced`);
  }
  assert.deepEqual(opened, ['s', 's']);
});

test('a failed navigation shows a visible note near the task list until the next attempt', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { row, find, visibleError } = await openTaskFixture(t, { reject: true });
  assert.equal(visibleError(), undefined);
  find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
  await settle();
  const note = visibleError();
  assert.ok(note, 'the failure is visible');
  assert.equal(note.type, 'p');
  assert.equal(note.props.className, 'pg-note pg-error pg-open-error');
  assert.equal(note.props.role, 'none', 'the live region already announces it');
  assert.equal(text(note), '无法打开任务对话，请重试。');
  // The next attempt clears the note as it starts.
  find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
  assert.equal(visibleError(), undefined);
  // Let the second rejection land while console.warn is still mocked; it shows the note again.
  await settle();
  assert.ok(visibleError());
});

test('a successful navigation after a failure leaves no visible note', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const options = { reject: true };
  const { opened, row, find, visibleError } = await openTaskFixture(t, options);
  find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
  await settle();
  assert.ok(visibleError());
  options.reject = false;
  find(row(), (n) => n.props?.className === 'pg-task-row-open').props.onClick();
  await settle();
  assert.equal(visibleError(), undefined);
  assert.deepEqual(opened, ['s', 's']);
});

// Archive: tasks a, b and c in the workbench, with DSH's archive set on the workspace list snapshot. The
// default uiWorkspace records each call (with all its arguments) and updates the set as DSH does.
async function archiveFixture(t, { archived = ['b'], running, uiWorkspace, useWorkspaces, mainView } = {}) {
  const calls = [];
  const set = { ids: archived };
  const ui = uiWorkspace ?? {
    archiveSession: async (...args) => { calls.push(['archive', ...args]); set.ids = [...set.ids, args[0]]; },
    unarchiveSession: async (...args) => { calls.push(['unarchive', ...args]); set.ids = set.ids.filter((id) => id !== args[0]); },
  };
  const f = await clientFixture(t, { uiWorkspace: ui });
  const main = f.registrations.get('playground.library');
  const opened = [];
  const sessions = ['a', 'b', 'c'].map((id) => ({ id, displayTitle: `Playground · ${id}`, running: id === running,
    ...(id === mainView ? { retainedBy: { mainView: 1 } } : {}),
    projectionValues: { playgroundTask: { task: { challengeId: 'fixture', title: `Task ${id}`, mode: 'participate' }, prepared: null, receipt: null } } }));
  const props = () => ({ ...main.definition.inject(),
    useSessions: (select) => select({ ids: sessions.map((item) => item.id), byId: Object.fromEntries(sessions.map((item) => [item.id, item])), projectionsBySession: {} }),
    ...(useWorkspaces === null ? {} : { useWorkspaces: useWorkspaces ?? ((select) => select({ phase: 'ready', items: [], archivedSessionIds: set.ids, pinnedSessionIds: [] })) }),
    useSessionAccess: () => true, refreshProjections: async () => {}, run: async () => ({ ok: true }),
    openTask: (id) => { opened.push(id); }, openChat: () => { opened.push('chat'); }, login: async () => {}, t: (s) => s });
  // Renders like React: after each render, the workbench's effects whose dependencies changed clean up and
  // run again, and a second render shows what they changed.
  const slots = [];
  const renderOnce = () => {
    f.effects.length = 0;
    const result = f.render(main.Component, props());
    f.effects.splice(0).forEach((run, index) => {
      const slot = slots[index];
      if (slot && run.deps && slot.deps?.length === run.deps.length && run.deps.every((dep, i) => Object.is(dep, slot.deps[i]))) return;
      slot?.cleanup?.();
      slots[index] = { deps: run.deps, cleanup: run() };
    });
    return result;
  };
  const tree = () => { renderOnce(); return renderOnce(); };
  const rows = () => findAll(tree(), (n) => n.type?.name === 'TaskSummaryRow').map((element) => element.props);
  const count = () => text(f.find(tree(), (n) => n.props?.className === 'pg-badge' && /个任务/.test(text(n))));
  const toggle = () => f.find(tree(), (n) => n.props?.className === 'pg-archived-toggle');
  const archivedRows = () => findAll(tree(), (n) => n.type?.name === 'ArchivedTaskRow').map((element) => f.render(element.type, element.props));
  const announcement = () => text(f.find(tree(), (n) => n.props?.role === 'status'));
  const openDrawer = (id) => rows().find((row) => row.session.id === id).onSelect();
  const drawerElement = () => f.find(tree(), (n) => n.type?.name === 'TaskDetailDrawer');
  const drawer = () => { const element = drawerElement(); return element && f.render(element.type, element.props); };
  const closeDrawer = () => drawerElement().props.close();
  const control = () => {
    const element = f.find(drawer(), (n) => n.type?.name === 'TaskArchiveControl');
    return element && f.render(element.type, element.props);
  };
  const controlButton = () => findAll(control(), (n) => n.type === 'button')[0];
  const headerButton = () => f.find(tree(), (n) => n.type === 'button' && /^(返回所选任务对话|打开 DSH 对话)$/.test(text(n)));
  const selectedRows = () => rows().filter((row) => row.selected).map((row) => row.session.id);
  // One render without running effects: a test attaches refs on it before `tree()` runs the effects.
  const renderOnly = () => f.render(main.Component, props());
  return { ...f, calls, set, sessions, opened, tree, renderOnly, rows, count, toggle, archivedRows, announcement, openDrawer, drawer, closeDrawer, control, controlButton, headerButton, selectedRows };
}

test('the task overview counts only tasks that are not archived and lists archived ones behind 已归档 M 个', async (t) => {
  const a = await archiveFixture(t);
  assert.deepEqual(a.rows().map((row) => row.session.id), ['a', 'c']);
  assert.equal(a.count(), '2 个任务');
  assert.equal(text(a.toggle()), '已归档 1 个');
  assert.equal(a.toggle().props['aria-expanded'], false);
  assert.deepEqual(a.archivedRows(), [], 'archived tasks are collapsed by default');
  a.toggle().props.onClick();
  assert.equal(a.toggle().props['aria-expanded'], true);
  const [row] = a.archivedRows();
  assert.match(text(row), /Task b/);
  const buttons = findAll(row, (n) => n.type === 'button');
  assert.deepEqual(buttons.map((n) => [text(n), n.props['aria-label']]), [['取消归档', '取消归档：Task b']]);
  // Nothing archived: no toggle at all.
  const none = await archiveFixture(t, { archived: [] });
  assert.equal(none.count(), '3 个任务');
  assert.equal(none.toggle(), undefined);
});

test('an archived task is not selected by default, even when it is the conversation in the main view', async (t) => {
  const a = await archiveFixture(t, { archived: ['a'], mainView: 'a' });
  assert.deepEqual(a.rows().filter((row) => row.selected).map((row) => row.session.id), ['b']);
  a.find(a.tree(), (n) => n.type === 'button' && text(n) === '返回所选任务对话').props.onClick();
  assert.deepEqual(a.opened, ['b']);
});

test('归档任务 archives through DSH without stopping work, then the drawer offers 撤销', async (t) => {
  const a = await archiveFixture(t);
  a.openDrawer('a');
  assert.equal(text(a.controlButton()), '归档任务');
  assert.equal(a.controlButton().props.disabled, false);
  assert.equal(findAll(a.control(), (n) => n.type === 'button').length, 1);
  a.controlButton().props.onClick();
  // aria-disabled, not disabled, so the focused button keeps focus; a second press does nothing.
  assert.equal(a.controlButton().props['aria-disabled'], true, 'unavailable while the call is in flight');
  assert.equal(a.controlButton().props.disabled, false);
  assert.equal(text(a.controlButton()), '正在归档…');
  a.controlButton().props.onClick();
  await settle();
  // Exactly the session id: never { stopActivity: true }.
  assert.deepEqual(a.calls, [['archive', 'a']]);
  assert.deepEqual(a.rows().map((row) => row.session.id), ['c']);
  assert.equal(a.count(), '1 个任务');
  assert.equal(text(a.toggle()), '已归档 2 个');
  assert.equal(a.announcement(), '任务已归档');
  // No confirmation dialog: the drawer stays open on the archived task.
  assert.match(text(a.control()), /已归档/);
  // The same single button now reads 撤销: it is not replaced, so keyboard focus stays on it.
  assert.equal(findAll(a.control(), (n) => n.type === 'button').length, 1);
  assert.equal(text(a.controlButton()), '撤销');
  assert.equal(a.controlButton().props['aria-disabled'], undefined);
  a.controlButton().props.onClick();
  await settle();
  assert.deepEqual(a.calls, [['archive', 'a'], ['unarchive', 'a']]);
  assert.deepEqual(a.rows().map((row) => row.session.id), ['a', 'c']);
  assert.equal(text(a.controlButton()), '归档任务');
});

test('取消归档 in the archived list restores the task to the overview', async (t) => {
  const a = await archiveFixture(t);
  a.toggle().props.onClick();
  findAll(a.archivedRows()[0], (n) => n.type === 'button')[0].props.onClick();
  await settle();
  assert.deepEqual(a.calls, [['unarchive', 'b']]);
  assert.deepEqual(a.rows().map((row) => row.session.id), ['a', 'b', 'c']);
  assert.equal(a.count(), '3 个任务');
  assert.equal(a.toggle(), undefined);
});

test('归档任务 is disabled with the reason while the conversation is running', async (t) => {
  const a = await archiveFixture(t, { running: 'a' });
  a.openDrawer('a');
  const button = a.controlButton();
  assert.equal(text(button), '归档任务');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props['aria-describedby'], 'pg-archive-running');
  assert.match(text(a.control()), /对话正在运行，停止后再归档。/);
  assert.deepEqual(a.calls, []);
});

test('a refused archive shows a short reason, never the raw error, and leaves the task in place', async (t) => {
  const failures = [];
  const ui = { archiveSession: async () => { throw failures.shift(); }, unarchiveSession: async () => {} };
  const a = await archiveFixture(t, { uiWorkspace: ui });
  const archiveError = (rpcError) => Object.assign(Error(`workspace session archive failed: ${rpcError.code}: ${rpcError.message}`), { name: 'WorkspaceArchiveError', rpcError });
  const cases = [
    [archiveError({ code: 'workspace/session-active', message: 'session has running work', details: { activity: {} } }), '对话还有运行中的工作（回复、子代理、后台作业或定时任务），停止后再归档。'],
    [archiveError({ code: 'storage/failed', message: 'disk full' }), '归档未完成：disk full。请重试。'],
    [Object.assign(Error('cannot write D:\\data\\registry.json'), { stack: 'Error: at archive (D:\\data\\x.js:1:1)' }), '归档未完成，请重试。'],
  ];
  a.openDrawer('a');
  for (const [failure, message] of cases) {
    failures.push(failure);
    a.controlButton().props.onClick();
    await settle();
    const note = a.find(a.control(), (n) => n.props?.className === 'pg-note pg-error pg-archive-error');
    assert.equal(text(note), message);
    assert.equal(note.props.role, 'alert');
    assert.equal(a.announcement(), message);
    assert.doesNotMatch(text(a.tree()), /D:\\|at archive|storage\/failed/);
    assert.equal(text(a.controlButton()), '归档任务', 'the task is still not archived');
  }
  assert.deepEqual(a.rows().map((row) => row.session.id), ['a', 'c']);
});

test('without DSH archive support nothing is archived, the controls are hidden, and a missing call never throws', async (t) => {
  for (const useWorkspaces of [null, (select) => select({ phase: 'ready', items: [] })]) {
    const a = await archiveFixture(t, { useWorkspaces });
    assert.deepEqual(a.rows().map((row) => row.session.id), ['a', 'b', 'c']);
    assert.equal(a.count(), '3 个任务');
    assert.equal(a.toggle(), undefined);
    a.openDrawer('a');
    assert.ok(a.find(a.tree(), (n) => n.type?.name === 'TaskDetailDrawer'));
    assert.equal(a.control(), null, 'no 归档任务 button');
    assert.doesNotMatch(text(a.tree()), /归档/);
  }
  // The archive set is reported but uiWorkspace has no archive call: a short message, no throw.
  const a = await archiveFixture(t, { uiWorkspace: { openSession: () => {} } });
  a.openDrawer('a');
  a.controlButton().props.onClick();
  await settle();
  assert.equal(text(a.find(a.control(), (n) => n.props?.className === 'pg-note pg-error pg-archive-error')), '当前 DSH 版本不支持归档对话。');
  const actions = a.registrations.get('playground.library').definition.inject();
  assert.deepEqual(await actions.unarchiveTask('b'), { ok: false, message: '当前 DSH 版本不支持取消归档对话。' });
  const bare = await clientFixture(t);
  assert.deepEqual(await bare.registrations.get('playground.library').definition.inject().archiveTask('a'), { ok: false, message: '当前 DSH 版本不支持归档对话。' });
});

test('归档任务 is disabled with the reason for the conversation open in DSH\'s main view', async (t) => {
  const a = await archiveFixture(t, { archived: [], mainView: 'a' });
  a.openDrawer('a');
  const button = a.controlButton();
  assert.equal(text(button), '归档任务');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props['aria-describedby'], 'pg-archive-main-view');
  assert.match(text(a.control()), /这是 DSH 当前打开的对话，请先在侧边栏切换到其他对话再归档。/);
  // Another task in the same workbench can be archived.
  a.openDrawer('c');
  assert.equal(a.controlButton().props.disabled, false);
  assert.doesNotMatch(text(a.control()), /当前打开的对话/);
  a.controlButton().props.onClick();
  await settle();
  assert.deepEqual(a.calls, [['archive', 'c']]);
  // Both reasons at once are both described.
  const both = await archiveFixture(t, { archived: [], mainView: 'a', running: 'a' });
  both.openDrawer('a');
  assert.equal(both.controlButton().props['aria-describedby'], 'pg-archive-running pg-archive-main-view');
});

test('an archived task\'s drawer is read-only and nothing navigates to its conversation', async (t) => {
  const a = await archiveFixture(t);
  a.openDrawer('a');
  const drawerButtons = () => findAll(a.drawer(), (n) => n.type === 'button').map(text);
  assert.ok(drawerButtons().includes('打开任务对话'));
  assert.ok(a.find(a.drawer(), (n) => n.type?.name === 'SelectedTask'));
  a.controlButton().props.onClick();
  await settle();
  assert.ok(!drawerButtons().includes('打开任务对话'), 'no 打开任务对话 for an archived task');
  assert.equal(a.find(a.drawer(), (n) => n.type?.name === 'SelectedTask'), undefined, 'no check or confirm controls');
  assert.match(text(a.drawer()), /此任务已归档。DSH 不会打开已归档的对话；撤销后才能向任务 Agent 请求提交。/);
  assert.ok(a.find(a.drawer(), (n) => n.type?.name === 'AttemptHistory'), 'the submission history is still shown');
  assert.match(text(a.control()), /已归档/);
  // The header skips the archived selection.
  a.headerButton().props.onClick();
  assert.deepEqual(a.opened, ['c']);
  // Archived tasks never get a row with 打开对话: they are only in the archived list.
  assert.ok(!a.rows().some((row) => row.session.id === 'a'));
  a.toggle().props.onClick();
  assert.ok(a.archivedRows().every((row) => !findAll(row, (n) => n.type === 'button').some((n) => /打开/.test(text(n)))));
  // 撤销 brings the controls back.
  a.controlButton().props.onClick();
  await settle();
  assert.ok(drawerButtons().includes('打开任务对话'));
  assert.ok(a.find(a.drawer(), (n) => n.type?.name === 'SelectedTask'));
});

test('closing the drawer of an archived task selects the first task that is not archived, or none', async (t) => {
  const a = await archiveFixture(t);
  a.openDrawer('a');
  a.controlButton().props.onClick();
  await settle();
  assert.ok(a.drawer(), 'the drawer stays open on the archived task');
  a.closeDrawer();
  assert.equal(a.drawer(), undefined);
  assert.deepEqual(a.selectedRows(), ['c']);
  a.headerButton().props.onClick();
  assert.deepEqual(a.opened, ['c']);
  // Nothing left that is not archived.
  const none = await archiveFixture(t, { archived: ['b', 'c'] });
  none.openDrawer('a');
  none.controlButton().props.onClick();
  await settle();
  none.closeDrawer();
  assert.deepEqual(none.rows(), []);
  assert.equal(none.drawer(), undefined);
  assert.equal(text(none.headerButton()), '打开 DSH 对话');
  none.headerButton().props.onClick();
  assert.deepEqual(none.opened, ['chat']);
});

test('an archive failure stays with its task: another task\'s drawer and the closed drawer do not show it', async (t) => {
  const ui = { archiveSession: async () => { throw Object.assign(Error('x'), { rpcError: { code: 'storage/failed', message: 'disk full' } }); }, unarchiveSession: async () => {} };
  const a = await archiveFixture(t, { uiWorkspace: ui });
  const errorNote = (node) => a.find(node, (n) => n.props?.className === 'pg-note pg-error pg-archive-error');
  a.openDrawer('a');
  a.controlButton().props.onClick();
  await settle();
  assert.equal(text(errorNote(a.control())), '归档未完成：disk full。请重试。');
  a.openDrawer('c');
  assert.equal(errorNote(a.control()), undefined, 'task c does not show task a\'s failure');
  a.openDrawer('a');
  assert.equal(errorNote(a.control()), undefined, 'reopening clears the old failure');
  a.controlButton().props.onClick();
  await settle();
  assert.ok(errorNote(a.control()));
  a.closeDrawer();
  assert.equal(errorNote(a.tree()), undefined, 'closing the drawer clears it');
});

test('an unarchive failure in the host\'s own format shows only the generic message', async (t) => {
  const ui = { archiveSession: async () => {}, unarchiveSession: async () => { throw Error('workspace session unarchive failed: storage/failed: registry write failed'); } };
  const a = await archiveFixture(t, { uiWorkspace: ui });
  a.toggle().props.onClick();
  findAll(a.archivedRows()[0], (n) => n.type === 'button')[0].props.onClick();
  await settle();
  const note = a.find(a.tree(), (n) => n.props?.className === 'pg-note pg-error pg-archive-error');
  assert.equal(text(note), '取消归档未完成，请重试。');
  assert.equal(a.announcement(), '取消归档未完成，请重试。');
  assert.doesNotMatch(text(a.tree()), /workspace session|storage\/failed|registry/);
  assert.equal(text(a.toggle()), '已归档 1 个', 'the task is still archived');
  const actions = a.registrations.get('playground.library').definition.inject();
  assert.deepEqual(await actions.unarchiveTask('b'), { ok: false, message: '取消归档未完成，请重试。' });
});

test('#25: an ordinary conversation bound with playground_bind_task appears in the workbench task list', async (t) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'playground-bind-client-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // The Host side binds the conversation; its tool result feeds the projection exactly as DSH applies it.
  let state = workflowProjection.init();
  const workflow = createWorkflow({ ctx: {
    workingDirectory: { get: () => directory },
    sessionProjections: { stateOf: () => state },
    workspaceRegistry: { list: () => [{ id: 'workspace', path: directory }], resolveByPath: async (path) => ((await realpath(path)) === directory ? { id: 'workspace', path: directory } : undefined) },
  }, client: { baseUrl: 'https://play.bohrium.com/api', getChallenge: async (id) => ({ id, title: 'Bound challenge', content: 'x', resources: [] }) } });
  const bound = await workflow.bind({ challenge_id: 'challenge-a' }, { agent: { id: 'bound', session: { id: 'bound' } }, signal: new AbortController().signal });
  assert.equal(bound.ok, true);
  state = workflowProjection.apply(state, { type: 'tool/result', data: { meta: { playgroundWorkflow: bound.workflow } } });
  const view = workflowProjection.wire.view(state);
  const f = await clientFixture(t);
  const main = f.registrations.get('playground.library');
  // Neither conversation has a "Playground · " title: only the bound projection puts one in the list.
  const sessions = [{ id: 'bound', displayTitle: '普通对话', projectionValues: { playgroundTask: view } },
    { id: 'plain', displayTitle: '另一个普通对话', projectionValues: { playgroundTask: workflowProjection.wire.view(workflowProjection.init()) } }];
  const props = { ...main.definition.inject(),
    useSessions: (select) => select({ ids: sessions.map((item) => item.id), byId: Object.fromEntries(sessions.map((item) => [item.id, item])), projectionsBySession: {} }),
    useSessionAccess: () => true, refreshProjections: async () => {}, openTask: () => {}, openChat: () => {}, t: (s) => s };
  const tree = f.render(main.Component, props);
  const rows = findAll(tree, (node) => node.type?.name === 'TaskSummaryRow');
  assert.deepEqual(rows.map((row) => row.props.session.id), ['bound']);
  assert.match(text(f.render(rows[0].type, rows[0].props)), /Bound challenge/);
});

test('#55: the task drawer moves focus in, gives it back to its row, and falls back to 任务总览 for an archived task', async (t) => {
  const a = await archiveFixture(t);
  const dom = focusDom(t);
  const heading = dom.node('任务总览');
  const overview = a.find(a.tree(), (node) => node.type === 'h2' && text(node) === '任务总览');
  assert.equal(overview.props.tabIndex, -1);
  overview.props.ref(heading);
  const drawer = fakeDrawer(dom);
  let cleanups = [];
  // Open task `id` from its row button and mount the drawer: render, attach the refs, run the mount effects.
  const openFrom = (id, rowButton) => {
    cleanups.forEach((cleanup) => cleanup?.());
    dom.focus(rowButton);
    a.openDrawer(id);
    const element = a.find(a.tree(), (node) => node.type?.name === 'TaskDetailDrawer');
    a.unmount(element.type);
    a.effects.length = 0;
    drawer.attach(a.render(element.type, element.props));
    cleanups = a.effects.splice(0).map((effect) => effect());
  };
  const headerButton = (label) => a.find(a.drawer(), (node) => node.type === 'button' && node.props['aria-label'] === label);
  const rowA = dom.node('row a');
  for (const [label, closeIt] of [
    ['关闭', () => headerButton('关闭任务详情').props.onClick()],
    ['backdrop', () => a.drawer().props.onMouseDown()],
    ['Escape', () => press(dom.listeners, 'Escape')],
    ['打开任务对话', () => headerButton('打开任务对话：Task a').props.onClick()],
  ]) {
    openFrom('a', rowA);
    assert.equal(dom.active(), 'title', label);
    assert.equal(press(dom.listeners, 'Tab', { shiftKey: true }), true, label);
    assert.equal(dom.active(), 'last', `${label}: Tab stays inside the task drawer`);
    closeIt();
    assert.equal(a.drawer(), undefined, label);
    assert.equal(dom.active(), 'row a', `${label} gives focus back to the task row`);
  }
  await settle();
  assert.deepEqual(a.opened, ['a'], '打开任务对话 still opens the conversation');
  // Archived from its own drawer, the task leaves the overview: its row button is gone, so focus goes to the heading.
  openFrom('a', rowA);
  a.controlButton().props.onClick();
  await settle();
  rowA.isConnected = false;
  headerButton('关闭任务详情').props.onClick();
  assert.equal(dom.active(), '任务总览');
  // Archived and restored with 撤销 in the drawer: the row is back as a new node, and focus goes to it.
  const rowC = dom.node('row c');
  openFrom('c', rowC);
  a.controlButton().props.onClick();
  await settle();
  assert.equal(text(a.controlButton()), '撤销');
  a.controlButton().props.onClick();
  await settle();
  rowC.isConnected = false;
  const remounted = dom.node('row c, remounted');
  a.find(a.renderOnly(), (node) => node.type?.name === 'TaskSummaryRow' && node.props.session.id === 'c').props.selectRef(remounted);
  headerButton('关闭任务详情').props.onClick();
  assert.equal(dom.active(), 'row c, remounted');
});

// Archived rows with fake buttons attached; returns the row buttons by id.
function attachArchivedButtons(a, dom) {
  const buttons = {};
  for (const row of a.archivedRows()) {
    const button = findAll(row, (node) => node.type === 'button')[0];
    const id = /取消归档：Task (\w)/.exec(button.props['aria-label'])[1];
    buttons[id] = dom.node(`取消归档 ${id}`);
    button.props.ref(buttons[id]);
  }
  return buttons;
}
const unarchiveButton = (a, id) => a.archivedRows().map((row) => findAll(row, (node) => node.type === 'button')[0])
  .find((button) => button.props['aria-label'] === `取消归档：Task ${id}`);

test('#55: after 取消归档 in the archived list focus moves to the restored task\'s row', async (t) => {
  const a = await archiveFixture(t, { archived: ['b', 'c'] });
  const dom = focusDom(t);
  a.toggle().props.onClick();
  const buttons = attachArchivedButtons(a, dom);
  dom.focus(buttons.b);
  unarchiveButton(a, 'b').props.onClick();
  // While the change runs the pressed button is aria-disabled, not disabled, so it keeps focus; presses do nothing.
  assert.equal(unarchiveButton(a, 'b').props['aria-disabled'], true);
  assert.equal(unarchiveButton(a, 'b').props.disabled, undefined);
  unarchiveButton(a, 'c').props.onClick();
  await settle();
  assert.deepEqual(a.calls, [['unarchive', 'b']]);
  // DSH dropped b from its archive set: its archived row is gone and focus fell to the page.
  buttons.b.isConnected = false;
  dom.focus(dom.body);
  // React attaches the restored row's ref, then runs the effects.
  const rowB = dom.node('row b');
  const restored = a.find(a.renderOnly(), (node) => node.type?.name === 'TaskSummaryRow' && node.props.session.id === 'b');
  a.find(a.render(restored.type, restored.props), (node) => node.props?.className === 'pg-task-row-select').props.ref(rowB);
  a.tree();
  assert.equal(dom.active(), 'row b');
  assert.equal(a.announcement(), '任务已取消归档', 'the status still announces the change');
  // The move happens once: later renders leave focus where the user puts it.
  dom.focus(buttons.c);
  a.tree();
  assert.equal(dom.active(), '取消归档 c');
});

test('#55: without the restored row, focus goes to the next archived row, then the 任务总览 heading', async (t) => {
  const a = await archiveFixture(t, { archived: ['a', 'b', 'c'] });
  const dom = focusDom(t);
  const heading = dom.node('任务总览');
  a.find(a.tree(), (node) => node.type === 'h2' && text(node) === '任务总览').props.ref(heading);
  a.toggle().props.onClick();
  const toggle = dom.node('已归档');
  a.toggle().props.ref(toggle);
  const buttons = attachArchivedButtons(a, dom);
  // No row ref is attached for the restored tasks, as if their rows were not rendered.
  const restore = async (id) => {
    dom.focus(buttons[id]);
    unarchiveButton(a, id).props.onClick();
    await settle();
    buttons[id].isConnected = false;
    dom.focus(dom.body);
    a.tree();
  };
  await restore('a');
  assert.equal(dom.active(), '取消归档 b', 'the archived row after it');
  await restore('c');
  assert.equal(dom.active(), '取消归档 b', 'the archived row before the last one');
  // The last archived task: the toggle goes with the list (React detaches its ref), so the heading takes focus.
  a.toggle().props.ref(null);
  await restore('b');
  assert.equal(a.toggle(), undefined);
  assert.equal(dom.active(), '任务总览');
});

test('#55: the focus move after 取消归档 waits for DSH\'s archive set for two seconds, then expires', async (t) => {
  let now = 1_000_000;
  t.mock.method(performance, 'now', () => now);
  // The change succeeds, but DSH publishes its archive set only when the test says so.
  const a = await archiveFixture(t, { archived: ['b', 'c'], uiWorkspace: { archiveSession: async () => {}, unarchiveSession: async () => {} } });
  const dom = focusDom(t);
  a.toggle().props.onClick();
  const buttons = attachArchivedButtons(a, dom);
  const rowRef = (id, node) => a.find(a.renderOnly(), (element) => element.type?.name === 'TaskSummaryRow' && element.props.session.id === id).props.selectRef(node);
  // Within the window: the set drops c 1.9 s after the success, and focus still moves to c's row.
  dom.focus(buttons.c);
  unarchiveButton(a, 'c').props.onClick();
  await settle();
  a.tree();
  assert.equal(dom.active(), '取消归档 c', 'while DSH still lists the task, its button keeps focus');
  now += 1900;
  a.set.ids = ['b'];
  buttons.c.isConnected = false;
  dom.focus(dom.body);
  rowRef('c', dom.node('row c'));
  a.tree();
  assert.equal(dom.active(), 'row c');
  // Too late: the set drops b 2.1 s after the success, and focus stays where it is.
  dom.focus(buttons.b);
  unarchiveButton(a, 'b').props.onClick();
  await settle();
  a.tree();
  now += 2100;
  a.set.ids = [];
  buttons.b.isConnected = false;
  dom.focus(dom.body);
  rowRef('b', dom.node('row b'));
  a.tree();
  assert.equal(dom.active(), 'body', 'an expired move does nothing');
  assert.equal(a.announcement(), '任务已取消归档');
});

test('#55: a failed 取消归档 keeps focus on its button, and 撤销 in the drawer moves no focus', async (t) => {
  const ui = { archiveSession: async () => {}, unarchiveSession: async () => { throw Error('workspace session unarchive failed: storage/failed: x'); } };
  const a = await archiveFixture(t, { uiWorkspace: ui });
  const dom = focusDom(t);
  a.find(a.tree(), (node) => node.type === 'h2' && text(node) === '任务总览').props.ref(dom.node('任务总览'));
  a.toggle().props.onClick();
  const buttons = attachArchivedButtons(a, dom);
  dom.focus(buttons.b);
  unarchiveButton(a, 'b').props.onClick();
  await settle();
  a.tree();
  assert.equal(dom.active(), '取消归档 b');
  assert.ok(unarchiveButton(a, 'b'), 'the button is still there');
  assert.equal(unarchiveButton(a, 'b').props['aria-disabled'], undefined);
  assert.equal(a.announcement(), '取消归档未完成，请重试。');
  // 撤销 in the drawer: the drawer's own button keeps focus, nothing moves it.
  const restoring = await archiveFixture(t);
  const control = dom.node('撤销');
  restoring.find(restoring.tree(), (node) => node.type === 'h2' && text(node) === '任务总览').props.ref(dom.node('任务总览'));
  restoring.openDrawer('a');
  restoring.controlButton().props.onClick();
  await settle();
  dom.focus(control);
  restoring.controlButton().props.onClick();
  await settle();
  dom.focus(dom.body);
  restoring.tree();
  assert.equal(dom.active(), 'body', 'no focus move after an unarchive from the drawer');
});
