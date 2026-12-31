import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  clientFixture,
  codexSidebarFixture,
  findAll,
  settle,
  text,
} from './harness.mjs';

test('task sidebar hides external chats during detection and when detection is unavailable or fails', async (t) => {
  const calls = [];
  const pending = Promise.withResolvers();
  const { f, sidebar, renderExternal, refresh, runEffects } = await codexSidebarFixture(t, (input) => {
    calls.push(input);
    return calls.length === 1 ? pending.promise : Promise.reject(Error('Host unavailable'));
  });
  assert.equal(f.find(sidebar(), (node) => node.type?.name === 'CodexChats'), undefined);
  assert.doesNotMatch(text(sidebar()), /外部 Codex 对话|External Codex chats/);
  assert.equal(renderExternal(), null);
  runEffects();
  assert.deepEqual(calls, [{ workspaceId: 'ws', sessionId: 'controller', action: 'detect' }]);
  assert.equal(renderExternal(), null);
  pending.resolve({ kind: 'unavailable', code: 'codex_unavailable' });
  await settle();
  assert.equal(renderExternal(), null);
  refresh();
  assert.equal(renderExternal(), null);
  runEffects();
  await settle();
  assert.equal(renderExternal(), null);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((input) => input.action === 'detect'));
});

test('[review-134] the English sidebar and expanded region use External Codex chats', async (t) => {
  const { f, renderExternal, renderChats, runEffects } = await codexSidebarFixture(t, async ({ action }) =>
    action === 'detect' ? { kind: 'available' } : { kind: 'ready', rows: [] },
  { browser: { localStorage: { getItem: () => 'en' } } });
  renderExternal(); runEffects(); await settle();
  const collapsed = renderExternal();
  assert.equal(text(f.find(collapsed, (node) => node.type === 'summary')).trim(), 'External Codex chats');
  collapsed.props.onToggle({ currentTarget: { open: true } });
  assert.equal(renderChats(renderExternal()).props['aria-label'], 'External Codex chats');
});

test('external chats stay in the sidebar and only list when expanded', async (t) => {
  const calls = [];
  const { f, sidebar, map, stage, external, renderExternal, renderChats, refresh, runEffects } = await codexSidebarFixture(t, async ({ action }) => {
    calls.push(action);
    return action === 'detect' ? { kind: 'available' } : { kind: 'ready', rows: [] };
  });
  const tree = sidebar();
  const content = f.find(tree, (node) => node.props?.className === 'pg-controller-task-content');
  const entry = external(tree);
  assert.ok(entry);
  const sections = findAll(content, (node) => node.type === entry.type || node.props?.['data-rail-section'] != null
    || node.type?.name === 'ControllerRailResults' || node.type?.name === 'ControllerRailSchedule');
  assert.equal(sections.at(-1), entry);
  assert.doesNotMatch(text(content), /Linked challenge.*未关联赛题.*后台维护/);
  const listPanel = map();
  assert.match(text(listPanel), /Linked challenge.*未关联赛题.*后台维护/);
  const hiddenChats = f.find(listPanel, (node) => node.props?.hidden && external(node));
  assert.equal(external(hiddenChats).props.key, entry.props.key);
  buttonLabeled(f, stage(), '对话').props.onClick();
  renderExternal(entry); runEffects(); await settle();
  const collapsed = renderExternal();
  assert.equal(collapsed.type, 'details');
  assert.equal(collapsed.props.open, false);
  assert.equal(text(f.find(collapsed, (node) => node.type === 'summary')).trim(), '外部 Codex 对话');
  const list = (tree) => f.find(tree, (node) => node.type?.name === 'CodexChats');
  assert.equal(list(collapsed), undefined);
  assert.deepEqual(calls, ['detect']);
  collapsed.props.onToggle({ currentTarget: { open: true } });

  const expanded = renderExternal();
  assert.equal(expanded.props.open, true);
  renderChats(expanded); await settle();
  assert.match(text(renderChats(renderExternal())), /本工作区暂无可见的 Codex 对话/);
  assert.deepEqual(calls, ['detect', 'list']);
  refresh();
  const checking = renderExternal(); runEffects();
  assert.doesNotMatch(text(checking), /codex/i);
  assert.equal(renderChats(checking), null);
  assert.deepEqual(calls, ['detect', 'list', 'detect']);
  await settle();
  const refreshed = renderExternal();
  assert.equal(refreshed.props.open, true);
  renderChats(refreshed);
  assert.deepEqual(calls, ['detect', 'list', 'detect', 'list']);

  refreshed.props.onToggle({ currentTarget: { open: false } });
  renderChats(renderExternal());
  refresh();
  const checkingWhileClosed = renderExternal(); runEffects(); renderChats(checkingWhileClosed);
  await settle();
  const closedAfterRefresh = renderExternal();
  assert.equal(closedAfterRefresh.props.open, false);
  renderChats(closedAfterRefresh);
  assert.deepEqual(calls, ['detect', 'list', 'detect', 'list', 'detect']);
});

test('external chats retain the target and draft across collapse and refresh', async (t) => {
  const rows = [{ title: 'Fixture', threadId: '018ee808-f10c-7000-b000-000000000010' }];
  const { f, renderExternal, renderChats, refresh, runEffects } = await codexSidebarFixture(t, async ({ action }) =>
    action === 'detect' ? { kind: 'available' } : { kind: 'ready', rows });
  renderExternal(); runEffects(); await settle();
  renderExternal().props.onToggle({ currentTarget: { open: true } });
  renderChats(renderExternal()); await settle();
  const tree = renderChats(renderExternal());
  f.find(tree, (node) => node.type === 'input').props.onChange({ target: { value: rows[0].threadId } });
  f.find(tree, (node) => node.type === 'textarea').props.onChange({ target: { value: 'Keep this draft' } });

  renderExternal().props.onToggle({ currentTarget: { open: false } });
  const collapsed = renderExternal();
  assert.equal(collapsed.props.open, false);
  renderChats(collapsed);
  collapsed.props.onToggle({ currentTarget: { open: true } });
  renderChats(renderExternal()); await settle();
  const checkDraft = () => {
    const chats = renderChats(renderExternal());
    assert.equal(f.find(chats, (node) => node.type === 'input')?.props.value, rows[0].threadId);
    assert.equal(f.find(chats, (node) => node.type === 'textarea')?.props.value, 'Keep this draft');
  };
  checkDraft();
  refresh();
  const checking = renderExternal(); runEffects(); renderChats(checking); await settle();
  renderChats(renderExternal()); await settle();
  checkDraft();
});

test('[review-132] reopening the sidebar keeps a draft bound until another chat is selected', async (t) => {
  const original = { title: 'Shared title', threadId: '018ee808-f10c-7000-b000-000000000012' };
  const replacement = { title: original.title, threadId: '018ee808-f10c-7000-b000-000000000013' };
  let listed = original;
  const sends = [];
  const { f, renderExternal, renderChats, runEffects } = await codexSidebarFixture(t, async (input) => {
    if (input.action === 'detect') return { kind: 'available' };
    if (input.action === 'list') return { kind: 'ready', rows: [listed] };
    assert.equal(input.action, 'send');
    sends.push(input);
    return { kind: 'sent', source: listed, text: 'Reply' };
  });
  renderExternal(); runEffects(); await settle();
  renderExternal().props.onToggle({ currentTarget: { open: true } });
  renderChats(renderExternal()); await settle();
  let tree = renderChats(renderExternal());
  f.find(tree, (node) => node.type === 'input').props.onChange({ target: { value: original.title } });
  tree = renderChats(renderExternal());
  f.find(tree, (node) => node.type === 'textarea').props.onChange({ target: { value: 'Keep this draft' } });

  renderExternal().props.onToggle({ currentTarget: { open: false } });
  renderChats(renderExternal());
  listed = replacement;
  renderExternal().props.onToggle({ currentTarget: { open: true } });
  renderChats(renderExternal()); await settle();
  tree = renderChats(renderExternal());
  assert.match(text(tree), new RegExp(replacement.threadId));
  await buttonLabeled(f, tree, '发送追问').props.onClick();
  tree = renderChats(renderExternal());
  assert.deepEqual(sends, []);
  assert.equal(f.find(tree, (node) => node.type === 'textarea').props.value, 'Keep this draft');
  assert.match(text(f.find(tree, (node) => node.props?.role === 'status')), /请重新选择/);

  f.find(tree, (node) => node.type === 'button' && text(node).includes(replacement.threadId)).props.onClick();
  tree = renderChats(renderExternal());
  await buttonLabeled(f, tree, '发送追问').props.onClick();
  assert.deepEqual(sends, [{ workspaceId: 'ws', sessionId: 'controller', action: 'send',
    threadId: replacement.threadId, message: 'Keep this draft' }]);
});

test('external chats retain a pending send and its reply across refresh and collapse', async (t) => {
  const source = { title: 'Fixture', threadId: '018ee808-f10c-7000-b000-000000000011' };
  const delivery = Promise.withResolvers();
  const sends = [];
  let listed = false;
  const { f, renderExternal, renderChats, refresh, runEffects } = await codexSidebarFixture(t, async (input) => {
    if (input.action === 'detect') return { kind: 'available' };
    if (input.action === 'list') {
      const rows = listed ? [] : [source];
      listed = true;
      return { kind: 'ready', rows };
    }
    assert.equal(input.action, 'send');
    sends.push(input);
    return delivery.promise;
  });
  renderExternal(); runEffects(); await settle();
  renderExternal().props.onToggle({ currentTarget: { open: true } });
  renderChats(renderExternal()); await settle();
  let tree = renderChats(renderExternal());
  f.find(tree, (node) => node.type === 'textarea').props.onChange({ target: { value: 'One follow-up' } });
  tree = renderChats(renderExternal());
  const send = buttonLabeled(f, tree, '发送追问').props.onClick();
  assert.equal(sends.length, 1);
  assert.equal(sends[0].threadId, source.threadId);

  refresh();
  const checking = renderExternal(); runEffects(); renderChats(checking); await settle();
  renderChats(renderExternal()); await settle();
  assert.equal(buttonLabeled(f, renderChats(renderExternal()), '等待原会话回复…')?.props.disabled, true);

  renderExternal().props.onToggle({ currentTarget: { open: false } });
  renderChats(renderExternal());
  delivery.resolve({ kind: 'sent', source, turnStatus: 'completed', text: 'Reply to the original send' });
  await send;
  renderExternal().props.onToggle({ currentTarget: { open: true } });
  tree = renderChats(renderExternal());
  assert.match(text(f.find(tree, (node) => node.props?.role === 'status')), /Reply to the original send/);
  assert.equal(f.find(tree, (node) => node.type === 'textarea').props.value, '');
  assert.equal(sends.length, 1);
});

test('Codex follow-up cards preserve the text until the user picks one exact source', async (t) => {
  const f = await clientFixture(t);
  const Tool = f.registrations.get('playground_controller_codex_chats').Component;
  const rows = [{ title: 'Same', threadId: '018ee808-f10c-7000-b000-000000000001' },
    { title: 'Same', threadId: '018ee808-f10c-7000-b000-000000000002' }];
  const calls = [];
  const initial = { kind: 'choose', workspaceId: 'ws', sessionId: 'ctrl', rows, message: 'Keep this draft.' };
  const card = f.render(Tool, { phase: 'result', toolName: 'playground_controller_codex_chats', sessionId: 'ctrl',
    block: { meta: { codexChats: initial } }, codexChats: async (input) => {
      calls.push(input);
      return { kind: 'sent', source: rows[1], turnStatus: 'completed', text: 'Exact source reply' };
    } });
  let tree = await f.mount(card);
  assert.equal(calls.length, 0);
  const edit = f.find(tree, (n) => n.type === 'textarea');
  assert.equal(edit.props.value, initial.message);
  edit.props.onChange({ target: { value: 'Edited reply' } });
  tree = f.render(card.type, card.props);
  await f.find(tree, (n) => n.type === 'button' && text(n).includes('发送给') && text(n).includes(rows[1].threadId)).props.onClick();
  assert.deepEqual(calls, [{ workspaceId: 'ws', sessionId: 'ctrl', action: 'send', threadId: rows[1].threadId, message: 'Edited reply' }]);
  tree = f.render(card.type, card.props);
  assert.match(text(f.find(tree, (n) => n.props?.role === 'status')), /Exact source reply/);
  assert.match(text(f.find(tree, (n) => n.props?.role === 'status')), /completed/);
  assert.match(text(f.find(tree, (n) => n.props?.role === 'status')), new RegExp(rows[1].threadId));
});

test('Codex summary reply goes back to its selected source and retains the draft when unavailable', async (t) => {
  const f = await clientFixture(t);
  const Tool = f.registrations.get('playground_controller_codex_chats').Component;
  const source = { title: 'Fixture', threadId: '018ee808-f10c-7000-b000-000000000003', result: 'reply', text: 'Earlier result' };
  const initial = { kind: 'summary', workspaceId: 'ws', sessionId: 'ctrl', rows: [source] };
  const calls = [];
  const card = f.render(Tool, { phase: 'result', toolName: 'playground_controller_codex_chats', sessionId: 'ctrl',
    block: { meta: { codexChats: initial } }, codexChats: async (input) => { calls.push(input); return { kind: 'unavailable' }; } });
  let tree = await f.mount(card);
  f.find(tree, (n) => n.type === 'button' && text(n).includes(source.threadId)).props.onClick();
  f.find(tree, (n) => n.type === 'textarea').props.onChange({ target: { value: 'Follow up' } });
  tree = f.render(card.type, card.props);
  await f.find(tree, (n) => n.type === 'button' && text(n) === '发送追问').props.onClick();
  assert.equal(calls[0].threadId, source.threadId);
  tree = f.render(card.type, card.props);
  assert.equal(f.find(tree, (n) => n.type === 'textarea').props.value, 'Follow up');
  const message = f.find(tree, (node) => node.props?.role === 'status');
  assert.match(text(message), /无法连接/);
  assert.equal(buttonLabeled(f, message, '复制追问'), undefined);
  const copied = [];
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: (value) => copied.push(value) } }));
  await buttonLabeled(f, tree, '复制追问').props.onClick();
  assert.deepEqual(copied, ['Follow up']);
  const feedback = buttonLabeled(f, f.render(card.type, card.props), '已复制');
  assert.equal(feedback.props['data-copy-label'], '复制追问');
  assert.equal(feedback.props['aria-live'], 'polite');
});

test('sending to the sole displayed Codex chat uses its ID even if another chat takes its title', async (t) => {
  const f = await clientFixture(t);
  const Tool = f.registrations.get('playground_controller_codex_chats').Component;
  const original = { title: 'Reusable title', threadId: '018ee808-f10c-7000-b000-000000000004' };
  const initial = { kind: 'ready', workspaceId: 'ws', sessionId: 'ctrl', rows: [original] };
  let sent;
  const card = f.render(Tool, { phase: 'result', toolName: 'playground_controller_codex_chats', sessionId: 'ctrl',
    block: { meta: { codexChats: initial } }, codexChats: async (input) => {
      sent = input;
      return { kind: 'unavailable', code: 'target_missing' };
    } });
  let tree = await f.mount(card);
  f.find(tree, (node) => node.type === 'textarea').props.onChange({ target: { value: 'Follow up here' } });
  tree = f.render(card.type, card.props);
  await f.find(tree, (node) => node.type === 'button' && text(node) === '发送追问').props.onClick();
  assert.deepEqual(sent, { workspaceId: 'ws', sessionId: 'ctrl', action: 'send', threadId: original.threadId, message: 'Follow up here' });
  tree = f.render(card.type, card.props);
  assert.equal(f.find(tree, (node) => node.type === 'textarea').props.value, 'Follow up here');
  f.find(tree, (node) => node.type === 'input').props.onChange({ target: { value: original.title } });
  tree = f.render(card.type, card.props);
  await f.find(tree, (node) => node.type === 'button' && text(node) === '发送追问').props.onClick();
  assert.deepEqual(sent, { workspaceId: 'ws', sessionId: 'ctrl', action: 'send', target: original.title,
    expectedThreadId: original.threadId, message: 'Follow up here' });
});
