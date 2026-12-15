import assert from 'node:assert/strict';
import test from 'node:test';
import { buttonLabeled, clientFixture, findAll, settle, text } from './harness.mjs';

const signedIn = { authenticated: true, baseUrl: 'https://example.test', tokenSource: 'dsh', user: { id: 7, name: '林研' } };

// The shape lib/history/participant.js returns for one account: a competition round with a scored
// trail and an unscored submission, plus a challenge no catalog round lists.
const history = {
  ok: true, accountId: '7', submissionCount: 4, challengeCount: 3,
  entries: [{
    key: 'bohr-product/4', competitionId: 'bohr-product', labelZh: '玻尔AI产品周赛 · 第四期',
    startAt: '2026-09-01', endAt: '2026-09-30T23:59:59+08:00', submissionCount: 3,
    rounds: [{ seq: 1, startAt: '2026-09-01T00:00:00+08:00', endAt: '2026-09-15T00:00:00+08:00', submissionCount: 3, challenges: [
      { challengeId: 'c1', title: 'Trail demo', titleZh: '轨迹演示', submissionCount: 2, lastAt: '2026-09-10T08:00:00Z',
        best: { id: 2, at: '2026-09-10T08:00:00Z', score: 80 },
        scores: [{ id: 1, at: '2026-09-05T08:00:00Z', score: 50 }, { id: 2, at: '2026-09-10T08:00:00Z', score: 80 }],
        deltas: [{ from: 1, to: 2, delta: 30 }] },
      { challengeId: 'c2', title: 'Unscored', submissionCount: 1, lastAt: '2026-09-02T08:00:00Z' },
    ] }],
  }],
  standalone: { submissionCount: 1, challenges: [{ challengeId: 'other', title: 'Standalone', submissionCount: 1, lastAt: '2026-08-03T00:00:00Z',
    best: { id: 9, at: '2026-08-01T00:00:00Z', score: 0.5 },
    scores: [{ id: 9, at: '2026-08-01T00:00:00Z', score: 0.5 }, { id: 10, at: '2026-08-02T00:00:00Z', score: 0.5 }, { id: 11, at: '2026-08-03T00:00:00Z', score: 0.25 }],
    deltas: [{ from: 9, to: 10, delta: 0 }, { from: 10, to: 11, delta: -0.25 }] }] },
};

async function accountFixture(t, { answer = async () => history } = {}) {
  const f = await clientFixture(t);
  const element = f.workbench().auth;
  const calls = [];
  const state = { user: signedIn.user, auth: undefined };
  const props = { ...element.props, settings: true, query: async (input, signal) => {
    calls.push(input);
    return input.action === 'participant_history' ? answer(input, signal) : state.auth ?? { ...signedIn, user: state.user };
  } };
  await f.mount({ ...element, props });
  const cleanups = [];
  const render = () => {
    f.effects.length = 0;
    return f.expand(f.render(element.type, props), ['ParticipantHistory'], 'account');
  };
  const panel = (tree) => f.find(tree, (node) => node.props?.className === 'pg-history');
  // Run the history read that the last render queued for `key`, then let its result land.
  const read = async (key = '7') => {
    render();
    for (const effect of f.effects.splice(0).filter((candidate) => candidate.deps?.[1] === key)) cleanups.push(effect());
    await settle();
    return render();
  };
  t.after(() => { for (const cleanup of cleanups) cleanup?.(); });
  return { f, calls, state, render, panel, read };
}

test('[participant-history] the account card expands competitions, rounds and score trails on demand', async (t) => {
  const { f, calls, render, panel, read } = await accountFixture(t);
  const toggle = buttonLabeled(f, render(), '参赛履历');
  assert.equal(toggle.props['aria-expanded'], false);
  assert.equal(typeof toggle.props['aria-controls'], 'string');
  assert.equal(panel(render()), undefined);
  assert.equal(calls.some((call) => call.action === 'participant_history'), false);

  toggle.props.onClick();
  assert.equal(panel(render()).props.id, toggle.props['aria-controls']);
  assert.match(text(panel(render())), /正在读取参赛履历/);
  const shown = await read();
  assert.deepEqual(calls.filter((call) => call.action === 'participant_history'), [{ action: 'participant_history', expectedAccountId: '7' }]);
  const view = text(panel(shown));
  assert.match(view, /参赛履历.*共 4 次提交 · 3 道赛题/);
  assert.match(view, /玻尔AI产品周赛 · 第四期.*2026-09-01 – 2026-09-30.*3 次提交/);
  assert.match(view, /第 1 轮.*2026-09-01 – 2026-09-15.*3 次提交/);
  assert.match(view, /轨迹演示.*2 次提交/);
  assert.match(view, /Unscored.*1 次提交.*暂无最终得分/);
  assert.match(view, /其他赛题.*1 次提交/);
  const trails = findAll(panel(shown), (node) => node.props?.className === 'pg-history-trail');
  assert.deepEqual(trails.map((trail) => trail.props.children.flat(Infinity).map((step) => text(step).trim())),
    [['50', '→ 80 +30'], ['0.5', '→ 0.5 ±0', '→ 0.25 -0.25']]);
  assert.deepEqual(findAll(panel(shown), (node) => node.props?.className === 'pg-history-delta').map((node) => node.props['data-tone']),
    ['up', undefined, 'down']);
  assert.deepEqual(findAll(panel(shown), (node) => node.props?.['data-best'] === 'true').map((node) => [text(node), node.props.title]),
    [['80', '2026-09-10 · 最高分'], ['0.5', '2026-08-01 · 最高分']]);
  assert.equal(buttonLabeled(f, shown, '参赛履历').props['aria-expanded'], true);

  buttonLabeled(f, shown, '参赛履历').props.onClick();
  assert.equal(panel(render()), undefined);
});

test('[participant-history] an empty history and refusals replace the trail with a note', async (t) => {
  const empty = await accountFixture(t, { answer: async () => ({ ok: true, accountId: '7', entries: [], submissionCount: 0, challengeCount: 0 }) });
  buttonLabeled(empty.f, empty.render(), '参赛履历').props.onClick();
  const status = empty.f.find(empty.panel(await empty.read()), (node) => node.props?.role === 'status');
  assert.equal(text(status), '还没有提交记录。');
  assert.equal(empty.f.find(empty.panel(empty.render()), (node) => node.props?.className === 'pg-history-entries'), undefined);

  const refusals = {
    authentication_required: '登录后可查看参赛履历。',
    account_changed: '当前账号已更改，请重新核对登录状态。',
    identity_unknown: '无法确认当前账号，未读取参赛履历。',
    rate_limited: '无法读取参赛履历。',
  };
  for (const [code, message] of Object.entries(refusals)) {
    const { f, render, panel, read } = await accountFixture(t, { answer: async () => ({ ok: false, error: { code, message: 'Host prose stays untranslated.' } }) });
    buttonLabeled(f, render(), '参赛履历').props.onClick();
    const alert = f.find(panel(await read()), (node) => node.props?.role === 'alert');
    assert.equal(text(alert), message);
  }
  const { f, render, panel, read } = await accountFixture(t, { answer: async () => { throw new Error('offline'); } });
  buttonLabeled(f, render(), '参赛履历').props.onClick();
  assert.equal(text(f.find(panel(await read()), (node) => node.props?.role === 'alert')), '无法读取参赛履历。');
});

test('[participant-history] the history follows the account and disappears when signed out', async (t) => {
  const { f, calls, state, render, panel, read } = await accountFixture(t);
  buttonLabeled(f, render(), '参赛履历').props.onClick();
  const opened = await read();
  assert.match(text(panel(opened)), /轨迹演示/);

  state.user = { id: 8, name: '顾测' };
  await buttonLabeled(f, render(), '重新检测').props.onClick();
  assert.match(text(panel(render())), /正在读取参赛履历/);
  const shown = await read('8');
  assert.deepEqual(calls.filter((call) => call.action === 'participant_history').at(-1), { action: 'participant_history', expectedAccountId: '8' });
  assert.match(text(f.find(shown, (node) => node.props?.className === 'pg-settings-account-card')), /顾测.*已登录/);

  state.auth = { authenticated: false, reason: 'no_token' };
  await buttonLabeled(f, render(), '重新检测').props.onClick();
  const signedOut = render();
  assert.equal(panel(signedOut), undefined);
  assert.equal(f.find(signedOut, (node) => node.type === 'button' && text(node).includes('参赛履历')), undefined);
  assert.equal(f.find(signedOut, (node) => node.props?.className === 'pg-settings-account-card').props['data-status'], 'signed-out');
});
