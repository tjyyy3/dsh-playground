import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attemptsPage,
  buttonLabeled,
  challengeDetail,
  clientFixture,
  confirmedReceipt,
  fakeDocument,
  findAll,
  homeSectionReply,
  localizedFixture,
  railBase,
  releaseReply,
  renderWithEffects,
  settle,
  starfieldFixture,
  submitFixture,
  text,
  withReceipt,
} from './harness.mjs';

const CJK_LEAK_RE = /[\u4e00-\u9fff：；，。？！（）【】「」《》]/;
const VISIBLE_ATTRS = ['aria-label', 'aria-valuetext', 'aria-description', 'title', 'placeholder', 'alt', 'label'];

function collectVisibleStrings(node, out = [], where = 'root') {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    const str = String(node);
    if (str.trim()) out.push({ where, value: str });
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((child, idx) => collectVisibleStrings(child, out, `${where}[${idx}]`));
    return out;
  }
  if (typeof node !== 'object') return out;
  if (node.type === 'style') return out;
  const tag = typeof node.type === 'string' ? node.type : node.type?.name || 'node';
  const props = node.props || {};
  for (const attr of VISIBLE_ATTRS) {
    if (typeof props[attr] === 'string' && props[attr].trim()) {
      out.push({ where: `${where}/${tag}@${attr}`, value: props[attr] });
    }
  }
  if (props.children !== undefined) {
    collectVisibleStrings(props.children, out, `${where}/${tag}`);
  }
  return out;
}

function assertNoUnintendedCjk(tree, { allow = [], label = 'rendered tree' } = {}) {
  const allowed = new Set(allow);
  const strings = collectVisibleStrings(tree);
  assert.ok(strings.length > 0, `${label} rendered no visible strings`);
  const leaks = strings.filter(({ value }) => {
    let cleaned = value;
    for (const token of allowed) cleaned = cleaned.replaceAll(token, '');
    return CJK_LEAK_RE.test(cleaned);
  });
  assert.deepEqual(
    leaks,
    [],
    `unexpected CJK leak in ${label}:\n${leaks.map((l) => `  ${l.where}: ${JSON.stringify(l.value)}`).join('\n')}`,
  );
  return strings.map((s) => s.value).join(' ');
}

function expandComponents(f, node, path = 'root', depth = 0) {
  if (depth > 25 || !node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    return node.map((child, idx) => expandComponents(f, child, `${path}/${child?.props?.key ?? idx}`, depth + 1));
  }
  if (typeof node.type === 'function') {
    const id = `${path}/${node.type.name || 'anon'}:${node.props?.key ?? ''}`;
    return expandComponents(f, f.render(node.type, node.props, id), id, depth + 1);
  }
  if (node.props && 'children' in node.props) {
    return {
      ...node,
      props: { ...node.props, children: expandComponents(f, node.props.children, path, depth + 1) },
    };
  }
  return node;
}

function englishBrowser(initial = 'en') {
  const values = new Map(initial ? [['dsh-playground.ui-language', initial]] : []);
  return {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
    open: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

function fakeLocale(initial = 'zh-CN') {
  let active = initial;
  const listeners = new Set();
  return {
    register() {},
    getSnapshot: () => ({ active }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      active = next;
      for (const listener of listeners) listener();
    },
  };
}

test('all localized slot and panel roots subscribe to language changes via usePluginLanguage()', async (t) => {
  const cases = [
    ['ControllerPanel (main slot)', (f) => {
      const main = f.registrations.get('main');
      const props = {
        ...main.definition.inject(),
        useControllerTarget: (select) => select(null),
        useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
        useSessions: (select) => select({ ids: [], byId: {} }),
        renderSlot: () => null,
      };
      return () => f.render(main.Component, props);
    }, '赛题', 'Challenges'],
    ['PlaygroundWorkbench (playground.library slot)', (f) => {
      const lib = f.registrations.get('playground.library');
      const props = {
        ...lib.definition.inject(),
        useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {} }),
        useSessionAccess: () => true,
        refreshProjections: async () => {},
      };
      return () => f.render(lib.Component, props);
    }, '任务总览', 'Task overview'],
    ['ControllerSession (playground.controller.session slot)', (f) => {
      const slot = f.registrations.get('playground.controller.session');
      const props = {
        sessionId: 's1',
        expectedId: 's2',
        useSession: (select) => select(null),
        useConversation: (select) => select(null),
        useSessions: (select) => select({ byId: {} }),
        renderSlot: () => null,
      };
      return () => f.render(slot.Component, props);
    }, '正在打开所选主控对话', 'Opening the selected controller chat'],
    ['ControllerSessionContent (playground.controller.content slot)', (f) => {
      const slot = f.registrations.get('playground.controller.content');
      const props = {
        sessionId: 's1',
        expectedId: 's1',
        useControllerTrajectory: () => false,
        renderFactorySlot: () => null,
      };
      return () => f.render(slot.Component, props);
    }, '协同图谱', 'Collaboration map'],
    ['ControllerStarterDock (conversation.input.dock slot)', (f) => {
      // Mounted standalone (without ControllerStarterScope) to prove ControllerStarterDock
      // itself subscribes via usePluginLanguage() before returning null when inactive.
      const slot = f.registrations.get('playground.controller.starters');
      return () => f.render(slot.Component, { sessionId: 's1', input: {} });
    }, '', ''],
    ['AuthoringSession (playground.authoring.session slot)', (f) => {
      const slot = f.registrations.get('playground.authoring.session');
      return () => f.render(slot.Component, { expectedId: 'a1', useSession: (select) => select(null),
        useConversation: (select) => select(null), useProjection: () => null });
    }, '正在加载出题对话', 'Loading authoring chat'],
    ['AuthoringSessionContent (playground.authoring.content slot)', (f) => {
      const slot = f.registrations.get('playground.authoring.content');
      return () => f.render(slot.Component, { sessionId: 'a1', expectedId: 'a2' });
    }, '正在加载出题对话', 'Loading authoring chat'],
    ['TaskStartOverlay (shell.overlay slot)', (f) => {
      const slot = f.registrations.get('playground.task-start');
      const actions = slot.definition.inject();
      actions.requestTask({ id: 'c1', title: 'Fixture', mode: 'participate', sessionId: 's1' });
      const props = {
        ...actions,
        useTaskRequest: (select) => select(actions.hooks.taskRequest.getSnapshot()),
        useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
      };
      return () => {
        const tree = f.render(slot.Component, props);
        return f.render(tree.type, tree.props);
      };
    }, '创建参赛任务', 'Create participation task'],
    ['PlaygroundToolCard (tool.call.toolview slot)', (f) => {
      const slot = f.registrations.get('playground_list_challenges');
      const props = {
        ...slot.definition.inject(),
        phase: 'call',
        toolName: 'playground_list_challenges',
        block: {},
      };
      return () => f.render(slot.Component, props);
    }, '赛题搜索', 'Challenge search'],
    ['PlaygroundCommandCard (conversation.chat.commandview slot)', (f) => {
      const slot = f.registrations.get('playground');
      const props = {
        ...slot.definition.inject(),
        node: { name: 'playground', args: '{}', outcome: { kind: 'success', text: '{}' } },
      };
      return () => f.render(slot.Component, props);
    }, 'Playground 命令', 'Playground command'],
    ['ControllerWelcome (conversation.chat.commandview slot)', (f) => {
      const slot = f.registrations.get('playground-controller');
      const props = { node: { name: 'playground-controller', outcome: { kind: 'error', text: '' } } };
      return () => f.render(slot.Component, props);
    }, 'Playground 工作区主控', 'Playground workspace controller'],
    ['HomePanel', (f) => {
      const main = f.registrations.get('main');
      const props = {
        ...main.definition.inject(),
        useControllerTarget: (select) => select(null),
        useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
        useSessions: (select) => select({ ids: [], byId: {} }),
        renderSlot: () => null,
      };
      const homeEl = f.find(f.render(main.Component, props), (n) => n.type?.name === 'HomePanel');
      f.unmount(main.Component);
      return () => f.render(homeEl.type, homeEl.props);
    }, '从一道题直击科研现场', 'Start with a real research challenge'],
    ['CatalogPanel', (f) => {
      const { catalog } = f.workbench('s1');
      f.unmount(f.registrations.get('playground.library').Component);
      return () => f.render(catalog.type, catalog.props);
    }, '全部比赛', 'All competitions'],
    ['SettingsPage', (f) => {
      const main = f.registrations.get('main');
      const props = {
        ...main.definition.inject(),
        controllerSelection: { view: 'settings' },
        useControllerTarget: (select) => select(null),
        useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
        useSessions: (select) => select({ ids: [], byId: {} }),
        renderSlot: () => null,
      };
      const pageEl = f.find(f.render(main.Component, props), (n) => n.type?.name === 'SettingsPage');
      f.unmount(main.Component);
      return () => f.render(pageEl.type, pageEl.props);
    }, '返回工作台', 'Back to workbench'],
    ['AuthoringPanel', (f) => {
      const main = f.registrations.get('main');
      const props = {
        ...main.definition.inject(),
        controllerSelection: { view: 'author' },
        useControllerTarget: (select) => select(null),
        useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Workspace' }] }),
        useSessions: (select) => select({ ids: [], byId: {} }),
        renderSlot: () => null,
      };
      const authorEl = f.find(f.render(main.Component, props), (n) => n.type?.name === 'AuthoringPanel');
      f.unmount(main.Component);
      return () => f.render(authorEl.type, authorEl.props);
    }, '开启出题对话', 'Start authoring chat'],
    ['AuthoringSwitcher', (f) => {
      const main = f.registrations.get('main');
      const tree = f.render(main.Component, { ...main.definition.inject(), controllerSelection: { view: 'author' },
        useControllerTarget: (select) => select(null), useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
        useSessions: (select) => select({ ids: [], byId: {} }), renderSlot: () => null });
      const panel = f.find(tree, (node) => node.type?.name === 'AuthoringPanel');
      const menu = f.find(f.render(panel.type, panel.props), (node) => node.type?.name === 'AuthoringSwitcher');
      f.unmount(main.Component);
      f.unmount(panel.type);
      return () => f.render(menu.type, menu.props);
    }, '出题对话', 'Authoring chats'],
    ['TaskDetailDrawer', (f) => {
      const lib = f.registrations.get('playground.library');
      const session = {
        id: 's1',
        displayTitle: 'Playground · Fixture',
        retainedBy: { mainView: 1 },
        projectionValues: { playgroundTask: { task: { challengeId: 'c1', title: 'Fixture', mode: 'participate' } } },
      };
      const props = {
        ...lib.definition.inject(),
        useSessions: (select) => select({
          ids: ['s1'],
          byId: { s1: session },
          projectionsBySession: { s1: { state: 'ready', values: session.projectionValues } },
        }),
        useSessionAccess: () => true,
        refreshProjections: async () => {},
      };
      const row = f.find(f.render(lib.Component, props), (n) => n.type?.name === 'TaskSummaryRow');
      f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
      const drawerEl = f.find(f.render(lib.Component, props), (n) => n.type?.name === 'TaskDetailDrawer');
      f.unmount(lib.Component);
      return () => f.render(drawerEl.type, drawerEl.props);
    }, '打开任务对话', 'Open task chat'],
  ];

  for (const [name, setup, zhExpect, enExpect] of cases) {
    await t.test(name, async (t) => {
      const locale = fakeLocale('zh-CN');
      let notifications = 0;
      const f = await clientFixture(t, { locale }, englishBrowser(null), () => { notifications += 1; });
      f.installEffects();
      const renderTree = setup(f);

      const zhTree = renderTree();
      if (zhExpect) assert.ok(text(zhTree).includes(zhExpect), `${name} should render Chinese "${zhExpect}" initially`);

      const before = notifications;
      locale.set('en-US');
      assert.ok(notifications > before, `${name} must subscribe via usePluginLanguage() and notify on locale change`);

      const enTree = renderTree();
      if (enExpect) assert.ok(text(enTree).includes(enExpect), `${name} should switch to English "${enExpect}"`);
    });
  }
});

test('HomePanel renders cleanly in English with zero unintended CJK leaks', async (t) => {
  const englishHomeReply = {
    ok: true,
    stats: { challenges: 41, disciplines: 7, attempts: 321, discussions: 12, knights: 19 },
    competitions: [{
      id: 'season:field-trial',
      kind: 'season',
      season: 'field-trial',
      name: 'Field Trial Practice',
      nameEn: 'Field Trial Practice',
      status: 'live',
      endAt: '2035-01-04T12:00:00Z',
      count: 5,
    }],
    challenges: [{ id: 'fixture-maps', title: 'Compare Synthetic Maps', attempts: 4 }],
    feed: [{ text: '<strong>Sample Researcher</strong> submitted Compare Synthetic Maps', time: '2035-01-03T12:00:00Z' }],
  };

  const browser = englishBrowser('en');
  browser.localStorage.setItem('dsh-playground.bookmarks.v1', JSON.stringify([
    { id: 'saved-1', title: 'Saved Benchmark', titleZh: '收藏基准', savedAt: 1700000000000 },
  ]));
  const f = await clientFixture(t, {}, browser);
  const main = f.registrations.get('main');
  const baseProps = {
    ...main.definition.inject(),
    controllerSelection: { view: 'home', workspaceId: 'ws' },
    useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'ws', title: 'Lab Workspace' }] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    query: async (input) => homeSectionReply(englishHomeReply, input),
    renderSlot: () => null,
  };

  // Readiness view (no controller initialized yet)
  const mainTree = f.render(main.Component, baseProps);
  const homeEl = f.find(mainTree, (n) => n.type?.name === 'HomePanel');
  assert.ok(homeEl, 'HomePanel should render on Home tab');
  const sections = Object.fromEntries(
    ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'].map((section) => [
      section,
      { status: 'ready', entry: homeSectionReply(englishHomeReply, { action: 'home_section', section }) },
    ]),
  );
  const readinessTree = expandComponents(f, f.render(homeEl.type, {
    ...homeEl.props,
    sections,
    workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
    inspection: { kind: 'absent', codex: 'registered', delegation: 'available' },
    authStatus: 'unauthenticated',
  }, 'home-readiness'));
  const readinessCopy = assertNoUnintendedCjk(readinessTree, { label: 'HomePanel (readiness)' });
  for (const phrase of ['Start with a real research challenge', 'Run check', 'Environment check', 'DSH host compatibility', 'Codex / Subagents', 'Playground CLI (optional)', 'Account & credential alignment (optional)', 'Readiness check', 'Ongoing competitions', 'Latest challenges', 'Live activity', 'Saved challenges']) {
    assert.ok(readinessCopy.includes(phrase), `missing HomePanel phrase: ${phrase}`);
  }

  // Compact passing readiness rows render cleanly in English with zero unintended CJK leaks.
  const compactReadinessTree = expandComponents(f, f.render(homeEl.type, {
    ...homeEl.props,
    sections,
    workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
    inspection: { kind: 'absent', codex: 'registered', delegation: 'available' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: {
      hostVersion: '0.2.1-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.48',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: { status: 'aligned' },
      auth: { authenticated: true },
    },
    authStatus: 'authenticated',
    account: 'acct-1',
  }, 'home-readiness-compact'));
  const compactReadinessCopy = assertNoUnintendedCjk(compactReadinessTree, { label: 'HomePanel (compact readiness)' });
  for (const phrase of ['0.2.1-rc.5', 'Lab Workspace', '0.1.48', 'Signed in', 'Codex detected']) {
    assert.ok(compactReadinessCopy.includes(phrase), `missing compact readiness phrase: ${phrase}`);
  }

  // My work view (initialized controller + running task + all 4 health checks passing)
  const myWorkTree = expandComponents(f, f.render(homeEl.type, {
    ...homeEl.props,
    sections,
    workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: { hostVersion: '0.2.1-rc.5', hostCompatible: true, hostMinimum: '>=0.2.1-rc.5' },
    controllerId: 'ctrl-1',
    taskRows: [{ childId: 'child-1', state: 'running' }],
    authStatus: 'authenticated',
    account: 'acct-1',
  }, 'home-my-work'));
  const myWorkCopy = assertNoUnintendedCjk(myWorkTree, { label: 'HomePanel (my work)' });
  for (const phrase of ['Environment ready · 4/4', 'My work', 'Initialized', 'Dispatched tasks', 'Open controller', 'View submissions']) {
    assert.ok(myWorkCopy.includes(phrase), `missing HomePanel my-work phrase: ${phrase}`);
  }

  // My work with cli_check_unavailable and transport failure renders cleanly in English with zero CJK leaks.
  const driftUnverifiedTree = expandComponents(f, f.render(homeEl.type, {
    ...homeEl.props,
    sections,
    workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
    inspection: { kind: 'existing', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    credentialDrift: { status: 'cli_check_unavailable' },
    diagnosticsResult: {
      hostVersion: '0.2.1-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.48',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: { status: 'cli_check_unavailable' },
      auth: { authenticated: true },
    },
    controllerId: 'ctrl-1',
    taskRows: [{ childId: 'child-1', state: 'running' }],
    authStatus: 'authenticated',
    account: 'acct-1',
  }, 'home-my-work-unverified-drift'));
  const driftUnverifiedCopy = assertNoUnintendedCjk(driftUnverifiedTree, { label: 'HomePanel (cli_check_unavailable)' });
  assert.ok(driftUnverifiedCopy.includes('Environment check · 3/4 (advisory)'));
  assert.equal(driftUnverifiedCopy.includes('Environment ready · 4/4'), false);

  const transportFailedTree = expandComponents(f, f.render(homeEl.type, {
    ...homeEl.props,
    sections,
    workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
    inspection: { kind: 'absent', codex: 'registered' },
    cliResult: { status: 'runnable', version: '0.1.48' },
    credentialDrift: { status: 'aligned' },
    diagnosticsResult: {
      hostVersion: '0.2.1-rc.5',
      hostCompatible: true,
      hostMinimum: '>=0.2.1-rc.5',
      cliVersion: '0.1.48',
      cliStatus: 'runnable',
      hasDrift: true,
      credentialDrift: { status: 'aligned' },
      auth: { authenticated: true },
      checkFailed: true,
      checkError: 'transport_failed',
    },
    authStatus: 'authenticated',
    account: 'acct-1',
  }, 'home-readiness-transport-failed'));
  const transportFailedCopy = assertNoUnintendedCjk(transportFailedTree, { label: 'HomePanel (transport failure)' });
  assert.ok(transportFailedCopy.includes('Diagnostics request failed to reach the DSH host.'));
  assert.ok(transportFailedCopy.includes('Environment check · 4/4 (check failed)'));

  // Unknown/error auth and absent drift with runnable CLI render cleanly in English with zero CJK leaks.
  for (const [label, extraProps, expectedPhrase] of [
    ['HomePanel (unknown auth)', { authStatus: 'unknown' }, 'Playground sign-in status is unverified.'],
    ['HomePanel (error auth)', { authStatus: 'error' }, 'Check failed'],
    ['HomePanel (absent drift with runnable CLI)', {
      authStatus: 'authenticated',
      cliResult: { status: 'runnable', version: '0.1.48' },
      diagnosticsResult: {
        hostVersion: '0.2.1-rc.5',
        hostCompatible: true,
        hostMinimum: '>=0.2.1-rc.5',
        cliVersion: '0.1.48',
        cliStatus: 'runnable',
        hasDrift: true,
        credentialDrift: null,
        auth: { authenticated: true },
      },
    }, 'local CLI credential alignment has not been verified'],
  ]) {
    const tree = expandComponents(f, f.render(homeEl.type, {
      ...homeEl.props,
      sections,
      workspace: { workspaceId: 'ws', title: 'Lab Workspace' },
      inspection: { kind: 'absent', codex: 'registered' },
      ...extraProps,
    }, label));
    const copy = assertNoUnintendedCjk(tree, { label });
    assert.ok(copy.includes(expectedPhrase), `missing phrase "${expectedPhrase}" in ${label}`);
  }
});

test('CatalogPanel and ChallengeDetailDrawer render cleanly in English with zero unintended CJK leaks', async (t) => {
  fakeDocument(t);
  const competitionTableEn = [
    {
      id: 'bohr-product',
      kind: 'competition',
      nameZh: '玻尔产品周赛',
      name: 'Bohrium Product Weekly Contest',
      status: 'live',
      dateText: '2026.10.21 起',
      timeText: '2026.10.21 16:00 起',
      periods: [
        { slug: '1', labelZh: '第一期', status: 'ended', dateText: '2026.10.21 — 2026.11.03', count: 3, webUrl: 'https://play.bohrium.com/competition/bohr-product?period=1' },
        {
          slug: '2',
          labelZh: '第二期',
          status: 'live',
          dateText: '2026.11.04 — 2026.11.11',
          count: 4,
          groups: [
            { key: 'writing', labelZh: '学术写作', count: 2 },
            { key: 'bonus', labelZh: '附加题', count: 1 },
            { key: 'r2', labelZh: '第 2 轮', count: 1 },
          ],
          webUrl: 'https://play.bohrium.com/competition/bohr-product?period=2',
        },
      ],
      defaultPeriod: '2',
      webUrl: 'https://play.bohrium.com/competition/bohr-product',
    },
  ];
  const card = { id: 'c-optics', title: 'Synthetic Optics', titleZh: '合成光学赛题', discipline: 'physics', status: 'open', attempts: 12, webUrl: 'https://play.bohrium.com/challenge/c-optics' };
  const detail = challengeDetail({ id: card.id, title: card.title, titleZh: card.titleZh, webUrl: card.webUrl });

  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _method, { args: { input } }) => {
          if (input.action === 'catalog') {
            return {
              ok: true,
              value: {
                webBase: 'https://play.bohrium.com',
                competitions: { items: [] },
                competitionTable: competitionTableEn,
                disciplineFacets: { top: [{ key: 'physics', count: 4 }], otherKeys: ['chemistry'] },
                challenges: { items: [card], total: 1, hasMore: false },
              },
            };
          }
          if (input.action === 'challenge') return { ok: true, value: detail };
          return { ok: true, value: { ok: true, items: [] } };
        },
      },
    },
  }, englishBrowser('en'));

  const { catalog } = f.workbench('s1', true, { start: () => {} });
  await f.mount(catalog);
  // Select the competition so period chips and translated official group chips render too.
  const initialTree = f.render(catalog.type, catalog.props);
  const compBtn = f.find(initialTree, (n) => n.type === 'button' && n.props?.className === 'pg-catalog-competition' && text(n).includes('Bohrium Product Weekly Contest'));
  assert.ok(compBtn, 'competition button should render English name');
  compBtn.props.onClick();
  await settle();

  const catalogTree = expandComponents(f, f.render(catalog.type, catalog.props));
  const catalogCopy = assertNoUnintendedCjk(catalogTree, { label: 'CatalogPanel' });
  for (const phrase of ['All competitions', 'Bohrium Product Weekly Contest', 'Period 2', 'Academic Writing', 'Bonus', 'Round 2', 'Open only', 'Saved only', 'Refresh catalog', 'Synthetic Optics']) {
    assert.ok(catalogCopy.includes(phrase), `missing CatalogPanel phrase: ${phrase}`);
  }

  // Open ChallengeDetailDrawer and verify zero CJK leaks there too.
  const viewDetailBtn = buttonLabeled(f, f.render(catalog.type, catalog.props), 'View details');
  assert.ok(viewDetailBtn, 'Catalog card should have English View details button');
  viewDetailBtn.props.onClick();
  const drawerEl = f.find(f.render(catalog.type, catalog.props), (n) => n.type?.name === 'ChallengeDetailDrawer');
  assert.ok(drawerEl, 'ChallengeDetailDrawer should open');
  await f.mount(drawerEl);
  const drawerTree = expandComponents(f, f.render(drawerEl.type, drawerEl.props));
  const drawerCopy = assertNoUnintendedCjk(drawerTree, { label: 'ChallengeDetailDrawer' });
  for (const phrase of ['Synthetic Optics', 'Overview', 'Full statement', 'Resources', 'Close', 'Hand off to controller']) {
    assert.ok(drawerCopy.includes(phrase), `missing ChallengeDetailDrawer phrase: ${phrase}`);
  }
  const moreTrigger = f.find(drawerTree, (n) => n.type === 'button' && n.props?.['aria-label'] === 'More start options');
  assert.ok(moreTrigger, 'ChallengeDetailDrawer should render English secondary start menu trigger');
  moreTrigger.props.onClick();
  const drawerWithMenu = expandComponents(f, f.render(drawerEl.type, drawerEl.props));
  const drawerMenuCopy = assertNoUnintendedCjk(drawerWithMenu, { label: 'ChallengeDetailDrawer (more start options menu)' });
  for (const phrase of ['New standalone chat', 'Open an isolated chat without the controller']) {
    assert.ok(drawerMenuCopy.includes(phrase), `missing ChallengeDetailDrawer menu phrase: ${phrase}`);
  }

  // Also verify direct-handoff English drawer copy and the two-item secondary menu have zero CJK leaks.
  const directDrawerProps = {
    ...drawerEl.props,
    handoff: {
      ...drawerEl.props.handoff,
      direct: { workspaceId: 'ws-1', workspaceName: 'DSH-Test', workspacePath: '/ws/dsh-test', sessionId: 'ctrl-2', controllerIndex: 2, controllerCount: 2 },
    },
  };
  const directTree = expandComponents(f, f.render(drawerEl.type, directDrawerProps));
  const directCopy = assertNoUnintendedCjk(directTree, { label: 'ChallengeDetailDrawer (direct handoff)' });
  for (const phrase of ['Hand off to DSH-Test controller #2', 'Hand off to another workspace…', 'Choose or add another workspace controller', 'New standalone chat']) {
    assert.ok(directCopy.includes(phrase), `missing direct ChallengeDetailDrawer phrase: ${phrase}`);
  }
});

test('Starfield search suggestions, detail views and rail sorting render in English with zero CJK leaks', async (t) => {
  const f = await starfieldFixture(t, {
    browser: englishBrowser(),
    attempts: [
      { id: 1, challengeId: 'lit', challengeTitle: 'Spectra', challengeTitleZh: '光谱', score: 0, createdAt: '2026-12-25T00:00:00Z', scoringState: { scoreIsFinal: true } },
      { id: 2, challengeId: 'local', challengeTitle: 'Forecast', challengeTitleZh: '预测', createdAt: '2026-12-24T00:00:00Z' },
      { id: 3, challengeId: 'recent-3', challengeTitle: 'Optics', challengeTitleZh: '光学', score: 80, createdAt: '2026-12-23T00:00:00Z', scoringState: { scoreIsFinal: true } },
      { id: 4, challengeId: 'recent-4', challengeTitle: 'Catalysis', challengeTitleZh: '催化', score: 75, createdAt: '2026-12-22T00:00:00Z', scoringState: { scoreIsFinal: true } },
      { id: 5, challengeId: 'recent-5', challengeTitle: 'Polymer', challengeTitleZh: '高分子', score: 70, createdAt: '2026-12-21T00:00:00Z', scoringState: { scoreIsFinal: true } },
      { id: 6, challengeId: 'gap-1', challengeTitle: 'Lattice', challengeTitleZh: '晶格', score: 25, createdAt: '2026-12-10T00:00:00Z', scoringState: { scoreIsFinal: true } },
    ],
    periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['lit', 'local', 'recent-3', 'recent-4', 'recent-5', 'gap-1', 'new'] }],
    catalog: [{ id: 'new', title: 'Structure', titleZh: '结构' }],
    sota: { lit: 90, 'gap-1': 85 },
  });
  let tree = f.renderStarfield();
  f.find(tree, (n) => n.props?.role === 'combobox').props.onFocus();
  tree = f.renderStarfield();
  const quickCopy = assertNoUnintendedCjk(tree, { label: 'Starfield quick suggestions' });
  for (const label of ['Quick suggestions', 'Recently attempted', 'Farthest from top', '-60', '1 subs']) {
    assert.ok(quickCopy.includes(label), label);
  }
  const search = (value) => {
    f.find(tree, (n) => n.props?.role === 'combobox').props.onChange({ target: { value } });
    tree = f.renderStarfield();
    return assertNoUnintendedCjk(tree, { label: 'Starfield search' });
  };
  const labels = search('玻尔');
  for (const label of ['Find a challenge', 'Clear search', 'Matching challenges', 'Spectra', '0 / 90', 'Structure', 'Unlit',
    'Sort challenges', 'Recent', 'Score: high to low', 'Score: low to high', 'Farthest from top', 'Most submissions']) {
    assert.ok(labels.includes(label), label);
  }
  assert.match(search('no match'), /No matching challenges/);
  for (const [query, heading] of [['光谱', 'Challenge details'], ['结构', 'Unlit challenge']]) {
    search(query);
    f.find(tree, (n) => n.props?.role === 'option').props.onClick();
    tree = f.renderStarfield();
    assert.ok(assertNoUnintendedCjk(tree, { label: heading }).includes(heading));
  }
});

test('SettingsPage renders cleanly in English with only intentional language-picker autonym', async (t) => {
  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _method, { args: { input } }) => {
          if (input.action === 'auth') return { ok: true, value: { authenticated: false, webBase: 'https://play.bohrium.com' } };
          if (input.action === 'releases') return releaseReply(input, { sourceHint: '' });
          return { ok: true, value: { ok: true } };
        },
      },
    },
  }, englishBrowser('en'));

  const main = f.registrations.get('main');
  const props = {
    ...main.definition.inject(),
    controllerSelection: { view: 'settings' },
    useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    renderSlot: () => null,
  };
  const root = f.render(main.Component, props);
  const settingsEl = f.find(root, (n) => n.type?.name === 'SettingsPage');
  assert.ok(settingsEl && settingsEl.props.active, 'SettingsPage should be active');

  const settingsTree = expandComponents(f, f.render(settingsEl.type, {
    ...settingsEl.props,
    configuredBase: 'https://play.bohrium.com',
  }));
  // Only the Chinese language selector option ('中文') is intentionally CJK in English mode.
  const settingsCopy = assertNoUnintendedCjk(settingsTree, { allow: ['中文'], label: 'SettingsPage' });
  for (const phrase of [
    'Settings', 'Back to workbench', 'Account and token', 'Environment health & diagnostics',
    'Playground CLI', 'API address', 'Appearance and alerts', 'Interface language',
    'Interface theme', 'Version and updates', 'DSH host compatibility',
    'Codex / Subagents (optional)', 'Account & credential alignment', 'Copy diagnostics',
  ]) {
    assert.ok(settingsCopy.includes(phrase), `missing SettingsPage phrase: ${phrase}`);
  }
  const healthOrder = findAll(settingsTree, (node) => node.props?.className === 'pg-health-item').map((node) => node.props['data-check']);
  assert.deepEqual(healthOrder, ['host', 'cli', 'account', 'subagent']);
});

test('Authoring shared StarterDock and StarterPreview have English labels, editable prompts and feedback without CJK leaks', async (t) => {
  const f = await clientFixture(t, {}, englishBrowser());
  const content = f.registrations.get('playground.authoring.content');
  const dock = f.registrations.get('playground.controller.starters').Component;
  const preview = f.registrations.get('playground.controller.starter-preview').Component;
  const prompts = [];
  const scopeEl = f.render(content.Component, {
    sessionId: 'author', expectedId: 'author', startersEnabled: true,
    renderFactorySlot: () => null,
    initializeDraft(_id, prompt) { prompts.push(prompt); return 'blocked'; },
  });
  const provider = () => f.render(scopeEl.type, scopeEl.props);
  const renderDock = () => f.renderScoped(provider(), dock, { sessionId: 'author', input: {} });
  const renderPreview = () => f.renderScoped(provider(), preview, { sessionId: 'author' });
  const buttons = findAll(renderDock(), (node) => node.type === 'button' && node.props.className === 'pg-starter-button');
  assert.deepEqual(buttons.map(text), ['Author from a paper', 'Turn code or experiment into a task', 'Design a new task from an idea']);
  buttons[0].props.onPointerEnter({ pointerType: 'mouse' });
  assertNoUnintendedCjk(renderPreview(), { label: 'Authoring StarterPreview' });
  for (const button of buttons) button.props.onClick();
  assert.deepEqual(prompts, buttons.map((button) => button.props['aria-description']));
  assert.match(assertNoUnintendedCjk(renderDock(), { label: 'Authoring StarterDock' }), /composer is temporarily unavailable/);
});

test('AuthoringPanel renders cleanly in English with zero unintended CJK leaks', async (t) => {
  const facts = {
    status: 'ready',
    source: '/workspace/task',
    snapshotAt: '2026-11-29T01:00:00Z',
    preflight: {
      summary: { errors: 0, warnings: 1 },
      metadata: { title: 'Fixture task', profile: 'standard' },
      findings: [{ severity: 'warning', code: 'INSTRUCTION', path: 'instruction.md', message: 'A missing constraint.', fix: 'Describe the limit.' }],
    },
    archive: { sizeBytes: 3132, sha256: 'a'.repeat(64), counts: { agent: 2, runtime: 1, hidden: 2, unknown: 0 } },
  };
  const f = await clientFixture(t, {
    uiWorkspace: { pickDirectory: async () => '/workspace/task' },
    sessions: { retain: (sessionId) => ({ sessionId, ready: Promise.resolve(), release() {} }) },
    connection: { rpc: { call: async (_path, _method, { args: { input } }) => ({ ok: true,
      value: input.action === 'start' ? { status: 'started', sessionId: 'author' }
        : input.action === 'fixPreflight' ? { status: 'unavailable', error: 'chat_mismatch' } : facts }) } },
  }, englishBrowser('en'));

  const main = f.registrations.get('main');
  const injected = main.definition.inject();
  injected.authoringMemory.workspaceId = 'work';
  const props = {
    ...injected,
    controllerSelection: { view: 'author', workspaceId: 'work' },
    useControllerTarget: (select) => select(null),
    useSessions: (select) => select({ ids: [], byId: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [{ workspaceId: 'work', title: 'Workspace' }] }),
    SessionProvider: 'session-provider',
    renderSlot: (name, data) => ({ type: 'slot', props: { name, data } }),
  };
  const top = () => f.render(main.Component, props);
  const view = () => f.find(top(), (n) => n.type?.name === 'AuthoringPanel');
  const render = () => f.render(view().type, view().props);

  const empty = assertNoUnintendedCjk(render(), { label: 'AuthoringPanel empty' });
  assert.match(empty, /Authoring Studio/);
  assert.match(empty, /Start authoring chat/);
  assert.match(empty, /Inspect an existing Harbor directory/);
  await buttonLabeled(f, render(), '✦ Start authoring chat').props.onClick();
  const loading = assertNoUnintendedCjk(render(), { label: 'Authoring chat loading' });
  assert.match(loading, /Loading authoring chat/);
  const embedded = f.find(render(), (node) => node.props?.name === 'playground.authoring.session');
  assert.equal(embedded.props.data.expectedId, 'author');
  const session = f.registrations.get('playground.authoring.session');
  const invalid = f.render(session.Component, { ...embedded.props.data, sessionId: 'author',
    useSession: (select) => select({ openState: 'open' }), useConversation: (select) => select({}), useProjection: () => null });
  assert.match(assertNoUnintendedCjk(invalid, { label: 'Authoring chat unavailable' }), /Could not open/);
  const switcher = () => f.expand(render(), ['AuthoringSwitcher']);
  f.find(switcher(), (node) => node.props?.['aria-haspopup'] === 'menu').props.onClick();
  const menu = assertNoUnintendedCjk(switcher(), { label: 'Authoring chat switcher' });
  assert.match(menu, /New authoring chat/);
  assert.match(menu, /Workspace authoring chats/);
  assert.match(menu, /Draft/);
  await buttonLabeled(f, render(), 'Choose task directory').props.onClick();
  await buttonLabeled(f, render(), 'Run preflight').props.onClick();

  const panelTree = expandComponents(f, render());
  const copy = assertNoUnintendedCjk(panelTree, { label: 'AuthoringPanel' });
  for (const phrase of [
    'Authoring Studio',
    'Local preflight and package previews do not write to the platform.',
    'Task inspector', 'Ask AI to fix findings',
    'Pick & preflight', 'Review & fix', 'Package & upload',
    'Metadata', 'File preflight', 'Package preview', 'Warning',
    'Snapshot source', 'Agent-visible', 'Hidden grading', 'Package again', 'Fixture task',
  ]) {
    assert.ok(copy.includes(phrase), `missing AuthoringPanel phrase: ${phrase}`);
  }
  await buttonLabeled(f, panelTree, 'Ask AI to fix findings').props.onClick();
  assert.match(assertNoUnintendedCjk(render(), { label: 'AuthoringPanel error' }), /No fix request was sent/);
  f.unmount(view().type);
});

test('Authoring UploadPanel confirmation, retry notice, receipt, and errors render cleanly in English with zero CJK leaks', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sha256 = 'b'.repeat(64);
  const facts = {
    status: 'ready',
    uploadAvailable: true,
    source: '/workspace/task',
    snapshotAt: '2026-11-29T01:00:00Z',
    preflight: { summary: { errors: 0, warnings: 1 }, metadata: { title: 'Fixture task', profile: 'standard' }, findings: [] },
    archive: { sizeBytes: 1024, sha256, counts: { agent: 1, runtime: 1, hidden: 1, unknown: 0 } },
  };
  const packageFields = {
    accountName: 'Fixture author', site: 'https://site.invalid/api', endpoint: 'https://worker.invalid/api/task-packages',
    visibility: 'private', sha256, sizeBytes: 1024, idempotencyKey: 'task-package:en-fixture-key',
    maxSends: 3, timeout: 20 * 60 * 1000,
  };
  let confirmed = false;
  let checked = false;
  const f = await clientFixture(t, {
    uiWorkspace: { pickDirectory: async () => '/workspace/task' },
    connection: {
      rpc: {
        call: async (_route, _action, { args: { input } }) => {
          if (input.action === 'prepare') return { ok: true, value: facts };
          if (input.action === 'uploadStatus') {
            return {
              ok: true,
              value: {
                operations: [{
                  ...packageFields, id: 'op-1', attempt: 1, status: 'unknown',
                  startedAt: '2026-11-29T01:00:00Z', packageRetained: true,
                }],
              },
            };
          }
          if (input.action === 'confirm') {
            confirmed = true;
            return { ok: true, value: {
              ...packageFields, id: 'op-1', attempt: 2, status: 'received',
              startedAt: '2026-11-29T01:01:00Z', receipt: { challengeId: '42' },
            } };
          }
          if (input.action === 'refreshDetails') {
            if (checked) return { ok: true, value: { status: 'unavailable' } };
            checked = true;
            return { ok: true, value: {
              status: 'readable', challengeId: '42', reviewStatus: 'pending', visibility: 'private',
              challengeUrl: 'https://site.invalid/challenge/42',
            } };
          }
          if (input.action === 'plan') {
            if (confirmed) return { ok: true, value: { status: 'unavailable', error: 'upload_plan_failed' } };
            return {
              ok: true,
              value: {
                status: 'confirm_upload', confirmationId: 'c-1', canUpload: true,
                ...packageFields,
                retryOf: { attempt: 1, status: 'unknown' },
              },
            };
          }
          return { ok: true, value: { status: 'cancelled' } };
        },
      },
    },
  }, englishBrowser('en'));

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
  const auth = f.find(top(), (n) => n.type?.name === 'AuthStatusPanel' && n.props.onStatusChange);
  auth.props.onStatusChange('authenticated', { id: 17, name: 'Fixture author' }, 'https://site.invalid/api');

  const view = () => f.find(top(), (n) => n.type?.name === 'AuthoringPanel');
  const render = () => f.render(view().type, view().props);
  await buttonLabeled(f, render(), 'Choose task directory').props.onClick();
  await buttonLabeled(f, render(), 'Run preflight').props.onClick();

  const uploadEl = f.find(render(), (n) => n.type?.name === 'UploadPanel');
  t.after(() => f.unmount(uploadEl.type));
  await f.mount(uploadEl);
  await buttonLabeled(f, f.render(uploadEl.type, uploadEl.props), 'Review upload').props.onClick();
  const uploadTree = expandComponents(f, f.render(uploadEl.type, uploadEl.props));
  const copy = assertNoUnintendedCjk(uploadTree, { label: 'Authoring UploadPanel' });
  for (const phrase of [
    'Upload to Playground', 'Confirm upload', 'Idempotency key',
    'This retry reuses the recorded idempotency key so Playground deduplicates safely.',
    'Upload history', 'Upload result unconfirmed', 'Retry with same key',
  ]) {
    assert.ok(copy.includes(phrase), `missing UploadPanel phrase: ${phrase}`);
  }
  const panel = () => f.render(uploadEl.type, uploadEl.props);
  await buttonLabeled(f, panel(), 'Confirm upload').props.onClick();
  const received = f.find(panel(), (n) => n.type?.name === 'Receipt' && n.props.operation.status === 'received');
  const receipt = () => f.render(received.type, received.props);
  await buttonLabeled(f, receipt(), 'Check challenge details').props.onClick();
  const details = assertNoUnintendedCjk(receipt(), { label: 'Received upload' });
  for (const phrase of ['Challenge ID', 'Review status', 'Pending', 'Platform visibility', 'Private']) {
    assert.ok(details.includes(phrase), phrase);
  }
  await buttonLabeled(f, receipt(), 'Check challenge details').props.onClick();
  assert.match(assertNoUnintendedCjk(receipt(), { label: 'Unavailable details' }), /could not be verified/);
  await buttonLabeled(f, panel(), 'Review upload').props.onClick();
  assert.match(assertNoUnintendedCjk(panel(), { label: 'Plan failure' }), /Could not prepare confirmation/);
});

test('TaskDetailDrawer renders cleanly in English with zero unintended CJK leaks', async (t) => {
  const receipt = confirmedReceipt(42, '2026-11-26T16:00:00Z', {
    status: 'scored',
    score: 88.5,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88.5 },
  });
  const state = withReceipt({
    task: { challengeId: 'fixture', title: 'Fixture Challenge', mode: 'participate', baseUrl: 'https://example.test/api' },
    prepared: null,
    receipt: null,
    attemptIds: [42],
  }, receipt);

  const f = await localizedFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _endpoint, { args: { input } }) => {
          if (input.action === 'my_attempts') {
            return {
              ok: true,
              value: {
                ok: true,
                items: attemptsPage([{ id: 42, challenge_id: 'fixture', status: 'scored', scoring_state: 'final', score: 88.5, created_at: '2026-11-26T16:00:00Z' }]),
                nextCursor: null,
                submissionCounts: { scope: 'current_account', total: 1, counted: 1, todayTotal: 1, todayCounted: 1 },
              },
            };
          }
          return { ok: true, value: { id: 42, challengeId: 'fixture', status: 'scored', score: 88.5, scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88.5 } } };
        },
      },
    },
  }, englishBrowser('en'));

  const lib = f.registrations.get('playground.library');
  const session = { id: 's1', displayTitle: 'Playground · Fixture Challenge', retainedBy: { mainView: 1 }, projectionValues: { playgroundTask: state } };
  const props = {
    ...lib.definition.inject(),
    t: f.en,
    account: 'test-user',
    useSessions: (select) => select({
      ids: ['s1'],
      byId: { s1: session },
      projectionsBySession: { s1: { state: 'ready', values: session.projectionValues } },
    }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: [] }),
    useSessionAccess: () => true,
    refreshProjections: async () => {},
  };

  const row = f.find(f.render(lib.Component, props), (n) => n.type?.name === 'TaskSummaryRow');
  f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const drawerEl = f.find(f.render(lib.Component, props), (n) => n.type?.name === 'TaskDetailDrawer');
  assert.ok(drawerEl, 'TaskDetailDrawer should open');

  const drawerShallow = f.render(drawerEl.type, drawerEl.props);
  const historyEl = f.find(drawerShallow, (n) => n.type?.name === 'AttemptHistory');
  assert.ok(historyEl, 'TaskDetailDrawer should include AttemptHistory');
  await f.mount(historyEl);

  const drawerTree = expandComponents(f, f.render(drawerEl.type, drawerEl.props));
  const copy = assertNoUnintendedCjk(drawerTree, { label: 'TaskDetailDrawer' });
  for (const phrase of ['Fixture Challenge', 'Submission history', 'Final score', '88.5', 'Close']) {
    assert.ok(copy.includes(phrase), `missing TaskDetailDrawer phrase: ${phrase}`);
  }
});

test('DSH Chinese host + plugin English override keeps workbench, settings, task drawer, and tool card in English', async (t) => {
  const locale = fakeLocale('zh-CN');
  const messages = {};
  const f = await clientFixture(t, {
    locale: {
      ...locale,
      register: (_name, value) => Object.assign(messages, value),
    },
    connection: {
      rpc: {
        call: async (_route, _endpoint, { args: { input } }) => {
          if (input.action === 'auth') return { ok: true, value: { authenticated: false } };
          if (input.action === 'releases') return releaseReply(input, { sourceHint: '' });
          if (input.action === 'my_attempts') {
            return {
              ok: true,
              value: {
                ok: true,
                items: attemptsPage([{ id: 7, challenge_id: 'fixture', status: 'scored', scoring_state: 'final', score: 91, created_at: '2026-11-26T16:00:00Z' }]),
                nextCursor: null,
              },
            };
          }
          return { ok: true, value: { ok: true } };
        },
      },
    },
  }, englishBrowser('en'));
  f.installEffects();
  const hostZh = (key) => messages.zh?.[key] ?? key;

  // 1. ControllerPanel tabs + header + SettingsPage under Chinese DSH host + English plugin override.
  const main = f.registrations.get('main');
  const mainProps = {
    ...main.definition.inject(),
    t: hostZh,
    controllerSelection: { view: 'settings' },
    useControllerTarget: (select) => select(null),
    useWorkspaces: (select) => select({ phase: 'ready', items: [] }),
    useSessions: (select) => select({ ids: [], byId: {} }),
    renderSlot: () => null,
  };
  const mainTree = f.render(main.Component, mainProps);
  const tabLabels = findAll(mainTree, (n) => n.props?.role === 'tab').map(text);
  assert.deepEqual(tabLabels, ['Home', 'Controller', 'Challenges', 'Submissions', 'Author Beta']);
  assertNoUnintendedCjk(expandComponents(f, mainTree), { allow: ['中文'], label: 'ControllerPanel (DSH zh + plugin en)' });

  // 2. PlaygroundWorkbench + TaskDetailDrawer receiving hostZh translator `t: hostZh`.
  const receipt = confirmedReceipt(7, '2026-11-26T16:00:00Z', {
    status: 'scored',
    score: 91,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 91 },
  });
  const state = withReceipt({
    task: { challengeId: 'fixture', title: 'Override Challenge', mode: 'participate', baseUrl: 'https://example.test/api' },
    prepared: null,
    receipt: null,
    attemptIds: [7],
  }, receipt);
  const lib = f.registrations.get('playground.library');
  const session = { id: 's1', displayTitle: 'Playground · Override Challenge', retainedBy: { mainView: 1 }, projectionValues: { playgroundTask: state } };
  const libProps = {
    ...lib.definition.inject(),
    t: hostZh,
    section: 'overview',
    libraryOnly: true,
    useSessions: (select) => select({
      ids: ['s1'],
      byId: { s1: session },
      projectionsBySession: { s1: { state: 'ready', values: session.projectionValues } },
    }),
    useSessionAccess: () => true,
    refreshProjections: async () => {},
  };
  const row = f.find(f.render(lib.Component, libProps), (n) => n.type?.name === 'TaskSummaryRow');
  const rowTree = expandComponents(f, row);
  const rowCopy = assertNoUnintendedCjk(rowTree, { label: 'TaskSummaryRow (DSH zh + plugin en)' });
  assert.ok(rowCopy.includes('Final') || rowCopy.includes('91 pts'), 'TaskSummaryRow should use English override despite Chinese host t');

  // Open TaskDetailDrawer + AttemptHistory under hostZh to verify drawer also respects plugin en override.
  f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const drawerEl = f.find(f.render(lib.Component, libProps), (n) => n.type?.name === 'TaskDetailDrawer');
  assert.ok(drawerEl, 'TaskDetailDrawer should open under hostZh');
  const historyEl = f.find(f.render(drawerEl.type, drawerEl.props), (n) => n.type?.name === 'AttemptHistory');
  await f.mount(historyEl);
  const drawerCopy = assertNoUnintendedCjk(expandComponents(f, f.render(drawerEl.type, drawerEl.props)), {
    label: 'TaskDetailDrawer (DSH zh + plugin en)',
  });
  assert.ok(drawerCopy.includes('Submission history') && drawerCopy.includes('Final score'), 'TaskDetailDrawer should use English override despite Chinese host t');

  // 3. PlaygroundToolCard receiving hostZh translator `t: hostZh`.
  const tool = f.registrations.get('playground_get_attempt');
  const toolTree = expandComponents(f, f.render(tool.Component, {
    ...tool.definition.inject(),
    t: hostZh,
    phase: 'result',
    toolName: 'playground_get_attempt',
    block: {
      meta: {
        playground: {
          ok: true,
          attemptId: 7,
          status: 'scored',
          scoringState: { state: 'final', scoreIsFinal: true, displayScore: 91 },
        },
      },
      content: [],
    },
  }));
  const toolCopy = assertNoUnintendedCjk(toolTree, { label: 'PlaygroundToolCard (DSH zh + plugin en)' });
  assert.ok(toolCopy.includes('Evaluation results'), 'Tool card should show English title under plugin en override');
  assert.ok(toolCopy.includes('Final score'), 'Tool card should show English score label under plugin en override');
});

test('[081] unstarted and closed challenge notices and submission confirmation render in English with zero CJK leaks', async (t) => {
  fakeDocument(t);
  const cards = [
    { id: 'c-future', title: 'Future Optics', titleZh: '未来光学', status: 'open', startsAt: '2099-05-01T04:00:00Z', webUrl: 'https://play.bohrium.com/challenge/c-future' },
    { id: 'c-past', title: 'Past Optics', titleZh: '过往光学', status: 'open', deadline: '2020-06-15T12:00:00Z', webUrl: 'https://play.bohrium.com/challenge/c-past' },
  ];
  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _method, { args: { input } }) => {
          if (input.action === 'catalog') {
            return { ok: true, value: { webBase: 'https://play.bohrium.com', competitions: { items: [] }, competitionTable: [], challenges: { items: cards, total: 2, hasMore: false } } };
          }
          if (input.action === 'challenge') {
            const picked = cards.find((item) => item.id === input.challengeId) || cards[0];
            return { ok: true, value: challengeDetail(picked) };
          }
          return { ok: true, value: { ok: true, items: [] } };
        },
      },
    },
  }, englishBrowser('en'));

  const { catalog } = f.workbench('s1', true, { start: () => {} });
  await f.mount(catalog);
  const catalogTree = expandComponents(f, f.render(catalog.type, catalog.props));
  const catalogCopy = assertNoUnintendedCjk(catalogTree, { label: 'CatalogPanel (unstarted/closed)' });
  assert.ok(catalogCopy.includes('Not started yet') && catalogCopy.includes('Closed'));

  const detailButtons = findAll(f.render(catalog.type, catalog.props), (node) => node.type === 'button' && text(node) === 'View details');
  for (const [index, phrase] of [[0, 'This challenge has not started yet'], [1, 'This challenge is closed']]) {
    detailButtons[index].props.onClick();
    const drawerEl = f.find(f.render(catalog.type, catalog.props), (n) => n.type?.name === 'ChallengeDetailDrawer');
    await f.mount(drawerEl);
    const drawerCopy = assertNoUnintendedCjk(expandComponents(f, f.render(drawerEl.type, drawerEl.props)), {
      label: `ChallengeDetailDrawer (lifecycle #${index})`,
    });
    assert.ok(drawerCopy.includes(phrase), `missing drawer phrase: ${phrase}`);
  }

  // Non-inline TaskWorkflow confirmation card in English (including Host announcement translation).
  const state = {
    task: { challengeId: 'c-past', title: 'Past Optics', mode: 'participate', baseUrl: 'https://play.bohrium.com/api' },
    submission: {
      expectedAccount: { id: 'acct-1' },
      requestId: 'req-past',
      status: 'awaiting_user',
      challengeState: 'closed',
      challengeEndsAt: '2020-06-15T12:00:00Z',
      policy: {
        askFirst: true,
        challengeState: 'closed',
        reasons: ['challenge_closed'],
        announcement: '将以本人账号向「Past Optics」（c-past）新建提交（今天已提交 0 次，占名额 0 次；题面没有写次数限制；赛题已截止或已关闭）',
      },
      message: '该赛题已截止或已关闭，请在工作台确认后继续。尚未派发给 Agent。',
    },
  };
  const lib = f.registrations.get('playground.library');
  const session = { id: 's1', displayTitle: 'Playground · Past Optics', retainedBy: { mainView: 1 }, projectionValues: { playgroundTask: state } };
  const libProps = {
    ...lib.definition.inject(),
    account: 'acct-1',
    platformBase: 'https://play.bohrium.com/api',
    useSessions: (select) => select({
      ids: ['s1'],
      byId: { s1: session },
      projectionsBySession: { s1: { state: 'ready', values: session.projectionValues } },
    }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: [] }),
    useSessionAccess: () => true,
    refreshProjections: async () => {},
  };
  const row = f.find(f.render(lib.Component, libProps), (n) => n.type?.name === 'TaskSummaryRow');
  f.find(f.render(row.type, row.props), (n) => n.props?.className === 'pg-task-row-select').props.onClick();
  const taskDrawerEl = f.find(f.render(lib.Component, libProps), (n) => n.type?.name === 'TaskDetailDrawer');
  const taskDrawerCopy = assertNoUnintendedCjk(expandComponents(f, f.render(taskDrawerEl.type, taskDrawerEl.props)), {
    label: 'TaskDetailDrawer (closed confirmation)',
  });
  assert.ok(taskDrawerCopy.includes('challenge is closed or past its deadline'));
  assert.ok(taskDrawerCopy.includes('Confirm submission anyway (closed)'));
});

test('[G2] Scorecard next-round optimization card and historical validation disclosure render cleanly in English with zero CJK leaks', async (t) => {
  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, _method, { args: { input } }) => {
          if (input.action === 'challenge_leaderboard') {
            return { ok: true, value: { ok: true, challengeId: 'c-opt', baseUrl: 'https://play.bohrium.com', sampleCount: 4, topScore: 92 } };
          }
          if (input.action === 'attempt') {
            return {
              ok: true,
              value: {
                id: 31,
                challengeId: 'c-opt',
                challengeTitle: 'Optics Benchmark',
                challengeTitleZh: '光学基准',
                status: 'scored',
                score: 74,
                scoringState: { state: 'final', scoreIsFinal: true, displayScore: 74, scoreMax: 100 },
                scorecard: JSON.stringify({ dimensions: { accuracy: 0.5, packaging: 1 } }),
                scoringDetails: { summary: 'Missing edge check at /Users/alice/private/eval.py' },
              },
            };
          }
          return { ok: true, value: { ok: true, items: [] } };
        },
      },
    },
  }, englishBrowser('en'));
  const lib = f.registrations.get('playground.library');
  const attempt = {
    id: 31,
    challengeId: 'c-opt',
    challengeTitle: 'Optics Benchmark',
    challengeTitleZh: '光学基准',
    baseUrl: 'https://play.bohrium.com',
    status: 'scored',
    score: 74,
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 74, scoreMax: 100 },
    createdAt: '2026-12-20T00:00:00Z',
  };
  const page = f.find(f.render(lib.Component, {
    ...lib.definition.inject(),
    section: 'submissions',
    active: true,
    account: 'acct-1',
    authStatus: 'authenticated',
    platformBase: 'https://play.bohrium.com',
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: [] }),
    useSessionAccess: () => true,
    refreshProjections: async () => {},
    handoff: { direct: { workspaceId: 'ws', workspaceName: 'Lab', sessionId: 'ctrl-1', controllerCount: 1 }, start: () => {} },
    onAnalyzeScore: () => {},
    validationFlow: {
      scope: {},
      enabled: true,
      platformBase: 'https://play.bohrium.com',
      entries: [{
        id: 'legacy-1',
        attemptId: 31,
        challengeId: 'c-opt',
        status: 'completed',
        taskLabel: 'Old task',
        plan: { summary: 'Verify sample', steps: ['Run script'] },
        result: { summary: 'Verified sample', changes: [], outcome: 'Passed' },
      }],
    },
  }), (node) => node.type?.name === 'SubmitPage');
  const scoresEl = f.find(f.render(page.type, page.props), (node) => node.type?.name === 'ScoringPane');
  const paneTree = f.render(scoresEl.type, { ...scoresEl.props, direct: true, history: { items: [attempt] } });
  assertNoUnintendedCjk(expandComponents(f, paneTree), { label: 'ScoringPane (ScoreTrail + Scheme B drawer)' });
  const scorecardEl = f.find(paneTree, (node) => node.type?.name === 'Scorecard');
  const mounted = await f.mount(scorecardEl);
  const fullTree = expandComponents(f, mounted);
  const copy = assertNoUnintendedCjk(fullTree, { label: 'Scorecard (G2 optimization + legacy disclosure)' });
  for (const phrase of [
    'Next-round optimization',
    'Dispatch to controller',
    'Prefill draft',
    'Historical validation record',
    'Never auto-submits',
  ]) {
    assert.ok(copy.includes(phrase), `missing Scorecard phrase: ${phrase}`);
  }
});

test('Starfield ShareCardModal renders cleanly in English with zero CJK leaks', async (t) => {
  const f = await starfieldFixture(t, {
    browser: englishBrowser(),
    attempts: [
      { id: 77, challengeId: 'lit', challengeTitle: 'Spectra Benchmark', challengeTitleZh: '光谱基准', score: 88, createdAt: '2026-12-25T00:00:00Z', scoringState: { scoreIsFinal: true, displayScore: 88, scoreMax: 100 } },
    ],
    periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['lit'] }],
    sota: { lit: 95 },
  });
  let tree = f.renderStarfield();
  f.find(tree, (n) => n.props?.['data-challenge-id'] === 'lit' && n.props?.className === 'pg-star-group').props.onClick();
  tree = f.renderStarfield();
  const shareBtn = f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge');
  assert.ok(shareBtn, 'Starfield rail renders English Share result button');
  assert.equal(text(shareBtn), 'Share result');
  shareBtn.props.onClick();
  tree = f.renderStarfield();
  const modalEl = f.component(tree, 'ShareCardModal');
  assert.ok(modalEl);
  const modalTree = expandComponents(f, f.render(modalEl.type, modalEl.props));
  const copy = assertNoUnintendedCjk(modalTree, { label: 'ShareCardModal' });
  for (const phrase of ['Share result', 'Light', 'Dark', 'Copy image', 'Download PNG', 'Copy text summary', 'Redacted automatically']) {
    assert.ok(copy.includes(phrase), `missing ShareCardModal English phrase: ${phrase}`);
  }

  // Verify rendered poster canvas strings for both complete and partial history in English have zero CJK leaks.
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { lang: 'en-US', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
      body: { hasAttribute: () => false, getAttribute: () => null, appendChild() {}, removeChild() {} },
      createElement(tag) {
        if (tag === 'canvas') {
          const ctx = {
            font: '12px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt',
            textAlign: 'left', textBaseline: 'top',
            save() {}, restore() {}, translate() {}, setTransform() {}, scale() {}, clip() {}, setLineDash() {},
            createRadialGradient() { return { addColorStop() {} }; },
            createLinearGradient() { return { addColorStop() {} }; },
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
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

  drawnTexts = [];
  modalEl.props.renderCanvas({ theme: 'dark' });
  const completeCanvasCopy = drawnTexts.join('\n');
  assert.match(completeCanvasCopy, /First verified score/);
  assert.doesNotMatch(completeCanvasCopy, CJK_LEAK_RE, 'complete English Starfield poster has zero CJK leaks');

  const partialAttempt = {
    id: 78,
    challengeId: 'lit-partial',
    challengeTitle: 'Spectra Partial',
    challengeTitleZh: '光谱分页',
    baseUrl: railBase,
    score: 88,
    createdAt: '2026-12-25T00:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88, scoreMax: 100 },
  };
  const partialFixture = await submitFixture(t, {
    account: 'acct-i18n-partial',
    platformBase: railBase,
    browser: englishBrowser('en'),
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') {
        return {
          ok: true,
          memberships: {
            'bohr-product': { periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['lit-partial'] }] },
          },
        };
      }
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl: railBase,
          items: [partialAttempt],
          attemptEvidence: [partialAttempt],
          nextCursor: 'page-2',
        };
      }
      if (input.action === 'challenge_leaderboard') return { ok: true, sota: { score: 95 } };
      if (input.action === 'attempt') return partialAttempt;
      return { ok: true };
    },
  });
  partialFixture.find(partialFixture.renderElement(partialFixture.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const partialView = partialFixture.component(partialFixture.renderElement(partialFixture.page), 'StarfieldView');
  const partialMounted = renderWithEffects(partialFixture, partialView, (node) => partialFixture.expand(
    partialFixture.renderElement(node, { workspaceTasks: [] }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'i18n-partial-starfield',
  ));
  t.after(() => partialMounted.unmount());
  partialMounted.update();
  await settle();
  partialMounted.update();
  await settle();
  let pTree = partialMounted.update();
  partialFixture.find(pTree, (n) => n.props?.['data-challenge-id'] === 'lit-partial' && n.props?.className === 'pg-star-group').props.onClick();
  pTree = partialMounted.update();
  partialFixture.find(pTree, (n) => n.props?.['data-action'] === 'share-challenge').props.onClick();
  pTree = partialMounted.update();
  const partialModalEl = partialFixture.component(pTree, 'ShareCardModal');
  assert.ok(partialModalEl);
  drawnTexts = [];
  partialModalEl.props.renderCanvas({ theme: 'dark' });
  const partialCanvasCopy = drawnTexts.join('\n');
  assert.match(partialCanvasCopy, /Earliest loaded score/);
  assert.doesNotMatch(partialCanvasCopy, /First verified score/);
  assert.doesNotMatch(partialCanvasCopy, CJK_LEAK_RE, 'partial English Starfield poster has zero CJK leaks');

  // Also verify multi-point partial Starfield history in English avoids absolute R1 / rounds wording and has zero CJK leaks.
  const partialMultiAttempts = [
    {
      id: 79,
      challengeId: 'lit-partial-multi',
      challengeTitle: 'Spectra Multi Partial',
      challengeTitleZh: '光谱多轮分页',
      baseUrl: railBase,
      score: 78,
      createdAt: '2026-12-23T00:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 78, scoreMax: 100 },
    },
    {
      id: 80,
      challengeId: 'lit-partial-multi',
      challengeTitle: 'Spectra Multi Partial',
      challengeTitleZh: '光谱多轮分页',
      baseUrl: railBase,
      score: 88,
      createdAt: '2026-12-25T00:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88, scoreMax: 100 },
    },
  ];
  const partialMultiFixture = await submitFixture(t, {
    account: 'acct-i18n-partial-multi',
    platformBase: railBase,
    browser: englishBrowser('en'),
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') {
        return {
          ok: true,
          memberships: {
            'bohr-product': { periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['lit-partial-multi'] }] },
          },
        };
      }
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl: railBase,
          items: partialMultiAttempts,
          attemptEvidence: partialMultiAttempts,
          partial: { reasons: ['history_incomplete'] },
        };
      }
      if (input.action === 'challenge_leaderboard') return { ok: true, sota: { score: 95 } };
      if (input.action === 'attempt') return partialMultiAttempts[1];
      return { ok: true };
    },
  });
  partialMultiFixture.find(partialMultiFixture.renderElement(partialMultiFixture.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const partialMultiView = partialMultiFixture.component(partialMultiFixture.renderElement(partialMultiFixture.page), 'StarfieldView');
  const partialMultiMounted = renderWithEffects(partialMultiFixture, partialMultiView, (node) => partialMultiFixture.expand(
    partialMultiFixture.renderElement(node, { workspaceTasks: [] }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'i18n-partial-multi-starfield',
  ));
  t.after(() => partialMultiMounted.unmount());
  partialMultiMounted.update();
  await settle();
  partialMultiMounted.update();
  await settle();
  let pmTree = partialMultiMounted.update();
  partialMultiFixture.find(pmTree, (n) => n.props?.['data-challenge-id'] === 'lit-partial-multi' && n.props?.className === 'pg-star-group').props.onClick();
  pmTree = partialMultiMounted.update();
  partialMultiFixture.find(pmTree, (n) => n.props?.['data-action'] === 'share-challenge').props.onClick();
  pmTree = partialMultiMounted.update();
  const partialMultiModalEl = partialMultiFixture.component(pmTree, 'ShareCardModal');
  assert.ok(partialMultiModalEl);
  drawnTexts = [];
  partialMultiModalEl.props.renderCanvas({ theme: 'dark' });
  const partialMultiCopy = drawnTexts.join('\n');
  assert.match(partialMultiCopy, /2 loaded · \+10/);
  assert.doesNotMatch(partialMultiCopy, /\b(?:R1|rounds)\b/);
  assert.doesNotMatch(partialMultiCopy, CJK_LEAK_RE, 'partial multi-point English Starfield poster has zero CJK leaks');
});

test('[S1] ScoringPane active attention, superseded badges, tooltip, and By-Submission view render cleanly in English with zero CJK leaks', async (t) => {
  const f = await clientFixture(t, {}, englishBrowser('en'));
  const lib = f.registrations.get('playground.library');
  const baseUrl = 'https://play.bohrium.com';
  const items = [
    {
      id: 404,
      challengeId: 'ch-active',
      challengeTitle: 'Active Optics',
      challengeTitleZh: '活跃光学',
      baseUrl,
      createdAt: '2026-12-20T04:00:00Z',
      status: 'draft',
      submissionState: 'created',
    },
    {
      id: 403,
      challengeId: 'ch-active',
      challengeTitle: 'Active Optics',
      challengeTitleZh: '活跃光学',
      baseUrl,
      createdAt: '2026-12-20T03:00:00Z',
      status: 'failed',
      bundleNotReceived: true,
    },
    {
      id: 402,
      challengeId: 'ch-superseded',
      challengeTitle: 'Resolved Spectra',
      challengeTitleZh: '已解决光谱',
      baseUrl,
      createdAt: '2026-12-20T02:00:00Z',
      status: 'final',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88, scoreMax: 100 },
    },
    {
      id: 401,
      challengeId: 'ch-superseded',
      challengeTitle: 'Resolved Spectra',
      challengeTitleZh: '已解决光谱',
      baseUrl,
      createdAt: '2026-12-20T01:00:00Z',
      status: 'failed',
      bundleNotReceived: true,
    },
  ];
  const page = f.find(f.render(lib.Component, {
    ...lib.definition.inject(),
    section: 'submissions',
    active: true,
    account: 'acct-1',
    authStatus: 'authenticated',
    platformBase: baseUrl,
    useSessions: (select) => select({ ids: [], byId: {}, projectionsBySession: {} }),
    useWorkspaces: (select) => select({ phase: 'ready', items: [], archivedSessionIds: [] }),
    useSessionAccess: () => true,
    refreshProjections: async () => {},
  }), (node) => node.type?.name === 'SubmitPage');
  const scoresEl = f.find(f.render(page.type, page.props), (node) => node.type?.name === 'ScoringPane');

  // By-Challenge view focusing ch-superseded so #401 superseded row and ch-active 2 need attention badge both render.
  const byChallenge = f.render(scoresEl.type, { ...scoresEl.props, picked: items[2], history: { items } });
  const challengeCopy = assertNoUnintendedCjk(expandComponents(f, byChallenge), { label: 'ScoringPane S1 By-Challenge (en)' });
  for (const phrase of ['Needs attention', '2 need attention', 'Superseded', 'Bundle missing. Submit again.']) {
    assert.ok(challengeCopy.includes(phrase), `missing S1 By-Challenge English phrase: ${phrase}`);
  }
  const totals = f.find(byChallenge, (n) => n.props?.className === 'pg-submit-totals');
  const hint = findAll(totals, (n) => n.props?.['data-hint']).at(-1)?.props['data-hint'] || '';
  assert.match(hint, /Counts active anomalous submissions/);
  assert.doesNotMatch(hint, /even after a later submission scores/);

  // Switch to By-Submission view and verify #401 superseded badge + note in English with zero CJK leaks.
  buttonLabeled(f, byChallenge, 'By submission').props.onClick();
  const bySubmission = f.render(scoresEl.type, { ...scoresEl.props, picked: items[3], history: { items } });
  const subCopy = assertNoUnintendedCjk(expandComponents(f, bySubmission), { label: 'ScoringPane S1 By-Submission (en)' });
  for (const phrase of ['Superseded', 'Bundle missing. Submit again.', 'Created. Upload unconfirmed.']) {
    assert.ok(subCopy.includes(phrase), `missing S1 By-Submission English phrase: ${phrase}`);
  }

  // Filtered empty states in English (both generic status filter and zero-attention status filter) have zero CJK leaks.
  const emptyFiltered = f.render(scoresEl.type, { ...scoresEl.props, status: 'evaluating', history: { items } });
  const filteredEmptyCopy = assertNoUnintendedCjk(expandComponents(f, emptyFiltered), { label: 'ScoringPane filtered empty state (en)' });
  for (const phrase of ['No matching submissions', 'Reset filters']) {
    assert.ok(filteredEmptyCopy.includes(phrase), `missing filtered empty English phrase: ${phrase}`);
  }

  const resolvedOnly = [items[2], items[3]];
  const emptyAttention = f.render(scoresEl.type, { ...scoresEl.props, status: 'attention', history: { items: resolvedOnly } });
  const attentionEmptyCopy = assertNoUnintendedCjk(expandComponents(f, emptyAttention), { label: 'ScoringPane attention empty state (en)' });
  for (const phrase of ['No submissions need attention', 'Reset filters']) {
    assert.ok(attentionEmptyCopy.includes(phrase), `missing attention empty English phrase: ${phrase}`);
  }
});

test('[dual-share] SubmitPage challenge-best and Round-1 per-submission posters render cleanly in English with zero CJK leaks', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      activeElement: null,
      documentElement: { lang: 'en-US', className: '', hasAttribute: () => false, getAttribute: () => null, style: {} },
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
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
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

  const rounds = [
    { id: 185540, challengeId: 'quantum-array', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-28T04:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.46, scoreMax: 100 } },
    { id: 185535, challengeId: 'quantum-array', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-27T12:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 59.84, scoreMax: 100 } },
    { id: 185520, challengeId: 'quantum-array', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-27T04:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 } },
    { id: 183249, challengeId: 'quantum-array', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-26T04:00:00Z', status: 'final', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 56.76, scoreMax: 100 } },
  ];
  const f = await submitFixture(t, {
    browser: englishBrowser('en'),
    query: async (input) => {
      if (input.action === 'my_attempts') return { ok: true, items: rounds, nextCursor: null };
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, topScore: 66.43, sampleCount: 12 };
      if (input.action === 'attempt') return rounds.find((item) => item.id === input.attemptId) || rounds[0];
      return { ok: true };
    },
  });
  const page = renderWithEffects(f, f.page);
  t.after(() => page.unmount());
  f.btn(page.update(), 'Submissions and scores').props.onClick();
  page.update();
  await settle();

  const paneView = renderWithEffects(f, f.component(page.update(), 'ScoringPane'));
  t.after(() => paneView.unmount());
  paneView.update();
  await settle();
  let paneTree = paneView.update();

  // 1. Challenge-level share button renders in English and produces zero-CJK complete poster.
  const challengeShareBtn = f.find(paneTree, (n) => n.props?.['data-action'] === 'challenge-share');
  assert.ok(challengeShareBtn);
  assert.equal(text(challengeShareBtn).trim(), 'Share best result');
  challengeShareBtn.props.onClick();
  paneTree = paneView.update();
  let modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  drawnTexts = [];
  modal.props.renderCanvas({ theme: 'light' });
  const bestCopy = drawnTexts.join('\n');
  assert.match(bestCopy, /BEST VERIFIED SCORE/);
  assert.match(bestCopy, /ITERATION TRAJECTORY VS SOTA HORIZON/);
  assert.match(bestCopy, /4 rounds · \+3\.91/);
  assert.doesNotMatch(bestCopy, /loaded/, 'complete English poster says 4 rounds rather than 4 loaded');
  assert.doesNotMatch(bestCopy, CJK_LEAK_RE, 'English challenge-best poster has zero CJK leaks');
  modal.props.onClose();
  paneTree = paneView.update();

  // 2. Round-1 per-submission share renders VERIFIED SCORE + SOTA FRONTIER GAUGE with zero CJK leaks.
  const r1Btn = f.find(paneTree, (n) => n.props?.['data-action'] === 'row-share' && n.props?.['aria-label'] === 'Share submission #183249');
  assert.ok(r1Btn);
  r1Btn.props.onClick({ stopPropagation() {} });
  paneTree = paneView.update();
  modal = f.component(paneTree, 'ShareCardModal');
  assert.ok(modal);
  drawnTexts = [];
  modal.props.renderCanvas({ theme: 'dark' });
  const r1Copy = drawnTexts.join('\n');
  assert.match(r1Copy, /\bVERIFIED SCORE\b/);
  assert.doesNotMatch(r1Copy, /BEST VERIFIED SCORE/);
  assert.match(r1Copy, /SOTA FRONTIER GAUGE/);
  assert.match(r1Copy, /First verified score/);
  assert.doesNotMatch(r1Copy, /60\.67|\+3\.9/, 'Round-1 English poster omits future rounds');
  assert.doesNotMatch(r1Copy, CJK_LEAK_RE, 'English Round-1 poster has zero CJK leaks');
});

test('[share-lang] Starfield ShareCardModal dynamically switches zh -> en (including competition masthead, modal chrome, renderKey, and PNG canvas) with zero CJK leaks', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let drawnTexts = [];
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
            beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, bezierCurveTo() {}, quadraticCurveTo() {},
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

  const locale = fakeLocale('zh-CN');
  const f = await starfieldFixture(t, {
    locale,
    browser: englishBrowser(null),
    attempts: [
      { id: 184203, challengeId: 'quantum-neutral-atom-array-joint-control-v4-15b2905b', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', score: 60.67, createdAt: '2026-12-27T09:45:00Z', scoringState: { scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 } },
      { id: 183249, challengeId: 'quantum-neutral-atom-array-joint-control-v4-15b2905b', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', score: 56.76, createdAt: '2026-12-26T09:45:00Z', scoringState: { scoreIsFinal: true, displayScore: 56.76, scoreMax: 100 } },
    ],
    sota: { 'quantum-neutral-atom-array-joint-control-v4-15b2905b': 66.43 },
  });
  f.installEffects();

  // Open Starfield Share while UI is in Chinese (previously froze Chinese competitionName into shareTarget).
  let tree = f.renderStarfield();
  f.find(tree, (n) => n.props?.['data-challenge-id'] === 'quantum-neutral-atom-array-joint-control-v4-15b2905b' && n.props?.className === 'pg-star-group').props.onClick();
  tree = f.renderStarfield();
  const shareBtn = f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge');
  assert.equal(text(shareBtn), '分享战绩');
  shareBtn.props.onClick();
  tree = f.renderStarfield();

  let modalEl = f.component(tree, 'ShareCardModal');
  assert.ok(modalEl);
  const zhKey = modalEl.props.renderKey;
  drawnTexts = [];
  modalEl.props.renderCanvas({ theme: 'dark' });
  const zhDrawn = drawnTexts.join('\n');
  assert.match(zhDrawn, /未来产业专项赛/);
  assert.match(zhDrawn, /历史最佳验证分/);

  // Switch to English while the Starfield Share modal is still open -> competition masthead,
  // modal chrome, renderKey, summaryText, and drawn canvas all flip to English with zero CJK leaks.
  locale.set('en-US');
  tree = f.renderStarfield();
  modalEl = f.component(tree, 'ShareCardModal');
  assert.ok(modalEl);
  assert.notEqual(modalEl.props.renderKey, zhKey, 'Starfield ShareCardModal renderKey updates on zh -> en switch');
  assert.doesNotMatch(modalEl.props.summaryText, CJK_LEAK_RE);
  const modalTree = expandComponents(f, f.render(modalEl.type, modalEl.props));
  assertNoUnintendedCjk(modalTree, { label: 'Starfield ShareCardModal after zh->en switch' });
  drawnTexts = [];
  modalEl.props.renderCanvas({ theme: 'dark' });
  const enDrawn = drawnTexts.join('\n');
  assert.match(enDrawn, /Future Industries Challenge/);
  assert.match(enDrawn, /BEST VERIFIED SCORE/);
  assert.match(enDrawn, /ITERATION TRAJECTORY VS SOTA HORIZON/);
  assert.doesNotMatch(enDrawn, CJK_LEAK_RE, 'Starfield poster after zh->en switch must have zero CJK leaks');
});
