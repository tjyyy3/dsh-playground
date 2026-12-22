import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The client bundle receives the fake React from the harness module loader, so
 * `react` is not installed in node_modules. Hook-level tests that import client
 * source directly (src/client/tasks/star-data.js) need a resolvable `react`:
 * install a minimal stateful stub once per run. It is never tracked and only
 * grows a hook cursor, so the same call order across renders keeps state stable.
 */
const STUB = `
let cursor = 0;
const states = [];
const effects = [];
const same = (a, b) => Boolean(a && b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
export const useState = (init) => {
  const i = cursor++;
  if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
  return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
};
export const useRef = (init) => {
  const i = cursor++;
  return states[i] ??= { current: init };
};
export const useMemo = (factory, deps) => {
  const i = cursor++;
  const slot = states[i];
  if (!slot || !same(slot.deps, deps)) states[i] = { deps, value: factory() };
  return states[i].value;
};
export const useCallback = (callback, deps) => useMemo(() => callback, deps);
export const useEffect = (effect, deps) => {
  const i = cursor++;
  const slot = states[i];
  if (slot && same(slot.deps, deps)) return;
  states[i] = { deps };
  effects.push(Object.assign(() => effect(), { deps }));
};
export const useLayoutEffect = (effect, deps) => {
  const i = cursor++;
  const slot = states[i];
  if (!slot || !same(slot.deps, deps)) states[i] = { deps, cleanup: effect() };
};
export const useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot();
export const useId = () => \`stub-id-\${cursor++}\`;
export const createContext = (value) => ({ Provider: Symbol('provider'), value });
export const useContext = (context) => context.value;
export const createElement = (type, props, ...children) => ({ type, props: { ...props, children } });
export const Fragment = Symbol('fragment');
export function __flushEffects() {
  const pending = effects.splice(0);
  pending.forEach((effect) => effect());
}
// Hook indices must restart at zero on every component render, like real
// React. Hook-level probes call this right before invoking the component.
export function __resetCursor() { cursor = 0; }
`;

export function installReactStub() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules');
  mkdirSync(join(root, 'react'), { recursive: true });
  writeFileSync(join(root, 'react', 'package.json'), JSON.stringify({ name: 'react', type: 'module', main: 'index.mjs', exports: './index.mjs' }));
  writeFileSync(join(root, 'react', 'index.mjs'), STUB);
  // The other two loader-external packages the client source imports.
  mkdirSync(join(root, '@deepseek-ai', 'dsh-client-store'), { recursive: true });
  writeFileSync(join(root, '@deepseek-ai', 'dsh-client-store', 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/dsh-client-store', type: 'module', main: 'index.mjs', exports: './index.mjs' }));
  writeFileSync(join(root, '@deepseek-ai', 'dsh-client-store', 'index.mjs'), `
export function createSnapshotStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(next) { if (Object.is(value, next)) return; value = next; listeners.forEach((listener) => listener()); },
  };
}
`);
  mkdirSync(join(root, '@deepseek-ai', 'dsh-client-ui-primitives'), { recursive: true });
  writeFileSync(join(root, '@deepseek-ai', 'dsh-client-ui-primitives', 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-primitives', type: 'module', main: 'index.mjs', exports: './index.mjs' }));
  writeFileSync(join(root, '@deepseek-ai', 'dsh-client-ui-primitives', 'index.mjs'), 'export const Modal = "native-modal";\n');
}
