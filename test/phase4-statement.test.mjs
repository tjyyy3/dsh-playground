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
const selectedSection = (tree) => find(tree, (node) => node.props?.['aria-current'] === 'location');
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

test('overview passes introductory Markdown and inline math to the host factory', async (t) => {
  const calls = [];
  const summary = 'Vector space **intro** $\\mathbb{F}_2^n$';
  const h = drawerHarness(t, { renderFactorySlot: (slot, input, { fallback }) => {
    calls.push({ slot, input, fallback });
    return react.createElement('host-markdown', null, input.text);
  } });
  await h.respond(0, { content: `${summary}\n\nRemaining statement.` });
  const overview = find(h.view(), (node) => node.props?.['aria-label'] === 'Summary');
  assert.equal(overview.type, 'div');
  assert.equal(overview.props.className, 'pg-detail-summary pg-statement-body');
  assert.equal(text(find(overview, (node) => node.type === 'host-markdown')), summary);
  assert.equal(calls[0].slot, 'conversation.chat.reasoning.content');
  assert.deepEqual(calls[0].input, { text: summary, running: false });
  assert.equal(calls[0].fallback.type, 'p');
  assert.equal(calls[0].fallback.props.className, 'pg-detail-summary');
  assert.equal(text(calls[0].fallback), summary);
});

test('overview keeps a literal paragraph when its Markdown factory is unavailable or empty', async (t) => {
  for (const renderFactorySlot of [undefined, () => null, () => undefined, () => '', () => false,
    () => { throw Error('unavailable'); }, (_slot, _input, { fallback }) => fallback]) {
    await t.test(String(renderFactorySlot), async (t) => {
      const h = drawerHarness(t, { renderFactorySlot });
      const summary = 'Literal $x$ <script>alert(1)</script>';
      await h.respond(0, { content: `${summary}\n\nRest.` });
      const overview = find(h.view(), (node) => node.props?.['aria-label'] === 'Summary');
      const paragraph = find(overview, (node) => node.type === 'p');
      assert.deepEqual(paragraph.props.children, [summary]);
      assert.equal(find(overview, (node) => node.props?.dangerouslySetInnerHTML || node.type === 'script'), undefined);
    });
  }
});

test('overview omits heading-led summaries and absent progress without redundant statement links', async (t) => {
  for (let level = 1; level <= 6; level++) {
    await t.test(`heading level ${level}`, async (t) => {
      const h = drawerHarness(t);
      await h.respond(0, { content: `  ${'#'.repeat(level)} Heading\r\n\r\nShort introduction.` });
      const tree = h.view();
      assert.equal(find(tree, (node) => node.props?.['aria-label'] === 'Summary'), undefined);
      assert.equal(find(tree, (node) => node.props?.className === 'pg-detail-progress-grid'), undefined);
      assert.equal(button(tree, 'View statement'), undefined);
      assert.doesNotMatch(text(tree), /Scoring and deliverables|My progress|Local tasks/);
      assert.equal(text(find(tree, (node) => node.type === 'pre')), `  ${'#'.repeat(level)} Heading\r\n\r\nShort introduction.`);
    });
  }
  const h = drawerHarness(t, { progress: { submissions: 2, workspace: { controllers: 1, participation: 3 } } });
  await h.respond(0, { content: '# Heading' });
  assert.ok(find(h.view(), (node) => node.props?.className === 'pg-detail-progress-grid'));
});

test('standalone chat is primary without controller handoff and lives in the secondary menu when handoff is available', async (t) => {
  await t.test('without handoff', (t) => {
    const h = drawerHarness(t, { handoff: undefined, requestTask() {} });
    const standalone = button(h.view(), 'New standalone chat');
    assert.ok(standalone);
    assert.equal(standalone.props.className, 'pg-button pg-primary');
    assert.equal(button(h.view(), 'More start options'), undefined);
  });
  await t.test('with handoff', (t) => {
    const requested = [];
    const h = drawerHarness(t, { handoff: { start() {} }, requestTask: (value) => requested.push(value) });
    let tree = h.view();
    assert.equal(button(tree, 'Start participation task'), undefined);
    assert.equal(button(tree, 'New standalone chat'), undefined);
    const trigger = button(tree, 'More start options');
    assert.ok(trigger);
    assert.equal(trigger.props['aria-haspopup'], 'menu');
    assert.equal(trigger.props['aria-expanded'], false);
    trigger.props.onClick();
    tree = h.view();
    const menu = find(tree, (node) => node.props?.role === 'menu');
    assert.ok(menu);
    const item = find(menu, (node) => node.type === 'button' && node.props.role === 'menuitem');
    assert.ok(item);
    assert.match(text(item), /New standalone chat/);
    assert.match(text(item), /Open an isolated chat without the controller/);
    item.props.onClick();
    assert.equal(h.closed(), 1);
    assert.deepEqual(requested, [{ id: 'safe-statement', title: 'Statement fixture', mode: 'participate' }]);
  });
});

test('statement opens directly and passes the complete original content to the host factory', async (t) => {
  const calls = [];
  const content = '# Statement\r\n\r\n| Rule | Formula |\n| --- | --- |\n| Error < 5 | $x < y$ |\n\n'
    + '[resource](./notes.md)\n\n![image](https://example.test/plot.png)\n\n'
    + '<img src="x" onerror="alert(1)">\n\n```js\nconst x = "https://example.test";\n```\n';
  const h = drawerHarness(t, { initialTab: 'statement', renderFactorySlot: (slot, input, { fallback }) => {
    calls.push({ slot, input, fallback });
    return react.createElement('host-markdown', null, input.text);
  } });
  assert.equal(text(selectedSection(h.view())), 'Full statement');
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
  const statement = find(tree, (node) => node.props?.['data-section'] === 'statement');
  assert.equal(text(find(statement, (node) => node.type === 'host-markdown')), content);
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

test('default and invalid initial tabs preserve overview and keyboard quick-jump navigation', async (t) => {
  for (const initialTab of [undefined, 'invalid']) {
    await t.test(String(initialTab), async (t) => {
      const h = drawerHarness(t, { initialTab });
      await h.respond(0, { content: 'Readable statement' });
      let tree = h.view();
      assert.equal(text(selectedSection(tree)), 'Overview');
      const scrolled = [];
      find(tree, (node) => node.props?.className === 'pg-detail-body').props.ref.current = { scrollTo: (options) => scrolled.push(options) };
      find(tree, (node) => node.props?.['data-section'] === 'statement').props.ref({ offsetTop: 500 });
      button(tree, 'Full statement').props.onClick();
      assert.deepEqual(scrolled, [{ top: 500, behavior: 'smooth' }]);
      tree = h.view();
      const nav = find(tree, (node) => node.type === 'nav');
      const tabs = findAll(nav, (node) => node.type === 'button');
      const section = find(tree, (node) => node.props?.['data-section'] === 'statement');
      assert.equal(section.props.id, selectedSection(tree).props['aria-controls']);
      assert.ok(find(tree, (node) => node.props?.id === section.props['aria-labelledby']));
      assert.ok(tabs.every((button) => button.props.tabIndex !== -1));
      let prevented = false;
      let focused = -1;
      tabs[1].props.onKeyDown({ key: 'End', preventDefault: () => { prevented = true; },
        currentTarget: { parentElement: { querySelectorAll: () => tabs.map((_tab, i) => ({ focus: () => { focused = i; } })) } } });
      assert.ok(prevented);
      assert.equal(focused, 2);
      assert.match(text(selectedSection(h.view())), /^Resources/);
    });
  }
});

function attachReader(tree, overrides = {}) {
  const calls = [];
  const body = { scrollTop: 0, clientHeight: 300, scrollHeight: 1400, scrollTo: (options) => calls.push(options), ...overrides };
  const reader = find(tree, (node) => node.props?.className === 'pg-detail-body');
  reader.props.ref.current = body;
  const sections = findAll(reader, (node) => node.type === 'section' && node.props['data-section']);
  sections.forEach((section, index) => section.props.ref({ offsetTop: [18, 500, 1200][index] }));
  return { body, calls, reader, sections };
}

test('all three sections stay in the reader and nav clicks scroll only its body', async (t) => {
  const h = drawerHarness(t, { baseUrl: 'https://example.test', account: 'reader' });
  await h.respond(0, { content: 'Full text', resources: [{ name: 'Dataset' }], tags: ['physics'] });
  const tree = h.view();
  const { calls, sections, reader } = attachReader(tree);
  assert.deepEqual(sections.map((section) => section.props['data-section']), ['overview', 'statement', 'resources']);
  assert.match(text(sections[0]), /Full text.*physics/);
  assert.doesNotMatch(text(sections[0]), /Scoring and deliverables|Lifetime submissions|Local tasks/);
  assert.equal(find(sections[0], (node) => node.type?.name === 'SotaSummary'), undefined);
  assert.ok(find(find(tree, (node) => node.props?.className === 'pg-detail-heading'), (node) => node.type?.name === 'SotaSummary'));
  assert.equal(text(find(sections[1], (node) => node.type === 'pre')), 'Full text');
  assert.match(text(sections[2]), /Resources · 1Dataset/);
  assert.equal(reader.props.role, 'region');
  assert.equal(reader.props.tabIndex, 0);
  assert.ok(reader.props['aria-label']);
  assert.equal(find(tree, (node) => ['tab', 'tabpanel'].includes(node.props?.role)), undefined);
  button(tree, 'Full statement').props.onClick();
  assert.equal(text(selectedSection(h.view())), 'Full statement');
  button(h.view(), 'Resources · 1').props.onClick();
  assert.equal(text(selectedSection(h.view())), 'Resources · 1');
  assert.deepEqual(calls, [{ top: 500, behavior: 'smooth' }, { top: 1200, behavior: 'smooth' }]);
});

test('resources requested while loading become current and scroll into view after detail resolves', async (t) => {
  const h = drawerHarness(t);
  assert.match(text(h.view()), /Loading challenge details/);
  h.select('Resources');
  assert.equal(text(selectedSection(h.view())), 'Resources');
  await h.respond(0, { content: 'Loaded statement', resources: [{ name: 'Dataset' }] });
  const { calls } = attachReader(h.view());
  h.commit();
  assert.equal(text(selectedSection(h.view())), 'Resources · 1');
  assert.deepEqual(calls, [{ top: 1200, behavior: 'smooth' }]);
  h.view(); h.commit();
  assert.equal(calls.length, 1);
});

test('initial section jumps once after loading and respects reduced motion', async (t) => {
  setGlobal(t, 'window', { matchMedia: () => ({ matches: true }) });
  for (const initialTab of ['statement', 'resources', undefined, 'invalid']) {
    await t.test(String(initialTab), async (t) => {
      const h = drawerHarness(t, { initialTab });
      assert.equal(find(h.view(), (node) => node.props?.['data-section']), undefined);
      await h.respond(0, { content: 'Loaded statement' });
      const { calls } = attachReader(h.view());
      h.commit();
      const initial = ['statement', 'resources'].includes(initialTab) ? initialTab : 'overview';
      assert.equal(selectedSection(h.view()).props['aria-controls'], `statement-fixture-${initial}`);
      assert.deepEqual(calls, initial === 'overview' ? [] : [{ top: initial === 'statement' ? 500 : 1200, behavior: 'auto' }]);
      button(h.view(), 'Overview').props.onClick();
      h.view(); h.commit();
      assert.equal(text(selectedSection(h.view())), 'Overview');
      assert.equal(calls.length, initial === 'overview' ? 1 : 2);
    });
  }
});

test('scroll-spy follows section offsets and the bottom, without redundant state writes', async (t) => {
  const h = drawerHarness(t);
  await h.respond(0, { content: 'Loaded statement' });
  const { body } = attachReader(h.view());
  for (const [scrollTop, expected] of [[0, 'Overview'], [499, 'Full statement'], [800, 'Full statement'], [1100, 'Resources · 0'], [0, 'Overview']]) {
    body.scrollTop = scrollTop;
    find(h.view(), (node) => node.props?.className === 'pg-detail-body').props.onScroll();
    assert.equal(text(selectedSection(h.view())), expected);
    const writes = h.writes();
    find(h.view(), (node) => node.props?.className === 'pg-detail-body').props.onScroll();
    assert.equal(h.writes(), writes);
  }
  body.scrollHeight = body.clientHeight;
  find(h.view(), (node) => node.props?.className === 'pg-detail-body').props.onScroll();
  assert.equal(text(selectedSection(h.view())), 'Overview');
});

test('quick-jump arrow keys wrap and Home and End reach the first and last sections', async (t) => {
  const h = drawerHarness(t);
  await h.respond(0, { content: 'Text' });
  attachReader(h.view());
  for (const [index, key, expected] of [[0, 'ArrowLeft', 2], [2, 'ArrowRight', 0], [0, 'ArrowRight', 1], [1, 'Home', 0], [0, 'End', 2]]) {
    const nav = find(h.view(), (node) => node.type === 'nav');
    const buttons = findAll(nav, (node) => node.type === 'button');
    let focused;
    let prevented = false;
    buttons[index].props.onKeyDown({ key, preventDefault: () => { prevented = true; },
      currentTarget: { parentElement: { querySelectorAll: () => buttons.map((_button, i) => ({ focus: () => { focused = i; } })) } } });
    assert.ok(prevented);
    assert.equal(focused, expected);
    assert.equal(text(selectedSection(h.view())), text(buttons[expected]));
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
      assert.equal(rendered, name === 'truncated' ? 2 : 0);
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
  assert.equal(text(selectedSection(tree)), 'Full statement');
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

test('footer Discuss button opens <site root>/discuss with noopener and stays hidden for missing or unsafe baseUrl', async (t) => {
  const opened = [];
  setGlobal(t, 'window', { open: (...args) => { opened.push(args); return null; } });
  for (const [baseUrl, expected] of [
    ['https://example.test', 'https://example.test/discuss'],
    ['https://user:secret@example.test/tenant/api?token=leak#frag', 'https://example.test/tenant/discuss'],
    ['http://127.0.0.1:15000/api', 'http://127.0.0.1:15000/discuss'],
    ['http://localhost:3000', 'http://localhost:3000/discuss'],
    ['http://[::1]:3000/api', 'http://[::1]:3000/discuss'],
  ]) {
    await t.test(`safe ${baseUrl}`, (sub) => {
      opened.length = 0;
      const h = drawerHarness(sub, { baseUrl });
      const discuss = button(h.view(), 'Discuss');
      assert.ok(discuss, baseUrl);
      assert.equal(discuss.props['aria-label'], 'Discuss');
      discuss.props.onClick();
      assert.deepEqual(opened, [[expected, '_blank', 'noopener,noreferrer']], baseUrl);
    });
  }
  for (const baseUrl of [undefined, '', 'http://example.test/api', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://example.test', 'not-a-url']) {
    await t.test(`unsafe ${String(baseUrl)}`, (sub) => {
      const h = drawerHarness(sub, { baseUrl });
      assert.equal(button(h.view(), 'Discuss'), undefined, String(baseUrl));
      assert.ok(button(h.view(), 'View on the web'), String(baseUrl));
    });
  }
});
