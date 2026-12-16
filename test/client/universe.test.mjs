import assert from 'node:assert/strict';
import test from 'node:test';
import { buttonLabeled, clientFixture, findAll, renderWithEffects, settle, text } from './harness.mjs';

const signedIn = { authenticated: true, baseUrl: 'https://example.test', tokenSource: 'dsh', user: { id: 7, name: '林研' } };

// The shape lib/history/participant.js returns for one account: a competition round with a scored
// trail and an unscored submission, plus a challenge no catalog round lists.
const history = {
  ok: true, accountId: '7', submissionCount: 4, challengeCount: 3,
  entries: [{
    key: 'bohr-product/4', competitionId: 'bohr-product', labelZh: '玻尔AI产品周赛 · 第四期',
    startAt: '2026-09-01', endAt: '2026-09-30T23:59:59+08:00', submissionCount: 3,
    rounds: [{ seq: 1, startAt: '2026-09-01T00:00:00+08:00', endAt: '2026-09-15T00:00:00+08:00', submissionCount: 3, challenges: [
      { challengeId: 'c1', title: 'Trail demo', titleZh: '轨迹演示', submissionCount: 2, firstAt: '2026-09-05T08:00:00Z', lastAt: '2026-09-10T08:00:00Z',
        attempts: [{ id: 2, at: '2026-09-10T08:00:00Z', score: 80, status: 'final' }, { id: 1, at: '2026-09-05T08:00:00Z', score: 50, status: 'final' }],
        best: { id: 2, at: '2026-09-10T08:00:00Z', score: 80 }, latestScored: { id: 2, at: '2026-09-10T08:00:00Z', score: 80 },
        scores: [{ id: 1, at: '2026-09-05T08:00:00Z', score: 50 }, { id: 2, at: '2026-09-10T08:00:00Z', score: 80 }],
        deltas: [{ from: 1, to: 2, delta: 30 }] },
      { challengeId: 'c2', title: 'Unscored', submissionCount: 1, firstAt: '2026-09-02T08:00:00Z', lastAt: '2026-09-02T08:00:00Z',
        attempts: [{ id: 3, at: '2026-09-02T08:00:00Z', status: 'evaluating', actionNeeded: true }] },
    ] }],
  }],
  standalone: { submissionCount: 1, challenges: [{ challengeId: 'other', title: 'Standalone', submissionCount: 1, firstAt: '2026-08-01T00:00:00Z', lastAt: '2026-08-03T00:00:00Z',
    attempts: [{ id: 11, at: '2026-08-03T00:00:00Z', score: 0.25 }, { id: 10, at: '2026-08-02T00:00:00Z', score: 0.5 }, { id: 9, at: '2026-08-01T00:00:00Z', score: 0.5 }],
    best: { id: 9, at: '2026-08-01T00:00:00Z', score: 0.5 }, latestScored: { id: 11, at: '2026-08-03T00:00:00Z', score: 0.25 },
    scores: [{ id: 9, at: '2026-08-01T00:00:00Z', score: 0.5 }, { id: 10, at: '2026-08-02T00:00:00Z', score: 0.5 }, { id: 11, at: '2026-08-03T00:00:00Z', score: 0.25 }],
    deltas: [{ from: 9, to: 10, delta: 0 }, { from: 10, to: 11, delta: -0.25 }] }] },
};

const disciplines = { ok: true, disciplines: [], byId: { c1: { discipline: 'cs.AI' }, c2: { discipline: 'cs.AI' }, other: { discipline: 'math.OC' } } };

async function accountFixture(t, { shortcut = true } = {}) {
  const f = await clientFixture(t);
  const element = f.workbench().auth;
  const calls = [];
  const state = { user: signedIn.user, auth: undefined, opened: 0 };
  const props = { ...element.props, settings: true, ...(shortcut ? { onOpenUniverse: () => { state.opened += 1; } } : {}),
    query: async (input) => {
      calls.push(input);
      return state.auth ?? { ...signedIn, user: state.user };
    } };
  await f.mount({ ...element, props });
  const render = () => { f.effects.length = 0; return f.render(element.type, props); };
  return { f, calls, state, render };
}

test('[universe] the account card links to the Universe tab only while signed in', async (t) => {
  const { f, calls, state, render } = await accountFixture(t);
  const link = buttonLabeled(f, render(), '参赛宇宙');
  assert.ok(link, 'a signed-in account sees the Universe shortcut');
  link.props.onClick();
  assert.equal(state.opened, 1);
  assert.equal(calls.some((call) => call.action === 'participant_history'), false, 'the shortcut reads nothing itself');

  state.user = { id: 8, name: '顾测' };
  await buttonLabeled(f, render(), '重新检测').props.onClick();
  assert.match(text(f.find(render(), (node) => node.props?.className === 'pg-settings-account-card')), /顾测.*已登录/);
  assert.ok(buttonLabeled(f, render(), '参赛宇宙'), 'the shortcut follows any signed-in account');

  state.auth = { authenticated: false, reason: 'no_token' };
  await buttonLabeled(f, render(), '重新检测').props.onClick();
  const signedOut = render();
  assert.equal(f.find(signedOut, (node) => node.type === 'button' && text(node).includes('参赛宇宙')), undefined);
  assert.equal(f.find(signedOut, (node) => node.props?.className === 'pg-settings-account-card').props['data-status'], 'signed-out');

  const bare = await accountFixture(t, { shortcut: false });
  assert.equal(f.find(bare.render(), (node) => node.type === 'button' && text(node).includes('参赛宇宙')), undefined,
    'without a tab to open the card offers no shortcut');
});

async function universeFixture(t, { answer = async () => history, index = async () => disciplines } = {}) {
  const f = await clientFixture(t);
  const { Component, definition } = f.registrations.get('main');
  const calls = [];
  const slots = [];
  const props = { ...definition.inject(), controllerSelection: { view: 'universe' },
    useControllerTarget: (select) => select(null), useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    query: async (input, signal) => {
      calls.push(input);
      if (input.action === 'participant_history') return answer(input, signal);
      if (input.action === 'challenge_disciplines') return index(input, signal);
      return { ok: true };
    },
    renderSlot: (name, input) => { slots.push([name, input]); return null; } };
  const controller = renderWithEffects(f, { type: Component }, (node, next) => f.render(Component, next));
  t.after(() => controller.unmount());
  const commit = () => controller.update(props);
  const element = (tree = commit()) => f.find(tree, (node) => node.type?.name === 'Universe');
  // The tab runs with its own effects, as it does while the controller keeps it mounted.
  const content = renderWithEffects(f, { type: element().type }, (node, next) => f.render(node.type, next));
  t.after(() => content.unmount());
  const tab = (overrides) => content.update({ ...element().props, accountId: '7', ...overrides });
  const mount = async (overrides) => { tab(overrides); await settle(); return tab(overrides); };
  return { f, calls, slots, props, commit, element, tab, mount };
}

test('[universe] the Universe tab is a primary tab that mounts only while selected', async (t) => {
  const { f, commit, element } = await universeFixture(t);
  const tree = commit();
  const tabs = findAll(tree, (node) => node.type === 'button' && node.props.role === 'tab').map((node) => text(node));
  assert.deepEqual(tabs, ['首页', '主控', '赛题', '提交', '参赛宇宙', '出题 Beta']);
  assert.equal(element().props.accountId, undefined, 'the controller passes the account it has verified');
  assert.equal(typeof element().props.openAttempt, 'function');
  assert.equal(typeof element().props.onSignIn, 'function');
  assert.equal(findAll(tree, (node) => node.type?.name === 'Universe').length, 1);
  const selected = tabs.map((title, index) => findAll(tree, (node) => node.type === 'button' && node.props.role === 'tab')[index].props['aria-selected']);
  assert.deepEqual(selected, [false, false, false, false, true, false]);
});

test('[universe] signed out, the tab asks for sign-in instead of reading the history', async (t) => {
  const { f, calls, mount } = await universeFixture(t);
  const tree = await mount({ accountId: undefined });
  assert.equal(calls.some((call) => call.action === 'participant_history'), false);
  assert.match(text(f.find(tree, (node) => node.props?.role === 'status')), /登录后可查看参赛宇宙/);
  assert.ok(buttonLabeled(f, tree, '连接设置'), 'the notice leads to the connection settings');
});

test('[universe] the tab draws competitions as constellations and opens a challenge on demand', async (t) => {
  const { f, calls, mount, tab, props, slots, commit, element } = await universeFixture(t);
  const opened = [];
  const record = (...args) => opened.push(args);
  const tree = await mount({ openAttempt: record });
  assert.deepEqual(calls.map((call) => call.action), ['participant_history', 'challenge_disciplines']);
  const sky = f.find(tree, (node) => node.props?.className === 'pg-universe-sky');
  const stars = findAll(sky, (node) => node.props?.className === 'pg-universe-star');
  assert.deepEqual(stars.map((star) => star.props['data-key']), ['c:c1', 'c:c2', 'c:other']);
  assert.deepEqual(stars.map((star) => star.props['data-tone']), ['high', undefined, 'low'], 'a star shows the latest standing, not the best');
  assert.deepEqual(findAll(sky, (node) => node.props?.className === 'pg-universe-alert').length, 1, 'the newest attempt of c2 needs attention');
  assert.equal(findAll(sky, (node) => node.props?.className === 'pg-universe-link').length, 1, 'a competition with two entered challenges forms one constellation');
  assert.match(text(f.find(tree, (node) => node.props?.className === 'pg-universe-summary')), /2 项比赛 · 3 道赛题 · 4 次提交/);

  stars[0].props.onClick();
  const selected = tab({ openAttempt: record });
  assert.equal(f.find(selected, (node) => node.props?.className === 'pg-universe-star').props['data-selected'], 'true');
  const challenge = f.find(selected, (node) => node.type?.name === 'ChallengePanel');
  assert.ok(challenge, 'selecting a star opens its challenge panel');
  const panel = f.render(challenge.type, challenge.props);
  assert.match(text(panel), /轨迹演示/);
  assert.match(text(panel), /最终得分轨迹\s+50\s+→ 80 \+30/);
  buttonLabeled(f, panel, '查看提交记录 →').props.onClick();
  assert.deepEqual(opened, [['c1', { id: 2, at: '2026-09-10T08:00:00Z', score: 80, status: 'final' }]]);

  // The controller's own handler opens the Submit tab on that challenge's latest scored attempt.
  element().props.openAttempt('c1', { id: 2, challengeId: 'c1' });
  const after = commit();
  assert.equal(f.find(after, (node) => node.type?.name === 'Universe'), undefined, 'leaving the tab drops the universe');
  const [slot, input] = slots.at(-1);
  assert.equal(slot, 'playground.library');
  assert.equal(input.section, 'submissions');
  assert.equal(input.active, true);
  assert.deepEqual(input.submissionDestination, { challengeId: 'c1', baseUrl: '', account: undefined, workspaceId: '',
    attempt: { id: 2, challengeId: 'c1', baseUrl: '' } });
  assert.equal(props.controllerSelection.view, 'submissions');
});

test('[universe] an empty history, refusals and a failed read replace the sky with a note', async (t) => {
  const empty = await universeFixture(t, { answer: async () => ({ ok: true, accountId: '7', entries: [], submissionCount: 0, challengeCount: 0 }) });
  const tree = await empty.mount();
  assert.equal(findAll(tree, (node) => node.props?.className === 'pg-universe-star').length, 0);
  assert.match(text(empty.f.find(tree, (node) => node.props?.role === 'status')), /还没有提交记录/);

  const refusals = {
    authentication_required: '登录后可查看参赛宇宙。',
    account_changed: '当前账号已更改，请重新打开宇宙页。',
    identity_unknown: '无法确认当前账号，未读取参赛数据。',
    rate_limited: '无法读取参赛数据。',
  };
  for (const [code, message] of Object.entries(refusals)) {
    const { f, mount } = await universeFixture(t, { answer: async () => ({ ok: false, error: { code, message: 'Host prose stays untranslated.' } }) });
    assert.equal(text(f.find(await mount(), (node) => node.props?.role === 'alert')), message, code);
  }
  const { f, mount } = await universeFixture(t, { answer: async () => { throw new Error('offline'); } });
  assert.equal(text(f.find(await mount(), (node) => node.props?.role === 'alert')), '无法读取参赛数据。');
});
