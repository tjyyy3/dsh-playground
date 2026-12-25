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
import * as starfieldLayoutModule from '../../src/client/starfield/layout.js';
import {
  buildOrganicNebulaHull,
  clamp,
} from '../../src/client/starfield/geometry.js';
import { constellationGeometry } from '../../src/client/starfield/constellation.js';
import { nebulaCentersForCount } from '../../src/client/starfield/domains.js';
import { computeProgressFrontier } from '../../src/client/starfield/progress-frontier.js';
import { starfieldCss } from '../../src/client/starfield/styles.js';
import { challengeDetailCss } from '../../src/client/catalog/styles.js';
import { collaborationMapCss } from '../../src/client/controller/collaboration-map-styles.js';
import { controllerPanelCss } from '../../src/client/controller/styles.js';
import {
  clientFixture,
  deferred,
  findAll,
  railAccount,
  railBase,
  renderWithEffects,
  settle,
  starfieldFixture,
  submitFixture,
  text,
} from './harness.mjs';

test('[starfield] shared stars connect to both competitions at the same coordinates', () => {
  const groups = [['a', 'alpha'], ['b', 'beta'], ['shared', 'alpha', 'beta']].map(
    ([id, ...ids]) => ({
      key: id,
      challenge: { id, title: id, competitions: ids.map((id) => ({ id, nameEn: id })) },
      rows: [],
    }),
  );
  const layout = computeStarfieldLayout(groups);
  assert.deepEqual(layout, computeStarfieldLayout(groups));
  assert.equal(layout.stars.length, 3);
  assert.equal(layout.nebulae.length, 2);
  const shared = layout.stars.find((star) => star.key === 'shared');
  for (const { threads } of layout.nebulae) {
    assert.equal(threads.length, 1);
    const { x1, y1, x2, y2 } = threads[0];
    assert.ok((x1 === shared.x && y1 === shared.y) || (x2 === shared.x && y2 === shared.y));
  }
});

test('[starfield] dense layouts connect subclusters instead of individual stars', () => {
  const groups = Array.from({ length: 34 }, (_, i) => ({
    key: String(i),
    challenge: { id: String(i), title: String(i), competitions: [{ id: 'gamma', nameEn: 'Gamma' }] },
    rows: [],
  }));
  const { subClusters, subClusterWeb, threads } = computeStarfieldLayout(groups).nebulae[0];
  assert.deepEqual(threads, []);
  assert.ok(subClusters.length > 1);
  assert.equal(subClusterWeb.length, subClusters.length - 1);
  subClusterWeb.forEach(({ x1, y1, x2, y2 }, i) => {
    const from = subClusters[i];
    const to = subClusters[i + 1];
    assert.deepEqual([x1, y1, x2, y2], [from.x, from.y, to.x, to.y]);
  });
});

test('[starfield] layout preserves its public exports', () => {
  assert.deepEqual(Object.keys(starfieldLayoutModule).sort(), [
    'HIGH_DENSITY_THRESHOLD',
    'WORLD_H',
    'WORLD_W',
    'ZOOM_MAX',
    'ZOOM_MIN',
    'ZOOM_MIN_DENSE',
    'atlasCompetitionIds',
    'buildLiveChallengeSeriesIndex',
    'clamp',
    'computeStarfieldLayout',
    'estimateTextWidth',
    'fitCamera',
    'mergeStarfieldChallenges',
    'resolveChallengeSeries',
    'resolveStarLabels',
    'semanticZoomLevel',
    'shortChallengeTitle',
    'smoothstep',
    'starStatusOf',
  ].sort());
});

test('[starfield] extracted geometry helpers retain bounds and density tiers', () => {
  assert.equal(clamp(12, 0, 10), 10);
  assert.equal(constellationGeometry('solo', 1, 1).tier, 1);
  assert.equal(constellationGeometry('dense', 13, 13).name, 'spiral');

  const hull = buildOrganicNebulaHull([{ x: 200, y: 180 }, { x: 260, y: 220 }], 64, 1040, 660);
  assert.match(hull.path, /^M /);
  assert.ok(hull.bounds.minX < hull.bounds.maxX && hull.bounds.minY < hull.bounds.maxY);
  assert.deepEqual(nebulaCentersForCount([{ id: 'solo' }]).get('solo'), { x: 520, y: 338 });
});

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

test('[starfield] computeProgressFrontier picks fractional and integer y-axis ceilings without drift', () => {
  const attempt = (score, id) => ({ id, scoringState: { scoreIsFinal: true, displayScore: score } });
  for (const { scores, scoreMax, yMax, ticks } of [
    { scores: [0, 0.5], yMax: 0.5, ticks: [0, 0.25, 0.5] },
    { scores: [0, 1], yMax: 1, ticks: [0, 0.5, 1] },
    { scores: [0, 10], yMax: 10, ticks: [0, 5, 10] },
    { scores: [42, 78], yMax: 100, ticks: [0, 50, 100] },
    { scores: [142], yMax: 160, ticks: [0, 80, 160] },
    { scores: [0.3], scoreMax: 0.5, yMax: 0.5, ticks: [0, 0.25, 0.5] },
    { scores: [140], scoreMax: 150, yMax: 200, ticks: [0, 100, 200] },
    { scores: [1.2], scoreMax: 0.5, yMax: 2, ticks: [0, 1, 2] },
  ]) {
    const frontier = computeProgressFrontier(scores.map((score, index) => attempt(score, index + 1)), { scoreMax });
    assert.equal(frontier.yMax, yMax);
    assert.deepEqual(frontier.ticks, ticks);
    assert.ok(frontier.ticks.every((tick) => Number.isFinite(tick) && tick === Number(tick.toFixed(12))));
  }

  for (const [scoreMax, expected] of [[0.005, 0.005], [0.05, 0.05], [3, 5], [157, 200], [1000, 1000], [5e-15, 5e-15]]) {
    const chart = computeProgressFrontier([attempt(-1, 1)], { scoreMax });
    assert.equal(chart.yMax, expected);
    assert.deepEqual(chart.ticks, [0, expected / 2, expected]);
    assert.equal(chart.points[0].y, chart.toY(0));
    for (const tick of chart.ticks) assert.ok(chart.padL - 5 >= String(tick).length * 6);
  }
  for (const scoreMax of [NaN, Infinity, 0, -1, 0.1]) {
    const chart = computeProgressFrontier([], { scoreMax, sota: 0.425 });
    assert.equal(chart.yMax, 0.5);
    assert.ok(Number.isFinite(chart.sotaY));
  }

  for (const attempts of [[], [attempt(0, 1)]]) {
    const frontier = computeProgressFrontier(attempts);
    assert.equal(frontier.yMax, 100);
    assert.deepEqual(frontier.ticks, [0, 50, 100]);
  }
});

test('[starfield] OfficialProgressChart renders fractional tick labels without rounding', async (t) => {
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') {
        return {
          ok: true,
          memberships: {
            'bohr-product': {
              competitionId: 'bohr-product',
              periods: [{ slug: '2026-12', labelZh: '2026-12期', challengeIds: ['small-scale'] }],
            },
          },
        };
      }
      if (input.action === 'my_attempts') {
        return {
          ok: true,
          baseUrl: railBase,
          attemptEvidence: [{ id: 701, challengeId: 'small-scale', challengeTitleZh: '小分值赛题', baseUrl: railBase, scoringState: { scoreIsFinal: true, displayScore: 0.3, scoreMax: 0.5 }, createdAt: '2026-12-20T08:00:00Z' }],
          challenges: [['small-scale', '小分值赛题']],
          challengeTitles: [['small-scale', { title: 'Small', titleZh: '小分值赛题' }]],
        };
      }
      if (input.action === 'catalog') {
        return { ok: true, currentPeriodIds: ['small-scale'], challenges: { total: 1, items: [] } };
      }
      if (input.action === 'challenge_leaderboard') {
        return { ok: true, sota: { score: 0.425 } };
      }
      return { ok: true };
    },
  });

  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => f.expand(f.render(node.type, { ...node.props, ...extra }), ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'submit-small-scale'),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  const starTab = f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield');
  starTab.props.onClick();
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  await settle();
  tree = mounted.update();

  const litStar = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'small-scale' && n.props?.['data-star']);
  assert.ok(litStar, 'small-scale star appears in account scope');
  litStar.props.onClick();
  tree = mounted.update();

  const chart = f.find(tree, (n) => n.props?.['data-chart'] === 'progress-frontier');
  assert.ok(chart, 'progress-frontier chart renders for the selected star');
  const tickLabels = findAll(chart, (n) => n.type === 'text' && n.props?.fontSize === 9 && n.props?.fill === 'var(--pg-label)').map(text);
  assert.deepEqual(tickLabels, ['0', '0.25', '0.5']);
  assert.ok(text(chart).includes('SOTA 0.425'), 'fractional SOTA keeps its precision');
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
  const challengeSelect = f.find(tree, (n) => n.type === 'select');
  assert.equal(challengeSelect.props.value, 'new-p5-xrd');
});

test('[starfield] quick search flies to lit and visible unlit stars from overview and a focused nebula', async (t) => {
  const f = await starfieldFixture(t, {
    attempts: [{
      id: 7, challengeId: 'xrd-42', challengeTitle: 'Diffraction', challengeTitleZh: '衍射分析',
      score: 72.25, scoringState: { scoreIsFinal: true },
    }],
    sota: { 'xrd-42': 91 },
    periods: [{ slug: '3', labelZh: '第三期', challengeIds: ['xrd-42', 'cell-53'] }],
    catalog: [
      { id: 'cell-53', title: 'Battery', titleZh: '电池预测', tags: ['lithium', 'science'] },
      { id: 'xrd-42', title: 'Diffraction', tags: ['crystal', 'science'], discipline: 'Physics' },
      ...Array.from({ length: 9 }, (_, i) => ({ id: `more-${i}`, title: `Science ${i}` })),
    ],
  });
  let tree = f.renderStarfield();
  const update = () => { tree = f.renderStarfield(); };
  const input = () => f.find(f.find(tree, (n) => n.props?.['data-starfield']), (n) => n.props?.role === 'combobox');
  const results = () => findAll(tree, (n) => n.props?.role === 'option');
  const rail = () => f.find(tree, (n) => n.props?.['data-rail-mode']);
  const search = (value) => {
    input().props.onChange({ target: { value } });
    update();
    return results().map((n) => f.find(n, (el) => el.props?.className === 'pg-star-search-title')).map(text);
  };
  const press = (key) => {
    const event = { key, preventDefault: t.mock.fn(), stopPropagation: t.mock.fn() };
    input().props.onKeyDown(event);
    assert.equal(event.preventDefault.mock.callCount(), 1);
    assert.equal(event.stopPropagation.mock.callCount(), 1);
    update();
  };
  const zoom = () => Number.parseFloat(text(f.find(tree, (n) => n.props?.['data-zoom-readout'])));
  const checkFocus = (id, title, mode) => {
    assert.equal(rail().props['data-rail-mode'], mode);
    assert.equal(text(f.find(rail(), (n) => n.props?.className === 'pg-sf-detail-title')), title);
    const star = f.find(tree, (n) => n.props?.['data-star'] && (n.props['data-challenge-id'] ?? n.props['data-unlit']) === id);
    assert.equal(star.props['aria-pressed'], true);
    assert.equal(star.props['data-focused'], 'true');
    const ring = f.find(star, (n) => n.props?.['data-sel-ring']);
    const [x, y] = ring ? [Number(ring.props.cx), Number(ring.props.cy)]
      : star.props.transform.slice('translate('.length, -1).split(' ').map(Number);
    const svg = f.find(tree, (n) => n.props?.className === 'pg-star-svg');
    const [left, top, width, height] = svg.props.viewBox.split(' ').map(Number);
    assert.ok(Math.abs(left + width / 2 - x) < 0.15 && Math.abs(top + height / 2 - y) < 0.15, 'camera centers on the chosen star');
    assert.ok(zoom() >= 1.45);
    assert.equal(input().props['aria-expanded'], false);
    assert.equal(input().props['aria-activedescendant'], undefined);
    assert.equal(results().length, 0);
  };

  assert.equal(rail().props['data-rail-mode'], 'all');
  assert.equal(input().props['aria-expanded'], false);
  assert.equal(f.find(rail(), (n) => n.type === 'select'), undefined);
  for (const keyword of ['衍射', '  DIFFraction ', 'xrd-42', 'crystal', 'physics']) {
    assert.deepEqual(search(keyword), ['衍射分析'], keyword);
  }
  for (const keyword of ['电池', 'battery', 'cell-53', 'Lithium']) {
    assert.deepEqual(search(keyword), ['电池预测'], keyword);
  }
  for (const keyword of ['第三期', 'Period 3']) assert.deepEqual(search(keyword), ['衍射分析', '电池预测']);
  for (const keyword of ['玻尔AI', 'Bohrium AI', 'science']) {
    const titles = search(keyword);
    assert.equal(titles.length, 8);
    assert.deepEqual(titles.slice(0, 2), ['衍射分析', '电池预测']);
  }
  assert.match(text(results()[0]), /玻尔AI产品周赛 · 第三期/);
  assert.match(text(results()[0]), /72\.25 \/ 91/);
  assert.match(text(results()[1]), /未做/);
  assert.equal(input().props['aria-controls'], f.find(tree, (n) => n.props?.role === 'listbox').props.id);
  press('ArrowUp');
  assert.equal(input().props['aria-activedescendant'], results()[7].props.id);
  press('ArrowDown');
  assert.equal(results()[0].props['aria-selected'], true);
  press('Escape');
  assert.equal(input().props.value, '');
  assert.equal(results().length, 0);
  assert.deepEqual(search('no such star'), []);
  assert.match(text(tree), /没有匹配的赛题/);
  search('衍射');
  input().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true } });
  update();
  assert.equal(rail().props['data-rail-mode'], 'all');

  let frame;
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => { frame = callback; return 1; };
  t.after(() => {
    if (previous) globalThis.requestAnimationFrame = previous;
    else delete globalThis.requestAnimationFrame;
  });
  t.mock.method(performance, 'now', () => 1000);
  const initialZoom = zoom();
  press('Enter');
  assert.equal(zoom(), initialZoom);
  frame(1100);
  update();
  assert.ok(zoom() > initialZoom && zoom() < 1.45, 'camera animates through intermediate zoom levels');
  frame(1500);
  update();
  checkFocus('xrd-42', '衍射分析', 'star');
  assert.equal(input().props.value, '衍射');
  f.btn(tree, '×').props.onClick();
  update();
  assert.equal(input().props.value, '');
  assert.equal(rail().props['data-rail-mode'], 'star');

  globalThis.window.matchMedia = () => ({ matches: true });
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  update();
  assert.equal(rail().props['data-rail-mode'], 'nebula');
  search('period 3');
  press('ArrowDown');
  assert.equal(results()[1].props['aria-selected'], true);
  press('Enter');
  checkFocus('cell-53', '电池预测', 'unlit');
  f.find(rail(), (n) => n.props?.['data-action'] === 'rail-back').props.onClick();
  update();
  assert.equal(rail().props['data-rail-mode'], 'nebula');
  search('crystal');
  results()[0].props.onClick();
  update();
  checkFocus('xrd-42', '衍射分析', 'star');
  search('lithium');
  results()[0].props.onClick();
  update();
  checkFocus('cell-53', '电池预测', 'unlit');
  f.btn(tree, '未做暗星').props.onClick();
  update();
  assert.deepEqual(search('battery'), []);
  assert.deepEqual(search('science'), ['衍射分析']);
});

test('[starfield] rail sorts lit challenges by recency, best score, signed SOTA gap and submissions in both scopes', async (t) => {
  const attempts = [
    ['b', 55, '2026-12-02T01:00:00Z'],
    ['a', 70, '2026-11-01T01:00:00Z'],
    ['d', undefined, 'invalid'],
    ['f', 10, undefined, 'Alpha'],
    ['e', 90, undefined, 'Zulu'],
    ['b', 70, '2026-12-01T01:00:00Z'],
    ['a', 5, '2026-12-10T01:00:00Z'],
    ['c', 0, '2026-12-04T01:00:00Z'],
  ].map(([challengeId, score, createdAt, challengeTitle], i) => ({
    id: i + 1, challengeId, challengeTitle, score, createdAt, scoringState: { scoreIsFinal: score !== undefined },
  }));
  const f = await starfieldFixture(t, {
    attempts,
    workspaceTasks: [
      { challenge: { id: 'd', tags: ['pending'] }, attemptCount: 4 },
      { challenge: { id: 'b' }, attemptCount: 3 },
    ],
    sota: { a: 90, b: 60, c: 100, d: 200, f: 0 },
    periods: [{ slug: '4', labelZh: '第四期', challengeIds: ['a', 'b', 'u'] }],
    catalog: [{ id: 'u', title: 'Unlit' }],
  });
  let tree = f.renderStarfield();
  const rail = () => f.find(tree, (n) => n.props?.['data-rail-mode']);
  const sort = () => f.find(rail(), (n) => n.props?.className === 'pg-sf-sort-select');
  const search = () => f.find(rail(), (n) => n.type === 'input');
  const rows = () => findAll(rail(), (n) => n.props?.['data-challenge-id']).map((n) => n.props['data-challenge-id']);
  const change = (control, value) => {
    control.props.onChange({ target: { value } });
    tree = f.renderStarfield();
  };
  assert.equal(rail().props['data-rail-mode'], 'all');
  assert.equal(sort().props.value, 'recent');
  assert.equal(sort().props['aria-label'], '赛题排序');
  assert.deepEqual(findAll(sort(), (n) => n.type === 'option').map(text), ['最近提交', '得分高→低', '得分低→高', '离榜首最远', '提交最多']);
  const recent = ['a', 'c', 'b', 'd', 'f', 'e'];
  assert.deepEqual(rows(), recent, 'latest non-first attempt wins, missing times fall back to counts and titles');
  for (const [mode, expected] of [
    ['score-desc', ['e', 'a', 'b', 'f', 'c', 'd']],
    ['score-asc', ['c', 'f', 'a', 'b', 'e', 'd']],
    ['gap-desc', ['c', 'a', 'b', 'f', 'd', 'e']],
    ['subs-desc', ['d', 'b', 'a', 'c', 'e', 'f']],
    ['recent', recent],
  ]) {
    change(sort(), mode);
    assert.deepEqual(rows(), expected, mode);
    assert.ok(f.find(rail(), (n) => n.props?.['data-unlit'] === 'u'));
  }
  change(search(), 'pending');
  assert.deepEqual(rows(), ['d']);
  change(sort(), 'subs-desc');
  assert.deepEqual(rows(), ['d']);
  change(search(), '');
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  tree = f.renderStarfield();
  assert.equal(rail().props['data-rail-mode'], 'nebula');
  assert.equal(search(), undefined);
  assert.equal(sort().props.value, 'subs-desc', 'sorting stays available with just two lit stars');
  assert.deepEqual(rows(), ['b', 'a']);
  change(sort(), 'gap-desc');
  assert.deepEqual(rows(), ['a', 'b']);
  f.find(rail(), (n) => n.props?.['data-challenge-id'] === 'a').props.onClick();
  tree = f.renderStarfield();
  assert.equal(sort(), undefined);
});

test('[starfield] period filter, text search and sort work together in a dense nebula', async (t) => {
  const ids = Array.from({ length: HIGH_DENSITY_THRESHOLD }, (_, i) => `item-${i}`);
  const f = await starfieldFixture(t, {
    attempts: ids.map((challengeId, i) => ({
      id: i + 1, challengeId, challengeTitle: i % 2 === 0 ? 'Even' : 'Odd', score: i, scoringState: { scoreIsFinal: true },
    })),
    periods: [
      { slug: '1', labelZh: '第一期', challengeIds: ids.slice(0, 5) },
      { slug: '2', labelZh: '第二期', challengeIds: ids.slice(5) },
    ],
    catalog: [{ id: 'hidden', title: 'Hidden preview' }],
  });
  let tree = f.renderStarfield();
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  tree = f.renderStarfield();
  const control = (className) => f.find(tree, (n) => n.props?.className === className);
  const period = control('pg-sf-period-select');
  const first = f.find(period, (n) => n.type === 'option' && text(n) === '第一期');
  period.props.onChange({ target: { value: first.props.value } });
  control('pg-sf-search-input').props.onChange({ target: { value: 'even' } });
  control('pg-sf-sort-select').props.onChange({ target: { value: 'score-desc' } });
  f.find(tree, (n) => n.props?.role === 'combobox').props.onChange({ target: { value: 'Hidden preview' } });
  tree = f.renderStarfield();
  assert.deepEqual(findAll(tree, (n) => n.props?.className === 'pg-sf-row').map((n) => n.props['data-challenge-id']),
    ['item-4', 'item-2', 'item-0']);
  assert.equal(f.find(tree, (n) => n.props?.role === 'option'), undefined, 'dense layouts suppress unlit catalog entries');
});

test('[starfield] zero-input quick suggestions group recent and farthest-from-top lit stars with scope, keyboard and dismissal support', async (t) => {
  const docListeners = new Map();
  const prevDoc = globalThis.document;
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  });

  const attempts = [
    ['r1', '最近一', 80, '2026-12-25T10:00:00Z'],
    ['r2', '最近二', 75, '2026-12-24T10:00:00Z'],
    ['r3', '最近三', 70, '2026-12-23T10:00:00Z'],
    ['r4', '最近四', 65, '2026-12-22T10:00:00Z'],
    ['r5', '最近五', 60, '2026-12-21T10:00:00Z'],
    ['g1', '可冲刺一', 50, '2026-12-10T10:00:00Z'],
    ['g2', '可冲刺二', 45, '2026-12-09T10:00:00Z'],
    ['g3', '已领先', 95, '2026-12-08T10:00:00Z'],
    ['g4', '可冲刺四', 70, '2026-12-07T10:00:00Z'],
    ['g0', '外部高差', 30, '2026-12-06T10:00:00Z'],
  ].map(([challengeId, challengeTitleZh, score, createdAt], i) => ({
    id: i + 1, challengeId, challengeTitleZh, score, createdAt, scoringState: { scoreIsFinal: true },
  }));
  const f = await starfieldFixture(t, {
    attempts,
    sota: { r1: 99, r2: 95, r3: 90, r4: 85, r5: 80, g1: 80, g2: 90, g3: 90, g4: 85, g0: 90 },
    periods: [{ slug: '3', labelZh: '第三期', challengeIds: ['r1', 'r2', 'r3', 'r4', 'r5', 'g1', 'g2', 'g3', 'g4', 'unlit-9'] }],
    catalog: [{ id: 'unlit-9', title: 'Unlit Nine', titleZh: '未做九' }],
  });
  globalThis.window.matchMedia = () => ({ matches: true });
  let tree = f.renderStarfield();
  const update = () => { tree = f.renderStarfield(); };
  const input = () => f.find(f.find(tree, (n) => n.props?.['data-starfield']), (n) => n.props?.role === 'combobox');
  const groups = () => findAll(tree, (n) => n.props?.['data-suggestion-group']);
  const options = () => findAll(tree, (n) => n.props?.role === 'option');
  const rail = () => f.find(tree, (n) => n.props?.['data-rail-mode']);
  const zoom = () => Number.parseFloat(text(f.find(tree, (n) => n.props?.['data-zoom-readout'])));
  const press = (key) => {
    const event = { key, preventDefault: t.mock.fn(), stopPropagation: t.mock.fn() };
    input().props.onKeyDown(event);
    assert.equal(event.preventDefault.mock.callCount(), 1);
    assert.equal(event.stopPropagation.mock.callCount(), 1);
    update();
  };

  assert.equal(input().props['aria-expanded'], false);
  assert.equal(options().length, 0);

  // Focusing empty input opens both Recent (5) and Farthest from top (3, deduplicated, positive gap only).
  input().props.onFocus();
  update();
  assert.equal(input().props['aria-expanded'], true);
  assert.equal(f.find(tree, (n) => n.props?.role === 'listbox').props['aria-label'], '快速跳转建议');
  assert.deepEqual(groups().map((g) => g.props['data-suggestion-group']), ['recent', 'farthest']);
  assert.match(text(groups()[0]), /最近做过/);
  assert.match(text(groups()[1]), /离榜首最远/);
  assert.deepEqual(
    findAll(groups()[0], (n) => n.props?.role === 'option').map((n) => n.props['data-challenge-id']),
    ['r1', 'r2', 'r3', 'r4', 'r5'],
  );
  assert.deepEqual(
    findAll(groups()[1], (n) => n.props?.role === 'option').map((n) => n.props['data-challenge-id']),
    ['g0', 'g2', 'g1'],
  );
  assert.deepEqual(
    findAll(groups()[1], (n) => n.props?.['data-gap'] === 'true').map(text),
    ['差 60', '差 45', '差 30'],
  );

  // Keyboard navigation crosses seamlessly from group 1 into group 2 and flies to the chosen star on Enter.
  for (let i = 0; i < 5; i += 1) press('ArrowDown');
  assert.equal(options()[5].props['data-challenge-id'], 'g0');
  assert.equal(options()[5].props['aria-selected'], true);
  assert.equal(input().props['aria-activedescendant'], options()[5].props.id);
  press('Enter');
  assert.equal(input().props['aria-expanded'], false);
  assert.equal(rail().props['data-rail-mode'], 'star');
  assert.equal(text(f.find(rail(), (n) => n.props?.className === 'pg-sf-detail-title')), '外部高差');
  assert.ok(zoom() >= 1.45);

  // Inside an active nebula, quick suggestions scope to that nebula only (g0 outside nebula drops, g4 enters).
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  update();
  assert.equal(rail().props['data-rail-mode'], 'nebula');
  input().props.onClick();
  update();
  assert.deepEqual(
    findAll(groups()[1], (n) => n.props?.role === 'option').map((n) => n.props['data-challenge-id']),
    ['g2', 'g1', 'g4'],
  );

  // Mouse click selects and closes cleanly.
  options()[5].props.onClick();
  update();
  assert.equal(input().props['aria-expanded'], false);
  assert.equal(rail().props['data-rail-mode'], 'star');
  assert.equal(text(f.find(rail(), (n) => n.props?.className === 'pg-sf-detail-title')), '可冲刺二');

  // Escape, blur, and outside pointerdown all dismiss the empty-query dropdown cleanly.
  input().props.onFocus();
  update();
  assert.equal(input().props['aria-expanded'], true);
  press('Escape');
  assert.equal(input().props['aria-expanded'], false);

  input().props.onClick();
  update();
  assert.equal(input().props['aria-expanded'], true);
  input().props.onBlur();
  update();
  assert.equal(input().props['aria-expanded'], false);

  input().props.onFocus();
  update();
  assert.equal(input().props['aria-expanded'], true);
  for (const fn of [...(docListeners.get('pointerdown') ?? [])]) fn({ target: {} });
  update();
  assert.equal(input().props['aria-expanded'], false);

  // When only <=5 lit stars exist (nothing outside Group 1), the empty Farthest section is omitted.
  const compact = await starfieldFixture(t, {
    attempts: [
      { id: 1, challengeId: 'only-1', challengeTitleZh: '唯一题', score: 40, createdAt: '2026-12-20T00:00:00Z', scoringState: { scoreIsFinal: true } },
    ],
    sota: { 'only-1': 90 },
  });
  let compactTree = compact.renderStarfield();
  compact.find(compactTree, (n) => n.props?.role === 'combobox').props.onFocus();
  compactTree = compact.renderStarfield();
  assert.deepEqual(
    findAll(compactTree, (n) => n.props?.['data-suggestion-group']).map((g) => g.props['data-suggestion-group']),
    ['recent'],
  );
});

test('[css] focus-ring rules avoid double rings and ancestor specificity overrides', () => {
  assert.match(starfieldCss, /\.pg-star-search-field:focus-within\{[^}]*border-color:var\(--pg-accent\)/);
  assert.match(
    starfieldCss,
    /\.pg-starfield-page \.pg-star-search-field input:focus,\.pg-starfield-page \.pg-star-search-field input:focus-visible\{outline:none;box-shadow:none\}/,
  );
  assert.match(starfieldCss, /\.pg-starfield-rail \.pg-sf-search-bar :is\(input,select\):focus-visible\{outline:2px solid var\(--pg-accent\);outline-offset:1px\}/);
  assert.match(challengeDetailCss, /\.pg-detail-more-menu \.pg-detail-more-item:focus-visible\{outline:2px solid var\(--pg-accent\);outline-offset:-2px\}/);
  assert.equal(collaborationMapCss.match(/\.pg-collaboration-telemetry:focus-visible/g)?.length, 1);
  assert.doesNotMatch(controllerPanelCss, /\.pg-controller-inspector :is\(h2,summary\):focus-visible/);
  assert.match(controllerPanelCss, /\.pg-controller-inspector h2:focus-visible/);
});

test('[A1] ControllerPanel -> PlaygroundWorkbench -> SubmitPage -> StarfieldView forwards 2-arg handoff and requestTask to ChallengeDetailDrawer', async (t) => {
  const dispatchCalls = [];
  const requestedTasks = [];
  const f = await clientFixture(t, {
    connection: {
      rpc: {
        call: async (_route, method, { args: { input } }) => {
          if (method.endsWith('/dispatchChallenge')) {
            dispatchCalls.push(input);
            return { ok: true, value: { kind: 'accepted', sessionId: input.sessionId } };
          }
          if (input?.action === 'challenge') return { ok: true, value: { id: 'star-ch-1', title: 'Star Challenge', content: 'Body', contentGated: false } };
          if (input?.action === 'atlas_schedules') return { ok: true, value: { ok: true, memberships: {} } };
          if (input?.action === 'my_attempts') return {
            ok: true,
            value: {
              ok: true,
              baseUrl: railBase,
              items: [{ id: 701, challengeId: 'star-ch-1', challengeTitle: 'Star Challenge', baseUrl: railBase, score: 85, scoringState: { scoreIsFinal: true } }],
              attemptEvidence: [{ id: 701, challengeId: 'star-ch-1', challengeTitle: 'Star Challenge', baseUrl: railBase, score: 85, scoringState: { scoreIsFinal: true } }],
            },
          };
          if (input?.action === 'challenge_leaderboard') return { ok: true, value: { ok: true, sota: { score: 95 } } };
          return { ok: true, value: { ok: true } };
        },
      },
    },
  });
  const main = f.registrations.get('main');
  const library = f.registrations.get('playground.library');
  const baseInjected = main.definition.inject();
  let libraryProps;
  const controllerProps = {
    ...baseInjected,
    controllerSelection: { view: 'submissions', workspaceId: 'ws-star', sessionId: 'ctrl-star' },
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-star', title: 'Star WS', path: '/ws/star', sessionIds: ['ctrl-star'] }], archivedSessionIds: [] }),
    useSessions: (fn) => fn({ ids: ['ctrl-star'], byId: { 'ctrl-star': { id: 'ctrl-star', workspaceId: 'ws-star', blank: false } }, projectionsBySession: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'ctrl-star', archived: false, blank: false, controllers: [{ sessionId: 'ctrl-star', index: 1, archived: false, blank: false }] }),
    openControllerChat: async () => {},
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    requestTask: (req) => requestedTasks.push(req),
    renderSlot: (name, data) => {
      if (name === 'playground.library' && data.section === 'submissions') libraryProps = data;
      return null;
    },
  };
  let root = f.render(main.Component, controllerProps);
  const cleanups = f.effects.splice(0).map((effect) => effect());
  t.after(() => cleanups.forEach((cleanup) => cleanup?.()));
  await settle();
  root = f.render(main.Component, controllerProps);
  f.find(root, (n) => n.type?.name === 'AuthStatusPanel').props.onStatusChange('authenticated', { id: railAccount }, railBase);
  root = f.render(main.Component, controllerProps);
  assert.ok(libraryProps?.handoff?.direct, 'submissions library receives direct handoff target');
  assert.equal(typeof libraryProps.requestTask, 'function', 'submissions library receives requestTask');

  // Verify PlaygroundWorkbench forwards BOTH handoff and requestTask into SubmitPage (not dropped by destructuring!)
  const wbTree = f.render(library.Component, {
    ...library.definition.inject(),
    ...libraryProps,
    useSessions: controllerProps.useSessions,
    useWorkspaces: controllerProps.useWorkspaces,
  });
  assert.equal(wbTree.type?.name, 'SubmitPage');
  assert.equal(wbTree.props.handoff, libraryProps.handoff, 'PlaygroundWorkbench forwards handoff to SubmitPage');
  assert.equal(wbTree.props.requestTask, libraryProps.requestTask, 'PlaygroundWorkbench forwards requestTask to SubmitPage');

  // Verify 2-arg handoff.start({ id, title }, { direct: true }) triggers direct dispatch without treating options as notice
  const mounted = renderWithEffects(f, wbTree, (node) =>
    f.expand(f.render(node.type, { ...node.props, active: true }), ['StarfieldView'], 'drawer-starfield'));
  t.after(() => mounted.unmount());
  let page = mounted.update();
  f.find(page, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  page = mounted.update();
  const rail = f.find(page, (n) => n.type?.name === 'StarfieldInspectorRail');
  const openDrawer = () => {
    rail.props.onOpenStatement({ id: 'star-ch-1', title: 'Star Challenge' });
    const drawer = f.find(mounted.update(), (n) => n.type?.name === 'ChallengeDetailDrawer');
    return f.expand(drawer, ['ChallengeDetailDrawer', 'DispatchChallengeButton'], 'star-drawer');
  };
  const menuItem = (label) => {
    f.find(openDrawer(), (n) => n.props?.className === 'pg-button pg-detail-more-trigger').props.onClick();
    return f.find(openDrawer(), (n) => n.props?.role === 'menuitem' && text(n).includes(label));
  };
  const primary = f.find(openDrawer(), (n) => n.type === 'button' && n.props?.className?.includes('pg-primary'));
  await primary.props.onClick();
  await settle();
  assert.equal(dispatchCalls.length, 1);
  assert.equal(dispatchCalls[0].challengeId, 'star-ch-1');
  assert.equal(dispatchCalls[0].workspaceId, 'ws-star');
  assert.equal(dispatchCalls[0].notice, undefined, '2nd arg options must never be misinterpreted as a notice');

  // Verify 2-arg handoff.start({ id, title }, { openDialog: true }) opens the workspace dialog instead of direct dispatch
  menuItem('交给其他工作区主控').props.onClick();
  root = f.render(main.Component, controllerProps);
  const dialog = f.find(root, (n) => n.type?.name === 'ControllerHandoffDialog');
  assert.ok(dialog, '{ openDialog: true } opens ControllerHandoffDialog');
  assert.equal(dialog.props.state.challenge.id, 'star-ch-1');

  // Verify requestTask works end-to-end
  menuItem('新建独立对话').props.onClick();
  assert.deepEqual(requestedTasks, [{ id: 'star-ch-1', title: 'Star Challenge', mode: 'participate' }]);
});

test('[A6][B4][B5][B6] Starfield defaults rail width to 340px, resets selection/drawer on authScope change, revalidates expired SOTA per-challenge, and cleans drag state on blur/deactivate', async (t) => {
  let clock = Date.UTC(2026, 11, 21, 10, 0, 0);
  t.mock.method(Date, 'now', () => clock);

  const storage = new Map();
  const winListeners = new Map();
  const sotaCalls = [];
  let sotaScore = 80;
  let currentAccount = 'acc-1';
  let currentActive = true;
  const f = await submitFixture(t, {
    account: currentAccount,
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const id = currentAccount === 'acc-1' ? 'ch-a' : 'ch-b';
        return {
          ok: true,
          baseUrl: railBase,
          items: [{ id: 1, challengeId: id, challengeTitle: id, baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } }],
          attemptEvidence: [{ id: 1, challengeId: id, challengeTitle: id, baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } }],
        };
      }
      if (input.action === 'challenge_leaderboard') {
        sotaCalls.push(input.challengeId);
        return { ok: true, sota: { score: sotaScore } };
      }
      return { ok: true };
    },
  });
  Object.assign(globalThis.window, {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
  });

  const svgListeners = new Map();
  const fakeSvg = {
    addEventListener(type, fn) {
      if (!svgListeners.has(type)) svgListeners.set(type, new Set());
      svgListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => svgListeners.get(type)?.delete(fn),
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
  };
  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => {
      const tree = f.expand(
        f.render(node.type, { ...node.props, account: currentAccount, active: currentActive, ...extra }),
        ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'],
        'starfield-audit',
      );
      const svg = f.find(tree, (n) => n.props?.className === 'pg-star-svg');
      if (svg) svg.props.ref.current = fakeSvg;
      return tree;
    },
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  await settle();
  tree = mounted.update();

  // B6: clean profile defaults rail width to 340px (not 260px from Number(null) === 0).
  const splitter = f.find(tree, (n) => n.props?.role === 'separator' && n.props?.['aria-orientation'] === 'vertical');
  assert.equal(splitter.props['aria-valuenow'], 340, 'clean profile uses RAIL_WIDTH_DEFAULT (340px)');

  // B4: initial SOTA fetch for ch-a records per-challenge fetchedAt timestamp.
  assert.ok(sotaCalls.includes('ch-a'), 'initial SOTA fetch runs for ch-a');
  const cachedSota = JSON.parse(storage.get('playground.starfield.sota.v1'));
  const entryA = cachedSota.entries.find(([k]) => k.includes('"ch-a"'));
  assert.ok(entryA, 'SOTA cache entry exists for ch-a');
  assert.equal(entryA[2], clock, 'SOTA cache entry stores its own fetchedAt timestamp');

  // B5: start splitter drag, then fire window blur -> resizing state resets cleanly.
  splitter.props.onPointerDown({ button: 0, clientX: 500, preventDefault() {} });
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.['data-starfield-page'] === 'true').props['data-resizing-rail'], 'true');
  for (const fn of [...(winListeners.get('blur') ?? [])]) fn();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.['data-starfield-page'] === 'true').props['data-resizing-rail'], undefined);

  // Select star and open statement drawer, then switch account -> selection & drawer reset (A6).
  const starA = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'ch-a' && n.props?.['data-star']);
  assert.ok(starA);
  const svg = () => f.find(tree, (n) => n.props?.className === 'pg-star-svg');
  const drag = () => {
    svg().props.onPointerDown({ button: 0, clientX: 100, clientY: 100 });
    for (const fn of winListeners.get('pointermove')) fn({ clientX: 140, clientY: 120 });
    tree = mounted.update();
    assert.equal(svg().props['data-dragging'], 'true');
  };
  drag();
  for (const fn of winListeners.get('pointerup')) fn();
  for (const fn of svgListeners.get('lostpointercapture')) fn();
  starA.props.onClick();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.props?.['data-star'] === starA.props['data-star']).props['aria-pressed'], false);
  drag();
  currentActive = false;
  mounted.update();
  currentActive = true;
  tree = mounted.update();
  assert.equal(svg().props['data-dragging'], undefined);
  starA.props.onClick();
  tree = mounted.update();
  const openStmt = f.find(tree, (n) => n.type === 'button' && (n.props?.['data-action'] === 'open-statement' || String(n.props?.children).includes('查看题面')));
  assert.ok(openStmt);
  openStmt.props.onClick();
  tree = mounted.update();
  assert.ok(f.find(tree, (n) => n.type?.name === 'ChallengeDetailDrawer'), 'drawer opened for ch-a');
  currentAccount = 'acc-2';
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  assert.equal(f.find(tree, (n) => n.type?.name === 'ChallengeDetailDrawer'), undefined, 'drawer closes on authScope switch');

  // B4: advance clock to 1h TTL and reactivate panel -> expired in-memory SOTA revalidates!
  sotaScore = 99;
  clock += 60 * 60 * 1000;
  currentActive = false;
  tree = mounted.update();
  currentActive = true;
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  assert.equal(sotaCalls.filter((id) => id === 'ch-b').length, 2, 'expired in-memory SOTA revalidates on reactivation');
});

test('[B4] continuously active Starfield refreshes expired SOTA scores automatically when TTL elapses', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 21, 10, 0, 0) });
  let sotaCalls = 0;
  let failures = [];
  let otherCalls = 0;
  let score = 81;
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const items = ['ttl-ch', 'other'].map((challengeId, id) => ({
          id: id + 9, challengeId, challengeTitle: challengeId, baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true },
        }));
        return { ok: true, baseUrl: railBase, items, attemptEvidence: items };
      }
      if (input.action === 'challenge_leaderboard') {
        if (input.challengeId === 'ttl-ch') sotaCalls += 1;
        else if (input.challengeId === 'other') otherCalls += 1;
        if (failures === 'all' || failures.includes(input.challengeId)) return { ok: false };
        return { ok: true, sota: { score } };
      }
      return { ok: true };
    },
  });
  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => f.expand(
      f.render(node.type, { ...node.props, active: true, ...extra }),
      ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'],
      'starfield-ttl',
    ),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  await settle();
  tree = mounted.update();
  assert.equal(sotaCalls, 1, 'initial SOTA fetch runs once');

  // Stay continuously active: advancing 59 minutes must NOT refresh yet.
  t.mock.timers.tick(59 * 60 * 1000);
  mounted.update();
  await settle();
  assert.equal(sotaCalls, 1, 'SOTA does not refresh before 1h TTL expires');

  // Advancing past 1h triggers scheduled expiry refresh while staying continuously active!
  score = 95;
  t.mock.timers.tick(2 * 60 * 1000);
  mounted.update();
  await settle();
  mounted.update();
  assert.equal(sotaCalls, 2, 'continuously active Starfield refreshes SOTA after 1h TTL elapses');

  const advance = async (minutes) => {
    t.mock.timers.tick(minutes * 60 * 1000 + 1);
    mounted.update();
    await settle();
    mounted.update();
  };
  failures = ['ttl-ch'];
  await advance(60);
  assert.equal(sotaCalls, 3);
  assert.equal(otherCalls, 3);
  failures = [];
  await advance(60);
  assert.equal(sotaCalls, 4, 'partial failure retries on next automatic expiry');
  assert.equal(otherCalls, 4);
  failures = 'all';
  await advance(60);
  assert.equal(sotaCalls, 5);
  assert.equal(otherCalls, 5);
  failures = [];
  await advance(5);
  assert.equal(sotaCalls, 6, 'total failure schedules a five-minute retry');
  assert.equal(otherCalls, 6);
});

test('[starfield] Starfield views preserve significant precision for tiny fractional scores', async (t) => {
  const f = await starfieldFixture(t, {
    attempts: [
      {
        id: 901,
        challengeId: 'tiny-frac-ch',
        challengeTitle: 'Tiny Metric Challenge',
        challengeTitleZh: '极小分值赛题',
        score: 0.003,
        scoringState: { scoreIsFinal: true },
        createdAt: '2026-12-24T08:00:00Z',
      },
      {
        id: 902,
        challengeId: 'unit-frac-ch',
        challengeTitle: 'Unit Metric Challenge',
        challengeTitleZh: '小数分值赛题',
        score: 0.85,
        scoringState: { scoreIsFinal: true },
        createdAt: '2026-12-23T08:00:00Z',
      },
    ],
    sota: { 'tiny-frac-ch': 0.00425, 'unit-frac-ch': 0.87 },
    periods: [{ slug: '1', labelZh: '第一期', challengeIds: ['tiny-frac-ch', 'unit-frac-ch'] }],
  });
  let tree = f.renderStarfield();
  const listRow = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'tiny-frac-ch' && n.props?.className === 'pg-sf-row');
  assert.ok(listRow, 'renders rail list row for tiny-score challenge');
  assert.match(text(listRow), /0\.003\s+\/\s+0\.00425/, 'list row preserves fractional precision instead of 0 / 0');
  const barFill = f.find(listRow, (n) => n.props?.className === 'pg-sf-bar-fill');
  assert.equal(barFill?.props?.style?.width, '71%');

  const unitRow = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'unit-frac-ch' && n.props?.className === 'pg-sf-row');
  assert.match(text(unitRow), /0\.85\s+\/\s+0\.87/, 'sub-unit SOTA keeps two decimals instead of rounding 0.87 to 0.9');

  const starGroup = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'tiny-frac-ch' && n.props?.className === 'pg-star-group');
  assert.match(starGroup?.props?.['aria-label'] ?? '', /0\.003 \/ 0\.00425/, 'canvas star label preserves fractional precision');

  // Open detail card and check big score + SOTA gap + chart SOTA label + attempt row
  listRow.props.onClick();
  tree = f.renderStarfield();
  const detailCard = f.find(tree, (n) => n.props?.className === 'pg-sf-detail-card');
  assert.match(text(detailCard), /0\.003\s+\/\s+0\.00425/);
  assert.match(text(detailCard), /0\.00125/);
  assert.match(text(detailCard), /SOTA 0\.00425/);
  const attemptRow = f.find(tree, (n) => n.props?.['data-attempt-id'] === '901');
  assert.match(text(attemptRow), /0\.003/);
});
