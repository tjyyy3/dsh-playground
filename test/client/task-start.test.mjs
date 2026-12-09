import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clientFixture,
  text,
} from './harness.mjs';




test('adding a task workspace uses the native picker and workspace registry; picker cancellation registers nothing', async (t) => {
  const calls = [];
  let path = null;
  const { registrations } = await clientFixture(t, {
    uiWorkspace: { pickDirectory: async () => { calls.push(['pick']); return path; } },
    workspaces: { create: async (input) => { calls.push(['register', input]); return { workspaceId: 'b', ...input }; } },
  });
  const actions = registrations.get('playground.task-start').definition.inject();
  assert.equal(await actions.addTaskWorkspace(), null);
  assert.deepEqual(calls, [['pick']]);
  path = '/workspace-b';
  assert.deepEqual(await actions.addTaskWorkspace(), { workspaceId: 'b', path });
  assert.deepEqual(calls, [['pick'], ['pick'], ['register', { path }]]);
});

test('task starts from chat cards request a workspace without creating a session', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const requests = [];
  const run = async () => { throw Error('must not run before confirmation'); };
  const props = { sessionId: 'source', allowed: true, run, requestTask: (value) => requests.push(value), openChat: () => {} };
  const card = render(registrations.get('playground_get_challenge').Component, {
    ...props, phase: 'result', toolName: 'playground_get_challenge',
    block: { meta: { playground: { ok: true, id: 'challenge', title: 'Challenge', status: 'open' } },
      content: [{ type: 'text', text: 'Original platform statement' }] }, t: (key) => key,
  });
  assert.equal(card.props.className, 'pg-card pg-tool-challenge');
  assert.match(text(card), /CHALLENGE ·\s+challenge/);
  assert.equal(find(card, (node) => node.props?.['data-tone'] === 'open')?.type, 'span');
  assert.equal(text(find(card, (node) => node.type === 'pre')), 'Original platform statement');
  const start = find(card, (node) => node.type?.name === 'StartTaskButton');
  assert.ok(start);
  const button = render(start.type, start.props);
  assert.equal(button.props.className, 'pg-button pg-primary');
  button.props.onClick();
  assert.deepEqual(requests, [{ id: 'challenge', title: 'Challenge', mode: 'participate', sessionId: 'source' }]);
});

test('workspace confirmation is required each time; cancellation and failed starts create no navigation', async (t) => {
  const { registrations, find, render, unmount } = await clientFixture(t);
  const overlay = registrations.get('playground.task-start');
  const actions = overlay.definition.inject();
  let items = [{ workspaceId: 'b', title: 'Workspace B', path: '/workspace-b' }];
  const calls = [];
  let failure = false;
  const props = { ...actions, useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()),
    useWorkspaces: (select) => select({ phase: 'ready', items }),
    run: async (...args) => { calls.push(args); return failure ? { ok: false, error: { message: 'directory unavailable' } } : { ok: true, sessionId: 'new-task' }; },
    openTask: (id) => calls.push(['open', id]),
  };
  const request = { id: 'challenge', title: 'Challenge', mode: 'participate', sessionId: 'source' };
  actions.requestTask(request);
  const dialog = render(overlay.Component, props);
  let tree = render(dialog.type, dialog.props);
  const confirm = () => find(tree, (node) => node.type === 'button' && node.props.children.includes('创建参赛任务'));
  assert.equal(confirm().props.disabled, true);
  await confirm().props.onClick();
  assert.deepEqual(calls, []);
  find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'b' } });
  tree = render(dialog.type, dialog.props);
  assert.equal(confirm().props.disabled, false);
  find(tree, (node) => node.type === 'button' && node.props.children.includes('取消')).props.onClick();
  assert.equal(render(overlay.Component, props), null);
  assert.deepEqual(calls, []);
  unmount(dialog.type);

  actions.requestTask(request);
  tree = render(dialog.type, dialog.props);
  assert.equal(confirm().props.disabled, true);
  find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'b' } });
  tree = render(dialog.type, dialog.props);
  assert.equal(confirm().props.disabled, false);
  items = [];
  tree = render(dialog.type, dialog.props);
  assert.equal(confirm().props.disabled, true);
  await confirm().props.onClick();
  assert.deepEqual(calls, []);
  items = [{ workspaceId: 'b', title: 'Workspace B', path: '/workspace-b' }];
  tree = render(dialog.type, dialog.props);
  failure = true;
  await confirm().props.onClick();
  tree = render(dialog.type, dialog.props);
  assert.equal(find(tree, (node) => node.props?.role === 'alert').props.children[0], 'directory unavailable');
  assert.equal(calls.length, 1);
  failure = false;
  await confirm().props.onClick();
  assert.deepEqual(calls[1], ['source', { action: 'start', challenge_id: 'challenge', mode: 'participate', workspace_id: 'b' }]);
  assert.deepEqual(calls[2], ['open', 'new-task']);
  assert.equal(render(overlay.Component, props), null);
});

test('a failed workspace list is reported instead of loading forever', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const overlay = registrations.get('playground.task-start');
  const actions = overlay.definition.inject();
  actions.requestTask({ id: 'challenge', title: 'Challenge', mode: 'participate', sessionId: 'source' });
  const dialog = render(overlay.Component, { ...actions, useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()),
    useWorkspaces: (select) => select({ phase: 'pending', state: 'error', error: { message: 'stream closed' }, items: [] }),
    run: async () => { throw Error('must not run'); }, openTask: () => {} });
  const tree = render(dialog.type, dialog.props);
  const alert = find(tree, (node) => node.props?.role === 'alert');
  assert.match(alert.props.children[0], /无法读取 DSH 工作区列表：stream closed/);
  assert.equal(find(tree, (node) => node.props?.role === 'status'), undefined);
  assert.equal(find(tree, (node) => node.type === 'select').props.disabled, true);
});

test('a created task closes the dialog even when opening the new conversation fails', async (t) => {
  const { registrations, find, render } = await clientFixture(t);
  const overlay = registrations.get('playground.task-start');
  const actions = overlay.definition.inject();
  const warn = t.mock.method(console, 'warn', () => {});
  actions.requestTask({ id: 'challenge', title: 'Challenge', mode: 'participate', sessionId: 'source' });
  const props = { ...actions, useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'b', title: 'Workspace B', path: '/workspace-b' }] }),
    run: async () => ({ ok: true, sessionId: 'new-task' }), openTask: async () => { throw Error('navigation failed'); } };
  const dialog = render(overlay.Component, props);
  let tree = render(dialog.type, dialog.props);
  find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'b' } });
  tree = render(dialog.type, dialog.props);
  await find(tree, (node) => node.type === 'button' && node.props.children.includes('创建参赛任务')).props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(render(overlay.Component, props), null);
  assert.equal(warn.mock.callCount(), 1);
});

test('a partial task start retries opening the created conversation without creating another', async (t) => {
  const instruction = '请打开已创建的对话 partial-task，并用 playground_bind_task 恢复。';
  const starts = [], opened = [];
  const { registrations, find, render } = await clientFixture(t, {
    remote: { commands: { execute: async (sessionId, command) => {
      assert.match(command, /^\/playground /);
      starts.push([sessionId, JSON.parse(command.slice('/playground '.length))]);
      const text = JSON.stringify({ ok: false, sessionId: 'partial-task', error: { code: 'task_context_failed', message: instruction } });
      return { ok: true, value: { result: { kind: 'error', text } } };
    } } },
    uiWorkspace: { openSession: async (id) => {
      opened.push(id);
      if (opened.length === 1) throw Error('navigation failed');
    } },
  });
  const overlay = registrations.get('playground.task-start');
  const actions = overlay.definition.inject();
  let items = [{ workspaceId: 'b', title: 'Workspace B', path: '/workspace-b' }];
  actions.requestTask({ id: 'challenge', title: 'Challenge', mode: 'participate', sessionId: 'source' });
  const props = { ...actions, useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()),
    useWorkspaces: (select) => select({ phase: 'ready', items }) };
  const dialog = render(overlay.Component, props);
  let tree = render(dialog.type, dialog.props);
  find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'b' } });
  tree = render(dialog.type, dialog.props);
  await find(tree, (node) => node.type === 'button' && node.props.children.includes('创建参赛任务')).props.onClick();
  assert.deepEqual(starts, [['source', { action: 'start', challenge_id: 'challenge', mode: 'participate', workspace_id: 'b' }]]);
  assert.deepEqual(opened, []);

  items = [];
  tree = render(dialog.type, dialog.props);
  const recoveryButton = () => find(tree, (node) => node.type === 'button' && node.props.children.includes('打开任务对话'));
  assert.equal(text(find(tree, (node) => node.props?.role === 'alert')), instruction);
  assert.ok(recoveryButton(), 'the primary action offers to open the existing conversation');
  assert.equal(recoveryButton().props.disabled, false);
  await recoveryButton().props.onClick();
  tree = render(dialog.type, dialog.props);
  assert.match(text(find(tree, (node) => node.props?.role === 'alert')), /partial-task/);
  assert.match(text(tree), /无法打开任务对话，请重试。/);
  await recoveryButton().props.onClick();
  assert.deepEqual(opened, ['partial-task', 'partial-task']);
  assert.equal(starts.length, 1);
  assert.equal(render(overlay.Component, props), null);
});
