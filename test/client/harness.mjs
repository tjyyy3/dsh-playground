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
  const disposers = [];
  const effectRegistrations = [];
  const states = new Map();
  const effects = [];
  const stateWrites = [];
  let hooks;
  let cursor;
  let layoutEffects;
  let commitRefs;
  let nextId = 0;
  const contexts = new Map();
  const sameDeps = (a, b) => Boolean(a && b) && a.length === b.length && a.every((dep, index) => Object.is(dep, b[index]));
  const React = {
    createContext(initial) {
      const context = { Provider: Symbol('provider'), value: initial };
      contexts.set(context.Provider, context);
      return context;
    },
    useContext: (context) => context.value,
    useId: () => {
      const index = cursor++;
      return hooks[index] ??= `fixture-id-${nextId++}`;
    },
    useRef: (initial) => {
      const index = cursor++;
      return hooks[index] ??= { current: initial };
    },
    useMemo: (factory, deps) => {
      const index = cursor++;
      if (!sameDeps(hooks[index]?.deps, deps)) hooks[index] = { deps, value: factory() };
      return hooks[index].value;
    },
    useCallback: (callback, deps) => React.useMemo(() => callback, deps),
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
        update: (change) => {
          value = change(value);
          for (const listener of listeners) listener();
        },
      };
    } };
    throw Error(name);
  }); } } };
  await import(`../../client.js?fixture=${fixtureId++}`);
  const registrations = new Map();
  t.after(() => { for (const dispose of disposers.reverse()) dispose?.(); });
  plugin.apply({ effect: (register) => {
    if (effectRegistrations.includes(register)) disposers.push(register());
    else effectRegistrations.push(register);
  }, sessions: { list: { getSnapshot: () => undefined, subscribe: () => () => {} }, ...services.sessions }, ...services, slots: {
    inject: (_name, fn) => { const result = fn(); if (result?.next) [...result]; },
    register: (definition, Component) => { registrations.set(definition.name === 'main' ? 'main' : definition.id || definition.key || definition.name, { definition, Component }); },
    entries: () => [],
    ...services.slots,
  } });
  // Existing fixtures omit the required locale service. Keep that historical
  // no-op without letting it hide lifecycle effects under test.
  const [localeEffect] = effectRegistrations.splice(-1);
  try { localeEffect(); } catch { /* fixture has no locale implementation */ }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    for (const child of (node.props?.children || []).flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
  }
  function render(Component, props, identity = Component) {
    const main = registrations.get('main');
    if (Component === main.Component && !props.noticeMemory) props = { ...props, noticeMemory: main.definition.inject().noticeMemory };
    if (!states.has(identity)) states.set(identity, []);
    hooks = states.get(identity);
    cursor = 0;
    layoutEffects = [];
    const tree = Component(props);
    commitRefs?.(tree);
    layoutEffects.forEach((effect) => effect());
    return tree;
  }
  // Expand only the requested components, preserving keyed sibling hook state.
  function expand(node, names, path = 'root') {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((child, index) => expand(child, names, `${path}/${child?.props?.key ?? index}`));
    if (typeof node.type === 'function' && names.includes(node.type.name)) {
      return expand(render(node.type, node.props, `${path}/${node.type.name}:${node.props.key ?? ''}`), names, path);
    }
    return { ...node, props: { ...node.props, children: expand(node.props?.children ?? [], names, path) } };
  }
  function renderScoped(provider, Component, props) {
    const context = contexts.get(provider.type);
    const previous = context.value;
    context.value = provider.props.value;
    try { return render(Component, props); }
    finally { context.value = previous; }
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
  return { plugin, registrations, disposers, find, render, expand, renderScoped, unmount, effects, workbench, mount, stateWrites,
    setCommitRefs: (commit) => { commitRefs = commit; },
    installEffects: () => { for (const register of effectRegistrations.splice(0)) disposers.push(register()); },
    disposeEffects: () => { for (const dispose of disposers.splice(0).reverse()) dispose?.(); } };
}

function controllerTree(f, Main, props) {
  const tree = f.render(Main, { ...props, renderSlot: (name, data) => {
    const native = props.renderSlot?.(name, data);
    return name === 'playground.controller.session'
      ? { type: 'controller-slot', props: { name, data, children: [native, data.map, data.telemetry] } } : native;
  } });
  return f.expand(tree, ['CollaborationMap', 'CollaborationTelemetry', 'ChallengeGroup', 'WorkerCard', 'SelectedTaskInspector'], 'controller');
}

function projectionFeedFixture() {
  const listeners = new Set();
  const frames = new Map();
  let value;
  const rebuild = () => ({ projectionsBySession: Object.fromEntries([...frames].map(([sessionId, projections]) =>
    [sessionId, { state: 'ready', values: Object.fromEntries([...projections].map(([key, row]) => [key, row.value])) }])) });
  value = rebuild();
  let pending = false;
  let publishing = false;
  const notify = () => {
    pending = false;
    if (publishing || listeners.size === 0) {
      value = rebuild();
      return;
    }
    publishing = true;
    value = rebuild();
    for (const listener of listeners) listener();
    publishing = false;
  };
  return {
    list: {
      getSnapshot: () => value,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    },
    listenerCount: () => listeners.size,
    apply(frame) {
      const { sessionId, key, seq, value: projection } = frame;
      const projections = frames.get(sessionId) ?? new Map();
      if (projections.get(key)?.seq >= seq) return;
      frames.set(sessionId, projections);
      projections.set(key, { seq, value: projection });
      value = rebuild();
      if (!pending) {
        pending = true;
        queueMicrotask(notify);
      }
    },
  };
}

// Open the task drawer for one session in the given workflow state and render its TaskWorkflow.
function taskDrawer(f, getState, run, { access = true, running = false, submission } = {}) {
  const Main = f.registrations.get('playground.library').Component;
  const session = { id: 's', displayTitle: 'Playground · Fixture', retainedBy: { mainView: 1 }, running };
  const props = { useSessions: (select) => select({ ids: ['s'], byId: { s: session }, projectionsBySession: { s: { state: 'ready', values: { playgroundTask: getState() } } } }),
    useSessionAccess: () => access, refreshProjections: async () => {}, run, submission, openTask: () => {}, openChat: () => {}, login: async () => {}, t: (s) => s };
  const row = f.find(f.render(Main, props), (n) => n.type?.name === 'TaskSummaryRow');
  f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  return () => {
    const drawer = f.find(f.render(Main, props), (n) => n.type?.name === 'TaskDetailDrawer');
    const selected = f.find(f.render(drawer.type, drawer.props), (n) => n.type?.name === 'SelectedTask');
    const task = f.render(selected.type, selected.props);
    return f.render(task.type, task.props);
  };
}

const buttonLabeled = (f, tree, label) => f.find(tree, (n) => n.type === 'button' && text(n).includes(label));

// Runs the plugin's locale registration so tests can use the same zh/en messages as DSH.
async function localizedFixture(t, services = {}, browser = {}) {
  const messages = {};
  const f = await clientFixture(t, { effect: (fn) => fn(), locale: { register: (_name, value) => Object.assign(messages, value) }, ...services }, browser);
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

// Expected row, drawer and attempt-card display for one receipt. `card` is the score line of the
// drawer's attempt card; undefined means the card shows no score line.
const view = (stage, badge, tone, score, card) => ({ stage, badge, tone, score, card });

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

const alerts = (panel) => findAll(panel, (node) => node.props?.role === 'alert').map(text);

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
  const props = { ...main.definition.inject(), t: f.zh, account: options?.account, useSessionAccess: () => true, refreshProjections: async () => {},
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

const heading = (f, panel) => f.find(panel, (node) => node.type === 'h3');

const isOpenWeb = (node) => node.type === 'button' && /^在网页中打开(?:：|$)/.test(node.props['aria-label'] || '');

const challengeCard = { id: 'a b/c', title: 'Synthetic', titleZh: '合成赛题', discipline: 'physics', webUrl: 'https://play.bohrium.com/challenge/a%20b%2Fc' };

const challengeDetail = (overrides = {}) => ({ ok: true, id: 'a b/c', title: 'Synthetic', titleZh: '合成赛题', discipline: 'physics', origin: 'github',
  difficulty: 3, status: 'open', attempts: 12, tags: ['optics', 'fitting'],
  resources: [{ name: 'data.csv', kind: 'dataset', description: 'Input table', role: 'input', source: 'https://example.test/data.csv' }],
  contentGated: false, content: 'line 1\nline 2', truncated: false, webUrl: 'https://play.bohrium.com/challenge/a%20b%2Fc', ...overrides });

const buttonLabelled = (label) => (node) => node.type === 'button' && (node.props.children || []).flat(Infinity).includes(label);

// The catalog panel with one card. Detail reads stay pending until a test resolves them, so each
// test controls the order in which reads settle. `open` clicks "查看详情" and mounts the drawer.
async function challengeDrawerHarness(t, renderFactorySlot) {
  const reads = [];
  const call = (_path, _method, { args: { input } }, signal) => {
    if (input.action === 'catalog') return Promise.resolve({ ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, challenges: { items: [challengeCard] } } });
    if (input.action === 'challenge') return new Promise((resolve, reject) => reads.push({ input, signal, resolve, reject }));
    return Promise.resolve({ ok: false, error: { code: 'transport' } });
  };
  const f = await clientFixture(t, { connection: { rpc: { call } } });
  const listeners = new Set();
  globalThis.document = { addEventListener: (type, listener) => { if (type === 'keydown') listeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'keydown') listeners.delete(listener); } };
  t.after(() => { delete globalThis.document; });
  const handoffs = [];
  const catalogElement = f.workbench(undefined, false, { start: (challenge) => handoffs.push(challenge) }).catalog;
  catalogElement.props.renderFactorySlot = renderFactorySlot;
  await f.mount(catalogElement);
  const catalog = () => f.render(catalogElement.type, catalogElement.props);
  const drawerElement = () => f.find(catalog(), (node) => node.type?.name === 'ChallengeDetailDrawer');
  let current;
  // `attach(tree)` runs between the first render and the mount effects, where React attaches the refs.
  const open = (attach) => {
    f.find(catalog(), buttonLabelled('查看详情')).props.onClick();
    const element = drawerElement();
    f.unmount(element.type);
    f.effects.length = 0;
    const tree = f.render(element.type, element.props);
    attach?.(tree);
    const effects = f.effects.splice(0);
    current = { element, effects, cleanups: effects.map((effect) => effect()) };
    return current;
  };
  const view = () => f.render(current.element.type, current.element.props);
  // What React does when the drawer leaves the tree.
  const unmountDrawer = () => current.cleanups.forEach((cleanup) => cleanup?.());
  const respond = async (index, value) => { reads[index].resolve({ ok: true, value }); await settle(); };
  return { f, reads, listeners, handoffs, open, view, catalog, drawerElement, unmountDrawer, respond, escape: () => [...listeners].forEach((listener) => listener({ key: 'Escape' })) };
}

function jumpToChallengeSection(harness, label) {
  const tab = harness.f.find(harness.view(), (node) => node.type === 'button' && text(node) === label);
  tab.props.onClick();
  return harness.view();
}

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

async function controllerHandoffHarness(t, { workspaceId = '', inspections = {}, dispatch, navigate, pickDirectory, query, controllerTasks, controllerChallengeTasks,
  workspacePhase = 'ready', workspaceState,
  workspaceItems = [{ workspaceId: 'one', title: 'One', sessionIds: ['main-one'] }, { workspaceId: 'two', title: 'Two', sessionIds: ['main-two'] }],
} = {}) {
  const calls = [];
  let activePanelId = 'playground';
  const f = await clientFixture(t, { uiWorkspace: { openSession: (id) => calls.push(['native', id]), pickDirectory },
    workspaces: { create: async ({ path }) => {
      calls.push(['register', path]);
      const created = { workspaceId: 'registered', title: 'Registered', path };
      workspaceItems = [...workspaceItems, created];
      return created;
    } },
    layout: { panelInfo: { getSnapshot: () => ({ activePanelId }) }, selectPanel: (panel) => calls.push(['panel', panel]) }, connection: { rpc: { call: async (_route, endpoint, { args: { input } }) => {
    if (endpoint === 'playgroundQueries/query') {
      return { ok: true, value: query ? await query(input) : { competitions: { items: [] }, challenges: { items: [challengeCard] } } };
    }
    calls.push([endpoint, input]);
    return { ok: true, value: await dispatch(input) };
  } } } });
  const main = f.registrations.get('main');
  const actions = main.definition.inject();
  const selectedSession = { id: 'unrelated', retainedBy: { mainView: 1 } };
  actions.controllerSelection.workspaceId = workspaceId;
  const props = { ...actions, usePanelInfo: (select) => select(actions.hooks.panelInfo.getSnapshot()),
    useControllerTarget: (select) => select(actions.hooks.controllerTarget.getSnapshot()),
    useWorkspaces: (select) => select({ phase: workspacePhase, state: workspaceState, items: workspaceItems }),
    useSessions: (select) => select({ ids: [selectedSession.id], byId: { [selectedSession.id]: selectedSession } }),
    inspectController: async ({ workspaceId }) => inspections[workspaceId],
    openController: async (input) => { calls.push(['initialize', input]); return { kind: 'opened', sessionId: input.expectedSessionId || 'new-controller' }; },
    openControllerChat: async (sessionId) => { calls.push(['open', sessionId]); return navigate?.(sessionId); },
    controllerTasks,
    controllerChallengeTasks,
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }),
  };
  const view = () => { f.effects.length = 0; return controllerTree(f, main.Component, props); };
  const activeEffects = [];
  t.after(() => activeEffects.forEach((effect) => effect?.cleanup?.()));
  const runEffects = async () => {
    f.effects.splice(0).forEach((effect, index) => {
      const previous = activeEffects[index];
      if (previous && effect.deps?.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
      previous?.cleanup?.();
      activeEffects[index] = { deps: effect.deps, cleanup: effect() };
    });
    await settle();
  };
  view();
  await runEffects();
  f.find(view(), buttonLabelled('赛题')).props.onClick();
  const catalogSlot = () => f.find(view(), (node) => node.props?.data?.section === 'catalog').props.data;
  const library = f.registrations.get('playground.library');
  const catalog = () => f.find(f.render(library.Component, { ...props, ...catalogSlot(), t: (key) => key }), (node) => node.type?.name === 'CatalogPanel');
  await f.mount(catalog());
  const cardButton = () => {
    const panel = catalog();
    const button = f.find(f.render(panel.type, panel.props), (node) => node.type?.name === 'DispatchChallengeButton');
    return f.render(button.type, button.props);
  };
  const modal = () => {
    const dialog = f.find(view(), (node) => node.type?.name === 'ControllerHandoffDialog');
    return dialog ? f.render(dialog.type, dialog.props) : undefined;
  };
  const workspaceRadios = () => findAll(modal(), (node) => node.type === 'input' && node.props.type === 'radio');
  const modalWorkspace = () => workspaceRadios().find((radio) => radio.props.checked)?.props.value ?? '';
  const chooseModalWorkspace = (id) => workspaceRadios().find((radio) => radio.props.value === id).props.onChange();
  const modalButton = (label) => f.find(modal(), buttonLabelled(label));
  const checkStatement = () => f.mount(f.find(view(), (node) => node.type?.name === 'ControllerHandoffDialog'));
  const refresh = async () => { view(); await runEffects(); };
  const changeWorkspace = async (workspaceId) => {
    f.find(view(), (node) => node.type === 'select' && node.props['aria-label'] === '工作区').props.onChange({ target: { value: workspaceId } });
    await refresh();
  };
  const dispatchCalls = () => calls.filter(([name]) => name === 'playgroundQueries/dispatchChallenge').map(([, input]) => input);
  calls.length = 0;
  const remount = async () => {
    activeEffects.splice(0).forEach((effect) => effect?.cleanup?.());
    f.unmount(main.Component);
    await refresh();
  };
  const notices = () => {
    activePanelId = null;
    view();
    activePanelId = 'playground';
    return f.mount(f.find(view(), (node) => node.type?.name === 'CompetitionNotices'));
  };
  const setWorkspaces = (items, phase = 'ready', state) => { workspaceItems = items; workspacePhase = phase; workspaceState = state; };
  return { f, calls, view, notices, catalog, cardButton, modal, modalWorkspace, chooseModalWorkspace, workspaceRadios, modalButton, checkStatement, changeWorkspace, setWorkspaces, refresh, remount, dispatchCalls };
}

const existingController = (sessionId) => ({ kind: 'existing', sessionId, archived: false });

const noticeScope = 'https://play.example';

function noticeQuery(target, { detail = challengeCard, reads = [], key = 'edition' } = {}) {
  return (input) => {
    reads.push(input);
    if (input.action === 'competition_notices') return { ok: true, scope: noticeScope, sources: ['test'], items: [
      { source: 'test', key, officialStatus: 'active', title: 'Weekly contest', target, webUrl: noticeScope + '/competition/weekly' },
      { source: 'test', key: 'other', officialStatus: 'active', title: 'Another contest', target: { kind: 'collection' } },
    ] };
    if (input.action === 'diagnostics') return { ok: true };
    if (input.action === 'challenge') return { ok: true, ...detail };
    assert.equal(input.action, 'catalog');
    return { ok: true, competitionTable: [{ id: 'bohr-product', kind: 'competition', periods: [{ slug: '5' }] },
      { id: 'knight-s4', kind: 'competition', groups: [{ key: 'r8', count: 2 }] }],
      challenges: { items: [challengeCard] } };
  };
}

const singleNotice = { kind: 'challenge', challengeId: challengeCard.id, title: challengeCard.id, competition: 'bohr-product', period: '5' };

function renderPreferenceMenu(fixture, view, kind) {
  const menu = fixture.find(view, (node) => node.type?.name === 'PreferenceMenu' && node.props.kind === kind);
  return fixture.render(menu.type, menu.props);
}

async function releasePanel(t, reply, { storage, language } = {}) {
  const calls = [];
  const writes = [];
  const browser = storage ? { localStorage: storage }
    : language ? { localStorage: { getItem: (key) => key === 'dsh-playground.ui-language' ? language : null, setItem: (...args) => writes.push(args) } }
      : {};
  const f = await clientFixture(t, {
    connection: { rpc: { call: async (route, method, { args: { input } }, signal) => {
      calls.push({ route, method, input, signal });
      return reply(input, method);
    } } },
    remote: { commands: { execute: () => assert.fail('release settings must not run a command') } },
  }, browser);
  if (!storage && !language) globalThis.window.localStorage = { getItem: () => assert.fail('release channel must come from plugin config'), setItem: (...args) => writes.push(args) };
  const Main = f.registrations.get('main');
  const props = { ...Main.definition.inject(), useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const main = () => f.render(Main.Component, props);
  const panel = (tree) => f.find(tree, (node) => node.type?.name === 'ReleaseStatusPanel');
  assert.equal(panel(main()), undefined);
  f.find(main(), (node) => ['连接设置', 'Connection settings'].includes(node.props?.title)).props.onClick();
  const element = panel(main());
  const render = () => f.render(element.type, element.props);
  await f.mount(element);
  return { ...f, calls, writes, render, element, main,
    renderPage: (page) => f.render(page.type, page.props),
    checkButton: () => f.find(render(), (node) => node.type === 'button' && /检查|额度|Check|rate limit/i.test(text(node))),
    check: () => f.find(render(), (node) => node.type === 'button' && /检查|Check/i.test(text(node))).props.onClick() };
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
  const props = { ...f.registrations.get('main').definition.inject(), controllerSelection: { view: 'controller', workspaceId: 'ws', showTasks: true }, useControllerTarget: (select) => select(null),
    usePanelInfo: (select) => select({ activePanelId: 'playground' }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Fixture workspace' }] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }), openControllerChat: async () => {},
    inspectController,
    controllerTasks: async () => ({ kind: 'ready', rows: typeof rows === 'function' ? rows() : rows }), codexChats };
  const cleanups = [];
  t.after(() => cleanups.reverse().forEach(({ cleanup }) => cleanup?.()));
  const runEffects = (predicate = () => true) => {
    for (const effect of f.effects.splice(0).filter(predicate)) cleanups.push({ cleanup: effect(), deps: effect.deps });
  };
  const refreshTaskReader = () => runEffects((effect) => effect.deps?.[2] === props.controllerTasks);
  let collaboration;
  const render = () => {
    f.effects.length = 0;
    return f.render(Main, { ...props, renderSlot: (name, data) => {
      if (name === 'playground.controller.session') collaboration = data;
      return props.renderSlot(name, data);
    } });
  };
  render(); runEffects(); await settle();
  render(); runEffects((effect) => effect.deps?.[2] === props.controllerTasks); await settle();
  let taskEvents = 0;
  const notifyTasks = async () => {
    props.controllerTaskChanges.set(++taskEvents);
    await settle();
    // Own every synchronous main-render effect. Retain the task subscription
    // across data completions, as React does for unchanged effect inputs.
    runEffects((effect) => effect.deps?.[2] !== props.controllerTasks);
    runEffects((effect) => effect.deps?.[2] === props.controllerTasks && !cleanups.some(({ deps }) => deps === effect.deps));
  };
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
  const mapComponents = ['CollaborationMap', 'ChallengeGroup', 'WorkerCard'];
  const map = () => { render(); return f.expand(collaboration.map, mapComponents, 'map'); };
  const inspector = () => f.expand(f.find(sidebar(), (node) => node.type?.name === 'SelectedTaskInspector'), ['SelectedTaskInspector'], 'inspector');
  const stage = () => {
    render();
    const session = f.registrations.get('playground.controller.session');
    const content = f.registrations.get('playground.controller.content');
    const element = f.render(session.Component, { ...collaboration, sessionId: 'controller',
      useSession: (select) => select({ openState: 'open', blank: false }),
      useConversation: (select) => select({ activeTargets: new Set() }),
      useSessions: props.useSessions,
      renderSlot: (name, input) => {
        assert.equal(name, 'playground.controller.content');
        return { type: content.Component, props: { ...input, sessionId: 'controller',
          useControllerTrajectory: () => false,
          renderFactorySlot: (slot, input, options) => ({ type: 'native-content', props: { slot, input, options } }) } };
      },
    });
    return f.expand(element, ['ControllerSessionContent', 'CollaborationTelemetry', ...mapComponents], 'stage');
  };
  const openMap = () => (buttonLabeled(f, stage(), '协同图谱') ?? buttonLabeled(f, stage(), 'Collaboration map')).props.onClick();
  const selectTask = (id) => {
    openMap();
    const card = f.find(map(), (node) => node.props?.['data-child-id'] === id);
    assert.ok(card, `task card ${id} exists`);
    card.props.onClick();
    return inspector();
  };
  return { f, props, render, sidebar, map, inspector, stage, openMap, selectTask, external, renderExternal, renderChats, refresh, runEffects, refreshTaskReader, notifyTasks };
}

const homeReply = {
  ok: true, stats: { challenges: 41, disciplines: 7, attempts: 321, discussions: 12, knights: 19 },
  competitions: [{ id: 'season:field-trial', kind: 'season', season: 'field-trial', nameZh: '野外测量练习赛',
    status: 'live', endAt: '2035-01-04T12:00:00Z', count: 5 }],
  challenges: [{ id: 'fixture-maps', titleZh: '比较虚构地图', attempts: 4 }],
  feed: [{ text: '<strong>样例研究员</strong> 提交了比较虚构地图', time: '2035-01-03T12:00:00Z' }],
};

function homeSectionReply(reply, { action, section }) {
  if (reply instanceof Error) throw reply;
  if (action === 'home_cache') return { ok: true, sections: {} };
  const { challenges, attempts, disciplines, discussions, knights } = reply.stats ?? {};
  const values = { facets: { challenges, attempts, disciplines }, participation: knights, discussions,
    competitions: reply.competitions ?? [], challenges: reply.challenges ?? [], feed: reply.feed ?? [] };
  return { ok: true, value: values[section], updatedAt: Date.now() };
}

async function homeFixture(t, reply = homeReply, extra = {}) {
  const f = await clientFixture(t);
  const { Component, definition } = f.registrations.get('main');
  const calls = [];
  const props = { ...definition.inject(), useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    query: async (input) => homeSectionReply(reply, input),
    renderSlot: (name, input) => { calls.push([name, input]); return null; }, ...extra };
  const render = () => f.render(Component, props);
  const home = () => f.find(render(), (node) => node.type?.name === 'HomePanel');
  const renderHome = (overrides) => {
    const element = home();
    return element && f.render(element.type, { ...element.props, ...overrides });
  };
  const bindEffects = (element) => renderWithEffects(f, element, (node, next) => f.render(node.type, next));
  const controller = bindEffects({ type: Component });
  let content;
  const unmountHome = () => { content?.unmount(); content = undefined; };
  const commit = (overrides) => {
    const tree = controller.update(props);
    const element = f.find(tree, (node) => node.type?.name === 'HomePanel');
    if (element) (content ??= bindEffects(element)).update({ ...element.props, ...overrides });
    else unmountHome();
  };
  const unmount = () => { unmountHome(); controller.unmount(); };
  t.after(unmount);
  const mount = async (overrides) => {
    commit(overrides);
    await settle();
    return renderHome(overrides);
  };
  return { f, props, Component, calls, render, home, renderHome, mount, commit, unmount };
}

function submitSession(state) {
  return { id: 'submit-task', displayTitle: 'Playground · Test challenge', createdAt: '2026-11-26T00:00:00Z',
    projectionValues: { playgroundTask: state } };
}

const submitFinal = { id: 21, challengeId: 'fixture', challengeTitle: 'Test challenge', identity: 'self',
  createdAt: '2026-11-26T16:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 71.5 } };

const submitOlder = { ...submitFinal, id: 20, createdAt: '2026-11-26T15:59:59Z', scoringState: { ...submitFinal.scoringState, displayScore: 63 } };

const submitTaskState = { task: { challengeId: 'fixture', title: 'Test challenge', cwd: '/workspace' } };

async function submitFixture(t, { state = submitTaskState, query, submission, account = state.submission?.expectedAccount?.id ?? 'submit-account', platformBase, workspaceId, refreshProjections = async () => {}, browser, locale } = {}) {
  const f = await clientFixture(t, locale ? { locale } : {}, browser);
  const main = f.registrations.get('playground.library');
  const session = { ...submitSession(state), workspaceId };
  const projection = { state: 'ready', values: session.projectionValues };
  const tree = f.render(main.Component, { ...main.definition.inject(), section: 'submissions', active: true, libraryOnly: true,
    useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session }, projectionsBySession: { [session.id]: projection } }),
    useSessionAccess: () => true, refreshProjections, query, submission, account, platformBase,
    authStatus: account == null ? 'unauthenticated' : 'authenticated' });
  const page = f.find(tree, (node) => node.type?.name === 'SubmitPage');
  assert.ok(page, 'the Submit tab renders the Instrument submission page');
  const render = (node, props = {}) => f.render(node.type, { ...node.props, ...props });
  const component = (root, name) => f.find(root, (node) => node.type?.name === name);
  const btn = (root, label) => f.find(root, (node) => node.type === 'button' && text(node).trim() === label);
  const task = () => component(render(page), 'SelectedTask');
  const workflow = () => component(render(task()), 'TaskWorkflow');
  const openScores = () => {
    (btn(render(page), '提交记录与评分') || btn(render(page), 'Submissions and scores')).props.onClick();
    const pane = component(render(page), 'ScoringPane');
    return pane ? { ...pane, props: { ...pane.props, direct: true } } : pane;
  };
  return { ...f, renderElement: render, component, btn, page, task, workflow, openScores, session };
}

async function starfieldFixture(t, { attempts = [], workspaceTasks = [], periods = [], catalog = [], sota = {}, browser, locale }) {
  const f = await submitFixture(t, {
    account: railAccount, platformBase: railBase, browser, locale,
    query: async ({ action, challengeId }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: { 'bohr-product': { periods } } };
      if (action === 'my_attempts') return { ok: true, baseUrl: railBase, attemptEvidence: attempts };
      if (action === 'catalog') return { ok: true, challenges: { items: catalog } };
      if (action === 'challenge_leaderboard') return { ok: true, sota: { score: sota[challengeId] } };
      return { ok: true };
    },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'starfield'));
  t.after(() => mounted.unmount());
  mounted.update();
  await settle();
  mounted.update();
  await settle();
  return { ...f, renderStarfield: mounted.update };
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

async function settingsPageFixture(t, { version = null, cliUpdate, configuredBase, view = 'controller', language, onStoreChange } = {}) {
  const events = new EventTarget();
  const f = await clientFixture(t, {}, {
    ...(language && { localStorage: { getItem: (key) => key === 'dsh-playground.ui-language' ? language : null } }),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  }, onStoreChange);
  const main = f.registrations.get('main');
  const props = { ...main.definition.inject(), controllerSelection: { view },
    useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const root = () => f.render(main.Component, props);
  const connection = () => f.find(root(), (node) => ['连接设置', 'Connection settings'].includes(node.props?.title));
  const open = () => connection().props.onClick();
  open();
  const getPage = () => f.find(root(), (node) => node.type?.name === 'SettingsPage');
  const page = getPage();
  const reportCliUpdate = (update) => f.find(getPage(), (node) => node.type?.name === 'AuthStatusPanel')
    .props.onStatusChange('unauthenticated', undefined, configuredBase, update);
  if (cliUpdate) reportCliUpdate(cliUpdate);
  const checks = { subscribe: () => () => {}, getSnapshot: () => ({ version }) };
  let cliType;
  const render = () => {
    const tree = f.render(page.type, { ...getPage().props, checks, configuredBase });
    if (cliType && !f.find(tree, (node) => node.type === cliType)) {
      f.unmount(cliType);
      cliType = undefined;
    }
    return tree;
  };
  const renderCli = () => {
    const cli = f.find(render(), (node) => node.type?.name === 'CliSettings');
    cliType = cli.type;
    return f.render(cli.type, cli.props);
  };
  const checkLocalCli = () => f.find(renderCli(), (node) =>
    buttonLabelled('检测本机 CLI')(node) || buttonLabelled('重试')(node)).props.onClick();
  return { f, main, props, root, page, connection, open, getPage, reportCliUpdate, render, renderCli, checkLocalCli };
}

async function diagnosticsFixture(t, { clipboard, configuredBase = 'https://play.bohrium.com', authStatus = 'authenticated',
  releaseInfo, browserPlatform = 'Linux x86_64', language, onStoreChange } = {}) {
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard, platform: browserPlatform }));
  const h = await settingsPageFixture(t, { configuredBase, language, onStoreChange });
  const component = () => h.f.find(h.render(), (node) => node.type?.name === 'DiagnosticsPanel');
  const render = () => {
    const node = component();
    assert.ok(node, 'settings contains the diagnostics panel');
    return h.f.render(node.type, { ...node.props, authStatus, releaseInfo });
  };
  const copyButton = (tree = render()) => h.f.find(tree, (node) => node.type === 'button'
    && node.props['data-copy-label'] === (language === 'en' ? 'Copy diagnostics' : '复制诊断信息'));
  const copy = () => copyButton().props.onClick();
  return { ...h, component, copy, copyButton, panel: render, store: h.props.diagnostics };
}

const railAccount = 'rail-account';

const railBase = 'https://play.example.test';

const railChallenge = { id: 'rail-challenge', title: 'Rail challenge', baseUrl: railBase };

const railSession = 'submit-task';

const railQuota = { requestId: 'rail-quota', status: 'awaiting_user', policy: { askFirst: true },
  expectedAccount: { id: railAccount }, baseUrl: railBase, workspaceId: 'ws',
  counts: { scope: 'current_account', counted: 2, lifetime: 5 }, limits: [{ period: 'day', limit: 3 }] };

async function rightRailFixture(t, { rows, state, submission, query, run, submissionChanges, refreshProjections, account = railAccount } = {}) {
  const child = { childId: railSession, label: 'Rail child', mode: 'continuable', challenge: railChallenge,
    state: 'ended', liveEnd: { stopReason: 'error' }, createdAt: '2026-11-26T10:00:00Z' };
  const panel = await codexSidebarFixture(t, undefined, { taskRows: rows ?? [child] });
  const { f } = panel;
  const component = (tree, name) => f.find(tree, (node) => node.type?.name === name);
  const render = (element, overrides) => f.render(element.type, { ...element.props, ...overrides });
  const button = (tree, label) => f.find(tree, (node) => node.type === 'button' && text(node) === label);
  const rail = panel.sidebar();
  const attention = component(rail, 'ControllerAttention');
  const workflowState = () => ({ task: { challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }, ...state?.() });
  const session = { id: railSession, workspaceId: 'ws' };
  const access = () => true;
  const workflowProps = { session, state: workflowState(), useSessionAccess: access, workspaceId: 'ws', controllerId: 'controller',
    account, platformBase: railBase, submission, run, submissionChanges, refreshProjections };
  const attentionTree = () => render(attention, { ...workflowProps, tasks: [{ session: { ...session, running: rows?.[0]?.state === 'running' }, state: workflowState() }] });
  const workflow = (section) => {
    const node = f.find(attentionTree(), (item) => item.type?.name === 'RailTaskAction' && item.props.section === section);
    return node && component(render(node), 'TaskWorkflow');
  };
  const reader = component(panel.render(), 'ControllerResultsReader');
  const schedule = component(rail, 'ControllerRailSchedule');
  return { ...panel, attentionTree, renderElement: render, button, rail, workflow,
    results: () => {
      f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel').props.onStatusChange(account == null ? 'unauthenticated' : 'authenticated', { id: account }, railBase);
      render(reader, { query, account, platformBase: railBase });
      const effects = f.effects.splice(0);
      const tree = account == null ? null : panel.map();
      f.effects.push(...effects);
      return tree;
    }, schedule };
}

const railQuotaLabel = '确认提交';

function review146ControllerState(panel, projection, extra = {}) {
  const session = { id: railSession, workspaceId: 'ws', cwd: '/workspace',
    projectionValues: review146Ready(undefined).values };
  Object.assign(panel.props, {
    useSessionAccess: () => true,
    useSessions: (select) => select({ ids: [railSession], byId: { [railSession]: session },
      projectionsBySession: { [railSession]: projection() } }),
    ...extra,
  });
  const signIn = (account, platform = railBase) => {
    const auth = panel.f.find(panel.render(), (node) => node.type?.name === 'AuthStatusPanel');
    auth.props.onStatusChange('authenticated', { id: account }, platform);
  };
  const details = () => { panel.selectTask(railSession); return panel.sidebar(); };
  const workflow = () => {
    const entry = panel.f.find(panel.f.expand(details(), ['ControllerAttention'], 'attention'), (node) => node.type?.name === 'RailTaskAction' && node.props.section === 'quota');
    return entry && panel.f.find(panel.renderElement(entry), (node) => node.type?.name === 'TaskWorkflow');
  };
  return { signIn, details, workflow };
}

const review146Ready = (submission) => ({ state: 'ready', values: { workingDirectory: '/workspace', playgroundTask: {
  task: { challengeId: railChallenge.id, title: railChallenge.title, cwd: '/workspace', baseUrl: railBase }, submission,
} } });

export {
  alerts,
  attemptsPage,
  buttonLabeled,
  buttonLabelled,
  cardIds,
  catalogPage,
  challengeCard,
  challengeDetail,
  challengeDrawerHarness,
  clientFixture,
  codexSidebarFixture,
  competitionTable,
  confirmedReceipt,
  controllerHandoffHarness,
  controllerTree,
  deferred,
  diagnosticsFixture,
  existingController,
  fakeDocument,
  fakeDrawer,
  fakeResponse,
  finalAttempt,
  findAll,
  findButton,
  focusDom,
  heading,
  historyFixture,
  historyRows,
  historyRpc,
  historyTask,
  homeFixture,
  homeReply,
  homeSectionReply,
  infoRow,
  isHistory,
  isOpenWeb,
  jumpToChallengeSection,
  liveStatus,
  localizedFixture,
  noticeQuery,
  noticeScope,
  pagedCatalog,
  press,
  projectionFeedFixture,
  railAccount,
  railBase,
  railChallenge,
  railQuota,
  railQuotaLabel,
  railSession,
  range,
  refreshHarness,
  releasePanel,
  releaseReply,
  releaseTarget,
  renderPreferenceMenu,
  renderWithEffects,
  rerender,
  review146ControllerState,
  review146Ready,
  rightRailFixture,
  runningRelease,
  settingsPageFixture,
  settle,
  singleNotice,
  squash,
  starfieldFixture,
  submitFinal,
  submitFixture,
  submitOlder,
  submitSession,
  submitTaskState,
  taskDrawer,
  text,
  tokenPanel,
  twoMinutes,
  view,
  withReceipt,
};
