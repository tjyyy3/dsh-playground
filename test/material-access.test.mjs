import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { presentationMeta } from '../index.js';
import { createWorkflow, workflowProjection } from '../lib/workflow.js';
import { registerWorkbenchQueries } from '../lib/queries.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'playground-access-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace');
  const outside = join(root, 'outside');
  await Promise.all([mkdir(cwd), mkdir(outside)]);
  for (const dir of [cwd, outside]) {
    await writeFile(join(dir, 'bundle.zip'), await readFile(new URL('./fixtures/cli-bundle.zip', import.meta.url)));
    await writeFile(join(dir, 'trace.json'), '[{"type":"tool_result","content":"synthetic"}]');
  }
  const agent = { id: 'task', session: { id: 'task' } };
  const exec = { agent, signal: new AbortController().signal };
  let state = { ...workflowProjection.init(), task: { challengeId: 'challenge-a', cwd, mode: 'participate' } };
  let directory = cwd;
  const events = new Map();
  const browserPeer = { principal: { kind: 'owner' }, signal: new AbortController().signal };
  const ctx = {
    on: (event, listener) => events.set(event, listener),
    workingDirectory: { get: () => directory },
    workspaceRegistry: { archivedSessionIds: [], resolveByPath: async (path) => ({ id: path, path }) },
    sessionProjections: { stateOf: () => state },
    agents: { get: (id) => id === agent.id ? agent : undefined },
    get: (key) => key === 'connection' ? { browserPeer } : undefined,
    invocation: { peer: browserPeer },
    provide: (_key, value) => { ctx.queries = value; },
    typert: { register: (value) => { ctx.descriptors = value.invocations; } },
  };
  const calls = [];
  const client = { baseUrl: 'http://127.0.0.1:1/api',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 1, name: 'Synthetic user' } }),
    getChallenge: async (id) => ({ id, title: id, content: 'Synthetic challenge.' }),
    createAttempt: async () => { calls.push('create'); return { attempt: { id: 7, challengeId: 'challenge-a' } }; },
    uploadBundle: async () => { calls.push('upload'); return { bundleStatus: 'ready' }; },
  };
  const workflow = createWorkflow({ ctx, client, presentationMeta });
  registerWorkbenchQueries(ctx, workflow);
  return { root, cwd, outside, ctx, exec, events, calls, workflow, browserPeer, client,
    args: { bundle_path: 'bundle.zip', trace_path: 'trace.json' },
    record: (value) => { state = workflowProjection.apply(state, { type: 'tool/result', data: { meta: presentationMeta({}, value) } }); },
    setState: (value) => { state = value; }, setDirectory: (value) => { directory = value; },
  };
}

test('workspace materials are recorded without authorization and an unknown task never falls back to process.cwd', async (t) => {
  const f = await fixture(t);
  const result = await f.workflow.setMaterials(f.args, f.exec);
  assert.equal(result.ok, true, result.error?.message);
  assert.deepEqual(result.materials, { bundle_path: join(f.cwd, 'bundle.zip'), trace_path: join(f.cwd, 'trace.json') });
  assert.deepEqual(f.calls, []);
  const nested = join(f.cwd, 'nested');
  await mkdir(nested);
  f.setDirectory(nested);
  assert.equal((await f.workflow.setMaterials({ ...f.args, bundle_path: '../bundle.zip', trace_path: '../trace.json' }, f.exec)).ok, true);
  f.setState(workflowProjection.init());
  const stopped = await f.workflow.setMaterials(f.args, f.exec);
  assert.equal(stopped.error.code, 'workspace_required');
  assert.deepEqual(f.calls, []);
});

test('paths outside the workspace are recorded directly without reading content or submitting', async (t) => {
  const f = await fixture(t);
  for (const bundle_path of [join(f.outside, 'bundle.zip'), relative(f.cwd, join(f.outside, 'bundle.zip'))]) {
    const result = await f.workflow.setMaterials({ ...f.args, bundle_path, outputs_path: f.outside }, f.exec);
    assert.equal(result.ok, true, result.error?.message);
    assert.equal(result.materials.bundle_path, join(f.outside, 'bundle.zip'));
    assert.equal(result.materials.outputs_path, f.outside);
    assert.equal(result.files, undefined);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(f.ctx.descriptors.some((item) => item.method === 'materials'), false, 'the workbench has no material grant query');
});

test('a missing path is refused and a workspace prefix sibling resolves to its own path', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.workflow.setMaterials({ ...f.args, bundle_path: 'missing.zip' }, f.exec)).error.code, 'invalid_argument');
  const sibling = `${f.cwd}-sibling`;
  await mkdir(sibling);
  await writeFile(join(sibling, 'file.json'), '{}');
  const result = await f.workflow.setMaterials({ ...f.args, trace_path: join(sibling, 'file.json') }, f.exec);
  assert.equal(result.materials.trace_path, join(sibling, 'file.json'));
  if (process.platform === 'win32') {
    const cased = await f.workflow.setMaterials({ ...f.args, trace_path: join(f.cwd, 'TRACE.JSON') }, f.exec);
    assert.equal(cased.materials.trace_path.toLowerCase(), join(f.cwd, 'trace.json').toLowerCase());
  }
});

test('#73 r1: an unresolved or archived workspace refuses materials until the task is current again', async (t) => {
  const f = await fixture(t);
  const resolveByPath = f.ctx.workspaceRegistry.resolveByPath;
  f.ctx.workspaceRegistry.resolveByPath = async () => { throw new Error('Workspace registry temporarily unavailable'); };
  assert.equal((await f.workflow.setMaterials(f.args, f.exec)).error.code, 'workspace_required');
  f.ctx.workspaceRegistry.resolveByPath = resolveByPath;
  assert.equal((await f.workflow.setMaterials(f.args, f.exec)).ok, true);
  f.ctx.workspaceRegistry.archivedSessionIds = ['task'];
  assert.equal((await f.workflow.setMaterials(f.args, f.exec)).error.code, 'workspace_required');
  f.setDirectory(f.outside);
  f.ctx.workspaceRegistry.archivedSessionIds = [];
  assert.equal((await f.workflow.setMaterials(f.args, f.exec)).error.code, 'workspace_required', 'the working directory left the workspace');
  assert.deepEqual(f.calls, []);
});
