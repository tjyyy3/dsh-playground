// Dev-only preview: renders the star-map prototype (ScoringPane in star layout
// with synthetic sample data) into static HTML and screenshots it with headless
// Chrome/Edge. scripts/ is not part of the npm package; output stays local.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url = (relative) => pathToFileURL(join(root, relative));
const outDir = process.argv[2] || resolve(root, '..', '..', '_scratch', 'star-preview');
mkdirSync(outDir, { recursive: true });

// --- minimal fake React (same shape as test/client/harness.mjs) -------------
let hooks = [];
let cursor = 0;
let layoutEffects = [];
let effects = [];
const states = new Map();
const sameDeps = (a, b) => Boolean(a && b) && a.length === b.length && a.every((dep, index) => Object.is(dep, b[index]));
const React = {
  createContext: (initial) => ({ Provider: Symbol('provider'), value: initial }),
  useContext: (context) => context.value,
  useId: () => `preview-id-${cursor++}`,
  useRef: (initial) => (hooks[cursor++] ??= { current: initial }),
  useMemo: (factory, deps) => {
    const index = cursor++;
    if (!sameDeps(hooks[index]?.deps, deps)) hooks[index] = { deps, value: factory() };
    return hooks[index].value;
  },
  useCallback: (callback, deps) => React.useMemo(() => callback, deps),
  useLayoutEffect: (effect, deps) => {
    const index = cursor++;
    if (!sameDeps(hooks[index]?.deps, deps)) layoutEffects.push(() => {
      hooks[index]?.cleanup?.();
      hooks[index] = { deps, cleanup: effect() };
    });
  },
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useState: (initial) => {
    const values = hooks;
    const index = cursor++;
    if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial;
    return [values[index], (value) => { values[index] = typeof value === 'function' ? value(values[index]) : value; }];
  },
  useEffect: (effect, deps) => { effects.push(Object.assign(() => effect(), { deps })); },
  Fragment: Symbol('fragment'),
};

let plugin;
globalThis.window = {
  __ModuleLoader__: { load: (module) => { plugin = module.factory((name) => {
    if (name === 'react') return React;
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { Modal: 'native-modal' };
    if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore: (initial) => {
      let value = initial;
      const listeners = new Set();
      return {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        set(next) { if (Object.is(value, next)) return; value = next; for (const listener of listeners) listener(); },
        update(change) { value = change(value); for (const listener of listeners) listener(); },
      };
    } };
    throw Error(name);
  }); } },
};
const settle = () => new Promise((resolve2) => setImmediate(resolve2));
await import(`${url('client.js')}?preview=${Date.now()}`);

const registrations = new Map();
plugin.apply({
  effect: () => {},
  sessions: { list: { getSnapshot: () => undefined, subscribe: () => () => {} } },
  slots: {
    inject: (_name, fn) => { const result = fn(); if (result?.next) [...result]; },
    register: (definition, Component) => { registrations.set(definition.name === 'main' ? 'main' : definition.id || definition.key || definition.name, { definition, Component }); },
    entries: () => [],
  },
});

// --- sample data ------------------------------------------------------------
const { sampleParticipantHistory } = await import(pathToFileURL(join(root, 'src/client/tasks/star-model.js')));
const NOW = Date.parse('2026-10-01T12:00:00+08:00');
const sample = sampleParticipantHistory(NOW);
const titles = [...new Set(sample.map((row) => row.challengeId))].map((id) => [
  id,
  { title: sample.find((row) => row.challengeId === id)?.challengeTitleZh ?? id, titleZh: sample.find((row) => row.challengeId === id)?.challengeTitleZh ?? id },
]);
const reply = (input) => input.action === 'my_attempts'
  ? { ok: true, baseUrl: 'https://play.example.test', items: sample, attemptEvidence: sample,
      challenges: titles.map(([id]) => [id, titles.find(([tid]) => tid === id)[1].title]), challengeTitles: titles }
  : { ok: true };

// --- render the submissions page with the scores pane open -------------------
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || node.type === 'style') return '';
  return (node.props?.children || []).flat(Infinity).map(text).join(' ');
}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of (node.props?.children || []).flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
}
const session = { id: 'preview-session', challengeId: 'preview', title: 'Preview challenge', cwd: '/workspace', projectionValues: {} };
function renderPage() {
  const main = registrations.get('playground.library');
  const projection = { state: 'ready', values: session.projectionValues };
  return main.Component({ ...main.definition.inject(), section: 'submissions', active: true, libraryOnly: true,
    useSessions: (select) => select({ ids: [session.id], byId: { [session.id]: session }, projectionsBySession: { [session.id]: projection } }),
    useSessionAccess: () => true, refreshProjections: async () => {}, query: reply, submission: undefined,
    account: 'preview-account', platformBase: 'https://play.example.test', authStatus: 'authenticated' });
}
function renderComponent(Component, props, identity) {
  if (!states.has(identity)) states.set(identity, []);
  hooks = states.get(identity);
  cursor = 0;
  layoutEffects = [];
  const tree = Component(props);
  layoutEffects.forEach((effect) => effect());
  return tree;
}
async function flush(settleEach = true) {
  const pending = effects.splice(0);
  pending.forEach((effect) => effect());
  if (settleEach) await settle();
}

await flush();
let page = renderPage();
const submitNode = find(page, (node) => node.type?.name === 'SubmitPage');
if (!submitNode) throw new Error('SubmitPage not found');
const renderSubmit = () => renderComponent(submitNode.type, submitNode.props, 'SubmitPage');
let submit = renderSubmit();
find(submit, (node) => node.type === 'button' && /提交记录与评分|Submissions and scores/.test(text(node)))?.props.onClick();
await flush();
submit = renderSubmit();
// Switch the scoring pane to the star layout (the layout state lives in SubmitPage).
const paneNode = find(submit, (node) => node.type?.name === 'ScoringPane');
if (!paneNode) throw new Error('ScoringPane not found after opening the scores subview');
const renderedPane = renderComponent(paneNode.type, paneNode.props, 'ScoringPane');
const starRadio = find(renderedPane, (node) => node.props?.role === 'radio' && node.props?.['data-layout'] === 'star');
if (starRadio) { starRadio.props.onClick(); await flush(); }
submit = renderSubmit();
await flush();
submit = renderSubmit();

// --- expand every function component and serialize to HTML ------------------
function expand(node, path = 'preview') {
  if (Array.isArray(node)) return node.map((child, index) => expand(child, `${path}/${child?.props?.key ?? index}`));
  if (!node || typeof node !== 'object') return node;
  if (typeof node.type === 'function') {
    const identity = `${path}/${node.type.name || 'anon'}:${node.props?.key ?? ''}`;
    return expand(renderComponent(node.type, node.props, identity), identity);
  }
  return { ...node, props: { ...node.props, children: expand(node.props?.children ?? [], path) } };
}
// Select a challenge with 5+ submissions so the screenshot shows the selected
// star stroke, the StarHeader summary and the score trail. The star <g> lives
// inside the StarMap component's render output, so render the pane, then expand.
const paneNode2 = find(submit, (n) => n.type?.name === 'ScoringPane');
const probePane = renderComponent(paneNode2.type, paneNode2.props, 'ScoringPane');
const probeExpanded = expand(probePane, 'probe');
const starNode = find(probeExpanded, (node) => node.props?.['data-star'] && node.props?.['data-challenge-id'] === 'marathon-loop');
if (starNode) { starNode.props.onClick(); await flush(); }
submit = renderSubmit();

let expanded = expand(submit); // first pass warms per-path hook state
effects.splice(0).forEach((effect) => effect());
await settle();
expanded = expand(submit); // second pass with settled state

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
function attrs(props) {
  const parts = [];
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false || ['children', 'onClick', 'onChange', 'onKeyDown', 'onFocus', 'onBlur', 'onMouseEnter', 'onMouseLeave', 'ref', 'key'].includes(key)) continue;
    const name = key === 'className' ? 'class' : key === 'viewBox' ? 'viewBox' : kebab(key);
    if (key === 'style' && typeof value === 'object') {
      parts.push(`style="${Object.entries(value).map(([k, v]) => `${kebab(k)}:${v}`).join(';')}"`);
      continue;
    }
    if (value === true) parts.push(name.startsWith('data-') ? `${name}="true"` : name);
    else parts.push(`${name}="${String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}
function serialize(node) {
  if (node == null || node === true || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (Array.isArray(node)) return node.map(serialize).join('');
  if (node.type === Symbol.for('react.fragment') || typeof node.type === 'symbol') return (node.props?.children || []).map(serialize).join('');
  if (typeof node.type !== 'string') return serialize(node.props?.children);
  if (node.type === 'style') return `<style>${(node.props?.children || []).map(String).join('')}</style>`;
  const inner = (node.props?.children || []).map(serialize).join('');
  const voidTags = ['br', 'hr', 'input', 'img', 'path', 'circle', 'line', 'rect', 'polyline', 'polygon'];
  if (voidTags.includes(node.type)) return `<${node.type}${attrs(node.props)} />`;
  return `<${node.type}${attrs(node.props)}>${inner}</${node.type}>`;
}

const { css } = await import(pathToFileURL(join(root, 'src/client/shared/styles.js')));
const { submitCss } = await import(pathToFileURL(join(root, 'src/client/tasks/submit-styles.js')));
const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<style>html { color-scheme: light dark; } body { margin: 0; }</style>
<style>${css}</style>
<style>${submitCss}</style>
</head>
<body><div class="pg-root">${serialize(expanded)}</div></body>
</html>`;
const htmlPath = join(outDir, 'star-preview.html');
writeFileSync(htmlPath, html);

// --- headless screenshots ----------------------------------------------------
const candidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];
const browser = candidates.find((candidate) => existsSync(candidate));
if (!browser) throw new Error('no headless-capable Chrome/Edge found');
for (const [name, width] of [['desktop', 1440], ['narrow', 420]]) {
  const result = spawnSync(browser, [
    '--headless=new', '--disable-gpu', `--window-size=${width},900`,
    `--screenshot=${join(outDir, name)}.png`, `file:///${htmlPath.replace(/\\/g, '/')}`,
  ], { timeout: 60000 });
  if (result.status !== 0) throw new Error(`${name} screenshot failed: ${result.stderr?.toString().slice(0, 400)}`);
  console.log(`wrote ${join(outDir, name)}.png`);
}
console.log(`wrote ${htmlPath}`);
