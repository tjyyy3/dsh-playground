import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Like client.test.mjs, drive hooks and inspect element trees. Import the source
// directly so this focused suite does not require rebuilding the shared bundle.
let activeHarness;
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useId: () => 'statement-fixture',
  useState: (initial) => activeHarness.useState(initial),
  useRef: (initial) => activeHarness.useState(() => ({ current: initial }))[0],
  useEffect: (effect, deps) => activeHarness.useEffect(effect, deps),
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
};
const reactKey = Symbol.for('phase4-statement-react');
globalThis[reactKey] = react;
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const reactUrl = moduleUrl(`const react = globalThis[Symbol.for('phase4-statement-react')];
  ${Object.keys(react).map((name) => `export const ${name} = react.${name};`).join('\n')}`);
const storeUrl = moduleUrl(`export function createSnapshotStore(initial) {
  let value = initial;
  return { getSnapshot: () => value, set(next) { value = next; }, subscribe: () => () => {} };
}`);
const imports = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react') return { url: reactUrl, shortCircuit: true };
    if (specifier === '@deepseek-ai/dsh-client-store') return { url: storeUrl, shortCircuit: true };
    return next(specifier, context);
  },
});
const { ChallengeDetailDrawer } = await import('../src/client/catalog/detail.js');
imports.deregister();
delete globalThis[reactKey];

const settle = () => new Promise((resolve) => setImmediate(resolve));
const text = (node) => typeof node === 'string' || typeof node === 'number' ? String(node)
  : node?.type === 'style' ? '' : (node?.props?.children || []).flat(Infinity).map(text).join('');
function findAll(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []),
    ...(node.props?.children || []).flat(Infinity).flatMap((child) => findAll(child, predicate))];
}
const find = (tree, predicate) => findAll(tree, predicate)[0];
const button = (tree, label) => find(tree, (node) => node.type === 'button'
  && (node.props['aria-label'] === label || text(node) === label));
const selectedTab = (tree) => find(tree, (node) => node.props?.role === 'tab' && node.props['aria-selected']);
function setGlobal(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else delete globalThis[key];
  });
}

function drawerHarness(t, options = {}) {
  const reads = [];
  const hooks = [];
  const pending = [];
  const listeners = new Set();
  let cursor = 0;
  let writes = 0;
  let closed = 0;
  let restored = 0;
  const opener = { isConnected: true, focus: () => { restored++; } };
  const document = {
    documentElement: { lang: 'en' }, activeElement: opener, body: {},
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  t.after(() => unmount());
  setGlobal(t, 'document', document);
  const props = {
    challenge: { id: 'safe-statement', title: 'Statement fixture', webUrl: 'https://example.test/challenge/safe-statement' },
    query: (input, signal) => new Promise((resolve, reject) => reads.push({ input, signal, resolve, reject })),
    close: () => { closed++; },
    ...options,
  };
  const runtime = {
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [hooks[index].value, (next) => {
        writes++;
        hooks[index].value = typeof next === 'function' ? next(hooks[index].value) : next;
      }];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      if (hooks[index]?.deps && deps.length === hooks[index].deps.length
        && deps.every((value, i) => Object.is(value, hooks[index].deps[i]))) return;
      pending.push(() => {
        hooks[index]?.cleanup?.();
        hooks[index] = { deps, cleanup: effect() };
      });
    },
  };
  const view = () => {
    cursor = 0;
    activeHarness = runtime;
    const tree = ChallengeDetailDrawer(props);
    activeHarness = undefined;
    return tree;
  };
  const commit = () => { for (const effect of pending.splice(0)) effect(); };
  const unmount = () => { for (const hook of hooks) hook?.cleanup?.(); };
  view();
  commit();
  return {
    props, reads, view, commit, unmount, document, listeners,
    writes: () => writes, closed: () => closed, restored: () => restored,
    async respond(index, detail) {
      reads[index].resolve({ ...props.challenge, contentGated: false, ...detail });
      await settle();
    },
    select(label) { button(view(), label).props.onClick(); return view(); },
  };
}

test('statement opens directly and passes the complete original content to the host factory', async (t) => {
  const calls = [];
  const content = '# Statement\r\n\r\n| Rule | Formula |\n| --- | --- |\n| Error < 5 | $x < y$ |\n\n'
    + '[resource](./notes.md)\n\n![image](https://example.test/plot.png)\n\n'
    + '<img src="x" onerror="alert(1)">\n\n```js\nconst x = "https://example.test";\n```\n';
  const h = drawerHarness(t, { initialTab: 'statement', renderFactorySlot: (slot, input, { fallback }) => {
    calls.push({ slot, input, fallback });
    return react.createElement('host-markdown', null, input.text);
  } });
  assert.equal(text(selectedTab(h.view())), 'Full statement');
  assert.match(text(h.view()), /Loading challenge details/);
  assert.equal(calls.length, 0);
  await h.respond(0, { content, truncated: true, contentLimit: 1234 });
  const tree = h.view();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].slot, 'conversation.chat.reasoning.content');
  assert.deepEqual(calls[0].input, { text: content, running: false });
  assert.equal(calls[0].fallback.type, 'pre');
  assert.equal(text(calls[0].fallback), content);
  assert.equal(calls[0].fallback.props.dangerouslySetInnerHTML, undefined);
  assert.equal(text(find(tree, (node) => node.type === 'host-markdown')), content);
  assert.match(text(tree), /Showing the first 1234 characters/);
  assert.equal(button(tree, 'Read statement'), undefined);
  assert.equal(h.reads.length, 1);
});

test('missing, empty, throwing, and fallback factories keep statement text literal', async (t) => {
  const content = '<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[jump](javascript:alert(1))\n';
  const factories = [undefined, () => null, () => undefined, () => { throw Error('renderer unavailable'); },
    (_slot, _input, { fallback }) => fallback];
  for (const [index, renderFactorySlot] of factories.entries()) {
    await t.test(`factory ${index}`, async (t) => {
      const h = drawerHarness(t, { initialTab: 'statement', renderFactorySlot });
      await h.respond(0, { content });
      const tree = h.view();
      const pre = find(tree, (node) => node.type === 'pre');
      assert.deepEqual(pre.props.children, [content]);
      assert.equal(findAll(tree, (node) => ['script', 'img', 'a'].includes(node.type)
        || node.props?.dangerouslySetInnerHTML !== undefined || node.props?.innerHTML !== undefined).length, 0);
      assert.ok(button(tree, 'View on the web'));
    });
  }
});

test('default and invalid initial tabs preserve overview and keyboard tab navigation', async (t) => {
  for (const initialTab of [undefined, 'invalid']) {
    await t.test(String(initialTab), async (t) => {
      const h = drawerHarness(t, { initialTab });
      await h.respond(0, { content: 'Readable statement' });
      let tree = h.view();
      assert.equal(text(selectedTab(tree)), 'Overview');
      let statementFocused = false;
      button(tree, 'Full statement').props.ref.current = { focus: () => { statementFocused = true; } };
      button(tree, 'View statement').props.onClick();
      assert.ok(statementFocused);
      tree = h.view();
      const tabs = findAll(tree, (node) => node.props?.role === 'tab');
      const panel = find(tree, (node) => node.props?.role === 'tabpanel');
      assert.equal(panel.props['aria-labelledby'], selectedTab(tree).props.id);
      assert.equal(panel.props.id, selectedTab(tree).props['aria-controls']);
      assert.deepEqual(tabs.map((tab) => tab.props.tabIndex), [-1, 0, -1]);
      let prevented = false;
      let focused = -1;
      tabs[1].props.onKeyDown({ key: 'End', preventDefault: () => { prevented = true; },
        currentTarget: { parentElement: { querySelectorAll: () => tabs.map((_tab, i) => ({ focus: () => { focused = i; } })) } } });
      assert.ok(prevented);
      assert.equal(focused, 2);
      assert.match(text(selectedTab(h.view())), /^Resources/);
    });
  }
});

test('gated and empty statements never reach the renderer; truncation remains explicit', async (t) => {
  for (const [name, detail, expected] of [
    ['gated', { contentGated: true, content: 'private fixture' }, /Access is required/],
    ['empty', { content: '  \n' }, /No statement text is available/],
    ['truncated', { content: 'Visible fragment', truncated: true }, /Only the beginning of the statement is shown/],
  ]) {
    await t.test(name, async (t) => {
      let rendered = 0;
      const handoff = { gatedIds: new Set() };
      const h = drawerHarness(t, { initialTab: 'statement', handoff,
        renderFactorySlot: (_slot, _input, { fallback }) => { rendered++; return fallback; } });
      await h.respond(0, detail);
      const tree = h.view();
      assert.match(text(tree), expected);
      assert.doesNotMatch(text(tree), /private fixture/);
      assert.equal(rendered, name === 'truncated' ? 1 : 0);
      assert.equal(handoff.gatedIds.has('safe-statement'), name === 'gated');
      assert.ok(button(tree, 'View on the web'));
    });
  }
});

test('resources copy exact source URLs and paths without turning them into links', async (t) => {
  const copied = [];
  setGlobal(t, 'navigator', { clipboard: { writeText: async (value) => { copied.push(value); } } });
  const h = drawerHarness(t, { initialTab: 'resources' });
  // normalizeResource exposes source; it has no independent path property.
  const sources = ['https://example.test/data.csv?q=a%20b', 'datasets/training data.csv', 'C:\\data\\input.csv'];
  await h.respond(0, { resources: sources.map((source, i) => ({ name: `Resource ${i}`, source }))
    .concat({ name: 'No source' }) });
  const tree = h.view();
  const buttons = findAll(tree, (node) => node.type === 'button' && text(node) === 'Copy source');
  assert.equal(buttons.length, 3);
  assert.equal(findAll(tree, (node) => node.type === 'a' || node.props?.href !== undefined).length, 0);
  for (const [index, control] of buttons.entries()) {
    assert.equal(control.props['aria-label'], `Copy source: Resource ${index}`);
    await control.props.onClick();
  }
  assert.deepEqual(copied, sources);
  assert.equal(text(find(h.view(), (node) => node.props?.className === 'pg-detail-copy-status')), 'Resource source copied');
  await button(h.view(), 'Copy challenge ID').props.onClick();
  assert.equal(copied.at(-1), 'safe-statement');
  assert.match(text(h.view()), /Challenge ID copied/);
});

test('clipboard failure offers manual copying and late clipboard completion does not update a closed drawer', async (t) => {
  let resolveCopy;
  setGlobal(t, 'navigator', { clipboard: { writeText: async () => { throw Error('secret upstream details'); } } });
  const h = drawerHarness(t, { initialTab: 'resources' });
  await h.respond(0, { resources: [{ name: 'Data', source: './data.csv' }] });
  await button(h.view(), 'Copy source: Data').props.onClick();
  assert.match(text(h.view()), /Copy failed. Select the text to copy it/);
  assert.doesNotMatch(text(h.view()), /secret upstream/);
  globalThis.navigator.clipboard.writeText = () => new Promise((resolve) => { resolveCopy = resolve; });
  const copying = button(h.view(), 'Copy source: Data').props.onClick();
  button(h.view(), 'Close challenge details').props.onClick();
  const writes = h.writes();
  resolveCopy();
  await copying;
  assert.equal(h.writes(), writes);
});

test('failed reads keep fixed retry messages and ignore superseded or closed responses', async (t) => {
  const h = drawerHarness(t, { initialTab: 'statement' });
  h.reads[0].reject(Error('Bearer secret-token at /private/file'));
  await settle();
  let tree = h.view();
  assert.match(text(find(tree, (node) => node.props?.role === 'alert')), /Could not load challenge details/);
  assert.doesNotMatch(text(tree), /secret-token|private/);
  const retry = button(tree, 'Retry');
  retry.props.onClick();
  retry.props.onClick();
  assert.equal(h.reads[1].signal.aborted, true);
  await h.respond(2, { content: 'Newest content' });
  await h.respond(1, { content: 'Stale content', contentGated: true });
  tree = h.view();
  assert.equal(text(find(tree, (node) => node.type === 'pre')), 'Newest content');
  assert.equal(find(tree, (node) => node.props?.role === 'alert'), undefined);
  assert.equal(text(selectedTab(tree)), 'Full statement');
  retry.props.onClick();
  h.document.activeElement = h.document.body;
  for (const listener of h.listeners) listener({ key: 'Escape' });
  assert.equal(h.closed(), 1);
  assert.equal(h.restored(), 1);
  assert.equal(h.reads[3].signal.aborted, true);
  const writes = h.writes();
  await h.respond(3, { content: 'Closed content' });
  assert.equal(h.writes(), writes);
  h.unmount();
  assert.equal(h.listeners.size, 0);
});
