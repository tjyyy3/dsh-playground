import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabelled,
  challengeCard,
  challengeDetail,
  clientFixture,
  findAll,
  settle,
  text,
} from './harness.mjs';

test('catalog progress uses linked controller rows and confirmed current-account history', async () => {
  const { challengeProgress, progressSummary } = await import("../../src/client/catalog/progress.js");
  const zh = (text) => text;
  const base = 'https://play.example.test';
  const rows = [
    { challenge: { id: 'c', baseUrl: base + '/api' }, state: 'running' },
    { challenge: { id: 'c', baseUrl: base }, state: 'ended' },
    { challenge: { id: 'other', baseUrl: base }, state: 'running' },
    { challenge: { id: 'c', baseUrl: 'https://other.example.test' }, state: 'running' },
  ];
  const sessions = [
    { projectionValues: { playgroundTask: { task: { challengeId: 'c', baseUrl: base } } } },
    { projectionValues: { playgroundTask: { task: { challengeId: 'c', baseUrl: base, mode: 'author' } } } },
  ];
  const account = 'account-a';
  const item = { challengeId: 'c', authorId: account, scoringState: { displayScore: 0, scoreIsFinal: true } };
  const history = { items: [item], nextCursor: '3', submissionCounts: { lifetime: 2 } };
  const progress = challengeProgress('c', rows, sessions, history, base, account);
  assert.deepEqual(progress, { workspace: { controllers: 2, running: 1, unknown: false, participation: 1 }, submissions: 2, partial: false, score: 0 });
  assert.deepEqual(progressSummary(challengeProgress('c', rows, sessions, undefined, base, account), zh),
    [{ text: '本地 · 主控任务 2 个 · 1 个运行中', tone: 'running' }]);
  assert.deepEqual(progressSummary(progress, zh), [
    { text: '本地 · 主控任务 2 个 · 1 个运行中', tone: 'running' },
    { text: '本账号 · 已提交 2 次 · 最近 0 分（最终）', tone: 'result' },
  ]);
  const partial = { items: [{ ...item, scoringState: { displayScore: 71.5, scoreIsFinal: false } }], partial: { reasons: ['history_incomplete'] } };
  assert.deepEqual(progressSummary(challengeProgress('c', [], [], partial, base, account), zh),
    [{ text: '本账号 · 至少已提交 1 次', tone: 'result' }]);
  assert.equal(challengeProgress('c', rows, sessions, undefined, 'https://other.example.test', account).workspace.participation, 0);
});

test('catalog progress shows only the sources with activity for the active account and workspace', async () => {
  const { challengeProgress, progressSummary } = await import("../../src/client/catalog/progress.js");
  const zh = (text) => text;
  const base = 'https://play.example.test';
  const rows = [{ challenge: { id: 'c', baseUrl: base }, state: 'ended' }];
  const history = {
    items: [{ challengeId: 'c', authorId: 'account-a', scoringState: { displayScore: 71.5, scoreIsFinal: true } }],
    submissionCounts: { lifetime: 2 },
  };
  const local = { text: '本地 · 主控任务 1 个', tone: 'neutral' };
  const account = { text: '本账号 · 已提交 2 次 · 最近 71.5 分（最终）', tone: 'result' };
  assert.deepEqual(progressSummary(challengeProgress('c', rows, [], history, base, 'account-a'), zh), [local, account]);
  assert.deepEqual(progressSummary(challengeProgress('c', [], [], history, base, 'account-a'), zh), [account]);
  assert.deepEqual(progressSummary(challengeProgress('c', rows, [], history, base, 'account-b'), zh), [local]);
  assert.deepEqual(progressSummary(challengeProgress('c', rows, [], history, base), zh), [local]);
  assert.deepEqual(progressSummary(challengeProgress('c', [], [], history, base, 'account-b'), zh), []);
  assert.deepEqual(progressSummary(challengeProgress('c', [], [], undefined, base, 'account-a'), zh), []);
});

async function catalogProgressFixture(t, counts) {
  const f = await clientFixture(t);
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  const account = 'account-a';
  const webBase = 'https://play.bohrium.com';
  const cards = Object.keys(counts).map((id) => ({ ...challengeCard, id, title: id, titleZh: id }));
  const taskSessions = cards.map(({ id }) => ({ projectionValues: { playgroundTask: {
    task: { challengeId: id, baseUrl: webBase }, attemptIds: [1],
  } } }));
  const historyReads = [];
  const progress = (challengeId) => ({ ok: true, items: [{ authorId: account, challengeId }],
    submissionCounts: { lifetime: counts[challengeId] } });
  const query = async (input) => {
    if (input.action === 'catalog') return { ok: true, webBase, challenges: { items: cards } };
    if (input.action === 'challenge') return challengeDetail();
    historyReads.push(input);
    if (input.action === 'my_attempts') return progress(input.challengeId);
    assert.equal(input.action, 'my_attempts_summary');
    return { ok: true, byId: Object.fromEntries(cards.map(({ id }) => [id, progress(id)])) };
  };
  const workbench = f.registrations.get('playground.library');
  const tree = f.render(workbench.Component, { ...workbench.definition.inject(), libraryOnly: true, section: 'catalog', query,
    useSessions: (select) => select({ ids: [], byId: {} }) });
  const panel = f.find(tree, (node) => node.type?.name === 'CatalogPanel');
  const renderCatalog = () => {
    f.effects.length = 0;
    return f.render(panel.type, { ...panel.props, query, account, webBase, taskSessions });
  };
  let effects = [];
  const update = async () => {
    renderCatalog();
    effects = f.effects.splice(0).map((effect, index) => {
      const old = effects[index];
      if (old?.deps && effect.deps?.length === old.deps.length &&
        effect.deps.every((value, i) => Object.is(value, old.deps[i]))) return old;
      old?.cleanup?.();
      return { deps: effect.deps, cleanup: effect() };
    });
    await settle();
  };
  t.after(() => effects.forEach(({ cleanup }) => cleanup?.()));
  await update();
  await update();
  return { f, renderCatalog, historyReads, update };
}

test('[review-135] opening a tracked challenge refreshes its lifetime submission count', async (t) => {
  const counts = { [challengeCard.id]: 1 };
  const { f, renderCatalog, historyReads, update } = await catalogProgressFixture(t, counts);
  assert.match(text(renderCatalog()), /已提交 1 次/);
  assert.equal(historyReads.length, 1);
  counts[challengeCard.id] = 2;
  f.find(renderCatalog(), buttonLabelled('查看详情')).props.onClick();
  await update();
  const detail = f.find(renderCatalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  const drawer = await f.mount(detail);
  const section = f.find(drawer, (node) => node.props?.['aria-label'] === '我的进度 · 当前账号');
  assert.deepEqual(findAll(section, (node) => node.type === 'dd').map(text), ['2']);
  assert.deepEqual(historyReads.slice(1), [{ action: 'my_attempts', challengeId: challengeCard.id, limit: 1 }]);
});

test('[review-135] three tracked catalog cards show distinct counts from one history query', async (t) => {
  const counts = { alpha: 1, beta: 4, gamma: 9 };
  const { renderCatalog, historyReads } = await catalogProgressFixture(t, counts);
  const cards = findAll(renderCatalog(), (node) => node.type === 'article');
  assert.deepEqual(cards.map((card) => [card.props.key,
    text(findAll(card, (node) => node.props?.className === 'pg-challenge-progress')[0])]),
  Object.entries(counts).map(([id, count]) => [id, `本账号 · 已提交 ${count} 次`]));
  assert.equal(historyReads.length, 1);
});

test('catalog and drawer isolate account history when switching accounts on the same platform and signing out', async (t) => {
  const f = await clientFixture(t);
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  const baseUrl = 'https://play.bohrium.com';
  const challengeId = challengeCard.id;
  const controllerRows = [{ childId: 'a-child', challenge: { id: challengeId, baseUrl }, state: 'running' }];
  const session = { id: 'a-task', projectionValues: { playgroundTask: {
    task: { challengeId, baseUrl, mode: 'participate' }, attemptIds: [100],
  } } };
  const reads = [];
  const query = (input, signal) => {
    if (input.action === 'catalog') return Promise.resolve({ ok: true, webBase: baseUrl, challenges: { items: [challengeCard] } });
    if (input.action === 'challenge') return Promise.resolve(challengeDetail());
    if (input.action === 'my_attempts_summary' || input.action === 'my_attempts') {
      return new Promise((resolve) => reads.push({ signal, resolve, input }));
    }
    assert.fail(input.action);
  };
  const workbench = f.registrations.get('playground.library');
  const props = { ...workbench.definition.inject(), libraryOnly: true, section: 'catalog', query, controllerRows,
    useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session } }), handoff: { start: () => {} } };
  let account = 'account-a';
  const catalog = () => f.find(f.render(workbench.Component, { ...props, account }), (node) => node.type?.name === 'CatalogPanel');
  const renderCatalog = () => {
    const panel = catalog();
    f.effects.length = 0;
    return f.render(panel.type, panel.props);
  };
  const cleanups = [];
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  const readHistory = async (expectedAccount, drawer = false) => {
    const index = Number(drawer);
    cleanups[index]?.();
    renderCatalog();
    const effect = f.effects.filter((item) => item.deps?.[0] === true && item.deps[1] === expectedAccount)[index];
    assert.ok(effect);
    cleanups[index] = effect();
    await settle();
  };
  const answer = async (read, authorId, count, score) => {
    const history = { items: [{ authorId, challengeId, scoringState: { displayScore: score, scoreIsFinal: true } }],
      submissionCounts: { lifetime: count } };
    if (read.input.action === 'my_attempts') {
      assert.equal(read.input.challengeId, challengeId);
      read.resolve({ ok: true, ...history });
    } else {
      assert.deepEqual(read.input, { action: 'my_attempts_summary' });
      read.resolve({ ok: true, byId: { [challengeId]: history } });
    }
    await settle();
  };
  const detailNode = () => f.find(renderCatalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  const drawer = () => {
    const node = detailNode();
    return f.render(node.type, node.props);
  };
  const metrics = (label) => {
    const section = f.find(drawer(), (node) => node.props?.['aria-label'] === label);
    return findAll(section, (node) => node.type === 'dd').map(text);
  };

  const progressLines = () => findAll(renderCatalog(), (node) => node.props?.className === 'pg-challenge-progress').map(text);
  const local = '本地 · 主控任务 1 个 · 1 个运行中';

  await f.mount(catalog());
  await readHistory(account);
  await answer(reads[0], account, 2, 71.5);
  assert.deepEqual(progressLines(), [local, '本账号 · 已提交 2 次 · 最近 71.5 分（最终）']);
  f.find(renderCatalog(), buttonLabelled('查看详情')).props.onClick();
  await f.mount(detailNode());
  await readHistory(account, true);
  await answer(reads[1], account, 2, 71.5);
  assert.deepEqual(metrics('我的进度 · 当前账号'), ['2']);
  assert.deepEqual(metrics('本地任务'), ['1', '1']);

  account = 'account-b';
  assert.doesNotMatch(text(renderCatalog()), /71.5/);
  assert.deepEqual(metrics('我的进度 · 当前账号'), ['—']);
  await readHistory(account);
  await readHistory(account, true);
  assert.ok(reads.slice(0, 2).every((read) => read.signal.aborted));
  await answer(reads[2], account, 3, 92);
  await answer(reads[3], account, 3, 92);
  assert.deepEqual(progressLines(), [local, '本账号 · 已提交 3 次 · 最近 92 分（最终）']);
  assert.deepEqual(metrics('我的进度 · 当前账号'), ['3']);
  assert.deepEqual(metrics('本地任务'), ['1', '1']);

  await readHistory(account);
  await readHistory(account, true);
  const pending = reads.slice(4);
  account = undefined;
  assert.deepEqual(progressLines(), [local]);
  assert.deepEqual(metrics('我的进度 · 当前账号'), ['—']);
  assert.deepEqual(metrics('本地任务'), ['1', '1']);
  await readHistory(account);
  await readHistory(account, true);
  assert.ok(pending.every((read) => read.signal.aborted));
  for (const read of pending) await answer(read, 'account-b', 4, 99);
  assert.doesNotMatch(text(renderCatalog()), /99 分/);
  assert.deepEqual(metrics('我的进度 · 当前账号'), ['—']);
  assert.equal(reads.length, 6);
});

test('catalog progress rejects unverified history returned during an account change', async () => {
  const { challengeProgress } = await import("../../src/client/catalog/progress.js");
  const item = { challengeId: 'c', authorId: 'account-a', scoringState: { scoreIsFinal: true, displayScore: 71.5 } };
  const history = { items: [item], submissionCounts: { lifetime: 2 } };
  const base = 'https://play.example.test';
  for (const [result, account] of [
    [history, 'account-b'],
    [history, undefined],
    [{ ...history, items: [{ ...item, authorId: undefined }] }, 'account-a'],
    [{ ...history, items: [{ ...item, challengeId: 'other' }] }, 'account-a'],
    [{ ...history, items: [] }, 'account-a'],
  ]) {
    const progress = challengeProgress('c', [], [], result, base, account);
    assert.equal(progress.submissions, undefined);
    assert.equal(progress.score, undefined);
  }
});

test('[t9-revisit] catalog cards and detail drawer detect cross-workspace submissions and dispatch in prefill mode', async (t) => {
  const f = await clientFixture(t);
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  const account = 'account-a';
  const webBase = 'https://play.bohrium.com';
  const attempted = { ...challengeCard, id: 'dpa-mtt-s5000-400f6b3d', title: 'DPA S5000', titleZh: 'DPA 加速赛' };
  const fresh = { ...challengeCard, id: 'fresh-challenge', title: 'Fresh', titleZh: '全新赛题' };
  const dispatches = [];
  const handoff = { state: {}, start: (payload, context, options) => dispatches.push({ payload, context, options }) };
  const query = async (input) => {
    if (input.action === 'catalog') return { ok: true, webBase, challenges: { items: [attempted, fresh] } };
    if (input.action === 'challenge') return challengeDetail({ id: input.challengeId, title: attempted.title, titleZh: attempted.titleZh });
    if (input.action === 'my_attempts_summary') {
      return {
        ok: true,
        byId: {
          [attempted.id]: {
            items: [{ id: 180012, authorId: account, challengeId: attempted.id, scoringState: { scoreIsFinal: true, displayScore: 81.5 } }],
            submissionCounts: { lifetime: 3 },
          },
        },
      };
    }
    if (input.action === 'my_attempts') {
      return {
        ok: true,
        items: [{ id: 180012, authorId: account, challengeId: input.challengeId, scoringState: { scoreIsFinal: true, displayScore: 81.5 } }],
        submissionCounts: { lifetime: 3 },
      };
    }
    assert.fail(`unexpected action: ${input.action}`);
  };
  const workbench = f.registrations.get('playground.library');
  const tree = f.render(workbench.Component, {
    ...workbench.definition.inject(),
    libraryOnly: true,
    section: 'catalog',
    query,
    handoff,
    account,
    webBase,
    useSessions: (select) => select({ ids: [], byId: {} }),
  });
  const panel = f.find(tree, (node) => node.type?.name === 'CatalogPanel');
  const renderCatalog = () => {
    f.effects.length = 0;
    return f.render(panel.type, { ...panel.props, query, account, webBase, taskSessions: [], controllerRows: [] });
  };
  let effects = [];
  const update = async () => {
    const out = renderCatalog();
    effects = f.effects.splice(0).map((effect, index) => {
      const old = effects[index];
      if (old?.deps && effect.deps?.length === old.deps.length && effect.deps.every((v, i) => Object.is(v, old.deps[i]))) return old;
      old?.cleanup?.();
      return { deps: effect.deps, cleanup: effect() };
    });
    await settle();
    return out;
  };
  t.after(() => effects.forEach(({ cleanup }) => cleanup?.()));
  await update();
  await update();
  const catalogTree = renderCatalog();
  const cards = findAll(catalogTree, (node) => node.type === 'article');
  const attemptedBtn = f.find(cards[0], (node) => node.type?.name === 'DispatchChallengeButton');
  const freshBtn = f.find(cards[1], (node) => node.type?.name === 'DispatchChallengeButton');
  assert.match(text(f.render(attemptedBtn.type, attemptedBtn.props)), /继续交给主控（预填）/);
  assert.match(text(f.render(freshBtn.type, freshBtn.props)), /交给主控/);
  f.render(attemptedBtn.type, attemptedBtn.props).props.onClick();
  assert.equal(dispatches.length, 1);
  assert.deepEqual(dispatches[0].payload.revisit, { bestScore: 81.5, submissionCount: 3, latestAttemptId: 180012 });

  // Opening detail drawer also preserves revisit prefill mode.
  f.find(cards[0], buttonLabelled('查看详情')).props.onClick();
  await update();
  const detailNode = f.find(renderCatalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  const drawerTree = await f.mount(detailNode);
  const drawerDispatch = f.find(drawerTree, (node) => node.type?.name === 'DispatchChallengeButton');
  assert.match(text(f.render(drawerDispatch.type, drawerDispatch.props)), /继续交给主控（预填）/);
});
