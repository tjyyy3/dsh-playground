import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HIGH_DENSITY_THRESHOLD,
  buildLiveChallengeSeriesIndex,
  computeStarfieldLayout,
  mergeStarfieldChallenges,
  resolveChallengeSeries,
  resolveStarLabels,
  semanticZoomLevel,
} from '../../src/client/starfield/layout.js';
import { computeProgressFrontier } from '../../src/client/starfield/progress-frontier.js';
import { starfieldCss } from '../../src/client/starfield/styles.js';
import {
  railAccount,
  railBase,
  renderWithEffects,
  settle,
  submitFixture,
} from './harness.mjs';

test('[starfield] liveMemberships classifies newer competition periods out of Other and triggers >=13 high-density sub-clusters with zero label overlap', () => {
  assert.equal(HIGH_DENSITY_THRESHOLD, 13);
  assert.deepEqual([0.72, 1.05, 1.45].map((z) => semanticZoomLevel(z, true)), [0, 1, 2]);
  assert.deepEqual([0.9, 1.3].map((z) => semanticZoomLevel(z, false)), [0, 2]);
  assert.doesNotMatch(starfieldCss, /filter\s*:\s*blur|drop-shadow/, 'CSS uses zero blur filters');

  const p3Ids = Array.from({ length: 6 }, (_, i) => `bohr-p3-xrd-${i}`);
  const p4Ids = Array.from({ length: 5 }, (_, i) => `bohr-p4-curve-${i}`);
  const p5Ids = Array.from({ length: 3 }, (_, i) => `bohr-p5-plugin-${i}`);
  const liveMemberships = {
    'bohr-product': {
      competitionId: 'bohr-product',
      periods: [
        { slug: '3', labelZh: '第三期', challengeIds: p3Ids },
        { slug: '4', labelZh: '第四期', challengeIds: p4Ids },
        { slug: '2026-12', labelZh: '2026-12期', challengeIds: p5Ids },
      ],
    },
  };

  assert.equal(resolveChallengeSeries({ id: p3Ids[0] })[0].id, 'other');
  const liveIndex = buildLiveChallengeSeriesIndex(liveMemberships);
  assert.equal(resolveChallengeSeries({ id: p3Ids[0] }, liveIndex)[0].id, 'bohr-product');

  const allIds = [...p3Ids, ...p4Ids, ...p5Ids];
  const groups = allIds.map((id, idx) => ({
    key: JSON.stringify([railBase, id]),
    challenge: { id, title: `科研绘图赛题 ${idx + 1}`, baseUrl: railBase },
    rows: [],
  }));
  const layout = computeStarfieldLayout(groups, { liveMemberships, showUnlit: true });
  assert.equal(layout.hasHighDensity, true);
  assert.equal(layout.nebulae.length, 1);
  assert.equal(layout.nebulae[0].id, 'bohr-product');
  assert.equal(layout.nebulae[0].suppressedUnlit, true);
  assert.equal(layout.nebulae[0].subClusters.length, 3);

  const highDensityIds = new Set(['bohr-product']);
  const placed = [...resolveStarLabels(layout.stars, {
    z: 1.45, camX: layout.worldW / 2, camY: layout.worldH / 2,
    worldW: layout.worldW, worldH: layout.worldH,
    focusedKey: layout.stars[0].key, highDensityIds,
  }).values()];
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i].box;
      const b = placed[j].box;
      const overlaps = a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
      assert.equal(overlaps, false, `labels "${placed[i].text}" and "${placed[j].text}" must not overlap`);
    }
  }
});

test('[starfield] mergeStarfieldChallenges merges account-wide submissions with local workspace tasks and respects workspace-only scope', () => {
  const accountEvidence = [
    { id: 101, challengeId: 'remote-cli-1', challengeTitleZh: '终端提交赛题', baseUrl: railBase, score: 82.5, scoringState: { scoreIsFinal: true } },
    { id: 102, challengeId: 'shared-1', challengeTitleZh: '本地且已提交', baseUrl: railBase, score: 61.6, scoringState: { scoreIsFinal: true } },
  ];
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'shared-1', title: '本地且已提交', baseUrl: railBase } },
    { childId: 'w2', state: 'running', challenge: { id: 'local-only-1', title: '本地未提交探索', baseUrl: railBase } },
  ];
  const merged = mergeStarfieldChallenges({ scopeMode: 'account', accountEvidence, workspaceTasks, platformBase: railBase });
  assert.deepEqual(merged.entries.map((e) => e.challenge.id).sort(), ['local-only-1', 'remote-cli-1', 'shared-1']);
  assert.equal(merged.attemptsByKey.get(JSON.stringify([railBase, 'remote-cli-1'])).length, 1);

  const localOnly = mergeStarfieldChallenges({ scopeMode: 'workspace', accountEvidence, workspaceTasks, platformBase: railBase });
  assert.deepEqual(localOnly.entries.map((e) => e.challenge.id).sort(), ['local-only-1', 'shared-1']);
  assert.equal(localOnly.attemptsByKey.get(JSON.stringify([railBase, 'shared-1'])).length, 1);

  // Regression: cross-competition sibling challenge (e.g. bohr-product + pku sharing product-arena-08-3027d350)
  // must lay out sibling nebula pairs cleanly without crashing on removed DAG_ZOOM.
  const siblingLayout = computeStarfieldLayout([{
    key: JSON.stringify([railBase, 'product-arena-08-3027d350']),
    challenge: { id: 'product-arena-08-3027d350', title: '阅读01｜科研 PDF 文档解析', baseUrl: railBase },
    rows: [],
  }]);
  assert.equal(siblingLayout.nebulae.length, 2);
  assert.ok(siblingLayout.nebulae.every((nb) => Number.isFinite(nb.labelX) && Number.isFinite(nb.labelY)));
});

test('[starfield] OfficialProgressFrontier computes monotonic step curve accurately', () => {
  const frontier = computeProgressFrontier([
    { id: 1, score: 45, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-01T10:00:00Z' },
    { id: 2, score: 72, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-02T10:00:00Z' },
    { id: 3, score: 60, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-03T10:00:00Z' },
    { id: 4, score: 81, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-04T10:00:00Z' },
  ], { sota: 84 });
  assert.equal(frontier.bestScore, 81);
  assert.equal(frontier.points.filter((p) => p.isBest).length, 3);
  assert.ok(frontier.sotaY !== null);
});

test('[starfield] SubmitPage mounts 参赛星海 as 3rd subview, loads atlas_schedules, and jumps to filtered submissions on click', async (t) => {
  const queries = [];
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      queries.push(input);
      if (input.action === 'atlas_schedules') {
        return {
          ok: true,
          memberships: {
            'bohr-product': {
              competitionId: 'bohr-product',
              periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['new-p5-xrd'] }],
            },
          },
        };
      }
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl: railBase,
          items: [{ id: 501, challengeId: 'new-p5-xrd', challengeTitleZh: '科研绘图 · XRD', baseUrl: railBase, score: 78.5, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-20T08:00:00Z' }],
          attemptEvidence: [{ id: 501, challengeId: 'new-p5-xrd', challengeTitleZh: '科研绘图 · XRD', baseUrl: railBase, score: 78.5, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-20T08:00:00Z' }],
          challenges: [['new-p5-xrd', '科研绘图 · XRD']],
          challengeTitles: [['new-p5-xrd', { title: 'XRD', titleZh: '科研绘图 · XRD' }]],
        };
      }
      if (input.action === 'catalog') {
        return {
          ok: true,
          currentPeriodIds: ['new-p5-xrd', 'unlit-1'],
          challenges: { total: 60, items: [{ id: 'unlit-1', title: 'Unlit Star', titleZh: '未做新题' }] },
        };
      }
      if (input.action === 'challenge_leaderboard') {
        return { ok: true, sota: { score: 90 } };
      }
      return { ok: true };
    },
  });

  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => f.expand(f.render(node.type, { ...node.props, ...extra }), ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'submit-starfield'),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  const starTab = f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield');
  assert.ok(starTab, '参赛星海 tab button exists in SubmitPage');
  assert.equal(starTab.props['aria-pressed'], false);

  starTab.props.onClick();
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  await settle();
  tree = mounted.update();

  assert.ok(queries.some((q) => q.action === 'atlas_schedules'), 'fetches live atlas_schedules');
  assert.ok(queries.some((q) => q.action === 'catalog' && q.atlasPreview === true && q.competition === 'bohr-product'), 'uses atlasPreview fast-path for resolved bohr-product');
  const bohrNebula = f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product');
  assert.ok(bohrNebula, 'new-p5-xrd resolves to bohr-product instead of Other');

  // Verify scope toggle: switching to workspace-only hides remote-only account submission new-p5-xrd
  const wsScopeBtn = f.find(tree, (n) => n.props?.['data-scope-btn'] === 'workspace');
  const accScopeBtn = f.find(tree, (n) => n.props?.['data-scope-btn'] === 'account');
  assert.ok(wsScopeBtn && accScopeBtn, 'scope switcher renders account and workspace buttons');
  wsScopeBtn.props.onClick();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'new-p5-xrd' && n.props?.['data-star']), undefined);
  accScopeBtn.props.onClick();
  tree = mounted.update();

  const litStar = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'new-p5-xrd' && n.props?.['data-star']);
  assert.ok(litStar, 'new-p5-xrd star appears in account scope');
  const splitter = f.find(tree, (n) => n.props?.role === 'separator' && n.props?.['aria-orientation'] === 'vertical');
  assert.ok(splitter, 'vertical resizable splitter sits between canvas and inspector rail');
  const initialW = splitter.props['aria-valuenow'];
  splitter.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} });
  tree = mounted.update();
  const resizedSplitter = f.find(tree, (n) => n.props?.role === 'separator' && n.props?.['aria-orientation'] === 'vertical');
  assert.equal(resizedSplitter.props['aria-valuenow'], initialW + 24);
  assert.equal(f.find(tree, (n) => typeof n === 'string' && n.includes('点星云筛选整场')), undefined, 'verbose legend hint removed');

  litStar.props.onClick();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.['data-action'] === 'open-submissions'), undefined, 'redundant 查看提交记录 button removed above inline list');
  const attemptsBox = f.find(tree, (n) => n.props?.['data-starfield-attempts'] === 'true');
  assert.ok(attemptsBox, 'selected lit star displays inline submission history below actions');
  const inlineAttemptBtn = f.find(attemptsBox, (n) => n.props?.['data-attempt-id'] === '501');
  assert.ok(inlineAttemptBtn, 'inline submission history lists attempt #501');

  inlineAttemptBtn.props.onClick();
  tree = mounted.update();
  const submitMain = f.find(tree, (n) => n.props?.['data-view'] !== undefined);
  assert.equal(submitMain.props['data-view'], 'scores');
  const challengeSelect = f.find(tree, (n) => n.type === 'select' && n.props.value === 'new-p5-xrd');
  assert.ok(challengeSelect, 'the challenge filter select carries the jumped challenge');
  assert.equal(challengeSelect.props.value, 'new-p5-xrd');
});
