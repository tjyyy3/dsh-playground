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
  const longBadge = badges[2];
  assert.equal(longBadge.props.title, '未收到评测包，需重新提交');
  assert.equal(text(f.find(longBadge, (node) => node.props?.className === 'pg-submit-status-label')), '未收到评测包，需重新提交');
  const { submitCss } = await import('../../src/client/tasks/submit-styles.js');
  assert.match(submitCss, /\.pg-workbench\.pg-submit-page \{ padding:0; \}/);
  assert.match(submitCss, /\.pg-submit-table-card table \{[^}]*min-width:0/);
  assert.match(submitCss, /\.pg-submit-table-card :is\(td,th\):nth-child\(4\) \{[^}]*width:clamp\(118px,21cqi,168px\)/);
  assert.match(submitCss, /\.pg-submit-table-card :is\(td,th\):nth-child\(5\) \{[^}]*width:clamp\(74px,14cqi,114px\)/);
  assert.match(submitCss, /\.pg-submit-table-card :is\(td,th\):nth-child\(6\) \{[^}]*width:92px/);
  assert.match(submitCss, /\.pg-submit-table-card td:not\(:first-child\) \{[^}]*overflow:hidden/);
  assert.match(submitCss, /\.pg-submit-status \{[^}]*max-width:100%[^}]*overflow:hidden/);
  assert.match(submitCss, /\.pg-submit-status-label \{[^}]*min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap/);
  assert.match(submitCss, /\.pg-submit-relation \{[^}]*max-width:100%; overflow:hidden/);
  assert.match(submitCss, /\.pg-submit-relation > span \{[^}]*min-width:0; overflow:hidden; text-overflow:ellipsis/);
  assert.match(submitCss, /@container pg-submit-table \(max-width:620px\)/);
});

test('[submit-page] history uses concise scores, raw rounded tooltips and non-wrapping association markup', async (t) => {
  const baseUrl = 'https://example.test/api';
  const f = await submitFixture(t, { state: { task: { ...submitTaskState.task, baseUrl },
    receipt: { ok: true, attemptId: 31, baseUrl } } });
  const items = [
    { score: 77.333333, formatted: '77.33' },
    { score: 100, formatted: '100' },
    { score: 0, formatted: '0' },
    { score: undefined, formatted: '—' },
  ].map(({ score, formatted }, index) => ({ ...submitFinal, id: 31 + index,
    baseUrl,
    challengeTitle: 'A long challenge title that must remain readable in a compact table',
    scoringState: { scoreIsFinal: score !== undefined, scoreMax: 100, displayScore: score },
    expectedCompact: formatted }));
  const tree = f.renderElement(f.openScores(), { history: { items } });
  const cells = findAll(tree, (node) => node.props?.className === 'pg-submit-score-cell');
  assert.deepEqual(cells.map((cell) => [text(f.find(cell, (node) => node.type === 'strong')),
    text(f.find(cell, (node) => node.type === 'small')), cell.props.title]), [
    ['77.33', '/ 100', '77.333333 / 100'], ['100', '/ 100', undefined], ['0', '/ 100', undefined], ['—', '', undefined],
  ]);
  assert.equal(f.find(cells[1], (node) => node.type === 'small').props.children[0], '/ 100');
  const relation = f.find(tree, (node) => node.props?.className === 'pg-submit-relation');
  assert.equal(relation.props.title, '本人 · 本对话');
  assert.equal(text(relation), '本人 本对话');
  const challenge = f.find(tree, (node) => node.props?.className === 'pg-history-title');
  assert.equal(f.find(challenge, (node) => node.type === 'strong').props.title, items[0].challengeTitle);
  const badge = f.find(tree, (node) => node.props?.className === 'pg-badge pg-submit-status');
  assert.equal(badge.props['data-tone'], 'scored');
  assert.equal(badge.props['data-shape'], 'square');
  const tableRegion = f.find(tree, (node) => node.props?.className === 'pg-submit-table-scroll');
  assert.equal(tableRegion.props.tabIndex, 0);
  const { submitCss } = await import('../../src/client/tasks/submit-styles.js');
  assert.match(submitCss, /\.pg-submit-relation \{[^}]*white-space:nowrap/);
  assert.match(submitCss, /\.pg-submit-score-cell \{[^}]*white-space:nowrap/);
  assert.match(submitCss, /\.pg-submit-table-card th \{[^}]*background:var\(--pg-inset\)/);
  assert.match(submitCss, /\.pg-submit-status:is\(\[data-tone=scored\][^{]*\{[^}]*var\(--pg-success-soft\)/);
  assert.match(submitCss, /\.pg-submit-challenge span \{[^}]*-webkit-line-clamp:2/);
  assert.match(submitCss, /@container pg-submit-page \(max-width:920px\)/);
  const { css } = await import('../../src/client/shared/styles.js');
  assert.match(css, /--pg-success-soft:light-dark\(/);
  assert.match(css, /--pg-info-soft:light-dark\(/);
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
  // Earlier missing bundle on the same challenge as submitFinal is superseded -> attention = 0
  assert.deepEqual(totals({ items: [submitFinal, submitOlder, { ...submitOlder, id: 19, scoringState: undefined, status: 'failed', bundleNotReceived: true }] }), ['3', '1', '2', '0']);
  // A newer missing bundle after submitFinal remains active -> attention = 1
  assert.deepEqual(totals({ items: [{ ...submitFinal, id: 22, createdAt: '2026-11-26T16:00:01Z', scoringState: undefined, status: 'failed', bundleNotReceived: true }, submitFinal, submitOlder] }), ['3', '2', '2', '1']);
});

test('[S1] active attention criteria unify top totals, left-rail badge, status filter, and muted superseded rows in zh and en', async (t) => {
  const baseA = 'https://play.a.test/api';
  const baseB = 'https://play.b.test/api';
  const missing = (id, challengeId, createdAt, baseUrl = baseA) => ({
    id, challengeId, challengeTitle: `Challenge ${challengeId}`, challengeTitleZh: `赛题 ${challengeId}`,
    baseUrl, createdAt, status: 'failed', bundleNotReceived: true,
  });
  const created = (id, challengeId, createdAt, baseUrl = baseA) => ({
    id, challengeId, challengeTitle: `Challenge ${challengeId}`, challengeTitleZh: `赛题 ${challengeId}`,
    baseUrl, createdAt, status: 'draft', submissionState: 'created',
  });
  const scored = (id, challengeId, createdAt, score = 80, baseUrl = baseA) => ({
    id, challengeId, challengeTitle: `Challenge ${challengeId}`, challengeTitleZh: `赛题 ${challengeId}`,
    baseUrl, createdAt, status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: score, scoreMax: 100 },
  });
  const evaluating = (id, challengeId, createdAt, baseUrl = baseA) => ({
    id, challengeId, challengeTitle: `Challenge ${challengeId}`, challengeTitleZh: `赛题 ${challengeId}`,
    baseUrl, createdAt, status: 'evaluating', scoringState: { state: 'evaluating', scoreIsFinal: false },
  });
  const failed = (id, challengeId, createdAt, baseUrl = baseA) => ({
    id, challengeId, challengeTitle: `Challenge ${challengeId}`, challengeTitleZh: `赛题 ${challengeId}`,
    baseUrl, createdAt, status: 'failed', scoringState: { state: 'failed', scoreIsFinal: false },
  });

  const attentionTotal = (f, tree) => {
    const totals = f.find(tree, (node) => node.props?.className === 'pg-submit-totals');
    return text(findAll(totals, (node) => node.type === 'dd').at(-1));
  };
  const attentionHint = (f, tree) => {
    const totals = f.find(tree, (node) => node.props?.className === 'pg-submit-totals');
    return findAll(totals, (node) => node.props?.['data-hint']).at(-1)?.props['data-hint'];
  };

  for (const [lang, expectedSuperseded, expectedMissing, expectedCreated, expectedNeedOne, expectedNeedTwo] of [
    ['zh', '已有更新提交', '未收到评测包，需重新提交', '已创建，上传未确认', '1 待处理', '2 待处理'],
    ['en', 'Superseded', 'Bundle missing. Submit again.', 'Created. Upload unconfirmed.', '1 need attention', '2 need attention'],
  ]) {
    const f = await submitFixture(t, lang === 'en'
      ? { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } }
      : {});
    const pane = f.openScores();

    // Case 1: #1 missing -> #2 scored: superseded (attention = 0, no left-rail alert, excluded from status=attention, muted row + Superseded note)
    const supersededByScored = [scored(2, 'ch-a', '2026-12-20T02:00:00Z'), missing(1, 'ch-a', '2026-12-20T01:00:00Z')];
    const tree1 = f.renderElement(pane, { history: { items: supersededByScored } });
    assert.equal(attentionTotal(f, tree1), '0', `scored supersedes missing (${lang})`);
    assert.doesNotMatch(attentionHint(f, tree1), /同题后来出分，旧记录仍会计入|even after a later submission scores/, `tooltip updated (${lang})`);
    assert.equal(f.find(tree1, (node) => node.props?.className === 'pg-history-alert'), undefined, `no left-rail alert (${lang})`);
    const row1 = findAll(tree1, (node) => node.type === 'tr').find((tr) => text(tr).includes('#1'));
    const badge1 = f.find(row1, (node) => node.props?.className === 'pg-badge pg-submit-status');
    assert.equal(text(badge1), expectedMissing, `superseded row keeps original label (${lang})`);
    assert.equal(badge1.props['data-tone'], 'muted', `superseded row uses muted tone (${lang})`);
    assert.equal(badge1.props['data-superseded'], 'true');
    assert.equal(text(f.find(row1, (node) => node.props?.className === 'pg-history-superseded')), expectedSuperseded);
    const filtered1 = f.renderElement(pane, { history: { items: supersededByScored }, status: 'attention' });
    assert.equal(findAll(filtered1, (node) => node.props?.className === 'pg-history-item').length, 0, `excluded from status=attention (${lang})`);

    // Case 1b: By-Submission list also renders muted badge + Superseded note for #1
    f.btn(tree1, lang === 'zh' ? '按提交' : 'By submission').props.onClick();
    const bySubTree = f.renderElement(pane, { history: { items: supersededByScored } });
    const subItem1 = findAll(bySubTree, (node) => node.props?.className === 'pg-history-item').find((btn) => text(btn).includes('#1'));
    const subBadge1 = f.find(subItem1, (node) => node.props?.className === 'pg-badge pg-submit-status');
    assert.equal(text(subBadge1), expectedMissing, `By-Submission keeps original label (${lang})`);
    assert.equal(subBadge1.props['data-tone'], 'muted', `By-Submission uses muted tone (${lang})`);
    assert.equal(subBadge1.props['data-superseded'], 'true');
    assert.equal(text(f.find(subItem1, (node) => node.props?.className === 'pg-history-superseded')), expectedSuperseded);
    // Switch back to By-Challenge for subsequent cases
    f.btn(bySubTree, lang === 'zh' ? '按赛题' : 'By challenge').props.onClick();

    // Case 2: #1 missing -> #2 evaluating (platformReceivedBundle, !failed): superseded (attention = 0)
    const supersededByEval = [evaluating(2, 'ch-a', '2026-12-20T02:00:00Z'), missing(1, 'ch-a', '2026-12-20T01:00:00Z')];
    const tree2 = f.renderElement(pane, { history: { items: supersededByEval } });
    assert.equal(attentionTotal(f, tree2), '0', `evaluating supersedes missing (${lang})`);
    assert.equal(f.find(tree2, (node) => node.props?.className === 'pg-history-alert'), undefined);
    assert.equal(findAll(f.renderElement(pane, { history: { items: supersededByEval }, status: 'attention' }), (node) => node.props?.className === 'pg-history-item').length, 0);

    // Case 3: #1 missing -> #2 failed: NOT superseded (attention = 1)
    const notSupersededByFailed = [failed(2, 'ch-a', '2026-12-20T02:00:00Z'), missing(1, 'ch-a', '2026-12-20T01:00:00Z')];
    const tree3 = f.renderElement(pane, { history: { items: notSupersededByFailed } });
    assert.equal(attentionTotal(f, tree3), '1', `failed does not supersede missing (${lang})`);
    assert.equal(text(f.find(tree3, (node) => node.props?.className === 'pg-history-alert')), expectedNeedOne);
    const activeRow1 = findAll(tree3, (node) => node.type === 'tr').find((tr) => text(tr).includes('#1'));
    const activeBadge1 = f.find(activeRow1, (node) => node.props?.className === 'pg-badge pg-submit-status');
    assert.equal(activeBadge1.props['data-tone'], 'warning', `active anomaly keeps warning alert tone (${lang})`);
    assert.equal(activeBadge1.props['data-superseded'], undefined);
    assert.equal(f.find(activeRow1, (node) => node.props?.className === 'pg-history-superseded'), undefined);
    assert.equal(findAll(f.renderElement(pane, { history: { items: notSupersededByFailed }, status: 'attention' }), (node) => node.props?.className === 'pg-history-item').length, 1);

    // Case 4: #2 scored -> #3 missing -> #4 created: #3 and #4 active (attention = 2)
    const postValidAnomalies = [
      created(4, 'ch-a', '2026-12-20T04:00:00Z'),
      missing(3, 'ch-a', '2026-12-20T03:00:00Z'),
      scored(2, 'ch-a', '2026-12-20T02:00:00Z'),
    ];
    const tree4 = f.renderElement(pane, { history: { items: postValidAnomalies } });
    assert.equal(attentionTotal(f, tree4), '2', `post-scored anomalies stay active (${lang})`);
    assert.equal(text(f.find(tree4, (node) => node.props?.className === 'pg-history-alert')), expectedNeedTwo);
    const filtered4 = f.renderElement(pane, { history: { items: postValidAnomalies }, status: 'attention' });
    assert.equal(findAll(filtered4, (node) => node.props?.className === 'pg-history-item').length, 1);
    const row4 = findAll(tree4, (node) => node.type === 'tr').find((tr) => text(tr).includes('#4'));
    const badge4 = f.find(row4, (node) => node.props?.className === 'pg-badge pg-submit-status');
    assert.equal(text(badge4), expectedCreated);
    assert.equal(badge4.props['data-tone'], 'warning');

    // Case 5: Cross-challenge and cross-baseUrl isolation
    const crossChallenge = [scored(2, 'ch-b', '2026-12-20T02:00:00Z'), missing(1, 'ch-a', '2026-12-20T01:00:00Z')];
    const tree5 = f.renderElement(pane, { history: { items: crossChallenge } });
    assert.equal(attentionTotal(f, tree5), '1', `other challenge never supersedes (${lang})`);
    const crossBase = [scored(2, 'ch-a', '2026-12-20T02:00:00Z', 80, baseB), missing(1, 'ch-a', '2026-12-20T01:00:00Z', baseA)];
    const tree6 = f.renderElement(pane, { history: { items: crossBase } });
    assert.equal(attentionTotal(f, tree6), '1', `other baseUrl never supersedes (${lang})`);
  }
});

test('[B20] an empty task list initially opens scores but keeps every explicit task destination', async (t) => {
  const f = await submitFixture(t);
  const empty = { taskSessions: [], archivedTasks: [], selected: undefined, byId: {}, projections: {} };
  const tabs = (tree) => findAll(tree, (node) => node.type === 'button' && node.props['aria-pressed'] !== undefined
    && /^(参赛任务|提交记录与评分)/.test(text(node).replace(/\s+/g, '')));
  let tree = f.renderElement(f.page, empty);
  assert.ok(f.component(tree, 'ScoringPane'));
  assert.deepEqual(tabs(tree).map((node) => node.props['aria-pressed']), [false, true]);

  f.find(tree, (node) => node.type === 'button' && text(node).replace(/\s+/g, '') === '参赛任务0').props.onClick();
  tree = f.renderElement(f.page, empty);
  assert.equal(f.component(tree, 'ScoringPane'), undefined);
  assert.match(text(tree), /暂无参赛任务/);
  assert.deepEqual(tabs(tree).map((node) => node.props['aria-pressed']), [true, false]);
  assert.ok(f.component(f.renderElement(f.page, { ...empty, taskSessions: [f.session], byId: { [f.session.id]: f.session },
    projections: { [f.session.id]: { state: 'ready', values: f.session.projectionValues } } }), 'ScoringPane') === undefined,
  'a manual task choice remains selected after a task appears');

  const populated = f.renderElement(f.page, {});
  assert.ok(f.component(populated, 'ScoringPane') === undefined);
  f.unmount(f.page.type);
  const archived = f.renderElement(f.page, { taskSessions: [], archivedTasks: [f.session] });
  assert.equal(f.component(archived, 'ScoringPane'), undefined);
  f.unmount(f.page.type);
  const destination = f.renderElement(f.page, { ...empty, destination: { challengeId: 'fixture' }, resolution: { kind: 'bound' } });
  assert.equal(f.component(destination, 'ScoringPane'), undefined);
  assert.ok(f.component(destination, 'TaskRail'));
});

test('[submit-page] compares two explicit final scores and omits dimensions without a scorecard', async (t) => {
  const f = await submitFixture(t);
  const pane = f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder] },
    compare: [JSON.stringify(['fixture', 21, null]), JSON.stringify(['fixture', 20, null])] });
  const scorecard = f.renderElement(f.component(pane, 'Scorecard'));
  assert.match(text(scorecard), /总分\s+\+8\.5/);
  assert.equal(findAll(scorecard, (node) => node.props?.className === 'pg-submit-dimensions').length, 0);
});

test('[B21] the close control dismisses the scorecard drawer or pane and a row restores it', async (t) => {
  const f = await submitFixture(t);
  const pane = f.openScores();
  let selectedCalls = 0;
  const render = (overrides = {}) => f.renderElement(pane, { history: { items: [submitFinal, submitOlder] }, onSelectSubmission: () => { selectedCalls += 1; }, ...overrides });
  const grid = (tree) => f.find(tree, (node) => node.props?.className === 'pg-submit-scoring-grid');
  const close = (tree) => f.find(tree, (node) => node.type === 'button' && node.props['aria-label'] === '关闭评分详情');
  let tree = render();
  let score = f.renderElement(f.component(tree, 'Scorecard'));
  assert.equal(close(score).props['aria-label'], '关闭评分详情');
  assert.equal(grid(tree).props['data-score-dismissed'], false);
  // In By-challenge mode, closing dismisses the slide-over Scorecard drawer while keeping the trail visible.
  close(score).props.onClick();
  assert.equal(selectedCalls, 1, 'closing consumes an explicit destination via onSelectSubmission');
  tree = render({ picked: null });
  assert.equal(f.component(tree, 'Scorecard'), undefined);
  assert.equal(close(tree), undefined);
  // Clicking a submission table row restores the Scorecard drawer.
  f.find(tree, (node) => node.type === 'tr' && text(node).includes('#20')).props.onClick({ target: { closest: () => null } });
  tree = render({ picked: submitOlder });
  assert.equal(f.component(tree, 'Scorecard').props.row.attempt.id, 20);
  // In By-submission mode, closing expands the list (data-score-dismissed=true) and a filter/account change restores Scorecard.
  f.btn(tree, '按提交').props.onClick();
  tree = render({ picked: submitOlder });
  close(f.renderElement(f.component(tree, 'Scorecard'))).props.onClick();
  tree = render({ picked: null });
  assert.equal(f.component(tree, 'Scorecard'), undefined);
  assert.equal(grid(tree).props['data-score-dismissed'], true);

  tree = render({ picked: null, challenge: 'fixture' });
  assert.equal(f.component(tree, 'Scorecard').props.row.attempt.id, 21);
  assert.equal(grid(tree).props['data-score-dismissed'], false);
  close(f.renderElement(f.component(tree, 'Scorecard'))).props.onClick();
  assert.equal(f.component(render({ account: 'another-account' }), 'Scorecard').props.row.attempt.id, 21,
    'a new account restores the default selection');

  const en = await submitFixture(t, { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } });
  const english = en.renderElement(en.component(en.renderElement(en.openScores(), { history: { items: [submitFinal] } }), 'Scorecard'));
  assert.equal(en.find(english, (node) => node.type === 'button' && node.props['aria-label'] === 'Close scorecard').props.title, 'Close scorecard');
  const { submitCss } = await import('../../src/client/tasks/submit-styles.js');
  assert.match(submitCss, /\.pg-submit-scoring-grid\[data-score-dismissed=true\] \{ grid-template-columns:minmax\(0,1fr\); \}/);
  assert.match(submitCss, /\.pg-workbench\.pg-submit-page \{ padding-bottom:32px; scroll-padding-bottom:32px; \}/);
  assert.match(submitCss, /\.pg-submit-scoring \{[^}]*padding:[^}]*72px[^}]*scroll-padding-bottom:32px/);
});

test('[B21] dimension rows wrap cleanly, use 2-decimal precision with raw tooltips, and show a SOTA progress bar', async (t) => {
  const f = await submitFixture(t);
  const score = 61.666667;
  const attempt = { ...submitFinal, scoringState: { ...submitFinal.scoringState, displayScore: score, scoreMax: 100 },
    scorecard: JSON.stringify({ dimensions: { harbor_replay_executed: 0.61666667, harbor_score: 61.666667 } }) };
  const extractedCard = f.component(f.renderElement(f.openScores(), { history: { items: [attempt] },
    query: async (input) => input.action === 'challenge_leaderboard' ? { ok: true, challengeId: 'fixture', sampleCount: 10, topScore: 100 } : attempt }), 'Scorecard');
  const card = await f.mount({ ...extractedCard, props: { ...extractedCard.props, externalBoard: undefined } });
  const total = f.find(card, (node) => node.props?.className === 'pg-score-total');
  assert.equal(text(total), '61.67 / 100');
  assert.equal(f.find(total, (node) => node.type === 'strong').props.title, '61.666667 / 100');
  const sotaTrack = f.find(card, (node) => node.props?.className === 'pg-score-sota-track');
  assert.ok(sotaTrack, 'renders visual SOTA gap track');
  assert.ok(f.find(sotaTrack, (node) => node.props?.className === 'pg-score-sota-fill'));
  assert.ok(f.find(sotaTrack, (node) => node.props?.className === 'pg-score-sota-marker'));
  const dimensions = f.find(card, (node) => node.props?.className === 'pg-submit-dimensions');
  assert.deepEqual(findAll(dimensions, (node) => node.type === 'li').map((row) => text(row).trim()),
    ['harbor_replay_executed 0.62', 'harbor_score 61.67']);
  assert.deepEqual(findAll(dimensions, (node) => node.type === 'strong').map((node) => node.props.title),
    ['0.61666667', '61.666667']);
  assert.equal(findAll(dimensions, (node) => node.props?.role === 'progressbar').length, 1);

  const exact = { ...attempt, scoringState: { ...attempt.scoringState, displayScore: 84, scoreMax: 100 },
    scorecard: JSON.stringify({ dimensions: { tiny_ratio: 0.000012 } }) };
  const clean = await f.mount(f.component(f.renderElement(f.openScores(), { history: { items: [exact] }, query: async () => exact }), 'Scorecard'));
  assert.equal(text(f.find(clean, (node) => node.props?.className === 'pg-score-total')), '84 / 100');
  assert.equal(f.find(f.find(clean, (node) => node.props?.className === 'pg-score-total'), (node) => node.type === 'strong').props.title, undefined);
  assert.equal(text(f.find(f.find(clean, (node) => node.props?.className === 'pg-submit-dimensions'), (node) => node.type === 'strong')),
    '0.000012');
  const overMax = { ...attempt, scoringState: { ...attempt.scoringState, displayScore: 100.000001, scoreMax: 100 } };
  const overCard = await f.mount(f.component(f.renderElement(f.openScores(), { history: { items: [overMax] }, query: async () => overMax }), 'Scorecard'));
  assert.equal(text(f.find(overCard, (node) => node.props?.className === 'pg-score-total')), '100');
  assert.equal(f.find(f.find(overCard, (node) => node.props?.className === 'pg-score-total'), (node) => node.type === 'strong').props.title, '100.000001');
  const { submitCss } = await import('../../src/client/tasks/submit-styles.js');
  assert.match(submitCss, /\.pg-score-heading \{ display:flex; flex-wrap:nowrap;/);
  assert.match(submitCss, /\.pg-submit-dimensions li \{[^}]*grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(submitCss, /\.pg-submit-dimensions li > span \{ overflow-wrap:break-word;/);
  assert.match(submitCss, /\.pg-score-bar-track \{ grid-column:1 \/ -1; height:7px;/);
  assert.match(submitCss, /\.pg-score-sota-track \{[^}]*height:7px;/);
  assert.match(submitCss, /\.pg-submit-dimensions strong \{[^}]*white-space:nowrap;[^}]*font-variant-numeric:tabular-nums/);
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

test('[submit-page] the scorecard renders next-round optimization by default and keeps persisted validation history in a read-only disclosure', async (t) => {
  const f = await submitFixture(t, { account: 'account-a' });
  const inspectCalls = [];
  const requests = [];
  const handoffCalls = [];
  const history = f.renderElement(f.openScores(), { history: { items: [submitFinal] } });
  const score = f.component(history, 'Scorecard');
  const row = { ...score.props.row, session: f.session };
  const handoff = {
    direct: { workspaceId: 'ws-1', workspaceName: 'Workspace A', sessionId: 'ctrl-1', controllerCount: 1 },
    start: (payload, options) => handoffCalls.push({ payload, options }),
  };
  const flow = {
    enabled: true,
    entries: [],
    inspect: async () => { inspectCalls.push(true); return { kind: 'blocked', code: 'controller_unavailable' }; },
    update: async (input) => { requests.push(input); return { kind: 'ready' }; },
  };
  const emptyTree = f.renderElement(score, { row, validationFlow: flow, handoff });
  assert.equal(f.component(emptyTree, 'ValidationPanel'), undefined, 'no legacy ValidationPanel without persisted history');
  assert.equal(inspectCalls.length, 0, 'does not trigger legacy inspect() RPC');
  const optCard = f.renderElement(f.component(emptyTree, 'ScoreOptimizationCard'));
  assert.match(text(optCard), /下一轮提分闭环/);
  f.btn(optCard, '一键派发主控提分').props.onClick();
  assert.equal(handoffCalls.length, 1);
  assert.equal(handoffCalls[0].payload.optimization.attemptId, 21);

  const plan = { id: 'plan-21', attemptId: 21, challengeId: 'fixture', status: 'plan_ready',
    plan: { summary: 'Reproduce one example', steps: ['Run the example'] } };
  flow.entries = [{ ...plan, id: 'unrelated', attemptId: 20 }, plan];
  const withHistory = f.renderElement(score, { row, validationFlow: flow, handoff });
  const disclosure = f.find(withHistory, (node) => node.type === 'details' && node.props?.className?.includes('pg-score-legacy-validation'));
  assert.ok(disclosure, 'persisted validation record renders in collapsible disclosure');
  assert.match(text(f.find(disclosure, (node) => node.type === 'summary')), /历史验证记录/);
  const panel = f.component(disclosure, 'ValidationPanel');
  assert.equal(panel.props.entry, plan);
  assert.equal(panel.props.readOnly, true);
  const entryView = f.renderElement(f.component(f.renderElement(panel), 'ValidationEntry'));
  const planView = f.renderElement(f.component(entryView, 'ValidationPlan'));
  assert.equal(f.btn(planView, '确认并派工'), undefined, 'historical record is read-only on Scorecard');
  assert.equal(requests.length, 0);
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
  assert.equal(findAll(dimensions, (node) => node.props?.role === 'progressbar').length, 2);
  assert.doesNotMatch(text(dimensions), /note/);
});

test('[scores] the full drawer shows every dimension while the compact tool card shows eight', async (t) => {
  const f = await submitFixture(t);
  const metrics = Array.from({ length: 10 }, (_, i) => ({ label: `metric_${i + 1}`, score: i + 1 }));
  const attempt = { ...submitFinal, scorecard: JSON.stringify(Object.fromEntries(metrics.map(({ label, score }) => [label, score]))) };
  const view = f.renderElement(f.openScores(), { history: { items: [submitFinal] }, query: async () => attempt });
  const drawer = await f.mount(f.component(view, 'Scorecard'));
  const dimensions = f.find(drawer, (node) => node.props?.className === 'pg-submit-dimensions');
  assert.deepEqual(findAll(dimensions, (node) => node.type === 'li').map((row) => text(row).trim()), metrics.map(({ label, score }) => `${label} ${score}`));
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
    assert.match(text(card), /63\.33 \/ 150/);
    assert.equal(f.find(f.find(card, (node) => node.props?.className === 'pg-score-total'), (node) => node.type === 'strong').props.title, '63.3333 / 150');
    assert.match(text(snapshot), /63\.3333 \/ 150/);
    for (const tree of [card, snapshot]) {
      if (truncated) assert.doesNotMatch(text(tree), /可执行性|包装完整性|轨迹质量|custom/);
      else assert.match(text(tree), /可执行性\s+0\.5.*包装完整性\s+0\.83.*轨迹质量\s+1.*custom\s+17/);
    }
  }
  for (const [displayScore, scoreMax, scoreIsFinal, expectedCard, expectedTool] of [
    [63.3333, undefined, true, '63.33', '63.3333'], [103, 100, true, '103', '103'], [0, true, true, '0', '0'],
    [12, 150, false, '12 / 150', '12 / 150'], [12, -1, false, '12', '12'],
  ]) {
    const item = normalizeAttempt({ id: 1, challengeId: 'fixture', scoringState: { state: scoreIsFinal ? 'final' : 'provisional',
      scoreIsFinal, displayScore, scoreMax } });
    const view = f.renderElement(pane, { history: { items: [item] } });
    const card = f.renderElement(f.component(view, 'Scorecard'));
    assert.equal(text(f.find(card, (node) => node.type === 'strong')), expectedCard);
    const snapshot = f.render(tool, { phase: 'result', toolName: 'playground_get_attempt', block: { meta: presentationMeta({}, { ok: true, ...item }) } });
    assert.equal(text(f.find(snapshot, (node) => node.props?.className === 'pg-score')),
      (scoreIsFinal ? '最终分数: ' : '参考分（未确认最终）: ') + expectedTool);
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

  const refreshBtn = (tree) => f.find(tree, (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果');
  const refresh = async () => {
    const read = refreshBtn(view.update()).props.onClick();
    assert.equal(refreshBtn(view.update()).props.disabled, true);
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
  const pending = f.find(render('A'), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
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
      if (input.action === 'challenge_leaderboard') {
        assert.equal(input.expectedAccountId, undefined);
        return { ok: true, challengeId: input.challengeId, sota: null, sampleCount: 0 };
      }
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

    const pending = f.find(view.update(), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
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
  const header = (tree) => text(f.find(tree, (node) => node.props?.className === 'pg-score-hero'));
  const refresh = () => f.find(draw(), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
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
  assert.match(text(draw()), /Earlier scoring feedback/, 'preserves previous detail while refreshing the same scope');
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
  const manual = f.find(view.update(card(evaluating).props), (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果').props.onClick();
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

async function publicScorecard(t, { attempt = submitFinal, board = { ok: true, baseUrl: attempt.baseUrl, challengeId: attempt.challengeId, topScore: 94.5, sampleCount: 20 }, query, browser } = {}) {
  const calls = [];
  const f = await submitFixture(t, { browser, query: async (input, signal) => {
    calls.push([input, signal]);
    if (query) return query(input, signal);
    return input.action === 'attempt' ? attempt : board;
  } });
  const pane = f.renderElement(f.openScores(), { history: { items: [attempt] } });
  const extracted = f.component(pane, 'Scorecard');
  const element = { ...extracted, props: { ...extracted.props, onShare: undefined, externalBoard: undefined } };
  const view = renderWithEffects(f, element);
  t.after(() => view.unmount());
  view.update({});
  await settle();
  return { f, element, view, calls, tree: () => view.update({}) };
}

test('[scorecard] anchors a final score to the public best without claiming a ranking', async (t) => {
  const page = await publicScorecard(t, { attempt: { ...submitFinal, scoringState: { scoreIsFinal: true, displayScore: 82 } } });
  assert.match(text(page.tree()).replace(/\s+/g, ' '), /公开榜最高 94\.5 · 距榜首差 12\.5/);
  assert.equal(page.calls.filter(([input]) => input.action === 'challenge_leaderboard').length, 1);
  assert.doesNotMatch(text(page.tree()), /排名|百分位|前 10%|p90/i);
});

test('[scorecard] preserves a small positive gap instead of rounding it to zero', async (t) => {
  const page = await publicScorecard(t, { attempt: { ...submitFinal, scoringState: { scoreIsFinal: true, displayScore: 0.5 } },
    board: { ok: true, challengeId: 'fixture', topScore: 0.5001, sampleCount: 1 } });
  assert.match(text(page.tree()), /距榜首差 0\.0001/);
  assert.doesNotMatch(text(page.tree()), /已追平/);
});

for (const score of [94.5, 95, 0]) {
  test(`[scorecard] reports matching or exceeding the public best, including zero (${score})`, async (t) => {
    const page = await publicScorecard(t, { attempt: { ...submitFinal, scoringState: { scoreIsFinal: true, displayScore: score } },
      board: { ok: true, challengeId: 'fixture', topScore: score === 0 ? 0 : 94.5, sampleCount: 1 } });
    assert.match(text(page.tree()), /已追平\/领先公开榜最高分/);
    assert.doesNotMatch(text(page.tree()), /距榜首差/);
  });
}

function shareTrigger(f, root, language = 'zh') {
  const label = language === 'zh' ? '分享战绩' : 'Share result';
  return f.find(root, (node) => node.type === 'button' && node.props?.['data-action'] === 'share-result' && node.props?.['aria-label'] === label);
}

function openSummaryShare(t, page, language = 'zh') {
  const trigger = shareTrigger(page.f, page.tree(), language);
  assert.ok(trigger, 'Scorecard header exposes Share result icon trigger');
  trigger.props.onClick();
  const modalEl = page.f.component(page.tree(), 'ShareCardModal');
  assert.ok(modalEl, 'clicking Share result opens ShareCardModal');
  const modal = renderWithEffects(page.f, modalEl);
  t.after(() => modal.unmount());
  return {
    modal,
    tree: () => modal.update(page.f.component(page.tree(), 'ShareCardModal')?.props || modalEl.props),
  };
}

for (const [name, board] of [['hidden', { ok: true, unavailable: true }], ['empty', { ok: true, challengeId: 'fixture', topScore: 0, sampleCount: 0 }],
  ['other challenge', { ok: true, challengeId: 'other', topScore: 99, sampleCount: 20 }], ['failed', { ok: false }]]) {
  test(`[scorecard] omits the benchmark for a ${name} public board`, async (t) => {
    const page = await publicScorecard(t, { board });
    assert.doesNotMatch(text(page.tree()), /公开榜最高|距榜首差/);
    assert.ok(shareTrigger(page.f, page.tree(), 'zh'));
  });
}

test('[scorecard] does not query or share provisional and hidden scores', async (t) => {
  const attempt = { ...submitFinal, scoringState: { state: 'provisional', scoreIsFinal: false, provisionalScore: 82 } };
  const page = await publicScorecard(t, { attempt });
  assert.equal(page.calls.some(([input]) => input.action === 'challenge_leaderboard'), false);
  assert.equal(shareTrigger(page.f, page.tree(), 'zh'), undefined);
  assert.doesNotMatch(text(page.tree()), /公开榜最高|距榜首差/);
});

test('[scorecard] excludes a public benchmark from a different platform', async (t) => {
  const baseUrl = 'https://platform.example.test/api';
  const page = await publicScorecard(t, { attempt: { ...submitFinal, baseUrl },
    board: { ok: true, baseUrl: 'https://other.example.test/api', challengeId: 'fixture', topScore: 99, sampleCount: 20 } });
  assert.deepEqual(page.calls.filter(([input]) => input.action === 'challenge_leaderboard').map(([input]) => input),
    [{ action: 'challenge_leaderboard', challengeId: 'fixture', baseUrl }]);
  assert.doesNotMatch(text(page.tree()), /公开榜最高|距榜首差/);
});

test('[scorecard] copies a plain-text public result, excluding credentials, identity and local paths', async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => copied.push(value) } } });
  const attempt = { ...submitFinal, baseUrl: 'https://viewer:synthetic-url-secret@example.test/api?token=synthetic-query-secret#private',
    modelTag: 'model-v1', harness: 'dsh-v2', authorName: 'private@example.test', authorId: 'private-account-id',
    token: 'synthetic-token-secret', accountId: 'private-account-id', cwd: '/private/workspace', outputs_path: 'C:\\private\\bundle.zip',
    scorecard: JSON.stringify({ private: 'Bearer synthetic-scorecard-secret', path: '/private/run' }) };
  const page = await publicScorecard(t, { attempt });
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  assert.deepEqual(copied, ['【Bohrium Playground 战绩】\n赛题：Test challenge\n最终得分：71.5（距公开榜首差 23）\n提交编号：#21\n模型 / Harness：model-v1 · dsh-v2\n赛题链接：https://example.test/challenge/fixture']);
  assert.doesNotMatch(copied[0], /synthetic-|private|Bearer|author|account|token|@|[A-Z]:\\|\/private\//i);
  assert.doesNotMatch(copied[0], /^(?:#{1,6}\s|-\s)|\*\*|`/m);
  const tree = share.tree();
  assert.equal(page.f.btn(tree, '✓ 已复制').props['data-copied'], 'true');
  const status = page.f.find(tree, (node) => node.props?.role === 'status');
  assert.equal(status.props.className, 'pg-sr-only');
  assert.equal(text(status), '已复制战绩摘要');
  assert.equal(page.f.find(tree, (node) => node.type === 'p' && /已复制战绩摘要/.test(text(node))), undefined);
});

for (const harness of ['/harness', './local/harness', '~/local/harness'].flatMap((path) => [path, `**${path}**`, `[${path}](#runner)`, '`' + path + '`', `_${path}_`])) {
  test(`[scorecard] omits a harness tag that names a local path (${harness})`, async (t) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
    let copied;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => { copied = value; } } } });
    const page = await publicScorecard(t, { attempt: { ...submitFinal, harness } });
    const share = openSummaryShare(t, page);
    await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
    assert.doesNotMatch(copied, /模型 \/ Harness|local|\/harness/);
  });
}

for (const mode of ['unavailable', 'denied']) {
  test(`[scorecard] offers a selectable read-only summary when the clipboard is ${mode}`, async (t) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: mode === 'unavailable' ? undefined
      : { clipboard: { writeText: async () => { throw Error('Denied'); } } } });
    const page = await publicScorecard(t, { board: { ok: true, unavailable: true } });
    const share = openSummaryShare(t, page);
    await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
    const preview = page.f.find(share.tree(), (node) => node.type === 'textarea');
    assert.equal(preview.props.readOnly, true);
    assert.equal(preview.props['aria-label'], '战绩摘要');
    assert.match(preview.props.value, /最终得分：71\.5\n提交编号：#21/);
    assert.doesNotMatch(preview.props.value, /公开榜|undefined|null/);
    assert.doesNotMatch(preview.props.value, /^(?:#{1,6}\s|-\s)|\*\*|`/m);
    assert.equal(page.f.btn(share.tree(), '复制文字摘要').props['data-copied'], undefined);
    assert.match(text(share.tree()), /请选中文本手动复制/);
  });
}

test('[scorecard] shares English public labels and redacts unsafe title and optional tags', async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
  let copied;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => { copied = value; } } } });
  const page = await publicScorecard(t, { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } },
    attempt: { ...submitFinal, challengeTitle: '## **Challenge** [example](file:///private/run) Bearer synthetic-title-secret private@example.test', modelTag: '**Bearer synthetic-tag-secret**', harness: 'C:\\private\\harness' } });
  assert.match(text(page.tree()).replace(/\s+/g, ' '), /Top public score 94\.5 · 23 behind top/);
  const share = openSummaryShare(t, page, 'en');
  await page.f.btn(share.tree(), 'Copy text summary').props.onClick();
  assert.match(copied, /^Bohrium Playground result\nChallenge: /);
  assert.match(copied, /Final score: 71\.5/);
  assert.match(copied, /\(23 behind the top public score\)/);
  assert.match(copied, /Attempt: #21/);
  assert.doesNotMatch(copied, /synthetic-(?:tag|title)-secret|private@example\.test|C:\\|\/private\/|Model \/ Harness/);
  assert.match(copied, /Challenge: Challenge example/);
  assert.doesNotMatch(copied, /^(?:#{1,6}\s|-\s)|\*\*|`|\\[\[\]]/m);
  assert.equal(page.f.btn(share.tree(), '✓ Copied').props['data-copied'], 'true');
  assert.equal(text(page.f.find(share.tree(), (node) => node.props?.role === 'status')), 'Result summary copied');
});

function mockClipboard(t, writeText) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator; });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText } } });
}

for (const language of ['zh', 'en']) {
  test(`[scorecard] shares readable ${language} titles and tags without Markdown syntax`, async (t) => {
    let copied;
    mockClipboard(t, async (value) => { copied = value; });
    const page = await publicScorecard(t, {
      browser: { localStorage: { getItem: (key) => key.endsWith('language') ? language : null } },
      attempt: { ...submitFinal,
        challengeTitle: '## [**Readable**](#overview) `score` _details_ ~~draft~~ ##\n> - Useful result\nFollow-up\n===',
        modelTag: '**model_v1_build_2**', harness: '[Harness](#runner) `dsh-v2`' },
      board: { ok: true, unavailable: true },
    });
    const share = openSummaryShare(t, page, language);
    await page.f.btn(share.tree(), language === 'zh' ? '复制文字摘要' : 'Copy text summary').props.onClick();
    const lines = copied.split('\n');
    assert.equal(lines[1], `${language === 'zh' ? '赛题：' : 'Challenge: '}Readable score details draft Useful result Follow-up`);
    assert.equal(lines[4], `${language === 'zh' ? '模型 / Harness：' : 'Model / Harness: '}model_v1_build_2 · Harness dsh-v2`);
    assert.match(lines[5], language === 'zh' ? /^赛题链接：https?:\/\// : /^Challenge link: https?:\/\//);
    assert.ok(lines[5].endsWith(`/challenge/${submitFinal.challengeId}`));
    assert.doesNotMatch(copied, /\[[^\]]*\]\(|\*|`|~~|(?:^|\n)\s*(?:#{1,6}\s|[-+>]\s|===)/);
  });
}

test('[scorecard] falls back when formatting has no readable title or tag text', async (t) => {
  let copied;
  mockClipboard(t, async (value) => { copied = value; });
  const page = await publicScorecard(t, {
    attempt: { ...submitFinal, challengeTitle: '### **``**', modelTag: '**``**', harness: '~~~~' },
    board: { ok: true, unavailable: true },
  });
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  assert.match(copied, /\n赛题：Playground 赛题\n/);
  assert.doesNotMatch(copied, /模型 \/ Harness|\*|`|~~/);
  assert.ok(copied.split('\n').at(-1).endsWith(`/challenge/${submitFinal.challengeId}`));
});

for (const challengeId of [undefined, null, '', 'invalid challenge id']) {
  test(`[scorecard] omits the optional public link for challenge ID ${JSON.stringify(challengeId)}`, async (t) => {
    let copied;
    mockClipboard(t, async (value) => { copied = value; });
    const page = await publicScorecard(t, {
      attempt: { ...submitFinal, challengeId, challengeTitle: '**Readable**' },
      board: { ok: true, unavailable: true },
    });
    const share = openSummaryShare(t, page);
    await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
    assert.equal(copied, '【Bohrium Playground 战绩】\n赛题：Readable\n最终得分：71.5\n提交编号：#21');
  });
}

function copyClock(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const schedule = globalThis.setTimeout;
  const callbacks = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    const run = t.mock.fn(callback);
    if (delay === 2500) callbacks.push(run);
    return schedule(run, delay, ...args);
  });
  return { callbacks, tick: (ms) => t.mock.timers.tick(ms) };
}

for (const language of ['zh', 'en']) {
  for (const [score, topScore, gap] of [[94.5, 94.5], [95, 94.5], [0, 0], [0.5, 0.5001, '0.0001']]) {
    test(`[scorecard] shares the ${language} public-best comparison for score ${score}`, async (t) => {
      let copied;
      mockClipboard(t, async (value) => { copied = value; });
      const page = await publicScorecard(t, {
        browser: { localStorage: { getItem: (key) => key.endsWith('language') ? language : null } },
        attempt: { ...submitFinal, scoringState: { scoreIsFinal: true, displayScore: score } },
        board: { ok: true, challengeId: submitFinal.challengeId, topScore, sampleCount: 1 },
      });
      const share = openSummaryShare(t, page, language);
      await page.f.btn(share.tree(), language === 'zh' ? '复制文字摘要' : 'Copy text summary').props.onClick();
      if (gap) assert.ok(copied.includes(language === 'zh' ? `（距公开榜首差 ${gap}）` : ` (${gap} behind the top public score)`));
      else {
        assert.match(copied, language === 'zh' ? /（已追平或领先公开榜最高分）/ : /\(Matched or exceeded the top public score\)/);
        assert.doesNotMatch(copied, /距公开榜首差|behind the top public score/);
      }
      assert.doesNotMatch(copied, /^(?:#{1,6}\s|-\s)|\*\*|`|undefined|null/m);
    });
  }
}

test('[scorecard] omits an unavailable benchmark and invalid public link while retaining a title fallback', async (t) => {
  let copied;
  mockClipboard(t, async (value) => { copied = value; });
  const page = await publicScorecard(t, {
    attempt: { ...submitFinal, challengeTitle: undefined, challengeId: 'invalid challenge id' },
    board: { ok: true, unavailable: true },
  });
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  assert.equal(copied, '【Bohrium Playground 战绩】\n赛题：Playground 赛题\n最终得分：71.5\n提交编号：#21');
});

test('[scorecard] resets the copied label and hidden announcement after 2500ms', async (t) => {
  const clock = copyClock(t);
  mockClipboard(t, async () => {});
  const page = await publicScorecard(t);
  const share = openSummaryShare(t, page);
  const status = () => page.f.find(share.tree(), (node) => node.props?.role === 'status');
  assert.equal(status().props.className, 'pg-sr-only');
  assert.equal(text(status()), '');
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  const copied = page.f.btn(share.tree(), '✓ 已复制');
  assert.equal(copied.props['data-copied'], 'true');
  assert.equal(copied.props['data-copy-label'], '复制文字摘要');
  clock.tick(2499);
  assert.ok(page.f.btn(share.tree(), '✓ 已复制'));
  assert.equal(text(status()), '已复制战绩摘要');
  clock.tick(1);
  assert.equal(page.f.btn(share.tree(), '复制文字摘要').props['data-copied'], undefined);
  assert.equal(text(status()), '');
});

test('[scorecard] restarts the copied-label timeout on repeated copy', async (t) => {
  const clock = copyClock(t);
  const writeText = t.mock.fn(async () => {});
  mockClipboard(t, writeText);
  const page = await publicScorecard(t);
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  clock.tick(2000);
  await page.f.btn(share.tree(), '✓ 已复制').props.onClick();
  clock.tick(500);
  assert.ok(page.f.btn(share.tree(), '✓ 已复制'));
  clock.tick(1999);
  assert.ok(page.f.btn(share.tree(), '✓ 已复制'));
  clock.tick(1);
  assert.ok(page.f.btn(share.tree(), '复制文字摘要'));
  assert.equal(writeText.mock.callCount(), 2);
  assert.equal(clock.callbacks.length, 2);
  assert.equal(clock.callbacks[0].mock.callCount(), 0, 'the first reset timer was cancelled');
  assert.equal(clock.callbacks[1].mock.callCount(), 1);
});

for (const change of ['attempt', 'account', 'inactive']) {
  test(`[scorecard] clears copied feedback and its timer after a ${change} scope change`, async (t) => {
    const clock = copyClock(t);
    const writeText = t.mock.fn(async () => {});
    mockClipboard(t, writeText);
    const page = await publicScorecard(t);
    const share = openSummaryShare(t, page);
    const oldCopy = page.f.btn(share.tree(), '复制文字摘要').props.onClick;
    await oldCopy();
    const props = change === 'attempt' ? { row: { ...page.element.props.row, attempt: submitOlder, observation: 'older' } }
      : change === 'account' ? { account: 'another-reader' } : { active: false };
    page.view.update(props);
    await settle();
    const tree = page.view.update(props);
    assert.equal(page.f.component(tree, 'ShareCardModal'), undefined, 'scope change closes ShareCardModal');
    share.modal.unmount();
    const writes = page.f.stateWrites.length;
    clock.tick(3000);
    await oldCopy();
    assert.equal(clock.callbacks[0].mock.callCount(), 0, 'the previous scope released its reset timer');
    assert.equal(page.f.stateWrites.length, writes);
    assert.equal(writeText.mock.callCount(), 1);
  });
}

test('[scorecard] releases the copied-label timer on unmount', async (t) => {
  const clock = copyClock(t);
  mockClipboard(t, async () => {});
  const page = await publicScorecard(t);
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  share.modal.unmount();
  const writes = page.f.stateWrites.length;
  clock.tick(3000);
  assert.equal(clock.callbacks[0].mock.callCount(), 0, 'unmount cancelled the reset timer');
  assert.equal(page.f.stateWrites.length, writes);
});

test('[scorecard] keeps the manual-copy fallback if a repeated copy is denied', async (t) => {
  const clock = copyClock(t);
  let denied = false;
  mockClipboard(t, async () => { if (denied) throw Error('Denied'); });
  const page = await publicScorecard(t);
  const share = openSummaryShare(t, page);
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  denied = true;
  await page.f.btn(share.tree(), '✓ 已复制').props.onClick();
  clock.tick(3000);
  assert.equal(clock.callbacks[0].mock.callCount(), 0);
  assert.ok(page.f.btn(share.tree(), '复制文字摘要'));
  assert.match(text(share.tree()), /请选中文本手动复制/);
  assert.equal(page.f.find(share.tree(), (node) => node.type === 'textarea').props.readOnly, true);
});

for (const change of ['scope change', 'unmount']) {
  for (const outcome of ['success', 'denial']) {
    test(`[scorecard] ignores clipboard ${outcome} arriving after ${change}`, async (t) => {
      const clock = copyClock(t);
      const pending = deferred();
      mockClipboard(t, () => pending.promise);
      const page = await publicScorecard(t);
      const share = openSummaryShare(t, page);
      const copying = page.f.btn(share.tree(), '复制文字摘要').props.onClick();
      if (change === 'unmount') {
        share.modal.unmount();
        page.view.unmount();
      } else {
        page.view.update({ account: 'another-reader' });
        await settle();
        share.modal.unmount();
      }
      const writes = page.f.stateWrites.length;
      if (outcome === 'success') pending.resolve();
      else pending.reject(Error('Denied'));
      await copying;
      clock.tick(3000);
      assert.equal(clock.callbacks.length, 0);
      assert.equal(page.f.stateWrites.length, writes);
      if (change === 'scope change') {
        const tree = page.view.update({ account: 'another-reader' });
        assert.ok(shareTrigger(page.f, tree, 'zh'));
        assert.equal(page.f.component(tree, 'ShareCardModal'), undefined);
      }
    });
  }
}

test('[scorecard] lets the latest repeated copy own feedback when clipboard replies arrive out of order', async (t) => {
  const clock = copyClock(t);
  const first = deferred(), latest = deferred();
  const replies = [first, latest];
  mockClipboard(t, () => replies.shift().promise);
  const page = await publicScorecard(t);
  const share = openSummaryShare(t, page);
  const copy = page.f.btn(share.tree(), '复制文字摘要').props.onClick;
  const earlier = copy(), newer = copy();
  latest.resolve();
  await newer;
  first.reject(Error('Denied'));
  await earlier;
  assert.ok(page.f.btn(share.tree(), '✓ 已复制'));
  assert.equal(page.f.find(share.tree(), (node) => node.type === 'textarea'), undefined);
  assert.equal(clock.callbacks.length, 1);
  clock.tick(2500);
  assert.ok(page.f.btn(share.tree(), '复制文字摘要'));
});

test('[scorecard] ignores a late leaderboard after switching the selected challenge', async (t) => {
  const pending = deferred();
  let firstSignal;
  const next = { ...submitFinal, id: 22, challengeId: 'next-fixture' };
  const page = await publicScorecard(t, { query(input, signal) {
    if (input.action === 'attempt') return input.attemptId === 21 ? submitFinal : next;
    if (input.challengeId === 'fixture') { firstSignal = signal; return pending.promise; }
    return { ok: true, challengeId: 'next-fixture', topScore: 80, sampleCount: 1 };
  } });
  const row = { ...page.element.props.row, attempt: next, observation: 'next' };
  page.view.update({ row });
  await settle();
  assert.equal(firstSignal.aborted, true);
  assert.match(text(page.view.update({ row })), /公开榜最高 80/);
  pending.resolve({ ok: true, challengeId: 'fixture', topScore: 999, sampleCount: 1 });
  await settle();
  assert.doesNotMatch(text(page.view.update({ row })), /999/);
});

test('[submit-page] history table and scorecard display localized challenge titles in zh and en', async (t) => {
  const bilingual = {
    ...submitFinal,
    id: 901,
    challengeId: 'reading-01',
    challengeTitle: 'Reading 01 · Research PDF Parsing',
    challengeTitleZh: '阅读 01 | 科研 PDF 文档解析',
  };
  for (const [lang, expected, unexpected] of [
    ['zh', '阅读 01 | 科研 PDF 文档解析', 'Reading 01 · Research PDF Parsing'],
    ['en', 'Reading 01 · Research PDF Parsing', '阅读 01 | 科研 PDF 文档解析'],
  ]) {
    const f = await submitFixture(t, lang === 'en'
      ? { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } }
      : {});
    const scores = f.renderElement(f.openScores(), { history: { items: [bilingual] } });
    const cell = f.find(scores, (node) => node.props?.className === 'pg-history-title');
    assert.equal(text(f.find(cell, (node) => node.type === 'strong')), expected, `list challenge title (${lang})`);
    const card = f.renderElement(f.component(scores, 'Scorecard'));
    assert.equal(text(f.find(card, (node) => node.type === 'h2')), expected, `scorecard heading (${lang})`);
    assert.doesNotMatch(text(cell), new RegExp(unexpected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('[submit-page] history rows and scorecard render lightweight dual quota pills, subtype, queue diagnostics, and gentle >2h hint in zh and en', async (t) => {
  const freeFailed = {
    id: 801, challengeId: 'fixture', challengeTitle: 'Fixture challenge',
    status: 'failed', countsTowardQuota: false, nonScoredSubtype: 'evaluation_error',
    zeroReason: 'missing_output', workerStatus: 'container_oom',
    createdAt: '2026-12-10T08:00:00Z',
    scoringState: { state: 'failed', scoreIsFinal: false, zeroReason: 'missing_output', workerStatus: 'container_oom' },
  };
  const chargedScored = {
    ...submitFinal, id: 802, countsTowardQuota: true,
    scoringState: { ...submitFinal.scoringState, displayScore: 91, scoreMax: 100 },
  };
  const freeFinalScored = {
    ...submitFinal, id: 806, countsTowardQuota: false,
    scoringState: { ...submitFinal.scoringState, displayScore: 60.46, scoreMax: 100 },
  };
  const unknownQuota = {
    id: 803, challengeId: 'fixture', challengeTitle: 'Fixture challenge',
    status: 'submitted', createdAt: '2026-12-10T07:00:00Z',
    scoringState: { state: 'queued', scoreIsFinal: false },
    scoringQueue: { stage: 'awaiting_receipt', queuePosition: 6, waitingSeconds: 8100, submittedAt: '2026-12-10T07:00:00Z' },
  };
  const shortWait = {
    id: 804, challengeId: 'fixture', challengeTitle: 'Fixture challenge',
    status: 'submitted', createdAt: '2026-12-10T09:00:00Z',
    scoringState: { state: 'queued', scoreIsFinal: false },
    scoringQueue: { stage: 'awaiting_receipt', queuePosition: 2, waitingSeconds: 3600, submittedAt: '2026-12-10T09:00:00Z' },
  };
  const workerReceivedLongWait = {
    id: 805, challengeId: 'fixture', challengeTitle: 'Fixture challenge',
    status: 'submitted', createdAt: '2026-12-10T06:00:00Z',
    scoringState: { state: 'queued', scoreIsFinal: false },
    scoringQueue: { stage: 'queued', queuePosition: 1, waitingSeconds: 9000, workerReceivedAt: '2026-12-10T06:15:00Z' },
  };

  for (const [lang, expectedFree, expectedCharged, hintRegex] of [
    ['zh', '不扣次', '占名额', /等待已超过 2 小时.*讨论区/],
    ['en', 'No quota', 'Quota used', /Waiting over 2 hours.*discussion forum/],
  ]) {
    const f = await submitFixture(t, lang === 'en'
      ? { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } }
      : {});
    const tree = f.renderElement(f.openScores(), { history: { items: [freeFailed, chargedScored, freeFinalScored, unknownQuota] } });
    const rows = findAll(tree, (node) => node.type === 'tr').slice(1);
    const pills = rows.map((tr) => {
      const pill = f.find(tr, (node) => node.props?.className === 'pg-quota-pill');
      return pill ? [text(pill), pill.props['data-quota']] : null;
    });
    assert.deepEqual(pills, [[expectedFree, 'free'], [expectedCharged, 'charged'], null, null], `table pills (${lang})`);
    assert.equal(text(f.find(rows[0], (node) => node.props?.className === 'pg-subtype-pill')), 'evaluation_error');
    // Score cell remains clean and uncrowded by quota badges.
    const scoreCell = f.find(rows[1], (node) => node.props?.className === 'pg-submit-score-cell');
    assert.equal(f.find(scoreCell, (node) => node.props?.className === 'pg-quota-pill'), undefined);

    // Scorecard shows quota badge, subtype, zeroReason, and workerStatus.
    const failedCard = f.renderElement(f.component(f.renderElement(f.openScores(), { history: { items: [freeFailed] } }), 'Scorecard'));
    assert.equal(text(f.find(failedCard, (node) => node.props?.className === 'pg-quota-pill')), expectedFree);
    assert.equal(text(f.find(failedCard, (node) => node.props?.className === 'pg-subtype-pill')), 'evaluation_error');
    const diagBox = f.find(failedCard, (node) => node.props?.className === 'pg-diag-box');
    assert.match(text(diagBox), /missing_output/);
    assert.match(text(diagBox), /container_oom/);

    // Scorecard shows scoringQueue + >2h hint when waitingSeconds > 7200 and no workerReceivedAt.
    const longWaitCard = f.renderElement(f.component(f.renderElement(f.openScores(), { history: { items: [unknownQuota] } }), 'Scorecard'));
    const queueBox = f.find(longWaitCard, (node) => node.props?.className === 'pg-queue-box');
    assert.ok(queueBox, `queue box rendered (${lang})`);
    assert.match(text(queueBox), /#6/);
    assert.match(text(f.find(queueBox, (node) => node.props?.className === 'pg-queue-hint')), hintRegex);

    // NO hint when <2h or when workerReceivedAt IS present.
    const shortCard = f.renderElement(f.component(f.renderElement(f.openScores(), { history: { items: [shortWait] } }), 'Scorecard'));
    assert.ok(f.find(shortCard, (node) => node.props?.className === 'pg-queue-box'));
    assert.equal(f.find(shortCard, (node) => node.props?.className === 'pg-queue-hint'), undefined, `no hint <2h (${lang})`);

    const receivedCard = f.renderElement(f.component(f.renderElement(f.openScores(), { history: { items: [workerReceivedLongWait] } }), 'Scorecard'));
    assert.ok(f.find(receivedCard, (node) => node.props?.className === 'pg-queue-box'));
    assert.equal(f.find(receivedCard, (node) => node.props?.className === 'pg-queue-hint'), undefined, `no hint with workerReceivedAt (${lang})`);
  }
});

test('[submit-page] scoring_state not_scored overrides stale status pending_review and never claims evaluating', async (t) => {
  for (const [lang, expectedLabel, expectedFree] of [
    ['zh', '不计入评测', '不扣次'],
    ['en', 'Not scored', 'No quota'],
  ]) {
    const f = await submitFixture(t, lang === 'en'
      ? { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } }
      : {});
    const nonScoredRow = {
      id: 158769, challengeId: 'dpa-mtt-s5000', challengeTitle: 'DPA S5000',
      status: 'pending_review', execStatus: 'completed', countsTowardQuota: false,
      scoringState: { state: 'not_scored', scoreIsFinal: false, displayScore: null },
      createdAt: '2026-12-13T01:41:08Z', updatedAt: '2026-12-13T07:02:35Z',
    };
    const scores = f.renderElement(f.openScores(), { history: { items: [nonScoredRow] } });
    const row = findAll(scores, (node) => node.type === 'tr').slice(1)[0];
    assert.ok(row, `row rendered (${lang})`);
    const status = f.find(row, (node) => node.props?.className === 'pg-badge pg-submit-status');
    assert.ok(status, `status badge rendered (${lang})`);
    assert.equal(text(status), expectedLabel, `status label (${lang})`);
    assert.equal(status.props['data-tone'], 'muted', `neutral muted tone, not evaluating (${lang})`);
    const quotaPill = f.find(row, (node) => node.props?.className === 'pg-quota-pill');
    assert.equal(text(quotaPill), expectedFree);
    assert.match(quotaPill.props.title, lang === 'zh' ? /以平台返回的配额字段为准/ : /Based on the platform quota field/);
    assert.doesNotMatch(text(row), /评测中|Evaluating/);
  }

  // Lifecycle also settles received/complete steps for a tracked not_scored receipt with stale pending_review.
  const receipt = {
    attemptId: 158769, challengeId: 'fixture', status: 'pending_review', execStatus: 'completed',
    scoringState: { state: 'not_scored', scoreIsFinal: false, displayScore: null },
    createdAt: '2026-12-13T01:41:08Z', updatedAt: '2026-12-13T07:02:35Z',
  };
  const lf = await submitFixture(t, {
    state: {
      ...submitTaskState,
      submission: { requestId: 'req-ns', status: 'tracked', attemptId: 158769, requestedAt: '2026-12-13T01:40:00Z' },
      receipt,
    },
  });
  const pane = lf.renderElement(lf.renderElement(lf.workflow()));
  const steps = findAll(lf.renderElement(lf.component(pane, 'Lifecycle')), (node) => node.type === 'li');
  assert.equal(steps[4].props['data-stage'], 'done', 'not_scored marks submission received');
  assert.equal(steps[5].props['data-stage'], 'done', 'not_scored marks final step complete');
});

test('[081] submission confirmation UI explains unstarted and closed challenges in zh/en and dispatches confirm_quota on click', async (t) => {
  const cases = [
    [
      'unstarted-only',
      {
        expectedAccount: { id: 'submit-account' },
        requestId: 'req-unstarted',
        status: 'awaiting_user',
        challengeState: 'unstarted',
        challengeStartsAt: '2099-05-01T04:00:00Z',
        policy: {
          askFirst: true,
          challengeState: 'unstarted',
          reasons: ['challenge_unstarted'],
          announcement: '将以本人账号向「Future」（fixture）新建提交（今天已提交 0 次，占名额 0 次；题面没有写次数限制；赛题尚未开赛）',
        },
      },
      {
        zh: { heading: /赛题尚未开赛，提交前请确认/, body: /2099 年 5 月 1 日 12:00（北京时间）/, confirm: '确认仍要提交（尚未开赛）', stage: '等待提交确认' },
        en: { heading: /Challenge not started yet — confirm submission/, body: /2099-05-01 12:00 \(Beijing time\)/, confirm: 'Confirm submission anyway (not started)', stage: 'Waiting for confirmation' },
      },
    ],
    [
      'closed-only',
      {
        expectedAccount: { id: 'submit-account' },
        requestId: 'req-closed',
        status: 'awaiting_user',
        challengeState: 'closed',
        challengeEndsAt: '2020-06-15T12:00:00Z',
        policy: {
          askFirst: true,
          challengeState: 'closed',
          reasons: ['challenge_closed'],
          announcement: '将以本人账号向「Past」（fixture）新建提交（今天已提交 0 次，占名额 0 次；题面没有写次数限制；赛题已截止或已关闭）',
        },
      },
      {
        zh: { heading: /赛题已截止，提交前请确认/, body: /2020 年 6 月 15 日 20:00（北京时间）/, confirm: '确认仍要提交（已截止）', stage: '等待提交确认' },
        en: { heading: /Challenge closed — confirm submission/, body: /2020-06-15 20:00 \(Beijing time\)/, confirm: 'Confirm submission anyway (closed)', stage: 'Waiting for confirmation' },
      },
    ],
    [
      'closed-plus-quota',
      {
        expectedAccount: { id: 'submit-account' },
        requestId: 'req-both',
        status: 'awaiting_user',
        challengeState: 'closed',
        policy: {
          askFirst: true,
          challengeState: 'closed',
          reasons: ['quota_used_today', 'challenge_closed'],
          announcement: '将以本人账号向「Both」（fixture）新建提交（今天已提交 1 次，占名额 1 次；题面没有写次数限制；赛题已截止或已关闭）',
        },
      },
      {
        zh: { heading: /本次提交有配额风险/, body: /该赛题已截止或已关闭/, confirm: '知悉配额风险，继续本次提交', stage: '等待配额答复' },
        en: { heading: /Submission quota risk/, body: /This challenge is closed or past its deadline/, confirm: 'Accept quota risk and continue', stage: 'Waiting for quota decision' },
      },
    ],
  ];

  for (const [label, submissionState, expectedByLang] of cases) {
    for (const lang of ['zh', 'en']) {
      const expected = expectedByLang[lang];
      const calls = [];
      const browser = lang === 'en' ? { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } } : {};
      const f = await submitFixture(t, {
        browser,
        account: 'submit-account',
        state: { ...submitTaskState, submission: submissionState },
        submission: async (input) => { calls.push(input); return { ok: true }; },
      });
      const workflowEl = f.workflow();
      const paneEl = f.renderElement(workflowEl);
      const controlsText = text(paneEl.props.controls);
      assert.match(controlsText, expected.heading, `${label} (${lang}) heading`);
      assert.match(controlsText, expected.body, `${label} (${lang}) body`);

      const pane = f.renderElement(paneEl);
      const lifecycleSteps = findAll(f.renderElement(f.component(pane, 'Lifecycle')), (node) => node.type === 'li');
      assert.ok(text(lifecycleSteps[2]).includes(expected.stage), `${label} (${lang}) lifecycle stage`);

      await f.btn(paneEl.props.controls, expected.confirm).props.onClick();
      assert.deepEqual(calls, [{ action: 'confirm_quota', requestId: submissionState.requestId, sessionId: f.session.id }], `${label} (${lang}) confirm`);
    }
  }
});

test('[G2] Scorecard renders the streamlined next-round optimization card in zh and en without legacy inspect calls', async (t) => {
  for (const [lang, expectedTitle, expectedDispatch, expectedPrefill] of [
    ['zh', '下一轮提分闭环', '一键派发主控提分', '仅预填草稿'],
    ['en', 'Next-round optimization', 'Dispatch to controller', 'Prefill draft'],
  ]) {
    const prompts = [];
    const dispatches = [];
    let inspectCalls = 0;
    const f = await submitFixture(t, {
      ...(lang === 'en' ? { browser: { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } } } : {}),
      query: async (input) => {
        if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, baseUrl: 'https://example.test', sampleCount: 5, topScore: 85 };
        if (input.action === 'attempt') return { ...submitFinal, scoringDetails: { summary: 'Missing citation table on PDF 3' } };
        return { ok: true, items: [submitFinal] };
      },
    });
    const flow = {
      scope: {},
      enabled: true,
      platformBase: 'https://example.test',
      entries: [],
      inspect: async () => { inspectCalls += 1; return { kind: 'blocked', code: 'target_unverified' }; },
      update: async () => ({ kind: 'blocked', code: 'target_unverified' }),
    };
    const handoff = {
      direct: { workspaceId: 'ws-1', workspaceName: 'Lab', sessionId: 'ctrl-1', controllerCount: 1 },
      start: (payload, options) => dispatches.push({ payload, options }),
    };
    const extractedScoreEl = f.component(f.renderElement(f.openScores(), {
      history: { items: [submitFinal] },
      validationFlow: flow,
      handoff,
      onAnalyzeScore: (prompt, kind) => prompts.push({ prompt, kind }),
    }), 'Scorecard');
    const scoreEl = { ...extractedScoreEl, props: { ...extractedScoreEl.props, externalBoard: undefined } };
    const scoreView = renderWithEffects(f, scoreEl);
    t.after(() => scoreView.unmount());
    scoreView.update();
    await settle();
    const updated = scoreView.update();
    assert.equal(inspectCalls, 0, `no legacy validation inspect() call (${lang})`);
    assert.equal(f.component(updated, 'ValidationPanel'), undefined, `no legacy ValidationPanel without entry (${lang})`);
    const optCard = f.renderElement(f.component(updated, 'ScoreOptimizationCard'));
    const cardText = text(optCard);
    assert.ok(cardText.includes(expectedTitle), `renders card title (${lang})`);
    assert.match(cardText, /71\.5/);
    assert.match(cardText, /85/);
    assert.match(cardText, /Missing citation table on PDF 3/);

    const prefillBtn = f.btn(optCard, expectedPrefill);
    assert.ok(prefillBtn, `renders prefill button (${lang})`);
    prefillBtn.props.onClick();
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].kind, 'optimization');
    assert.match(prompts[0].prompt, /#21/);
    assert.match(prompts[0].prompt, /71\.5/);
    assert.match(prompts[0].prompt, /Missing citation table on PDF 3/);
    assert.match(prompts[0].prompt, /depends_on/);

    const dispatchBtn = f.btn(optCard, expectedDispatch);
    assert.ok(dispatchBtn, `renders dispatch button (${lang})`);
    dispatchBtn.props.onClick();
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].payload.id, 'fixture');
    assert.equal(dispatches[0].payload.optimization.attemptId, 21);
    assert.equal(dispatches[0].payload.optimization.sotaScore, 85);
    assert.deepEqual(dispatches[0].options, { direct: true });
  }
});

test('[G2] Scorecard keeps legacy ValidationEntry read-only inside a collapsible disclosure when persisted history exists', async (t) => {
  const f = await submitFixture(t);
  const entry = {
    id: 'val-old',
    attemptId: 21,
    challengeId: 'fixture',
    status: 'completed',
    taskLabel: 'Legacy task',
    plan: { summary: 'Check boundary case', steps: ['Run edge suite'] },
    result: { summary: 'Edge suite passed', changes: ['Fixed clamp'], outcome: 'Ready to re-evaluate' },
    note: 'Historical note',
  };
  const flow = {
    scope: {},
    enabled: true,
    platformBase: 'https://example.test',
    entries: [entry],
    inspect: async () => assert.fail('must not inspect for historical read-only validation record'),
    update: async () => assert.fail('historical read-only record must not mutate'),
  };
  const scoreEl = f.component(f.renderElement(f.openScores(), {
    history: { items: [submitFinal] },
    validationFlow: flow,
    onAnalyzeScore: () => {},
  }), 'Scorecard');
  const scoreView = renderWithEffects(f, scoreEl);
  t.after(() => scoreView.unmount());
  const updated = scoreView.update();
  await settle();
  const disclosure = f.find(updated, (node) => node.type === 'details' && node.props?.className?.includes('pg-score-legacy-validation'));
  assert.ok(disclosure);
  const validationPanel = f.component(disclosure, 'ValidationPanel');
  assert.equal(validationPanel.props.readOnly, true);
  const entryTree = f.renderElement(f.component(f.renderElement(validationPanel), 'ValidationEntry'));
  assert.match(text(entryTree), /验证已完成/);
  const recordTree = f.renderElement(f.component(entryTree, 'ValidationRecord'));
  assert.match(text(recordTree), /Historical note/);
  assert.equal(f.btn(recordTree, '编辑备注'), undefined, 'hides note editing in read-only disclosure');
  assert.ok(f.btn(recordTree, '复制验证结果'), 'keeps read-only copy button');
});

test('[B28] submissions history caches across tab switches for 60s, revalidates silently when stale, and exposes an explicit refresh button', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  t.mock.timers.setTime(1_700_000_000_000);
  const firstBatch = {
    ok: true,
    items: [submitFinal],
    challenges: [['fixture', 'Fixture challenge']],
    challengeTitles: [['fixture', { title: 'Fixture challenge', titleZh: '测试赛题一' }]],
  };
  const secondBatch = {
    ok: true,
    items: [
      { ...submitFinal, id: 25, challengeId: 'new-ch', challengeTitle: 'New Challenge', challengeTitleZh: '新赛题二', createdAt: '2026-12-16T01:00:00Z' },
      submitFinal,
    ],
    challenges: [['fixture', 'Fixture challenge'], ['new-ch', 'New Challenge']],
    challengeTitles: [['fixture', { title: 'Fixture challenge', titleZh: '测试赛题一' }], ['new-ch', { title: 'New Challenge', titleZh: '新赛题二' }]],
  };
  let calls = 0;
  let initialLimit = null;
  let pendingRefresh = null;
  const f = await submitFixture(t, {
    query: (input) => {
      if (input.action !== 'my_attempts') return { ok: true };
      calls += 1;
      if (calls === 1) {
        initialLimit = input.limit;
        return Promise.resolve(firstBatch);
      }
      pendingRefresh = deferred();
      return pendingRefresh.promise;
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());

  // First entry into Submissions and scores loads once with balanced page size 15.
  f.btn(page.update(), '提交记录与评分').props.onClick();
  page.update();
  await settle();
  assert.equal(calls, 1);
  assert.equal(initialLimit, 100);
  let scores = f.renderElement(f.component(page.update(), 'ScoringPane'));
  assert.match(text(scores), /#21/);

  // Switching away to Participation tasks and back within 60s uses cache immediately with 0 extra queries.
  const tasksTab = () => f.find(page.update(), (node) => node.type === 'button' && /^参赛任务/.test(text(node)));
  tasksTab().props.onClick();
  page.update();
  t.mock.timers.tick(20_000);
  f.btn(page.update(), '提交记录与评分').props.onClick();
  const cachedPage = page.update();
  await settle();
  assert.equal(calls, 1, 'within 60s freshness window, switching back does not re-query');
  scores = f.renderElement(f.component(cachedPage, 'ScoringPane'));
  assert.match(text(scores), /#21/);
  assert.doesNotMatch(text(scores), /正在读取提交历史/);

  // Explicit Refresh button keeps existing rows visible while fetching, then shows new challenge & attempt.
  const refreshBtn = f.btn(cachedPage, '刷新');
  assert.ok(refreshBtn, 'explicit Refresh button is present in Submissions and scores toolbar');
  refreshBtn.props.onClick();
  const busyPage = page.update();
  assert.equal(calls, 2);
  assert.equal(f.btn(busyPage, '刷新中…').props.disabled, true);
  scores = f.renderElement(f.component(busyPage, 'ScoringPane'));
  assert.match(text(scores), /#21/, 'cached rows stay visible during manual refresh');
  assert.match(text(scores), /正在刷新…/);
  pendingRefresh.resolve(secondBatch);
  await settle();
  const refreshedPage = page.update();
  scores = f.renderElement(f.component(refreshedPage, 'ScoringPane'));
  assert.match(text(scores), /#25/);
  assert.match(text(refreshedPage), /新赛题二/);

  // After 60s staleness, switching away and back triggers background revalidation without wiping rows.
  tasksTab().props.onClick();
  page.update();
  t.mock.timers.tick(65_000);
  f.btn(page.update(), '提交记录与评分').props.onClick();
  const stalePage = page.update();
  assert.equal(calls, 3, 'past 60s window triggers silent background revalidation');
  scores = f.renderElement(f.component(stalePage, 'ScoringPane'));
  assert.match(text(scores), /#25/, 'existing rows stay visible during stale background revalidation');

  // Switching away mid-fetch aborts the in-flight refresh, clears busy, and keeps cached rows intact.
  tasksTab().props.onClick();
  page.update();
  f.btn(page.update(), '提交记录与评分').props.onClick();
  const resumedPage = page.update();
  assert.equal(calls, 4, 'aborted stale revalidation retries when returning');
  scores = f.renderElement(f.component(resumedPage, 'ScoringPane'));
  assert.match(text(scores), /#25/, 'cached rows remain intact after mid-fetch abort');

  // A failed manual/background refresh surfaces the error without wiping already loaded rows.
  pendingRefresh.resolve({ ok: false, error: { message: 'Temporary upstream hiccup' } });
  await settle();
  const failedPage = page.update();
  scores = f.renderElement(f.component(failedPage, 'ScoringPane'));
  assert.match(text(scores), /#25/, 'refresh error keeps existing cached rows');
  const failedNotice = f.renderElement(f.component(scores, 'HistoryNotice'));
  assert.match(text(failedNotice), /Temporary upstream hiccup/);
});

test('[scorecard] ScoringPane passes same-challenge scoreHistory to V3 Frontier Journal poster without /100 or raw harbor_* keys', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const drawnTexts = [];
  let bezierCalls = 0;
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'zh-CN', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      addEventListener() {},
      removeEventListener() {},
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = {
            font: '12px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
            textAlign: 'left', textBaseline: 'top',
            save() {}, restore() {}, translate() {}, setTransform() {}, scale() {}, clip() {}, setLineDash() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, quadraticCurveTo() {},
            bezierCurveTo() { bezierCalls += 1; },
            strokeRect() {}, fillRect() {}, fill() {}, stroke() {},
            fillText(v) { drawnTexts.push(String(v)); },
            measureText(v) { return { width: Array.from(String(v)).length * 8 }; },
          };
          return {
            width: 0, height: 0, style: {},
            getContext: (kind) => (kind === '2d' ? ctx : null),
            toBlob: (cb, type) => cb(new Blob(['png'], { type: type || 'image/png' })),
            toDataURL: () => 'data:image/png;base64,AAAA',
          };
        }
        throw new Error(`Unexpected tag ${tag}`);
      },
    },
  });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  const round1 = {
    ...submitOlder,
    id: 185501,
    challengeId: 'husihan-hsh-qi-0001-66e37f38',
    challengeTitleZh: '为量子运算备齐原子',
    createdAt: '2026-12-26T04:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 56.76, scoreMax: 100 },
  };
  const round2 = {
    ...submitFinal,
    id: 185540,
    challengeId: 'husihan-hsh-qi-0001-66e37f38',
    challengeTitleZh: '为量子运算备齐原子',
    createdAt: '2026-12-28T04:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 },
    scorecard: JSON.stringify({ dimensions: { harbor_replay_executed: 1, harbor_reward: 0.6067, harbor_score: 60.67 } }),
  };

  const f = await submitFixture(t, {
    query: async (input) => (input.action === 'challenge_leaderboard'
      ? { ok: true, challengeId: round2.challengeId, topScore: 66.43, sampleCount: 18 }
      : round2),
  });
  const pane = f.renderElement(f.openScores(), { history: { items: [round2, round1] } });
  const extracted = f.component(pane, 'Scorecard');
  const scoreEl = { ...extracted, props: { ...extracted.props, onShare: undefined, externalBoard: undefined } };
  const view = renderWithEffects(f, scoreEl);
  t.after(() => view.unmount());
  view.update({});
  await settle();

  shareTrigger(f, view.update({}), 'zh').props.onClick();
  const modalEl = f.component(view.update({}), 'ShareCardModal');
  assert.ok(modalEl);
  const modal = renderWithEffects(f, modalEl);
  t.after(() => modal.unmount());
  modal.update(modalEl.props);

  assert.ok(bezierCalls > 0, 'Scorecard renders V3 Bezier climb curve from same-challenge history items');
  const joined = drawnTexts.join('\n');
  assert.match(joined, /未来产业专项赛/);
  assert.match(joined, /60\.67/);
  assert.match(joined, /历史最佳验证分/);
  assert.match(joined, /2 轮迭代 · \+3\.91/);
  assert.doesNotMatch(joined, /已加载/, 'complete history renders 2 轮迭代 without 已加载');
  assert.match(joined, /迭代提分轨迹 · 对标公开 SOTA/);
  assert.match(joined, /SOTA 66\.43/);
  assert.doesNotMatch(joined, /\/\s*100\b/, 'no /100 when SOTA exists');
  assert.doesNotMatch(joined, /harbor_replay_executed|harbor_reward|harbor_score/i, 'no raw internal harbor keys on poster');
  assert.doesNotMatch(joined, /已自动脱敏|仅含公开得分/i, 'no privacy disclaimer printed on artwork');
});
