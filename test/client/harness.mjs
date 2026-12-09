import assert from 'node:assert/strict';
import { createPlaygroundClient } from '../../lib/api.js';
import { registerWorkbenchQueries } from '../../lib/queries.js';
import { createWorkflow, workflowProjection } from '../../lib/workflow.js';


let fixtureId = 0;
const settle = () => new Promise((resolve) => setImmediate(resolve));
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (node?.type === 'style') return '';
  return (node?.props?.children || []).flat(Infinity).map(text).join(' ');
}
function findAll(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const child of (node.props?.children || []).flat(Infinity)) findAll(child, predicate, found);
  return found;
}

async function clientFixture(t, services = {}, browser = {}, onStoreChange) {
  let plugin;
  const states = new Map();
  const effects = [];
  const stateWrites = [];
  let hooks;
  let cursor;
  let layoutEffects;
  const sameDeps = (a, b) => Boolean(a && b) && a.length === b.length && a.every((dep, index) => Object.is(dep, b[index]));
  const React = {
    useId: () => 'fixture-id',
    useRef: (initial) => {
      const index = cursor++;
      return hooks[index] ??= { current: initial };
    },
    useMemo: (factory, deps) => {
      const index = cursor++;
      if (!sameDeps(hooks[index]?.deps, deps)) hooks[index] = { deps, value: factory() };
      return hooks[index].value;
    },
    useLayoutEffect: (effect, deps) => {
      const index = cursor++;
      const values = hooks;
      if (!sameDeps(values[index]?.deps, deps)) layoutEffects.push(() => {
        values[index]?.cleanup?.();
        values[index] = { deps, cleanup: effect() };
      });
    },
    useSyncExternalStore: (subscribe, getSnapshot) => {
      if (onStoreChange) React.useLayoutEffect(() => {
        let observed = getSnapshot();
        return subscribe(() => {
          const current = getSnapshot();
          if (Object.is(observed, current)) return;
          observed = current;
          onStoreChange();
        });
      }, [subscribe]);
      return getSnapshot();
    },
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => {
      const values = hooks;
      const index = cursor++;
      if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial;
      return [values[index], (value) => { stateWrites.push(index); values[index] = typeof value === 'function' ? value(values[index]) : value; }];
    },
    // Passive effects are collected for tests to run when simulating mounting.
    useEffect: (effect, deps) => { effects.push(Object.assign(() => effect(), { deps })); }, Fragment: Symbol('fragment'),
  };
  t.after(() => { delete globalThis.window; });
  globalThis.window = { ...browser, __ModuleLoader__: { load: (module) => { plugin = module.factory((name) => {
    if (name === 'react') return React;
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { Modal: 'native-modal' };
    if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore: (initial) => {
      let value = initial;
      const listeners = new Set();
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        set(next) {
          if (Object.is(value, next)) return;
          value = next;
          for (const listener of listeners) listener();
        },
      };
    } };
    throw Error(name);
  }); } } };
  await import(`../../client.js?fixture=${fixtureId++}`);
  const registrations = new Map();
  plugin.apply({ effect: () => {}, ...services, slots: {
    inject: (_name, fn) => { const result = fn(); if (result?.next) [...result]; },
    register: (definition, Component) => { registrations.set(definition.name === 'main' ? 'main' : definition.id || definition.key || definition.name, { definition, Component }); },
    entries: () => [],
    ...services.slots,
  } });
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    for (const child of (node.props?.children || []).flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
  }
  function render(Component, props) {
    const main = registrations.get('main');
    if (Component === main.Component && !props.noticeMemory) props = { ...props, noticeMemory: main.definition.inject().noticeMemory };
    if (!states.has(Component)) states.set(Component, []);
    hooks = states.get(Component);
    cursor = 0;
    layoutEffects = [];
    const tree = Component(props);
    layoutEffects.forEach((effect) => effect());
    return tree;
  }
  const unmount = (Component) => {
    states.get(Component)?.forEach((slot) => slot?.cleanup?.());
    states.delete(Component);
  };
  // Render the workbench for one source session and return its panels.
  function workbench(sessionId, access = true, handoff = { start: () => assert.fail('unexpected handoff') }) {
    const main = registrations.get('playground.library');
    const tree = render(main.Component, { ...main.definition.inject(),
      useSessions: (select) => select({ ids: sessionId ? [sessionId] : [], byId: sessionId ? { [sessionId]: { id: sessionId } } : {}, projectionsBySession: {} }),
      useSessionAccess: () => access, refreshProjections: async () => {}, handoff });
    return { auth: find(tree, (node) => node.type?.name === 'AuthStatusPanel'), catalog: find(tree, (node) => node.type?.name === 'CatalogPanel') };
  }
  // Fresh mount of a panel: discard its state, render, then run its mount effects.
  async function mount(element) {
    unmount(element.type);
    effects.length = 0;
    render(element.type, element.props);
    effects.splice(0).forEach((effect) => effect());
    await settle();
    return render(element.type, element.props);
  }
  return { plugin, registrations, find, render, unmount, effects, workbench, mount, stateWrites };
}
const buttonLabeled = (f, tree, label) => f.find(tree, (n) => n.type === 'button' && text(n).includes(label));

// Runs the plugin's locale registration so tests can use the same zh/en messages as DSH.
async function localizedFixture(t, services = {}) {
  const messages = {};
  const f = await clientFixture(t, { effect: (fn) => fn(), locale: { register: (_name, value) => Object.assign(messages, value) }, ...services });
  const translator = (language) => (key) => messages[language][key] ?? key;
  return { ...f, zh: translator('zh'), en: translator('en') };
}

// Routes the Client's session-free query through the real query contract and workflow onto a fake Playground client.
function historyRpc(client, calls, options = {}) {
  const services = new Map();
  const peer = {};
  let contribution;
  registerWorkbenchQueries({ provide: (key, value) => services.set(key, value), typert: { register: (value) => { contribution = value; } },
    get: () => ({ browserPeer: peer }), invocation: { peer } },
    createWorkflow({ ctx: {}, client, ...options }));
  return async (route, endpoint, payload, signal) => {
    calls.push([route, endpoint, payload]);
    try {
      const method = endpoint.split('/')[1];
      const schema = contribution.invocations.find((item) => item.method === method).parameters[0].codec.create();
      return { ok: true, value: await services.get('playgroundQueries')[method](schema.parse(payload.args.input), signal) };
    }
    catch (error) { return { ok: false, error: { code: 'gateway/internal', message: error.message } }; }
  };
}

// Workbench refresh of unscored submissions. Time is a mock clock that starts at 09:05 local time;
// `tick` advances both the two-minute interval and `Date`.
const twoMinutes = 120000;
const finalAttempt = (score) => ({ status: 'scored', score, scoringState: { state: 'final', scoreIsFinal: true, displayScore: score } });

function fakeDocument(t) {
  const listeners = new Set();
  const doc = { visibilityState: 'visible', listeners,
    addEventListener: (type, listener) => { if (type === 'visibilitychange') listeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'visibilitychange') listeners.delete(listener); },
    setVisibility(state) { doc.visibilityState = state; [...listeners].forEach((listener) => listener()); } };
  globalThis.document = doc;
  t.after(() => { delete globalThis.document; });
  return doc;
}

// Mounts the workbench over tasks whose latest receipts are `receipts` ([sessionId, receipt] pairs). `platform`
// maps a submission id to its reply: an attempt object, or an Error for a transport failure.
async function refreshHarness(t, receipts, platform, { visibility = 'visible', archived, uiWorkspace } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date(2026, 10, 2, 9, 5).getTime() });
  const document = fakeDocument(t);
  document.visibilityState = visibility;
  const calls = [];
  const held = [];
  const control = { hold: false };
  const respond = (entry) => {
    const reply = platform.get(entry.id);
    if (reply instanceof Error) entry.reject(reply);
    else entry.resolve({ ok: true, value: reply && { id: entry.id, challengeId: 'fixture', ...reply } });
  };
  const f = await localizedFixture(t, {
    connection: { rpc: { call: (route, endpoint, payload, signal) => new Promise((resolve, reject) => {
      const entry = { route, endpoint, payload, signal, id: payload.args.input.attemptId, resolve, reject };
      calls.push(entry);
      if (control.hold) held.push(entry); else respond(entry);
    }) } },
    remote: { commands: { execute: () => assert.fail('the refresh reached command history') } },
    ...(uiWorkspace ? { uiWorkspace } : {}),
  });
  const Main = f.registrations.get('playground.library').Component;
  const task = (title) => ({ challengeId: 'fixture', title, mode: 'participate' });
  const sessions = receipts.map(([id, receipt]) => ({ id, displayTitle: `Playground · ${id}`,
    projectionValues: { playgroundTask: { task: task(id), prepared: null, receipt } } }));
  const actions = f.registrations.get('playground.library').definition.inject();
  const props = () => ({ ...actions, useSessions: (select) => select({ ids: sessions.map((item) => item.id), byId: Object.fromEntries(sessions.map((item) => [item.id, item])),
    projectionsBySession: Object.fromEntries(sessions.map((item) => [item.id, { state: 'ready', values: item.projectionValues }])) }),
  ...(archived ? { useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: archived, pinnedSessionIds: [] }) } : {}),
  useSessionAccess: () => true, refreshProjections: async () => {}, run: async () => assert.fail('the refresh ran a session command'),
  openTask: () => {}, openChat: () => {}, login: async () => {}, t: f.zh });
  // Renders like React: after each render, effects whose dependencies changed clean up and run again.
  const slots = [];
  const view = { tree: undefined };
  const renderOnce = () => {
    f.effects.length = 0;
    view.tree = f.render(Main, props());
    f.effects.splice(0).forEach((run, index) => {
      const slot = slots[index];
      if (slot && run.deps && slot.deps?.length === run.deps.length && run.deps.every((dep, i) => Object.is(dep, slot.deps[i]))) return;
      slot?.cleanup?.();
      slots[index] = { deps: run.deps, cleanup: run() };
    });
    return view.tree;
  };
  // The second render shows what the effects of the first one changed, as React would after a state update.
  const flush = () => { renderOnce(); return renderOnce(); };
  const unmount = () => { slots.forEach((slot) => slot?.cleanup?.()); slots.length = 0; f.unmount(Main); };
  // StrictMode-like double mount: every effect cleans up and runs again, and component state survives.
  const remount = () => { slots.forEach((slot) => slot?.cleanup?.()); slots.length = 0; return flush(); };
  const rows = () => findAll(view.tree, (node) => node.type?.name === 'TaskSummaryRow').map((element) => {
    const row = f.render(element.type, element.props);
    const part = (className) => text(f.find(row, (node) => node.props?.className === className));
    return { id: element.props.session.id, badge: part('pg-badge'), score: part('pg-task-row-score') };
  });
  const button = () => f.find(view.tree, (node) => node.type === 'button' && node.props.className === 'pg-button pg-refresh');
  const status = () => { const node = f.find(view.tree, (node) => String(node.props?.className).includes('pg-refresh-status')); return node && text(node); };
  const release = () => held.splice(0).forEach(respond);
  const settled = async () => { await settle(); await settle(); return flush(); };
  return { f, document, calls, control, release, sessions, flush, settled, unmount, remount, rows, button, status, view, tick: (ms) => t.mock.timers.tick(ms) };
}

const fakeResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });
const attemptsPage = (items) => items.map((row) => ({ ...row, attemptId: row.id, authorId: row.authorId ?? 'test-user',
  challengeId: row.challenge_id, time: row.created_at, updatedAt: row.updated_at, scoringState: row.scoringState || (row.scoring_state ? {
    state: row.scoring_state, scoreIsFinal: ['final', 'late_scored'].includes(row.scoring_state),
    displayScore: ['final', 'late_scored'].includes(row.scoring_state) ? row.score : null, provisionalScore: row.score } : undefined) }));
function attemptsClient(respond, requests, { token = 'test-token' } = {}) {
  return createPlaygroundClient({ baseUrl: 'https://example.test', token, fetchImpl: async (url, init) => {
    if (url.pathname === '/api/auth/me') return fakeResponse({ id: 'test-user', name: 'Tester' });
    assert.equal(url.pathname, '/api/user-submissions');
    requests.push({ url, init });
    const body = await respond(url, init);
    return body?.failure ?? fakeResponse(body);
  } });
}

const isHistory = (node) => node.type?.name === 'AttemptHistory';
// Row text with runs of whitespace collapsed, since text() joins every child with a space.
const historyRows = (panel) => findAll(panel, (node) => node.type === 'li').map((li) => text(li).replace(/\s+/g, ' '));
const findButton = (panel, label) => findAll(panel, (node) => node.type === 'button' && text(node) === label)[0];
const liveStatus = (panel) => text(findAll(panel, (node) => node.props?.className === 'pg-sr-only')[0]);

async function historyFixture(t, respond, state, options) {
  const calls = [];
  const requests = [];
  const f = await localizedFixture(t, {
    connection: { rpc: { call: historyRpc(attemptsClient(respond, requests, options), calls) } },
    remote: { commands: { execute: () => assert.fail('submission history reached command history') } },
  });
  const main = f.registrations.get('playground.library');
  const session = { id: 's', displayTitle: 'Playground · Fixture', retainedBy: { mainView: 1 }, projectionValues: { playgroundTask: state } };
  // The host's real zh translator, so rows render the same `progress.*` text as the task row and drawer.
  const props = { ...main.definition.inject(), t: f.zh, useSessionAccess: () => true, refreshProjections: async () => {},
    useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask: state } } } }) };
  const row = f.find(f.render(main.Component, props), (node) => node.type?.name === 'TaskSummaryRow');
  f.find(f.render(row.type, row.props), (node) => node.props?.className === 'pg-task-row-select').props.onClick();
  const drawer = f.find(f.render(main.Component, props), (node) => node.type?.name === 'TaskDetailDrawer');
  const history = f.find(f.render(drawer.type, drawer.props), isHistory);
  assert.ok(history, 'the task drawer renders a submission history section');
  const panel = await f.mount(history);
  // mount() leaves the effects of its last render collected; they are the deps a later re-render compares with.
  return { ...f, calls, requests, drawer, history, panel, historyEffects: f.effects.splice(0) };
}

// Re-render a mounted history and run only the effects whose deps changed since `previous`, as React does.
function rerender(f, element, previous) {
  f.effects.length = 0;
  const tree = f.render(element.type, element.props);
  const effects = f.effects.splice(0);
  let ran = 0;
  effects.forEach((run, index) => {
    const old = previous[index];
    if (old && run.deps && old.deps?.length === run.deps.length && run.deps.every((dep, i) => Object.is(dep, old.deps[i]))) return;
    ran++;
    run();
  });
  return { tree, effects, ran };
}

const historyTask = (extra = {}) => ({ task: { challengeId: 'fixture', title: 'Fixture', mode: 'participate' }, prepared: null, receipt: null, ...extra });
// A receipt shaped like confirm()'s CLI-path output, with the confirmedAt stamp receiptOf writes
// (test/workflow.test.mjs checks that confirm writes it). withReceipt replays it as the
// /playground-confirm command/done text, the way the projection receives a confirmed receipt.
const confirmedReceipt = (attemptId, confirmedAt, extra = {}) => ({ ok: true, baseUrl: 'https://example.test/api', attemptId,
  status: 'submitted', bundleStatus: 'ready', traceCount: 1, challengeTitle: 'Fixture',
  args: { challenge_id: 'fixture', bundle_path: 'bundle.zip', trace_path: 'trace.json', attempt_id: attemptId }, confirmedAt, ...extra });
const withReceipt = (state, receipt) => workflowProjection.apply(state,
  { type: 'command/done', data: { text: JSON.stringify({ playgroundWorkflow: { kind: 'receipt', receipt }, ...receipt }) } });

const isOpenWeb = (node) => node.type === 'button' && /^在网页中打开(?:：|$)/.test(node.props['aria-label'] || '');

const challengeCard = { id: 'a b/c', title: 'Synthetic', titleZh: '合成赛题', discipline: 'physics', webUrl: 'https://play.bohrium.com/challenge/a%20b%2Fc' };
const challengeDetail = (overrides = {}) => ({ ok: true, id: 'a b/c', title: 'Synthetic', titleZh: '合成赛题', discipline: 'physics', origin: 'github',
  difficulty: 3, status: 'open', attempts: 12, tags: ['optics', 'fitting'],
  resources: [{ name: 'data.csv', kind: 'dataset', description: 'Input table', role: 'input', source: 'https://example.test/data.csv' }],
  contentGated: false, content: 'line 1\nline 2', truncated: false, webUrl: 'https://play.bohrium.com/challenge/a%20b%2Fc', ...overrides });
const buttonLabelled = (label) => (node) => node.type === 'button' && (node.props.children || []).flat(Infinity).includes(label);

// Competition selector: grouped options, default, info row and the query each choice sends.
const competitionTable = [
  { id: 'bohr-product', kind: 'competition', nameZh: '玻尔产品周赛', name: 'Bohrium Product Weekly Contest', status: 'live', startAt: '2026-10-21T16:00:00+08:00',
    dateText: '2026.10.21 起', timeText: '2026.10.21 16:00 起', rounds: '第一期 10.21 16:00 — 11.03 24:00 · 第二期 11.04 16:00 — 11.11 16:00',
    // As the Host sends it during period 2: each period's status, time and page, and the default period.
    periods: [
      { slug: '1', labelZh: '第一期', status: 'ended', startAt: '2026-10-21T16:00:00+08:00', endAt: '2026-11-03T24:00:00+08:00',
        dateText: '2026.10.21 — 2026.11.03', timeText: '2026.10.21 16:00 — 2026.11.03 24:00', webUrl: 'https://play.bohrium.com/competition/bohr-product?period=1' },
      { slug: '2', labelZh: '第二期', status: 'live', startAt: '2026-11-04T16:00:00+08:00', endAt: '2026-11-11T16:00:00+08:00',
        dateText: '2026.11.04 — 2026.11.11', timeText: '2026.11.04 16:00 — 2026.11.11 16:00', webUrl: 'https://play.bohrium.com/competition/bohr-product?period=2' }],
    defaultPeriod: '2', webUrl: 'https://play.bohrium.com/competition/bohr-product' },
  { id: 'knight-s4', kind: 'competition', season: 's4', nameZh: '科学骑士大师赛', status: 'live', dateText: '2026.07.27 — 2027.01.31',
    timeText: '2026.07.27 — 2027.01.31', webUrl: 'https://play.bohrium.com/hackathon-s4' },
  { id: 'season:s5', kind: 'season', season: 's5', nameZh: '春季赛 · 第五季', status: 'upcoming', dateText: '2026.12.01 — 2026.12.08',
    timeText: '2026.12.01 — 2026.12.08', webUrl: 'https://play.bohrium.com/hackathon-s5' },
  { id: 'light-chasing', kind: 'competition', nameZh: '追光者计划·招募赛', status: 'ended', dateText: '2026.10.10 — 2026.10.11',
    timeText: '2026.10.10 20:00 — 2026.10.11 20:00', webUrl: 'javascript:alert(1)' },
  { id: 'paper2arm-s1', kind: 'competition', season: 's1', nameZh: 'Paper2Arm 黑客松 · 第一季', status: 'ended', dateText: '2026.04.17',
    timeText: '2026.04.17', webUrl: 'https://play.bohrium.com/hackathon-s1' },
];

const cardIds = (panel) => findAll(panel, (node) => node.type === 'article').map((node) => node.props.key);
// The info row's note with the spaces text() puts between children squashed.
const squash = (value) => value.replace(/\s+/g, ' ').trim();
const infoRow = (panel) => findAll(panel, (node) => node.props?.['aria-label'] === '比赛信息')[0];

// Catalog paging and filters (#48).
async function pagedCatalog(t) {
  const pending = [];
  const f = await clientFixture(t, { connection: { rpc: { call: (_route, _endpoint, payload, signal) => new Promise((resolve) => pending.push({ input: payload.args.input, signal, resolve })) } } });
  const { catalog } = f.workbench('A');
  const view = () => f.render(catalog.type, catalog.props);
  await f.mount(catalog);
  const control = (label) => f.find(view(), (node) => node.props?.['aria-label'] === label);
  const button = (label) => f.find(view(), (node) => node.type === 'button' && text(node) === label);
  const count = () => text(findAll(view(), (node) => node.props?.className === 'pg-note pg-catalog-count')[0]);
  return { f, pending, view, control, button, count };
}
// `x…` ids are closed challenges, all others open.
const catalogPage = (ids, facts = {}, extra = {}) => ({ ok: true, value: { competitions: { items: [] }, competitionTable,
  challenges: { items: ids.map((id) => ({ id, title: `Title ${id}`, status: id.startsWith('x') ? 'closed' : 'open' })), ...facts }, ...extra } });
const range = (from, to) => Array.from({ length: to - from }, (_, index) => `c${from + index}`);

// #12: the API token login. `auth` is what the Host's auth query answers; every RPC and credential call is recorded.
async function tokenPanel(t, auth, { credentials, call, language, settings, codexAccess } = {}) {
  const calls = [];
  const opened = [];
  let value = auth;
  const f = await clientFixture(t, {
    remote: {
      commands: { execute: () => assert.fail('a token action reached command history') },
      credentials: {
        set: async (name, secret) => { calls.push(['set', name, secret]); await credentials?.set(name, secret); },
        unset: async (name) => { calls.push(['unset', name]); await credentials?.unset(name); },
      },
    },
    connection: { rpc: { call: async (...args) => {
      calls.push(['rpc', ...args.slice(0, 3)]);
      if (call) return call(...args);
      if (args[2].args.input.action === 'controller_codex_access') return { ok: true, value: codexAccess };
      if (args[1] === 'playgroundQueries/startAccountSwitch') {
        const id = crypto.randomUUID();
        return { ok: true, value: { ok: true, id, proof: crypto.randomUUID(), credential: 'PLAYGROUND_SWITCH_' + '1'.repeat(8) + '_' + id.replaceAll('-', '').toUpperCase() } };
      }
      return { ok: true, value: await value };
    } } },
  }, { localStorage: { getItem: (key) => key === 'dsh-playground.ui-language' ? language ?? null : null } });
  globalThis.window.open = (...args) => { opened.push(args); };
  const authElement = f.workbench(undefined).auth;
  const { setControllerCodexAccess } = f.registrations.get('main').definition.inject();
  const element = { ...authElement, props: { ...authElement.props, settings, setControllerCodexAccess } };
  const view = { calls, opened, f, element, setAuth: (next) => { value = next; },
    tree: await f.mount(element),
    rerender: () => { view.tree = f.render(element.type, element.props); return view.tree; },
    text: () => text(view.tree),
    button: (label) => f.find(view.tree, (node) => node.type === 'button' && text(node).trim() === label),
    tokenForm: () => f.find(view.tree, (node) => node.type === 'form' && ['API 令牌登录', 'Sign in with an API token', '切换账号', 'Switch account'].includes(node.props['aria-label'])),
    tokenInput: () => f.find(view.tokenForm(), (node) => node.type === 'input'),
  };
  return view;
}
function deferred() {
  return Promise.withResolvers();
}

// #55: keyboard focus. A fake document whose activeElement follows focus() on fake nodes; it extends the document a
// harness already installed (keeping its keydown listeners) or installs one with its own.
function focusDom(t) {
  const listeners = new Set();
  if (!globalThis.document) {
    globalThis.document = { addEventListener: (type, listener) => { if (type === 'keydown') listeners.add(listener); },
      removeEventListener: (type, listener) => { if (type === 'keydown') listeners.delete(listener); } };
    t.after(() => { delete globalThis.document; });
  }
  const doc = globalThis.document;
  const body = { name: 'body', isConnected: true };
  Object.assign(doc, { body, activeElement: body });
  // Document order is creation order, which is all compareDocumentPosition reports here (2: before, 4: after).
  let created = 0;
  const node = (name, extra = {}) => ({ name, isConnected: true, order: created += 1, focus() { doc.activeElement = this; },
    compareDocumentPosition(other) { return other.order < this.order ? 2 : other.order > this.order ? 4 : 0; }, ...extra });
  return { doc, body, node, listeners, active: () => doc.activeElement?.name, focus: (target) => { doc.activeElement = target; } };
}
// Dispatch a key to the document listeners, from the focused element by default; returns whether a listener
// prevented the default action.
function press(listeners, key, { shiftKey = false, target = globalThis.document?.activeElement, defaultPrevented = false } = {}) {
  let prevented = false;
  [...listeners].forEach((listener) => listener({ key, shiftKey, target, defaultPrevented, preventDefault: () => { prevented = true; } }));
  return prevented;
}
// A drawer's DOM: the title, the tabbable items in document order (an item without a box, a hidden one, is skipped)
// and, after them, a tabIndex -1 list that Tab does not stop at, like the submission history list.
function fakeDrawer(dom) {
  const title = dom.node('title');
  const items = [dom.node('first'), dom.node('middle'), dom.node('last'), dom.node('hidden', { getClientRects: () => [] })];
  const list = dom.node('history list');
  const dialog = { querySelectorAll: () => items, contains: (target) => target === title || target === list || items.includes(target) };
  const attach = (tree) => {
    findAll(tree, (node) => node.type === 'aside')[0].props.ref(dialog);
    findAll(tree, (node) => node.type === 'h2' && node.props.className === 'pg-drawer-title')[0].props.ref(title);
  };
  return { title, items, list, dialog, attach };
}

function renderPreferenceMenu(fixture, view, kind) {
  const menu = fixture.find(view, (node) => node.type?.name === 'PreferenceMenu' && node.props.kind === kind);
  return fixture.render(menu.type, menu.props);
}

async function releasePanel(t, reply) {
  const calls = [];
  const writes = [];
  const f = await clientFixture(t, {
    connection: { rpc: { call: async (route, method, { args: { input } }, signal) => {
      calls.push({ route, method, input, signal });
      return reply(input);
    } } },
    remote: { commands: { execute: () => assert.fail('release settings must not run a command') } },
  });
  globalThis.window.localStorage = { getItem: () => assert.fail('release channel must come from plugin config'), setItem: (...args) => writes.push(args) };
  const Main = f.registrations.get('main');
  const props = { ...Main.definition.inject(), useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const main = () => f.render(Main.Component, props);
  const panel = (tree) => f.find(tree, (node) => node.type?.name === 'ReleaseStatusPanel');
  assert.equal(panel(main()), undefined);
  f.find(main(), (node) => node.props?.title === '连接设置').props.onClick();
  const element = panel(main());
  const render = () => f.render(element.type, element.props);
  await f.mount(element);
  return { ...f, calls, writes, render, element, main,
    renderPage: (page) => f.render(page.type, page.props),
    checkButton: () => f.find(render(), (node) => node.type === 'button' && /检查|额度/.test(text(node))),
    check: () => f.find(render(), (node) => node.type === 'button' && /检查/.test(text(node))).props.onClick() };
}

const releaseTarget = (version, extra = {}) => ({ version, prerelease: version.includes('-'),
  notesUrl: `https://github.com/tjyyy3/dsh-playground/releases/tag/v${version}`,
  gitSpec: `github:tjyyy3/dsh-playground#${'a'.repeat(40)}`, ...extra });

const runningRelease = { currentVersion: '0.5.0-preview.7', currentChannel: 'beta', channel: 'stable',
  installedVersion: '0.5.1-beta.1', restartRequired: true, source: 'git_unpinned',
  sourceHint: '当前 Git spec 未固定完整 commit，DSH 无法更新该来源。用固定 spec 覆盖安装。仅当返回 already-installed 时才移除后重新安装。' };
const releaseReply = (input, fields = {}) => ({ ok: true, value: { ...runningRelease,
  status: input.check ? 'ready' : 'unchecked', target: null, comparison: null, ...fields } });


async function codexSidebarFixture(t, codexChats, { browser, taskRows, inspectController = async () => ({ kind: 'existing', sessionId: 'controller' }) } = {}) {
  const f = await clientFixture(t, {}, browser);
  const Main = f.registrations.get('main').Component;
  const rows = taskRows ?? [
    { childId: 'linked', label: 'Linked task', state: 'settled',
      challenge: { id: 'challenge', title: 'Linked challenge', baseUrl: 'https://example.test/api' } },
    { childId: 'legacy', label: 'Legacy task', state: 'settled' },
    { childId: 'maintenance', label: 'Maintenance task', category: 'maintenance', state: 'settled' },
  ];
  const props = { controllerSelection: { view: 'controller', workspaceId: 'ws', showTasks: true }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null, openControllerChat: async () => {},
    inspectController,
    controllerTasks: async () => ({ kind: 'ready', rows: typeof rows === 'function' ? rows() : rows }), codexChats };
  const cleanups = [];
  t.after(() => cleanups.reverse().forEach((cleanup) => cleanup?.()));
  const runEffects = (predicate = () => true) => {
    for (const effect of f.effects.splice(0).filter(predicate)) cleanups.push(effect());
  };
  const render = () => {
    f.effects.length = 0;
    return f.render(Main, props);
  };
  render(); runEffects(); await settle();
  render(); runEffects((effect) => effect.deps?.[2] === props.controllerTasks); await settle();
  const sidebar = () => f.find(render(), (node) => node.type === 'aside' && node.props.id === 'pg-controller-tasks');
  const external = (tree = sidebar()) => f.find(tree, (node) => node.type?.name === 'ExternalCodexChats');
  const renderExternal = (element = external()) => {
    f.effects.length = 0;
    return f.render(element.type, element.props);
  };
  let chatsType;
  let chatsEffects = [];
  const renderChats = (details) => {
    const element = f.find(details, (node) => node.type?.name === 'CodexChats');
    if (!element) {
      for (const effect of chatsEffects) effect.cleanup?.();
      if (chatsType) f.unmount(chatsType);
      chatsType = undefined;
      chatsEffects = [];
      return null;
    }
    chatsType = element.type;
    f.effects.length = 0;
    const tree = f.render(chatsType, element.props);
    chatsEffects = f.effects.splice(0).map((effect, index) => {
      const previous = chatsEffects[index];
      if (previous?.deps && effect.deps && previous.deps.length === effect.deps.length &&
        effect.deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return previous;
      previous?.cleanup?.();
      return { deps: effect.deps, cleanup: effect() };
    });
    return tree;
  };
  t.after(() => renderChats(null));
  const refresh = () => f.find(sidebar(), (node) => node.type === 'button' && node.props['aria-label'] === '刷新任务').props.onClick();
  const taskDetails = () => {
    const details = (tree) => f.find(tree, (node) => node.props?.id === 'pg-controller-task-details');
    const tree = render();
    if (!details(tree)) f.find(tree, (node) =>
      node.type === 'button' && ['任务详情', 'Task details'].includes(text(node))).props.onClick();
    return details(render());
  };
  return { f, props, render, sidebar, taskDetails, external, renderExternal, renderChats, refresh, runEffects };
}

function submitSession(state) {
  return { id: 'submit-task', displayTitle: 'Playground · Test challenge', createdAt: '2026-11-26T00:00:00Z',
    projectionValues: { playgroundTask: state } };
}
const submitFinal = { id: 21, challengeId: 'fixture', challengeTitle: 'Test challenge', identity: 'self',
  createdAt: '2026-11-26T16:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 71.5 } };
const submitOlder = { ...submitFinal, id: 20, createdAt: '2026-11-26T15:59:59Z', scoringState: { ...submitFinal.scoringState, displayScore: 63 } };
const submitTaskState = { task: { challengeId: 'fixture', title: 'Test challenge', cwd: '/workspace' } };

async function submitFixture(t, { state = submitTaskState, query, submission, materials, account = state.submission?.expectedAccount?.id, platformBase, materialChanges, workspaceId, refreshProjections = async () => {} } = {}) {
  const f = await clientFixture(t);
  const main = f.registrations.get('playground.library');
  const session = { ...submitSession(state), workspaceId };
  const projection = { state: 'ready', values: session.projectionValues };
  const tree = f.render(main.Component, { ...main.definition.inject(), section: 'submissions', active: true, libraryOnly: true,
    useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session }, projectionsBySession: { [session.id]: projection } }),
    useSessionAccess: () => true, refreshProjections, query, submission, materials, account, platformBase,
    ...(materialChanges && { materialChanges }) });
  const page = f.find(tree, (node) => node.type?.name === 'SubmitPage');
  assert.ok(page, 'the Submit tab renders the Instrument submission page');
  const render = (node, props = {}) => f.render(node.type, { ...node.props, ...props });
  const component = (root, name) => f.find(root, (node) => node.type?.name === name);
  const btn = (root, label) => f.find(root, (node) => node.type === 'button' && text(node).trim() === label);
  const task = () => component(render(page), 'SelectedTask');
  const workflow = () => component(render(task()), 'TaskWorkflow');
  const openScores = () => {
    btn(render(page), '提交记录与评分').props.onClick();
    return component(render(page), 'ScoringPane');
  };
  return { ...f, renderElement: render, component, btn, page, task, workflow, openScores, session };
}

function renderWithEffects(f, element, render = f.renderElement) {
  let effects = [];
  return {
    update(props) {
      f.effects.length = 0;
      const tree = render(element, props);
      effects = f.effects.splice(0).map((effect, index) => {
        const previous = effects[index];
        if (previous && effect.deps?.length === previous.deps?.length
          && effect.deps?.every((dep, i) => Object.is(dep, previous.deps[i]))) return previous;
        previous?.cleanup?.();
        return { deps: effect.deps, cleanup: effect() };
      });
      return tree;
    },
    unmount() {
      effects.forEach(({ cleanup }) => cleanup?.());
      effects = [];
      f.unmount(element.type);
    },
  };
}

const raceMaterial = (requestId) => ({ requestId, operation: 'submit', scopes: [{ path: '/materials/' + requestId, kind: 'file' }] });
const racePermissions = (request) => ({ ok: true, requests: [request], grants: [] });
const raceTicket = (request) => ({ ok: true, input: { action: 'request', material_request_id: request.requestId } });

async function settingsPageFixture(t, { version = null, cliUpdate, configuredBase, view = 'controller' } = {}) {
  const f = await clientFixture(t);
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), controllerSelection: { view },
    useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const root = () => f.render(main.Component, props);
  const connection = () => f.find(root(), (node) => node.props?.title === '连接设置');
  const open = () => connection().props.onClick();
  open();
  const getPage = () => f.find(root(), (node) => node.type?.name === 'SettingsPage');
  const page = getPage();
  const checks = { subscribe: () => () => {}, getSnapshot: () => ({ version }) };
  return { f, main, props, root, page, connection, open, getPage,
    render: () => f.render(page.type, { ...getPage().props, checks, cliUpdate, configuredBase }) };
}

export {
  attemptsClient,
  attemptsPage,
  buttonLabeled,
  buttonLabelled,
  cardIds,
  catalogPage,
  challengeCard,
  challengeDetail,
  clientFixture,
  codexSidebarFixture,
  competitionTable,
  confirmedReceipt,
  deferred,
  fakeDocument,
  fakeDrawer,
  fakeResponse,
  finalAttempt,
  findAll,
  findButton,
  fixtureId,
  focusDom,
  historyFixture,
  historyRows,
  historyRpc,
  historyTask,
  infoRow,
  isHistory,
  isOpenWeb,
  liveStatus,
  localizedFixture,
  pagedCatalog,
  press,
  raceMaterial,
  racePermissions,
  raceTicket,
  range,
  refreshHarness,
  releasePanel,
  releaseReply,
  releaseTarget,
  renderPreferenceMenu,
  renderWithEffects,
  rerender,
  runningRelease,
  settingsPageFixture,
  settle,
  squash,
  submitFinal,
  submitFixture,
  submitOlder,
  submitSession,
  submitTaskState,
  text,
  tokenPanel,
  twoMinutes,
  withReceipt,
};
