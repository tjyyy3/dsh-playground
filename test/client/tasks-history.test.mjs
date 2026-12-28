import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alerts,
  attemptsPage,
  confirmedReceipt,
  deferred,
  fakeResponse,
  findAll,
  findButton,
  heading,
  historyFixture,
  historyRows,
  historyTask,
  isHistory,
  liveStatus,
  renderWithEffects,
  rerender,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  text,
  withReceipt,
} from './harness.mjs';

const platformFailure = (message, status = 503) => ({ failure: fakeResponse({ error: message }, status) });

test('the task drawer lists every account submission for the challenge and marks only this conversation\'s', async (t) => {
  const f = await historyFixture(t, () => attemptsPage([
    { id: 101, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: null, created_at: '2026-10-01T08:00:00Z' },
    { id: 102, challenge_id: 'fixture', status: 'submitted', scoring_state: 'final', score: 80, created_at: '2026-10-02T08:00:00Z' },
    { id: 103, challenge_id: 'fixture', status: 'failed', score: null, created_at: '2026-10-03T08:00:00Z' },
  ]), historyTask({ receipt: { ok: true, attemptId: 102 }, attemptIds: [102] }));
  assert.deepEqual(f.calls.map(([route, endpoint, payload]) => [route, endpoint, payload.args.input]),
    [['/api', 'playgroundQueries/query', { action: 'my_attempts', challengeId: 'fixture', limit: 50 }]]);
  assert.equal(f.requests.length, 1);
  const { url, init } = f.requests[0];
  assert.equal(url.pathname, '/api/user-submissions');
  assert.deepEqual(Object.fromEntries(url.searchParams), {});
  assert.equal(init.headers.authorization, 'Bearer test-token');
  assert.ok(init.signal instanceof AbortSignal);
  const rows = historyRows(f.panel);
  assert.equal(rows.length, 3);
  assert.match(rows[0], /提交 #103 .* · 评测未通过 · — 失败/);
  assert.match(rows[1], /提交 #102 .* · 已出最终分 · 80 分 评分完成/);
  assert.match(rows[2], /提交 #101 .* · 评测中 · — 排队中/);
  assert.doesNotMatch(rows[2], /分 /);
  const tones = findAll(f.panel, (node) => node.type === 'li').map((li) => f.find(li, (node) => node.props?.className === 'pg-badge').props['data-tone']);
  assert.deepEqual(tones, ['error', 'scored', 'evaluating']);
  assert.deepEqual(rows.filter((row) => row.includes('本对话')).map((row) => row.match(/#(\d+)/)[1]), ['102']);
  assert.equal(rows.filter((row) => row.includes('未关联到对话')).length, 2);
  assert.equal(findButton(f.panel, '加载更多'), undefined);
  assert.equal(liveStatus(f.panel), '已加载 3 条提交');
});

test('the task drawer reports a platform change and skips the other platform history', async (t) => {
  const state = historyTask({ receipt: { attemptId: 7, baseUrl: 'https://original.example/api' } });
  const f = await historyFixture(t, () => attemptsPage([{ id: 7, challenge_id: 'fixture' }]), state);
  assert.equal(f.requests.length, 0);
  assert.deepEqual(historyRows(f.panel), []);
  assert.match(text(f.panel), /平台地址与当前平台不一致/);
});

// #21: a snake_case row is final only for scoring_state final or late_scored, so a queued 0 is not a score.
test('history rows show a queued 0 as pending and a late_scored row as a final score after the deadline', async (t) => {
  const f = await historyFixture(t, () => attemptsPage([
    { id: 201, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: 0, created_at: '2026-10-01T08:00:00Z' },
    { id: 202, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: 7, created_at: '2026-10-02T08:00:00Z' },
    { id: 203, challenge_id: 'fixture', status: 'scored', scoring_state: 'late_scored', score: 64, created_at: '2026-10-03T08:00:00Z' },
  ]), historyTask());
  const items = findAll(f.panel, (node) => node.type === 'li');
  const rows = historyRows(f.panel);
  const tone = (li) => f.find(li, (node) => node.props?.className === 'pg-badge').props['data-tone'];
  assert.match(rows[0], /提交 #203 .* · 已出最终分（赛后） · 64 分 赛后已评分/);
  assert.equal(tone(items[0]), 'scored');
  assert.match(rows[1], /提交 #202 .* · 评测中 · 参考 7 排队中/);
  assert.equal(tone(items[1]), 'evaluating');
  assert.match(rows[2], /提交 #201 .* · 评测中 · — 排队中/);
  assert.doesNotMatch(rows[2], /0 分/);
  assert.equal(tone(items[2]), 'evaluating');
});

test('history keeps inline association pills and preserves the explicit loading label', async (t) => {
  const nextPage = deferred();
  const allRows = Array.from({ length: 51 }, (_, index) => ({ id: 403 - index, challenge_id: 'fixture',
    status: 'scored', scoring_state: 'final', score: 77.333333, created_at: '2026-10-03T08:00:00Z' }));
  let loadNext = false;
  const f = await historyFixture(t, () => loadNext ? nextPage.promise : attemptsPage(allRows),
    historyTask({ receipt: { ok: true, attemptId: 403 } }));
  t.after(() => nextPage.resolve([]));
  const initialRows = historyRows(f.panel);
  assert.equal(initialRows.length, 50);
  assert.match(initialRows[0], /提交 #403.*本对话/);
  assert.doesNotMatch(initialRows[1], /本对话/);
  loadNext = true;
  const pending = findButton(f.panel, '加载更多').props.onClick();
  const loading = f.render(f.history.type, f.history.props);
  assert.equal(findButton(loading, '正在加载…').props.disabled, true);
  nextPage.resolve(attemptsPage(allRows));
  await pending;
  const panel = f.render(f.history.type, f.history.props);
  assert.equal(historyRows(panel).length, 51);
  assert.equal(findButton(panel, '正在加载…'), undefined);
});

test('history rows take a settled result from the workbench refresh, but never a less settled one', async (t) => {
  const queued = { challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: 0, updated_at: '2026-10-05T08:00:00Z' };
  const f = await historyFixture(t, () => attemptsPage([
    { ...queued, id: 301, created_at: '2026-10-01T08:00:00Z' },
    { id: 302, challenge_id: 'fixture', status: 'scored', scoring_state: 'final', score: 50, created_at: '2026-10-02T08:00:00Z' },
    { ...queued, id: 303, created_at: '2026-10-03T08:00:00Z' },
    { ...queued, id: 304, created_at: '2026-10-04T08:00:00Z' },
    // Re-uploaded under the same id after the stored result was fetched.
    { ...queued, id: 305, created_at: '2026-10-04T09:00:00Z', updated_at: '2026-10-06T08:00:00Z' },
    // No updated_at: the guard cannot compare dates, so it fails open and applies the dated entry.
    { id: 306, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: 0, created_at: '2026-10-04T10:00:00Z' },
  ]), historyTask());
  assert.equal(f.requests.length, 1);
  const failed = { status: 'failed', score: null, scoringState: { state: 'failed', scoreIsFinal: false }, updatedAt: '2026-10-05T09:00:00Z' };
  const entries = {
    301: { attempt: { status: 'scored', score: 90, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } } },
    302: { attempt: { status: 'queued', score: 0, scoringState: { state: 'queued', scoreIsFinal: false } } },
    303: { attempt: { status: 'submitted', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false } } },
    304: { attempt: failed },
    305: { attempt: failed },
    306: { attempt: failed },
  };
  const attempts = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [JSON.stringify([null, 'fixture', Number(id)]), entry]));
  const { tree, ran } = rerender(f, { type: f.history.type, props: { ...f.history.props, attempts } }, f.historyEffects);
  const rows = historyRows(tree);
  const tones = findAll(tree, (node) => node.type === 'li').map((li) => f.find(li, (node) => node.props?.className === 'pg-badge').props['data-tone']);
  assert.equal(rows.length, 6);
  assert.match(rows[0], /提交 #306 .* · 评测未通过 · — 失败/);
  assert.equal(tones[0], 'error');
  assert.match(rows[1], /提交 #305 .* · 评测中 · — 排队中/);
  assert.equal(tones[1], 'evaluating');
  assert.match(rows[2], /提交 #304 .* · 评测未通过 · — 失败/);
  assert.equal(tones[2], 'error');
  assert.match(rows[3], /提交 #303 .* · 评测中 · — 排队中/);
  assert.equal(tones[3], 'evaluating');
  assert.match(rows[4], /提交 #302 .* · 已出最终分 · 50 分/);
  assert.match(rows[5], /提交 #301 .* · 已出最终分 · 90 分/);
  // Reading the store is not another poll: the re-render's read effect kept its deps and did not run.
  assert.equal(ran, 0);
  await settle();
  assert.equal(f.requests.length, 1);
});

test('submission history derives attribution from an old receipt and loads further pages on request', async (t) => {
  const rowsOnPlatform = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, challenge_id: 'fixture', created_at: '2026-10-02T08:00:00Z' }));
  const f = await historyFixture(t, () => attemptsPage(rowsOnPlatform), historyTask({ receipt: { ok: true, attemptId: 51 } }));
  assert.equal(liveStatus(f.panel), '已加载 50 条提交');
  let focused = 0;
  f.find(f.panel, (node) => node.type === 'ul').props.ref({ focus: () => { focused++; } });
  await findButton(f.panel, '加载更多').props.onClick();
  const panel = f.render(f.history.type, f.history.props);
  assert.equal(f.requests.length, 2);
  const rows = historyRows(panel);
  assert.equal(rows.length, 51);
  assert.match(rows[0], /提交 #51.*本对话/);
  assert.match(rows[50], /提交 #1.*未关联到对话/);
  assert.equal(findButton(panel, '加载更多'), undefined);
  assert.equal(focused, 1, 'focus moves to the list when the last page removes "加载更多"');
  assert.equal(f.find(panel, (node) => node.type === 'ul').props.tabIndex, -1);
  assert.equal(liveStatus(panel), '已加载 51 条提交');
});

test('submission history shows each attempt once and skips rows without an id', async (t) => {
  const row = (id, day) => ({ ...(id ? { id } : {}), challenge_id: 'fixture', score: null, created_at: `2026-10-0${day}T08:00:00Z` });
  const f = await historyFixture(t, () => attemptsPage([row(3, 3), row(3, 3), row(undefined, 4), row(2, 2)]), historyTask());
  assert.deepEqual(historyRows(f.panel).map((item) => item.match(/提交 #(\S+)/)[1]), ['3', '2']);
  assert.equal(liveStatus(f.panel), '已加载 2 条提交');
});

test('submission history explains signed-out, failed and empty reads', async (t) => {
  const signedOut = /登录后可查看提交历史。关闭任务详情后，在“Playground 连接状态”中登录。/;
  for (const [respond, options, expected, alert] of [
    [() => assert.fail('a signed-out read must not reach the platform'), { token: '' }, signedOut, false],
    [() => platformFailure('token expired', 401), undefined, signedOut, false],
    [() => platformFailure('upstream returned 503'), undefined, /Playground 平台请求失败：upstream returned 503/, true],
    [() => attemptsPage([]), undefined, /这道题还没有提交记录/, false],
  ]) {
    const f = await historyFixture(t, respond, historyTask(), options);
    const content = text(f.panel);
    assert.match(content, expected);
    assert.equal(findAll(f.panel, (node) => node.type === 'li').length, 0);
    assert.equal(alerts(f.panel).length > 0, alert);
    assert.equal(Boolean(findButton(f.panel, '重试')), alert, 'only a failed read offers 重试');
    if (!expected.test('这道题还没有提交记录')) assert.doesNotMatch(content, /这道题还没有提交记录/);
  }
});

test('a failed first read offers 重试, which reads the first page again', async (t) => {
  let failing = true;
  const f = await historyFixture(t, () => (failing ? platformFailure('upstream returned 503')
    : attemptsPage([{ id: 9, challenge_id: 'fixture', scoring_state: 'final', score: 80, created_at: '2026-10-02T08:00:00Z' }])), historyTask());
  assert.equal(alerts(f.panel).length, 1);
  const retry = findButton(f.panel, '重试');
  assert.ok(retry, 'a failed first read renders 重试');
  failing = false;
  await retry.props.onClick();
  const panel = f.render(f.history.type, f.history.props);
  assert.deepEqual(f.requests.map(({ url }) => url.searchParams.get('cursor')), [null, null]);
  assert.deepEqual(historyRows(panel).map((item) => item.match(/提交 #(\d+)/)[1]), ['9']);
  assert.deepEqual(alerts(panel), []);
  assert.equal(findButton(panel, '重试'), undefined);
  assert.equal(liveStatus(panel), '已加载 1 条提交');
});

// A fake DOM node for a callback ref; counts focus() calls.
const focusTarget = () => ({ focused: 0, focus() { this.focused++; } });

test('a successful 重试 moves focus to the list once it attaches, not to the heading', async (t) => {
  let failing = true;
  const f = await historyFixture(t, () => (failing ? platformFailure('upstream returned 503')
    : attemptsPage([{ id: 9, challenge_id: 'fixture', scoring_state: 'final', score: 80, created_at: '2026-10-02T08:00:00Z' }])), historyTask());
  const title = focusTarget();
  heading(f, f.panel).props.ref(title);
  failing = false;
  await findButton(f.panel, '重试').props.onClick();
  const panel = f.render(f.history.type, f.history.props);
  const list = focusTarget();
  const ul = f.find(panel, (node) => node.type === 'ul');
  ul.props.ref(null);
  ul.props.ref(list);
  assert.equal(list.focused, 1, 'the list takes focus when it attaches after 重试');
  assert.equal(title.focused, 0);
  // The flag is cleared, so later commits (the inline ref runs again) do not steal focus.
  ul.props.ref(list);
  assert.equal(list.focused, 1);
});

test('a 重试 that ends empty or signed out focuses the section heading', async (t) => {
  for (const [second, expected] of [
    [() => attemptsPage([]), '这道题还没有提交记录。'],
    [() => platformFailure('token expired', 401), '登录后可查看提交历史。'],
  ]) {
    let respond = () => platformFailure('upstream returned 503');
    const f = await historyFixture(t, () => respond(), historyTask());
    const title = focusTarget();
    assert.equal(heading(f, f.panel).props.tabIndex, -1);
    heading(f, f.panel).props.ref(title);
    respond = second;
    await findButton(f.panel, '重试').props.onClick();
    const panel = f.render(f.history.type, f.history.props);
    assert.equal(f.find(panel, (node) => node.type === 'ul'), undefined);
    assert.equal(findButton(panel, '重试'), undefined);
    assert.equal(title.focused, 1, `focus moves to the heading when the result is: ${expected}`);
    assert.equal(liveStatus(panel), expected);
  }
});

test('a failed read, including a repeated 重试 failure, announces 提交历史读取失败。', async (t) => {
  const f = await historyFixture(t, () => platformFailure('upstream returned 503'), historyTask());
  assert.equal(liveStatus(f.panel), '提交历史读取失败。');
  const title = focusTarget();
  heading(f, f.panel).props.ref(title);
  await findButton(f.panel, '重试').props.onClick();
  const panel = f.render(f.history.type, f.history.props);
  assert.equal(liveStatus(panel), '提交历史读取失败。');
  assert.equal(alerts(panel).length, 1);
  assert.ok(findButton(panel, '重试'), '重试 stays in place and keeps focus');
  assert.equal(title.focused, 0);
});

test('a failed 加载更多 keeps the loaded rows and shows the error', async (t) => {
  let reads = 0;
  const f = await historyFixture(t, () => (++reads > 1 ? platformFailure('upstream returned 503')
    : attemptsPage(Array.from({ length: 51 }, (_, i) => ({ id: i + 1, challenge_id: 'fixture', created_at: '2026-10-02T08:00:00Z' })))), historyTask());
  await findButton(f.panel, '加载更多').props.onClick();
  const panel = f.render(f.history.type, f.history.props);
  assert.equal(historyRows(panel).length, 50);
  assert.equal(alerts(panel).length, 1);
  assert.match(alerts(panel)[0], /Playground 平台请求失败：upstream returned 503/);
  const more = findButton(panel, '加载更多');
  assert.ok(more, '加载更多 stays available for another try');
  assert.equal(more.props.disabled, false);
  assert.equal(findButton(panel, '重试'), undefined);
});

test('a submission attributed in the same drawer reloads the first page of the history', async (t) => {
  let items = [{ id: 102, challenge_id: 'fixture', scoring_state: 'final', score: 80, created_at: '2026-10-02T08:00:00Z' }];
  const before = withReceipt(historyTask({ attemptIds: [] }), confirmedReceipt(102, '2026-10-02T08:00:00.000Z'));
  const f = await historyFixture(t, () => attemptsPage(items), before);
  // An unchanged projection keeps the element key, so a re-render does not refetch.
  assert.equal(f.find(f.render(f.drawer.type, f.drawer.props), isHistory).props.key, f.history.props.key);
  // Confirming in the drawer's task card refreshes the projection with the new attributed attempt.
  items = [{ id: 104, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: null, created_at: '2026-10-03T08:00:00Z' }, ...items];
  const after = withReceipt(before, confirmedReceipt(104, '2026-10-03T08:00:00.000Z'));
  const next = f.find(f.render(f.drawer.type, { ...f.drawer.props, projection: { state: 'ready', values: { playgroundTask: after } } }), isHistory);
  assert.notEqual(next.props.key, f.history.props.key);
  assert.deepEqual(next.props.attemptIds, [102, 104]);
  // React remounts an element whose key changed; mount() reproduces that with fresh state and effects.
  const panel = await f.mount(next);
  assert.deepEqual(f.requests.map(({ url }) => url.searchParams.get('cursor')), [null, null]);
  const rows = historyRows(panel);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /提交 #104.*本对话/);
  assert.match(rows[1], /提交 #102.*本对话/);
});

test('a re-upload under the same id reloads the history once, and a store publish alone does not', async (t) => {
  const row = { id: 102, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', score: null, created_at: '2026-10-02T08:00:00Z' };
  // The first upload under 102 was rejected; the failed receipt keeps the id for the retry.
  const before = withReceipt(historyTask({ attemptIds: [] }), confirmedReceipt(102, '2026-10-02T08:00:00.000Z',
    { ok: false, bundleStatus: 'failed', violations: [{ message: 'bad bundle' }], error: { code: 'bundle_invalid', message: 'The platform rejected the bundle; see violations.' } }));
  assert.deepEqual(before.attemptIds, [102]);
  const f = await historyFixture(t, () => attemptsPage([row]), before);
  assert.equal(f.requests.length, 1);
  // A store publish re-renders the drawer with new refresh results but the same projection.
  const attempts = { [JSON.stringify([before.receipt.baseUrl, 'fixture', 102])]: { attempt: { status: 'submitted', score: 0, scoringState: { state: 'evaluating', scoreIsFinal: false } } } };
  const published = f.find(f.render(f.drawer.type, { ...f.drawer.props, attempts }), isHistory);
  assert.equal(published.props.key, f.history.props.key);
  assert.equal(rerender(f, published, f.historyEffects).ran, 0);
  await settle();
  assert.equal(f.requests.length, 1);
  // "查询结果" spreads the fetched attempt, including its updatedAt, into the receipt but keeps the stamp.
  const queried = withReceipt(before, { ...before.receipt, status: 'failed', updatedAt: '2026-10-03T08:00:00Z' });
  const queriedHistory = f.find(f.render(f.drawer.type, { ...f.drawer.props, projection: { state: 'ready', values: { playgroundTask: queried } } }), isHistory);
  assert.equal(queriedHistory.props.key, f.history.props.key);
  // A retry uploads a new bundle under id 102; confirm writes a new receipt with the same id and a new stamp.
  const after = withReceipt(queried, confirmedReceipt(102, '2026-10-05T08:00:00.000Z'));
  assert.deepEqual(after.attemptIds, [102]);
  const drawerProps = { ...f.drawer.props, projection: { state: 'ready', values: { playgroundTask: after } } };
  const next = f.find(f.render(f.drawer.type, drawerProps), isHistory);
  assert.notEqual(next.props.key, f.history.props.key);
  assert.deepEqual(next.props.attemptIds, [102]);
  // React remounts an element whose key changed; mount() reproduces that with fresh state and effects.
  await f.mount(next);
  const mounted = f.effects.splice(0);
  assert.equal(f.requests.length, 2);
  // Further renders with the same receipt keep the new key and do not read again.
  const again = f.find(f.render(f.drawer.type, { ...drawerProps, attempts }), isHistory);
  assert.equal(again.props.key, next.props.key);
  assert.equal(rerender(f, again, mounted).ran, 0);
  await settle();
  assert.equal(f.requests.length, 2);
});

test('only the newest submission-history request updates the list', async (t) => {
  const pending = [];
  const f = await historyFixture(t, (url, init) => new Promise((resolve) => pending.push({ challengeId: url.searchParams.get('challenge_id'), signal: init.signal, resolve })), historyTask());
  // Re-run the mount effect for another challenge while the first read is still pending.
  const next = { ...f.history.props, challengeId: 'other' };
  f.effects.length = 0;
  f.render(f.history.type, next);
  f.effects.splice(0).forEach((effect) => effect());
  await settle();
  assert.equal(pending.length, 2);
  assert.deepEqual(f.calls.map((call) => call[2].args.input.challengeId), ['fixture', 'other']);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, false);
  pending[1].resolve(attemptsPage([{ id: 2, challenge_id: 'other', score: null, created_at: '2026-10-02T08:00:00Z' }]));
  await settle();
  pending[0].resolve(attemptsPage([{ id: 1, challenge_id: 'fixture', score: null, created_at: '2026-10-01T08:00:00Z' }]));
  await settle();
  const content = text(f.render(f.history.type, next));
  assert.match(content, /提交 #2/);
  assert.doesNotMatch(content, /提交 #1/);
});

test('task history rows show lightweight dual quota pills and nonScoredSubtype for quota_charged=0/1 and omit unknown', async (t) => {
  const f = await historyFixture(t, () => attemptsPage([
    { id: 501, challenge_id: 'fixture', status: 'failed', quota_charged: 0, non_scored_subtype: 'evaluation_error', created_at: '2026-10-03T08:00:00Z' },
    { id: 502, challenge_id: 'fixture', status: 'scored', scoring_state: 'final', score: 85, quota_charged: 1, created_at: '2026-10-02T08:00:00Z' },
    { id: 503, challenge_id: 'fixture', status: 'submitted', scoring_state: 'queued', created_at: '2026-10-01T08:00:00Z' },
  ]), historyTask());
  const items = findAll(f.panel, (node) => node.type === 'li');
  const quotaPills = items.map((li) => {
    const pill = f.find(li, (node) => node.props?.className === 'pg-quota-pill');
    return pill ? [text(pill), pill.props['data-quota']] : null;
  });
  assert.deepEqual(quotaPills, [
    ['不扣次', 'free'],
    ['占名额', 'charged'],
    null,
  ]);
  const subtype = f.find(items[0], (node) => node.props?.className === 'pg-subtype-pill');
  assert.equal(text(subtype), 'evaluation_error');
  assert.equal(f.find(items[1], (node) => node.props?.className === 'pg-subtype-pill'), undefined);
});

function mockScorecardExportDom(t, { allowBlob = true, allowContext = true, blobNull = false, clipboardWrite, clipboardWriteText, ClipboardItemCtor } = {}) {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevItem = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem');
  const prevCreateUrl = globalThis.URL?.createObjectURL;
  const prevRevokeUrl = globalThis.URL?.revokeObjectURL;

  const drawnTexts = [];
  const downloads = [];
  const revokedUrls = [];

  const createCtx = () => {
    const ctx = {
      font: '12px sans-serif',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      textAlign: 'left',
      textBaseline: 'top',
      save() {},
      restore() {},
      translate() {},
      setTransform() {},
      scale() {},
      clip() {},
      setLineDash() {},
      createRadialGradient() { return { addColorStop() {} }; },
      createLinearGradient() { return { addColorStop() {} }; },
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      bezierCurveTo() {},
      quadraticCurveTo() {},
      strokeRect() {},
      fillRect() {},
      fill() {},
      stroke() {},
      fillText(value) { drawnTexts.push(String(value)); },
      measureText(value) { return { width: Array.from(String(value)).length * 8 }; },
    };
    return ctx;
  };

  const listeners = new Map();
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'zh-CN', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchKey(event) {
        for (const fn of [...(listeners.get('keydown') || [])]) fn(event);
      },
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = createCtx();
          return {
            width: 0,
            height: 0,
            style: {},
            getContext: (kind) => (allowContext && kind === '2d' ? ctx : null),
            toBlob: allowBlob
              ? (cb, type) => cb(blobNull ? null : new Blob(['png-bytes'], { type: type || 'image/png' }))
              : undefined,
            toDataURL: () => 'data:image/png;base64,AAAA',
          };
        }
        if (tag === 'a') {
          const link = {
            href: '',
            download: '',
            rel: '',
            style: {},
            click() { downloads.push({ href: this.href, download: this.download }); },
            remove() {},
          };
          return link;
        }
        throw new Error(`Unexpected tag ${tag}`);
      },
    },
  });

  const clipboard = {};
  if (clipboardWrite) clipboard.write = clipboardWrite;
  if (clipboardWriteText) clipboard.writeText = clipboardWriteText;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: Object.keys(clipboard).length ? { clipboard } : {},
  });

  if (ClipboardItemCtor !== undefined) {
    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: ClipboardItemCtor });
  } else {
    delete globalThis.ClipboardItem;
  }

  globalThis.URL.createObjectURL = () => 'blob:scorecard-export-1';
  globalThis.URL.revokeObjectURL = (url) => revokedUrls.push(url);

  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    if (prevItem) Object.defineProperty(globalThis, 'ClipboardItem', prevItem);
    else delete globalThis.ClipboardItem;
    if (prevCreateUrl) globalThis.URL.createObjectURL = prevCreateUrl;
    else delete globalThis.URL.createObjectURL;
    if (prevRevokeUrl) globalThis.URL.revokeObjectURL = prevRevokeUrl;
    else delete globalThis.URL.revokeObjectURL;
  });

  return { drawnTexts, downloads, revokedUrls, dispatchKey: (event) => globalThis.document.dispatchKey(event) };
}

async function mountScorecard(t, { attempt = submitFinal, board = { ok: true, challengeId: 'fixture', topScore: 94.5, sampleCount: 12 }, query, browser } = {}) {
  const f = await submitFixture(t, {
    browser,
    query: query || (async (input) => (input.action === 'challenge_leaderboard' ? board : attempt)),
  });
  const pane = f.renderElement(f.openScores(), { history: { items: [attempt] } });
  const extracted = f.component(pane, 'Scorecard');
  const element = { ...extracted, props: { ...extracted.props, onShare: undefined, externalBoard: undefined } };
  const view = renderWithEffects(f, element);
  t.after(() => view.unmount());
  view.update({});
  await settle();
  return { f, element, view, tree: () => view.update({}) };
}

function scorecardShareButton(f, root, label = '分享战绩') {
  return f.find(root, (node) => node.type === 'button' && node.props?.['data-action'] === 'share-result' && node.props?.['aria-label'] === label);
}

function openScorecardShareModal(t, page, label = '分享战绩') {
  const trigger = scorecardShareButton(page.f, page.tree(), label);
  assert.ok(trigger, 'Scorecard header exposes Share result icon button');
  trigger.props.onClick();
  const modalEl = page.f.component(page.tree(), 'ShareCardModal');
  assert.ok(modalEl, 'clicking Share result opens ShareCardModal');
  const modal = renderWithEffects(page.f, modalEl);
  t.after(() => modal.unmount());
  return { modal, tree: () => modal.update(page.f.component(page.tree(), 'ShareCardModal')?.props || modalEl.props) };
}

test('[scorecard] renders unified Share result button and header refresh icon, preserves fresh dimensions while refreshing, and hides Share on provisional scores', async (t) => {
  const pendingRefresh = deferred();
  let detailCalls = 0;
  const detailedAttempt = {
    ...submitFinal,
    scorecard: JSON.stringify({ dimensions: { accuracy: 0.91 } }),
    scoringDetails: { summary: 'Detailed scoring summary' },
  };
  const page = await mountScorecard(t, {
    attempt: submitFinal,
    query: (input) => {
      if (input.action === 'challenge_leaderboard') return Promise.resolve({ ok: true, challengeId: 'fixture', topScore: 94.5, sampleCount: 12 });
      detailCalls += 1;
      return detailCalls === 1 ? Promise.resolve(detailedAttempt) : pendingRefresh.promise;
    },
  });
  const tree = page.tree();
  // Unified single share icon trigger in header, no bulky bottom refresh or 3 separate share buttons.
  assert.equal(page.f.btn(tree, '分享战绩'), undefined);
  assert.equal(page.f.btn(tree, '复制战绩摘要'), undefined);
  assert.equal(page.f.btn(tree, '复制分享图'), undefined);
  assert.equal(page.f.btn(tree, '下载 PNG'), undefined);
  assert.equal(page.f.btn(tree, '刷新结果'), undefined);

  // Subtle icon-only Share, Refresh, and Close buttons sit together in header actions.
  const headerActions = page.f.find(tree, (node) => node.props?.className === 'pg-score-heading-actions');
  assert.ok(headerActions);
  const shareIcon = scorecardShareButton(page.f, headerActions, '分享战绩');
  const refreshIcon = page.f.find(headerActions, (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果');
  const closeIcon = page.f.find(headerActions, (node) => node.type === 'button' && node.props?.['aria-label'] === '关闭评分详情');
  assert.ok(shareIcon && refreshIcon && closeIcon);
  assert.equal(refreshIcon.props.disabled, false);

  // Refreshing the same scope keeps fresh dimensions & details visible (no flicker/data loss).
  assert.match(text(tree), /0\.91/);
  const refreshPromise = refreshIcon.props.onClick();
  const busyTree = page.tree();
  const busyRefreshIcon = page.f.find(busyTree, (node) => node.type === 'button' && node.props?.['aria-label'] === '刷新此条提交结果');
  assert.equal(busyRefreshIcon.props.disabled, true);
  assert.equal(busyRefreshIcon.props['data-busy'], 'true');
  assert.match(text(busyTree), /0\.91/, 'preserves fresh dimensions while refreshing the same scope');
  assert.match(text(busyTree), /Detailed scoring summary/, 'preserves fresh feedback while refreshing');
  pendingRefresh.resolve({ ...detailedAttempt, scorecard: JSON.stringify({ dimensions: { accuracy: 0.95 } }) });
  await refreshPromise;
  assert.match(text(page.tree()), /0\.95/);

  // Provisional scores hide Share result.
  const provisional = await mountScorecard(t, {
    attempt: { ...submitFinal, scoringState: { state: 'provisional', scoreIsFinal: false, provisionalScore: 60 } },
  });
  assert.equal(scorecardShareButton(provisional.f, provisional.tree(), '分享战绩'), undefined);

  // English labels.
  const en = await mountScorecard(t, {
    browser: { localStorage: { getItem: (key) => (key.endsWith('language') ? 'en' : null) } },
  });
  assert.ok(scorecardShareButton(en.f, en.tree(), 'Share result'));
  const enRefresh = en.f.find(en.tree(), (node) => node.type === 'button' && node.props?.['aria-label'] === 'Refresh this submission');
  assert.ok(enRefresh);
});

test('[scorecard] ShareCardModal renders live preview, theme toggle, privacy note, Esc/backdrop close, and handles PNG copy & unsupported fallback', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const written = [];
  class FakeClipboardItem {
    constructor(data) { this.data = data; }
  }
  const env = mockScorecardExportDom(t, {
    clipboardWrite: async (items) => written.push(...items),
    ClipboardItemCtor: FakeClipboardItem,
  });

  const page = await mountScorecard(t, {
    attempt: {
      ...submitFinal,
      challengeTitle: 'Scorecard C:\\Users\\alice\\secret.py alice@example.com asp_tok99',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0.003, scoreMax: 0.00425 },
    },
    board: { ok: true, challengeId: 'fixture', topScore: 0.00425, sampleCount: 3 },
  });

  const share = openScorecardShareModal(t, page);
  let modalTree = share.tree();
  assert.ok(page.f.find(modalTree, (node) => node.props?.role === 'dialog' && node.props?.['aria-modal'] === 'true'));
  assert.equal(page.f.find(modalTree, (node) => node.props?.className === 'pg-share-preview-img')?.props?.src, 'data:image/png;base64,AAAA');
  assert.match(text(modalTree), /已自动脱敏，不含本地路径、账号与私密日志/);
  assert.ok(page.f.btn(modalTree, '复制分享图'));
  assert.ok(page.f.btn(modalTree, '下载 PNG'));
  assert.ok(page.f.btn(modalTree, '复制文字摘要'));

  // Quick Light/Dark theme switch updates the modal theme immediately.
  page.f.btn(modalTree, '深色').props.onClick();
  modalTree = share.tree();
  assert.equal(page.f.find(modalTree, (node) => node.props?.role === 'dialog').props['data-share-theme'], 'dark');
  page.f.btn(modalTree, '浅色').props.onClick();
  modalTree = share.tree();
  assert.equal(page.f.find(modalTree, (node) => node.props?.role === 'dialog').props['data-share-theme'], 'light');

  await page.f.btn(modalTree, '复制分享图').props.onClick();
  assert.equal(written.length, 1);
  assert.ok((await written[0].data['image/png']) instanceof Blob);
  const drawn = env.drawnTexts.join('\n');
  assert.ok(drawn.includes('0.003'));
  assert.match(drawn, /SOTA 0\.00425/);
  assert.doesNotMatch(drawn, /\/ 0\.00425/, 'omits / scoreMax denominator when SOTA is present');
  assert.doesNotMatch(drawn, /C:\\|Users|alice|secret\.py|@|asp_/i);

  modalTree = share.tree();
  const copyImgBtn = page.f.find(modalTree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制分享图');
  assert.equal(copyImgBtn?.props?.['data-copied'], 'true');
  assert.equal(text(copyImgBtn), '✓ 已复制');
  assert.doesNotMatch(copyImgBtn?.props?.className || '', /\bpg-primary\b/, 'copy image button reuses neutral pg-submit-copy style');
  assert.equal(page.f.find(modalTree, (node) => node.props?.className?.includes('pg-score-share-status')), undefined, 'success feedback renders inside button instead of floating line');
  assert.equal(text(page.f.find(modalTree, (node) => node.props?.role === 'status')), '已复制分享图');

  // Escape key closes modal and clears pending timer cleanly.
  env.dispatchKey({ key: 'Escape' });
  assert.equal(page.f.component(page.tree(), 'ShareCardModal'), undefined, 'Escape closes ShareCardModal');
  share.modal.unmount();

  // Backdrop click closes modal.
  const reopened = openScorecardShareModal(t, page);
  const backdrop = page.f.find(reopened.tree(), (node) => node.props?.['data-share-modal-backdrop'] === 'true');
  const fakeBackdropNode = {};
  backdrop.props.onClick({ target: fakeBackdropNode, currentTarget: fakeBackdropNode });
  assert.equal(page.f.component(page.tree(), 'ShareCardModal'), undefined, 'backdrop click closes ShareCardModal');
  reopened.modal.unmount();

  // Switching attempt closes an open ShareCardModal.
  const beforeSwitch = openScorecardShareModal(t, page);
  const nextProps = { row: { ...page.element.props.row, attempt: submitOlder, observation: 'older-share' } };
  page.view.update(nextProps);
  await settle();
  assert.equal(page.f.component(page.view.update(nextProps), 'ShareCardModal'), undefined);
  beforeSwitch.modal.unmount();

  // Clipboard image write unsupported -> clear bilingual fallback message, timer cleaned on unmount.
  delete globalThis.ClipboardItem;
  const fallbackPage = await mountScorecard(t);
  const fallbackShare = openScorecardShareModal(t, fallbackPage);
  await fallbackPage.f.btn(fallbackShare.tree(), '复制分享图').props.onClick();
  const fallbackTree = fallbackShare.tree();
  assert.equal(
    text(fallbackPage.f.find(fallbackTree, (node) => node.props?.className?.includes('pg-score-share-status'))),
    '剪贴板不支持图片，请点下载 PNG',
  );
  fallbackShare.modal.unmount();
  const writesAfterUnmount = fallbackPage.f.stateWrites.length;
  t.mock.timers.tick(6000);
  assert.equal(fallbackPage.f.stateWrites.length, writesAfterUnmount, 'unmount cancelled fallback share status timer');
});

test('[scorecard] Download PNG in ShareCardModal triggers object-URL download, defers URL revocation, and resets status after timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = mockScorecardExportDom(t);
  const page = await mountScorecard(t);
  const share = openScorecardShareModal(t, page);

  await page.f.btn(share.tree(), '下载 PNG').props.onClick();
  assert.deepEqual(env.downloads, [{ href: 'blob:scorecard-export-1', download: 'playground-fixture-21.png' }]);
  assert.deepEqual(env.revokedUrls, [], 'defers ObjectURL revocation to a later macrotask');

  const tree = share.tree();
  const dlBtn = page.f.find(tree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '下载 PNG');
  assert.equal(dlBtn?.props?.['data-copied'], 'true');
  assert.equal(text(dlBtn), '✓ 已下载');
  assert.equal(page.f.find(tree, (node) => node.props?.className?.includes('pg-score-share-status')), undefined);
  assert.equal(text(page.f.find(tree, (node) => node.props?.role === 'status')), '已保存 PNG');

  t.mock.timers.tick(1000);
  assert.deepEqual(env.revokedUrls, ['blob:scorecard-export-1']);

  t.mock.timers.tick(2000);
  const resetDlBtn = page.f.find(share.tree(), (node) => node.type === 'button' && node.props?.['data-copy-label'] === '下载 PNG');
  assert.equal(resetDlBtn?.props?.['data-copied'], undefined);
  assert.equal(text(resetDlBtn), '下载 PNG');
});

test('[scorecard] overlapping text/image copy requests in ShareCardModal share one channel and late async completion after scope change or unmount is ignored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const textWrite = deferred();
  let imageWrite = deferred();
  class FakeClipboardItem {
    constructor(data) { this.data = data; }
  }
  mockScorecardExportDom(t, {
    clipboardWriteText: () => textWrite.promise,
    clipboardWrite: () => imageWrite.promise,
    ClipboardItemCtor: FakeClipboardItem,
  });

  const page = await mountScorecard(t);
  const share = openScorecardShareModal(t, page);

  // 1. Start summary text copy, then immediately supersede with Copy image.
  const pendingText = page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  const pendingImage = page.f.btn(share.tree(), '复制分享图').props.onClick();
  imageWrite.resolve();
  await pendingImage;

  // Late completion of the superseded summary copy must not touch copyResult or conflict with role="status".
  textWrite.resolve();
  await pendingText;

  let tree = share.tree();
  const imgBtn = page.f.find(tree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制分享图');
  const txtBtn = page.f.find(tree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制文字摘要');
  assert.equal(imgBtn?.props?.['data-copied'], 'true');
  assert.equal(text(imgBtn), '✓ 已复制');
  assert.equal(txtBtn?.props?.['data-copied'], undefined);
  assert.equal(text(txtBtn), '复制文字摘要');
  assert.equal(text(page.f.find(tree, (node) => node.props?.role === 'status')), '已复制分享图');

  // 2. Start Copy image, supersede with summary copy (which resolves immediately), then resolve stale image write late.
  imageWrite = deferred();
  globalThis.navigator.clipboard.writeText = async () => {};
  const staleImage = page.f.find(share.tree(), (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制分享图').props.onClick();
  await page.f.btn(share.tree(), '复制文字摘要').props.onClick();
  imageWrite.resolve();
  await staleImage;

  tree = share.tree();
  assert.equal(page.f.find(tree, (node) => node.props?.className?.includes('pg-score-share-status')), undefined);
  assert.equal(page.f.find(tree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制文字摘要')?.props?.['data-copied'], 'true');
  assert.equal(page.f.find(tree, (node) => node.type === 'button' && node.props?.['data-copy-label'] === '复制分享图')?.props?.['data-copied'], undefined);
  assert.equal(text(page.f.find(tree, (node) => node.props?.role === 'status')), '已复制战绩摘要');

  // 3. Late async completion after theme/scope change is ignored and schedules no timers.
  imageWrite = deferred();
  const preSwitch = page.f.btn(share.tree(), '复制分享图').props.onClick();
  page.f.btn(share.tree(), '深色').props.onClick();
  share.tree();
  const writesAfterSwitch = page.f.stateWrites.length;
  imageWrite.resolve();
  await preSwitch;
  t.mock.timers.tick(5000);
  assert.equal(page.f.stateWrites.length, writesAfterSwitch, 'late async completion after scope change performs no state writes');
  assert.equal(page.f.find(share.tree(), (node) => node.props?.className?.includes('pg-score-share-status')), undefined);

  // 4. Late async completion after unmount is ignored and schedules no timers.
  imageWrite = deferred();
  const preUnmount = page.f.btn(share.tree(), '复制分享图').props.onClick();
  share.modal.unmount();
  const writesAfterUnmount = page.f.stateWrites.length;
  imageWrite.resolve();
  await preUnmount;
  t.mock.timers.tick(5000);
  assert.equal(page.f.stateWrites.length, writesAfterUnmount, 'late async completion after unmount performs no state writes');
});

test('[scorecard] ShareCardModal distinguishes clipboard permission denied, render failure, and encode failure from unsupported clipboard', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  class FakeClipboardItem {
    constructor(data) { this.data = data; }
  }

  // Permission denied
  mockScorecardExportDom(t, {
    clipboardWrite: async () => { throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' }); },
    ClipboardItemCtor: FakeClipboardItem,
  });
  const deniedPage = await mountScorecard(t);
  const deniedShare = openScorecardShareModal(t, deniedPage);
  await deniedPage.f.btn(deniedShare.tree(), '复制分享图').props.onClick();
  let status = deniedPage.f.find(deniedShare.tree(), (node) => node.props?.className?.includes('pg-score-share-status'));
  assert.equal(status.props['data-tone'], 'warning');
  assert.equal(text(status), '剪贴板权限被拒绝，请允许写入或点下载 PNG');

  // Canvas render failure (getContext returns null) -> error, never blames clipboard or tells user to click Download PNG
  mockScorecardExportDom(t, {
    allowContext: false,
    clipboardWrite: async () => {},
    ClipboardItemCtor: FakeClipboardItem,
  });
  const renderFailPage = await mountScorecard(t);
  const renderFailShare = openScorecardShareModal(t, renderFailPage);
  await renderFailPage.f.btn(renderFailShare.tree(), '复制分享图').props.onClick();
  status = renderFailPage.f.find(renderFailShare.tree(), (node) => node.props?.className?.includes('pg-score-share-status'));
  assert.equal(status.props['data-tone'], 'error');
  assert.equal(text(status), '分享图生成失败，请稍后重试。');
  assert.doesNotMatch(text(status), /剪贴板|下载 PNG/);

  // PNG encoding failure (toBlob returns null) -> error, never tells user to click Download PNG
  mockScorecardExportDom(t, {
    blobNull: true,
    clipboardWrite: async () => {},
    ClipboardItemCtor: FakeClipboardItem,
  });
  const encodeFailPage = await mountScorecard(t);
  const encodeFailShare = openScorecardShareModal(t, encodeFailPage);
  await encodeFailPage.f.btn(encodeFailShare.tree(), '复制分享图').props.onClick();
  status = encodeFailPage.f.find(encodeFailShare.tree(), (node) => node.props?.className?.includes('pg-score-share-status'));
  assert.equal(status.props['data-tone'], 'error');
  assert.equal(text(status), '分享图编码失败，请稍后重试。');
  assert.doesNotMatch(text(status), /剪贴板|下载 PNG/);
});
