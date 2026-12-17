import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Exercise source components with the same element/hook approach as client.test.
// Only loader-provided React, store and Modal modules are replaced; picker,
// drawer, request-scope and TaskWorkflow implementations all run unchanged.
let rendering;
const react = {
  Fragment: Symbol('fragment'),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useId: () => 'picker-fixture',
  useState: (initial) => rendering.useState(initial),
  useRef: (initial) => rendering.useState(() => ({ current: initial }))[0],
  useMemo: (factory, deps) => rendering.useMemo(factory, deps),
  useEffect: (effect, deps) => rendering.useEffect(effect, deps, 'passive'),
  useLayoutEffect: (effect, deps) => rendering.useEffect(effect, deps, 'layout'),
  useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
};
const reactKey = Symbol.for('phase4-picker-react');
globalThis[reactKey] = react;
const moduleUrl = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const modules = {
  react: moduleUrl(`const react = globalThis[Symbol.for('phase4-picker-react')];
    ${Object.keys(react).map((name) => `export const ${name} = react.${name};`).join('\n')}`),
  '@deepseek-ai/dsh-client-store': moduleUrl(`export function createSnapshotStore(initial) {
    let value = initial;
    return { getSnapshot: () => value, set(next) { value = next; }, subscribe: () => () => {} };
  }`),
  '@deepseek-ai/dsh-client-ui-primitives': moduleUrl('export const Modal = "native-modal";'),
};
const imports = registerHooks({
  resolve(specifier, context, next) {
    return modules[specifier] ? { url: modules[specifier], shortCircuit: true } : next(specifier, context);
  },
});
const { ChallengeActionBar, SolutionPickerDrawer } = await import('../src/client/controller/solution-picker.js');
const { ChallengeDetailDrawer } = await import('../src/client/catalog/detail.js');
const { TaskWorkflow } = await import('../src/client/tasks/workflow.js');
const { TaskStartOverlay } = await import('../src/client/tasks/start.js');
imports.deregister();
delete globalThis[reactKey];

const settle = () => new Promise((resolve) => setImmediate(resolve));
const text = (node) => typeof node === 'string' || typeof node === 'number' ? String(node)
  : node?.type === 'style' ? '' : (node?.props?.children || []).flat(Infinity).map(text).join(' ');
function findAll(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []),
    ...(node.props?.children || []).flat(Infinity).flatMap((child) => findAll(child, predicate))];
}
const find = (tree, predicate) => findAll(tree, predicate)[0];
const component = (tree, name) => find(tree, (node) => node.type?.name === name);
const button = (tree, label) => find(tree, (node) => node.type === 'button'
  && (text(node).trim() === label || node.props['aria-label'] === label));
const sameDeps = (a, b) => Boolean(a && b) && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
function deferredService() {
  const calls = [];
  const service = (input, signal) => new Promise((resolve, reject) => calls.push({ input, signal, resolve, reject }));
  return { calls, service, async reply(index, value) { calls[index].resolve(value); await settle(); } };
}

function sourceHarness(t) {
  const mounted = new Set();
  const listeners = new Set();
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const document = { documentElement: { lang: 'en' }, body: {},
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener) };
  document.activeElement = document.body;
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: document });
  t.after(() => {
    for (const instance of [...mounted].reverse()) instance.unmount();
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else delete globalThis.document;
  });
  function mount(Component, initialProps) {
    const hooks = [];
    let props = initialProps;
    let cursor;
    let effects;
    let writes = 0;
    let unmounted = false;
    const runtime = {
      useState(initial) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
        return [hooks[index].value, (next) => {
          writes++;
          hooks[index].value = typeof next === 'function' ? next(hooks[index].value) : next;
        }];
      },
      useMemo(factory, deps) {
        const index = cursor++;
        if (!sameDeps(hooks[index]?.deps, deps)) hooks[index] = { deps, value: factory() };
        return hooks[index].value;
      },
      useEffect(effect, deps, kind) {
        const index = cursor++;
        if (!sameDeps(hooks[index]?.deps, deps)) effects.push({ index, effect, deps, kind });
      },
    };
    const view = () => {
      assert.equal(unmounted, false, 'cannot render an unmounted component');
      cursor = 0;
      effects = [];
      rendering = runtime;
      let tree;
      try { tree = Component(props); } finally { rendering = undefined; }
      for (const kind of ['layout', 'passive']) {
        const pending = effects.filter((effect) => effect.kind === kind);
        for (const { index } of pending) hooks[index]?.cleanup?.();
        for (const { index, effect, deps } of pending) hooks[index] = { deps, kind, cleanup: effect() };
      }
      return tree;
    };
    const instance = {
      view, writes: () => writes,
      update(next) { props = { ...props, ...next }; return view(); },
      unmount() {
        if (unmounted) return;
        unmounted = true;
        for (const kind of ['layout', 'passive']) for (const hook of hooks) if (hook?.kind === kind) hook.cleanup?.();
        mounted.delete(instance);
      },
    };
    mounted.add(instance);
    view();
    return instance;
  }
  return { mount, element: (node) => mount(node.type, node.props), listeners, document };
}

const challenge = { id: 'challenge-a', title: 'Challenge A', webUrl: 'https://play.example.test/challenge/challenge-a' };
const scopeInput = { workspaceId: 'workspace-a', baseUrl: 'https://play.example.test', challengeId: challenge.id, preferredControllerId: 'controller-a' };
const controllerId = 'controller-a';
const task = {
  sessionId: 'task-a', title: 'Solution A', cwd: '/workspace/solution-a', workspaceId: scopeInput.workspaceId, running: false,
  state: { task: { challengeId: challenge.id, title: challenge.title, mode: 'participate', baseUrl: scopeInput.baseUrl },
    materials: { trace_path: 'trace.jsonl' } },
};
const propsFor = (solutionPicker, overrides = {}) => ({
  challenge, workspaceId: scopeInput.workspaceId, baseUrl: scopeInput.baseUrl, account: 'account-a', mode: 'submit',
  solutionPicker, controllerId, close() {}, useSessionAccess: () => true,
  run: () => assert.fail('submission/preflight must not use the unscoped run service'),
  submission: () => assert.fail('submission must not use an inherited unscoped service'),
  openTask() {}, refreshProjections: async () => {}, t: (key) => key,
  ...overrides,
});
async function selectSolution(t, overrides = {}, listedTask = task) {
  const h = sourceHarness(t);
  const service = deferredService();
  const picker = h.mount(SolutionPickerDrawer, propsFor(service.service, overrides));
  await settle();
  await service.reply(0, { ok: true, tasks: [listedTask], external: [] });
  const option = find(picker.view(), (node) => node.type === 'button' && node.props['aria-pressed'] === false);
  option.props.onClick();
  const element = component(picker.view(), 'ChosenSolution');
  assert.ok(element, 'selecting a listed task renders ChosenSolution');
  return { h, picker, ...service, chosen: h.element(element), chosenElement: element };
}

test('ChallengeActionBar opens statements directly and selects the requested drawer through its buttons', async (t) => {
  const h = sourceHarness(t);
  const service = deferredService();
  const query = async () => ({ ...challenge, content: '# Official statement', contentGated: false });
  const bar = h.mount(ChallengeActionBar, propsFor(service.service, { query }));
  assert.equal(component(bar.view(), 'ChallengeDetailDrawer'), undefined);
  assert.equal(component(bar.view(), 'SolutionPickerDrawer'), undefined);
  button(bar.view(), 'Statement and rules').props.onClick();
  const statement = component(bar.view(), 'ChallengeDetailDrawer');
  assert.equal(statement.type, ChallengeDetailDrawer);
  assert.equal(statement.props.initialTab, 'statement');
  assert.equal(typeof statement.props.query, 'function');
  const drawer = h.element(statement);
  await settle();
  assert.equal(text(find(drawer.view(), (node) => node.props?.['aria-current'] === 'location')), 'Full statement');
  assert.equal(text(find(drawer.view(), (node) => node.type === 'pre')), '# Official statement');
  drawer.unmount();
  for (const [label, mode] of [['Request submission', 'submit']]) {
    button(bar.view(), label).props.onClick();
    const picker = component(bar.view(), 'SolutionPickerDrawer');
    assert.equal(picker.type, SolutionPickerDrawer);
    assert.equal(picker.props.mode, mode);
    assert.equal(picker.props.workspaceId, scopeInput.workspaceId);
    assert.equal(picker.props.baseUrl, scopeInput.baseUrl);
    assert.equal(picker.props.solutionPicker, service.service);
    assert.equal(component(bar.view(), 'ChallengeDetailDrawer'), undefined);
    picker.props.close();
    assert.equal(component(bar.view(), 'SolutionPickerDrawer'), undefined);
  }
  assert.equal(button(bar.view(), 'Official validation'), undefined, 'map bar omits standalone Official validation button');
  assert.equal(service.calls.length, 0, 'opening a drawer never dispatches validation or submission');
  bar.update({ workspaceId: '' });
  assert.equal(button(bar.view(), 'Request submission').props.disabled, true);
});

test('war-room statement footer opens submission or returns to chat without creating a task', async (t) => {
  const h = sourceHarness(t);
  let returned = 0;
  const requestTask = () => assert.fail('statement footer must not create a task');
  const bar = h.mount(ChallengeActionBar, propsFor(async () => ({ ok: true, tasks: [] }), {
    query: async () => ({ ...challenge, content: '# Statement', contentGated: false }),
    requestTask, onReturnToChat: () => { returned++; },
  }));
  for (const action of ['Request submission', 'Back to controller chat']) {
    button(bar.view(), 'Statement and rules').props.onClick();
    const statement = component(bar.view(), 'ChallengeDetailDrawer');
    assert.equal(statement.props.requestTask, undefined);
    const drawer = h.element(statement);
    await settle();
    const footer = find(drawer.view(), (node) => node.type === 'footer');
    assert.equal(button(footer, 'Request submission').props.className, 'pg-button pg-primary');
    assert.equal(button(footer, 'Back to controller chat').props.className, 'pg-button');
    assert.ok(button(footer, 'View on the web'));
    assert.equal(button(footer, 'Start participation task'), undefined);
    button(footer, action).props.onClick();
    assert.equal(component(bar.view(), 'ChallengeDetailDrawer'), undefined);
    if (action === 'Request submission') {
      const picker = component(bar.view(), 'SolutionPickerDrawer');
      assert.equal(picker.props.mode, 'submit');
      assert.equal(picker.props.requestTask, requestTask);
      picker.props.close();
    } else {
      assert.equal(returned, 1);
      assert.equal(component(bar.view(), 'SolutionPickerDrawer'), undefined);
    }
    drawer.unmount();
  }
});

test('war-room statement submission is disabled without workspace, picker or statement access', async (t) => {
  for (const overrides of [{ workspaceId: '' }, { solutionPicker: undefined }, { contentGated: true }]) {
    await t.test(JSON.stringify(overrides), async (t) => {
      const h = sourceHarness(t);
      const bar = h.mount(ChallengeActionBar, propsFor(async () => ({ ok: true, tasks: [] }), {
        query: async () => ({ ...challenge, content: '# Statement', contentGated: overrides.contentGated === true }),
        ...overrides,
      }));
      button(bar.view(), 'Statement and rules').props.onClick();
      const drawer = h.element(component(bar.view(), 'ChallengeDetailDrawer'));
      await settle();
      assert.equal(button(drawer.view(), 'Request submission').props.disabled, true);
    });
  }
});

test('ChallengeActionBar clears each drawer when workspace, base, challenge, account or visibility changes', async (t) => {
  for (const [name, changed] of Object.entries({ workspaceId: 'workspace-b', baseUrl: 'https://other.example.test',
    challenge: { ...challenge, id: 'challenge-b' }, account: 'account-b', active: false })) {
    await t.test(name, () => {
      const h = sourceHarness(t);
      const props = propsFor(async () => ({ ok: true, tasks: [] }), { active: true });
      const bar = h.mount(ChallengeActionBar, props);
      for (const label of ['Statement and rules', 'Request submission']) {
        button(bar.view(), label).props.onClick();
        assert.ok(find(bar.view(), (node) => [ChallengeDetailDrawer, SolutionPickerDrawer].includes(node.type)));
        const changedTree = bar.update({ [name]: changed });
        assert.equal(find(changedTree, (node) => [ChallengeDetailDrawer, SolutionPickerDrawer].includes(node.type)), undefined);
        const restoredTree = bar.update({ [name]: props[name] });
        assert.equal(find(restoredTree, (node) => [ChallengeDetailDrawer, SolutionPickerDrawer].includes(node.type)), undefined);
      }
    });
  }
});

test('listing failures use a fixed explanation and Refresh retries; empty/external lists explain the next step', async (t) => {
  const h = sourceHarness(t);
  const service = deferredService();
  const starts = [];
  let closed = 0;
  const picker = h.mount(SolutionPickerDrawer, propsFor(service.service, {
    close: () => { closed++; }, requestTask: (input) => starts.push(input),
  }));
  await settle();
  assert.deepEqual(service.calls[0].input, { ...scopeInput, action: 'list' });
  assert.match(text(picker.view()), /Loading solutions/);
  assert.equal(find(picker.view(), (node) => node.type === 'aside').props['aria-modal'], true);
  service.calls[0].reject(Error('Bearer private-token at /private/materials'));
  await settle();
  assert.equal(text(find(picker.view(), (node) => node.props?.role === 'alert')), 'Could not load solutions. Try again.');
  assert.doesNotMatch(text(picker.view()), /private-token|private\/materials/);
  button(picker.view(), 'Refresh solutions').props.onClick();
  picker.view();
  await settle();
  await service.reply(1, { ok: false, error: { message: 'private upstream error' } });
  assert.doesNotMatch(text(picker.view()), /private upstream/);
  button(picker.view(), 'Refresh solutions').props.onClick();
  picker.view();
  await settle();
  await service.reply(2, { ok: true, tasks: [], external: [{ id: 'external-child' }] });
  const tree = picker.view();
  assert.match(text(tree), /no available controller or task chat yet/);
  assert.match(text(tree), /External Codex children have no continuable DSH session/);
  assert.equal(component(tree, 'ChosenSolution'), undefined);
  assert.equal(findAll(tree, (node) => node.type === 'button' && node.props['aria-pressed'] !== undefined).length, 0);
  button(tree, 'Start participation task…').props.onClick();
  assert.equal(closed, 1);
  assert.deepEqual(starts, [{ id: challenge.id, title: challenge.title, mode: 'participate',
    workspaceId: scopeInput.workspaceId, sessionId: controllerId, baseUrl: scopeInput.baseUrl }]);
});

test('solution picker entries create a separate task through standard workspace confirmation', async (t) => {
  for (const [entry, drawerName, startLabel] of [
    ['Statement and rules', 'SolutionPickerDrawer', 'Start participation task…'],
    ['Request submission', 'SolutionPickerDrawer', 'Start participation task…'],
  ]) {
    await t.test(entry, async (t) => {
      const h = sourceHarness(t);
      const service = deferredService();
      const requests = [];
      const commands = [];
      const opened = [];
      let closed = 0;
      const bar = h.mount(ChallengeActionBar, propsFor(service.service, {
        query: async () => ({ ...challenge, content: '# Statement', contentGated: false }),
        requestTask: (request) => requests.push(request),
      }));
      button(bar.view(), entry).props.onClick();
      if (entry === 'Statement and rules') {
        const statement = h.element(component(bar.view(), 'ChallengeDetailDrawer'));
        await settle();
        button(statement.view(), 'Request submission').props.onClick();
        statement.unmount();
      }
      const drawer = h.element(component(bar.view(), drawerName));
      await settle();
      if (drawerName === 'SolutionPickerDrawer') await service.reply(0, { ok: true, tasks: [] });
      assert.deepEqual(requests, []);
      button(drawer.view(), startLabel).props.onClick();
      assert.equal(component(bar.view(), drawerName), undefined);
      assert.deepEqual(requests, [{ id: challenge.id, title: challenge.title, mode: 'participate',
        workspaceId: scopeInput.workspaceId, sessionId: controllerId, baseUrl: scopeInput.baseUrl }]);
      drawer.unmount();

      // Drive the real standard dialog. The controller is only the command
      // transport: no bind/submit action or controller-marker mutation is used.
      const overlay = h.mount(TaskStartOverlay, {
        useTaskRequest: (select) => select(requests[0]),
        useWorkspaces: (select) => select({ phase: 'ready', items: [
          { workspaceId: scopeInput.workspaceId, title: 'Fixture workspace', path: '/workspace' },
        ] }),
        run: async (sessionId, input) => {
          assert.equal(sessionId, controllerId);
          assert.equal(input.action, 'start', 'the controller must not receive bind or submission commands');
          commands.push({ sessionId, input });
          return { ok: true, sessionId: 'new-participation-task' };
        },
        openTask: async (sessionId) => { opened.push(sessionId); },
        closeTaskStart: () => { closed++; },
      });
      const dialog = h.element(component(overlay.view(), 'TaskStartDialog'));
      const tree = dialog.view();
      assert.equal(find(tree, (node) => node.type === 'select').props.value, scopeInput.workspaceId);
      const confirm = button(tree, 'Create participation task');
      assert.equal(confirm.props.disabled, false);
      assert.deepEqual(commands, [], 'creation waits for the explicit workspace confirmation');
      await confirm.props.onClick();
      assert.deepEqual(commands, [{ sessionId: controllerId, input: { action: 'start',
        challenge_id: challenge.id, mode: 'participate', workspace_id: scopeInput.workspaceId, expected_base_url: scopeInput.baseUrl } }]);
      assert.deepEqual(opened, ['new-participation-task']);
      assert.notEqual(opened[0], controllerId);
      assert.equal(closed, 1);
      assert.ok(service.calls.every(({ input }) => input.action === 'list'));
    });
  }
});

test('selected solutions embed the real TaskWorkflow and scoped submission/quota actions', async (t) => {
  const accesses = [];
  const opened = [];
  const f = await selectSolution(t, { useSessionAccess: (...input) => { accesses.push(input); return true; },
    openTask: (sessionId) => opened.push(sessionId) });
  const workflow = component(f.chosen.view(), 'TaskWorkflow');
  assert.equal(workflow.type, TaskWorkflow);
  for (const [key, expected] of Object.entries({ sessionId: task.sessionId, cwd: task.cwd, workspaceId: task.workspaceId,
    expectedWorkspaceId: scopeInput.workspaceId, account: 'account-a', platformBase: scopeInput.baseUrl,
    allowed: true, activeView: true })) assert.equal(workflow.props[key], expected, key);
  assert.equal(workflow.props.state, task.state);
  assert.deepEqual(accesses[0], [task.sessionId, 'commands/execute']);
  button(f.chosen.view(), 'Open task chat').props.onClick();
  assert.deepEqual(opened, [task.sessionId]);
  const form = f.h.element(workflow);
  const submitting = button(form.view(), 'Submit').props.onClick();
  assert.deepEqual(f.calls[1].input, { ...scopeInput, action: 'submission', sessionId: task.sessionId,
    submission: { action: 'request', sessionId: task.sessionId, trace_path: 'trace.jsonl' } });
  const quota = { requestId: 'quota-a', status: 'awaiting_user', expectedAccount: { id: 'account-a' },
    workspaceId: scopeInput.workspaceId, baseUrl: scopeInput.baseUrl,
    policy: { askFirst: true, announcement: 'Fixture quota announcement', reasonText: 'Daily limit' } };
  await f.reply(1, { ok: true, submission: quota });
  await submitting;
  assert.match(text(form.view()), /Fixture quota announcement/);
  const confirming = button(form.view(), 'Accept quota risk and continue').props.onClick();
  assert.deepEqual(f.calls[2].input, { ...scopeInput, action: 'submission', sessionId: task.sessionId,
    submission: { action: 'confirm_quota', requestId: 'quota-a', sessionId: task.sessionId } });
  await f.reply(2, { ok: true, submission: { ...quota, status: 'dispatched' } });
  await confirming;
  assert.equal(button(form.view(), 'Accept quota risk and continue'), undefined);
  assert.equal(button(form.view(), 'Submit').props.disabled, true);
});

test('preflight dispatch deduplicates rapid clicks and reports accepted delivery without submitting', async (t) => {
  const f = await selectSolution(t, { mode: 'preflight' });
  assert.equal(component(f.chosen.view(), 'TaskWorkflow'), undefined);
  assert.match(text(f.chosen.view()), /requires a separate user confirmation/);
  const dispatch = button(f.chosen.view(), 'Dispatch official validation');
  const first = dispatch.props.onClick();
  await dispatch.props.onClick();
  assert.equal(f.calls.length, 2, 'one list and one validation request');
  const { requestId, ...input } = f.calls[1].input;
  assert.ok(requestId);
  assert.deepEqual(input, { ...scopeInput, action: 'preflight', sessionId: task.sessionId });
  assert.equal(button(f.chosen.view(), 'Dispatching…').props.disabled, true);
  await f.reply(1, { ok: true, status: 'dispatched' });
  await first;
  assert.match(text(f.chosen.view()), /Dispatched. Read the validation report/);
  assert.equal(button(f.chosen.view(), 'Dispatch official validation').props.disabled, true);
  await button(f.chosen.view(), 'Dispatch official validation').props.onClick();
  assert.equal(f.calls.length, 2);
});

test('a definite preflight failure permits a new attempt with a fresh request ID', async (t) => {
  const f = await selectSolution(t, { mode: 'preflight' });
  const first = button(f.chosen.view(), 'Dispatch official validation').props.onClick();
  await f.reply(1, { ok: false, error: { code: 'dispatch_rejected', message: 'Task busy. Try again.' } });
  await first;
  assert.match(text(find(f.chosen.view(), (node) => node.props?.role === 'alert')), /Task busy/);
  const retry = button(f.chosen.view(), 'Dispatch official validation');
  assert.equal(retry.props.disabled, false);
  const second = retry.props.onClick();
  assert.equal(f.calls.length, 3);
  // Host caches every result by requestId, including definite failures. Reusing
  // that ID would replay the first rejection forever instead of retrying.
  const firstId = f.calls[1].input.requestId;
  const secondId = f.calls[2].input.requestId;
  await f.reply(2, { ok: true, status: 'dispatched' });
  await second;
  assert.notEqual(secondId, firstId, 'a retry after definite rejection must not reuse the cached failed request');
});

test('unknown or thrown preflight outcomes explain uncertainty and disable retry', async (t) => {
  for (const outcome of ['unknown', 'throw']) {
    await t.test(outcome, async (t) => {
      const f = await selectSolution(t, { mode: 'preflight' });
      const pending = button(f.chosen.view(), 'Dispatch official validation').props.onClick();
      if (outcome === 'throw') f.calls[1].reject(Error('private network error'));
      else f.calls[1].resolve({ ok: true, status: 'unknown' });
      await pending;
      assert.match(text(f.chosen.view()), /Delivery is uncertain. Check the task chat first/);
      assert.doesNotMatch(text(f.chosen.view()), /private network error/);
      assert.equal(button(f.chosen.view(), 'Dispatch official validation').props.disabled, true);
    });
  }
});

test('session command permission disables preflight and submission through normal props', async (t) => {
  for (const mode of ['preflight', 'submit']) {
    await t.test(mode, async (t) => {
      const f = await selectSolution(t, { mode, useSessionAccess: () => false });
      const target = mode === 'submit' ? f.h.element(component(f.chosen.view(), 'TaskWorkflow')) : f.chosen;
      const action = button(target.view(), mode === 'submit' ? 'Submit' : 'Dispatch official validation');
      assert.equal(action.props.disabled, true);
      await action.props.onClick();
      assert.equal(f.calls.length, 1);
    });
  }
});

test('changing picker scope hides old listings and ignores their late responses', async (t) => {
  for (const [field, value] of Object.entries({ workspaceId: 'workspace-b', baseUrl: 'https://other.example.test',
    challenge: { ...challenge, id: 'challenge-b' }, account: 'account-b' })) {
    await t.test(field, async (t) => {
      const h = sourceHarness(t);
      const service = deferredService();
      const picker = h.mount(SolutionPickerDrawer, propsFor(service.service));
      await settle();
      const tree = picker.update({ [field]: value });
      assert.match(text(tree), /Loading solutions/);
      assert.equal(service.calls[0].signal.aborted, true);
      await settle();
      await service.reply(1, { ok: true, tasks: [{ ...task, sessionId: 'fresh', title: 'Fresh solution' }] });
      await service.reply(0, { ok: true, tasks: [{ ...task, title: 'Stale solution' }] });
      assert.match(text(picker.view()), /Fresh solution/);
      assert.doesNotMatch(text(picker.view()), /Stale solution/);
      const next = field === 'challenge' ? { challengeId: value.id } : field === 'account' ? {} : { [field]: value };
      assert.deepEqual(service.calls[1].input, { ...scopeInput, ...next, action: 'list' });
    });
  }
});

test('refresh clears the selected solution and ignores an older list completion', async (t) => {
  const f = await selectSolution(t);
  assert.ok(component(f.picker.view(), 'ChosenSolution'));
  button(f.picker.view(), 'Refresh solutions').props.onClick();
  assert.equal(component(f.picker.view(), 'ChosenSolution'), undefined);
  f.chosen.unmount();
  await settle();
  button(f.picker.view(), 'Refresh solutions').props.onClick();
  f.picker.view();
  await settle();
  assert.equal(f.calls[1].signal.aborted, true);
  await f.reply(2, { ok: true, tasks: [] });
  await f.reply(1, { ok: true, tasks: [task] });
  assert.match(text(f.picker.view()), /no available controller or task chat yet/);
  assert.equal(component(f.picker.view(), 'ChosenSolution'), undefined);
});

test('closing or unmounting a picker aborts reads and prevents late state updates', async (t) => {
  for (const close of ['button', 'backdrop', 'escape', 'unmount']) {
    await t.test(close, async (t) => {
      const h = sourceHarness(t);
      const service = deferredService();
      let closed = 0;
      const picker = h.mount(SolutionPickerDrawer, propsFor(service.service, { close: () => { closed++; } }));
      await settle();
      if (close === 'button') button(picker.view(), 'Close').props.onClick();
      if (close === 'backdrop') picker.view().props.onMouseDown();
      if (close === 'escape') for (const listener of h.listeners) listener({ key: 'Escape' });
      picker.unmount();
      assert.equal(closed, close === 'unmount' ? 0 : 1);
      assert.equal(service.calls[0].signal.aborted, true);
      const writes = picker.writes();
      await service.reply(0, { ok: true, tasks: [task] });
      assert.equal(picker.writes(), writes);
      assert.equal(h.listeners.size, 0);
    });
  }
});

test('unmounting ChosenSolution aborts validation and prevents late results or stale callbacks', async (t) => {
  const f = await selectSolution(t, { mode: 'preflight' });
  const dispatch = button(f.chosen.view(), 'Dispatch official validation').props.onClick;
  const pending = dispatch();
  f.chosen.unmount();
  assert.equal(f.calls[1].signal.aborted, true);
  const writes = f.chosen.writes();
  await f.reply(1, { ok: true, status: 'dispatched' });
  await pending;
  assert.equal(f.chosen.writes(), writes);
  await dispatch();
  assert.equal(f.calls.length, 2);
});

test('a previous submission wrapper cannot dispatch after account scope changes or unmount', async (t) => {
  const f = await selectSolution(t);
  const previous = component(f.chosen.view(), 'TaskWorkflow').props.submission;
  f.chosen.update({ account: 'account-b' });
  const denied = await previous({ action: 'confirm_quota', requestId: 'quota-a' });
  assert.equal(denied.ok, false);
  assert.match(denied.error.message, /scope changed/);
  assert.equal(f.calls.length, 1);
  const current = component(f.chosen.view(), 'TaskWorkflow').props.submission;
  f.chosen.unmount();
  assert.equal((await current({ action: 'request' })).ok, false);
  assert.equal(f.calls.length, 1);
});

test('solution addresses open native children through their parent and report navigation failures', async (t) => {
  const opened = [];
  let fail = true;
  const address = { parentSessionId: controllerId, childSessionId: task.sessionId, mode: 'continuable' };
  const f = await selectSolution(t, { openTask: async (input) => {
    opened.push(input);
    if (fail) throw new Error('private host path');
  } }, { ...task, address });
  await button(f.chosen.view(), 'Open task chat').props.onClick();
  assert.deepEqual(opened, [address]);
  assert.match(text(f.chosen.view()), /Could not open the task chat/);
  assert.doesNotMatch(text(f.chosen.view()), /private host path/);
  fail = false;
  await button(f.chosen.view(), 'Open task chat').props.onClick();
  assert.equal(find(f.chosen.view(), (node) => node.props?.role === 'alert'), undefined);
});

test('the selected workflow follows live task projections and running state', async (t) => {
  const catalog = { byId: { [task.sessionId]: { workspaceId: scopeInput.workspaceId, running: true } },
    projectionsBySession: { [task.sessionId]: { state: 'ready', values: { playgroundTask: task.state } } } };
  const f = await selectSolution(t, { useSessions: (select) => select(catalog) }, { ...task, running: true });
  await settle();
  assert.equal(component(f.chosen.view(), 'TaskWorkflow').props.running, true);
  const state = { ...task.state, materials: { trace_path: 'new-trace.jsonl' },
    submission: { requestId: 'fresh', status: 'awaiting_user' } };
  catalog.byId[task.sessionId].running = false;
  catalog.projectionsBySession[task.sessionId] = { state: 'ready', values: {
    playgroundTask: state, workingDirectory: task.cwd } };
  const workflow = component(f.chosen.view(), 'TaskWorkflow');
  assert.equal(workflow.props.state, state);
  assert.equal(workflow.props.running, false);
  assert.equal(workflow.props.state.materials.trace_path, 'new-trace.jsonl');
  catalog.projectionsBySession[task.sessionId].values.playgroundTask = {
    task: { ...task.state.task, challengeId: 'other' } };
  assert.equal(component(f.chosen.view(), 'TaskWorkflow'), undefined);
  assert.match(text(f.chosen.view()), /selected task changed/);
});

test('statement requests carry the active challenge platform to the Host', async (t) => {
  const h = sourceHarness(t);
  const calls = [];
  const bar = h.mount(ChallengeActionBar, propsFor(async () => ({ ok: true, tasks: [] }), {
    query: async (input, signal) => { calls.push({ input, signal }); return { id: challenge.id, content: 'Safe' }; },
  }));
  button(bar.view(), 'Statement and rules').props.onClick();
  const drawer = component(bar.view(), 'ChallengeDetailDrawer');
  const signal = new AbortController().signal;
  await drawer.props.query({ action: 'challenge', challengeId: challenge.id }, signal);
  assert.deepEqual(calls, [{ input: { action: 'challenge', challengeId: challenge.id, baseUrl: scopeInput.baseUrl }, signal }]);
});

test('cached material references cannot replace a fresh picker result before projection refresh completes', async (t) => {
  let complete;
  const catalog = { byId: {}, projectionsBySession: { [task.sessionId]: { state: 'ready', values: {
    playgroundTask: { ...task.state, materials: { trace_path: 'OLD.jsonl' } },
  } } } };
  const latest = { ...task, state: { ...task.state, materials: { trace_path: 'LATEST.jsonl' } } };
  const f = await selectSolution(t, { useSessions: (select) => select(catalog),
    refreshProjections: () => new Promise((resolve) => { complete = resolve; }) }, latest);
  await settle();
  assert.equal(component(f.chosen.view(), 'TaskWorkflow'), undefined);
  assert.match(text(f.chosen.view()), /Refreshing task state/);
  catalog.projectionsBySession[task.sessionId].values.playgroundTask = latest.state;
  complete();
  await settle();
  assert.equal(component(f.chosen.view(), 'TaskWorkflow').props.state.materials.trace_path, 'LATEST.jsonl');
});

test('a platform-mismatched picker blocks creating a task on another platform', async (t) => {
  const h = sourceHarness(t);
  const service = deferredService();
  const starts = [];
  const picker = h.mount(SolutionPickerDrawer, propsFor(service.service, { requestTask: (input) => starts.push(input) }));
  await settle();
  await service.reply(0, { ok: false, error: { code: 'scope_changed' } });
  const create = button(picker.view(), 'Start participation task…');
  assert.equal(create.props.disabled, true);
  create.props.onClick();
  assert.deepEqual(starts, []);
});

test('failed projection refresh keeps cached references out of the submission form', async (t) => {
  const catalog = { byId: {}, projectionsBySession: { [task.sessionId]: {
    state: 'ready', values: { playgroundTask: task.state },
  } } };
  const f = await selectSolution(t, { useSessions: (select) => select(catalog),
    refreshProjections: async () => { throw Error('refresh failed'); } });
  await settle();
  assert.equal(component(f.chosen.view(), 'TaskWorkflow'), undefined);
  assert.match(text(f.chosen.view()), /Could not refresh task state/);
});

test('[M2] SolutionPickerDrawer auto-selects the active controller and routes submission with challengeId', async (t) => {
  const h = sourceHarness(t);
  const service = deferredService();
  const controllerEntry = {
    sessionId: controllerId,
    address: controllerId,
    isController: true,
    title: '',
    cwd: '/workspace',
    workspaceId: scopeInput.workspaceId,
    running: false,
    state: { task: null, prepared: null, receipt: null, attemptIds: [] },
  };
  const catalog = {
    byId: { [controllerId]: { id: controllerId, workspaceId: scopeInput.workspaceId, cwd: '/workspace', running: false } },
    projectionsBySession: {
      [controllerId]: {
        state: 'ready',
        values: {
          playgroundController: { workspaceId: scopeInput.workspaceId, sessionId: controllerId },
          playgroundTask: {
            task: null,
            prepared: null,
            receipt: null,
            attemptIds: [],
            byChallenge: {
              [challenge.id]: { receipt: { attemptId: 42, challengeId: challenge.id, status: 'pending' }, attemptIds: [42] },
              other: { receipt: { attemptId: 99, challengeId: 'other', status: 'scored' }, attemptIds: [99] },
            },
          },
          workingDirectory: '/workspace',
        },
      },
    },
  };
  const runs = [];
  const picker = h.mount(SolutionPickerDrawer, propsFor(service.service, {
    mode: 'submit',
    useSessions: (select) => select(catalog),
    run: async (sessionId, input) => { runs.push({ sessionId, input }); return { ok: true }; },
  }));
  await settle();
  await service.reply(0, { ok: true, tasks: [controllerEntry], external: [] });
  // Active controller is auto-selected with zero extra clicks.
  const chosenEl = component(picker.view(), 'ChosenSolution');
  assert.ok(chosenEl, 'active controller auto-selects ChosenSolution');
  assert.equal(chosenEl.props.task.sessionId, controllerId);
  const chosen = h.element(chosenEl);
  await settle();
  const wf = component(chosen.view(), 'TaskWorkflow');
  assert.ok(wf, 'controller renders TaskWorkflow directly');
  assert.equal(wf.props.controllerMode, true);
  assert.equal(wf.props.state.task.challengeId, challenge.id);
  assert.equal(wf.props.state.receipt?.attemptId, 42);
  const wfEl = h.element(wf);
  button(wfEl.view(), 'Check result #42').props.onClick();
  await settle();
  assert.deepEqual(runs, [{ sessionId: controllerId, input: { action: 'results', challenge_id: challenge.id } }]);
  button(wfEl.view(), 'Submit').props.onClick();
  await settle();
  assert.equal(service.calls.length, 2);
  assert.equal(service.calls[1].input.action, 'submission');
  assert.equal(service.calls[1].input.sessionId, controllerId);
  assert.equal(service.calls[1].input.submission.challengeId, challenge.id);
  // Secondary Open controller chat keeps full button weight; official validation is tucked as tertiary action.
  const openBtn = button(chosen.view(), 'Open controller chat');
  assert.equal(openBtn.props.className, 'pg-button');
  const tertiaryPreflight = button(chosen.view(), 'Run official validation only (no submit)');
  assert.equal(tertiaryPreflight.props.className, 'pg-solution-tertiary');
  tertiaryPreflight.props.onClick();
  await settle();
  assert.equal(service.calls[2].input.action, 'preflight');
  assert.equal(service.calls[2].input.sessionId, controllerId);
});
