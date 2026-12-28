import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCatalog } from '../lib/catalog.js';
import { createPlaygroundCli } from '../lib/cli.js';
import { readCompetitionNotices } from '../lib/competition-notices.js';
import { createCompetitionSchedulesReader } from '../lib/competition-schedules.js';
import { createHomeReader } from '../lib/home.js';
import { ANON_SCOPE, createReadCache, defaultReadCacheDir, READ_CACHE_SCHEMA_VERSION, scopeHashFor } from '../lib/read-cache.js';
import { createSubmissionHandoff } from '../lib/submission/handoff.js';
import { createSubmissionOverview } from '../lib/submission/overview.js';

async function tempCacheDir(t, prefix = 'playground-read-cache-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }));
  return dir;
}

test('defaultReadCacheDir honors explicit env override, off flag, and test-runner safety', () => {
  assert.equal(defaultReadCacheDir({ env: { PLAYGROUND_READ_CACHE_DIR: 'off' }, argv: ['node', 'app.js'] }), null);
  assert.equal(defaultReadCacheDir({ env: { PLAYGROUND_READ_CACHE_DIR: 'false' }, argv: ['node', 'app.js'] }), null);
  const custom = join(tmpdir(), 'custom-playground-cache');
  assert.equal(defaultReadCacheDir({ env: { PLAYGROUND_READ_CACHE_DIR: custom }, argv: ['node', 'foo.test.mjs'] }), custom);
  assert.equal(defaultReadCacheDir({ env: {}, argv: ['node', 'test/read-cache.test.mjs'] }), null);
  const prod = defaultReadCacheDir({ env: { LOCALAPPDATA: join(tmpdir(), 'fake-local') }, argv: ['node', 'index.js'], platform: 'win32' });
  assert.equal(prod, join(tmpdir(), 'fake-local', 'dsh-playground', 'read-cache'));
});

test('singleflight coalesces concurrent reads and isolates per-caller AbortSignal', async () => {
  const cache = createReadCache({ diskDir: null });
  let calls = 0;
  const gate = Promise.withResolvers();
  const descriptor = { namespace: 'test', key: 'sf', baseUrl: 'https://example.test/api', visibility: 'public' };
  const fetcher = async () => {
    calls += 1;
    return gate.promise;
  };
  const abortA = new AbortController();
  const pA = cache.read(descriptor, fetcher, { freshMs: 10_000, signal: abortA.signal });
  const pB = cache.read(descriptor, fetcher, { freshMs: 10_000 });
  assert.equal(calls, 1);

  abortA.abort(Object.assign(new Error('cancelled-a'), { name: 'AbortError' }));
  await assert.rejects(pA, /cancelled-a/);

  gate.resolve({ ok: true, count: 7 });
  const resultB = await pB;
  assert.deepEqual(resultB.value, { ok: true, count: 7 });
  assert.equal(calls, 1);
  assert.equal(cache.stats().coalesced, 1);
});

test('disk SWR lifecycle: cold miss -> fresh hit -> stale-while-revalidate -> cold restart -> stale-if-error', async (t) => {
  const diskDir = await tempCacheDir(t);
  let clock = 1_000_000;
  const cache1 = createReadCache({ diskDir, now: () => clock });
  const descriptor = {
    namespace: 'catalog',
    key: 'list:1',
    baseUrl: 'https://play.example.test/api/',
    visibility: 'public',
  };
  let version = 0;
  const fetcher = async () => ({ version: ++version });

  // 1. Cold miss writes to disk
  const cold = await cache1.read(descriptor, fetcher, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000 });
  assert.equal(cold.hit, false);
  assert.equal(cold.source, 'network');
  assert.deepEqual(cold.value, { version: 1 });
  await cache1.flush();

  // 2. Warm fresh hit (no fetcher call)
  clock += 500;
  const fresh = await cache1.read(descriptor, fetcher, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000 });
  assert.equal(fresh.hit, true);
  assert.equal(fresh.stale, false);
  assert.deepEqual(fresh.value, { version: 1 });
  assert.equal(version, 1);

  // 3. Cold restart with new cache instance hits disk SWR when stale
  clock += 1500; // age = 2000ms (between freshMs=1000 and staleMs=5000)
  const cache2 = createReadCache({ diskDir, now: () => clock });
  const swr = await cache2.read(descriptor, fetcher, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000 });
  assert.equal(swr.hit, true);
  assert.equal(swr.stale, true);
  assert.equal(swr.revalidating, true);
  assert.equal(swr.source, 'disk');
  assert.deepEqual(swr.value, { version: 1 });
  await swr.revalidation;
  await cache2.flush();
  assert.equal(version, 2);

  // Next read sees updated version=2
  const updated = await cache2.read(descriptor, fetcher, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000 });
  assert.equal(updated.hit, true);
  assert.equal(updated.stale, false);
  assert.deepEqual(updated.value, { version: 2 });

  // 4. Expired beyond staleMs + failing network -> stale-if-error returns cached value safely
  clock += 6000; // age = 6000ms (> staleMs=5000, < staleIfErrorMs=10_000)
  const failing = async () => { throw new Error('upstream 503'); };
  const sie = await cache2.read(descriptor, failing, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000 });
  assert.equal(sie.hit, true);
  assert.equal(sie.stale, true);
  assert.equal(sie.staleIfError, true);
  assert.deepEqual(sie.value, { version: 2 });

  // 5. Explicit refresh: true fails loudly when staleIfErrorOnRefresh is false
  await assert.rejects(
    cache2.read(descriptor, failing, { freshMs: 1000, staleMs: 5000, staleIfErrorMs: 10_000, refresh: true }),
    /upstream 503/,
  );
});

test('4-layer isolation: cross-account, cross-baseUrl, no raw tokens on disk, generation drop, corrupt envelope purge', async (t) => {
  const diskDir = await tempCacheDir(t);
  const cache = createReadCache({ diskDir });
  const secretTokenA = 'pg_secret_token_alpha_99999';
  const secretTokenB = 'pg_secret_token_beta_88888';
  const scopeA = scopeHashFor(secretTokenA);
  const scopeB = scopeHashFor(secretTokenB);
  assert.match(scopeA, /^[a-f0-9]{16}$/);
  assert.notEqual(scopeA, scopeB);

  // Layer 1 & 2: Account A private entry cannot be read by Account B, anon, or another baseUrl
  await cache.read(
    { namespace: 'profile', key: 'me', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeA },
    async () => ({ owner: 'alpha' }),
    { freshMs: 60_000 },
  );
  await cache.flush();

  // Verify ZERO raw tokens appear in any filename or file content on disk
  const diskFiles = await readdir(diskDir);
  assert.equal(diskFiles.length, 1);
  for (const name of diskFiles) {
    assert.ok(!name.includes(secretTokenA));
    const raw = await readFile(join(diskDir, name), 'utf8');
    assert.ok(!raw.includes(secretTokenA), 'raw token must never be written to disk');
    const parsed = JSON.parse(raw);
    assert.equal(parsed.schemaVersion, READ_CACHE_SCHEMA_VERSION);
    assert.equal(parsed.scopeHash, scopeA);
  }

  // Account B gets its own fetch, never Account A's data
  let bCalls = 0;
  const fromB = await cache.read(
    { namespace: 'profile', key: 'me', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeB },
    async () => ({ owner: 'beta', calls: ++bCalls }),
    { freshMs: 60_000 },
  );
  assert.deepEqual(fromB.value, { owner: 'beta', calls: 1 });
  assert.equal(fromB.hit, false);

  // Signed-out / invalid private scope refuses cache read/write completely
  let signedOutCalls = 0;
  const signedOut1 = await cache.read(
    { namespace: 'profile', key: 'me', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: ANON_SCOPE },
    async () => ({ owner: 'none', calls: ++signedOutCalls }),
    { freshMs: 60_000 },
  );
  const signedOut2 = await cache.read(
    { namespace: 'profile', key: 'me', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: ANON_SCOPE },
    async () => ({ owner: 'none', calls: ++signedOutCalls }),
    { freshMs: 60_000 },
  );
  assert.equal(signedOut1.hit, false);
  assert.equal(signedOut2.hit, false);
  assert.equal(signedOutCalls, 2);

  // Different baseUrl never reads prod.example's cache
  const otherBase = await cache.read(
    { namespace: 'profile', key: 'me', baseUrl: 'https://staging.example/api', visibility: 'private', scopeHash: scopeA },
    async () => ({ owner: 'staging-alpha' }),
    { freshMs: 60_000 },
  );
  assert.deepEqual(otherBase.value, { owner: 'staging-alpha' });
  assert.equal(otherBase.hit, false);

  // Layer 3: Generation invalidation drops stale in-flight write
  const slowGate = Promise.withResolvers();
  const inFlight = cache.read(
    { namespace: 'profile', key: 'gen-test', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeA },
    () => slowGate.promise,
    { freshMs: 60_000 },
  );
  cache.invalidate({ baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeA });
  slowGate.resolve({ stale: true });
  await inFlight;
  await cache.flush();
  assert.equal(cache.peek({ namespace: 'profile', key: 'gen-test', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeA }), undefined);
  assert.ok(cache.stats().staleInFlightDropped >= 1);

  // Layer 4: Corrupt or mismatched disk envelope is silently ignored and purged
  const corruptDir = await tempCacheDir(t, 'playground-corrupt-');
  const writer = createReadCache({ diskDir: corruptDir });
  const desc = { namespace: 'pub', key: 'item', baseUrl: 'https://prod.example/api', visibility: 'public' };
  await writer.read(desc, async () => ({ v: 1 }), { freshMs: 60_000 });
  await writer.flush();
  const [savedFile] = await readdir(corruptDir);
  const fullPath = join(corruptDir, savedFile);

  // Corrupt JSON
  await writeFile(fullPath, '{not valid json', 'utf8');
  const readerCorrupt = createReadCache({ diskDir: corruptDir });
  assert.equal(await readerCorrupt.peekAsync(desc), undefined);
  assert.equal(readerCorrupt.stats().diskCorruptPurged, 1);
  assert.deepEqual(await readdir(corruptDir), []);

  // Mismatched schemaVersion / baseUrl
  await writer.read(desc, async () => ({ v: 2 }), { freshMs: 60_000, refresh: true });
  await writer.flush();
  const [savedFile2] = await readdir(corruptDir);
  const fullPath2 = join(corruptDir, savedFile2);
  const rawEnv = JSON.parse(await readFile(fullPath2, 'utf8'));
  await writeFile(fullPath2, JSON.stringify({ ...rawEnv, baseUrl: 'https://evil.example/api' }), 'utf8');
  const readerMismatch = createReadCache({ diskDir: corruptDir });
  assert.equal(await readerMismatch.peekAsync(desc), undefined);
  assert.equal(readerMismatch.stats().diskCorruptPurged, 1);
  assert.deepEqual(await readdir(corruptDir), []);
});

test('competition-schedules disk SWR hydrates cold restarts without re-downloading the bundle and retains stale-if-error', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-sched-');
  let clock = Date.parse('2026-11-10T12:00:00+08:00');
  t.mock.method(Date, 'now', () => clock);

  const html = '<!doctype html><head><script type="module" src="/assets/bundle-v1.js"></script></head>';
  const bundle = `
    const slots = Object.freeze([{key: "a", challengeId: "weekly-1"}]);
    const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
      .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
    const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
    function sfJoin() { return sfP.map((p) => sfQ.filter((q) => q.period === p.key)); }
    const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
    const fiP = [{key: "p1", name: {zh: "预赛阶段", en: "Preliminary round"}, openAt: "2026-12-21T20:00+08:00", endAt: "2026-12-28T20:00+08:00"}];
    const fiD = [{key: "quantum", title: {zh: "量子计算", en: "Quantum computing"}, summary: {zh: "量子", en: "Quantum"}}];
    const fiQ = [{code: "F01", period: "p1", direction: "quantum", challengeId: "fi-1", summary: {zh: "简介"}, resources: "GPU"}];
    function fiJoin() { return fiP.map((p) => fiQ.filter((q) => q.period === p.key)); }
    const overviewCards = [{id: "quantum-disk", track: "research", title: "量子磁盘赛", titleEn: "Quantum Disk Contest", description: "来自磁盘缓存", enterTarget: "competition/quantum-disk"}];
  `;

  // Cold start populates disk
  const calls1 = [];
  const reader1 = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    async readText(url) {
      calls1.push(url.pathname);
      return url.pathname.endsWith('.js') ? bundle : html;
    },
  });
  const first = await reader1.read({ revalidate: true, includeOverview: true });
  assert.deepEqual(first['bohr-product'].periods[0].challengeIds, ['weekly-1']);
  assert.equal(first.overview.length, 1);
  assert.equal(first.overview[0].id, 'quantum-disk');
  assert.deepEqual(calls1, ['/contests', '/assets/bundle-v1.js']);
  await reader1.flush();

  // Cold restart within freshMs: 0 network calls (including overview)!
  clock += 60_000;
  const calls2 = [];
  const reader2 = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    async readText(url) {
      calls2.push(url.pathname);
      return url.pathname.endsWith('.js') ? bundle : html;
    },
  });
  const warmDisk = await reader2.read({ revalidate: true, includeOverview: true });
  assert.deepEqual(warmDisk['bohr-product'].periods[0].challengeIds, ['weekly-1']);
  assert.equal(warmDisk.overview[0].id, 'quantum-disk');
  assert.equal(warmDisk.overview[0].titleEn, undefined);
  assert.equal(warmDisk.overview[0].title, 'Quantum Disk Contest');
  assert.deepEqual(calls2, []);

  // Cold restart past freshMs (SWR): returns immediately AND background check skips bundle download when entry URL matches!
  clock += 10 * 60_000;
  const calls3 = [];
  const reader3 = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    async readText(url) {
      calls3.push(url.pathname);
      return url.pathname.endsWith('.js') ? bundle : html;
    },
  });
  const swrDisk = await reader3.read({ revalidate: true });
  assert.deepEqual(swrDisk['bohr-product'].periods[0].challengeIds, ['weekly-1']);
  await reader3.pendingRevalidation();
  assert.deepEqual(calls3, ['/contests'], 'background revalidation checks tiny HTML and skips downloading unchanged 2 MB bundle');

  // Outage on explicit refresh keeps disk-hydrated periods and overview as stale-if-error
  const reader4 = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    async readText() { throw new Error('offline'); },
  });
  const outage = await reader4.read({ refresh: true, includeOverview: true });
  assert.equal(outage['bohr-product'].stale, true);
  assert.deepEqual(outage['bohr-product'].periods[0].challengeIds, ['weekly-1']);
  assert.equal(outage.overviewStale, true);
  assert.equal(outage.overview[0].id, 'quantum-disk');
  assert.equal(outage.overview[0].title, 'Quantum Disk Contest');
});

test('stale disk-hydrated overview marks overviewStale and is skipped by readCompetitionNotices until revalidation succeeds', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-sched-swr-');
  let clock = Date.parse('2026-11-10T12:00:00+08:00');
  t.mock.method(Date, 'now', () => clock);

  const html = '<!doctype html><head><script type="module" src="/assets/bundle-v1.js"></script></head>';
  const bundle = `
    const slots = Object.freeze([{key: "a", challengeId: "weekly-1"}]);
    const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
      .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
    const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
    const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
    const overviewCards = [{id: "quantum-swr", track: "research", title: "量子SWR赛", titleEn: "Quantum SWR", description: "", enterTarget: "questions/quantum-swr"}];
  `;
  const makeNoticesClient = (reader) => ({
    baseUrl: 'https://play.example',
    getCompetitionSchedules: (options) => reader.read(options),
    noticeSeasons: async () => [],
    noticeHub: async () => [],
  });

  // 1. Cold start persists v1 bundle with overview.
  const writer = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async (url) => (url.pathname.endsWith('.js') ? bundle : html),
  });
  await writer.read({ revalidate: true, includeOverview: true });
  await writer.flush();

  // 2. Within freshMs (60s): disk hit is fresh (overviewStale undefined) and accepted by notices.
  clock += 60_000;
  const freshReader = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async () => { throw new Error('must not hit network while fresh'); },
  });
  const freshRead = await freshReader.read({ revalidate: true, includeOverview: true });
  assert.equal(freshRead.overviewStale, undefined);
  assert.equal(freshRead.overview[0].id, 'quantum-swr');
  assert.equal((await readCompetitionNotices(makeNoticesClient(freshReader))).sources.includes('overview'), true);

  // 3. Past freshMs (+10min, in stale SWR window): stale disk-hydrated overview sets overviewStale: true
  // and is skipped by readCompetitionNotices while background revalidation is in flight or fails.
  clock += 10 * 60_000;
  const gate = Promise.withResolvers();
  const swrReader = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async (url) => {
      await gate.promise;
      return url.pathname.endsWith('.js') ? bundle : html;
    },
  });
  const swrNotices = await readCompetitionNotices(makeNoticesClient(swrReader));
  assert.equal(swrNotices.sources.includes('overview'), false, 'stale disk-hydrated overview must not enter notices');
  assert.equal(swrNotices.items.some((item) => item.source === 'overview'), false);
  const cachedDuringPending = await swrReader.read({ revalidate: false, includeOverview: true });
  assert.equal(cachedDuringPending.overviewStale, true);
  assert.equal(cachedDuringPending.overview[0].id, 'quantum-swr');

  // Once background revalidation succeeds, overviewStale clears and notices accepts overview again.
  gate.resolve();
  await swrReader.pendingRevalidation();
  const afterRevalidate = await swrReader.read({ revalidate: false, includeOverview: true });
  assert.equal(afterRevalidate.overviewStale, undefined);
  assert.equal((await readCompetitionNotices(makeNoticesClient(swrReader))).sources.includes('overview'), true);

  // If background revalidation fails, overview stays stale and notices keeps skipping it.
  const failingSwrReader = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async () => { throw new Error('offline'); },
  });
  clock += 10 * 60_000;
  const staleBeforeFail = await failingSwrReader.read({ revalidate: true, includeOverview: true });
  assert.equal(staleBeforeFail.overviewStale, true);
  await failingSwrReader.pendingRevalidation();
  const afterFail = await failingSwrReader.read({ revalidate: false, includeOverview: true });
  assert.equal(afterFail.overviewStale, true);
  assert.equal((await readCompetitionNotices(makeNoticesClient(failingSwrReader))).sources.includes('overview'), false);
});

test('malformed replacement bundle preserves persisted overview fallback on disk across cold restarts', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-sched-fb-');
  let clock = Date.parse('2026-11-10T12:00:00+08:00');
  t.mock.method(Date, 'now', () => clock);

  const page = (entry) => `<!doctype html><head><script type="module" src="${entry}"></script></head>`;
  const makeBundle = (weeklyId, overviewCode = '') => `
    const slots = Object.freeze([{key: "a", challengeId: ${JSON.stringify(weeklyId)}}]);
    const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
      .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
    const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
    const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
    ${overviewCode}
  `;
  const v1Overview = 'const overviewCards = [{id: "quantum-persist", track: "research", title: "量子持久化赛", titleEn: "Quantum Persist", description: "", enterTarget: "questions/quantum-persist"}];';
  const v3Overview = 'const overviewCards = [{id: "quantum-v3", track: "research", title: "量子三代赛", titleEn: "Quantum V3", description: "", enterTarget: "questions/quantum-v3"}];';

  // 1. Reader 1 decodes v1 (periods + overview) and persists to disk.
  let activeEntry = '/assets/bundle-v1.js';
  const bundles = new Map([
    ['/assets/bundle-v1.js', makeBundle('weekly-1', v1Overview)],
    ['/assets/bundle-v2.js', makeBundle('weekly-2', '')], // Periods decode, overview missing/malformed.
    ['/assets/bundle-v3.js', makeBundle('weekly-3', v3Overview)],
  ]);
  const makeReader = () => createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async (url) => (url.pathname.endsWith('.js') ? bundles.get(url.pathname) : page(activeEntry)),
  });
  const reader1 = makeReader();
  const first = await reader1.read({ revalidate: true, includeOverview: true });
  assert.equal(first.overview[0].id, 'quantum-persist');
  assert.equal(first.overviewStale, undefined);
  await reader1.flush();

  // 2. Replacement bundle v2 decodes periods (weekly-2) but fails overview; persists v2 + v1 overview fallback.
  activeEntry = '/assets/bundle-v2.js';
  const afterMalformed = await reader1.read({ revalidate: true, includeOverview: true });
  assert.deepEqual(afterMalformed['bohr-product'].periods[0].challengeIds, ['weekly-2']);
  assert.equal(afterMalformed['bohr-product'].stale, undefined);
  assert.equal(afterMalformed.overview[0].id, 'quantum-persist');
  assert.equal(afterMalformed.overviewStale, true);
  await reader1.flush();

  // 3. Cold restart into a brand-new reader during an offline outage still retains the v1 overview fallback as stale.
  const offlineReader = createCompetitionSchedulesReader({
    baseUrl: 'https://play.example',
    readCache: createReadCache({ diskDir, now: () => clock }),
    readText: async () => { throw new Error('offline'); },
  });
  const hydratedOffline = await offlineReader.read({ revalidate: false, includeOverview: true });
  assert.deepEqual(hydratedOffline['bohr-product'].periods[0].challengeIds, ['weekly-2']);
  assert.equal(hydratedOffline.overview[0].id, 'quantum-persist');
  assert.equal(hydratedOffline.overviewStale, true, 'fallback hydrated from disk must never masquerade as fresh');

  const failedRefresh = await offlineReader.read({ revalidate: true, includeOverview: true });
  assert.equal(failedRefresh['bohr-product'].stale, true);
  assert.equal(failedRefresh.overview[0].id, 'quantum-persist');
  assert.equal(failedRefresh.overviewStale, true);
  const offlineNotices = await readCompetitionNotices({
    baseUrl: 'https://play.example',
    getCompetitionSchedules: (options) => offlineReader.read(options),
    noticeSeasons: async () => [],
    noticeHub: async () => [],
  });
  assert.equal(offlineNotices.sources.includes('overview'), false);

  // Repeated successful weekly refreshes cannot renew the missing overview.
  for (const days of [15, 14, 2]) {
    clock += days * 86_400_000;
    const partial = makeReader();
    await partial.read({ refresh: true, includeOverview: true });
    await partial.flush();
  }
  const expired = await makeReader().read({ revalidate: false, includeOverview: true });
  assert.deepEqual(expired['bohr-product'].periods[0].challengeIds, ['weekly-2']);
  assert.equal(expired.overview, undefined);

  // 4. Cold restart when server deploys fixed v3 recovers cleanly and clears overviewStale.
  activeEntry = '/assets/bundle-v3.js';
  const recoveredReader = makeReader();
  const recovered = await recoveredReader.read({ revalidate: true, includeOverview: true });
  assert.deepEqual(recovered['bohr-product'].periods[0].challengeIds, ['weekly-3']);
  assert.equal(recovered.overview[0].id, 'quantum-v3');
  assert.equal(recovered.overviewStale, undefined);
});

for (const [label, brokenSource] of [
  ['download failure', undefined],
  ['unparsable syntax error', 'const broken = ['],
  ['valid JS with zero decodable tables', 'const unrelated = 1;'],
]) {
  test(`completely malformed replacement bundle (${label}) persists fallbacks and never revives obsolete overview as fresh within freshMs`, async (t) => {
    const diskDir = await tempCacheDir(t, 'playground-sched-allbad-');
    let clock = Date.parse('2026-11-10T12:00:00+08:00');
    t.mock.method(Date, 'now', () => clock);

    const page = (entry) => `<!doctype html><head><script type="module" src="${entry}"></script></head>`;
    const v1Bundle = `
      const slots = Object.freeze([{key: "a", challengeId: "weekly-1"}]);
      const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
        .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
      const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
      const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
      const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
      const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
      const overviewCards = [{id: "quantum-old", track: "research", title: "旧量子赛", titleEn: "Old Quantum", description: "", enterTarget: "questions/quantum-old"}];
    `;

    // 1. Reader 1 decodes v1 and persists to disk.
    let activeEntry = '/assets/bundle-v1.js';
    const reader1 = createCompetitionSchedulesReader({
      baseUrl: 'https://play.example',
      readCache: createReadCache({ diskDir, now: () => clock }),
      readText: async (url) => {
        if (!url.pathname.endsWith('.js')) return page(activeEntry);
        if (url.pathname === '/assets/bundle-v1.js') return v1Bundle;
        if (brokenSource === undefined) throw new Error('download failed');
        return brokenSource;
      },
    });
    const first = await reader1.read({ revalidate: true, includeOverview: true });
    assert.equal(first.overview[0].id, 'quantum-old');
    assert.equal(first.overviewStale, undefined);
    await reader1.flush();

    // 2. Replacement bundle is completely malformed (0 decoded tables); persists { entryUrl: broken, snapshots: {}, fallbacks }.
    activeEntry = '/assets/bundle-broken.js';
    const afterBroken = await reader1.read({ revalidate: true, includeOverview: true });
    assert.equal(afterBroken['bohr-product'].stale, true);
    assert.deepEqual(afterBroken['bohr-product'].periods[0].challengeIds, ['weekly-1']);
    assert.equal(afterBroken.overview[0].id, 'quantum-old');
    assert.equal(afterBroken.overviewStale, true);
    await reader1.flush();

    // 3. Cold restart within freshMs (10s later) must NOT revive v1 as fresh; overview stays stale and skipped by notices.
    clock += 10_000;
    const restartReader = createCompetitionSchedulesReader({
      baseUrl: 'https://play.example',
      readCache: createReadCache({ diskDir, now: () => clock }),
      readText: async () => { throw new Error('offline'); },
    });
    const cached = await restartReader.read({ revalidate: false, includeOverview: true });
    assert.equal(cached['bohr-product'].stale, true);
    assert.deepEqual(cached['bohr-product'].periods[0].challengeIds, ['weekly-1']);
    assert.equal(cached.overview[0].id, 'quantum-old');
    assert.equal(cached.overviewStale, true);

    const revalidatedOffline = await restartReader.read({ revalidate: true, includeOverview: true });
    assert.equal(revalidatedOffline.overview[0].id, 'quantum-old');
    assert.equal(revalidatedOffline.overviewStale, true);

    const notices = await readCompetitionNotices({
      baseUrl: 'https://play.example',
      getCompetitionSchedules: (options) => restartReader.read(options),
      noticeSeasons: async () => [],
      noticeHub: async () => [],
    });
    assert.equal(notices.sources.includes('overview'), false);
    assert.equal(notices.items.some((item) => item.source === 'overview'), false);
  });
}

test('catalog readCache deduplicates concurrent reads, isolates accounts, and skips persisting gated challenges', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-cat-');
  const readCache = createReadCache({ diskDir });
  let token = '';
  let listCalls = 0;
  let detailCalls = 0;
  const gate = Promise.withResolvers();
  const client = {
    baseUrl: 'https://play.example/api',
    readCache,
    currentToken: async () => token,
    listCompetitions: async () => ({ items: [] }),
    getChallengeFacets: async () => ({ total: 2, disciplines: { physics: 2 } }),
    listChallenges: async () => {
      listCalls += 1;
      await gate.promise;
      return { total: 1, page: 1, perPage: 20, pages: 1, hasMore: false, items: [{ id: token ? `priv-${token}` : 'pub-1', title: 'Item', status: 'open' }] };
    },
    getChallenge: async (id) => {
      detailCalls += 1;
      return { id, title: id, content: 'body', contentGated: id === 'gated-1' };
    },
    getCompetitionSchedules: async () => ({}),
  };
  const { catalog, challenge } = createCatalog({ client, readCache });

  // Concurrent public catalog calls coalesce into 1 upstream listChallenges call
  const p1 = catalog({ per_page: 20 }, {});
  const p2 = catalog({ per_page: 20 }, {});
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(listCalls, 1);
  assert.deepEqual(r1.challenges.items.map((x) => x.id), ['pub-1']);
  assert.deepEqual(r2.challenges.items.map((x) => x.id), ['pub-1']);

  // Switching to authenticated account never reads anon's cache and never leaks across accounts
  token = 'token-user-a';
  const rA = await catalog({ per_page: 20 }, {});
  assert.equal(listCalls, 2);
  assert.deepEqual(rA.challenges.items.map((x) => x.id), ['priv-token-user-a']);

  token = 'token-user-b';
  const rB = await catalog({ per_page: 20 }, {});
  assert.equal(listCalls, 3);
  assert.deepEqual(rB.challenges.items.map((x) => x.id), ['priv-token-user-b']);

  // Explicit refresh bypasses fresh cache
  await catalog({ per_page: 20, refresh: true }, {});
  assert.equal(listCalls, 4);

  // Public challenge detail caches; gated challenge detail is never cached
  token = '';
  await challenge('open-1', {});
  await challenge('open-1', {});
  assert.equal(detailCalls, 1);
  const gated1 = await challenge('gated-1', {});
  const gated2 = await challenge('gated-1', {});
  assert.equal(gated1.contentGated, true);
  assert.equal(gated2.contentGated, true);
  assert.equal(detailCalls, 3);
  await readCache.flush();
});

test('home readCache persists public sections for cold-restart home_cache and isolates accountSection by scopeHash', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-home-');
  const cache1 = createReadCache({ diskDir });
  let discussionCalls = 0;
  const makeClient = (readCache) => ({
    baseUrl: 'https://play.example/api',
    readCache,
    getChallengeFacets: async () => ({ total: 5, attempts: 10, disciplines: { physics: 5 } }),
    getPublicParticipation: async () => 12,
    getPublicDiscussionCount: async () => { discussionCalls += 1; return 7; },
    noticeHub: async () => [],
    listCompetitions: async () => ({ items: [] }),
    getCompetitionSchedules: async () => ({}),
    listChallenges: async () => ({ items: [{ id: 'h1', title: 'Home 1', attempts: 1 }] }),
    getPublicFeed: async () => [{ text: 'hello' }],
  });

  const home1 = createHomeReader(makeClient(cache1), { readCache: cache1 });
  const [s1, s2] = await Promise.all([home1.section('discussions'), home1.section('discussions')]);
  assert.equal(discussionCalls, 1);
  assert.equal(s1.value, 7);
  assert.equal(s2.value, 7);
  await cache1.flush();

  // Cold restart hydrates home_cache from disk
  const cache2 = createReadCache({ diskDir });
  const home2 = createHomeReader(makeClient(cache2), { readCache: cache2 });
  const cached = await home2.cached();
  assert.equal(cached.ok, true);
  assert.equal(cached.sections.discussions.value, 7);

  // Account-scoped sections isolate user A vs user B vs signed out
  const acctA = await home2.accountSection('recent', async () => ({ latest: 101 }), { accountId: 'user-a' });
  const acctB = await home2.accountSection('recent', async () => ({ latest: 202 }), { accountId: 'user-b' });
  const acctAnon = await home2.accountSection('recent', async () => ({ latest: 303 }), {});
  assert.deepEqual(acctA.value, { latest: 101 });
  assert.deepEqual(acctB.value, { latest: 202 });
  assert.equal(acctAnon.ok, false);
  await cache2.flush();
});

test('cli.authStatus coalesces concurrent spawns, caches for 60s, busts on credential mtime/content change and authLogin', async (t) => {
  const dir = await tempCacheDir(t, 'playground-cli-auth-');
  const countFile = join(dir, 'spawns.txt');
  const credFile = join(dir, 'credentials.env');
  const script = join(dir, 'fake-cli.mjs');
  await writeFile(credFile, 'PLAYGROUND_TOKEN=token-v1\n', 'utf8');
  await writeFile(script, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(countFile)}, '1\\n');
const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'login') {
  console.log(JSON.stringify({ ok: true }));
} else {
  const cred = readFileSync(process.env.PLAYGROUND_CREDENTIALS_PATH, 'utf8').trim();
  console.log(JSON.stringify({ authenticated: true, tokenTag: cred.slice(-2) }));
}
`, 'utf8');
  await chmod(script, 0o755);

  const cli = createPlaygroundCli({ command: script, credentialsPath: credFile, baseUrl: 'https://play.example', launchWindowsJob: async (launch) => launch });
  const spawnCount = async () => (await readFile(countFile, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length;

  // Concurrent calls coalesce into 1 CLI spawn
  const [a, b] = await Promise.all([cli.authStatus(), cli.authStatus()]);
  assert.deepEqual(a, { authenticated: true, tokenTag: 'v1' });
  assert.deepEqual(b, { authenticated: true, tokenTag: 'v1' });
  assert.equal(await spawnCount(), 1);

  // Subsequent call within 60s hits cache (0 new spawns)
  assert.deepEqual(await cli.authStatus(), { authenticated: true, tokenTag: 'v1' });
  assert.equal(await spawnCount(), 1);

  // Changing credential file busts cache automatically
  await writeFile(credFile, 'PLAYGROUND_TOKEN=token-v2\n', 'utf8');
  const later = new Date(Date.now() + 2000);
  await utimes(credFile, later, later);
  assert.deepEqual(await cli.authStatus(), { authenticated: true, tokenTag: 'v2' });
  assert.equal(await spawnCount(), 2);

  // authLogin invalidates cached authStatus
  await cli.authLogin('user@example.test', 'synthetic-pw');
  assert.equal(await spawnCount(), 3);
  await cli.authStatus();
  assert.equal(await spawnCount(), 4);

  // Explicit refresh bypasses TTL
  await cli.authStatus({ refresh: true });
  assert.equal(await spawnCount(), 5);

  // Explicit empty PLAYGROUND_CREDENTIALS_PATH must NOT collide with default credentialsPath
  const emptyScript = join(dir, 'fake-cli-env.mjs');
  await writeFile(emptyScript, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(countFile)}, '1\\n');
console.log(JSON.stringify({ envPath: process.env.PLAYGROUND_CREDENTIALS_PATH ?? null }));
`, 'utf8');
  await chmod(emptyScript, 0o755);
  const envCli = createPlaygroundCli({ command: emptyScript, credentialsPath: credFile, baseUrl: 'https://play.example', launchWindowsJob: async (launch) => launch });
  const beforeEnvSpawns = await spawnCount();
  const withDefault = await envCli.authStatus();
  const withEmpty = await envCli.authStatus({ env: { PLAYGROUND_CREDENTIALS_PATH: '' } });
  assert.equal(withDefault.envPath, credFile);
  assert.equal(withEmpty.envPath, '');
  assert.equal(await spawnCount(), beforeEnvSpawns + 2, 'empty PLAYGROUND_CREDENTIALS_PATH must not hit default credentialsPath cache');
});

test('submission preview coalesces concurrent identical preview calls via singleflight', async () => {
  let challengeReads = 0;
  const gate = Promise.withResolvers();
  const handoff = createSubmissionHandoff({
    ctx: {},
    client: {
      baseUrl: 'https://play.example/api',
      async getChallenge(id) {
        challengeReads += 1;
        await gate.promise;
        return { id, title: 'Challenge', status: 'open', content: 'Open' };
      },
    },
    current: () => ({ task: { challengeId: 'c1', mode: 'participate', baseUrl: 'https://play.example/api' } }),
    requireAuth: async () => ({ authenticated: true, user: { id: 'u1', name: 'Tester' } }),
    sessionToken: async () => 'tok-1',
    livePolicy: async () => ({
      policy: { askFirst: false, reasons: [], challengeState: 'open' },
      counts: { scope: 'current_account', date: '2026-12-09', total: 0, counted: 0, lifetime: 0 },
      limits: [],
    }),
    isController: () => false,
    resolveMaterials: async () => ({ access: { cwd: '/w', workspaceId: 'w1', workspaceRoot: '/w', resolveAll: async () => [], references: () => [] }, materials: {} }),
    materialFailure: (error) => ({ ok: false, error: { code: error.code || 'failed', message: error.message } }),
    record: async () => {},
  });
  const exec = { agent: { id: 'agent-1', session: {} }, signal: new AbortController().signal };
  const p1 = handoff.requestSubmission({ action: 'preview' }, exec);
  const p2 = handoff.requestSubmission({ action: 'preview' }, exec);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.preview.previewId, r2.preview.previewId);
  assert.equal(challengeReads, 1);
});

test('submission overview historySummary uses private per-account readCache and invalidates on forgetOverview', async () => {
  const readCache = createReadCache({ diskDir: null });
  let reads = 0;
  let activeUser = 'user-1';
  const overview = createSubmissionOverview({
    baseUrl: 'https://play.example/api',
    readCache,
    currentToken: async () => `tok-${activeUser}`,
    getCurrentUser: async () => ({ authenticated: true, user: { id: activeUser } }),
    getUserSubmissions: async () => {
      reads += 1;
      return [{ attemptId: reads, authorId: activeUser, challengeId: 'c1', status: 'scored',
        scoringState: { state: 'final', scoreIsFinal: true, displayScore: 90 } }];
    },
  }, { readCache });
  const exec = { signal: new AbortController().signal };

  const first = await overview.historySummary(exec);
  const second = await overview.historySummary(exec);
  assert.equal(reads, 1);
  assert.equal(first.byId.c1.items[0].id, 1);
  assert.equal(second.byId.c1.items[0].id, 1);

  // Switching account never reads user-1's cache
  activeUser = 'user-2';
  const other = await overview.historySummary(exec);
  assert.equal(reads, 2);
  assert.equal(other.byId.c1.items[0].id, 2);

  // forgetOverview invalidates cached summary
  overview.forgetOverview('c1');
  const afterForget = await overview.historySummary(exec);
  assert.equal(reads, 3);
  assert.equal(afterForget.byId.c1.items[0].id, 3);
});

test('invalidation fences retained and concurrent disk reads immediately', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-disk-fence-');
  let clock = 5_000_000;
  const writer = createReadCache({ diskDir, now: () => clock });
  const scopeA = scopeHashFor('secret-token-a');
  const desc = {
    namespace: 'home-account',
    key: 'recent',
    baseUrl: 'https://play.example/api',
    visibility: 'private',
    scopeHash: scopeA,
  };
  await writer.read(desc, async () => ({ secret: 'old-a' }), { freshMs: 60_000 });
  await writer.flush();

  // Start a new cache instance (memory empty, disk has old-a) and invalidate BEFORE/DURING read
  clock += 1000;
  const reader = createReadCache({ diskDir, now: () => clock });
  reader.invalidate({ visibility: 'private', deleteDisk: true });
  // Immediately read without awaiting async deleteDisk: cutoff MUST reject retained disk file!
  let networkCalls = 0;
  const res = await reader.read(desc, async () => ({ secret: 'fresh-a', n: ++networkCalls }), { freshMs: 60_000 });
  assert.equal(res.hit, false);
  assert.deepEqual(res.value, { secret: 'fresh-a', n: 1 });
  assert.equal(networkCalls, 1);
  await reader.flush();

  // Concurrent disk read in flight when invalidation fires must never return or populate stale entry
  const reader2 = createReadCache({ diskDir, now: () => clock });
  const slowGate = Promise.withResolvers();
  const concurrent = reader2.read(desc, async () => slowGate.promise, { freshMs: 60_000 });
  clock += 500;
  reader2.invalidate({ visibility: 'private', deleteDisk: true });
  slowGate.resolve({ secret: 'after-invalidate' });
  const r2 = await concurrent;
  assert.deepEqual(r2.value, { secret: 'after-invalidate' });
  await reader2.flush();
});

test('competition-schedules disk cache isolates distinct base paths sharing an origin', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-sched-path-');
  const html = '<!doctype html><head><script type="module" src="/assets/bundle.js"></script></head>';
  const makeBundle = (cid) => `
    const slots = Object.freeze([{key: "a", challengeId: ${JSON.stringify(cid)}}]);
    const bohr = Object.freeze([{slug: "1", labelZh: "第一期", startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", layout: "challenges", slots}]
      .map(p => Object.freeze({ ...p, challengeIds: Object.freeze(p.slots.map(s => s.challengeId).filter(Boolean)) })));
    const sfP = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-10-21", endAt: "2026-12-31"}];
    const sfQ = [{code: "Q1", period: "p1", direction: "optics", challengeId: "sf-1"}];
    const pkuT = [{key: "science", name: {zh: "科学挑战", en: "Science"}, desc: {zh: "科学", en: "Science"}}];
    const pkuU = [{id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: "2026-10-21T16:00:00+08:00", endAt: "2026-12-31T16:00:00+08:00", challenges: [{id: "pku-1"}]}];
  `;
  const readCache = createReadCache({ diskDir });
  const readerA = createCompetitionSchedulesReader({
    baseUrl: 'https://shared.example/env-a/api',
    readCache,
    readText: async (url) => (url.pathname.endsWith('.js') ? makeBundle('env-a-id') : html),
  });
  const readerB = createCompetitionSchedulesReader({
    baseUrl: 'https://shared.example/env-b/api',
    readCache,
    readText: async (url) => (url.pathname.endsWith('.js') ? makeBundle('env-b-id') : html),
  });
  assert.deepEqual((await readerA.read())['bohr-product'].periods[0].challengeIds, ['env-a-id']);
  assert.deepEqual((await readerB.read())['bohr-product'].periods[0].challengeIds, ['env-b-id']);
  await readCache.flush();

  // Cold restarts read their own isolated base-path snapshots
  const restartCache = createReadCache({ diskDir });
  const restartA = createCompetitionSchedulesReader({
    baseUrl: 'https://shared.example/env-a/api',
    readCache: restartCache,
    readText: async () => { throw new Error('should hit disk'); },
  });
  const restartB = createCompetitionSchedulesReader({
    baseUrl: 'https://shared.example/env-b/api',
    readCache: restartCache,
    readText: async () => { throw new Error('should hit disk'); },
  });
  assert.deepEqual((await restartA.read())['bohr-product'].periods[0].challengeIds, ['env-a-id']);
  assert.deepEqual((await restartB.read())['bohr-product'].periods[0].challengeIds, ['env-b-id']);
});

test('catalog binds resolved token into upstream requests so mid-flight account switch never poisons another scope', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-cat-race-');
  const readCache = createReadCache({ diskDir });
  let liveToken = '';
  const seenTokens = [];
  const client = {
    baseUrl: 'https://play.example/api',
    readCache,
    async currentToken() {
      const snap = liveToken;
      // Flip liveToken immediately after returning snapshot to simulate concurrent login!
      if (snap === '') liveToken = 'secret-account-b';
      return snap;
    },
    listCompetitions: async (_p, opts) => { seenTokens.push(['comp', opts?.token]); return { items: [] }; },
    getChallengeFacets: async (opts) => {
      seenTokens.push(['facets', opts?.token]);
      return opts?.token ? { total: 1, disciplines: { private_disc: 1 } } : { total: 1, disciplines: { public_disc: 1 } };
    },
    listChallenges: async (_p, opts) => {
      seenTokens.push(['list', opts?.token]);
      return { total: 1, page: 1, perPage: 20, pages: 1, hasMore: false, items: [{ id: opts?.token ? `priv-${opts.token}` : 'pub-anon', title: 'Item', status: 'open' }] };
    },
    getChallenge: async (id, opts) => {
      seenTokens.push(['detail', opts?.token]);
      return { id, title: opts?.token ? `priv-${opts.token}` : 'pub-anon', content: 'body' };
    },
    getCompetitionSchedules: async () => ({}),
  };
  const { catalog, challenge } = createCatalog({ client, readCache });
  const anonList = await catalog({ per_page: 20 }, {});
  assert.deepEqual(anonList.challenges.items.map((x) => x.id), ['pub-anon']);
  assert.deepEqual(anonList.disciplineFacets?.top.map((d) => d.key), ['public_disc']);
  assert.ok(seenTokens.some(([kind]) => kind === 'facets'), 'facets call must be observed');
  assert.ok(seenTokens.every(([, tok]) => tok === ''), 'upstream calls including facets must use the bound anon token, not liveToken');

  // Subsequent authenticated call uses secret-account-b and never sees pub-anon or anon facets
  const acctList = await catalog({ per_page: 20 }, {});
  assert.deepEqual(acctList.challenges.items.map((x) => x.id), ['priv-secret-account-b']);
  assert.deepEqual(acctList.disciplineFacets?.top.map((d) => d.key), ['private_disc']);

  // Same binding for challenge detail
  liveToken = '';
  const anonDetail = await challenge('c1', {});
  assert.equal(anonDetail.title, 'pub-anon');
  const acctDetail = await challenge('c1', {});
  assert.equal(acctDetail.title, 'priv-secret-account-b');
  await readCache.flush();
});

test('submission preview isolates distinct accounts/baseUrls and isolates per-caller AbortSignal', async () => {
  let activeToken = 'token-a';
  let activeBaseUrl = 'https://prod.example/api';
  const gates = [];
  const handoff = createSubmissionHandoff({
    ctx: {},
    client: {
      get baseUrl() { return activeBaseUrl; },
      async getChallenge(id) {
        const g = Promise.withResolvers();
        gates.push(g);
        await g.promise;
        return { id, title: 'Challenge', status: 'open', content: 'Open' };
      },
    },
    current: () => ({ task: { challengeId: 'c1', mode: 'participate', baseUrl: activeBaseUrl } }),
    requireAuth: async (_exec, tok) => ({ authenticated: true, user: { id: `user-${tok}`, name: `Name ${tok}` } }),
    sessionToken: async () => activeToken,
    livePolicy: async (_ch, _exec, { user }) => ({
      policy: { askFirst: false, reasons: [], challengeState: 'open' },
      counts: { scope: 'current_account', date: '2026-12-09', total: user.id === 'user-token-a' ? 1 : 5, counted: 0, lifetime: 0 },
      limits: [],
    }),
    isController: () => false,
    resolveMaterials: async () => ({ access: { cwd: '/w', workspaceId: 'w1', workspaceRoot: '/w', resolveAll: async () => [], references: () => [] }, materials: {} }),
    materialFailure: (error) => ({ ok: false, error: { code: error.code || 'failed', message: error.message } }),
    record: async () => {},
  });

  // 1. Two concurrent callers with DIFFERENT accounts must NOT share preview context
  const pA = handoff.requestSubmission({ action: 'preview' }, { agent: { id: 'agent-1', session: {} }, signal: new AbortController().signal });
  activeToken = 'token-b';
  const pB = handoff.requestSubmission({ action: 'preview' }, { agent: { id: 'agent-1', session: {} }, signal: new AbortController().signal });
  // Yield a tick so both enter getChallenge
  await new Promise((r) => setImmediate(r));
  assert.equal(gates.length, 2, 'different accounts must run independent previews');
  gates.forEach((g) => g.resolve());
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(resA.preview.expectedAccount.id, 'user-token-a');
  assert.equal(resB.preview.expectedAccount.id, 'user-token-b');
  assert.notEqual(resA.preview.previewId, resB.preview.previewId);

  // Confirming resA's previewId still works after resB completed (pendingPreview keyed by previewId, not overwritten by lockKey)
  activeToken = 'token-a';
  let dispatchedCount = 0;
  const confirmHandoff = createSubmissionHandoff({
    ctx: { sessionController: { prompt: async () => { dispatchedCount += 1; return { accepted: true }; } } },
    client: {
      get baseUrl() { return activeBaseUrl; },
      async getChallenge(id) { return { id, title: 'Challenge', status: 'open', content: 'Open' }; },
    },
    current: () => ({ task: { challengeId: 'c1', mode: 'participate', baseUrl: activeBaseUrl } }),
    requireAuth: async (_exec, tok) => ({ authenticated: true, user: { id: `user-${tok}`, name: `Name ${tok}` } }),
    sessionToken: async () => activeToken,
    livePolicy: async () => ({
      policy: { askFirst: true, reasons: ['quota_used_today'], challengeState: 'open' },
      counts: { scope: 'current_account', date: '2026-12-09', total: 1, counted: 1, lifetime: 1 },
      limits: [],
    }),
    isController: () => false,
    resolveMaterials: async () => ({ access: { cwd: '/w', workspaceId: 'w1', workspaceRoot: '/w', resolveAll: async () => [], references: () => [] }, materials: {} }),
    materialFailure: (error) => ({ ok: false, error: { code: error.code || 'failed', message: error.message } }),
    record: async () => {},
  });
  const confirmExec = { agent: { id: 'agent-1', session: {} }, signal: new AbortController().signal };
  const prev1 = await confirmHandoff.requestSubmission({ action: 'preview' }, confirmExec);
  activeToken = 'token-b';
  const prev2 = await confirmHandoff.requestSubmission({ action: 'preview' }, confirmExec);
  assert.notEqual(prev1.preview.previewId, prev2.preview.previewId);
  activeToken = 'token-a';
  const req1 = await confirmHandoff.requestSubmission({ action: 'request', previewId: prev1.preview.previewId }, confirmExec);
  assert.equal(req1.status, 'dispatched', 'earlier previewId must not be overwritten by another account preview');
  assert.equal(dispatchedCount, 1);

  // 2. Two concurrent callers with the SAME identity: aborting caller 1 does NOT fail caller 2
  activeToken = 'token-b';
  gates.length = 0;
  const abort1 = new AbortController();
  const abort2 = new AbortController();
  const c1 = handoff.requestSubmission({ action: 'preview' }, { agent: { id: 'agent-1', session: {} }, signal: abort1.signal });
  const c2 = handoff.requestSubmission({ action: 'preview' }, { agent: { id: 'agent-1', session: {} }, signal: abort2.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(gates.length, 1, 'same identity must coalesce');
  abort1.abort(Object.assign(new Error('caller-1-aborted'), { code: 'cancelled' }));
  const r1 = await c1;
  assert.equal(r1.ok, false);
  gates[0].resolve();
  const r2 = await c2;
  assert.equal(r2.ok, true);
  assert.equal(r2.preview.expectedAccount.id, 'user-token-b');

  // 3. Two concurrent previews differing ONLY by challengeIdOverride must NOT coalesce or cross-match previewId
  const overrideGates = [];
  let overrideDispatched = 0;
  const overrideHandoff = createSubmissionHandoff({
    ctx: { sessionController: { prompt: async () => { overrideDispatched += 1; return { accepted: true }; } } },
    client: {
      get baseUrl() { return activeBaseUrl; },
      async getChallenge(id) {
        const g = Promise.withResolvers();
        overrideGates.push({ id, g });
        await g.promise;
        return { id, title: `Challenge ${id}`, status: 'open', content: 'Open' };
      },
    },
    current: () => ({}),
    requireAuth: async () => ({ authenticated: true, user: { id: 'user-override', name: 'Override' } }),
    sessionToken: async () => 'token-override',
    livePolicy: async () => ({
      policy: { askFirst: true, reasons: ['quota_used_today'], challengeState: 'open' },
      counts: { scope: 'current_account', date: '2026-12-09', total: 1, counted: 1, lifetime: 1 },
      limits: [],
    }),
    isController: () => true,
    resolveMaterials: async () => ({ access: { cwd: '/w', workspaceId: 'w1', workspaceRoot: '/w', resolveAll: async () => [], references: () => [] }, materials: {} }),
    materialFailure: (error) => ({ ok: false, error: { code: error.code || 'failed', message: error.message } }),
    record: async () => {},
  });
  const ovExec = { agent: { id: 'agent-ov', session: {} }, signal: new AbortController().signal };
  const pAlpha = overrideHandoff.requestSubmission({ action: 'preview', challengeId: 'c-alpha' }, ovExec);
  const pBeta = overrideHandoff.requestSubmission({ action: 'preview', challengeId: 'c-beta' }, ovExec);
  await new Promise((r) => setImmediate(r));
  assert.equal(overrideGates.length, 2, 'distinct challengeIdOverride values must NOT coalesce');
  overrideGates.forEach(({ g }) => g.resolve());
  const [resAlpha, resBeta] = await Promise.all([pAlpha, pBeta]);
  assert.equal(resAlpha.preview.challengeId, 'c-alpha');
  assert.equal(resBeta.preview.challengeId, 'c-beta');
  assert.notEqual(resAlpha.preview.previewId, resBeta.preview.previewId);

  // Attempting to reuse c-beta's previewId to dispatch c-alpha must NOT bypass confirmation
  const mismatchReq = overrideHandoff.requestSubmission(
    { action: 'request', challengeId: 'c-alpha', previewId: resBeta.preview.previewId },
    ovExec,
  );
  await new Promise((r) => setImmediate(r));
  overrideGates.at(-1).g.resolve();
  const mismatchRes = await mismatchReq;
  assert.equal(mismatchRes.status, 'awaiting_user', 'previewId from another challengeIdOverride must never match');
  assert.equal(overrideDispatched, 0);
});

test('readCache fails closed for missing or invalid visibility and skips disk persistence when baseUrl is empty', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pg-read-cache-fail-closed-'));
  try {
    const cache = createReadCache({ diskDir: dir });
    let calls = 0;

    // Missing visibility must NOT coerce to public or persist to disk
    const r1 = await cache.read(
      { namespace: 'secret', key: 'k1', baseUrl: 'https://prod.example/api' },
      async () => ({ call: ++calls }),
    );
    const r2 = await cache.read(
      { namespace: 'secret', key: 'k1', baseUrl: 'https://prod.example/api' },
      async () => ({ call: ++calls }),
    );
    assert.equal(r1.source, 'network');
    assert.equal(r2.source, 'network');
    assert.equal(r1.value.call, 1);
    assert.equal(r2.value.call, 2);
    assert.equal(calls, 2);
    assert.equal(cache.peek({ namespace: 'secret', key: 'k1', baseUrl: 'https://prod.example/api', visibility: 'public' }), undefined);

    // Misspelled visibility must also fail closed even when a scopeHash is passed
    const r3 = await cache.read(
      { namespace: 'secret', key: 'k2', baseUrl: 'https://prod.example/api', visibility: 'privte', scopeHash: scopeHashFor('tok-a') },
      async () => ({ call: ++calls }),
    );
    assert.equal(r3.source, 'network');
    assert.equal(r3.value.call, 3);
    assert.equal(cache.peek({ namespace: 'secret', key: 'k2', baseUrl: 'https://prod.example/api', visibility: 'public' }), undefined);
    assert.equal(cache.peek({ namespace: 'secret', key: 'k2', baseUrl: 'https://prod.example/api', visibility: 'private', scopeHash: scopeHashFor('tok-a') }), undefined);

    // Explicit public without baseUrl stays in memory only and never writes to disk
    const r4 = await cache.read(
      { namespace: 'pub', key: 'no-base', baseUrl: '', visibility: 'public' },
      async () => ({ ok: true }),
    );
    assert.equal(r4.source, 'network');
    await cache.flush();
    const files = await readdir(dir).catch(() => []);
    assert.equal(files.length, 0, 'invalid visibility and empty baseUrl must write zero disk files');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[B1] disk pruning and invalidation never delete unrelated JSON files in diskDir', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-foreign-json-');
  const foreignRegular = join(diskDir, 'user-settings.json');
  const foreignHexName = `${'a'.repeat(64)}.json`;
  const foreignHexPath = join(diskDir, foreignHexName);
  const foreignMatchingFieldsName = `${'b'.repeat(64)}.json`;
  const foreignMatchingFieldsPath = join(diskDir, foreignMatchingFieldsName);

  await writeFile(foreignRegular, JSON.stringify({ theme: 'dark' }), 'utf8');
  await writeFile(foreignHexPath, JSON.stringify({ custom: true }), 'utf8');
  await writeFile(foreignMatchingFieldsPath, JSON.stringify({
    schemaVersion: READ_CACHE_SCHEMA_VERSION,
    baseUrl: 'https://prod.example/api',
    visibility: 'public',
    scopeHash: ANON_SCOPE,
    namespace: 'catalog',
    key: 'spoofed',
    writtenAt: 1,
    data: { spoof: true },
  }), 'utf8');
  // Make foreign files appear oldest so naive mtime-based pruning would delete them first.
  const ancient = new Date('2020-01-01T00:00:00Z');
  await Promise.all([
    utimes(foreignRegular, ancient, ancient),
    utimes(foreignHexPath, ancient, ancient),
    utimes(foreignMatchingFieldsPath, ancient, ancient),
  ]);

  const cache = createReadCache({ diskDir, maxDiskEntries: 2 });
  for (let i = 1; i <= 4; i += 1) {
    await cache.read(
      { namespace: 'catalog', key: `k${i}`, baseUrl: 'https://prod.example/api', visibility: 'public' },
      async () => ({ i }),
      { freshMs: 60_000 },
    );
    await cache.flush();
  }

  // All 3 foreign JSON files survive pruning; excess owned cache entries were pruned to 2.
  const afterPrune = new Set(await readdir(diskDir));
  assert.equal(afterPrune.has('user-settings.json'), true, 'regular foreign JSON survives pruning');
  assert.equal(afterPrune.has(foreignHexName), true, '64-hex foreign JSON survives pruning');
  assert.equal(afterPrune.has(foreignMatchingFieldsName), true, 'hash-mismatched foreign JSON survives pruning');
  assert.equal(afterPrune.size, 5, '3 foreign files + 2 retained owned cache files');

  // Filtered invalidation deletes matching owned files, leaves all foreign files untouched.
  cache.invalidate({ baseUrl: 'https://prod.example/api', visibility: 'public', deleteDisk: true });
  await cache.flush();
  const afterFiltered = new Set(await readdir(diskDir));
  const foreignNames = ['user-settings.json', foreignHexName, foreignMatchingFieldsName].sort();
  assert.deepEqual([...afterFiltered].sort(), foreignNames);

  // Re-seed one owned entry and run unfiltered invalidate({ deleteDisk: true }): foreign files still survive!
  await cache.read(
    { namespace: 'catalog', key: 'k5', baseUrl: 'https://prod.example/api', visibility: 'public' },
    async () => ({ i: 5 }),
    { freshMs: 60_000 },
  );
  await cache.flush();
  cache.invalidate({ deleteDisk: true });
  await cache.flush();
  const afterAll = new Set(await readdir(diskDir));
  assert.deepEqual([...afterAll].sort(), foreignNames);

  // Regression: if a previously cached entry's disk file is replaced with unrelated JSON while still in memory,
  // invalidation must verify the on-disk envelope before unlinking and leave the replaced file intact.
  const desc = { namespace: 'catalog', key: 'replaced-on-disk', baseUrl: 'https://prod.example/api', visibility: 'public' };
  await cache.read(desc, async () => ({ v: 1 }), { freshMs: 60_000 });
  await cache.flush();
  const beforeReplace = (await readdir(diskDir)).filter((name) => !foreignNames.includes(name));
  assert.equal(beforeReplace.length, 1);
  const replacedPath = join(diskDir, beforeReplace[0]);
  await writeFile(replacedPath, JSON.stringify({ external: 'do-not-delete' }), 'utf8');
  cache.invalidate({ baseUrl: 'https://prod.example/api', visibility: 'public', deleteDisk: true });
  await cache.flush();
  const afterReplaceFiltered = new Set(await readdir(diskDir));
  assert.equal(afterReplaceFiltered.has(beforeReplace[0]), true, 'filtered invalidate must not unlink a cache path replaced by foreign JSON');
  cache.invalidate({ deleteDisk: true });
  await cache.flush();
  const afterReplaceAll = new Set(await readdir(diskDir));
  assert.equal(afterReplaceAll.has(beforeReplace[0]), true, 'unfiltered invalidate must not unlink a cache path replaced by foreign JSON');
});

test('[A9] readCache aborts underlying fetcher on sole/all-caller abort while protecting shared-flight and SWR revalidations', async () => {
  let clock = 1_000_000;
  const cache = createReadCache({ diskDir: null, now: () => clock });
  const desc = { namespace: 'a9', key: 'shared', baseUrl: 'https://play.example/api', visibility: 'public' };

  // 1. Sole caller abort cancels the fetcher signal and clears inFlight for the next caller.
  let soleSignal;
  let fetchCalls = 0;
  const soleGate = Promise.withResolvers();
  const soleAbort = new AbortController();
  const soleRead = cache.read(desc, async ({ signal }) => {
    fetchCalls += 1;
    soleSignal = signal;
    return soleGate.promise;
  }, { freshMs: 1000, staleMs: 5000, signal: soleAbort.signal });
  assert.equal(fetchCalls, 1);
  assert.equal(soleSignal.aborted, false);
  soleAbort.abort(Object.assign(new Error('sole-aborted'), { name: 'AbortError' }));
  await assert.rejects(soleRead, /sole-aborted/);
  assert.equal(soleSignal.aborted, true, 'sole caller abort must abort underlying fetcher signal');
  assert.equal(cache.stats().inFlight, 0, 'aborted flight is evicted from inFlight immediately');

  // 2. Two callers share a flight: aborting caller 1 keeps fetcher alive; aborting caller 2 aborts fetcher.
  let sharedSignal;
  const sharedGate = Promise.withResolvers();
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const p1 = cache.read(desc, async ({ signal }) => {
    fetchCalls += 1;
    sharedSignal = signal;
    return sharedGate.promise;
  }, { freshMs: 1000, staleMs: 5000, signal: ac1.signal });
  const p2 = cache.read(desc, async () => assert.fail('must coalesce onto active flight'), { freshMs: 1000, staleMs: 5000, signal: ac2.signal });
  assert.equal(fetchCalls, 2);

  ac1.abort(Object.assign(new Error('abort-1'), { name: 'AbortError' }));
  await assert.rejects(p1, /abort-1/);
  assert.equal(sharedSignal.aborted, false, 'shared fetcher must stay alive while caller 2 is waiting');

  ac2.abort(Object.assign(new Error('abort-2'), { name: 'AbortError' }));
  await assert.rejects(p2, /abort-2/);
  assert.equal(sharedSignal.aborted, true, 'shared fetcher must abort once every foreground caller aborts');
  assert.equal(cache.stats().inFlight, 0);

  // 3. Seed cache, move into SWR window, start background revalidation, coalesce a foreground refresh,
  // and abort the foreground caller: background SWR revalidation must NOT be aborted.
  const seeded = await cache.read(desc, async () => ({ v: 1 }), { freshMs: 1000, staleMs: 5000 });
  assert.deepEqual(seeded.value, { v: 1 });
  clock += 2000;
  let swrSignal;
  const swrGate = Promise.withResolvers();
  const swrHit = await cache.read(desc, async ({ signal }) => {
    swrSignal = signal;
    return swrGate.promise;
  }, { freshMs: 1000, staleMs: 5000 });
  assert.equal(swrHit.stale, true);
  assert.equal(swrHit.revalidating, true);

  const fgAbort = new AbortController();
  const fgRefresh = cache.read(desc, async () => assert.fail('must coalesce onto background SWR flight'), {
    freshMs: 1000,
    staleMs: 5000,
    refresh: true,
    signal: fgAbort.signal,
  });
  fgAbort.abort(Object.assign(new Error('fg-abort'), { name: 'AbortError' }));
  await assert.rejects(fgRefresh, /fg-abort/);
  assert.equal(swrSignal.aborted, false, 'background SWR flight must survive foreground waiter abort');
  swrGate.resolve({ v: 2 });
  await swrHit.revalidation;
  assert.deepEqual(cache.peek(desc)?.value, { v: 2 });
});

test('[A9] cached catalog() and challenge() cancel underlying network fetches on sole/all-caller abort and stay safe on shared flights', async () => {
  const readCache = createReadCache({ diskDir: null });
  let listSignal;
  let schedSignal;
  let detailSignal;
  let listGate;
  let schedGate;
  let detailGate;
  let listCalls = 0;
  let detailCalls = 0;

  const client = {
    baseUrl: 'https://play.example/api',
    readCache,
    currentToken: async () => '',
    listCompetitions: async () => ({ items: [] }),
    getChallengeFacets: async () => ({ total: 1, disciplines: { physics: 1 } }),
    listChallenges: async (_params, { signal }) => {
      listCalls += 1;
      listSignal = signal;
      return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        listGate.promise.then((value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        }, reject);
      });
    },
    getCompetitionSchedules: async ({ signal } = {}) => {
      schedSignal = signal;
      return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        schedGate.promise.then((value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        }, reject);
      });
    },
    getChallenge: async (id, { signal }) => {
      detailCalls += 1;
      detailSignal = signal;
      return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        detailGate.promise.then((value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        }, reject);
      });
    },
  };
  const { catalog, challenge } = createCatalog({ client, readCache });

  // 1. Sole caller aborting cached catalog() cancels both listChallenges and getCompetitionSchedules signals.
  listGate = Promise.withResolvers();
  schedGate = Promise.withResolvers();
  const catAbort = new AbortController();
  const catPromise = catalog({ per_page: 20 }, { signal: catAbort.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(listCalls, 1);
  assert.equal(listSignal.aborted, false);
  assert.equal(schedSignal.aborted, false);
  catAbort.abort(Object.assign(new Error('cat-cancelled'), { name: 'AbortError' }));
  await assert.rejects(catPromise, /cat-cancelled/);
  assert.equal(listSignal.aborted, true, 'cached catalog listChallenges fetch must abort on sole-caller cancel');
  assert.equal(schedSignal.aborted, true, 'cached catalog getCompetitionSchedules fetch must abort on sole-caller cancel');

  // 2. Shared cached challenge() flight: aborting 1 of 2 callers keeps getChallenge alive for caller 2.
  detailGate = Promise.withResolvers();
  const chAbortA = new AbortController();
  const chAbortB = new AbortController();
  const chA = challenge('c-shared', { signal: chAbortA.signal });
  const chB = challenge('c-shared', { signal: chAbortB.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(detailCalls, 1);

  chAbortA.abort(Object.assign(new Error('ch-a-cancelled'), { name: 'AbortError' }));
  await assert.rejects(chA, /ch-a-cancelled/);
  assert.equal(detailSignal.aborted, false, 'shared challenge fetch must stay active for caller B');

  detailGate.resolve({ id: 'c-shared', title: 'Shared Challenge', content: 'Body', contentGated: false });
  const resB = await chB;
  assert.equal(resB.ok, true);
  assert.equal(resB.id, 'c-shared');

  // 3. Shared cached challenge() flight where BOTH callers abort cancels getChallenge at the network layer.
  detailGate = Promise.withResolvers();
  const chAbortC = new AbortController();
  const chAbortD = new AbortController();
  const chC = challenge('c-both-abort', { signal: chAbortC.signal });
  const chD = challenge('c-both-abort', { signal: chAbortD.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(detailCalls, 2);

  chAbortC.abort(Object.assign(new Error('ch-c-cancelled'), { name: 'AbortError' }));
  await assert.rejects(chC, /ch-c-cancelled/);
  assert.equal(detailSignal.aborted, false);

  chAbortD.abort(Object.assign(new Error('ch-d-cancelled'), { name: 'AbortError' }));
  await assert.rejects(chD, /ch-d-cancelled/);
  assert.equal(detailSignal.aborted, true, 'shared challenge fetch must abort once all callers abort');
});

test('[A9] late-resolving aborted readCache flight never overwrites fresher memory or disk cache entries', async (t) => {
  const diskDir = await tempCacheDir(t, 'playground-late-abort-');
  const cache = createReadCache({ diskDir });
  const desc = { namespace: 'a9', key: 'late-overwrite', baseUrl: 'https://play.example/api', visibility: 'public' };

  const staleGate = Promise.withResolvers();
  const fetcherStarted = Promise.withResolvers();
  let abortedSignal;
  const ac1 = new AbortController();
  // First fetcher intentionally ignores signal and resolves late after cancellation.
  const firstRead = cache.read(desc, async ({ signal }) => {
    abortedSignal = signal;
    fetcherStarted.resolve();
    return staleGate.promise;
  }, { freshMs: 60_000, signal: ac1.signal });

  await fetcherStarted.promise;
  ac1.abort(Object.assign(new Error('cancelled-first'), { name: 'AbortError' }));
  await assert.rejects(firstRead, /cancelled-first/);
  assert.equal(abortedSignal.aborted, true);

  // Second caller performs a fresh read and populates both memory and disk.
  const freshRead = await cache.read(desc, async () => ({ version: 'fresh-v2' }), { freshMs: 60_000 });
  assert.deepEqual(freshRead.value, { version: 'fresh-v2' });
  await cache.flush();

  // Now the earlier aborted fetcher resolves late with stale data; it must be dropped.
  const droppedBefore = cache.stats().staleInFlightDropped;
  staleGate.resolve({ version: 'stale-aborted-v1' });
  await new Promise((r) => setImmediate(r));
  await cache.flush();

  assert.equal(cache.stats().staleInFlightDropped, droppedBefore + 1);
  assert.deepEqual(cache.peek(desc)?.value, { version: 'fresh-v2' });

  // A cold cache reading from disk must also see fresh-v2, never stale-aborted-v1.
  const coldReader = createReadCache({ diskDir });
  assert.deepEqual((await coldReader.peekAsync(desc))?.value, { version: 'fresh-v2' });
});
