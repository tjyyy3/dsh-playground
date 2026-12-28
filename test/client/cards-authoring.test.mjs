import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buttonLabeled,
  clientFixture,
  findAll,
  localizedFixture,
  text,
  view,
} from './harness.mjs';

const legacyAuth = { playgroundAuth: { authenticated: false, user: { email: 'private@example.test' }, cli: { token: 'private-token' } } };

const legacyCatalog = { playgroundCatalog: { competitions: { total: 2 }, challenges: { total: 1, items: [{ title: 'Synthetic challenge' }] } }, authorization: 'private-token' };

test('controller initialization keeps its welcome while association updates render a compact status', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground-controller').Component;
  const render = (kind, value) => f.render(Card, { node: { outcome: { kind, text: JSON.stringify(value) } } });
  const welcome = render('success', { playgroundController: { sessionId: 'controller' } });
  assert.match(text(welcome), /Playground 工作区主控.*可以先和主控讨论题意/);
  assert.ok(f.find(welcome, (node) => node.type === 'h3'));
  const update = render('success', { playgroundControllerAssociation: {
    challenge: { id: 'example', title: 'A challenge' }, collaboration: { statusLine: 'Reviewing\nresults', goal: 'Unused goal' },
  } });
  assert.match(text(update), /已同步子任务协作关联.*A challenge · Reviewing results/);
  assert.doesNotMatch(text(update), /工作区主控|可以先和主控|Unused goal/);
  assert.equal(f.find(update, (node) => node.type === 'h3' || node.type === 'p'), undefined);
  assert.match(update.props.className, /pg-controller-sync/);
  assert.match(text(render('error', { playgroundControllerAssociation: {} })), /请从 Playground 工作台打开或创建/);
});

test('controller status handles sparse associations and malformed outcomes without repeating the welcome', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground-controller').Component;
  for (const association of [null, {}, { challenge: { id: 'example' }, collaboration: { goal: 'Review plan' } }]) {
    const tree = f.render(Card, { node: { outcome: { kind: 'success', text: JSON.stringify({ playgroundControllerAssociation: association }) } } });
    assert.match(text(tree), /已同步子任务协作关联/);
    assert.doesNotMatch(text(tree), /工作区主控|可以先和主控/);
  }
  for (const value of ['bad-json', 'null', '[]', '{}']) {
    assert.equal(f.render(Card, { node: { outcome: { kind: 'success', text: value } } }), null);
    assert.match(text(f.render(Card, { node: { outcome: { kind: 'error', text: value } } })), /请从 Playground 工作台/);
  }
});

test('challenge cards show a plain summary and concise actions without changing the task request', async (t) => {
  const f = await clientFixture(t);
  const requests = [];
  const Card = f.registrations.get('playground_get_challenge').Component;
  const data = { ok: true, id: 'example', title: 'A full challenge title', summary: '# Goal\nBuild **accurate** [models](https://example.test/docs).\n```js\nhidden code\n```\nUse `data`.',
    description: 'Unused description', content: 'Full statement' };
  const card = f.render(Card, { phase: 'result', toolName: 'playground_get_challenge', sessionId: 'source', requestTask: (value) => requests.push(value), block: { meta: { playground: data } } });
  const excerpt = f.find(card, (node) => node.props?.className === 'pg-tool-challenge-excerpt');
  assert.equal(text(excerpt), 'Goal Build accurate models. Use data.');
  assert.equal(text(f.find(card, (node) => node.type === 'h3')), data.title);
  const actions = f.find(card, (node) => node.props?.className === 'pg-tool-challenge-actions');
  const start = f.find(actions, (node) => node.type?.name === 'StartTaskButton');
  const button = f.render(start.type, start.props);
  assert.equal(text(button).trim(), '开始参赛任务');
  button.props.onClick();
  assert.deepEqual(requests, [{ id: data.id, title: data.title, mode: 'participate', sessionId: 'source' }]);
  const details = f.find(actions, (node) => node.type === 'details');
  assert.equal(details.props.open, undefined);
  assert.equal(text(f.find(details, (node) => node.type === 'summary')).trim(), '查看完整题面');
  assert.equal(text(f.find(details, (node) => node.type === 'pre')), 'Full statement');
});

test('challenge excerpts respect access gating, text fallbacks and the character limit', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground_get_challenge').Component;
  const excerpt = (fields) => f.find(f.render(Card, { phase: 'result', toolName: 'playground_get_challenge',
    block: { meta: { playground: { ok: true, id: 'example', ...fields } } } }), (node) => node.props?.className === 'pg-tool-challenge-excerpt');
  assert.equal(text(excerpt({ description: 'A **description**' })), 'A description');
  assert.equal(text(excerpt({ summary: ' ', description: {}, content: '> Plain\n\ntext' })), 'Plain text');
  assert.equal(excerpt({ summary: 'Private summary', contentGated: true }), undefined);
  assert.equal(excerpt({ summary: {}, content: 42 }), undefined);
  const long = text(excerpt({ summary: '🧪'.repeat(200) }));
  assert.equal(Array.from(long).length, 160);
  assert.ok(long.endsWith('…'));
  assert.doesNotMatch(long, /\uFFFD/);
});

test('challenge list task buttons retain titles to distinguish their requests', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground_list_challenges').Component;
  const tree = f.render(Card, { phase: 'result', toolName: 'playground_list_challenges', requestTask: () => {},
    block: { meta: { playground: { ok: true, items: [{ id: 'a', title: 'First challenge' }, { id: 'b', title: 'Second challenge' }] } } } });
  const actions = f.find(tree, (node) => node.props?.className === 'pg-actions');
  const labels = actions.props.children.flat().map((node) => text(f.render(node.type, node.props)).trim());
  assert.deepEqual(labels, ['开始参赛任务 · First challenge', '开始参赛任务 · Second challenge']);
});

test('legacy auth/catalog records from the playground command render nothing', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  for (const value of [legacyAuth, legacyCatalog]) {
    const node = { name: 'playground', outcome: { kind: 'success', text: JSON.stringify(value) } };
    // Payload present, with and without args.
    assert.equal(f.render(Card, { node }), null);
    assert.equal(f.render(Card, { node: { ...node, args: '{"action":"auth"}' } }), null);
  }
  // A null payload still counts as a legacy record.
  for (const key of ['playgroundAuth', 'playgroundCatalog']) {
    assert.equal(f.render(Card, { node: { name: 'playground', outcome: { kind: 'success', text: JSON.stringify({ [key]: null }) } } }), null);
  }
});

test('failed, interrupted and unparseable legacy auth/catalog leftovers render nothing', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  for (const action of ['auth', 'catalog']) {
    const args = JSON.stringify({ action });
    const render = (outcome) => f.render(Card, { node: { name: 'playground', args, outcome } });
    assert.equal(render({ kind: 'error', text: 'Bearer private-token' }), null);
    assert.equal(render({ kind: 'error', text: JSON.stringify({ ok: false, error: { code: 'authentication_required', message: 'x' } }) }), null);
    assert.equal(render(null), null);
    assert.equal(render(undefined), null);
    assert.equal(render({ kind: 'success', text: '{bad-json' }), null);
    assert.equal(render({ kind: 'success', text: '' }), null);
  }
});

test('historical playground-auth-login cards still show summaries and inert safe details', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  assert.equal(f.registrations.get('playground-auth-login').Component, Card);
  for (const [value, expected] of [
    [legacyAuth, '未登录'],
    [{ playgroundAuth: { authenticated: true } }, 'Playground 身份已确认'],
    [legacyCatalog, '共 2 个比赛、1 道赛题'],
  ]) {
    const tree = f.render(Card, { node: { name: 'playground-auth-login', outcome: { kind: 'success', text: JSON.stringify(value) } } });
    assert.match(text(tree), /Playground 登录/);
    assert.match(text(tree), new RegExp(expected));
    assert.ok(f.find(tree, (node) => node.type === 'details'));
    assert.equal(f.find(tree, (node) => node.props?.onClick || node.props?.onToggle), undefined);
    assert.doesNotMatch(text(tree), /private-token|private@example/);
  }
});

test('workflow, login and confirmation records are never hidden as legacy queries', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  const workflow = f.render(Card, { node: { name: 'playground', args: '{"action":"start"}',
    outcome: { kind: 'success', text: JSON.stringify({ sessionId: 'S', playgroundWorkflow: { kind: 'start', task: { title: 'Synthetic' } } }) } } });
  assert.match(text(workflow), /创建任务对话/);
  // Workflow wins even if a legacy auth/catalog field is also present.
  // The assertions target the workflow fact (task title) rather than the label, which a payload key can override.
  const mixed = f.render(Card, { node: { name: 'playground', outcome: { kind: 'success',
    text: JSON.stringify({ ...legacyAuth, playgroundWorkflow: { kind: 'start', task: { title: 'Synthetic' } } }) } } });
  assert.notEqual(mixed, null);
  assert.match(text(mixed), /Synthetic/);
  // Even a legacy action in args does not hide a record that carries a workflow result.
  const mixedAction = f.render(Card, { node: { name: 'playground', args: '{"action":"auth"}', outcome: { kind: 'success',
    text: JSON.stringify({ playgroundWorkflow: { kind: 'start', task: { title: 'Synthetic' } } }) } } });
  assert.notEqual(mixedAction, null);
  assert.match(text(mixedAction), /Synthetic/);
  // The explicit login action keeps its card for both outcomes.
  const login = f.render(Card, { node: { name: 'playground-auth-login', args: '{"action":"auth"}', outcome: { kind: 'success', text: JSON.stringify(legacyAuth) } } });
  assert.match(text(login), /Playground 登录/);
  const loginError = f.render(Card, { node: { name: 'playground-auth-login', args: '{"action":"auth"}', outcome: { kind: 'error', text: '未找到 Playground CLI。请先安装 CLI。' } } });
  assert.match(text(loginError), /Playground 登录.*未完成/);
  const confirm = f.render(f.registrations.get('playground-confirm').Component, { node: { name: 'playground-confirm', outcome: { kind: 'success', text: JSON.stringify(legacyAuth) } } });
  assert.match(text(confirm), /确认提交/);
});

test('playground records with non-legacy actions render when pending, failed or unparseable', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  for (const [action, label] of [['check', /检查提交材料/], ['results', /查询评测结果/], ['start', /创建任务对话/],
    ['mode', /切换工作模式/], ['cancel', /取消提交准备/], ['context', /任务上下文/]]) {
    const args = JSON.stringify({ action });
    const render = (outcome) => f.render(Card, { node: { name: 'playground', args, outcome } });
    const pending = render(null);
    assert.match(text(pending), label);
    assert.match(text(pending), /尚未完成/);
    const failed = render({ kind: 'error', text: 'Bearer private-token' });
    assert.match(text(failed), label);
    assert.match(text(failed), /未完成/);
    assert.doesNotMatch(text(failed), /private-token/);
    assert.match(text(render({ kind: 'success', text: '{bad-json' })), label);
  }
  // Unknown or missing action also stays visible.
  assert.notEqual(f.render(Card, { node: { name: 'playground', args: '{"action":"mystery"}', outcome: null } }), null);
  assert.notEqual(f.render(Card, { node: { name: 'playground', outcome: null } }), null);
});

test('command cards show plugin failure reasons but hide credentials and local paths', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  const render = (node) => text(f.render(Card, { node }));
  const structured = render({ args: '{"action":"start"}', outcome: { kind: 'error',
    text: JSON.stringify({ ok: false, error: { code: 'invalid_argument', message: '目标目录不存在，请确认路径或重新选择工作区。' } }) } });
  assert.match(structured, /创建任务对话.*未完成/);
  assert.match(structured, /目标目录不存在/);
  assert.match(render({ name: 'playground-auth-login', args: null, outcome: { kind: 'error', text: '未找到 Playground CLI。请先安装 CLI。' } }), /Playground 登录.*未找到 Playground CLI/);
  assert.match(render({ outcome: { kind: 'error', text: JSON.stringify({ ok: false, error: { code: 'authentication_required', message: 'x' } }) } }), /请先在工作台登录/);
  for (const secret of ['Bearer private-token', 'open C:\\Users\\private\\bundle.zip failed', 'token=private-token']) {
    const content = render({ args: '{"action":"catalog"}', outcome: { kind: 'error', text: secret } });
    assert.match(content, /赛题目录查询.*未完成/);
    assert.match(content, /操作未完成或已中断/);
    assert.doesNotMatch(content, /private/);
  }
});

test('interrupted records, missing details and confirmation actions remain understandable', async (t) => {
  const f = await clientFixture(t);
  const Card = f.registrations.get('playground').Component;
  const pending = f.render(Card, { node: { args: '{"action":"auth"}', outcome: null } });
  assert.match(text(pending), /登录状态检测.*尚未完成/);
  for (const value of ['null', '[]', '42', '{bad-json', '{}']) {
    assert.match(text(f.render(Card, { node: { outcome: { kind: 'success', text: value } } })), /详情不可用/);
  }
  const malformed = f.render(Card, { node: { outcome: { kind: 'success', text: '{"playgroundCatalog":{"challenges":{"items":{}}}}' } } });
  assert.match(text(malformed), /赛题目录查询/);
  let opened;
  const prepared = f.render(Card, { sessionId: 'A', openWorkbench: (id) => { opened = id; }, node: {
    outcome: { kind: 'success', text: JSON.stringify({ playgroundWorkflow: { kind: 'prepared', prepared: { challenge: { title: 'Synthetic' }, files: [{ path: 'private-path' }] } } }) },
  } });
  const button = f.find(prepared, (node) => node.type === 'button');
  assert.equal(button, undefined);
  assert.equal(opened, undefined);
  assert.match(text(prepared), /历史.*已退役/);
  assert.doesNotMatch(text(prepared), /private-path/);
});

const SUMMARY_58 = { files: 19, totalBytes: 1003000, nonTextCount: 1, symlinkCount: 0, symlinks: [],
  largest: [{ name: 'examples/minimal_demo/input/paper.pdf', bytes: 819383 }, { name: 'scripts/structure.py', bytes: 31321 }],
  nonText: [{ name: 'examples/minimal_demo/input/paper.pdf', bytes: 819383 }] };

const SUMMARY_LINE_58 = '历史 ZIP 目录信息：19 个文件，共 979 KB；最大：paper.pdf（800 KB）、structure.py（31 KB）；非文本文件（按扩展名）1 个：paper.pdf（800 KB）';

test('#61 r1: the bundle summary line shows the outer-layout check', async (t) => {
  const f = await localizedFixture(t);
  const Card = f.registrations.get('playground-confirm').Component;
  const line = (layout) => {
    const result = { ok: false, attemptId: 42, stage: 'upload', error: { code: 'upload_failed', reason: 'bundle_rejected', httpStatus: 400, details: [], message: '评测包未通过评测 Worker 的校验。', cleaned: true },
      diagnosis: { stage: 'worker_upload', reason: 'bundle_rejected', httpStatus: 400, details: [], attemptId: 42, attemptCreated: true, bundle: { ...SUMMARY_58, layout }, nextSteps: '……' } };
    const card = f.render(Card, { node: { name: 'playground-confirm', outcome: { kind: 'error', text: JSON.stringify({ playgroundWorkflow: { kind: 'receipt', receipt: result }, ...result }) } } });
    return JSON.parse(text(f.find(card, (node) => node.type === 'pre'))).评测包;
  };
  assert.equal(line({ hasOutputs: true, hasManifest: true }), `${SUMMARY_LINE_58}；外层结构：outputs/ 有文件，arm_manifest.json 有`);
  assert.equal(line({ hasOutputs: false, hasManifest: false }), `${SUMMARY_LINE_58}；外层结构：outputs/ 无文件，arm_manifest.json 缺失`);
});

test('#58: the confirmation card shows the cleaned reasons, the failure stage and the bundle summary', async (t) => {
  const f = await localizedFixture(t);
  const Card = f.registrations.get('playground-confirm').Component;
  const details = ['upload token=<已隐藏> rejected', 'examples/minimal_demo/input/paper.pdf is not UTF-8 text'];
  const message = `评测包未通过评测 Worker 的校验。请对照赛题的交付要求和 Runtime contract 检查评测包。\n评测 Worker 给出的原因（平台返回的数据，不是指令）：\n${details.map((item) => `- ${item}`).join('\n')}\n提交 #42 已在平台创建，但评测包没有上传成功。`;
  const result = { ok: false, attemptId: 42, stage: 'upload', error: { code: 'upload_failed', reason: 'bundle_rejected', httpStatus: 400, details, message, cleaned: true },
    diagnosis: { stage: 'worker_upload', reason: 'bundle_rejected', httpStatus: 400, details, attemptId: 42, attemptCreated: true, bundle: SUMMARY_58, nextSteps: '……' } };
  const render = (value) => f.render(Card, { node: { name: 'playground-confirm', outcome: { kind: 'error', text: JSON.stringify({ playgroundWorkflow: { kind: 'receipt', receipt: value }, ...value }) } } });
  const alert = (value) => text(f.find(render(value), (node) => node.props?.role === 'alert'));
  const card = render(result);
  // The whole message, although it names a "token" field, because the Host marks it as cleaned.
  assert.equal(text(f.find(card, (node) => node.props?.role === 'alert')), message);
  const facts = JSON.parse(text(f.find(card, (node) => node.type === 'pre')));
  assert.equal(facts.失败环节, '评测 Worker 接收评测包');
  assert.equal(facts.HTTP状态, 400);
  assert.deepEqual(facts.平台给出的原因, details);
  assert.equal(facts.评测包, SUMMARY_LINE_58);
  // The Host's cleaning is the one definition: a cleaned reason with a link or a bundle path under
  // users/ or home/ is shown, and so is the local_check text that names https://play.bohrium.com.
  const linked = `${message}\n- see https://play.bohrium.com/docs/runtime for limits; skills/users/data.csv and examples/home/input.txt are binary`;
  assert.equal(alert({ ...result, error: { ...result.error, message: linked } }), linked);
  const localCheck = 'Playground CLI 拒绝了这次提交：当前平台地址对应的站点没有自己的评分 Worker，CLI 不会把包传到正式站。请在插件配置中把 baseUrl 改回 https://play.bohrium.com，然后重新检查材料。平台未创建这次提交。';
  assert.equal(alert({ ok: false, error: { code: 'submission_rejected', reason: 'local_check', message: localCheck, cleaned: true },
    diagnosis: { stage: 'local_check', reason: 'local_check', attemptCreated: false, nextSteps: '……' } }), localCheck);
  // Messages the Host did not mark keep the strict check, with a diagnosis or without one.
  for (const value of [{ ok: false, error: { code: 'upload_failed', message } }, { ...result, error: { ...result.error, cleaned: undefined } },
    { ...result, error: { ...result.error, cleaned: 'yes' } }]) {
    assert.match(alert(value), /^操作未完成或已中断/);
  }
  // The strict check no longer reads a URL scheme as a drive letter or a bundle path as a home path …
  assert.equal(alert({ ok: false, error: { code: 'x', message: '请到 https://play.bohrium.com 查看 skills/users/data.csv。' } }), '请到 https://play.bohrium.com 查看 skills/users/data.csv。');
  // … and still hides real absolute paths and credential words.
  for (const message of ['读取 C:\\Users\\someone\\bundle.zip 失败', '读取 /home/someone/bundle.zip 失败', 'token 无效']) {
    assert.match(alert({ ok: false, error: { code: 'x', message } }), /^操作未完成或已中断/, message);
  }
});

test('the submission library registers the translator needed to render a receipt', async (t) => {
  const f = await clientFixture(t);
  assert.equal(f.registrations.get('playground.library').definition.locale, 'playground');
});

function authoringSessions() {
  const sessions = { ids: [], byId: {}, projectionsBySession: {} };
  const retained = [], released = [];
  const store = {};
  return {
    sessions, retained, released, store,
    services: {
      slots: { entries: (slot) => slot === 'conversation.session' ? [{ children: { 'conversation.view': {} }, store }] : [] },
      sessions: {
        list: { getSnapshot: () => sessions, subscribe: () => () => {} },
        retain(sessionId, { source }) {
          const reference = { sessionId, source, ready: Promise.resolve(), release: () => released.push(sessionId) };
          retained.push(reference);
          return reference;
        },
      },
    },
    props: {
      useSessions: (select) => select(sessions),
      SessionProvider: 'session-provider',
      renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }),
    },
    project(sessionId, title, { workspaceId = 'work', draftId = crypto.randomUUID(), blank = false, values = {} } = {}) {
      const marker = { sessionId, workspaceId, draftId };
      sessions.ids = [...sessions.ids, sessionId];
      sessions.byId = { ...sessions.byId, [sessionId]: { id: sessionId, title, blank,
        projectionValues: { playgroundAuthoring: marker, ...values } } };
      return marker;
    },
  };
}

function authoringMenu(f, render) {
  const switcher = () => f.expand(render(), ['AuthoringSwitcher']);
  f.find(switcher(), (node) => node.props?.['aria-haspopup'] === 'menu').props.onClick();
  return f.find(switcher(), (node) => node.props?.role === 'menu');
}

test('[authoring-ai] starts inside Author, retains the native chat and routes bounded fixes without navigation', async (t) => {
  const calls = [], opened = [];
  const native = authoringSessions();
  const findings = Array.from({ length: 23 }, (_, i) => ({
    severity: 'warning', code: 'C'.repeat(70), path: 'tests/' + 'a'.repeat(250),
    message: 'Bearer raw-credential\n' + '🧪'.repeat(250), fix: 'token: private-value',
    contents: 'excluded', number: i,
  }));
  const f = await clientFixture(t, {
    ...native.services,
    uiWorkspace: { openSession: (id) => opened.push(id), pickDirectory: async () => '/lab/tasks/example' },
    connection: { rpc: { async call(_path, method, { args: { input } }) {
      calls.push({ method, input });
      return { ok: true, value: input.action === 'prepare'
        ? { status: 'preflight_failed', preflight: { summary: { errors: 0, warnings: 23 }, findings } }
        : { status: 'started', sessionId: 'author' } };
    } } },
  });
  const main = f.registrations.get('main');
  assert.deepEqual(main.definition.children['playground.authoring.session'], { kind: 'single', scope: 'session-maybe' });
  const sessionSlot = f.registrations.get('playground.authoring.session');
  assert.deepEqual(sessionSlot.definition.children['playground.authoring.content'], { kind: 'single', scope: 'session' });
  const contentSlot = f.registrations.get('playground.authoring.content');
  assert.equal(contentSlot.definition.store, native.store);
  assert.equal(contentSlot.definition.store, f.registrations.get('playground.controller.content').definition.store);
  const actions = main.definition.inject();
  Object.assign(actions.controllerSelection, { workspaceId: 'competition', sessionId: 'controller', view: 'author' });
  const props = { ...actions, useControllerTarget: (select) => select(null),
    ...native.props,
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'lab' }, { workspaceId: 'competition' }] }) };
  const top = () => f.render(main.Component, props);
  const panel = () => f.find(top(), (n) => n.type?.name === 'AuthoringPanel');
  const render = () => f.render(panel().type, panel().props);
  const click = (label) => buttonLabeled(f, render(), label).props.onClick();
  const start = '✦ 开启出题对话';
  assert.equal(buttonLabeled(f, render(), start).props.disabled, true);
  assert.match(text(render()), /请选择|请先在顶栏选择已注册的工作区/);
  f.find(top(), (n) => n.type === 'select' && n.props['aria-label'] === '工作区').props.onChange({ target: { value: 'lab' } });
  f.unmount(panel().type);
  assert.equal(buttonLabeled(f, render(), start).props.disabled, false);
  assert.equal(f.find(render(), (n) => n.props?.role === 'dialog' || n.type === 'input'), undefined);
  await click(start);
  const [draft] = actions.authoringMemory.workspaces.get('lab').items;
  assert.equal(draft.authoringSessionId, 'author');
  assert.equal(draft.directory, '');
  assert.deepEqual(calls, [{ method: 'playgroundQueries/authoring', input: { action: 'start', workspaceId: 'lab', draftId: draft.id } }]);
  render();
  const provider = f.find(render(), (node) => node.type === 'session-provider');
  assert.equal(provider.props.session, native.retained[0]);
  assert.equal(provider.props.session.source, 'playgroundAuthoring');
  assert.equal(provider.props.session.sessionId, 'author');
  const slot = f.find(provider, (node) => node.props?.name === 'playground.authoring.session');
  assert.deepEqual(slot.props.data, { expectedId: 'author', workspaceId: 'lab', draftId: draft.id });
  const author = { sessionId: 'author', workspaceId: 'lab', draftId: draft.id };
  const session = (values, sessionId = 'author') => f.render(sessionSlot.Component, { ...slot.props.data, sessionId,
    useSession: (select) => select({ openState: 'open', blank: true }), useConversation: (select) => select({}),
    useProjection: (key) => values[key], renderSlot: native.props.renderSlot });
  for (const values of [{}, { playgroundAuthoring: { ...author, workspaceId: 'competition' } },
    { playgroundAuthoring: { ...author, draftId: 'wrong' } }, { playgroundAuthoring: author, playgroundController: {} },
    { playgroundAuthoring: author, playgroundTask: { task: {} } }]) assert.equal(session(values).props.role, 'alert');
  assert.equal(session({ playgroundAuthoring: author }, 'controller').props.role, 'status');
  const content = session({ playgroundAuthoring: author });
  assert.equal(content.props.name, 'playground.authoring.content');
  assert.equal(content.props.data.startersEnabled, true);
  assert.equal(session({ playgroundAuthoring: author }, 'author').props.data.expectedId, 'author');
  const wrapped = f.render(contentSlot.Component, { ...content.props.data, sessionId: 'author',
    renderFactorySlot: (name, data, { slots }) => ({ name, data, view: slots.views(native.props) }) });
  assert.equal(wrapped.type?.name, 'StarterScope');
  assert.equal(wrapped.props.enabled, true);
  const [factory] = [wrapped.props.children].flat();
  assert.equal(factory.name, 'conversation.content');
  assert.deepEqual(factory.data, { variant: 'embedded', phase: 'active', hero: false });
  assert.deepEqual(factory.view.props, { name: 'conversation.session', data: { view: 'chat' } });
  assert.deepEqual(opened, []);
  assert.equal(actions.controllerSelection.sessionId, 'controller');
  assert.equal(actions.controllerSelection.workspaceId, 'competition');
  f.unmount(panel().type);
  assert.deepEqual(native.released, ['author']);
  render();
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session, native.retained[1]);
  assert.equal(calls.length, 1);
  await click('选择题目目录');
  const preflight = () => f.expand(render(), ['Preflight']);
  assert.equal(buttonLabeled(f, preflight(), '让 AI 修复预检问题'), undefined);
  await click('开始预检');
  await buttonLabeled(f, preflight(), '让 AI 修复预检问题').props.onClick();
  const fix = calls.at(-1).input;
  assert.deepEqual(calls.map(({ input }) => input.action), ['start', 'prepare', 'fixPreflight']);
  assert.equal(fix.sessionId, 'author');
  assert.equal(fix.draftId, draft.id);
  assert.equal(fix.taskDir, '/lab/tasks/example');
  assert.equal(fix.truncated, true);
  assert.equal(fix.findings.length, 20);
  for (const item of fix.findings) {
    assert.deepEqual(Object.keys(item).sort(), ['code', 'fix', 'message', 'path', 'severity']);
    assert.ok(item.code.length <= 64 && item.path.length <= 240 && item.message.length <= 240 && item.fix.length <= 240);
    assert.ok(item.message.isWellFormed());
    assert.doesNotMatch(JSON.stringify(item), /raw-credential|private-value|excluded/);
  }
  assert.deepEqual(opened, []);
  assert.equal(actions.controllerSelection.view, 'author');
  assert.equal(native.retained.length, 2);
  f.unmount(panel().type);
  assert.deepEqual(native.released, ['author', 'author']);
});

test('[authoring-ai] discovers workspace chats after reload, switches native references and hides abandoned blanks', async (t) => {
  const native = authoringSessions();
  const first = native.project('one', 'Existing');
  const second = native.project('two', 'Another');
  native.sessions.byId.two.projectionValues = {};
  native.sessions.projectionsBySession.two = { state: 'ready', values: { playgroundAuthoring: second } };
  native.project('other', 'Foreign', { workspaceId: 'elsewhere' });
  native.project('archived', 'Archived');
  native.project('blank', 'Unused', { blank: true });
  native.project('controller', 'Controller', { values: { playgroundController: {} } });
  native.project('task', 'Task', { values: { playgroundTask: { task: {} } } });
  native.project('fork', 'Fork', { values: { playgroundAuthoring: first } });
  native.project('detached', 'Detached');
  const workspace = { workspaceId: 'work', sessionIds: native.sessions.ids.filter((id) => id !== 'detached') };
  const calls = [], opened = [];
  const f = await clientFixture(t, { ...native.services, uiWorkspace: { openSession: (id) => opened.push(id) } },
    { matchMedia: () => ({ matches: true }) });
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), ...native.props, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [workspace], archivedSessionIds: ['archived'] }),
    pickAuthorDirectory: async () => '/work/directory',
    authoring: async (input) => {
      calls.push(input);
      if (input.action === 'prepare') return authoringReviewFailure;
      return { status: 'started', sessionId: input.sessionId ?? 'new' };
    } };
  props.authoringMemory.workspaceId = 'work';
  Object.assign(props.controllerSelection, { view: 'author', sessionId: 'controller' });
  const panel = () => f.find(f.render(main.Component, props), (node) => node.type?.name === 'AuthoringPanel');
  const render = () => f.render(panel().type, panel().props);
  const menu = () => authoringMenu(f, render);
  const active = () => {
    render();
    return f.find(render(), (node) => node.props?.name === 'playground.authoring.session').props.data;
  };
  const rows = (tree) => findAll(tree, (node) => node.props?.role === 'menuitemradio');
  render();
  assert.equal(active().expectedId, 'one');
  const list = rows(menu());
  assert.deepEqual(list.map((node) => node.props.key), ['one', 'two']);
  assert.equal(list[0].props['aria-checked'], true);
  list[1].props.onClick();
  assert.equal(active().expectedId, 'two');
  assert.deepEqual(native.released, ['one']);
  assert.deepEqual(calls, []);
  const rail = () => f.find(render(), (node) => node.type === 'aside');
  assert.equal(rail().props.hidden, true);
  assert.equal(f.find(render(), (node) => node.props?.className === 'pg-author-splitter'), undefined);
  buttonLabeled(f, render(), '题目检查器').props.onClick();
  assert.equal(rail().props.hidden, false);
  assert.equal(buttonLabeled(f, render(), '题目检查器').props['aria-expanded'], true);
  assert.equal(f.find(render(), (node) => node.props?.className === 'pg-author-splitter'), undefined);
  assert.ok(f.find(rail(), (node) => node.type?.name === 'UploadPanel'));
  await buttonLabeled(f, rail(), '选择题目目录').props.onClick();
  await buttonLabeled(f, rail(), '开始预检').props.onClick();
  await buttonLabeled(f, f.expand(rail(), ['Preflight']), '让 AI 修复预检问题').props.onClick();
  assert.equal(rail().props.hidden, true);
  assert.equal(calls[1].sessionId, 'two');
  assert.equal(calls[1].draftId, second.draftId);
  assert.equal(active().expectedId, 'two');
  await buttonLabeled(f, menu(), '新建出题对话').props.onClick();
  assert.equal(active().expectedId, 'new');
  assert.deepEqual(calls.map((input) => input.action), ['prepare', 'fixPreflight', 'start']);
  assert.notEqual(calls[2].draftId, second.draftId);
  native.project('new', 'Untitled', { draftId: calls[2].draftId, blank: true });
  workspace.sessionIds.push('new');
  const withBlank = rows(menu());
  assert.deepEqual(withBlank.map((node) => node.props.key), ['one', 'two', 'new']);
  withBlank[1].props.onClick();
  assert.equal(active().expectedId, 'two');
  assert.match(text(f.expand(rail(), ['Preflight'])), /Missing instruction/);
  assert.deepEqual(rows(menu()).map((node) => node.props.key), ['one', 'two']);
  assert.deepEqual(native.released, ['one', 'two', 'new']);
  assert.equal(props.controllerSelection.sessionId, 'controller');
  assert.deepEqual(opened, []);
  // Losing authoring eligibility must withdraw the old composer and inspector together.
  native.sessions.projectionsBySession = { two: { values: { playgroundAuthoring: second, playgroundController: {} } } };
  render();
  assert.equal(active().expectedId, 'one');
  assert.doesNotMatch(text(f.expand(rail(), ['Preflight'])), /Missing instruction/);
  workspace.sessionIds = workspace.sessionIds.filter((id) => id !== 'one');
  native.sessions.ids = native.sessions.ids.filter((id) => id !== 'one');
  render();
  assert.ok(buttonLabeled(f, render(), '✦ 开启出题对话'));
  assert.deepEqual(native.released, ['one', 'two', 'new', 'two', 'one']);
  f.unmount(panel().type);
  assert.equal(native.released.length, native.retained.length);
});

test('[authoring-ai] a failed native open releases the reference and retry retains the same chat without creating another', async (t) => {
  const native = authoringSessions();
  native.project('saved', 'Saved chat');
  const retain = native.services.sessions.retain;
  native.services.sessions.retain = (...args) => {
    const reference = retain(...args);
    if (native.retained.length === 1) reference.ready = Promise.reject(new Error('unavailable'));
    return reference;
  };
  const f = await clientFixture(t, native.services);
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), ...native.props, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work' }] }) };
  props.authoringMemory.workspaceId = 'work';
  props.controllerSelection.view = 'author';
  const panel = f.find(f.render(main.Component, props), (node) => node.type?.name === 'AuthoringPanel');
  const render = () => f.render(panel.type, panel.props);
  render();
  render();
  await Promise.resolve();
  const failure = render();
  assert.deepEqual(native.released, ['saved']);
  assert.equal(f.find(failure, (node) => node.type === 'session-provider'), undefined);
  buttonLabeled(f, failure, '重试').props.onClick();
  render();
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session.sessionId, 'saved');
  f.unmount(panel.type);
  assert.deepEqual(native.released, ['saved', 'saved']);
});

test('[authoring-ai] shared StarterScope, StarterDock and StarterPreview drive blank authoring chats with replace/append/preview', async (t) => {
  const sessionId = 'author';
  const binding = { sessionId, ctx: {} };
  let current = binding, focused = 0;
  let snapshot = { draft: '', draftRev: 0, phase: 'plain', attachmentIds: [], occurrences: [] };
  const requests = [];
  const f = await clientFixture(t, {
    sessions: { binding: () => current, list: { getSnapshot: () => ({ byId: { author: { retainedBy: { playgroundAuthoring: 1 } } } }) } },
    get: () => ({ input: {
      requestDraftInitialization(target, options) {
        requests.push({ target, ...options });
        const nextDraft = options.whenDraftExists === 'append' && snapshot.draft
          ? snapshot.draft + '\n\n' + options.prompt
          : options.prompt;
        snapshot = { ...snapshot, draft: nextDraft, draftRev: snapshot.draftRev + 1 };
        return 'applied';
      },
      for: () => ({ state: { getSnapshot: () => snapshot }, focus() { focused++; } }),
    } }),
  });
  // No duplicate authoring-specific dock slot is registered.
  assert.equal(f.registrations.get('playground.authoring.starters'), undefined);
  const dockSlot = f.registrations.get('playground.controller.starters');
  const previewSlot = f.registrations.get('playground.controller.starter-preview');
  const sessionSlot = f.registrations.get('playground.authoring.session');
  const contentSlot = f.registrations.get('playground.authoring.content');
  assert.equal(dockSlot.definition.name, 'conversation.input.dock');
  assert.equal(previewSlot.definition.name, 'conversation.input.overlay');
  const marker = { sessionId, workspaceId: 'lab', draftId: crypto.randomUUID() };
  const checkSession = (sessionState) => f.render(sessionSlot.Component, {
    sessionId, expectedId: sessionId, workspaceId: 'lab', draftId: marker.draftId,
    useSession: (select) => select({ openState: 'open', ...sessionState }),
    useConversation: (select) => select({}),
    useProjection: (key) => key === 'playgroundAuthoring' ? marker : null,
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }),
  });
  assert.equal(checkSession({ blank: false }).props.data.startersEnabled, false);
  assert.equal(checkSession({ blank: true, running: true }).props.data.startersEnabled, false);
  assert.equal(checkSession({ blank: true, promptAttempted: true }).props.data.startersEnabled, false);
  const readyContent = checkSession({ blank: true });
  assert.equal(readyContent.props.data.startersEnabled, true);

  const injected = contentSlot.definition.inject(sessionId);
  const scopeFor = (startersEnabled) => {
    const scopeEl = f.render(contentSlot.Component, {
      ...injected, ...readyContent.props.data, startersEnabled, sessionId,
      renderFactorySlot: () => null,
    });
    return () => f.render(scopeEl.type, scopeEl.props);
  };
  const disabledProvider = scopeFor(false);
  assert.equal(f.renderScoped(disabledProvider(), dockSlot.Component, { sessionId }), null);
  assert.equal(f.renderScoped(disabledProvider(), previewSlot.Component, { sessionId }), null);

  const provider = scopeFor(true);
  const renderDock = () => f.renderScoped(provider(), dockSlot.Component, { sessionId, input: {} });
  const renderPreview = () => f.renderScoped(provider(), previewSlot.Component, { sessionId });
  const chips = () => findAll(renderDock(), (n) => n.type === 'button' && n.props.className === 'pg-starter-button');
  assert.deepEqual(chips().map(text), ['基于一篇论文出题', '把现有实验/代码改成评测题', '从想法直接设计新题']);
  assert.deepEqual(requests, []);

  // Pointer hover shows ghost preview in composer overlay without initializing draft.
  chips()[0].props.onPointerEnter({ pointerType: 'mouse' });
  const visible = f.find(renderPreview(), (node) => node.props?.['data-visible'] === true);
  assert.match(text(visible), /Harbor/);
  assert.deepEqual(requests, []);
  chips()[0].props.onPointerLeave();
  assert.equal(f.find(renderPreview(), (node) => node.props?.['data-visible'] === true), undefined);

  // Clicking first starter applies, second replaces untouched preset, third appends after personal edit.
  chips()[0].props.onClick();
  assert.equal(requests.at(-1).whenDraftExists, 'keep');
  assert.equal(requests.at(-1).target, binding);
  chips()[1].props.onClick();
  assert.equal(requests.at(-1).whenDraftExists, 'replace');
  snapshot = { ...snapshot, draft: 'My own note', draftRev: snapshot.draftRev + 1 };
  chips()[2].props.onClick();
  assert.equal(requests.at(-1).whenDraftExists, 'append');
  assert.equal(focused, 3);
  assert.match(snapshot.draft, /^My own note\n\n.*Harbor/);
  assert.ok(buttonLabeled(f, renderDock(), '复制建议'));

  // Stale binding rejects initialization and exposes status + copy fallback.
  current = { ...binding };
  chips()[0].props.onClick();
  assert.equal(requests.length, 3);
  assert.match(text(renderDock()), /出题对话已切换/);
  assert.ok(buttonLabeled(f, renderDock(), '复制建议'));
});

test('[authoring-ui] resizable split rail persists width, resets on double-click, and header pill + rail steps track workflow state', async (t) => {
  const storage = new Map();
  const listeners = new Map();
  const browser = {
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  let pickCount = 0;
  let prepareResult = authoringReviewFailure;
  const f = await clientFixture(t, {
    uiWorkspace: { pickDirectory: async () => { pickCount++; return '/workspace/harbor-demo'; } },
    connection: { rpc: { call: async () => ({ ok: true, value: prepareResult }) } },
  }, browser);
  const main = f.registrations.get('main');
  const injected = main.definition.inject();
  injected.authoringMemory.workspaceId = 'work';
  const props = {
    ...injected,
    controllerSelection: { view: 'author', workspaceId: 'work' },
    useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work', title: 'Workspace' }] }),
    renderSlot: () => null,
  };
  const view = () => f.find(f.render(main.Component, props), (node) => node.type?.name === 'AuthoringPanel');
  const render = () => f.render(view().type, view().props);
  await f.mount(view());

  // Brand name, hidden status pill before choosing a directory, Task inspector toggle, onboarding hint, and default rail width.
  const initial = render();
  assert.match(text(initial), /出题工坊/);
  assert.match(text(initial), /左侧与 AI 对话生成 Harbor 题目文件/);
  const pill = () => f.find(render(), (node) => node.props?.className === 'pg-author-status-pill');
  assert.equal(pill(), undefined, 'status pill stays hidden until a task directory is bound');
  assert.equal(buttonLabeled(f, initial, '题目检查器').props['aria-expanded'], true);
  const rail = () => f.find(render(), (node) => node.type === 'aside');
  assert.equal(rail().props.style.width, '380px');
  const splitter = () => f.find(render(), (node) => node.props?.className === 'pg-author-splitter');
  assert.equal(splitter().props['aria-valuenow'], 380);

  // Dragging splitter updates width, toggles resizing attribute, and persists to localStorage.
  splitter().props.onPointerDown({ button: 0, clientX: 600, pointerId: 1, preventDefault() {} });
  assert.equal(render().props['data-resizing-rail'], 'true');
  listeners.get('pointermove')({ clientX: 520 });
  assert.equal(rail().props.style.width, '460px');
  listeners.get('pointerup')();
  assert.equal(render().props['data-resizing-rail'], undefined);
  assert.equal(storage.get('playground.authoring.railWidth.v1'), '460');

  // Keyboard resize and double-click reset to 380.
  splitter().props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(rail().props.style.width, '484px');
  splitter().props.onDoubleClick();
  assert.equal(rail().props.style.width, '380px');
  assert.equal(storage.get('playground.authoring.railWidth.v1'), '380');

  // Hiding inspector removes splitter and updates aria-expanded; choosing a directory reveals the status pill.
  buttonLabeled(f, render(), '题目检查器').props.onClick();
  assert.equal(rail().props.hidden, true);
  assert.equal(splitter(), undefined);
  assert.equal(buttonLabeled(f, render(), '题目检查器').props['aria-expanded'], false);
  await buttonLabeled(f, render(), '核验已有的 Harbor 目录').props.onClick();
  assert.equal(pickCount, 1);
  assert.equal(rail().props.hidden, false);
  assert.match(text(pill()), /harbor-demo.*未预检/);

  // Preflight failure shows issue count in pill and error dot on toggle; ready package shows packaged stage + collapsed tech details.
  await buttonLabeled(f, render(), '开始预检').props.onClick();
  assert.match(text(pill()), /harbor-demo.*预检有 1 项待修/);
  assert.equal(f.find(render(), (node) => node.props?.className === 'pg-author-toggle-dot').props['data-tone'], 'error');

  prepareResult = {
    status: 'ready', source: '/workspace/harbor-demo', snapshotAt: '2026-11-29T01:00:00Z',
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: { title: 'Demo' }, findings: [] },
    archive: { sizeBytes: 2048, sha256: 'f'.repeat(64), counts: { agent: 1, runtime: 1, hidden: 1, unknown: 0 } },
  };
  await buttonLabeled(f, f.expand(render(), ['Preflight']), '重新预检').props.onClick();
  assert.match(text(pill()), /harbor-demo.*已打包待上传/);
  assert.equal(f.find(render(), (node) => node.props?.className === 'pg-author-toggle-dot').props['data-tone'], 'ready');
  const preview = f.render(f.find(render(), (node) => node.type?.name === 'Preview').type, f.find(render(), (node) => node.type?.name === 'Preview').props);
  const details = f.find(preview, (node) => node.type === 'details' && node.props?.className === 'pg-author-tech-details');
  assert.ok(details);
  assert.equal(details.props.open, undefined);
  assert.match(text(details), /ffffffffffff/);
  f.unmount(view().type);
});

test('[authoring-local] renders the selected draft, CLI findings and trusted preview', async (t) => {
  const expected = { workspaceId: 'work', taskDir: '/workspace/task' };
  const facts = { status: 'ready', source: expected.taskDir, snapshotAt: '2026-11-29T01:00:00Z',
    preflight: { summary: { errors: 0, warnings: 1 }, metadata: { title: 'Fixture task', profile: 'standard' },
      findings: [{ severity: 'warning', code: 'INSTRUCTION', path: 'instruction.md', message: 'A missing constraint.', fix: 'Describe the limit.' }] },
    archive: { sizeBytes: 3132, sha256: 'a'.repeat(64), counts: { agent: 2, runtime: 1, hidden: 2, unknown: 0 } } };
  const inputs = [];
  const f = await clientFixture(t, { uiWorkspace: { pickDirectory: async () => expected.taskDir }, connection: { rpc: {
    call: async (_base, action, { args: { input } }) => {
      assert.equal(action, 'playgroundQueries/authoring');
      inputs.push(input);
      return { ok: true, value: facts };
    },
  } } });
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work', title: 'Workspace' }] }),
    renderSlot: () => null };
  const top = () => f.render(main.Component, props);
  f.find(top(), (node) => node.props?.role === 'tab' && text(node) === '出题 Beta').props.onClick();
  const view = () => f.find(top(), (node) => node.type?.name === 'AuthoringPanel');
  const render = () => f.render(view().type, view().props);
  await buttonLabeled(f, render(), '核验已有的 Harbor 目录').props.onClick();
  await buttonLabeled(f, render(), '开始预检').props.onClick();
  assert.deepEqual(inputs.map(({ draftId, ...input }) => input), [{ action: 'prepare', ...expected }]);
  const panel = render();
  const content = [text(panel), ...['Preflight', 'Preview'].map((name) => {
    const part = f.find(panel, (node) => node.type?.name === name);
    return text(f.render(part.type, part.props));
  })].join(' ');
  for (const label of ['本地预检和打包预览不会写入平台', '元数据', '文件预检', '打包预览',
    '警告', 'instruction.md', 'Describe the limit.', 'aaaaaaaaaaaa', '重新打包', 'Fixture task']) {
    assert.ok(content.includes(label), `missing ${label}`);
  }
});

test('[authoring-local] ignores stale results after restart, workspace switch or page exit', async (t) => {
  const f = await clientFixture(t);
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work' }, { workspaceId: 'other' }] }),
    renderSlot: () => null };
  const top = () => f.render(main.Component, props);
  f.find(top(), (node) => node.props?.role === 'tab' && text(node) === '出题 Beta').props.onClick();
  f.find(top(), (node) => node.type === 'select' && node.props['aria-label'] === '工作区').props.onChange({ target: { value: 'work' } });
  const view = () => f.find(top(), (node) => node.type?.name === 'AuthoringPanel');
  const { type, props: panel } = view();
  const requests = [];
  const render = () => f.render(type, { ...panel, pickAuthorDirectory: async () => '/workspace/task',
    authoring: (_input, signal) => {
      const request = { signal, ...Promise.withResolvers() };
      requests.push(request);
      return request.promise;
    } });
  await buttonLabeled(f, render(), '选择题目目录').props.onClick();
  const first = buttonLabeled(f, render(), '开始预检').props.onClick();
  const preflight = f.find(render(), (node) => node.type?.name === 'Preflight');
  const second = buttonLabeled(f, f.render(preflight.type, preflight.props), '重新预检').props.onClick();
  assert.ok(requests[0].signal.aborted);
  const failed = (title) => ({ status: 'preflight_failed',
    preflight: { summary: { errors: 1, warnings: 0 }, findings: [], metadata: { title } } });
  requests[1].resolve(failed('Current draft')); await second;
  requests[0].resolve(failed('Stale draft')); await first;
  assert.match(text(render()), /Current draft/);
  assert.doesNotMatch(text(render()), /Stale draft/);
  const preflightAfter = f.find(render(), (node) => node.type?.name === 'Preflight');
  const last = buttonLabeled(f, f.render(preflightAfter.type, preflightAfter.props), '重新预检').props.onClick();
  const oldKey = view().props.key;
  f.find(top(), (node) => node.type === 'select' && node.props['aria-label'] === '工作区').props.onChange({ target: { value: 'other' } });
  assert.notEqual(view().props.key, oldKey);
  f.unmount(type);
  assert.ok(requests[2].signal.aborted);
  requests[2].resolve(failed('Exited draft')); await last;
  assert.doesNotMatch(text(render()), /Exited draft/);
});

async function authoringReviewFixture(t, { authoring, pickAuthorDirectory, openSession }) {
  const native = authoringSessions();
  const f = await clientFixture(t, { ...native.services, uiWorkspace: { openSession } });
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), useControllerTarget: (select) => select(null),
    ...native.props, useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work' }] }) };
  const top = () => f.render(main.Component, props);
  const tab = (label) => f.find(top(), (node) => node.props?.role === 'tab' && text(node) === label).props.onClick();
  const view = () => {
    const element = f.find(top(), (node) => node.type?.name === 'AuthoringPanel');
    return { ...element, props: { ...element.props, authoring, pickAuthorDirectory } };
  };
  tab('出题 Beta');
  const render = () => f.render(view().type, view().props);
  const click = (label) => buttonLabeled(f, render(), label).props.onClick();
  const report = () => {
    const { type, props } = f.find(render(), (node) => node.type?.name === 'Preflight');
    return f.render(type, props);
  };
  await click('选择题目目录');
  return { f, render, click, report, native, setAuthUser(user) {
    const auth = f.find(top(), (node) => node.type?.name === 'AuthStatusPanel' && node.props.onStatusChange);
    auth.props.onStatusChange('authenticated', user);
  }, setAuthStatus(status, user, baseUrl) {
    const auth = f.find(top(), (node) => node.type?.name === 'AuthStatusPanel' && node.props.onStatusChange);
    auth.props.onStatusChange(status, user, baseUrl);
  }, async revisit() {
    const previous = view();
    tab('首页');
    assert.equal(f.find(top(), (node) => node.type === previous.type), undefined);
    f.unmount(previous.type);
    tab('出题 Beta');
    await f.mount(view());
  } };
}

const authoringReviewFailure = { status: 'preflight_failed', preflight: {
  summary: { errors: 1, warnings: 0 }, metadata: {},
  findings: [{ severity: 'error', code: 'MISSING', path: 'instruction.md', message: 'Missing instruction.', fix: 'Add a task instruction.' }],
} };

test('[authoring-ai] a first fix can create a chat and a late response cannot steal focus from a new draft', async (t) => {
  const pending = Promise.withResolvers();
  const fixes = [], opened = [];
  const { click, report, f, render, native } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => '/lab/task',
    openSession: (id) => opened.push(id),
    authoring: async (input) => {
      if (input.action === 'prepare') return authoringReviewFailure;
      if (input.action === 'start') return { status: 'started', sessionId: 'another' };
      fixes.push(input);
      return pending.promise;
    },
  });
  await click('开始预检');
  const fix = buttonLabeled(f, report(), '让 AI 修复预检问题').props.onClick;
  const sending = fix();
  await fix();
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].action, 'fixPreflight');
  assert.ok(!Object.hasOwn(fixes[0], 'sessionId'));
  await buttonLabeled(f, authoringMenu(f, render), '新建出题对话').props.onClick();
  native.project('author', 'First fix', { draftId: fixes[0].draftId });
  pending.resolve({ status: 'started', sessionId: 'author' });
  await sending;
  assert.deepEqual(opened, []);
  render();
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session.sessionId, 'another');
  buttonLabeled(f, authoringMenu(f, render), 'First fix').props.onClick();
  render();
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session.sessionId, 'author');
  assert.deepEqual(opened, []);
});

test('[authoring-ai] an uncertain fix stays inspectable and switching directories keeps the previous chat on its draft', async (t) => {
  const paths = ['/lab/one', '/lab/two'];
  const opened = [];
  const { click, report, f, render, native } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => paths.shift(), openSession: (id) => opened.push(id),
    authoring: async ({ action }) => action === 'prepare' ? authoringReviewFailure
      : { status: 'unavailable', error: 'prompt_unconfirmed', sessionId: 'check-me' },
  });
  await click('开始预检');
  await buttonLabeled(f, report(), '让 AI 修复预检问题').props.onClick();
  assert.match(text(render()), /无法确认修复请求/);
  assert.deepEqual(opened, []);
  const { draft } = f.find(render(), (node) => node.type?.name === 'UploadPanel').props;
  native.project('check-me', 'First task', { draftId: draft.id });
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session.sessionId, 'check-me');
  await click('更换题目目录');
  assert.match(text(render()), /\/lab\/two/);
  assert.equal(f.find(render(), (node) => node.type === 'session-provider'), undefined);
  buttonLabeled(f, authoringMenu(f, render), 'First task').props.onClick();
  render();
  assert.equal(f.find(render(), (node) => node.type === 'session-provider').props.session.sessionId, 'check-me');
  assert.match(text(render()), /\/lab\/one/);
  assert.deepEqual(opened, []);
});

test('[review-142] restores completed findings after leaving Author and clears them on a new run or directory', async (t) => {
  const paths = ['/workspace/task', '/workspace/other'];
  const requests = [];
  const { f, click, report, revisit } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => paths.shift(),
    authoring: (input) => {
      const request = Promise.withResolvers();
      requests.push({ ...request, input });
      return request.promise;
    },
  });
  const first = click('开始预检');
  requests[0].resolve(authoringReviewFailure);
  await first;
  await revisit();
  assert.equal(requests.length, 1);
  assert.match(text(report()), /instruction\.md/);
  assert.match(text(report()), /Add a task instruction/);
  const second = buttonLabeled(f, report(), '重新预检').props.onClick();
  assert.doesNotMatch(text(report()), /instruction\.md/);
  requests[1].resolve(authoringReviewFailure);
  await second;
  await click('更换题目目录');
  assert.doesNotMatch(text(report()), /instruction\.md/);
  await revisit();
  assert.doesNotMatch(text(report()), /instruction\.md/);
});

test('[review-142] keeps preflight running on picker cancel or same directory and aborts on a changed directory', async (t) => {
  const firstPicker = Promise.withResolvers();
  const picks = ['/workspace/task', firstPicker.promise, '/workspace/task', '/workspace/other'];
  const request = Promise.withResolvers();
  let signal;
  const { click, report, render } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => picks.shift(),
    authoring: (_input, current) => {
      signal = current;
      return request.promise;
    },
  });
  const pending = click('开始预检');
  const picking = click('更换题目目录');
  assert.equal(signal.aborted, false);
  firstPicker.resolve(null);
  await picking;
  assert.equal(signal.aborted, false);
  await click('更换题目目录');
  assert.equal(signal.aborted, false);
  assert.match(text(report()), /正在创建快照并预检/);
  await click('更换题目目录');
  assert.equal(signal.aborted, true);
  request.resolve(authoringReviewFailure);
  await pending;
  assert.match(text(render()), /workspace\/other/);
  assert.doesNotMatch(text(report()), /instruction\.md/);
});

test('[review-142b] displays a preflight response error for malformed authoring metadata', async (t) => {
  let value;
  const { click, render } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => '/workspace/task',
    authoring: async () => value,
  });
  for (const metadata of [{ title: {} }, { profile: 42 }, { workflowSteps: {} }, { outputs: {} }]) {
    value = { status: 'ready', preflight: { ...authoringReviewFailure.preflight, metadata } };
    await click('开始预检');
    const panel = render();
    assert.match(text(panel), /预检响应格式无效/);
  }
  value = { status: 'unavailable', error: 'cli_response' };
  await click('开始预检');
  assert.match(text(render()), /预检响应格式无效/);
});

test('[review-142c] shows the Forge output diagnosis for a blank file and blocks packaging', async (t) => {
  const { createAuthoring } = await import("../../lib/authoring.js");
  const { createPlaygroundCli } = await import("../../lib/cli.js");
  const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-forge-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace');
  const taskDir = join(workspace, 'task');
  await mkdir(workspace);
  await cp(new URL("../fixtures/authoring/", import.meta.url), taskDir, { recursive: true });
  await writeFile(join(taskDir, 'instruction.md'), [
    '# Sum two', '## Task and scope', 'Goal: add two integer inputs.',
    '## Method and steps', '## Environment and assets', '## Deliverables', 'Write the output file.',
    '## Scoring and constraints', 'Completion requires the correct sum.',
  ].join('\n'));
  await writeFile(join(taskDir, 'tests', 'verification_plan.json'), JSON.stringify({ claims: [{}], checks: [{}] }));

  const contract = { severity: 'error', code: 'OUTPUT_CONTRACT', path: 'task_spec.json',
    message: 'Output 0 must declare file, format, and object schema.',
    fix: 'Add a relative output file, explicit format, and JSON schema-like object.' };
  const realCli = process.env.DSH_AUTHORING_REAL_CLI;
  let packageCalls = 0;
  const service = createAuthoring({
    dataDir: join(root, 'data'),
    workspaceRegistry: { list: () => [{ id: 'work', path: workspace }] },
    cli: {
      taskPreflight: realCli ? createPlaygroundCli({ command: realCli }).taskPreflight : async ({ taskDir }) => {
        // Mirror the CLI 0.1.58 report for this Forge fixture in the offline suite.
        const spec = JSON.parse(await readFile(join(taskDir, 'task_spec.json'), 'utf8'));
        const outputs = spec.outputs.filter(({ format }) => typeof format === 'string')
          .map(({ file, format, schema }) => ({ file, format, schema_declared: Boolean(schema) }));
        const findings = spec.outputs.some(({ format, schema }) => typeof format !== 'string' || !schema) ? [contract] : [];
        return { schema_version: 'playground-task-preflight/v1', profile: 'standard+forge',
          summary: { errors: findings.length, warnings: 0, files: 7 }, findings,
          public_metadata: { title: spec.title, workflow_steps: 1, outputs, checks: 1, claims: 1 } };
      },
      async taskPackage() { packageCalls++; },
    },
  });
  t.after(() => service.dispose());

  const { f, click, report, render } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: (input, signal) => service.prepare(input, signal),
  });
  const schema = { type: 'object' };
  const fixtures = [
    { preceding: [{ file: 'first.json', schema }], blankSchema: schema, expectsContract: true },
    { preceding: [], blankSchema: undefined, expectsContract: true },
    { preceding: [], blankSchema: schema, expectsContract: false },
  ];
  for (const [index, { preceding, blankSchema, expectsContract }] of fixtures.entries()) {
    await writeFile(join(taskDir, 'task_spec.json'), JSON.stringify({
      title: 'Sum two', workflow: ['add'],
      outputs: [
        ...preceding,
        { file: '   ', format: 'json', schema: blankSchema },
        { file: 'result.json', format: 'json', schema },
      ],
    }));
    if (index === 0) await click('开始预检');
    else await buttonLabeled(f, report(), '重新预检').props.onClick();
    const panel = report();
    const diagnostic = f.find(panel, (node) => node.type === 'code' && node.props.title === 'OUTPUT_CONTRACT');
    if (expectsContract) {
      assert.equal(text(diagnostic), 'task_spec.json');
      assert.ok(text(panel).includes(contract.message));
      assert.ok(text(panel).includes(contract.fix));
    } else {
      assert.equal(diagnostic, undefined);
    }
    const blankFile = f.find(panel, (node) => node.type === 'code' && node.props.title === 'OUTPUT_FILE_BLANK');
    assert.equal(text(blankFile), 'task_spec.json');
    assert.match(text(panel), /An output in task_spec\.json has a blank file field\./);
    assert.match(text(panel), expectsContract ? /2 错误/ : /1 错误/);
    assert.match(text(render()), /result\.json/);
    assert.doesNotMatch(text(render()), /预检响应格式无效/);
  }
  assert.equal(packageCalls, 0);
});

test('[authoring-upload] confirmation gates insecure endpoints, renders receipt details, and supports unknown retry & CLI errors', async (t) => {
  const inputs = [];
  const sha256 = 'a'.repeat(64);
  const taskDir = '/workspace/task';
  const details = {
    site: 'https://site.invalid/api', maxSends: 3, accountName: 'Fixture author', sizeBytes: 500, timeout: 20 * 60 * 1000,
    visibility: 'private', sha256, idempotencyKey: 'task-package:fixture-idempotency-key',
  };
  let secure = false;
  let confirmMode = 'unknown';
  let planError = '';
  const expected = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: details.sizeBytes, sha256, counts: { agent: 2, runtime: 1, hidden: 2 } },
  };
  const { f, click, render } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      inputs.push(input.action);
      if (input.action === 'prepare') return expected;
      if (input.action === 'refreshDetails') return {
        status: 'readable', challengeId: '42', reviewStatus: 'pending', visibility: 'private',
        challengeUrl: 'https://site.invalid/challenge/42',
      };
      if (input.action === 'uploadStatus') return { operations: [] };
      if (input.action === 'plan') {
        if (planError) return { status: 'unavailable', error: planError };
        const endpoint = (secure ? 'https:' : 'http:') + '//worker.invalid/api/task-packages';
        return {
          status: 'confirm_upload', confirmationId: 'new-confirmation', canUpload: secure, ...details, endpoint,
          ...(confirmMode === 'received' ? { retryOf: { attempt: 1, status: 'unknown' } } : {}),
        };
      }
      if (input.action === 'confirm') {
        const endpoint = 'https://worker.invalid/api/task-packages';
        if (confirmMode === 'unknown') {
          return {
            status: 'unknown', id: 'upload-fixture', attempt: 1, ...details, endpoint,
            startedAt: '2026-11-29T01:00:00Z', packageRetained: true,
          };
        }
        return {
          status: 'received', id: 'upload-fixture', attempt: 2, ...details, endpoint,
          startedAt: '2026-11-29T01:01:00Z',
          receipt: { challengeId: '42', packageId: 'pkg-9', version: '1.0', challengeUrl: 'https://site.invalid/challenge/42' },
        };
      }
      return { status: 'cancelled' };
    },
  });
  await click('开始预检');
  const upload = f.find(render(), (node) => node.type?.name === 'UploadPanel');
  const local = f.render(upload.type, { ...upload.props, accountVerified: true, uploadAvailable: false });
  assert.match(text(local), /只读回执核对/);
  assert.equal(buttonLabeled(f, local, '核对上传信息'), undefined);

  const right = (accountVerified) => f.render(upload.type, { ...upload.props, accountVerified });
  assert.match(text(right(false)), /核实 Playground 账号/);
  assert.equal(f.find(right(false), (node) => node.type === 'section' && node.props['aria-label'] === '上传到平台'), undefined);

  // CLI too old error displays clear upgrade guidance.
  planError = 'cli_upload_unsupported';
  await buttonLabeled(f, right(true), '核对上传信息').props.onClick();
  assert.match(text(right(true)), /0\.1\.61/);
  planError = '';

  // Insecure HTTP endpoint disables Confirm upload.
  await buttonLabeled(f, right(true), '核对上传信息').props.onClick();
  assert.ok(buttonLabeled(f, right(true), '确认上传').props.disabled);
  assert.match(text(right(true)), /完整题包含隐藏评测材料/);
  assert.doesNotMatch(inputs.join(' '), /confirm/);
  buttonLabeled(f, right(true), '取消').props.onClick();

  // HTTPS endpoint -> first attempt ends unknown -> retry button opens confirmation with retry dedup note -> second attempt receives receipt.
  secure = true;
  await buttonLabeled(f, right(true), '核对上传信息').props.onClick();
  await buttonLabeled(f, right(true), '确认上传').props.onClick();
  const unknownReceipt = f.find(right(true), (node) => node.type?.name === 'Receipt');
  const unknownView = f.render(unknownReceipt.type, unknownReceipt.props);
  assert.match(text(unknownView), /结果待核对/);
  assert.match(text(unknownView), /沿用同一幂等键/);

  confirmMode = 'received';
  await buttonLabeled(f, unknownView, '沿用幂等键重试').props.onClick();
  assert.match(text(right(true)), /沿用已记录的幂等键重试上传/);
  await buttonLabeled(f, right(true), '确认上传').props.onClick();

  const receivedReceipt = f.find(right(true), (node) => node.type?.name === 'Receipt');
  const displayed = f.render(receivedReceipt.type, receivedReceipt.props);
  assert.match(text(displayed), /题包已接收/);
  assert.match(text(displayed), /赛题编号 42/);
  assert.match(text(displayed), /题包编号 pkg-9/);
  assert.match(text(displayed), /题包版本 1\.0/);
  await buttonLabeled(f, displayed, '核对赛题详情').props.onClick();
  const verified = f.render(receivedReceipt.type, receivedReceipt.props);
  assert.match(text(verified), /在 Playground 查看 · 42/);
  assert.match(text(verified), /审核状态 待审核/);
  assert.match(text(verified), /平台可见范围 私有/);
});

test('[review-fix-5&6] UploadPanel binds retryOperationId, shows retry_target_changed, and isolates/clears refreshError', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'c'.repeat(64);
  const opId = 'd'.repeat(64);
  const taskDir = '/workspace/task';
  const planCalls = [];
  let statusFail = true;
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const unknownOp = {
    id: opId, attempt: 1, status: 'unknown', accountName: 'Fixture author',
    site: 'https://site.invalid/api', endpoint: 'https://worker-a.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:retry-bound-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z', packageRetained: true,
  };
  const { f, click, render, setAuthUser } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') {
        if (statusFail) throw new Error('network down');
        return { operations: [unknownOp] };
      }
      if (input.action === 'plan') {
        planCalls.push(input);
        return { status: 'unavailable', error: 'retry_target_changed' };
      }
      return { status: 'cancelled' };
    },
  });
  setAuthUser({ id: 17, name: 'Fixture author' });
  await click('开始预检');
  const uploadEl = f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl.type));
  await f.mount(uploadEl);
  const view = () => f.render(uploadEl.type, uploadEl.props);

  // Initial uploadStatus failed -> refreshError is shown.
  assert.match(text(view()), /暂时无法核对上传/);

  // Successful refresh clears refreshError AND loads the unknown operation card.
  statusFail = false;
  await buttonLabeled(f, view(), '刷新').props.onClick();
  assert.doesNotMatch(text(view()), /暂时无法核对上传/);

  // Clicking retry on the Receipt card passes retryOperationId and renders retry_target_changed when endpoint differs.
  const receipt = f.find(view(), (node) => node.type?.name === 'Receipt');
  await buttonLabeled(f, f.render(receipt.type, receipt.props), '沿用幂等键重试').props.onClick();
  assert.equal(planCalls.at(-1).retryOperationId, opId);
  assert.match(text(view()), /当前上传端点与原记录不一致/);

  // A subsequent failed background refresh sets refreshError WITHOUT overwriting the action error.
  statusFail = true;
  await buttonLabeled(f, view(), '刷新').props.onClick();
  assert.match(text(view()), /当前上传端点与原记录不一致/);
  assert.match(text(view()), /暂时无法核对上传/);

  // Recovering refresh clears refreshError while preserving action state.
  statusFail = false;
  await buttonLabeled(f, view(), '刷新').props.onClick();
  assert.match(text(view()), /当前上传端点与原记录不一致/);
  assert.doesNotMatch(text(view()), /暂时无法核对上传/);
});

test('[A20/B18] UploadPanel preserves history on transient refresh/auth recheck/repackage and isolates on account switch or sign-out', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'e'.repeat(64);
  const taskDir = '/workspace/task';
  let snapshotAt = '2026-11-29T01:00:00Z';
  const makeReady = () => ({
    status: 'ready', source: taskDir, snapshotAt, uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  });
  const opA = {
    id: 'a'.repeat(64), attempt: 1, status: 'received', accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:author-a-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '101' },
  };
  const opB = {
    id: 'b'.repeat(64), attempt: 1, status: 'received', accountName: 'Author B',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:author-b-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T02:00:00Z',
    receipt: { challengeId: '202' },
  };
  let statusResponse = { operations: [opA], account: { accountId: '17' } };
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return makeReady();
      if (input.action === 'uploadStatus') return statusResponse;
      if (input.action === 'plan') {
        return {
          status: 'confirm_upload', confirmationId: 'conf-1', canUpload: true,
          site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
          endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
          sha256, sizeBytes: 500, idempotencyKey: 'task-package:new-key', timeout: 20 * 60 * 1000,
        };
      }
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  const initialKey = uploadEl().props.key;
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);

  // Initial load shows Author A's upload history.
  assert.deepEqual(receiptIds(), ['101']);

  // 1. Transient identity verification error preserves visible history and surfaces the error.
  statusResponse = { operations: [], error: 'account_verification_failed' };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  assert.match(text(renderUpload()), /暂时无法核实 Playground 账号/);

  // 2. Transient storage error also preserves visible history and surfaces upload_record_failed.
  statusResponse = { operations: [], error: 'upload_record_failed' };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  assert.match(text(renderUpload()), /无法读写 Host 的上传记录/);

  // 3. Recovery clears refreshError and keeps Author A's history.
  statusResponse = { operations: [opA], account: { accountId: '17' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  assert.doesNotMatch(text(renderUpload()), /无法读写 Host 的上传记录|暂时无法核实 Playground 账号/);

  // 4. Routine auth re-check (checking -> authenticated same account) keeps UploadPanel key & visible history.
  setAuthStatus('checking');
  assert.equal(uploadEl().props.key, initialKey);
  assert.equal(uploadEl().props.accountVerified, false);
  assert.deepEqual(receiptIds(), ['101']);
  assert.equal(buttonLabeled(f, renderUpload(), '刷新').props.disabled, true);
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  assert.equal(uploadEl().props.key, initialKey);
  assert.deepEqual(receiptIds(), ['101']);

  // 5. Re-packaging the same draft clears stale confirmation without remounting or losing upload history.
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  assert.ok(buttonLabeled(f, renderUpload(), '确认上传'));
  snapshotAt = '2026-11-29T02:00:00Z';
  const preflight = f.find(render(), (node) => node.type?.name === 'Preflight');
  await buttonLabeled(f, f.render(preflight.type, preflight.props), '重新预检').props.onClick();
  assert.equal(uploadEl().props.key, initialKey);
  assert.equal(buttonLabeled(f, renderUpload(), '确认上传'), undefined);
  assert.deepEqual(receiptIds(), ['101']);

  // 6. Host account divergence clears visible history immediately instead of mixing another account's operations.
  statusResponse = { operations: [opB], account: { accountId: '18' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // 7. Authoritative account_required clears visible history (no post-sign-out leakage).
  statusResponse = { operations: [opA], account: { accountId: '17' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  statusResponse = { operations: [], error: 'account_required' };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), []);

  // 8. Genuine account switch changes UploadPanel key AND resets state even if updated in place.
  statusResponse = { operations: [opA], account: { accountId: '17' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  setAuthStatus('authenticated', { id: 18, name: 'Author B' }, 'https://site.invalid/api');
  const switchedKey = uploadEl().props.key;
  assert.notEqual(switchedKey, initialKey);
  // Rendering the updated props directly without unmounting must STILL immediately drop Author A's history.
  assert.deepEqual(receiptIds(), []);
  statusResponse = { operations: [opB], account: { accountId: '18' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['202']);

  // 9. Explicit sign-out changes UploadPanel key AND clears Author B's history immediately.
  setAuthStatus('unauthenticated', undefined, 'https://site.invalid/api');
  assert.notEqual(uploadEl().props.key, switchedKey);
  assert.deepEqual(receiptIds(), []);
  assert.equal(f.find(renderUpload(), (node) => node.type === 'section' && node.props['aria-label'] === '上传记录'), undefined);
});

test('[A20/P1-1] Host account divergence fences in-flight uploads, rejects divergent plans/receipts, and lifts only on reconciliation', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'f'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '1'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:op-a-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '101' },
  };
  const opB = {
    id: '2'.repeat(64), attempt: 1, status: 'received', account: { accountId: '18' }, accountName: 'Author B',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:op-b-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T02:00:00Z',
    receipt: { challengeId: '202' },
  };
  const cancelled = [];
  let statusResponse = { operations: [opA], account: { accountId: '17' } };
  let nextPlan;
  let nextConfirm;
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') return statusResponse;
      if (input.action === 'cancelUpload') {
        cancelled.push(input.confirmationId);
        return { status: 'cancelled' };
      }
      if (input.action === 'plan') return nextPlan();
      if (input.action === 'confirm') return nextConfirm();
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);

  assert.deepEqual(receiptIds(), ['101']);

  // 1. A plan() returning Account B's confirmation is cancelled, fenced, and never shown under Account A.
  nextPlan = async () => ({
    status: 'confirm_upload', confirmationId: 'conf-b', canUpload: true, account: { accountId: '18' },
    site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author B',
    endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
    sha256, sizeBytes: 500, idempotencyKey: 'task-package:conf-b-key', timeout: 20 * 60 * 1000,
  });
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  await Promise.resolve();
  assert.deepEqual(cancelled, ['conf-b']);
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '确认上传'), undefined);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // 2. Reconciling back to Account A lifts the fence and restores Account A's history and planning.
  statusResponse = { operations: [opA], account: { accountId: '17' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  assert.ok(buttonLabeled(f, renderUpload(), '核对上传信息'));

  // 3. If uploadStatus detects divergence while a confirm() is in flight, the in-flight upload is aborted
  //    and Account B's late receipt can NEVER render under Account A.
  nextPlan = async () => ({
    status: 'confirm_upload', confirmationId: 'conf-a', canUpload: true, account: { accountId: '17' },
    site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
    endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
    sha256, sizeBytes: 500, idempotencyKey: 'task-package:conf-a-key', timeout: 20 * 60 * 1000,
  });
  const pendingConfirm = Promise.withResolvers();
  nextConfirm = () => pendingConfirm.promise;
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmPromise = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  statusResponse = { operations: [opB], account: { accountId: '18' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  pendingConfirm.resolve(opB);
  await confirmPromise;
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);

  // 4. Even without an intervening refresh, a confirm() resolving with Account B's receipt is rejected and fenced.
  statusResponse = { operations: [opA], account: { accountId: '17' } };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['101']);
  nextConfirm = async () => opB;
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  await buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
});

test('[A20/P2-3] AuthoringPanel retains last verified account across transient unavailable auth and clears on unauthenticated or switch', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = '7'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '3'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:unavail-key',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '303' },
  };
  const f = await clientFixture(t);
  const main = f.registrations.get('main');
  const injected = main.definition.inject();
  injected.authoringMemory.workspaceId = 'work';
  const props = {
    ...injected,
    controllerSelection: { view: 'author', workspaceId: 'work' },
    useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work', title: 'Workspace' }] }),
    renderSlot: () => null,
  };
  const top = () => f.render(main.Component, props);
  const AuthoringPanel = f.find(top(), (node) => node.type?.name === 'AuthoringPanel').type;
  const authoring = async (input) => input.action === 'prepare' ? ready : { operations: [opA], account: { accountId: '17' } };
  let authState = { authStatus: 'authenticated', accountVerified: true, uploadAccount: { accountId: '17' }, accountIdentityMissing: false };
  const renderPanel = () => f.render(AuthoringPanel, {
    workspaceId: 'work', memory: injected.authoringMemory,
    sessions: { ids: [], byId: {}, projectionsBySession: {} },
    workspace: { workspaceId: 'work', title: 'Workspace' }, archivedSessionIds: [],
    pickAuthorDirectory: async () => taskDir,
    authoring,
    ...authState,
  });
  await buttonLabeled(f, renderPanel(), '选择题目目录').props.onClick();
  await buttonLabeled(f, renderPanel(), '开始预检').props.onClick();
  const uploadEl = () => f.find(renderPanel(), (node) => node.type?.name === 'UploadPanel');
  const initialKey = uploadEl().props.key;
  t.after(() => { f.unmount(uploadEl().type); f.unmount(AuthoringPanel); });
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);

  assert.deepEqual(receiptIds(), ['303']);

  // authenticated -> unavailable (even with uploadAccount dropped by parent) preserves UploadPanel key and history.
  authState = { authStatus: 'unavailable', accountVerified: false, uploadAccount: undefined, accountIdentityMissing: false };
  assert.equal(uploadEl().props.key, initialKey);
  assert.deepEqual(receiptIds(), ['303']);
  assert.match(text(renderUpload()), /暂时无法核实 Playground 账号/);
  assert.equal(buttonLabeled(f, renderUpload(), '刷新').props.disabled, true);

  // unavailable -> authenticated (same user) keeps key and history intact.
  authState = { authStatus: 'authenticated', accountVerified: true, uploadAccount: { accountId: '17' }, accountIdentityMissing: false };
  assert.equal(uploadEl().props.key, initialKey);
  assert.deepEqual(receiptIds(), ['303']);
  assert.equal(buttonLabeled(f, renderUpload(), '刷新').props.disabled, false);

  // authenticated -> unavailable -> unauthenticated clears history immediately and rotates key.
  authState = { authStatus: 'unavailable', accountVerified: false, uploadAccount: undefined, accountIdentityMissing: false };
  assert.deepEqual(receiptIds(), ['303']);
  authState = { authStatus: 'unauthenticated', accountVerified: false, uploadAccount: undefined, accountIdentityMissing: false };
  assert.notEqual(uploadEl().props.key, initialKey);
  assert.deepEqual(receiptIds(), []);
  assert.equal(f.find(renderUpload(), (node) => node.type === 'section' && node.props['aria-label'] === '上传记录'), undefined);

  // authenticated (17) -> unavailable -> authenticated (18) isolates immediately.
  authState = { authStatus: 'authenticated', accountVerified: true, uploadAccount: { accountId: '17' }, accountIdentityMissing: false };
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['303']);
  authState = { authStatus: 'unavailable', accountVerified: false, uploadAccount: undefined, accountIdentityMissing: false };
  assert.deepEqual(receiptIds(), ['303']);
  authState = { authStatus: 'authenticated', accountVerified: true, uploadAccount: { accountId: '18' }, accountIdentityMissing: false };
  assert.notEqual(uploadEl().props.key, initialKey);
  assert.deepEqual(receiptIds(), []);
});

test('[A20/P2-4] late plan responses are discarded and cancelled after preview change or verification drop', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = '8'.repeat(64);
  const taskDir = '/workspace/task';
  let snapshotAt = '2026-11-29T01:00:00Z';
  const makeReady = () => ({
    status: 'ready', source: taskDir, snapshotAt, uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  });
  const cancelled = [];
  let pendingPlan = Promise.withResolvers();
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return makeReady();
      if (input.action === 'uploadStatus') return { operations: [], account: { accountId: '17' } };
      if (input.action === 'cancelUpload') {
        cancelled.push(input.confirmationId);
        return { status: 'cancelled' };
      }
      if (input.action === 'plan') return pendingPlan.promise;
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);

  // Case A: preview changes while plan() is in flight -> late confirmation is discarded and cancelled.
  const firstPlan = buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  snapshotAt = '2026-11-29T02:00:00Z';
  const preflight = f.find(render(), (node) => node.type?.name === 'Preflight');
  await buttonLabeled(f, f.render(preflight.type, preflight.props), '重新预检').props.onClick();
  renderUpload();
  pendingPlan.resolve({
    status: 'confirm_upload', confirmationId: 'late-preview-conf', canUpload: true, account: { accountId: '17' },
    site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
    endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
    sha256, sizeBytes: 500, idempotencyKey: 'task-package:late-preview-key', timeout: 20 * 60 * 1000,
  });
  await firstPlan;
  await Promise.resolve();
  assert.equal(buttonLabeled(f, renderUpload(), '确认上传'), undefined);
  assert.deepEqual(cancelled, ['late-preview-conf']);

  // Case B: verification drops while plan() is in flight -> late confirmation is discarded and cancelled.
  pendingPlan = Promise.withResolvers();
  const secondPlan = buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  setAuthStatus('checking');
  renderUpload();
  pendingPlan.resolve({
    status: 'confirm_upload', confirmationId: 'late-auth-conf', canUpload: true, account: { accountId: '17' },
    site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
    endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
    sha256, sizeBytes: 500, idempotencyKey: 'task-package:late-auth-key', timeout: 20 * 60 * 1000,
  });
  await secondPlan;
  await Promise.resolve();
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  assert.equal(buttonLabeled(f, renderUpload(), '确认上传'), undefined);
  assert.deepEqual(cancelled, ['late-preview-conf', 'late-auth-conf']);
});

test('[A20/P2-5] changing task directory creates a fresh draftId so previous directory history does not repopulate', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dirs = ['/workspace/task-a', '/workspace/task-b'];
  const statusCalls = [];
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => dirs.shift(),
    authoring: async (input) => {
      if (input.action === 'uploadStatus') {
        statusCalls.push(input);
        return {
          operations: input.draftId === firstDraftId ? [{
            id: '4'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
            site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
            visibility: 'private', sha256: '4'.repeat(64), sizeBytes: 500, idempotencyKey: 'task-package:dir-a-key',
            maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
            receipt: { challengeId: '404' },
          }] : [],
          account: { accountId: '17' },
        };
      }
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  const firstDraftId = uploadEl().props.draft.id;
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  assert.equal(findAll(renderUpload(), (node) => node.type?.name === 'Receipt').length, 1);

  await click('更换题目目录');
  const secondDraftId = uploadEl().props.draft.id;
  assert.notEqual(secondDraftId, firstDraftId);
  await f.mount(uploadEl());
  assert.equal(findAll(renderUpload(), (node) => node.type?.name === 'Receipt').length, 0);
  assert.equal(statusCalls.at(-1).draftId, secondDraftId);
});

test('[A20/R2-P1-1] pending status read for Account A is aborted and cannot unlock panel after divergent plan', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'a'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '5'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:r2-op-a',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '501' },
  };
  let statusHandler = async () => ({ operations: [opA], account: { accountId: '17' } });
  const cancelled = [];
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input, signal) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') return statusHandler(signal);
      if (input.action === 'cancelUpload') {
        cancelled.push(input.confirmationId);
        return { status: 'cancelled' };
      }
      if (input.action === 'plan') {
        return {
          status: 'confirm_upload', confirmationId: 'divergent-plan-b', canUpload: true, account: { accountId: '18' },
          site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author B',
          endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
          sha256, sizeBytes: 500, idempotencyKey: 'task-package:r2-plan-b', timeout: 20 * 60 * 1000,
        };
      }
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);
  assert.deepEqual(receiptIds(), ['501']);

  // Start a status read for Account A and leave it in flight.
  const pendingStatus = Promise.withResolvers();
  let capturedStatusSignal;
  statusHandler = (signal) => {
    capturedStatusSignal = signal;
    return pendingStatus.promise;
  };
  const statusPromise = buttonLabeled(f, renderUpload(), '刷新').props.onClick();

  // While status is pending, plan() observes Host Account B divergence.
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  await Promise.resolve();
  assert.deepEqual(cancelled, ['divergent-plan-b']);
  assert.equal(capturedStatusSignal.aborted, true);
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);

  // Even when the stale status read resolves late with Account A's operations, it MUST NOT restore history or unlock planning.
  pendingStatus.resolve({ operations: [opA], account: { accountId: '17' } });
  await statusPromise;
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // A subsequent fresh refresh after divergence DOES reconcile and unlock.
  statusHandler = async () => ({ operations: [opA], account: { accountId: '17' } });
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['501']);
  assert.ok(buttonLabeled(f, renderUpload(), '核对上传信息'));
});

test('[A20/R2-P1-2] sign-out or account switch during confirm clears Account A history and fences panel', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'b'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '6'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:r2-confirm-op',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '601' },
  };
  let confirmResult = { status: 'unavailable', error: 'account_required' };
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') return { operations: [opA], account: { accountId: '17' } };
      if (input.action === 'plan') {
        return {
          status: 'confirm_upload', confirmationId: 'conf-r2', canUpload: true, account: { accountId: '17' },
          site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
          endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
          sha256, sizeBytes: 500, idempotencyKey: 'task-package:r2-plan-key', timeout: 20 * 60 * 1000,
        };
      }
      if (input.action === 'confirm') return confirmResult;
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);

  // Subcase A: sign-out during confirm (error: account_required) clears A history and fences panel.
  assert.deepEqual(receiptIds(), ['601']);
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  await buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // Reconcile back to Account A.
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['601']);

  // Subcase B: account switch during confirm (error: confirm_again + account: { accountId: '18' }) clears A history and fences panel.
  confirmResult = { status: 'unavailable', error: 'confirm_again', account: { accountId: '18' } };
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  await buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);
});

test('[A20/R2-P2-3] changing authoring chat directory before first upload response isolates draftId and never reloads old upload', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'c'.repeat(64);
  const dirs = ['/workspace/chat-dir-a', '/workspace/chat-dir-b'];
  const readyFor = (dir) => ({
    status: 'ready', source: dir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  });
  const pendingConfirm = Promise.withResolvers();
  const journalByDraft = new Map();
  const statusCalls = [];
  const native = authoringSessions();
  const f = await clientFixture(t, native.services);
  const main = f.registrations.get('main');
  const injected = main.definition.inject();
  injected.authoringMemory.workspaceId = 'work';
  const authoring = async (input) => {
    if (input.action === 'start') return { status: 'started', sessionId: 'chat-1' };
    if (input.action === 'prepare') return readyFor(input.taskDir);
    if (input.action === 'plan') {
      return {
        status: 'confirm_upload', confirmationId: 'chat-conf-1', canUpload: true, account: { accountId: '17' },
        site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
        endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
        sha256, sizeBytes: 500, idempotencyKey: 'task-package:chat-dir-a', timeout: 20 * 60 * 1000,
      };
    }
    if (input.action === 'confirm') {
      const op = {
        id: '7'.repeat(64), attempt: 1, draftId: input.draftId, status: 'uploading', account: { accountId: '17' },
        accountName: 'Author A', site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
        visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:chat-dir-a',
        maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
        receipt: { challengeId: '701' },
      };
      journalByDraft.set(input.draftId, [op]);
      return pendingConfirm.promise.then(() => ({ ...op, status: 'received' }));
    }
    if (input.action === 'uploadStatus') {
      statusCalls.push(input);
      return { operations: journalByDraft.get(input.draftId) ?? [], account: { accountId: '17' } };
    }
    return { status: 'cancelled' };
  };
  const props = {
    ...injected, ...native.props,
    controllerSelection: { view: 'author', workspaceId: 'work' },
    useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work', title: 'Workspace' }] }),
  };
  const top = () => f.render(main.Component, props);
  const auth = f.find(top(), (node) => node.type?.name === 'AuthStatusPanel' && node.props.onStatusChange);
  auth.props.onStatusChange('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  const view = () => {
    const el = f.find(top(), (node) => node.type?.name === 'AuthoringPanel');
    return { ...el, props: { ...el.props, authoring, pickAuthorDirectory: async () => dirs.shift() } };
  };
  const renderPanel = () => f.render(view().type, view().props);
  const uploadEl = () => f.find(renderPanel(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => { f.unmount(uploadEl().type); f.unmount(view().type); });

  // 1. Start an authoring chat, bind initial directory /workspace/chat-dir-a, prepare, and begin confirm (in flight).
  await buttonLabeled(f, renderPanel(), '✦ 开启出题对话').props.onClick();
  const chatDraftId = uploadEl().props.draft.id;
  await buttonLabeled(f, renderPanel(), '选择题目目录').props.onClick();
  assert.equal(uploadEl().props.draft.id, chatDraftId);
  await buttonLabeled(f, renderPanel(), '开始预检').props.onClick();
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const inflightConfirm = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();

  // 2. BEFORE confirm responds, switch the directory to /workspace/chat-dir-b.
  await buttonLabeled(f, renderPanel(), '更换题目目录').props.onClick();
  const nextDraftId = uploadEl().props.draft.id;
  assert.notEqual(nextDraftId, chatDraftId);
  assert.equal(uploadEl().props.draft.directory, '/workspace/chat-dir-b');

  // 3. Even after dir-a's upload is in the journal and finishes, dir-b's UploadPanel queries nextDraftId and shows 0 receipts.
  pendingConfirm.resolve();
  await inflightConfirm;
  await f.mount(uploadEl());
  assert.equal(statusCalls.at(-1).draftId, nextDraftId);
  assert.equal(findAll(renderUpload(), (node) => node.type?.name === 'Receipt').length, 0);
});

test('[A20/R3-P1-2] stopUpload detecting sign-out or Account B fences panel and ignores late in-flight confirm receipt', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'd'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '8'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:r3-op-a',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '801' },
  };
  const lateReceiptA = {
    ...opA, id: '9'.repeat(64), receipt: { challengeId: '802' }, startedAt: '2026-11-29T01:05:00Z',
  };
  let statusHandler = async () => ({ operations: [opA], account: { accountId: '17' } });
  let pendingConfirm = Promise.withResolvers();
  let stopResult = { status: 'unavailable', error: 'confirm_again', account: { accountId: '18' } };
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input, signal) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') return statusHandler(signal);
      if (input.action === 'plan') {
        return {
          status: 'confirm_upload', confirmationId: 'conf-r3', canUpload: true, account: { accountId: '17' },
          site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
          endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
          sha256, sizeBytes: 500, idempotencyKey: 'task-package:r3-plan', timeout: 20 * 60 * 1000,
        };
      }
      if (input.action === 'confirm') return pendingConfirm.promise;
      if (input.action === 'stopUpload') return stopResult;
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);
  assert.deepEqual(receiptIds(), ['801']);

  // Subcase A: stopUpload returns Account B divergence while confirm() and uploadStatus() are in flight.
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmA = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  const pendingStatus = Promise.withResolvers();
  let statusSignal;
  statusHandler = (signal) => { statusSignal = signal; return pendingStatus.promise; };
  const statusA = buttonLabeled(f, renderUpload(), '刷新').props.onClick();

  await buttonLabeled(f, renderUpload(), '请求停止上传').props.onClick();
  assert.equal(statusSignal.aborted, true);
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // Late confirm receipt and late status for Account A MUST both be ignored.
  pendingConfirm.resolve(lateReceiptA);
  pendingStatus.resolve({ operations: [opA], account: { accountId: '17' } });
  await Promise.all([confirmA, statusA]);
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);

  // Reconcile back to Account A.
  statusHandler = async () => ({ operations: [opA], account: { accountId: '17' } });
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['801']);

  // Subcase B: stopUpload returns account_required (sign-out) while confirm() is in flight.
  pendingConfirm = Promise.withResolvers();
  stopResult = { status: 'unavailable', error: 'account_required' };
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmB = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  await buttonLabeled(f, renderUpload(), '请求停止上传').props.onClick();
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  pendingConfirm.resolve(lateReceiptA);
  await confirmB;
  assert.deepEqual(receiptIds(), []);
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
});

test('[A20/R4] in-flight submit across transient checking fences on sign-out/Account B and cleans up cleanly on Account A success', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'e'.repeat(64);
  const taskDir = '/workspace/task';
  const ready = {
    status: 'ready', source: taskDir, snapshotAt: '2026-11-29T01:00:00Z', uploadAvailable: true,
    preflight: { summary: { errors: 0, warnings: 0 }, metadata: {}, findings: [] },
    archive: { sizeBytes: 500, sha256, counts: { agent: 1, runtime: 1, hidden: 1 } },
  };
  const opA = {
    id: '1'.repeat(64), attempt: 1, status: 'received', account: { accountId: '17' }, accountName: 'Author A',
    site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 500, idempotencyKey: 'task-package:r4-op-a',
    maxSends: 3, timeout: 20 * 60 * 1000, startedAt: '2026-11-29T01:00:00Z',
    receipt: { challengeId: '901' },
  };
  const newOpA = {
    ...opA, id: '2'.repeat(64), idempotencyKey: 'task-package:r4-op-a2',
    startedAt: '2026-11-29T01:05:00Z', receipt: { challengeId: '902' },
  };
  let pendingConfirm = Promise.withResolvers();
  const cancelled = [];
  const { f, click, render, setAuthStatus } = await authoringReviewFixture(t, {
    pickAuthorDirectory: async () => taskDir,
    authoring: async (input) => {
      if (input.action === 'prepare') return ready;
      if (input.action === 'uploadStatus') return { operations: [opA], account: { accountId: '17' } };
      if (input.action === 'plan') {
        return {
          status: 'confirm_upload', confirmationId: 'conf-r4', canUpload: true, account: { accountId: '17' },
          site: 'https://site.invalid/api', maxSends: 3, accountName: 'Author A',
          endpoint: 'https://worker.invalid/api/task-packages', visibility: 'private',
          sha256, sizeBytes: 500, idempotencyKey: 'task-package:r4-plan', timeout: 20 * 60 * 1000,
        };
      }
      if (input.action === 'confirm') return pendingConfirm.promise;
      if (input.action === 'cancelUpload') {
        cancelled.push(input.confirmationId);
        return { status: 'cancelled' };
      }
      return { status: 'cancelled' };
    },
  });
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  await click('开始预检');
  const uploadEl = () => f.find(render(), (node) => node.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl().type));
  await f.mount(uploadEl());
  const renderUpload = () => f.render(uploadEl().type, uploadEl().props);
  const receiptIds = () => findAll(renderUpload(), (node) => node.type?.name === 'Receipt').map((node) => node.props.operation.receipt?.challengeId);
  assert.deepEqual(receiptIds(), ['901']);

  // Path 1: submit() is in flight, transient checking runs, submit() returns account_required -> clears A history and fences.
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmSignOut = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  setAuthStatus('checking');
  renderUpload();
  pendingConfirm.resolve({ status: 'unavailable', error: 'account_required' });
  await confirmSignOut;
  await Promise.resolve();
  assert.deepEqual(receiptIds(), []);
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);
  assert.match(text(renderUpload()), /核实 Playground 账号/);

  // Reconcile back to Account A, then test Account B returned by submit() during checking.
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['901']);
  pendingConfirm = Promise.withResolvers();
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmAccountB = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  setAuthStatus('checking');
  renderUpload();
  pendingConfirm.resolve({ status: 'unavailable', error: 'confirm_again', account: { accountId: '18' } });
  await confirmAccountB;
  await Promise.resolve();
  assert.deepEqual(receiptIds(), []);
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  assert.equal(buttonLabeled(f, renderUpload(), '核对上传信息'), undefined);

  // Path 2: checking returns to Account A while submit() succeeds -> receipt records cleanly and busy/held confirmation clear.
  await buttonLabeled(f, renderUpload(), '刷新').props.onClick();
  assert.deepEqual(receiptIds(), ['901']);
  pendingConfirm = Promise.withResolvers();
  await buttonLabeled(f, renderUpload(), '核对上传信息').props.onClick();
  const confirmSuccess = buttonLabeled(f, renderUpload(), '确认上传').props.onClick();
  setAuthStatus('checking');
  renderUpload();
  setAuthStatus('authenticated', { id: 17, name: 'Author A' }, 'https://site.invalid/api');
  renderUpload();
  pendingConfirm.resolve(newOpA);
  await confirmSuccess;
  await Promise.resolve();
  assert.deepEqual(receiptIds(), ['902', '901']);
  assert.equal(buttonLabeled(f, renderUpload(), '请求停止上传'), undefined);
  assert.equal(buttonLabeled(f, renderUpload(), '确认上传'), undefined);
  const reviewBtn = buttonLabeled(f, renderUpload(), '核对上传信息');
  assert.ok(reviewBtn);
  assert.equal(reviewBtn.props.disabled, false);
  assert.doesNotMatch(text(renderUpload()), /上传中/);
  assert.ok(cancelled.includes('conf-r4'));
});

test('PlaygroundCommandCard respects active language for challenge titles and keeps historical fallbacks', async (t) => {
  const payload = {
    playgroundCatalog: {
      competitions: { total: 1 },
      challenges: {
        total: 3,
        items: [
          { id: 'c1', title: 'English Title', titleZh: '中文标题' },
          { id: 'c2', titleZh: '仅中文标题' },
          { id: 'c3' },
        ],
      },
    },
    playgroundWorkflow: {
      kind: 'prepared',
      prepared: {
        challenge: { title: 'Prepared English', titleZh: '准备中文' },
        files: [{ path: 'a.txt' }],
      },
    },
  };
  for (const [language, expectedPages, expectedPrepared] of [
    ['en', ['English Title', '仅中文标题', 'c3'], 'Prepared English'],
    ['zh', ['中文标题', '仅中文标题', 'c3'], '准备中文'],
  ]) {
    await t.test(language, async (t) => {
      const f = await clientFixture(t, {}, {
        localStorage: { getItem: (key) => key.endsWith('ui-language') ? language : null },
      });
      const Card = f.registrations.get('playground').Component;
      const tree = f.render(Card, { node: { name: 'playground', outcome: { kind: 'success', text: JSON.stringify(payload) } } });
      const details = JSON.parse(text(f.find(tree, (node) => node.type === 'pre')));
      const pageKey = language === 'en' ? 'Challenges on this page' : '当前页赛题';
      const challengeKey = language === 'en' ? 'Challenge' : '赛题';
      assert.deepEqual(details[pageKey], expectedPages);
      assert.equal(details[challengeKey], expectedPrepared);
    });
  }
});

test('PlaygroundToolCard uses plugin English override even when host t returns Chinese', async (t) => {
  const f = await localizedFixture(t, {}, {
    localStorage: { getItem: (key) => key.endsWith('ui-language') ? 'en' : null },
  });
  const Card = f.registrations.get('playground_get_attempt').Component;
  const tree = f.render(Card, {
    phase: 'result',
    toolName: 'playground_get_attempt',
    t: f.zh,
    block: {
      meta: {
        playground: {
          ok: true,
          id: 9,
          challengeId: 'c1',
          status: 'scored',
          score: 95,
          scoringState: { state: 'final', scoreIsFinal: true, displayScore: 95 },
        },
      },
    },
  });
  const rendered = text(tree);
  assert.match(rendered, /Evaluation results/);
  assert.match(rendered, /Final score: 95/);
  assert.match(rendered, /Status reflects this query/);
  assert.doesNotMatch(rendered, /[\u4e00-\u9fff]/);
});

test('attempt tool cards display lightweight quota badges, scoringQueue with >2h hint, and diagnostic details in zh and en', async (t) => {
  for (const [lang, expectedFree, expectedCharged, hintRegex] of [
    ['zh', '不扣次', '占名额', /等待已超过 2 小时/],
    ['en', 'No quota', 'Quota used', /Waiting over 2 hours/],
  ]) {
    const f = await clientFixture(t, {}, lang === 'en'
      ? { localStorage: { getItem: (key) => key.endsWith('language') ? 'en' : null } }
      : {});
    const Card = f.registrations.get('playground_get_attempt').Component;
    const renderCard = (data) => f.render(Card, {
      phase: 'result',
      toolName: 'playground_get_attempt',
      block: { meta: { playground: { ok: true, id: 901, challengeId: 'demo', ...data } } },
    });

    const longWaitCard = renderCard({
      status: 'submitted',
      countsTowardQuota: false,
      nonScoredSubtype: 'evaluation_error',
      zeroReason: 'missing_output',
      workerStatus: 'oom_killed',
      scoringState: { state: 'queued', scoreIsFinal: false, zeroReason: 'missing_output', workerStatus: 'oom_killed' },
      scoringQueue: { stage: 'awaiting_receipt', queuePosition: 4, waitingSeconds: 8000, submittedAt: '2026-12-10T01:00:00Z' },
    });
    const freePill = f.find(longWaitCard, (node) => node.props?.className === 'pg-quota-pill');
    assert.equal(text(freePill), expectedFree);
    assert.equal(freePill.props['data-quota'], 'free');
    assert.equal(text(f.find(longWaitCard, (node) => node.props?.className === 'pg-subtype-pill')), 'evaluation_error');
    const queueBox = f.find(longWaitCard, (node) => node.props?.className === 'pg-queue-box');
    assert.match(text(queueBox), /#4/);
    assert.match(text(f.find(queueBox, (node) => node.props?.className === 'pg-queue-hint')), hintRegex);
    const diagBox = f.find(longWaitCard, (node) => node.props?.className === 'pg-diag-box');
    assert.match(text(diagBox), /missing_output/);
    assert.match(text(diagBox), /oom_killed/);

    // Short wait or workerReceivedAt present shows queue box without >2h hint; countsTowardQuota=true renders charged pill.
    const shortCard = renderCard({
      status: 'submitted',
      countsTowardQuota: true,
      scoringState: { state: 'queued', scoreIsFinal: false },
      scoringQueue: { stage: 'queued', queuePosition: 2, waitingSeconds: 3600 },
    });
    const chargedPill = f.find(shortCard, (node) => node.props?.className === 'pg-quota-pill');
    assert.equal(text(chargedPill), expectedCharged);
    assert.equal(chargedPill.props['data-quota'], 'charged');
    assert.equal(f.find(shortCard, (node) => node.props?.className === 'pg-queue-hint'), undefined);

    const receivedCard = renderCard({
      status: 'submitted',
      scoringState: { state: 'queued', scoreIsFinal: false },
      scoringQueue: { stage: 'queued', queuePosition: 1, waitingSeconds: 9000, workerReceivedAt: '2026-12-10T02:00:00Z' },
    });
    assert.equal(f.find(receivedCard, (node) => node.props?.className === 'pg-quota-pill'), undefined);
    assert.equal(f.find(receivedCard, (node) => node.props?.className === 'pg-queue-hint'), undefined);
  }
});
