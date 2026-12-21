import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createCatalog } from '../lib/catalog.js';
import { createPlaygroundCli } from '../lib/cli.js';
import { createCompetitionSchedulesReader } from '../lib/competition-schedules.js';
import { createControllerLifecycle } from '../lib/controller/lifecycle.js';
import { controllerKey } from '../lib/controller/projection.js';
import { createHomeReader } from '../lib/home.js';
import { createReadCache } from '../lib/read-cache.js';
import { createSubmissionHandoff } from '../lib/submission/handoff.js';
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
  const percentile = (p) => {
    if (sorted.length === 1) return sorted[0];
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, index)];
  };
  const middle = Math.floor(sorted.length / 2);
  const p50 = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    samples: samples.length,
    minMs: round(sorted[0]),
    medianMs: round(p50),
    p50Ms: round(p50),
    p95Ms: round(percentile(95)),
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

const benchTemp = await mkdtemp(join(tmpdir(), 'playground-bench-'));
const benchApiDelayMs = 20;
const benchScheduleBundleDelayMs = 35;
const benchCliDelayMs = 25;
let readPathSpans;
try {
  const scheduleHtml = '<!doctype html><head><script type="module" src="/assets/bench-entry.js"></script></head>';
  const scheduleBundle = `
    const slots = Object.freeze([{key: "a", challengeId: "bench-c1"}, {key: "b", challengeId: "bench-c2"}]);
    const bohrPeriods = Object.freeze([
      {slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots},
    ].map(period => Object.freeze({
      ...period,
      challengeIds: Object.freeze(period.slots.map(slot => slot.challengeId).filter(Boolean)),
    })));
    const sfPeriods = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQuestions = [{code: "Q1", period: "p1", direction: "optics", challengeId: "bench-sf1"}];
    const pkuTracks = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuUnits = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "bench-pku1"}]}];
  ` + '\n// ' + 'x'.repeat(64 * 1024);

  // 1. Schedule fetch/parse: cold miss vs warm memory vs cold-restart disk SWR
  const scheduleDiskDir = join(benchTemp, 'schedules');
  const scheduleColdSamples = [];
  const scheduleWarmSamples = [];
  const scheduleDiskRestartSamples = [];
  for (let index = 0; index < 5; index++) {
    const coldCache = createReadCache({ diskDir: scheduleDiskDir });
    coldCache.invalidate({ deleteDisk: true });
    await coldCache.flush();
    const reader = createCompetitionSchedulesReader({
      baseUrl,
      readCache: coldCache,
      async readText(url) {
        await setTimeout(url.pathname.endsWith('.js') ? benchScheduleBundleDelayMs : 5);
        return url.pathname.endsWith('.js') ? scheduleBundle : scheduleHtml;
      },
    });
    const t0 = performance.now();
    const coldRes = await reader.read({ revalidate: true });
    scheduleColdSamples.push(performance.now() - t0);
    assert.equal(coldRes['bohr-product']?.periods?.length, 1);
    await reader.flush();

    const t1 = performance.now();
    await reader.read({ revalidate: false });
    scheduleWarmSamples.push(performance.now() - t1);

    // Cold restart with fresh memory cache hitting persistent Disk SWR (past freshMs=0 -> stale disk return + background revalidation)
    const restartCache = createReadCache({ diskDir: scheduleDiskDir });
    const restarted = createCompetitionSchedulesReader({
      baseUrl,
      readCache: restartCache,
      freshMs: 0,
      async readText(url) {
        await setTimeout(url.pathname.endsWith('.js') ? benchScheduleBundleDelayMs : 5);
        return url.pathname.endsWith('.js') ? scheduleBundle : scheduleHtml;
      },
    });
    const t2 = performance.now();
    const diskRes = await restarted.read({ revalidate: true });
    scheduleDiskRestartSamples.push(performance.now() - t2);
    assert.equal(diskRes['bohr-product']?.periods?.length, 1);
    assert.ok(restarted.pendingRevalidation?.(), 'disk SWR must trigger background revalidation');
    await restarted.pendingRevalidation?.();
  }

  // 2. Home overview: cold miss vs warm memory vs cold-restart disk SWR
  const homeDiskDir = join(benchTemp, 'home');
  const makeHomeClient = (readCache) => ({
    baseUrl,
    readCache,
    async getChallengeFacets() { await setTimeout(benchApiDelayMs); return { total: 42, attempts: 1200, disciplines: { physics: 20, chemistry: 22 } }; },
    async getPublicParticipation() { await setTimeout(benchApiDelayMs); return 310; },
    async getPublicDiscussionCount() { await setTimeout(benchApiDelayMs); return 18; },
    async noticeHub() { await setTimeout(benchApiDelayMs); return []; },
    async listCompetitions() { await setTimeout(benchApiDelayMs); return { items: [{ id: 1, slug: 's4', name: 'Season 4', status: 'active' }] }; },
    async getCompetitionSchedules() { await setTimeout(benchScheduleBundleDelayMs); return {}; },
    async listChallenges() { await setTimeout(benchApiDelayMs); return { items: [{ id: 'bench-1', title: 'Bench Challenge', attempts: 5 }] }; },
    async getPublicFeed() { await setTimeout(benchApiDelayMs); return [{ text: 'Recent activity', time: '2026-12-09T00:00:00Z' }]; },
  });
  const homeColdSamples = [];
  const homeWarmSamples = [];
  const homeDiskRestartSamples = [];
  for (let index = 0; index < 5; index++) {
    const cache = createReadCache({ diskDir: homeDiskDir });
    cache.invalidate({ deleteDisk: true });
    await cache.flush();
    const home = createHomeReader(makeHomeClient(cache), { readCache: cache });
    const t0 = performance.now();
    const snap = await home.snapshot();
    homeColdSamples.push(performance.now() - t0);
    assert.equal(snap.ok, true);
    await cache.flush();

    const t1 = performance.now();
    const warmSnap = await home.snapshot();
    homeWarmSamples.push(performance.now() - t1);
    assert.equal(warmSnap.ok, true);

    // Cold restart past freshMs=0 exercises true Disk SWR (immediate stale return + background revalidation)
    const restartCache = createReadCache({ diskDir: homeDiskDir });
    const restartedHome = createHomeReader(makeHomeClient(restartCache), { readCache: restartCache, freshMs: 0 });
    const t2 = performance.now();
    const swrSnap = await restartedHome.snapshot();
    homeDiskRestartSamples.push(performance.now() - t2);
    assert.equal(swrSnap.ok, true);
    assert.equal(swrSnap.stats.knights, 310);
    await setTimeout(benchScheduleBundleDelayMs + benchApiDelayMs + 10);
    await restartCache.flush();
  }

  // 3. Catalog competition switch: cold miss vs warm SWR cache hit
  const catalogDiskDir = join(benchTemp, 'catalog');
  const catalogColdSamples = [];
  const catalogWarmSamples = [];
  const catalogCache = createReadCache({ diskDir: catalogDiskDir });
  const catalogClient = {
    baseUrl,
    readCache: catalogCache,
    async currentToken() { return ''; },
    async listCompetitions() { await setTimeout(benchApiDelayMs); return { items: [] }; },
    async getChallengeFacets() { await setTimeout(benchApiDelayMs); return { total: 20, disciplines: { physics: 20 } }; },
    async listChallenges(params) {
      await setTimeout(benchApiDelayMs);
      return { total: 20, page: 1, perPage: 20, pages: 1, hasMore: false, items: [{ id: `cat-${params.season || params.tag || 'all'}`, title: 'Bench', status: 'open' }] };
    },
    async getChallenge(id) { await setTimeout(benchApiDelayMs); return { id, title: id, status: 'open', content: 'Bench statement' }; },
    async getCompetitionSchedules() { return {}; },
  };
  const { catalog } = createCatalog({ client: catalogClient, readCache: catalogCache });
  for (let index = 0; index < 5; index++) {
    const args = { season: `bench-season-${index}`, per_page: 20 };
    const t0 = performance.now();
    const cold = await catalog(args, exec);
    catalogColdSamples.push(performance.now() - t0);
    assert.equal(cold.ok, true);

    const t1 = performance.now();
    const warm = await catalog(args, exec);
    catalogWarmSamples.push(performance.now() - t1);
    assert.equal(warm.ok, true);
  }

  // 4. Submissions history summary: cold miss vs warm private-scoped cache hit
  const historyRows = Array.from({ length: 500 }, (_, index) => ({
    attemptId: index + 1, authorId: 'benchmark-user', challengeId: `benchmark-challenge-${index % 50}`,
    paper: `Benchmark challenge ${index % 50}`, time: new Date(epoch + index * 60_000).toISOString(),
    method: 'submitted', status: 'scored', execStatus: 'success', bundleStatus: 'uploaded',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: index % 101 },
  }));
  const historyColdSamples = [];
  const historyWarmSamples = [];
  for (let index = 0; index < 5; index++) {
    const historyCache = createReadCache({ diskDir: null });
    const overview = createSubmissionOverview({
      baseUrl,
      readCache: historyCache,
      currentToken: async () => 'benchmark-token',
      getCurrentUser: async () => ({ authenticated: true, user: { id: 'benchmark-user' } }),
      getUserSubmissions: async () => { await setTimeout(benchApiDelayMs); return historyRows; },
    }, { readCache: historyCache });
    const t0 = performance.now();
    const cold = await overview.historySummary(exec);
    historyColdSamples.push(performance.now() - t0);
    assert.equal(Object.keys(cold.byId).length, 50);

    const t1 = performance.now();
    const warm = await overview.historySummary(exec);
    historyWarmSamples.push(performance.now() - t1);
    assert.equal(Object.keys(warm.byId).length, 50);
  }

  // 5. Submit preview + CLI authStatus: cold spawn/fetch vs warm TTL cache hit
  const fakeCliScript = join(benchTemp, 'fake-cli.mjs');
  const fakeCredPath = join(benchTemp, 'credentials.env');
  await writeFile(fakeCredPath, 'PLAYGROUND_TOKEN=bench-token\n');
  await writeFile(fakeCliScript, `#!/usr/bin/env node\nsetTimeout(() => console.log(JSON.stringify({ authenticated: true, user: { id: "benchmark-user" } })), ${benchCliDelayMs});\n`);
  let fakeCliPath = fakeCliScript;
  if (process.platform === 'win32') {
    fakeCliPath = join(benchTemp, 'fake-cli.cmd');
    await writeFile(fakeCliPath, `@echo off\r\n"${process.execPath}" "${fakeCliScript}" %*\r\n`);
  } else {
    await chmod(fakeCliScript, 0o755);
  }

  const previewColdSamples = [];
  const previewWarmSamples = [];
  const cliAuthColdSamples = [];
  const cliAuthWarmSamples = [];
  for (let index = 0; index < 5; index++) {
    const cli = createPlaygroundCli({ command: fakeCliPath, credentialsPath: fakeCredPath, baseUrl });
    const tCli0 = performance.now();
    const coldAuth = await cli.authStatus();
    cliAuthColdSamples.push(performance.now() - tCli0);
    assert.equal(coldAuth.authenticated, true);

    const tCli1 = performance.now();
    const warmAuth = await cli.authStatus();
    cliAuthWarmSamples.push(performance.now() - tCli1);
    assert.equal(warmAuth.authenticated, true);

    const previewCache = createReadCache({ diskDir: null });
    const handoffClient = {
      baseUrl,
      readCache: previewCache,
      async getChallenge(id) {
        const outcome = await previewCache.read(
          { namespace: 'bench-preview-challenge', key: id, baseUrl, visibility: 'public', scopeHash: 'anon', persist: false },
          async () => { await setTimeout(benchApiDelayMs); return { id, title: 'Bench', status: 'open', content: 'Open statement' }; },
          { freshMs: 60_000 },
        );
        return outcome.value;
      },
    };
    const handoff = createSubmissionHandoff({
      ctx: {},
      client: handoffClient,
      current: () => ({ task: { challengeId: 'bench-c1', mode: 'participate', baseUrl } }),
      requireAuth: async () => ({ authenticated: true, user: { id: 'benchmark-user', name: 'Bench' } }),
      sessionToken: async () => 'benchmark-token',
      livePolicy: async () => ({
        policy: { askFirst: false, reasons: [], challengeState: 'open' },
        counts: { scope: 'current_account', date: '2026-12-09', total: 0, counted: 0, lifetime: 0 },
        limits: [],
      }),
      isController: () => false,
      resolveMaterials: async () => ({ access: { cwd: root, workspaceId, workspaceRoot: root, resolveAll: async () => [], references: () => [] }, materials: {} }),
      materialFailure: (error) => ({ ok: false, error: { code: error.code || 'failed', message: error.message } }),
      record: async () => {},
    });
    const previewExec = { agent: { id: 'bench-agent', session: {} }, signal: exec.signal };
    const tPrev0 = performance.now();
    const coldPreview = await handoff.requestSubmission({ action: 'preview' }, previewExec);
    previewColdSamples.push(performance.now() - tPrev0);
    assert.equal(coldPreview.ok, true);

    const tPrev1 = performance.now();
    const warmPreview = await handoff.requestSubmission({ action: 'preview' }, previewExec);
    previewWarmSamples.push(performance.now() - tPrev1);
    assert.equal(warmPreview.ok, true);
  }

  readPathSpans = {
    mockedDelaysMs: { api: benchApiDelayMs, scheduleBundle: benchScheduleBundleDelayMs, cli: benchCliDelayMs },
    schedule: {
      cold: summarize(scheduleColdSamples),
      warmMemory: summarize(scheduleWarmSamples),
      coldRestartDiskSwr: summarize(scheduleDiskRestartSamples),
    },
    home: {
      cold: summarize(homeColdSamples),
      warmMemory: summarize(homeWarmSamples),
      coldRestartDiskSwr: summarize(homeDiskRestartSamples),
    },
    catalogSwitch: {
      cold: summarize(catalogColdSamples),
      warmCache: summarize(catalogWarmSamples),
    },
    submissionsHistory: {
      cold: summarize(historyColdSamples),
      warmCache: summarize(historyWarmSamples),
    },
    submitPreview: {
      previewCold: summarize(previewColdSamples),
      previewWarm: summarize(previewWarmSamples),
      cliAuthStatusCold: summarize(cliAuthColdSamples),
      cliAuthStatusWarm: summarize(cliAuthWarmSamples),
    },
  };
} finally {
  await rm(benchTemp, { recursive: true, force: true });
}

console.log(JSON.stringify({
  client: { rawBytes: client.byteLength, gzipBytes: gzipSync(client).byteLength },
  controllerInspect: { projectionReadDelayMs, results: controllerInspect },
  submissionHistorySummary,
  controllerTasks: { rows: controllerTasks.rows.length, jsonBytes: Buffer.byteLength(payload), gzipBytes: gzipSync(payload).byteLength, clone: summarize(cloneSamples) },
  readPathSpans,
}, null, 2));
