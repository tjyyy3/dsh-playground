import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createControllerLifecycle } from '../lib/controller/lifecycle.js';
import { controllerKey } from '../lib/controller/projection.js';
import { createSubmissionOverview } from '../lib/submission/overview.js';

// Run with node scripts/bench.mjs. All services and platform rows are local fixtures.
const root = fileURLToPath(new URL('../', import.meta.url));
const client = await readFile(new URL('../client.js', import.meta.url));
const projectionReadDelayMs = 2;
const workspaceId = 'benchmark-workspace';
const controllerId = 'benchmark-controller';
const baseUrl = 'https://benchmark.invalid/api';
const epoch = Date.parse('2026-12-09T00:00:00Z');

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const round = (value) => Number(value.toFixed(3));
  const middle = Math.floor(sorted.length / 2);
  return {
    samples: samples.length,
    minMs: round(sorted[0]),
    medianMs: round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
    meanMs: round(samples.reduce((sum, value) => sum + value, 0) / samples.length),
    maxMs: round(sorted.at(-1)),
  };
}

async function measureAsync(operation, iterations) {
  const samples = [];
  for (let index = 0; index < iterations; index++) {
    const start = performance.now();
    await operation();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

const controllerInspect = [];
for (const sessions of [10, 50, 200]) {
  const sessionIds = Array.from({ length: sessions }, (_, index) => index === sessions - 1 ? controllerId : `benchmark-session-${index}`);
  let projectionReads = 0;
  const lifecycle = createControllerLifecycle({
    ctx: {
      workspaceRegistry: {
        list: () => [{ id: workspaceId, path: root, sessionIds }],
        archivedSessionIds: [],
      },
      sessionController: {
        async projections({ sessionId }) {
          projectionReads++;
          await setTimeout(projectionReadDelayMs);
          return { kind: 'sequenced', values: {
            [controllerKey]: sessionId === controllerId ? { workspaceId, sessionId } : null,
            playgroundTask: {}, sessionListMetadata: { blank: false },
          } };
        },
      },
    },
    getService: () => undefined,
  });
  // Validate and warm up before timing, including scanning every session.
  assert.deepEqual(await lifecycle.inspect({ workspaceId }), {
    kind: 'existing',
    sessionId: controllerId,
    archived: false,
    blank: false,
    controllers: [{ sessionId: controllerId, archived: false, blank: false, index: 1 }],
    codex: 'unavailable',
    delegation: 'unavailable',
  });
  assert.equal(projectionReads, sessions);
  controllerInspect.push({ sessions, ...await measureAsync(() => lifecycle.inspect({ workspaceId }), 5) });
  assert.equal(projectionReads, sessions * 6);
}

const submissionHistorySummary = [];
const exec = { signal: new AbortController().signal };
for (const rowCount of [100, 1000, 5000]) {
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    attemptId: index + 1, authorId: 'benchmark-user', challengeId: `benchmark-challenge-${index % 50}`,
    paper: `Benchmark challenge ${index % 50}`, time: new Date(epoch + index * 60_000).toISOString(),
    method: 'submitted', status: 'scored', execStatus: 'success', bundleStatus: 'uploaded',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: index % 101 },
  }));
  const overview = createSubmissionOverview({
    baseUrl,
    currentToken: async () => 'benchmark-token',
    getCurrentUser: async () => ({ authenticated: true, user: { id: 'benchmark-user' } }),
    getUserSubmissions: async () => rows,
  });
  const warmup = await overview.historySummary(exec);
  assert.equal(Object.keys(warmup.byId).length, 50);
  submissionHistorySummary.push({ rows: rowCount, challenges: 50, ...await measureAsync(() => overview.historySummary(exec), 10) });
}

const controllerTasks = { kind: 'ready', rows: Array.from({ length: 100 }, (_, index) => {
  const state = ['running', 'settled', 'ended', 'unknown'][index % 4];
  return {
    childId: `benchmark-child-${index}`, createdAt: new Date(epoch + index * 60_000).toISOString(),
    mode: index % 2 ? 'external' : 'continuable', provider: index % 2 ? 'codex' : 'dsh',
    label: `基准任务 ${index}`, challenge: { id: `benchmark-challenge-${index % 50}`, title: `Benchmark challenge ${index % 50}`, baseUrl },
    state,
    ...(state === 'running' && { activeSince: epoch + index * 60_000, activity: { phase: 'tool-running', toolName: 'playground_task' } }),
    ...(state === 'settled' && { terminalText: 'Local synthetic result: implementation complete; offline checks passed.', noticeIsHistorical: true, noticeStopReason: 'completed' }),
    ...(state === 'ended' && { liveEnd: { stopReason: 'completed', lastAssistantMessage: 'Local synthetic result: implementation complete; offline checks passed.' } }),
  };
}) };
const payload = JSON.stringify(controllerTasks);
assert.deepEqual(JSON.parse(payload), controllerTasks);
const cloneSamples = [];
for (let index = 0; index < 100; index++) {
  const start = performance.now();
  JSON.parse(JSON.stringify(controllerTasks));
  cloneSamples.push(performance.now() - start);
}

console.log(JSON.stringify({
  client: { rawBytes: client.byteLength, gzipBytes: gzipSync(client).byteLength },
  controllerInspect: { projectionReadDelayMs, results: controllerInspect },
  submissionHistorySummary,
  controllerTasks: { rows: controllerTasks.rows.length, jsonBytes: Buffer.byteLength(payload), gzipBytes: gzipSync(payload).byteLength, clone: summarize(cloneSamples) },
}, null, 2));
