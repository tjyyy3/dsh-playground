import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buttonLabeled,
  buttonLabelled,
  clientFixture,
  deferred,
  findAll,
  liveStatus,
  releasePanel,
  releaseReply,
  releaseTarget,
  renderPreferenceMenu,
  settingsPageFixture,
  settle,
  submitSession,
  submitTaskState,
  text,
  tokenPanel,
  view,
} from './harness.mjs';

test('controller login indicator follows verified auth status and opens connection settings', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const props = { controllerSelection: {}, useControllerTarget: (fn) => fn(null), useWorkspaces: (fn) => fn({ phase: 'ready', items: [] }),
    useSessions: (fn) => fn({ ids: [], byId: {} }), renderSlot: () => null };
  const indicator = () => f.find(f.render(Main, props), (node) => node.props?.title === '连接设置');
  assert.equal(text(indicator()).trim(), '检查中…');
  for (const [answer, status, label] of [
    [{ authenticated: true }, 'authenticated', '已登录'],
    [{ authenticated: false, reason: 'missing' }, 'unauthenticated', '未登录'],
    [{ authenticated: false, reason: 'rejected' }, 'unauthenticated', '未登录'],
    [{ authenticated: false, reason: 'network' }, 'unavailable', '检测失败'],
    [{ error: 'offline' }, 'unavailable', '检测失败'],
  ]) {
    const auth = f.find(f.render(Main, props), (node) => node.type?.name === 'AuthStatusPanel');
    await f.mount({ ...auth, props: { ...auth.props, query: async () => answer } });
    assert.equal(indicator().props['data-status'], status);
    assert.equal(text(indicator()).trim(), label);
  }
  indicator().props.onClick();
  assert.equal(f.find(f.render(Main, props), (node) => node.type?.name === 'SettingsPage').props.active, true);
});

test('the login indicator retains the account mark until a delayed recheck finishes', async (t) => {
  const f = await clientFixture(t);
  const Main = f.registrations.get('main').Component;
  const next = deferred();
  let checks = 0;
  const props = { controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null,
    query: async ({ action }) => {
      if (action === 'controller_codex_access') return { enabled: false, editable: false, reason: 'editor_unavailable' };
      return checks++ ? next.promise : { authenticated: true, user: { name: 'Initial Account' } };
    },
  };
  const tree = () => f.render(Main, props);
  const mark = () => f.find(tree(), (node) => node.props?.className === 'pg-controller-account-mark');
  f.find(tree(), (node) => node.props?.title === '连接设置').props.onClick();
  const auth = f.find(tree(), (node) => node.type?.name === 'AuthStatusPanel');
  const panel = await f.mount(auth);
  assert.equal(text(mark()), 'IN');
  const checking = f.find(panel, buttonLabelled('重新检测')).props.onClick();
  assert.equal(f.find(tree(), (node) => node.props?.title === '连接设置').props['data-status'], 'checking');
  assert.equal(text(mark()), 'IN');
  next.resolve({ authenticated: false, reason: 'rejected' });
  await checking;
  assert.equal(mark(), undefined);
});

async function preferenceMenuFixture(t, kind, sharedFixture) {
  const f = sharedFixture ?? await clientFixture(t, {}, { matchMedia: () => ({ matches: kind === 'appearance' }) });
  const main = f.registrations.get('main');
  const view = f.render(main.Component, { controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
  const element = f.find(view, (node) => node.type?.name === 'PreferenceMenu' && node.props.kind === kind);
  const listeners = new Map();
  let tree;
  let focused;
  let lastOpen;
  let dismissCleanup;
  const trigger = () => f.find(tree, (node) => node.props?.['aria-haspopup'] === 'menu');
  const rows = () => findAll(tree, (node) => ['menuitemradio', 'menuitem'].includes(node.props?.role));
  const root = { contains: (node) => node === root || node === trigger() || rows().includes(node),
    querySelector: (selector) => selector === '[aria-haspopup=menu]' ? trigger() : rows().find((node) => node.props['aria-checked']),
    ownerDocument: {
      addEventListener: (type, listener) => listeners.set(type, listener),
      removeEventListener: (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); },
    } };
  const render = () => {
    f.effects.length = 0;
    tree = f.render(element.type, element.props, kind);
    tree.props.ref.current = root;
    for (const node of [trigger(), ...rows()]) {
      node.focus = () => { focused = node; root.ownerDocument.activeElement = node; };
      node.blur = () => {
        if (focused === node) focused = null;
        if (root.ownerDocument.activeElement === node) root.ownerDocument.activeElement = null;
      };
    }
    const open = trigger().props['aria-expanded'];
    if (open !== lastOpen) {
      dismissCleanup?.();
      dismissCleanup = f.effects.find((effect) => effect.deps?.length === 1 && effect.deps[0] === open)();
      lastOpen = open;
    }
    return tree;
  };
  render();
  const unmount = f.effects.find((effect) => effect.deps?.length === 0)();
  t.after(() => { dismissCleanup?.(); unmount(); });
  return { f, render, trigger, rows, root, listeners, focused: () => focused, unmount };
}

for (const kind of ['language', 'theme']) {
  test(`the ${kind} menu opens on hover, bridges gaps, and debounces leaving`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const menu = await preferenceMenuFixture(t, kind);
    menu.trigger().props.onPointerEnter({ pointerType: 'touch' });
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    menu.trigger().props.onPointerEnter({ pointerType: 'mouse' });
    let tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    assert.equal(menu.focused(), undefined, 'hover does not steal keyboard focus');
    tree.props.onPointerLeave({ pointerType: 'mouse' });
    t.mock.timers.tick(149);
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    tree.props.onPointerEnter({ pointerType: 'mouse' });
    t.mock.timers.tick(200);
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true, 'entering the dropdown cancels the close timer');
    tree.props.onPointerLeave({ pointerType: 'touch' });
    t.mock.timers.tick(200);
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    tree.props.onPointerLeave({ pointerType: 'mouse' });
    t.mock.timers.tick(150);
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    assert.equal(menu.listeners.size, 0);
    menu.trigger().props.onPointerEnter({ pointerType: 'mouse' });
    menu.render();
    menu.listeners.get('keydown')({ key: 'Escape' });
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false, 'Escape also dismisses a hover menu while focus is elsewhere');
    assert.equal(menu.focused(), undefined);
    menu.trigger().props.onPointerEnter({ pointerType: 'mouse' });
    tree = menu.render();
    menu.trigger().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
    assert.equal(menu.focused().props['aria-checked'], true, 'keyboard navigation can enter a hover-open menu');
    tree.props.onPointerLeave({ pointerType: 'mouse' });
    t.mock.timers.tick(150);
    assert.equal(menu.focused(), null, 'pointer-leave timer dismisses without parking focus on the trigger');
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    assert.equal(tree.props['data-tip-suppressed'], 'true');
    menu.trigger().props.onPointerEnter({ pointerType: 'pen' });
    tree = menu.render();
    tree.props.onPointerLeave({ pointerType: 'pen' });
    menu.unmount();
    const writes = menu.f.stateWrites.length;
    t.mock.timers.tick(150);
    assert.equal(menu.f.stateWrites.length, writes, 'unmount cancels the pending close');
  });
}

for (const kind of ['language', 'theme', 'appearance']) {
  test(`the ${kind} menu preserves click, keyboard, focus and outside dismissal`, async (t) => {
    const menu = await preferenceMenuFixture(t, kind);
    menu.trigger().props.onClick();
    let tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    assert.equal(menu.focused().props['aria-checked'], true);
    menu.trigger().props.onClick();
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    let prevented = 0;
    menu.trigger().props.onKeyDown({ key: 'ArrowDown', preventDefault: () => prevented++ });
    tree = menu.render();
    const rows = menu.rows();
    const popup = menu.f.find(tree, (node) => node.props?.role === 'menu');
    const key = (key, target) => popup.props.onKeyDown({ key, target,
      currentTarget: { querySelectorAll: () => rows }, preventDefault: () => prevented++ });
    key('ArrowUp', rows[0]);
    assert.equal(menu.focused(), rows.at(-1));
    key('ArrowDown', rows.at(-1));
    assert.equal(menu.focused(), rows[0]);
    key('End', rows[0]);
    assert.equal(menu.focused(), rows.at(-1));
    key('Home', rows.at(-1));
    assert.equal(menu.focused(), rows[0]);
    const handled = prevented;
    key('Tab', rows[0]);
    assert.equal(prevented, handled, 'Tab keeps its native focus movement');
    tree.props.onBlur({ currentTarget: menu.root, relatedTarget: rows[1] });
    tree = menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    tree.props.onBlur({ currentTarget: menu.root, relatedTarget: {} });
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    menu.trigger().props.onKeyDown({ key: 'ArrowUp', preventDefault() {} });
    tree = menu.render();
    let stopped = false;
    tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation: () => { stopped = true; } });
    assert.equal(menu.focused(), menu.trigger());
    menu.render();
    assert.equal(stopped, true);
    assert.equal(menu.trigger().props['aria-expanded'], false);
    menu.trigger().props.onClick();
    menu.render();
    menu.listeners.get('pointerdown')({ target: menu.rows()[0] });
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], true);
    menu.listeners.get('pointerdown')({ target: {} });
    menu.render();
    assert.equal(menu.trigger().props['aria-expanded'], false);
    assert.equal(menu.listeners.size, 0);
  });
}

test('hover switching closes the previous menu immediately and cancels its pending leave', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const language = await preferenceMenuFixture(t, 'language');
  const theme = await preferenceMenuFixture(t, 'theme', language.f);
  language.trigger().props.onPointerEnter({ pointerType: 'mouse' });
  language.render().props.onPointerLeave({ pointerType: 'mouse' });
  theme.trigger().props.onPointerEnter({ pointerType: 'mouse' });
  language.render();
  theme.render();
  assert.equal(language.trigger().props['aria-expanded'], false, 'language closes before the leave debounce expires');
  assert.equal(theme.trigger().props['aria-expanded'], true);
  assert.equal(language.listeners.size, 0);
  assert.equal(theme.listeners.size, 2);
  assert.equal(language.focused(), undefined);
  assert.equal(theme.focused(), undefined);
  const writes = language.f.stateWrites.length;
  t.mock.timers.tick(150);
  assert.equal(language.f.stateWrites.length, writes, 'switching cancels the previous menu close timer');
  language.trigger().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
  theme.render();
  language.render();
  assert.equal(theme.trigger().props['aria-expanded'], false, 'keyboard opening also closes the peer menu');
  assert.equal(language.trigger().props['aria-expanded'], true);
  assert.equal(language.focused().props['aria-checked'], true);
});

test('hover switching restores focus before the focused menu is removed', async (t) => {
  const language = await preferenceMenuFixture(t, 'language');
  const theme = await preferenceMenuFixture(t, 'theme', language.f);
  language.trigger().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
  language.render();
  assert.equal(language.focused().props['aria-checked'], true);
  const trigger = language.trigger();
  theme.trigger().props.onPointerEnter({ pointerType: 'mouse' });
  assert.equal(language.focused(), trigger, 'focus returns before the option is unmounted');
  const dismissedLanguage = language.render();
  assert.equal(dismissedLanguage.props['data-tip-suppressed'], 'true', 'peer dismissal suppresses the previous tooltip');
  theme.render();
  assert.equal(language.trigger().props['aria-expanded'], false);
  assert.equal(theme.trigger().props['aria-expanded'], true);
  assert.equal(theme.focused(), undefined, 'hover does not steal focus into the other menu');
});

test('pointer selection in preference menu closes without focusing the trigger or sticking the tooltip while keyboard close restores focus', async (t) => {
  const menu = await preferenceMenuFixture(t, 'language');
  // Pointer click on trigger opens the menu without forcing async option focus.
  menu.trigger().props.onClick({ detail: 1 });
  let tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], true);
  assert.equal(menu.focused(), undefined);

  // Pointer click on an option blurs the clicked menuitem, does not focus the trigger, and suppresses the tooltip.
  const englishOption = menu.rows()[2];
  englishOption.focus();
  let triggerFocusCount = 0;
  const originalFocus = menu.trigger().focus;
  menu.trigger().focus = () => { triggerFocusCount += 1; originalFocus(); };
  englishOption.props.onClick({ detail: 1 });
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], false);
  assert.equal(triggerFocusCount, 0, 'pointer selection must not programmatically focus the trigger');
  assert.equal(menu.focused(), null, 'active menu option is blurred on pointer close');
  assert.equal(tree.props['data-tip-suppressed'], 'true', 'tooltip stays suppressed after pointer selection');

  // Leaving or genuinely hovering/focusing the trigger again clears tooltip suppression.
  menu.trigger().props.onPointerLeave();
  tree = menu.render();
  assert.equal(tree.props['data-tip-suppressed'], undefined);

  // Pointer toggle-close on the trigger also suppresses the tooltip and blurs the trigger.
  menu.trigger().props.onPointerEnter({ pointerType: 'mouse' });
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], true);
  menu.trigger().focus();
  menu.trigger().props.onClick({ detail: 1 });
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], false);
  assert.equal(menu.focused(), null);
  assert.equal(tree.props['data-tip-suppressed'], 'true');

  // Re-entering the trigger clears suppression even in compact (combined) mode where hover does not open the menu.
  const compactMenu = await preferenceMenuFixture(t, 'appearance');
  compactMenu.trigger().props.onClick({ detail: 1 });
  compactMenu.render();
  compactMenu.rows()[2].props.onClick({ detail: 1 });
  let compactTree = compactMenu.render();
  assert.equal(compactTree.props['data-tip-suppressed'], 'true');
  compactMenu.trigger().props.onPointerEnter({ pointerType: 'mouse' });
  compactTree = compactMenu.render();
  assert.equal(compactTree.props['data-tip-suppressed'], undefined);
  assert.equal(compactMenu.trigger().props['aria-expanded'], false);

  // Keyboard focus clears suppression, and keyboard selection (detail === 0) restores focus to the trigger.
  menu.trigger().props.onFocus();
  tree = menu.render();
  assert.equal(tree.props['data-tip-suppressed'], undefined);
  menu.trigger().props.onClick({ detail: 0 });
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], true);
  assert.equal(menu.focused().props['aria-checked'], true);
  const triggerBeforeSelect = menu.trigger();
  menu.rows()[0].props.onClick({ detail: 0 });
  assert.equal(menu.focused(), triggerBeforeSelect, 'keyboard option activation restores focus to the trigger');
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], false);
  assert.equal(tree.props['data-tip-suppressed'], undefined);

  // Escape while open restores focus to the trigger; Escape while closed dismisses the tooltip.
  menu.trigger().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
  tree = menu.render();
  const triggerBeforeEscape = menu.trigger();
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(menu.focused(), triggerBeforeEscape, 'Escape restores focus to the trigger');
  tree = menu.render();
  assert.equal(menu.trigger().props['aria-expanded'], false);
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  tree = menu.render();
  assert.equal(tree.props['data-tip-suppressed'], 'true', 'Escape while closed suppresses the tooltip');
});

test('topbar Help button shares the elevated control styling with neighboring toolbar controls', async (t) => {
  const f = await clientFixture(t, {}, { matchMedia: () => ({ matches: false }) });
  const Main = f.registrations.get('main').Component;
  const tree = f.render(Main, { controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
  const help = buttonLabeled(f, tree, '帮助');
  assert.ok(help, 'wide topbar renders the Help button');
  assert.match(help.props.className, /\bpg-controller-help\b/);
  assert.equal(help.props['aria-expanded'], undefined);
  assert.equal(help.props['aria-pressed'], undefined);
  const styles = findAll(tree, (node) => node.type === 'style').flatMap((node) => node.props.children).join('\n');
  assert.match(styles, /\.pg-controller-account :is\(\.pg-controller-icon,\.pg-controller-help,\.pg-controller-connection,\.pg-release-indicator\)\s*\{[^}]*background:\s*var\(--pg-control\)/);
  assert.match(styles, /\.pg-controller-account :is\(\.pg-controller-icon,\.pg-controller-help,\.pg-controller-connection,\.pg-release-indicator\):hover\s*\{/);
  assert.match(styles, /\.pg-controller-help:focus-visible/);
  assert.match(styles, /\.pg-preference:not\(\[data-tip-suppressed=true\]\)\s*>\s*button:hover\s*\+\s*\.pg-preference-tip,\.pg-preference:not\(\[data-tip-suppressed=true\]\)\s*>\s*button:focus-visible\s*\+\s*\.pg-preference-tip/);
  assert.doesNotMatch(styles, /\.pg-preference(?::not\([^)]*\))?:hover\s+\.pg-preference-tip/);
});

for (const kind of ['help', 'language', 'theme']) {
  test(`topbar resizing preserves focus from ${kind} and leaves outside focus alone`, async (t) => {
    let resize;
    let width = 1200;
    const f = await clientFixture(t, {}, { ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect() {}
    } });
    const Main = f.registrations.get('main').Component;
    const props = { controllerSelection: {}, useControllerTarget: (select) => select(null),
      useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
      useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null };
    const view = () => f.render(Main, props);
    const document = { activeElement: null };
    const controls = ['help', 'language', 'theme', 'appearance'].map((kind) => {
      const control = { dataset: { overflowControl: kind }, closest: () => control,
        focus: () => { document.activeElement = control; } };
      return control;
    });
    const target = (kind) => controls.find((control) => control.dataset.overflowControl === kind);
    const header = { ownerDocument: document, getBoundingClientRect: () => ({ width }),
      contains: (control) => controls.includes(control),
      querySelector: (selector) => controls.find((control) => selector.includes(`[data-overflow-control=${control.dataset.overflowControl}]`)) };
    f.find(view(), (node) => node.type === 'header').props.ref.current = header;
    const cleanups = f.effects.splice(0).filter((effect) => effect.deps?.length === 0).map((effect) => effect());
    t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
    target(kind).focus();
    width = 1059;
    resize();
    assert.equal(f.find(view(), (node) => node.type === 'header').props['data-compact'], true);
    assert.equal(document.activeElement, target('appearance'));
    document.activeElement = { closest: () => target(kind) };
    width = 1060;
    resize();
    assert.equal(f.find(view(), (node) => node.type === 'header').props['data-compact'], false);
    assert.equal(document.activeElement, target(kind), 'the compact group returns focus to its wide control');
    const outside = { closest: () => null };
    document.activeElement = outside;
    width = 1059;
    resize();
    view();
    assert.equal(document.activeElement, outside, 'resizing never steals focus from outside the overflow controls');
  });
}

test('the topbar collapses Help, language and theme by its own width and restores them on resize', async (t) => {
  let resize;
  let observed;
  let disconnected = false;
  let width = 1200;
  const f = await clientFixture(t, {}, {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe(node) { observed = node; }
      disconnect() { disconnected = true; }
    },
  });
  const main = f.registrations.get('main');
  const path = '/projects/long-workspace-name';
  const props = { controllerSelection: { workspaceId: 'one' }, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'one', title: 'Long workspace title', path }] }),
    useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null };
  const view = () => f.render(main.Component, props);
  const kinds = () => findAll(view(), (node) => node.type?.name === 'PreferenceMenu').map((node) => node.props.kind);
  const header = f.find(view(), (node) => node.type === 'header');
  const node = { getBoundingClientRect: () => ({ width }), ownerDocument: { activeElement: null }, contains: () => false };
  header.props.ref.current = node;
  const cleanups = f.effects.splice(0).filter((effect) => effect.deps?.length === 0).map((effect) => effect());
  assert.equal(observed, node);
  assert.deepEqual(kinds(), ['language', 'theme']);
  const wide = view();
  const actions = f.find(wide, (node) => node.props?.className === 'pg-controller-account').props.children.flat(Infinity).filter(Boolean);
  const help = buttonLabeled(f, wide, '帮助');
  const release = f.find(wide, (node) => node.type?.name === 'ReleaseIndicator');
  assert.equal(actions.indexOf(release), actions.indexOf(help) + 1, 'the release indicator follows Help');
  width = 1060;
  resize();
  assert.deepEqual(kinds(), ['language', 'theme']);
  width = 1059;
  resize();
  assert.deepEqual(kinds(), ['appearance']);
  assert.equal(f.find(view(), (node) => node.type === 'header').props['data-compact'], true);
  assert.equal(f.find(view(), (node) => node.type === 'button' && text(node) === '帮助'), undefined);
  const workspace = f.find(view(), (node) => node.props?.className === 'pg-controller-workspace');
  const picker = f.find(workspace, (node) => node.type === 'select');
  assert.equal(workspace.props.title, path);
  assert.equal(picker.props.title, path);
  assert.equal(text(f.find(workspace, (node) => node.props?.id === picker.props['aria-describedby'])), path);
  assert.equal(f.find(workspace, (node) => node.type === 'small'), undefined);
  const menu = renderPreferenceMenu(f, view(), 'appearance');
  const trigger = f.find(menu, (node) => node.type === 'button');
  assert.equal(trigger.props['aria-label'], '语言和主题设置');
  assert.equal(trigger.props['aria-haspopup'], 'menu');
  trigger.props.onClick();
  let popup = renderPreferenceMenu(f, view(), 'appearance');
  assert.deepEqual(findAll(popup, (node) => node.props?.role === 'group').map((node) => node.props['aria-label']), ['界面语言', '界面主题', '更多']);
  assert.equal(findAll(popup, (node) => node.props?.role === 'menuitemradio').length, 6);
  const compactSettings = f.find(popup, (node) => node.props?.role === 'menuitem' && text(node) === '设置');
  assert.ok(compactSettings, 'compact menu exposes Settings entry');
  const compactHelp = f.find(popup, (node) => node.props?.role === 'menuitem' && text(node) === '帮助');
  assert.ok(compactHelp);
  assert.equal(compactHelp.props['aria-haspopup'], 'dialog');
  compactHelp.props.onClick();
  assert.equal(f.find(renderPreferenceMenu(f, view(), 'appearance'), (node) => node.props?.['aria-haspopup'] === 'menu').props['aria-expanded'], false);
  const dialog = f.find(view(), (node) => node.type?.name === 'HelpDialog');
  assert.ok(dialog, 'compact Help opens the shared help dialog');
  dialog.props.close();
  assert.equal(f.find(view(), (node) => node.type?.name === 'HelpDialog'), undefined);
  f.find(renderPreferenceMenu(f, view(), 'appearance'), (node) => node.props?.['aria-haspopup'] === 'menu').props.onClick();
  popup = renderPreferenceMenu(f, view(), 'appearance');
  findAll(popup, (node) => node.props?.role === 'menuitemradio')[5].props.onClick();
  assert.match(view().props.className, /pg-theme-dark/);
  popup = renderPreferenceMenu(f, view(), 'appearance');
  assert.equal(f.find(popup, (node) => node.type === 'button').props['aria-expanded'], false);
  f.find(popup, (node) => node.type === 'button').props.onClick();
  popup = renderPreferenceMenu(f, view(), 'appearance');
  findAll(popup, (node) => node.props?.role === 'menuitemradio')[2].props.onClick();
  assert.equal(text(f.find(view(), (node) => node.props?.role === 'tab')), 'Home');
  width = 0;
  resize();
  assert.deepEqual(kinds(), ['appearance'], 'a temporarily hidden header keeps its mode');
  width = 1200;
  resize();
  assert.deepEqual(kinds(), ['language', 'theme']);
  assert.ok(buttonLabeled(f, view(), 'Help'));
  cleanups.forEach((cleanup) => cleanup?.());
  assert.equal(disconnected, true);
});

test('the toolbar language menu follows DSH, remembers overrides, and closes after selection', async (t) => {
  const values = new Map();
  const browser = { localStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) } };
  let active = 'en';
  const listeners = new Set();
  const locale = { register() {}, getSnapshot: () => ({ active }), subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const changeHost = (language) => { active = language; for (const listener of listeners) listener(); };
  const props = { controllerSelection: {}, useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }), useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null };
  const panel = async () => {
    const fixture = await clientFixture(t, { effect: (effect) => effect(), locale }, browser);
    const render = () => fixture.render(fixture.registrations.get('main').Component, props);
    const menu = () => renderPreferenceMenu(fixture, render(), 'language');
    const trigger = () => fixture.find(menu(), (node) => node.props?.['aria-haspopup'] === 'menu');
    const option = (index) => {
      if (!trigger().props['aria-expanded']) trigger().props.onClick();
      return findAll(menu(), (node) => node.props?.role === 'menuitemradio')[index];
    };
    const tabs = () => findAll(render(), (node) => node.props?.role === 'tab');
    return { option, tabs, trigger };
  };
  const first = await panel();
  assert.equal(first.trigger().props['aria-expanded'], false);
  assert.equal(first.option(0).props['aria-checked'], true);
  assert.equal(text(first.tabs()[2]), 'Challenges');
  first.tabs()[2].props.onClick();
  changeHost('zh-CN');
  assert.equal(text(first.tabs()[2]), '赛题');
  first.option(2).props.onClick();
  assert.equal(first.trigger().props['aria-expanded'], false);
  assert.deepEqual(first.tabs().map(text), ['Home', 'Controller', 'Challenges', 'Submissions', 'Author Beta']);
  assert.equal(first.tabs()[2].props['aria-selected'], true);
  const reopened = await panel();
  assert.equal(reopened.option(2).props['aria-checked'], true);
  assert.match(text(reopened.option(0)), /中文/);
  assert.equal(text(reopened.tabs()[2]), 'Challenges');
  reopened.option(0).props.onClick();
  assert.deepEqual(reopened.tabs().map(text), ['首页', '主控', '赛题', '提交', '出题 Beta']);
  changeHost('en-US');
  assert.equal(text(reopened.tabs()[2]), 'Challenges');
  assert.equal((await panel()).option(0).props['aria-checked'], true);
});

test('theme selection is shared with connection settings and applies to the separate task overlay', async (t) => {
  const values = new Map();
  const browser = { localStorage: { getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) } };
  const panel = async (localStorage = browser.localStorage) => {
    const fixture = await clientFixture(t, {}, { localStorage });
    const main = fixture.registrations.get('main');
    const actions = main.definition.inject();
    const view = () => fixture.render(main.Component, { ...actions,
      useControllerTarget: (select) => select(null), useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
      useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
    const menu = () => renderPreferenceMenu(fixture, view(), 'theme');
    const optionList = () => {
      const trigger = fixture.find(menu(), (node) => node.props?.['aria-haspopup'] === 'menu');
      assert.equal(trigger.props['aria-label'], '界面主题');
      if (!trigger.props['aria-expanded']) trigger.props.onClick();
      return findAll(menu(), (node) => node.props?.role === 'menuitemradio');
    };
    const setting = () => {
      const element = fixture.find(view(), (node) => node.type?.name === 'SettingsPage');
      const page = fixture.render(element.type, element.props);
      const theme = fixture.find(page, (node) => node.type?.name === 'PreferenceSetting' && node.props.kind === 'theme');
      return findAll(fixture.render(theme.type, theme.props), (node) => node.type === 'button');
    };
    const modal = () => {
      const overlay = fixture.registrations.get('playground.task-start');
      const props = overlay.definition.inject();
      const dialog = fixture.render(overlay.Component, { ...props,
        useTaskRequest: (select) => select(props.hooks.taskRequest.getSnapshot()),
        useWorkspaces: (select) => select({ phase: 'ready', items: [] }) });
      return fixture.render(dialog.type, dialog.props);
    };
    actions.requestTask({ id: 'fixture', title: 'Fixture', mode: 'participate' });
    return { fixture, view, optionList, setting, modal };
  };
  const first = await panel();
  assert.equal(first.optionList()[0].props['aria-checked'], true);
  first.optionList()[2].props.onClick();
  assert.match(first.view().props.className, /pg-theme-dark/);
  assert.match(first.modal().props.className, /pg-theme-dark/);
  first.fixture.find(first.view(), (node) => node.props?.title === '连接设置').props.onClick();
  assert.deepEqual(first.setting().map((node) => node.props['aria-pressed']), [false, false, true]);
  first.setting()[1].props.onClick();
  assert.match(first.view().props.className, /pg-theme-light/);
  const reopened = await panel();
  assert.equal(reopened.optionList()[1].props['aria-checked'], true);
  assert.match(reopened.modal().props.className, /pg-theme-light/);
  reopened.optionList()[0].props.onClick();
  assert.equal(reopened.view().props.className, 'pg-controller');
  assert.equal(reopened.modal().props.className, 'pg-task-modal');
  assert.equal((await panel()).optionList()[0].props['aria-checked'], true);

  const blockedStorage = () => { throw new Error('storage is unavailable'); };
  const inMemory = await panel({ getItem: blockedStorage, setItem: blockedStorage, removeItem: blockedStorage });
  assert.equal(inMemory.optionList()[0].props['aria-checked'], true);
  inMemory.optionList()[2].props.onClick();
  assert.match(inMemory.view().props.className, /pg-theme-dark/);
  assert.match(inMemory.modal().props.className, /pg-theme-dark/);
  inMemory.optionList()[0].props.onClick();
  assert.equal(inMemory.modal().props.className, 'pg-task-modal');
});

for (const authFailure of [false, true]) {
  test(`[review-141] connection settings can save access with sign-in ${authFailure ? 'failed' : 'pending'}`, async (t) => {
    const saves = [];
    const auth = deferred();
    let enabled = false;
    let reconnecting = false;
    const panel = await tokenPanel(t, null, { settings: true, async call(_path, method, { args: { input } }) {
      if (method === 'playgroundQueries/setControllerCodexAccess') {
        saves.push(input);
        enabled = input.enabled;
        reconnecting = true;
        throw new Error('synthetic reconnect while applying the config');
      }
      if (input.action === 'controller_codex_access') {
        if (reconnecting) {
          reconnecting = false;
          throw new Error('synthetic reconnect still in progress');
        }
        return { ok: true, value: { enabled, editable: true } };
      }
      assert.equal(input.action, 'auth');
      if (authFailure) throw new Error('synthetic sign-in failure');
      return auth.promise;
    } });
    assert.match(panel.text(), /已关闭（默认）/);
    assert.match(panel.text(), authFailure ? /检测失败/ : /正在检测/);
    await panel.button('开启').props.onClick();
    panel.rerender();
    assert.deepEqual(saves, [{ enabled: true }]);
    assert.match(panel.text(), /已开启/);
    assert.match(panel.text(), /已保存并生效/);
    assert.match(panel.text(), authFailure ? /检测失败/ : /正在检测/);
  });
}

test('[review-141c] retries saving when editable readback disagrees with a read-only save reply', async (t) => {
  const saves = [];
  let enabled = true;
  const panel = await tokenPanel(t, null, { settings: true, async call(_path, method, { args: { input } }) {
    if (method === 'playgroundQueries/setControllerCodexAccess') {
      saves.push(input);
      if (saves.length === 1) return { ok: true, value: { ok: false, reason: 'config_layer_read_only' } };
      enabled = input.enabled;
      return { ok: true, value: { ok: true } };
    }
    return { ok: true, value: input.action === 'controller_codex_access'
      ? { enabled, editable: true } : { authenticated: false } };
  } });
  await panel.button('关闭').props.onClick();
  panel.rerender();
  assert.match(panel.text(), /已开启/);
  assert.match(panel.text(), /无法保存/);
  assert.doesNotMatch(panel.text(), /allowControllerCodexChats/);
  assert.ok(panel.button('关闭'));
  await panel.button('关闭').props.onClick();
  panel.rerender();
  assert.deepEqual(saves, [{ enabled: false }, { enabled: false }]);
  assert.match(panel.text(), /已关闭（默认）/);
  assert.match(panel.text(), /已保存并生效/);
});

test('[review-141b] refreshes access without repeating a write when saving and readback fail', async (t) => {
  let loseReadback = false;
  let saves = 0;
  const panel = await tokenPanel(t, null, { settings: true, async call(_path, method, { args: { input } }) {
    if (method === 'playgroundQueries/setControllerCodexAccess') {
      saves++;
      loseReadback = true;
      return { ok: true, value: { ok: false, reason: 'save_failed' } };
    }
    if (input.action !== 'controller_codex_access') return { ok: true, value: { authenticated: false } };
    if (loseReadback) throw new Error('synthetic readback failure');
    return { ok: true, value: { enabled: true, editable: true } };
  } });
  await panel.button('关闭').props.onClick();
  panel.rerender();
  assert.match(panel.text(), /无法保存/);
  assert.equal(panel.button('关闭'), undefined);
  const refresh = panel.button('刷新权限状态');
  assert.ok(refresh);
  loseReadback = false;
  await refresh.props.onClick();
  panel.rerender();
  assert.ok(panel.button('关闭'));
  assert.equal(saves, 1);
});

test('[review-141b] points the read-only fallback to the active plugin configuration', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false }, { settings: true,
    codexAccess: { enabled: false, editable: false, reason: 'editor_unavailable' } });
  assert.match(panel.text(), /当前生效的插件配置.*allowControllerCodexChats.*true.*重新加载插件/);
  assert.doesNotMatch(panel.text(), /DSH 插件设置/);
  assert.equal(panel.button('开启'), undefined);
});

for (const [reason, detail, target] of [
  ['editor_path_incompatible', /当前 DSH 版本不支持从工作台保存此路径加载的插件/, /当前生效的插件配置/],
  ['config_layer_read_only', /当前配置层无法写入/, /当前生效的配置层/],
]) {
  test(`[review-141c] shows ${reason} and the effective value after a refused save`, async (t) => {
    let saves = 0;
    const panel = await tokenPanel(t, null, { settings: true, async call(_path, method, { args: { input } }) {
      if (method === 'playgroundQueries/setControllerCodexAccess') {
        saves++;
        return { ok: true, value: { ok: false, reason } };
      }
      if (input.action !== 'controller_codex_access') return { ok: true, value: { authenticated: false } };
      // A reconnect can interrupt readback. Retain the last confirmed effective value.
      if (saves && reason === 'editor_path_incompatible') throw new Error('synthetic reconnect');
      if (saves) return { ok: true, value: { enabled: false, editable: false, reason } };
      return { ok: true, value: { enabled: false, editable: true } };
    } });
    await panel.button('开启').props.onClick();
    panel.rerender();
    assert.equal(saves, 1);
    assert.match(panel.text(), /已关闭/);
    assert.match(panel.text(), detail);
    assert.match(panel.text(), target);
    assert.match(panel.text(), /allowControllerCodexChats.*重新加载插件/);
    assert.equal(panel.button('开启'), undefined);
  });
}

test('[review-141] connection settings keep the active state when readback confirms it is read-only', async (t) => {
  let editable = true;
  const panel = await tokenPanel(t, null, { settings: true, async call(_path, method, { args: { input } }) {
    if (method === 'playgroundQueries/setControllerCodexAccess') {
      editable = false;
      return { ok: true, value: { ok: false, reason: 'save_failed' } };
    }
    return { ok: true, value: input.action === 'controller_codex_access'
      ? { enabled: true, editable } : { authenticated: false } };
  } });
  await panel.button('关闭').props.onClick();
  panel.rerender();
  assert.match(panel.text(), /已开启/);
  assert.match(panel.text(), /无法保存.*allowControllerCodexChats.*false/);
  assert.equal(panel.button('关闭'), undefined);
});

test('[codex-read-switch] connection settings show the default-off state and how to enable access', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false }, { settings: true,
    codexAccess: { enabled: false, editable: false, reason: 'editor_unavailable' } });
  const view = panel.text();
  assert.match(view, /允许主控读取外部 Codex 对话内容/);
  assert.match(view, /已关闭（默认）/);
  assert.match(view, /关闭时仍可在右栏手动查看/);
  assert.match(view, /无法从工作台编辑插件配置.*当前生效的插件配置.*allowControllerCodexChats.*true.*重新加载插件/);
  assert.equal(panel.button('开启'), undefined);
});

test('[codex-read-switch] English connection settings show enabled and how to disable access', async (t) => {
  const panel = await tokenPanel(t, { authenticated: false },
    { settings: true, language: 'en', codexAccess: { enabled: true, editable: false, reason: 'editor_unavailable' } });
  const view = panel.text();
  assert.match(view, /Allow the controller to read external Codex chat content/);
  assert.match(view, /\bEnabled\b/);
  assert.match(view, /list, summarize, and reply/);
  assert.match(view, /allowControllerCodexChats.*false.*active plugin configuration.*reload the plugin/);
});

test('[settings-page] section navigation scrolls and announces attention markers', async (t) => {
  const h = await settingsPageFixture(t, { version: '0.7.0', cliUpdate: { current: '0.5.0', latest: '0.6.0' } });
  const tree = h.render();
  const nav = h.f.find(tree, (node) => node.type === 'nav');
  const buttons = findAll(nav, (node) => node.type === 'button');
  assert.equal(buttons.length, 6);
  assert.equal(buttons[0].props['aria-current'], 'true');
  assert.equal(text(buttons[1]).trim(), '环境体检与诊断');
  assert.equal(h.f.find(buttons[2], (node) => node.props?.['data-tone'] === 'warning').props.title, 'CLI 需更新');
  assert.equal(h.f.find(buttons[5], (node) => node.props?.['data-tone'] === 'info').props.title, '有新版本');
  let scrolled = 0, focused = 0;
  h.f.find(tree, (node) => node.props?.['data-section'] === 'cli').props.ref({
    scrollIntoView: () => scrolled++, focus: () => focused++,
  });
  buttons[2].props.onClick();
  assert.equal(scrolled, 1);
  assert.equal(focused, 1);
  assert.equal(findAll(h.render(), (node) => node.type === 'button' && node.props['aria-current'] === 'true').at(0).props['aria-controls'], buttons[2].props['aria-controls']);
});

test('[settings-page] account card distinguishes confirmed, signed out, checking and invalid credentials', async (t) => {
  const answers = [
    { authenticated: true, user: { name: '林研' }, tokenSource: 'dsh', baseUrl: 'https://example.test' },
    { authenticated: false, reason: 'no_token' },
    { authenticated: false, reason: 'rejected', tokenSource: 'dsh' },
  ];
  const pending = deferred();
  const panel = await tokenPanel(t, pending.promise, { settings: true });
  const card = () => panel.f.find(panel.rerender(), (node) => node.props?.className === 'pg-settings-account-card');
  assert.equal(card().props['data-status'], 'checking');
  pending.resolve(answers[0]);
  await settle();
  assert.match(text(card()), /林研.*已登录.*令牌来源.*身份核实.*example\.test/);
  for (const [answer, status, label] of [[answers[1], 'signed-out', '未登录'], [answers[2], 'invalid', '令牌无效']]) {
    panel.setAuth(answer);
    await panel.button('重新检测').props.onClick();
    assert.equal(card().props['data-status'], status);
    assert.match(text(card()), new RegExp(label));
  }
});

test('[settings-page] switch steps advance to confirmation and cancellation keeps the credential', async (t) => {
  const auth = { authenticated: true, baseUrl: 'https://example.test', user: { id: 'old', name: 'Original' }, tokenSource: 'dsh' };
  const preview = deferred();
  const f = await clientFixture(t);
  const authElement = f.workbench().auth;
  const props = { ...authElement.props, settings: true, query: async () => auth,
    previewToken: () => preview.promise, saveToken: () => assert.fail('preview or cancellation must not save') };
  const render = () => f.render(authElement.type, props);
  await f.mount({ ...authElement, props });
  const steps = () => findAll(render(), (node) => node.type === 'li').map((node) => node.props['data-state']);
  assert.deepEqual(steps(), ['active', 'waiting', 'waiting']);
  const input = f.find(render(), (node) => node.type === 'input' && node.props.type === 'password');
  input.props.onChange({ target: { value: 'pg_synthetic' } });
  assert.deepEqual(steps(), ['done', 'active', 'waiting']);
  const form = f.find(render(), (node) => node.type === 'form' && node.props['aria-label'] === '切换账号');
  const checking = form.props.onSubmit({ preventDefault() {} });
  preview.resolve({ authenticated: true, user: { id: 'new', name: 'Target' } });
  await checking;
  assert.deepEqual(steps(), ['done', 'done', 'confirm']);
  buttonLabeled(f, render(), '取消').props.onClick();
  assert.deepEqual(steps(), ['active', 'waiting', 'waiting']);
  assert.match(text(render()), /Original.*已登录/);
});

test('[settings-page] CLI advisory uses the reported versions and the API address is read-only', async (t) => {
  const h = await settingsPageFixture(t, { cliUpdate: { current: '0.5.0', latest: '0.6.0' }, configuredBase: 'https://example.test/api' });
  const tree = h.render();
  assert.match(text(h.renderCli()), /CLI 需更新.*0\.5\.0.*0\.6\.0.*查看安装或更新说明/);
  const input = h.f.find(tree, (node) => node.type === 'input' && node.props.type === 'url');
  assert.equal(input.props.readOnly, true);
  assert.equal(input.props.value, 'https://example.test/api');
});

test('[onboarding] copying the upgrade request leaves execution in the user’s hands', async (t) => {
  let copied, denied = false, delayed;
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { async writeText(value) {
    if (denied) throw Error('clipboard denied');
    copied = value;
    await delayed;
  } } }));
  const h = await settingsPageFixture(t);
  const section = h.renderCli;
  const guide = () => h.f.find(section(), (node) => node.props?.className === 'pg-settings-cli-guide');
  const copy = () => h.f.find(guide(), (node) => node.type === 'button' && node.props['data-copy-label'] === '复制请求');
  const copyStatus = () => h.f.find(guide(), (node) => node.props?.role === 'status');
  const guidance = /粘贴到助手对话.*按本机安装方式拟定方案.*等你确认后再执行/;
  h.props.query = () => assert.fail('Copying the request must not call the Host');
  assert.match(text(section()), /尚未手动检测/);
  assert.doesNotMatch(text(section()), guidance);
  assert.equal(copy(), undefined);

  h.reportCliUpdate({ current: '1.0.0', latest: '1.0.1' });
  assert.match(text(section()), /1\.0\.1.*想请助手升级/);
  assert.ok(guide());
  const actions = h.f.find(section(), (node) => node.props?.className === 'pg-settings-cli-actions');
  assert.equal(findAll(actions, (node) => node.type === 'button').length, 1);
  const descriptionId = copy().props['aria-describedby'];
  assert.ok(descriptionId);
  const description = h.f.find(guide(), (node) => node.props?.id === descriptionId);
  assert.match(text(description), guidance);
  const liveStatus = h.f.find(section(), (node) => node.props?.role === 'status');
  assert.doesNotMatch(text(liveStatus), guidance);
  assert.equal(copied, undefined);
  await copy().props.onClick();
  assert.match(copied, /CLI 路径、版本和安装方式/);
  assert.match(copied, /等我确认后再升级/);
  assert.match(copied, /playground --version/);
  assert.match(copied, /guide\/reference\.md#install-or-update-the-playground-cli/);
  assert.equal(text(copy()), '已复制');
  assert.equal(text(copyStatus()), '');
  const manual = () => h.f.find(section(), (node) => node.type === 'textarea');
  assert.equal(manual(), undefined);

  denied = true;
  await copy().props.onClick();
  assert.match(text(section()), /无法复制，请手动复制下方请求/);
  assert.equal(manual().props.readOnly, true);
  assert.equal(manual().props.value, copied);
  assert.doesNotMatch(text(section()), /已复制/);

  denied = false;
  await copy().props.onClick();
  assert.equal(manual(), undefined);
  h.getPage().props.onBack();
  h.render();
  h.open();
  assert.doesNotMatch(text(section()), /已复制/);

  const pending = deferred();
  delayed = pending.promise;
  const previous = copy().props.onClick();
  h.getPage().props.onBack();
  h.render();
  h.open();
  pending.resolve();
  await previous;
  assert.doesNotMatch(text(section()), /已复制/);

  h.props.query = async () => ({ status: 'runnable', version: '1.0.1' });
  await h.checkLocalCli();
  assert.match(text(section()), /可运行.*1\.0\.1/);
  assert.doesNotMatch(text(section()), guidance);
  assert.equal(copy(), undefined);
});

test('English CLI copy denial preserves the entire upgrade request for manual copying', async (t) => {
  let attempted;
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText(value) {
    attempted = value;
    throw new Error('denied');
  } } }));
  const h = await settingsPageFixture(t, { language: 'en', cliUpdate: { current: '1.0.0', latest: '1.0.1' } });
  await buttonLabeled(h.f, h.renderCli(), 'Copy the request').props.onClick();
  const fallback = h.f.find(h.renderCli(), (node) => node.type === 'textarea');
  assert.equal(fallback.props.readOnly, true);
  assert.equal(fallback.props.value, attempted);
  assert.match(attempted, /^Help me upgrade.*playground --version.*\nhttps:.*#install-or-update-the-playground-cli$/);
  assert.doesNotMatch(text(h.renderCli()) + attempted, /\p{Script=Han}/u);
});

test('[onboarding] a pending CLI check leaves the current advisory and copy result visible', async (t) => {
  const clipboard = deferred();
  const probe = deferred();
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: () => clipboard.promise } }));
  const h = await settingsPageFixture(t, { cliUpdate: { current: '1.0.0', latest: '1.0.1' } });
  h.props.query = () => probe.promise;
  const section = h.renderCli;
  const copying = buttonLabeled(h.f, section(), '复制请求').props.onClick();
  const checking = h.checkLocalCli();
  assert.match(text(section()), /正在检测.*CLI 需更新.*复制请求/);
  clipboard.resolve();
  await copying;
  assert.match(text(section()), /已复制.*再执行。/);
  probe.resolve({ status: 'runnable', version: '1.0.0' });
  await checking;
  assert.match(text(section()), /可运行.*CLI 需更新.*已复制/);
});

for (const result of [{ status: 'runnable', version: '1.0.0' }, { status: 'timeout' }]) {
  test(`[onboarding] a newer advisory survives an in-flight manual probe that reports ${result.status}`, async (t) => {
    const h = await settingsPageFixture(t, { cliUpdate: { current: '1.0.0', latest: '1.0.1' } });
    const section = h.renderCli;
    const response = deferred();
    h.props.query = () => response.promise;

    const checking = h.checkLocalCli();
    h.reportCliUpdate({ current: '2.0.0', latest: '2.0.1' });
    response.resolve(result);
    await checking;

    assert.match(text(section()), result.status === 'runnable' ? /可运行.*1\.0\.0/ : /检测超时/);
    assert.match(text(section()), /CLI 需更新.*2\.0\.0.*2\.0\.1/);
  });
}

test('[onboarding] a delayed cached advisory does not warn when its target version is already installed', async (t) => {
  const h = await settingsPageFixture(t);
  const section = h.renderCli;
  h.props.query = async () => ({ status: 'runnable', version: '2.0.1' });

  await h.checkLocalCli();
  h.reportCliUpdate({ current: '2.0.0', latest: '2.0.1' });

  assert.match(text(section()), /可运行.*2\.0\.1/);
  assert.doesNotMatch(text(section()), /CLI 需更新/);
});

test('[onboarding] help keeps the current task and copies feedback only when opening fails', async (t) => {
  let copied, denied = false, delayed;
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { async writeText(value) {
    if (denied) throw Error('denied');
    copied = value;
    await delayed;
  } } }));
  const h = await settingsPageFixture(t);
  const library = h.f.registrations.get('playground.library');
  const sessions = ['first', 'second'].map((id) => ({ ...submitSession(submitTaskState), id }));
  h.props.useSessions = (select) => select({ ids: sessions.map(({ id }) => id),
    byId: Object.fromEntries(sessions.map((session) => [session.id, session])), projectionsBySession: {} });
  h.props.renderSlot = (name, props) => name === 'playground.library' ? { type: library.Component, props } : null;
  const submissionPage = () => {
    const slot = h.f.find(h.root(), (node) => node.type === library.Component && node.props.section === 'submissions');
    return h.f.render(slot.type, { ...h.props, ...slot.props });
  };
  h.getPage().props.onBack();
  const help = () => {
    const element = h.f.find(h.root(), (node) => node.type?.name === 'HelpDialog');
    return h.f.render(element.type, element.props);
  };
  for (const tab of ['首页', '主控', '赛题', '出题 Beta', '提交']) {
    h.f.find(h.root(), buttonLabelled(tab === '出题 Beta' ? '出题' : tab)).props.onClick();
    if (tab === '提交') {
      assert.equal(submissionPage().props.selected, 'first');
      submissionPage().props.select('second');
    }
    h.f.find(h.root(), buttonLabelled('帮助')).props.onClick();
    assert.equal(findAll(help(), (node) => node.type === 'li').length, 4);
    assert.match(text(help()), /补充假设和验证标准.*主控负责读题和分派.*子智能体在所选工作区执行.*向该题任务明确提出提交/);
    assert.match(text(help()), /卡住了.*跑偏了.*想停下/);
    assert.equal(h.f.find(h.root(), buttonLabelled(tab === '出题 Beta' ? '出题' : tab)).props['aria-selected'], true);
    if (tab !== '提交') help().props.onClose();
  }
  const links = findAll(help(), (node) => node.type === 'a').map((node) => node.props.href);
  const address = 'https://github.com/tjyyy3/dsh-playground/issues';
  assert.deepEqual(links.map((url) => new URL(url).pathname), [
    '/tjyyy3/dsh-playground/issues', '/tjyyy3/dsh-playground/blob/main/README.md',
  ]);
  const feedback = () => h.f.find(help(), (node) => node.type === 'a' && node.props.href === address);
  const event = () => ({ button: 0, preventDefault() {} });
  const input = () => h.f.find(help(), (node) => node.type === 'input' && node.props.readOnly);
  assert.equal(input(), undefined);
  assert.equal(h.f.find(help(), buttonLabelled('查看诊断信息')), undefined);
  let opened;
  const popup = { opener: {}, document: { createElement: () => ({ click() { opened = [this.href, this.rel]; } }) } };
  globalThis.window.open = () => popup;
  await feedback().props.onClick(event());
  assert.deepEqual(opened, [address, 'noreferrer']);
  assert.equal(popup.opener, null);
  assert.equal(copied, undefined);

  globalThis.window.open = () => null;
  await feedback().props.onClick(event());
  assert.equal(copied, address);
  assert.match(text(help()), /已复制反馈地址/);
  assert.equal(input(), undefined);
  denied = true;
  await feedback().props.onClick(event());
  assert.match(text(help()), /手动复制/);
  assert.equal(input().props.value, address);

  const pending = deferred();
  delayed = pending.promise;
  denied = false;
  const previous = feedback().props.onClick(event());
  await feedback().props.onClick({ ...event(), ctrlKey: true,
    preventDefault() { assert.fail('Modified activation must preserve browser behavior'); } });
  pending.reject(Error('late failure'));
  await previous;
  assert.doesNotMatch(text(help()), /无法打开链接/);
  assert.equal(input(), undefined);
  delayed = undefined;

  globalThis.window.location = { protocol: 'dsh-app:', hostname: 'app' };
  copied = undefined;
  denied = false;
  await feedback().props.onClick({ ...event(), preventDefault() { throw Error('Desktop uses native navigation'); } });
  assert.equal(copied, undefined);
  assert.equal(feedback().props.onContextMenu, undefined);
  assert.equal(input(), undefined);
  help().props.onClose();
  assert.equal(h.f.find(h.root(), buttonLabelled('提交')).props['aria-selected'], true);
  assert.equal(submissionPage().props.selected, 'second');
});

test('[settings-page] version card distinguishes checking, available and failed results', async (t) => {
  const pending = deferred();
  let reply = pending.promise;
  const panel = await releasePanel(t, (input) => input.check ? reply : releaseReply(input));
  const card = () => panel.find(panel.render(), (node) => node.props?.className === 'pg-settings-release-card');
  const checking = panel.check();
  try {
    assert.equal(card().props['data-status'], 'checking');
  } finally {
    pending.resolve(releaseReply({ check: true }, { restartRequired: false, source: 'registry',
      target: releaseTarget('0.7.0'), comparison: 'upgrade', registry: { status: 'ready' }, compatible: true }));
    await checking;
  }
  assert.equal(card().props['data-status'], 'ready');
  assert.match(text(card()), /可更新至 0\.7\.0/);
  reply = releaseReply({ check: true }, { status: 'unavailable', error: 'failed' });
  await panel.check();
  assert.equal(card().props['data-status'], 'unavailable');
  assert.match(text(card()), /无法读取发布版本/);
});

test('[settings-page] manual scroll selects the visible section and reopening starts at the account', async (t) => {
  const h = await settingsPageFixture(t);
  const scroll = {
    scrollTop: 0, clientHeight: 300, scrollHeight: 1100,
    getBoundingClientRect: () => ({ top: 56 }),
  };
  const scrollNode = () => h.f.find(h.render(), (node) => node.props?.className === 'pg-settings-scroll');
  const current = () => {
    const selected = h.f.find(h.render(), (node) => node.type === 'button' && node.props['aria-current'] === 'true');
    return selected.props['aria-controls'].split('-').at(-1);
  };
  const tree = h.render();
  scrollNode().props.ref.current = scroll;
  findAll(tree, (node) => node.props?.['data-section']).forEach((node, index) => {
    node.props.ref({ getBoundingClientRect: () => ({ top: 56 + index * 240 - scroll.scrollTop }) });
  });
  assert.equal(current(), 'account');
  scroll.scrollTop = 475;
  scrollNode().props.onScroll({ currentTarget: scroll });
  assert.equal(current(), 'cli');
  scroll.scrollTop = 800;
  scrollNode().props.onScroll({ currentTarget: scroll });
  assert.equal(current(), 'updates');

  h.getPage().props.onBack();
  h.render();
  scroll.scrollTop = 800;
  h.open();
  h.render();
  assert.equal(scroll.scrollTop, 0);
  assert.equal(current(), 'account');
});

test('[settings-page] the updates marker requires an eligible release even with a cached update', async (t) => {
  const target = releaseTarget('0.7.0');
  const eligible = { target, comparison: 'upgrade', source: 'registry', restartRequired: false,
    registry: { status: 'ready' }, compatible: true };
  let reply;
  const panel = await releasePanel(t, (input) => releaseReply(input, input.check ? reply : {}));
  const marker = () => {
    const page = panel.find(panel.main(), (node) => node.type?.name === 'SettingsPage');
    return panel.find(panel.renderPage(page), (node) => node.props?.['data-tone'] === 'info');
  };
  for (const ineligible of [
    { compatible: false },
    { incomplete: true },
    { registry: { status: 'pending', stage: 'tarball' } },
    { source: 'git_pinned', target: { ...target, gitSpec: null } },
    { source: 'git_unpinned', target: { ...target, gitSpec: 'github:tjyyy3/dsh-playground#main' } },
    { source: 'link' },
  ]) {
    reply = eligible;
    await panel.check();
    panel.render();
    assert.equal(marker()?.props['aria-label'], '有新版本');
    reply = { ...eligible, ...ineligible };
    await panel.check();
    panel.render();
    assert.equal(marker(), undefined, JSON.stringify(ineligible));
  }
  reply = { ...eligible, source: 'git_pinned' };
  await panel.check();
  panel.render();
  assert.equal(marker()?.props['aria-label'], '有新版本');
});

test('[settings-page] returns keyboard focus from a detached Home readiness action', async (t) => {
  const h = await settingsPageFixture(t, { view: 'home' });
  h.getPage().props.onBack();
  h.root();
  const home = h.f.find(h.root(), (node) => node.type?.name === 'HomePanel');
  const button = buttonLabeled(h.f, h.f.render(home.type, home.props), '用 API 令牌登录');
  let restored = 0;
  const ref = h.connection().props.ref;
  if (ref) ref.current = { isConnected: true, focus: () => restored++ };
  const opener = { isConnected: true, focus: () => assert.fail('the Home button was detached') };
  button.props.onClick({ currentTarget: opener });
  assert.equal(h.f.find(h.root(), (node) => node.type?.name === 'HomePanel'), undefined);
  opener.isConnected = false;
  h.render().props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.ok(h.f.find(h.root(), (node) => node.type?.name === 'HomePanel'));
  assert.equal(restored, 1);
});

test('[settings-page] returns to the originating tab after the controller remounts', async (t) => {
  const h = await settingsPageFixture(t, { view: 'submissions' });
  assert.equal(h.props.controllerSelection.view, 'settings');
  h.f.unmount(h.main.Component);
  assert.equal(h.getPage().props.active, true);
  buttonLabeled(h.f, h.render(), '返回工作台').props.onClick();
  const selected = h.f.find(h.root(), (node) => node.props?.role === 'tab' && node.props['aria-selected']);
  assert.equal(text(selected), '提交');
});

test('[settings-page] Escape returns to the previous workbench tab', async (t) => {
  const h = await settingsPageFixture(t);
  const tree = h.render();
  const brand = h.f.find(tree, (node) => node.props?.className === 'pg-controller-brand');
  assert.equal(brand.props['aria-label'], '返回工作台');
  let prevented = false;
  tree.props.onKeyDown({ key: 'Escape', preventDefault: () => { prevented = true; }, stopPropagation() {} });
  assert.equal(prevented, true);
  assert.equal(h.props.controllerSelection.view, 'controller');
});

test('[settings-page] discards an account preview that finishes after leaving settings', async (t) => {
  const f = await clientFixture(t);
  const element = f.workbench().auth;
  const preview = deferred();
  const props = { ...element.props, settings: true, active: true,
    query: async () => ({ authenticated: true, user: { id: 'old', name: 'Original' }, tokenSource: 'dsh' }),
    previewToken: () => preview.promise, saveToken: () => assert.fail('no confirmed token') };
  const render = () => f.render(element.type, props);
  await f.mount({ ...element, props });
  f.find(render(), (node) => node.type === 'input' && node.props.type === 'password')
    .props.onChange({ target: { value: 'pg_synthetic' } });
  const form = f.find(render(), (node) => node.type === 'form' && node.props['aria-label'] === '切换账号');
  const checking = form.props.onSubmit({ preventDefault() {} });
  props.active = false;
  render();
  props.active = true;
  render();
  const before = f.stateWrites.length;
  preview.resolve({ authenticated: true, user: { id: 'new', name: 'Obsolete' } });
  await checking;
  assert.equal(f.stateWrites.length, before);
  assert.doesNotMatch(text(render()), /Obsolete/);
  assert.equal(f.find(render(), (node) => node.type === 'input' && node.props.type === 'password').props.value, '');
});

test('[settings-page] aborts a release check when leaving settings and ignores its result', async (t) => {
  const pending = deferred();
  const panel = await releasePanel(t, (input) => input.check ? pending.promise : releaseReply(input));
  const checking = panel.check();
  const { signal } = panel.calls.at(-1);
  try {
    panel.unmount(panel.element.type);
    assert.equal(signal.aborted, true);
  } finally {
    pending.resolve(releaseReply({ check: true }));
    await checking;
  }
  assert.equal(panel.writes.length, 0);
});
