import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HIGH_DENSITY_THRESHOLD,
  ZOOM_MIN_DENSE,
  buildLiveChallengeSeriesIndex,
  computeStarfieldLayout,
  estimateTextWidth,
  fitCamera,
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
import { computeProgressFrontier, scoreProgressOf } from '../../src/client/starfield/progress-frontier.js';
import { starfieldCss } from '../../src/client/starfield/styles.js';
import { challengeDetailCss } from '../../src/client/catalog/styles.js';
import { collaborationMapCss } from '../../src/client/controller/collaboration-map-styles.js';
import { controllerPanelCss } from '../../src/client/controller/styles.js';
import {
  clientFixture,
  deferred,
  findAll,
  focusDom,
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

function assertDisjoint(boxes) {
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      assert.ok(a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY,
        `overlapping boxes ${JSON.stringify(a)} and ${JSON.stringify(b)}`);
    }
  }
}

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
    obstacles: layout.nebulae.map((nb) => nb.pill),
  }).values()];
  assert.ok(placed.length > 1);
  assertDisjoint([layout.nebulae[0].pill, ...placed.map((label) => label.box)]);
});

test('[starfield] stacked competition pills stay on canvas and disjoint when several series share one star', () => {
  const competitions = Array.from({ length: 15 }, (_, i) => 'series-' + i);
  const groups = [{ key: 'shared', challenge: { id: 'shared', title: 'AI 文献阅读 Group', competitions } }];
  const { nebulae, stars, worldW, worldH } = computeStarfieldLayout(groups, () => ({ pillW: 280 }));
  const obstacles = nebulae.map((nb) => nb.pill);
  assert.equal(obstacles.length, competitions.length);
  assert.ok(obstacles.every((box) => box.minX >= 0 && box.maxX <= worldW && box.minY >= 0 && box.maxY <= worldH));
  const label = resolveStarLabels(stars, { obstacles, focusedKey: 'shared' }).get('shared');
  assertDisjoint([...obstacles, label.box]);
});

test('[starfield] fixed pills, callouts and captions block every star label placement, including priority fallbacks', () => {
  const star = { key: 'a', x: 400, y: 300, nebulae: ['weekly'], group: { challenge: { title: 'Star' } } };
  const pill = { minX: 310, maxX: 490, minY: 253, maxY: 286 };
  const callout = { minX: 340, maxX: 460, minY: 314, maxY: 348 };
  const track = { minX: 420, maxX: 490, minY: 290, maxY: 310 };
  const obstacles = Object.freeze([pill, callout, track]);
  const below = resolveStarLabels([star], { obstacles: [pill], scoreOf: () => '80 / 90' }).get(star.key);
  assert.equal(below.placement, 'below');
  assert.ok(below.score.box.minY >= below.box.maxY + 3);
  assertDisjoint([pill, below.box, below.score.box]);
  const right = resolveStarLabels([star], { obstacles: [pill, callout] }).get(star.key);
  assert.equal(right.placement, 'right');
  assertDisjoint([pill, callout, right.box]);
  const left = resolveStarLabels([star], { obstacles, focusedKey: star.key, scoreOf: () => '80 / 90' }).get(star.key);
  assert.equal(left.placement, 'left');
  assertDisjoint([...obstacles, left.box]);
  assert.equal(left.score, undefined, 'the score would overlap the callout');

  const dim = { ...star, group: { ...star.group, unlit: true } };
  const dimTitle = resolveStarLabels([dim], { z: 1.5, obstacles, hoveredKey: dim.key }).get(dim.key);
  assert.equal(dimTitle.placement, 'left');
  assertDisjoint([...obstacles, dimTitle.box]);
  const blocked = [{ minX: 200, maxX: 600, minY: 150, maxY: 450 }];
  for (const target of [star, dim]) {
    assert.equal(resolveStarLabels([target], { focusedKey: target.key, obstacles: blocked }).size, 0);
  }
});

test('[starfield] both lines of adjacent period callouts clear the outermost star ring, pills and siblings', () => {
  const groups = Array.from({ length: 16 }, (_, i) => ({ key: `week-${i}`, challenge: { id: `week-${i}` } }));
  const periods = groups.map(({ key }, i) => ({
    slug: String(i), labelZh: `第 ${i} 期`, labelEn: `Weekly challenge ${i}`, challengeIds: [key],
  }));
  const layout = computeStarfieldLayout(groups, {
    liveMemberships: { 'bohr-product': { periods } },
    localize: (_, en) => en,
  });
  const [nb] = layout.nebulae;
  assert.equal(nb.subClusters.length, periods.length);
  assertDisjoint([nb.pill, ...nb.subClusters.map((sc) => sc.callout)]);
  for (const sc of nb.subClusters) {
    const top = Math.min(...sc.stars.map((star) => star.y));
    assert.ok(sc.calloutY + 14 + 5 < top - 24, `${sc.id} metadata clears the enlarged ring`);
    assert.ok(sc.callout.minY <= sc.calloutY - 12.5 && sc.callout.maxY >= sc.calloutY + 14);
    assert.ok(sc.callout.maxX - sc.callout.minX >= estimateTextWidth(sc.calloutTitle, 12.5));
    assert.match(sc.calloutTitle, /^Weekly challenge /);
  }
});

test('[starfield] a crowded period layer preserves the running title and keeps callouts on canvas', () => {
  const groups = Array.from({ length: 80 }, (_, i) => ({
    key: `t${i}`, challenge: { id: `t${i}`, title: `图形星域挑战 ${i}` },
    rows: i === 0 ? [{ state: 'running' }] : [],
  }));
  const periods = groups.map(({ key }, i) => ({ slug: String(i), labelZh: `第 ${i} 期 赛题专场`, challengeIds: [key] }));
  const { nebulae: [nb], stars, worldW, worldH } = computeStarfieldLayout(groups, {
    liveMemberships: { 'bohr-product': { periods } },
  });
  const obstacles = [nb.pill, ...nb.subClusters.map((sc) => sc.callout)];
  assert.equal(obstacles.length, periods.length + 1);
  assert.ok(obstacles.every((box) => box.minY >= 0 && box.minX >= 0 && box.maxX <= worldW && box.maxY <= worldH));
  const titles = resolveStarLabels(stars, {
    z: 1.05, camX: worldW / 2, camY: worldH / 2, worldW, worldH,
    highDensityIds: new Set([nb.id]), obstacles,
  });
  assert.deepEqual([...titles.keys()], ['t0']);
  assertDisjoint([...obstacles, titles.get('t0').box]);
});

test('[starfield] zoom eligibility respects exact boundaries, density, selection and priority', () => {
  const stars = ['done', 'running', 'hover', 'focus', 'error', 'sparse', 'unlit'].map((key, i) => ({
    key, x: 220 + i * 100, y: 300, status: key,
    nebulae: [i < 5 ? 'dense' : 'small'], group: { challenge: { id: key }, unlit: key === 'unlit' },
  }));
  const labels = (z, activeNebulaId) => [...resolveStarLabels(stars, {
    z, highDensityIds: new Set(['dense']), focusedKey: 'focus', hoveredKey: 'hover', activeNebulaId,
  }).keys()].sort();
  const priority = ['focus', 'hover', 'running'];
  assert.deepEqual(labels(0.899, 'small'), priority);
  assert.deepEqual(labels(0.90, 'dense'), [...priority, 'sparse']);
  assert.deepEqual(labels(1.05, 'small'), [...priority, 'sparse', 'unlit']);
  assert.deepEqual(labels(1.349, 'dense'), [...priority, 'sparse']);
  assert.deepEqual(labels(1.35, 'dense'), stars.map((star) => star.key).sort());
  assert.deepEqual([0.899, 0.90, 1.349, 1.35].map((z) => semanticZoomLevel(z, true)), [0, 1, 1, 2]);
});

test('[starfield] slider hands off from periods to dense titles without overlapping visible SVG labels', async (t) => {
  const ids = Array.from({ length: 15 }, (_, i) => `weekly-${i}`);
  const periods = [
    { slug: '1', labelZh: '第一期', challengeIds: ids.slice(0, 13) },
    { slug: '2', labelZh: '第二期', challengeIds: ids.slice(13) },
  ];
  const f = await submitFixture(t, {
    account: null,
    platformBase: railBase,
    query: async ({ action }) => action === 'atlas_schedules'
      ? { ok: true, memberships: { 'bohr-product': { periods } } }
      : { ok: true },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const workspaceTasks = ids.map((id, i) => ({
    childId: id, state: i === 0 ? 'running' : 'ended', challenge: { id, title: `Task ${i}`, baseUrl: railBase },
  }));
  const mounted = renderWithEffects(f, view, (node) => f.renderElement(node, { workspaceTasks }));
  t.after(() => mounted.unmount());
  let tree = mounted.update();
  await settle();
  tree = mounted.update();
  const zoom = (value) => {
    f.find(tree, (n) => n.props?.className === 'pg-starfield-zoom-slider').props.onChange({ target: { value } });
    tree = mounted.update();
  };
  const star = (i) => f.find(tree, (n) => n.props?.['data-challenge-id'] === ids[i]);
  const titles = () => findAll(tree, (n) => n.props?.className?.includes('pg-star-label'));
  const callouts = () => findAll(tree, (n) => n.props?.['data-subcluster-callout']);
  const captions = () => findAll(tree, (n) => n.props?.['data-track-caption']);
  const level = () => f.find(tree, (n) => n.props?.['data-starfield']).props['data-semantic-level'];
  const assertClear = () => {
    const pill = f.find(tree, (n) => n.props?.className === 'pg-nebula-pill-hit').props;
    const boxes = [{
      minX: Number(pill.x), maxX: Number(pill.x) + Number(pill.width),
      minY: Number(pill.y), maxY: Number(pill.y) + Number(pill.height),
    }];
    for (const node of [...titles(), ...captions(), ...findAll(tree, (n) => n.props?.className?.includes('pg-star-sub'))]) {
      const { x, y, fontSize = 10 } = node.props;
      const half = estimateTextWidth(text(node), fontSize) / 2;
      boxes.push({ minX: x - half, maxX: Number(x) + half, minY: y - fontSize, maxY: Number(y) + 4 });
    }
    for (const callout of callouts()) {
      const [title, meta] = findAll(callout, (n) => n.type === 'text');
      const { x, y } = title.props;
      const half = Math.max(estimateTextWidth(text(title), 12.5), estimateTextWidth(text(meta), 10)) / 2;
      boxes.push({ minX: x - half, maxX: Number(x) + half, minY: y - 14, maxY: Number(meta.props.y) + 5 });
    }
    assertDisjoint(boxes);
  };

  zoom(0.899);
  assert.equal(level(), 0);
  assert.equal(callouts().length, 0);
  assert.deepEqual(titles().map(text), ['Task 0']);
  assert.equal(findAll(tree, (n) => n.props?.['data-star']).length, ids.length);
  assert.ok(f.find(star(1), (n) => n.type === 'circle' && n.props.fill === 'var(--pg-star-card-bg)' && Number(n.props.opacity) > 0));
  star(13).props.onMouseEnter();
  tree = mounted.update();
  assert.deepEqual(titles().map(text), ['Task 0', 'Task 13']);
  assert.ok(f.find(tree, (n) => n.props?.className === 'pg-star-hover-pill'));
  star(13).props.onMouseLeave();
  zoom(0.90);
  assert.equal(level(), 1);
  assert.equal(callouts().length, 2);
  zoom(1.05);
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  tree = mounted.update();
  assert.equal(callouts().length, 2);
  assert.equal(captions().length, 0);
  assert.deepEqual(titles().map(text), ['Task 0'], 'selecting a dense nebula does not reveal its titles');
  star(13).props.onClick();
  star(14).props.onMouseEnter();
  tree = mounted.update();
  assert.deepEqual(titles().map(text), ['Task 0', 'Task 13', 'Task 14']);
  assertClear();

  star(14).props.onMouseLeave();
  zoom(1.32);
  assert.equal(callouts().length, 2);
  assert.ok(callouts().every((n) => Number(n.props.style.opacity) > 0 && Number(n.props.style.opacity) < 1));
  assert.deepEqual(titles().map(text), ['Task 0', 'Task 13']);
  callouts()[1].props.onMouseEnter();
  zoom(1.35);
  assert.equal(level(), 2);
  assert.equal(callouts().length, 0);
  zoom(1.38);
  assert.ok(titles().some((n) => Number(n.props.style.opacity) > 0 && Number(n.props.style.opacity) < 1));
  zoom(1.50);
  assert.equal(callouts().length, 0);
  assert.equal(captions().length, 2);
  assert.ok(titles().length >= 8, 'ordinary dense challenge titles have space at L2');
  assert.ok(titles().every((n) => Number(n.props.style.opacity) === 1));
  assert.equal(Number(star(0).props.style.opacity), 1, 'a hidden period cannot keep sibling stars dimmed');
  assert.ok(f.find(tree, (n) => n.props?.className === 'pg-starfield-breadcrumb'));
  assertClear();
  zoom(1.05);
  assert.deepEqual(titles().map(text), ['Task 0', 'Task 13']);
  assert.equal(callouts().length, 2);
  assertClear();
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

test('[starfield] lit stars prefill the native controller draft and unlit stars keep direct handoff and standalone tasks', async (t) => {
  const dispatchCalls = [];
  const requestedTasks = [];
  const drafts = [];
  const opened = [];
  const binding = { sessionId: 'ctrl-star', ctx: {} };
  let focused = 0;
  const attempts = [
    { id: 701, challengeId: 'star-ch-1', challengeTitle: 'Star Challenge', baseUrl: railBase,
      score: 85, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-20T08:00:00Z' },
    { id: 703, challengeId: 'star-ch-1', challengeTitle: 'Star Challenge', baseUrl: railBase,
      score: 0, scoringState: { scoreIsFinal: true }, createdAt: '2026-12-21T08:00:00Z' },
  ];
  const f = await clientFixture(t, {
    sessions: { binding: (id) => id === binding.sessionId ? binding : undefined,
      list: { getSnapshot: () => ({ byId: { 'ctrl-star': { retainedBy: { mainView: 1 } } } }) } },
    get: () => ({ input: {
      for: () => ({ state: { getSnapshot: () => ({ phase: 'plain', draft: 'My notes', occurrences: [], attachmentIds: [] }) },
        focus: () => { focused++; } }),
      requestDraftInitialization(target, options) { drafts.push([target, options]); return 'applied'; },
    } }),
    connection: {
      rpc: {
        call: async (_route, method, { args: { input } }) => {
          if (method.endsWith('/dispatchChallenge')) {
            dispatchCalls.push(input);
            return { ok: true, value: { kind: 'accepted', sessionId: input.sessionId } };
          }
          if (input?.action === 'challenge') return { ok: true, value: { ok: true, id: input.challengeId, title: 'Star Challenge', content: 'Body', contentGated: false } };
          if (input?.action === 'atlas_schedules') return { ok: true, value: { ok: true, memberships: {
            'bohr-product': { competitionId: 'bohr-product', periods: [{ slug: '2026-12', challengeIds: ['star-ch-1', 'unlit-1'] }] },
          } } };
          if (input?.action === 'catalog') return { ok: true, value: { ok: true, currentPeriodIds: ['star-ch-1', 'unlit-1'],
            challenges: { total: 2, items: [{ id: 'unlit-1', title: 'Unlit Star' }] } } };
          if (input?.action === 'my_attempts') return {
            ok: true,
            value: {
              ok: true,
              baseUrl: railBase,
              items: attempts,
              attemptEvidence: attempts,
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
  let sessionProps;
  const controllerProps = {
    ...baseInjected,
    controllerSelection: Object.assign(baseInjected.controllerSelection, { view: 'submissions', workspaceId: 'ws-star', sessionId: 'ctrl-star' }),
    useControllerTarget: (fn) => fn(null),
    useWorkspaces: (fn) => fn({ phase: 'ready', items: [{ workspaceId: 'ws-star', title: 'Star WS', path: '/ws/star', sessionIds: ['ctrl-star'] }], archivedSessionIds: [] }),
    useSessions: (fn) => fn({ ids: ['ctrl-star'], byId: { 'ctrl-star': { id: 'ctrl-star', workspaceId: 'ws-star', blank: false } }, projectionsBySession: {} }),
    inspectController: async () => ({ kind: 'existing', sessionId: 'ctrl-star', archived: false, blank: false, controllers: [{ sessionId: 'ctrl-star', index: 1, archived: false, blank: false }] }),
    openControllerChat: async (id) => { opened.push(id); },
    controllerTasks: async () => ({ kind: 'ready', rows: [] }),
    requestTask: (req) => requestedTasks.push(req),
    renderSlot: (name, data) => {
      if (name === 'playground.library' && data.section === 'submissions') libraryProps = data;
      if (name === 'playground.controller.session') sessionProps = data;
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

  const mounted = renderWithEffects(f, wbTree, (node) =>
    f.expand(f.render(node.type, { ...node.props, active: true }), ['StarfieldView', 'StarfieldInspectorRail'], 'drawer-starfield'));
  t.after(() => mounted.unmount());
  let page = mounted.update();
  f.find(page, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  mounted.update();
  await settle();
  page = mounted.update();
  const statement = () => f.find(mounted.update(), (n) => n.type === 'button' && text(n) === '查看题面');
  const openDrawer = () => {
    statement().props.onClick();
    const drawer = f.find(mounted.update(), (n) => n.type?.name === 'ChallengeDetailDrawer');
    return f.expand(drawer, ['ChallengeDetailDrawer', 'DispatchChallengeButton'], 'star-drawer');
  };
  const menuItem = (label) => {
    f.find(openDrawer(), (n) => n.props?.className === 'pg-button pg-detail-more-trigger').props.onClick();
    return f.find(openDrawer(), (n) => n.props?.role === 'menuitem' && text(n).includes(label));
  };
  const primary = () => f.find(openDrawer(), (n) => n.type === 'button' && n.props?.className?.includes('pg-primary'));
  f.find(page, (n) => n.props?.['data-challenge-id'] === 'star-ch-1').props.onClick();
  const revisit = primary();
  assert.match(text(revisit), /继续交给主控.*预填/);
  assert.match(revisit.props.title, /不会自动发送.*Star WS/s);
  opened.length = 0;
  await revisit.props.onClick();
  root = f.render(main.Component, controllerProps);
  assert.equal(f.find(root, (n) => n.type?.name === 'ControllerHandoffDialog'), undefined);
  assert.deepEqual(opened, ['ctrl-star']);
  assert.equal(baseInjected.controllerSelection.view, 'controller');
  const content = f.registrations.get('playground.controller.content');
  await f.mount({ type: content.Component, props: { ...sessionProps, ...content.definition.inject('ctrl-star'),
    sessionId: 'ctrl-star', phase: 'active', renderFactorySlot: () => null } });
  assert.equal(drafts.length, 1);
  const [[target, { prompt, whenDraftExists }]] = drafts;
  assert.equal(target, binding);
  assert.equal(whenDraftExists, 'append');
  assert.equal(focused, 1);
  assert.match(prompt, /Star Challenge.*star-ch-1.*最佳得分 85.*SOTA 95.*提交 2 次.*最近提交 #703/s);
  assert.deepEqual(dispatchCalls, []);
  assert.deepEqual(requestedTasks, []);
  f.render(main.Component, controllerProps);
  assert.equal(sessionProps.pendingDraft, null);

  menuItem('在其他工作区预填').props.onClick();
  root = f.render(main.Component, controllerProps);
  const picker = f.find(root, (n) => n.type?.name === 'ControllerHandoffDialog');
  assert.equal(picker.props.state.context.revisit.latestAttemptId, 703);
  picker.props.close();

  f.find(page, (n) => n.props?.['data-unlit'] === 'unlit-1').props.onClick();
  await f.find(mounted.update(), (n) => n.type === 'button' && text(n).includes('交给主控点亮')).props.onClick();
  assert.equal(dispatchCalls.length, 1);
  const unlit = primary();
  assert.equal(text(unlit), '交给 Star WS 主控');
  await unlit.props.onClick();
  assert.deepEqual(dispatchCalls.map((call) => call.challengeId), ['unlit-1', 'unlit-1']);
  assert.equal(drafts.length, 1);
  assert.equal(dispatchCalls[0].workspaceId, 'ws-star');
  assert.equal(dispatchCalls[0].notice, undefined, '2nd arg options must never be misinterpreted as a notice');

  // Verify 2-arg handoff.start({ id, title }, { openDialog: true }) opens the workspace dialog instead of direct dispatch
  menuItem('交给其他工作区主控').props.onClick();
  root = f.render(main.Component, controllerProps);
  const dialog = f.find(root, (n) => n.type?.name === 'ControllerHandoffDialog');
  assert.ok(dialog, '{ openDialog: true } opens ControllerHandoffDialog');
  assert.equal(dialog.props.state.challenge.id, 'unlit-1');
  assert.equal(dialog.props.state.context.revisit, undefined);

  // Verify requestTask works end-to-end
  menuItem('新建独立对话').props.onClick();
  assert.deepEqual(requestedTasks, [{ id: 'unlit-1', title: 'Unlit Star', mode: 'participate' }]);
});

test('[starfield] a workspace task alone opens an English revisit drawer without claiming submission history', async (t) => {
  focusDom(t);
  const challenge = { id: 'local-only', title: 'Optics', titleZh: '光学', baseUrl: railBase };
  const f = await submitFixture(t, {
    account: null, platformBase: railBase,
    browser: { localStorage: { getItem: (key) => key.endsWith('ui-language') ? 'en' : null } },
    query: async ({ action }) => action === 'challenge'
      ? { ...challenge, ok: true, contentGated: false, attempts: 120 }
      : { ok: true, memberships: {} },
  });
  const requests = [];
  const workspaceTasks = [{ childId: 'worker', challenge, state: 'running' }];
  const mounted = renderWithEffects(f, f.page, (node) => f.expand(f.renderElement(node, {
    workspaceTasks, handoff: { start: (payload) => requests.push(payload) },
  }), ['StarfieldView', 'StarfieldInspectorRail']));
  t.after(() => mounted.unmount());
  f.find(mounted.update(), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  f.find(mounted.update(), (n) => n.props?.['data-challenge-id'] === challenge.id).props.onClick();
  f.find(mounted.update(), (n) => n.props?.['data-action'] === 'open-statement').props.onClick();
  const drawer = f.component(mounted.update(), 'ChallengeDetailDrawer');
  const button = f.renderElement(f.component(await f.mount(drawer), 'DispatchChallengeButton'));
  assert.equal(text(button), 'Continue in controller (prefill)');
  assert.match(button.props.title, /without sending/);
  assert.doesNotMatch(button.props.title, /[\u4e00-\u9fff]/);
  assert.equal(button.props['aria-haspopup'], 'dialog');
  button.props.onClick();
  assert.deepEqual(requests, [{ id: challenge.id, title: 'Optics', revisit: {
    localTaskCount: 1, bestScore: undefined, sota: undefined, submissionCount: undefined, latestAttemptId: undefined,
  } }]);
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
  // [B04] Partial batch failure (ttl-ch fails, other succeeds) must preserve the 5-minute retry
  // for missing/failed challenges instead of clearing sotaRetryAt and waiting a full hour.
  failures = ['ttl-ch'];
  await advance(60);
  assert.equal(sotaCalls, 3);
  assert.equal(otherCalls, 3);
  failures = [];
  await advance(5);
  assert.equal(sotaCalls, 4, 'partial failure retries failed challenge after 5 minutes');
  assert.equal(otherCalls, 3, 'healthy challenge from partial batch is not refetched at 5 minutes');
  // Once the failed challenge recovers, sotaRetryAt clears so no extra 5-minute retry fires.
  await advance(5);
  assert.equal(sotaCalls, 4, 'cleared retry schedule does not trigger extra calls');
  assert.equal(otherCalls, 3);
  // After remaining 50 minutes (total 60m since other succeeded), other refreshes on normal 1h TTL.
  await advance(50);
  assert.equal(otherCalls, 4);
  // Advance 5 more minutes so ttl-ch also hits its 1h TTL, then test total failure 5-minute retry.
  await advance(5);
  assert.equal(sotaCalls, 5);
  failures = 'all';
  await advance(60);
  assert.equal(sotaCalls, 6);
  assert.equal(otherCalls, 5);
  failures = [];
  await advance(5);
  assert.equal(sotaCalls, 7, 'total failure schedules a five-minute retry');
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

test('[starfield] multi-nebula layout separates a 56-star mega-nebula, medium nebula, and 1-star nebulae with zero hull or pill overlap', () => {
  const mkGroup = (id, title, competitions) => ({
    key: JSON.stringify([railBase, id]),
    challenge: { id, title, baseUrl: railBase, ...(competitions ? { competitions } : {}) },
    rows: [],
  });

  // 56 lit stars in bohr-product across 6 periods (period 1 has 16 stars across 3 tracks).
  const bohrP1 = Array.from({ length: 16 }, (_, i) => `bohr-p1-${i}`);
  const bohrP2 = Array.from({ length: 10 }, (_, i) => `bohr-p2-${i}`);
  const bohrP3 = Array.from({ length: 9 }, (_, i) => `bohr-p3-${i}`);
  const bohrP4 = Array.from({ length: 8 }, (_, i) => `bohr-p4-${i}`);
  const bohrP5 = Array.from({ length: 7 }, (_, i) => `bohr-p5-${i}`);
  const bohrP6 = Array.from({ length: 6 }, (_, i) => `bohr-p6-${i}`);
  const pkuIds = Array.from({ length: 9 }, (_, i) => `pku-c-${i}`);
  const liveMemberships = {
    'bohr-product': {
      competitionId: 'bohr-product',
      periods: [
        {
          slug: '1',
          labelZh: '第一期',
          challengeIds: bohrP1,
          groups: [
            { key: 'writing', labelZh: '学术写作', challengeIds: bohrP1.slice(0, 6) },
            { key: 'reading', labelZh: '文献阅读', challengeIds: bohrP1.slice(6, 11) },
            { key: 'plotting', labelZh: '科研绘图', challengeIds: bohrP1.slice(11) },
          ],
        },
        { slug: '2', labelZh: '第二期', challengeIds: bohrP2 },
        { slug: '3', labelZh: '第三期', challengeIds: bohrP3 },
        { slug: '4', labelZh: '第四期', challengeIds: bohrP4 },
        { slug: '5', labelZh: '第五期', challengeIds: bohrP5 },
        { slug: '6', labelZh: '第六期', challengeIds: bohrP6 },
      ],
    },
    pku: {
      competitionId: 'pku',
      periods: [
        { slug: '1', labelZh: '第一单元', challengeIds: pkuIds.slice(0, 3) },
        { slug: '2', labelZh: '第二单元', challengeIds: pkuIds.slice(3, 6) },
        { slug: '3', labelZh: '第三单元', challengeIds: pkuIds.slice(6) },
      ],
    },
  };

  const groups = [
    ...[...bohrP1, ...bohrP2, ...bohrP3, ...bohrP4, ...bohrP5, ...bohrP6].map((id, i) => mkGroup(id, `周赛题 ${i + 1}`)),
    ...pkuIds.map((id, i) => mkGroup(id, `北大题 ${i + 1}`)),
    mkGroup('solo-knight', '科学骑士单题', [{ id: 'knight-s4', nameZh: '科学骑士大师赛', nameEn: 'Science Knight Masters' }]),
    mkGroup('solo-light', '追光者单题', [{ id: 'light-chasing', nameZh: '追光者计划', nameEn: 'Light Chasing' }]),
    mkGroup('solo-other', '其他赛题单题'),
  ];

  const unlitByCompetition = new Map([
    ['pku', {
      total: 20,
      items: Array.from({ length: 11 }, (_, i) => ({ id: `pku-unlit-${i}`, title: `PKU Unlit ${i}` })),
      currentPeriodIds: [],
    }],
  ]);

  for (const showUnlit of [false, true]) {
    const layout = computeStarfieldLayout(groups, {
      liveMemberships,
      unlitByCompetition,
      showUnlit,
      measurePill: () => ({ pillW: 220 }),
    });
    assert.deepEqual(
      layout,
      computeStarfieldLayout(groups, { liveMemberships, unlitByCompetition, showUnlit, measurePill: () => ({ pillW: 220 }) }),
      'multi-nebula layout is deterministic',
    );
    assert.equal(layout.nebulae.length, 5);
    assert.equal(layout.hasHighDensity, true);

    const hullBoxes = layout.nebulae.map((nb) => nb.bounds);
    const pillBoxes = layout.nebulae.map((nb) => nb.pill);
    const unionBoxes = layout.nebulae.map((nb) => ({
      minX: Math.min(nb.bounds.minX, nb.pill.minX),
      maxX: Math.max(nb.bounds.maxX, nb.pill.maxX),
      minY: Math.min(nb.bounds.minY, nb.pill.minY),
      maxY: Math.max(nb.bounds.maxY, nb.pill.maxY),
    }));

    assertDisjoint(hullBoxes);
    assertDisjoint(pillBoxes);
    assertDisjoint(unionBoxes);

    for (const box of unionBoxes) {
      assert.ok(box.minX >= 0 && box.maxX <= layout.worldW && box.minY >= 0 && box.maxY <= layout.worldH,
        `nebula union box stays inside world ${layout.worldW}x${layout.worldH}: ${JSON.stringify(box)}`);
    }

    const cam = fitCamera(layout.stars.length, layout.worldW, layout.worldH, layout.hasHighDensity);
    assert.ok(cam.zoom >= ZOOM_MIN_DENSE && cam.zoom < 0.90, `overview fit zoom ${cam.zoom} stays in L0 and within zoomMin`);
    assert.ok(layout.worldW / cam.zoom >= layout.worldW && layout.worldH / cam.zoom >= layout.worldH, 'fitCamera frames full world');
  }
});

test('[starfield] overview filter dropdown groups multi-period contests in optgroups and includes small contests', async (t) => {
  const bohrIds = Array.from({ length: 14 }, (_, i) => `bohr-f-${i}`);
  const knightIds = ['kn-1', 'kn-2'];
  const otherId = 'misc-solo';
  const attempts = [
    ...bohrIds.map((id, i) => ({
      id: i + 1, challengeId: id, challengeTitle: `Bohr ${i}`, challengeTitleZh: `周赛题 ${i}`, score: 60 + i, scoringState: { scoreIsFinal: true },
    })),
    ...knightIds.map((id, i) => ({
      id: 100 + i, challengeId: id, challengeTitle: `Knight ${i}`, challengeTitleZh: `骑士题 ${i}`, score: 75 + i, scoringState: { scoreIsFinal: true },
    })),
    { id: 200, challengeId: otherId, challengeTitle: 'Solo Other', challengeTitleZh: '其他单题', score: 50, scoringState: { scoreIsFinal: true } },
  ];
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    query: async ({ action }) => {
      if (action === 'atlas_schedules') {
        return {
          ok: true,
          memberships: {
            'bohr-product': {
              periods: [
                { slug: '1', labelZh: '第一期', challengeIds: bohrIds.slice(0, 7) },
                { slug: '2', labelZh: '第二期', challengeIds: bohrIds.slice(7) },
              ],
            },
            'knight-s4': {
              periods: [{ slug: 'main', labelZh: '主赛道', challengeIds: knightIds }],
            },
          },
        };
      }
      if (action === 'my_attempts') return { ok: true, baseUrl: railBase, attemptEvidence: attempts };
      if (action === 'catalog') return { ok: true, challenges: { items: [] } };
      return { ok: true };
    },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks: [] }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'starfield-filter'));
  t.after(() => mounted.unmount());
  mounted.update();
  await settle();
  mounted.update();
  await settle();
  let tree = mounted.update();

  const rail = () => f.find(tree, (n) => n.props?.['data-rail-mode']);
  const filterSelect = () => f.find(rail(), (n) => n.props?.className === 'pg-sf-period-select');
  const rowIds = () => findAll(rail(), (n) => n.props?.className === 'pg-sf-row' && n.props?.['data-challenge-id']).map((n) => n.props['data-challenge-id']);
  const pickFilter = (value) => {
    filterSelect().props.onChange({ target: { value } });
    tree = mounted.update();
  };

  assert.equal(rail().props['data-rail-mode'], 'all');
  const select = filterSelect();
  assert.ok(select, 'overview mode renders competition + period filter dropdown');
  assert.equal(select.props.value, 'all');

  const topOptions = findAll(select, (n) => n.type === 'option');
  assert.equal(topOptions[0].props.value, 'all');
  assert.equal(text(topOptions[0]), '全部赛事 / 分期');

  const optgroups = findAll(select, (n) => n.type === 'optgroup');
  assert.equal(optgroups.length, 1, 'only multi-subcluster competition renders an optgroup');
  assert.equal(optgroups[0].props.label, '玻尔AI产品周赛');
  assert.deepEqual(
    findAll(optgroups[0], (n) => n.type === 'option').map((o) => [o.props.value, text(o)]),
    [
      ['nebula:bohr-product', '全部 · 玻尔AI产品周赛'],
      ['period:bohr-product:p:1', '第一期'],
      ['period:bohr-product:p:2', '第二期'],
    ],
  );
  assert.ok(topOptions.some((o) => o.props.value === 'nebula:knight-s4'), 'small competition is directly selectable');
  assert.ok(topOptions.some((o) => o.props.value === 'nebula:other'), 'other competition is directly selectable');

  // Filter by whole multi-period competition
  pickFilter('nebula:bohr-product');
  assert.equal(rowIds().length, 14);
  assert.ok(rowIds().every((id) => id.startsWith('bohr-f-')));

  // Filter by specific period inside multi-period competition
  pickFilter('period:bohr-product:p:1');
  assert.equal(rowIds().length, 7);
  assert.deepEqual(rowIds().sort(), bohrIds.slice(0, 7).sort());

  // Filter by small single-period competition
  pickFilter('nebula:knight-s4');
  assert.deepEqual(rowIds().sort(), knightIds);

  // Filter by 1-star Other competition
  pickFilter('nebula:other');
  assert.deepEqual(rowIds(), [otherId]);

  // Reset to all
  pickFilter('all');
  assert.equal(rowIds().length, 17);

  // Enter single competition mode -> clean period-only dropdown without optgroups or sibling contests
  f.find(tree, (n) => n.props?.['data-nebula'] === 'bohr-product').props.onClick();
  tree = mounted.update();
  assert.equal(rail().props['data-rail-mode'], 'nebula');
  const activeSelect = filterSelect();
  assert.equal(findAll(activeSelect, (n) => n.type === 'optgroup').length, 0);
  assert.deepEqual(
    findAll(activeSelect, (n) => n.type === 'option').map((o) => [o.props.value, text(o)]),
    [
      ['all', '全部分期'],
      ['period:bohr-product:p:1', '第一期'],
      ['period:bohr-product:p:2', '第二期'],
    ],
  );

  // Small overview (< 5 lit stars across 2 contests) still renders and applies competition filter
  const smallFixture = await starfieldFixture(t, {
    attempts: [
      { id: 1, challengeId: 'c-bohr', challengeTitleZh: '周赛单题', score: 80, scoringState: { scoreIsFinal: true } },
      { id: 2, challengeId: 'c-other', challengeTitleZh: '其他单题', score: 60, scoringState: { scoreIsFinal: true } },
    ],
    periods: [{ slug: '1', labelZh: '第一期', challengeIds: ['c-bohr'] }],
  });
  let smallTree = smallFixture.renderStarfield();
  const smallSelect = smallFixture.find(smallTree, (n) => n.props?.className === 'pg-sf-period-select');
  assert.ok(smallSelect, 'overview with 2 contests shows filter dropdown even with < 5 lit stars');
  smallSelect.props.onChange({ target: { value: 'nebula:other' } });
  smallTree = smallFixture.renderStarfield();
  assert.deepEqual(
    findAll(smallTree, (n) => n.props?.className === 'pg-sf-row' && n.props?.['data-challenge-id']).map((n) => n.props['data-challenge-id']),
    ['c-other'],
  );
});

test('[starfield] stars and rail rows fall back to score scale progress ring and bar when SOTA is unavailable', async (t) => {
  const p72 = scoreProgressOf({ bestScore: 72.33 });
  assert.equal(p72.mode, 'score');
  assert.equal(p72.denominator, 100);
  assert.ok(Math.abs(p72.pct - 0.7233) < 1e-12);
  assert.deepEqual(scoreProgressOf({ bestScore: 0.85 }), { mode: 'score', pct: 0.85, denominator: 1 });
  assert.deepEqual(scoreProgressOf({ bestScore: 7.5 }), { mode: 'score', pct: 0.75, denominator: 10 });
  const pCustom = scoreProgressOf({ bestScore: 0.35, scoreMax: 0.5 });
  assert.equal(pCustom.mode, 'score');
  assert.equal(pCustom.denominator, 0.5);
  assert.ok(Math.abs(pCustom.pct - 0.7) < 1e-12);
  assert.deepEqual(scoreProgressOf({ bestScore: 0 }), { mode: 'score', pct: 0, denominator: 100 });
  assert.equal(scoreProgressOf({ bestScore: undefined }), null);

  const f = await starfieldFixture(t, {
    attempts: [
      { id: 1, challengeId: 'no-sota-72', challengeTitle: 'Fallback 72', challengeTitleZh: '无SOTA七十二分', score: 72.33, scoringState: { scoreIsFinal: true } },
      { id: 2, challengeId: 'no-sota-zero', challengeTitle: 'Fallback Zero', challengeTitleZh: '无SOTA零分', score: 0, scoringState: { scoreIsFinal: true } },
      { id: 3, challengeId: 'no-sota-max', challengeTitle: 'Fallback Max', challengeTitleZh: '无SOTA指定满分', scoringState: { scoreIsFinal: true, displayScore: 0.35, scoreMax: 0.5 } },
      { id: 4, challengeId: 'with-sota', challengeTitle: 'With SOTA', challengeTitleZh: '有SOTA赛题', score: 72, scoringState: { scoreIsFinal: true } },
      { id: 5, challengeId: 'unscored', challengeTitle: 'Unscored', challengeTitleZh: '未出分赛题' },
    ],
    sota: { 'with-sota': 90 },
    periods: [{ slug: '1', labelZh: '第一期', challengeIds: ['no-sota-72', 'no-sota-zero', 'no-sota-max', 'with-sota', 'unscored'] }],
  });
  const tree = f.renderStarfield();

  // 1. 72.33 without SOTA draws a 72% fallback progress arc on the star and a 72% bar in the rail
  const star72 = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-72' && n.props?.className === 'pg-star-group');
  const arc72 = f.find(star72, (n) => n.props?.['data-score-arc'] !== undefined);
  assert.ok(arc72, '72.33-score star without SOTA renders fallback data-score-arc');
  assert.equal(arc72.props['data-score-arc'], 72);
  assert.equal(f.find(star72, (n) => n.props?.['data-sota-arc'] !== undefined), undefined);

  const row72 = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-72' && n.props?.className === 'pg-sf-row');
  const bar72 = f.find(row72, (n) => n.props?.className === 'pg-sf-bar');
  assert.equal(bar72?.props?.['data-progress-mode'], 'score');
  assert.equal(bar72?.props?.title, '按满分 100 估算 72%（暂缺 SOTA）');
  assert.equal(f.find(bar72, (n) => n.props?.className === 'pg-sf-bar-fill')?.props?.style?.width, '72%');

  // 2. 0 without SOTA shows empty track (no colored arc) and 0% rail bar
  const starZero = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-zero' && n.props?.className === 'pg-star-group');
  assert.equal(f.find(starZero, (n) => n.props?.['data-score-arc'] !== undefined || n.props?.['data-sota-arc'] !== undefined), undefined);
  const rowZero = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-zero' && n.props?.className === 'pg-sf-row');
  const barZero = f.find(rowZero, (n) => n.props?.className === 'pg-sf-bar');
  assert.equal(f.find(barZero, (n) => n.props?.className === 'pg-sf-bar-fill')?.props?.style?.width, '0%');

  // 3. Explicit scoreMax=0.5 with score=0.35 without SOTA -> 70%
  const starMax = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-max' && n.props?.className === 'pg-star-group');
  assert.equal(f.find(starMax, (n) => n.props?.['data-score-arc'] !== undefined)?.props?.['data-score-arc'], 70);
  const rowMax = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'no-sota-max' && n.props?.className === 'pg-sf-row');
  const barMax = f.find(rowMax, (n) => n.props?.className === 'pg-sf-bar');
  assert.equal(barMax?.props?.title, '按满分 0.5 估算 70%（暂缺 SOTA）');

  // 4. SOTA available -> primary mode with data-sota-arc
  const starSota = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'with-sota' && n.props?.className === 'pg-star-group');
  assert.equal(f.find(starSota, (n) => n.props?.['data-sota-arc'] !== undefined)?.props?.['data-sota-arc'], 80);
  const rowSota = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'with-sota' && n.props?.className === 'pg-sf-row');
  const barSota = f.find(rowSota, (n) => n.props?.className === 'pg-sf-bar');
  assert.equal(barSota?.props?.['data-progress-mode'], 'sota');
  assert.equal(barSota?.props?.title, '最佳分占 SOTA 80%');

  // 5. Unscored challenge -> no arc, no rail bar
  const starUnscored = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'unscored' && n.props?.className === 'pg-star-group');
  assert.equal(f.find(starUnscored, (n) => n.props?.['data-score-arc'] !== undefined || n.props?.['data-sota-arc'] !== undefined), undefined);
  const rowUnscored = f.find(tree, (n) => n.props?.['data-challenge-id'] === 'unscored' && n.props?.className === 'pg-sf-row');
  assert.equal(f.find(rowUnscored, (n) => n.props?.className === 'pg-sf-bar'), undefined);
});

test('[starfield] my_attempts failure auto-retries once, surfaces bilingual inline notice with Retry button, and recovers on retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-1', title: 'Local 1', baseUrl: railBase } },
    { childId: 'w2', state: 'running', challenge: { id: 'local-2', title: 'Local 2', baseUrl: railBase } },
  ];

  for (const [language, expectedNotice, expectedRetry] of [
    ['zh', /全账号提交读取失败，当前仅显示本地任务/, '重试加载'],
    ['en', /Could not load account submissions; showing local tasks only/, 'Retry'],
  ]) {
    let attemptsCalls = 0;
    const f = await submitFixture(t, {
      account: railAccount,
      platformBase: railBase,
      browser: { localStorage: { getItem: (k) => (k === 'dsh-playground.ui-language' ? language : null), setItem: () => {} } },
      query: async ({ action }) => {
        if (action === 'atlas_schedules') return { ok: true, memberships: {} };
        if (action === 'my_attempts') {
          attemptsCalls += 1;
          if (attemptsCalls === 1) throw new Error('network timeout');
          if (attemptsCalls === 2) return { ok: false, error: { code: 'network', message: 'timeout' } };
          return {
            ok: true,
            baseUrl: railBase,
            attemptEvidence: [
              { id: 901, challengeId: 'remote-cli-9', challengeTitle: 'Remote CLI', challengeTitleZh: '终端远端赛题', score: 88, scoringState: { scoreIsFinal: true } },
            ],
          };
        }
        return { ok: true, challenges: { items: [] } };
      },
    });
    f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], `starfield-err-${language}`));
    t.after(() => mounted.unmount());

    mounted.update();
    await settle();
    let tree = mounted.update();
    assert.equal(attemptsCalls, 1);

    // Inline notice appears alongside the 2 local tasks while account-wide scope is active
    const notice = f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true');
    assert.ok(notice, `${language}: renders inline account-evidence error notice`);
    assert.equal(notice.props['data-fallback-mode'], 'local');
    assert.match(text(notice), expectedNotice);
    if (language === 'en') assert.doesNotMatch(text(notice), /[\u4e00-\u9fff]/);
    assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'local-1' && n.props?.['data-star']));
    assert.equal(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'remote-cli-9' && n.props?.['data-star']), undefined);

    // Automatically retries once after ~2000ms, then stops auto-retrying
    t.mock.timers.tick(2000);
    await settle();
    tree = mounted.update();
    assert.equal(attemptsCalls, 2, 'auto-retries once at 2000ms');
    t.mock.timers.tick(20_000);
    await settle();
    assert.equal(attemptsCalls, 2, 'never auto-retries more than once');

    // Switching to workspace-only hides the notice; switching back restores it
    f.find(tree, (n) => n.props?.['data-scope-btn'] === 'workspace').props.onClick();
    tree = mounted.update();
    assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined);
    f.find(tree, (n) => n.props?.['data-scope-btn'] === 'account').props.onClick();
    tree = mounted.update();

    // Clicking manual Retry recovers and displays the full account-wide star
    const retryBtn = f.find(tree, (n) => n.props?.['data-action'] === 'retry-account-evidence');
    assert.ok(retryBtn);
    assert.equal(text(retryBtn).trim(), expectedRetry);
    retryBtn.props.onClick();
    mounted.update();
    await settle();
    tree = mounted.update();
    assert.equal(attemptsCalls, 3);
    assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined, 'notice clears on recovery');
    assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'remote-cli-9' && n.props?.['data-star']), 'recovered account-wide star renders');
  }
});

test('[starfield] preserves stale localStorage fallback (<=7d) on refresh error and uses SubmitPage historyItems immediately while loading', async (t) => {
  const now = 1_700_000_000_000;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const authScope = JSON.stringify([railBase, railAccount]);
  const staleItems = [
    { id: 801, challengeId: 'stale-remote-1', challengeTitle: 'Cached Challenge', challengeTitleZh: '缓存远端赛题', baseUrl: railBase, score: 91, scoringState: { scoreIsFinal: true } },
  ];
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-only-1', title: 'Local Only', baseUrl: railBase } },
  ];

  // 1. Stale cache (6 hours old: > 4h TTL, <= 7d stale limit) is preserved on transient refresh error
  for (const [language, expectedNotice] of [
    ['zh', /全账号战绩刷新失败，当前显示上次缓存/],
    ['en', /Refresh failed; showing cached account submissions/],
  ]) {
    const store = new Map([
      ['dsh-playground.ui-language', language],
      ['playground.starfield.accountEvidence.v1', JSON.stringify({ authScope, items: staleItems, savedAt: now - 6 * 60 * 60 * 1000 })],
    ]);
    const f = await submitFixture(t, {
      account: railAccount,
      platformBase: railBase,
      browser: { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } },
      query: async ({ action }) => {
        if (action === 'atlas_schedules') return { ok: true, memberships: {} };
        if (action === 'my_attempts') return { ok: false, error: { code: 'unavailable' } };
        return { ok: true, challenges: { items: [] } };
      },
    });
    f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], `starfield-stale-${language}`));
    t.after(() => mounted.unmount());

    mounted.update();
    await settle();
    const tree = mounted.update();
    assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'stale-remote-1' && n.props?.['data-star']), 'stale account star is preserved on error');
    const notice = f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true');
    assert.ok(notice);
    assert.equal(notice.props['data-fallback-mode'], 'cached');
    assert.match(text(notice), expectedNotice);
    if (language === 'en') assert.doesNotMatch(text(notice), /[\u4e00-\u9fff]/);
  }

  // 2. Cache older than 7 days is discarded and falls back to local tasks + local-only notice
  const expiredStore = new Map([
    ['playground.starfield.accountEvidence.v1', JSON.stringify({ authScope, items: staleItems, savedAt: now - 8 * 24 * 60 * 60 * 1000 })],
  ]);
  const fExpired = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    browser: { localStorage: { getItem: (k) => expiredStore.get(k) ?? null, setItem: (k, v) => expiredStore.set(k, v) } },
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') return { ok: false, error: { code: 'unavailable' } };
      return { ok: true, challenges: { items: [] } };
    },
  });
  fExpired.find(fExpired.renderElement(fExpired.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const expiredView = fExpired.component(fExpired.renderElement(fExpired.page), 'StarfieldView');
  const mountedExpired = renderWithEffects(fExpired, expiredView, (node) => fExpired.expand(fExpired.renderElement(node, { workspaceTasks }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'starfield-expired'));
  t.after(() => mountedExpired.unmount());
  mountedExpired.update();
  await settle();
  const expiredTree = mountedExpired.update();
  assert.equal(fExpired.find(expiredTree, (n) => n.props?.['data-challenge-id'] === 'stale-remote-1' && n.props?.['data-star']), undefined);
  assert.equal(fExpired.find(expiredTree, (n) => n.props?.['data-account-evidence-notice'] === 'true')?.props['data-fallback-mode'], 'local');

  // 3. SubmitPage historyItems acts as an immediate fallback while my_attempts is still pending
  const pendingAttempts = deferred();
  const fFallback = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') return pendingAttempts.promise;
      return { ok: true, challenges: { items: [] } };
    },
  });
  fFallback.find(fFallback.renderElement(fFallback.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const fallbackView = fFallback.component(fFallback.renderElement(fFallback.page), 'StarfieldView');
  const historyItems = [
    { id: 812, challengeId: 'history-fallback-1', challengeTitle: 'From History', challengeTitleZh: '提交页已有记录', baseUrl: railBase, score: 77, scoringState: { scoreIsFinal: true } },
  ];
  const mountedFallback = renderWithEffects(fFallback, fallbackView, (node) => fFallback.expand(fFallback.renderElement(node, { workspaceTasks, historyItems }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'starfield-history-fallback'));
  t.after(() => mountedFallback.unmount());
  mountedFallback.update();
  await settle();
  const fallbackTree = mountedFallback.update();
  assert.equal(fFallback.find(fallbackTree, (n) => n.props?.['data-starfield-loading'] === 'true'), undefined, 'skips loading gate when historyItems is already loaded');
  assert.ok(fFallback.find(fallbackTree, (n) => n.props?.['data-challenge-id'] === 'history-fallback-1' && n.props?.['data-star']), 'renders historyItems immediately while my_attempts loads');
  pendingAttempts.resolve({ ok: true, baseUrl: railBase, attemptEvidence: staleItems });
  await settle();
  const refreshedTree = mountedFallback.update();
  assert.ok(fFallback.find(refreshedTree, (n) => n.props?.['data-challenge-id'] === 'stale-remote-1' && n.props?.['data-star']), 'replaces fallback once full my_attempts resolves');
});

test('[starfield] identity/platform rejection suppresses all stale account evidence until re-verified', async (t) => {
  const now = 1_700_000_000_000;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const authScope = JSON.stringify([railBase, railAccount]);
  const staleItems = [
    { id: 910, challengeId: 'stale-account-star', challengeTitle: 'Old Account Star', challengeTitleZh: '旧账号远端赛题', baseUrl: railBase, score: 92, scoringState: { scoreIsFinal: true } },
  ];
  const historyFallback = [
    { id: 911, challengeId: 'history-account-star', challengeTitle: 'History Account Star', challengeTitleZh: '旧账号历史记录', baseUrl: railBase, score: 84, scoringState: { scoreIsFinal: true } },
  ];
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-safe-1', title: 'Local Safe', baseUrl: railBase } },
  ];

  for (const [code, zhPattern, enPattern] of [
    ['account_changed', /账号已更改.*当前仅显示本地任务/, /Account changed.*showing local tasks only/],
    ['authentication_required', /登录状态已失效.*当前仅显示本地任务/, /Sign-in required; showing local tasks only/],
    ['identity_unknown', /无法确认当前账号.*当前仅显示本地任务/, /Could not verify the account.*showing local tasks only/],
    ['platform_changed', /任务平台已更改.*当前仅显示本地任务/, /Platform changed.*showing local tasks only/],
  ]) {
    for (const [language, pattern] of [['zh', zhPattern], ['en', enPattern]]) {
      const store = new Map([
        ['dsh-playground.ui-language', language],
        ['playground.starfield.accountEvidence.v1', JSON.stringify({ authScope, items: staleItems, savedAt: now - 5 * 60 * 1000 })],
      ]);
      let attemptCalls = 0;
      let shouldSucceed = false;
      const f = await submitFixture(t, {
        account: railAccount,
        platformBase: railBase,
        browser: { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } },
        query: async ({ action }) => {
          if (action === 'atlas_schedules') return { ok: true, memberships: {} };
          if (action === 'my_attempts') {
            attemptCalls += 1;
            if (!shouldSucceed) return { ok: false, error: { code } };
            return {
              ok: true,
              baseUrl: railBase,
              attemptEvidence: [{ id: 999, challengeId: 'verified-star', challengeTitle: 'Verified', challengeTitleZh: '重新核实赛题', score: 95, scoringState: { scoreIsFinal: true } }],
            };
          }
          return { ok: true, challenges: { items: [] } };
        },
      });
      f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
      const view = f.component(f.renderElement(f.page), 'StarfieldView');
      const mounted = renderWithEffects(f, view, (node, extra) => f.expand(
        f.renderElement(node, { workspaceTasks, historyItems: historyFallback, ...extra }),
        ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
        `starfield-reject-${code}-${language}`,
      ));
      t.after(() => mounted.unmount());

      mounted.update({ authRevision: 1 });
      await settle();
      const tree = mounted.update({ authRevision: 1 });
      assert.equal(attemptCalls, 1);

      // All stale caches (localStorage, memory, historyItems) MUST be suppressed; only workspace task remains
      assert.equal(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'stale-account-star' && n.props?.['data-star']), undefined, `${code}: suppresses localStorage/memory star`);
      assert.equal(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'history-account-star' && n.props?.['data-star']), undefined, `${code}: suppresses historyItems fallback`);
      assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'local-safe-1' && n.props?.['data-star']), `${code}: keeps workspace task`);

      const notice = f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true');
      assert.ok(notice, `${code} (${language}): renders rejection notice`);
      assert.equal(notice.props['data-fallback-mode'], 'local');
      assert.equal(notice.props['data-error-code'], code);
      assert.match(text(notice), pattern);
      if (language === 'en') assert.doesNotMatch(text(notice), /[\u4e00-\u9fff]/);

      // Never auto-retries identity/platform rejections
      t.mock.timers.tick(10_000);
      await settle();
      assert.equal(attemptCalls, 1, `${code}: must not auto-retry`);

      // Re-verifying auth (authRevision increments) clears rejection and loads fresh verified data
      if (language === 'zh' && code === 'account_changed') {
        shouldSucceed = true;
        mounted.update({ authRevision: 2 });
        await settle();
        const recoveredTree = mounted.update({ authRevision: 2 });
        assert.equal(attemptCalls, 2);
        assert.equal(f.find(recoveredTree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined);
        assert.ok(f.find(recoveredTree, (n) => n.props?.['data-challenge-id'] === 'verified-star' && n.props?.['data-star']));
      }
    }
  }
});

test('[starfield] manual retry is consumed once so subsequent reactivations still get automatic retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-1', title: 'Local 1', baseUrl: railBase } },
  ];
  let attemptCalls = 0;
  let succeedAfter = Infinity;
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') {
        attemptCalls += 1;
        if (attemptCalls < succeedAfter) return { ok: false, error: { code: 'network' } };
        return {
          ok: true,
          baseUrl: railBase,
          attemptEvidence: [{ id: 920, challengeId: 'reactivated-star', challengeTitle: 'Reactivated', challengeTitleZh: '重新激活赛题', score: 86, scoringState: { scoreIsFinal: true } }],
        };
      }
      return { ok: true, challenges: { items: [] } };
    },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const mounted = renderWithEffects(f, view, (node, extra) => f.expand(
    f.renderElement(node, { workspaceTasks, ...extra }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'starfield-manual-once',
  ));
  t.after(() => mounted.unmount());

  // 1. Initial load fails -> auto-retries once (calls 1 and 2)
  mounted.update({ active: true });
  await settle();
  t.mock.timers.tick(2000);
  await settle();
  let tree = mounted.update({ active: true });
  assert.equal(attemptCalls, 2);

  // 2. Manual retry click runs once without extra auto-retry (call 3)
  f.find(tree, (n) => n.props?.['data-action'] === 'retry-account-evidence').props.onClick();
  mounted.update({ active: true });
  await settle();
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(attemptCalls, 3, 'manual retry runs once and is consumed');

  // 3. Deactivate and reactivate Starfield -> fresh cycle MUST get its normal 1 automatic retry allowance (calls 4 and 5)
  mounted.update({ active: false });
  succeedAfter = 5;
  mounted.update({ active: true });
  await settle();
  assert.equal(attemptCalls, 4, 'reactivation starts fresh attempt');
  t.mock.timers.tick(2000);
  await settle();
  tree = mounted.update({ active: true });
  assert.equal(attemptCalls, 5, 'reactivation retains automatic retry after earlier manual retry');
  assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined);
  assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'reactivated-star' && n.props?.['data-star']));
});

test('[starfield] in-memory account evidence enforces 7-day staleness expiry identically to localStorage', async (t) => {
  const now = 1_700_000_000_000;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-1', title: 'Local 1', baseUrl: railBase } },
  ];
  let failAttempts = false;
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') {
        if (failAttempts) return { ok: false, error: { code: 'unavailable' } };
        return {
          ok: true,
          baseUrl: railBase,
          attemptEvidence: [{ id: 930, challengeId: 'mem-star-1', challengeTitle: 'Memory Star', challengeTitleZh: '内存缓存赛题', score: 81, scoringState: { scoreIsFinal: true } }],
        };
      }
      return { ok: true, challenges: { items: [] } };
    },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const mounted = renderWithEffects(f, view, (node, extra) => f.expand(
    f.renderElement(node, { workspaceTasks, ...extra }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'starfield-mem-expiry',
  ));
  t.after(() => mounted.unmount());

  // Populate in-memory evidence on initial successful load
  mounted.update({ active: true });
  await settle();
  let tree = mounted.update({ active: true });
  assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'mem-star-1' && n.props?.['data-star']));

  // Advance 6 hours (> 4h TTL, <= 7d stale cap) and fail refresh -> in-memory stale fallback is still preserved
  failAttempts = true;
  mounted.update({ active: false });
  t.mock.timers.tick(6 * 60 * 60 * 1000);
  mounted.update({ active: true });
  await settle();
  tree = mounted.update({ active: true });
  assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'mem-star-1' && n.props?.['data-star']), 'within 7d stale cap preserves in-memory snapshot');
  assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true')?.props['data-fallback-mode'], 'cached');

  // Advance another 7 days (total > 7d) and fail refresh -> in-memory evidence expires and falls back to local tasks
  mounted.update({ active: false });
  t.mock.timers.tick(7 * 24 * 60 * 60 * 1000);
  mounted.update({ active: true });
  await settle();
  tree = mounted.update({ active: true });
  assert.equal(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'mem-star-1' && n.props?.['data-star']), undefined, 'in-memory evidence expires after 7 days');
  assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true')?.props['data-fallback-mode'], 'local');
});

test('[starfield] empty cached evidence prefers populated historyItems during load/error, while preserving authoritative fresh empty results', async (t) => {
  const now = 1_700_000_000_000;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  const authScope = JSON.stringify([railBase, railAccount]);
  const workspaceTasks = [
    { childId: 'w1', state: 'ended', challenge: { id: 'local-1', title: 'Local 1', baseUrl: railBase } },
  ];
  const historyItems = [
    { id: 940, challengeId: 'history-populated-1', challengeTitle: 'History Star', challengeTitleZh: '已有历史赛题', baseUrl: railBase, score: 79, scoringState: { scoreIsFinal: true } },
  ];

  // 1. Cached empty [] + populated historyItems while pending and on transient failure -> prefers historyItems
  const store = new Map([
    ['playground.starfield.accountEvidence.v1', JSON.stringify({ authScope, items: [], savedAt: now - 10 * 60 * 1000 })],
  ]);
  const pending1 = deferred();
  const f = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    browser: { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } },
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') return pending1.promise;
      return { ok: true, challenges: { items: [] } };
    },
  });
  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const view = f.component(f.renderElement(f.page), 'StarfieldView');
  const mounted = renderWithEffects(f, view, (node, extra) => f.expand(
    f.renderElement(node, { workspaceTasks, historyItems, ...extra }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'starfield-empty-cache-vs-history',
  ));
  t.after(() => mounted.unmount());

  // While loading, empty [] cache must not hide populated historyItems
  mounted.update();
  await settle();
  let tree = mounted.update();
  assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'history-populated-1' && n.props?.['data-star']), 'prefers populated historyItems over empty cache while loading');

  // On transient failure, still shows populated historyItems with cached fallback mode
  pending1.resolve({ ok: false, error: { code: 'unavailable' } });
  await settle();
  tree = mounted.update();
  assert.ok(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'history-populated-1' && n.props?.['data-star']), 'keeps populated historyItems on transient failure');
  assert.equal(f.find(tree, (n) => n.props?.['data-account-evidence-notice'] === 'true')?.props['data-fallback-mode'], 'cached');

  // 2. Authoritative fresh empty [] from a successful fetch is preserved even if historyItems prop still has old items
  const fAuthEmpty = await submitFixture(t, {
    account: railAccount,
    platformBase: railBase,
    query: async ({ action }) => {
      if (action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (action === 'my_attempts') return { ok: true, baseUrl: railBase, attemptEvidence: [] };
      return { ok: true, challenges: { items: [] } };
    },
  });
  fAuthEmpty.find(fAuthEmpty.renderElement(fAuthEmpty.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const authEmptyView = fAuthEmpty.component(fAuthEmpty.renderElement(fAuthEmpty.page), 'StarfieldView');
  const mountedEmpty = renderWithEffects(fAuthEmpty, authEmptyView, (node) => fAuthEmpty.expand(
    fAuthEmpty.renderElement(node, { workspaceTasks, historyItems }),
    ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
    'starfield-authoritative-empty',
  ));
  t.after(() => mountedEmpty.unmount());
  mountedEmpty.update();
  await settle();
  const emptyTree = mountedEmpty.update();
  assert.equal(fAuthEmpty.find(emptyTree, (n) => n.props?.['data-challenge-id'] === 'history-populated-1' && n.props?.['data-star']), undefined, 'preserves authoritative fresh empty [] result');
  assert.equal(fAuthEmpty.find(emptyTree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined);
});

test('[starfield] single-challenge detail panel exposes Share result alongside View statement for scored challenges and opens ShareCardModal with real competitionName and SOTA', async (t) => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const drawnTexts = [];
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

  const f = await starfieldFixture(t, {
    attempts: [
      { id: 101, challengeId: 'scored-ch', challengeTitle: 'Quantum Control', challengeTitleZh: '量子控制优化', score: 62, createdAt: '2026-12-20T08:00:00Z', scoringState: { scoreIsFinal: true, displayScore: 62, scoreMax: 100 } },
      { id: 102, challengeId: 'scored-ch', challengeTitle: 'Quantum Control', challengeTitleZh: '量子控制优化', score: 88.5, createdAt: '2026-12-22T08:00:00Z', scoringState: { scoreIsFinal: true, displayScore: 88.5, scoreMax: 100 } },
      { id: 103, challengeId: 'unscored-ch', challengeTitle: 'Pending Challenge', challengeTitleZh: '排队中赛题', createdAt: '2026-12-23T08:00:00Z', scoringState: { state: 'queued', scoreIsFinal: false } },
    ],
    sota: { 'scored-ch': 95 },
    periods: [{ slug: '1', labelZh: '第一期', challengeIds: ['scored-ch', 'unscored-ch'] }],
  });

  // Select the unscored challenge -> Share result button must NOT render.
  let tree = f.renderStarfield();
  f.find(tree, (n) => n.props?.['data-challenge-id'] === 'unscored-ch' && n.props?.className === 'pg-star-group').props.onClick();
  tree = f.renderStarfield();
  assert.equal(f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge'), undefined, 'unscored challenge hides Share result');

  // Select the scored challenge -> Share result renders right alongside View statement.
  f.find(tree, (n) => n.props?.['data-challenge-id'] === 'scored-ch' && n.props?.className === 'pg-star-group').props.onClick();
  tree = f.renderStarfield();
  const actions = f.find(tree, (n) => n.props?.className === 'pg-sf-actions');
  assert.ok(f.find(actions, (n) => n.props?.['data-action'] === 'open-statement'));
  const shareBtn = f.find(actions, (n) => n.props?.['data-action'] === 'share-challenge');
  assert.ok(shareBtn, 'scored challenge shows Share result button beside View statement');
  assert.equal(text(shareBtn), '分享战绩');

  // Clicking Share result opens ShareCardModal with the best scored attempt (#102), competitionName, and SOTA 95.
  shareBtn.props.onClick();
  tree = f.renderStarfield();
  const modalEl = f.component(tree, 'ShareCardModal');
  assert.ok(modalEl, 'ShareCardModal opens from Starfield detail panel');
  const modalView = renderWithEffects(f, modalEl);
  t.after(() => modalView.unmount());
  const modal = modalView.update(modalEl.props);
  assert.match(text(modal), /量子控制优化 · #102/);
  const drawn = drawnTexts.join('\n');
  assert.ok(drawn.includes('88.5'), 'poster renders best scored attempt value');
  assert.match(drawn, /SOTA 95/, 'poster includes real SOTA from Starfield');
  assert.match(drawn, /玻尔AI产品周赛/, 'poster includes real competitionName from Starfield nebula');

  // Closing ShareCardModal unmounts the dialog cleanly.
  f.find(modal, (n) => n.props?.['aria-label'] === '关闭分享弹窗').props.onClick();
  tree = f.renderStarfield();
  assert.equal(f.component(tree, 'ShareCardModal'), undefined);
});

test('[B02][B03] Starfield purges persisted cache and keeps rejection across remount, and keeps >200 authoritative live attempts', async (t) => {
  const storageMap = new Map();
  const storage = {
    getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, value) => { storageMap.set(key, String(value)); },
    removeItem: (key) => { storageMap.delete(key); },
  };
  const authScope = JSON.stringify(['https://play.bohrium.com', 'acct-b02']);
  storage.setItem('playground.starfield.accountEvidence.v1', JSON.stringify({
    authScope,
    savedAt: Date.now(),
    items: [{ id: 101, challengeId: 'disk-stale-star', challengeTitle: 'Disk Stale', score: 88, scoringState: { scoreIsFinal: true } }],
  }));

  const workspaceTasks = [{
    childId: 'ws-safe-b02',
    state: 'ended',
    challenge: { id: 'local-safe-b02', title: 'Local Safe B02', baseUrl: 'https://play.bohrium.com/api' },
  }];
  const historyFallback = [
    { id: 102, challengeId: 'history-stale-star', challengeTitle: 'History Stale', score: 77, scoringState: { scoreIsFinal: true } },
  ];

  let mode = 'reject';
  const bigAuthoritative = Array.from({ length: 205 }, (_, i) => ({
    id: 5000 - i,
    challengeId: i === 204 ? 'star-205-oldest' : `star-batch-${i % 12}`,
    challengeTitle: i === 204 ? 'Oldest 205th Star' : `Batch ${i % 12}`,
    score: 60 + (i % 20),
    scoringState: { scoreIsFinal: true },
  }));

  const f = await submitFixture(t, {
    account: 'acct-b02',
    platformBase: 'https://play.bohrium.com/api',
    browser: { localStorage: storage },
    query: async (input) => {
      if (input.action === 'my_attempts') {
        if (mode === 'reject') return { ok: false, error: { code: 'account_changed' } };
        if (mode === 'hang') return new Promise(() => {});
        return { ok: true, baseUrl: 'https://play.bohrium.com/api', attemptEvidence: bigAuthoritative };
      }
      return { ok: true, challenges: { items: [] } };
    },
  });

  f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  const mountOnce = (key) => {
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    return renderWithEffects(f, view, (node, extra) => f.expand(
      f.renderElement(node, { workspaceTasks, historyItems: historyFallback, ...extra }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'],
      key,
    ));
  };

  // 1. First mount hits account_changed -> purges localStorage and suppresses stale caches.
  const first = mountOnce('b02-mount-1');
  first.update({ authRevision: 1 });
  await settle();
  const firstTree = first.update({ authRevision: 1 });
  assert.equal(storage.getItem('playground.starfield.accountEvidence.v1'), null, 'account_changed removes matching localStorage snapshot');
  assert.equal(f.find(firstTree, (n) => n.props?.['data-challenge-id'] === 'disk-stale-star' && n.props?.['data-star']), undefined);
  assert.equal(f.find(firstTree, (n) => n.props?.['data-challenge-id'] === 'history-stale-star' && n.props?.['data-star']), undefined);
  first.unmount();

  // 2. Remount with same authRevision while my_attempts hangs -> rejection persists across remount, no resurrection!
  mode = 'hang';
  const second = mountOnce('b02-mount-2');
  t.after(() => second.unmount());
  const remountTree = second.update({ authRevision: 1 });
  assert.equal(f.find(remountTree, (n) => n.props?.['data-challenge-id'] === 'disk-stale-star' && n.props?.['data-star']), undefined, 'remount does not resurrect disk star');
  assert.equal(f.find(remountTree, (n) => n.props?.['data-challenge-id'] === 'history-stale-star' && n.props?.['data-star']), undefined, 'remount does not resurrect historyItems fallback');
  assert.ok(f.find(remountTree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), 'remount preserves rejection notice');

  // 3. Re-verified authRevision with 205 authoritative attempts -> clears rejection and retains 205th unique star (B03)!
  mode = 'big';
  second.update({ authRevision: 2 });
  await settle();
  const liveTree = second.update({ authRevision: 2 });
  assert.equal(f.find(liveTree, (n) => n.props?.['data-account-evidence-notice'] === 'true'), undefined);
  assert.ok(f.find(liveTree, (n) => n.props?.['data-challenge-id'] === 'star-205-oldest' && n.props?.['data-star']), 'keeps 205th authoritative attempt without 200-item truncation');
});

test('[B04] cold-start partial SOTA failure keeps 5-minute retry across consecutive failures until resolved', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 22, 10, 0, 0) });
  const counts = { okCh: 0, flakyCh: 0 };
  let flakyFailuresLeft = 2;
  const f = await submitFixture(t, {
    account: 'acct-b04-cold',
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const items = [
          { id: 1, challengeId: 'okCh', challengeTitle: 'OK', baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } },
          { id: 2, challengeId: 'flakyCh', challengeTitle: 'Flaky', baseUrl: railBase, score: 65, scoringState: { scoreIsFinal: true } },
        ];
        return { ok: true, baseUrl: railBase, items, attemptEvidence: items };
      }
      if (input.action === 'challenge_leaderboard') {
        if (input.challengeId in counts) counts[input.challengeId] += 1;
        if (input.challengeId === 'flakyCh' && flakyFailuresLeft > 0) {
          flakyFailuresLeft -= 1;
          throw new Error('transient timeout');
        }
        return { ok: true, sota: { score: input.challengeId === 'okCh' ? 90 : 88 } };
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
      'starfield-b04-cold',
    ),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { okCh: 1, flakyCh: 1 }, 'initial batch queries both challenges');

  // 5 minutes later: flakyCh retries (2nd failure), okCh is untouched.
  t.mock.timers.tick(5 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { okCh: 1, flakyCh: 2 }, 'first 5m retry only retries failed challenge');

  // Another 5 minutes later: flakyCh retries and succeeds!
  t.mock.timers.tick(5 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  tree = mounted.update();
  assert.deepEqual(counts, { okCh: 1, flakyCh: 3 }, 'second 5m retry recovers flakyCh');
  assert.match(text(f.find(tree, (n) => n.props?.['data-challenge-id'] === 'flakyCh' && n.props?.className === 'pg-sf-row')), /65\s+\/\s+88/);

  // Another 5 minutes later: retry schedule is cleared, no extra calls.
  t.mock.timers.tick(5 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  assert.deepEqual(counts, { okCh: 1, flakyCh: 3 }, 'no spurious retry after all entries succeed');
});

test('[B05][R05][B06][B07] Starfield Share reactively updates curve & delta on refreshed higher score and propagates history completeness', async (t) => {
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

  // 1. B05 + R05: Opening Share from Starfield and receiving a refreshed higher score updates
  // headline score, curve point, best marker, and improvement delta consistently.
  {
    const detailGate = deferred();
    const attempts = [
      { id: 201, challengeId: 'refresh-ch', challengeTitle: 'Refresh Bench', challengeTitleZh: '刷新提分赛题', baseUrl: railBase, score: 50, createdAt: '2026-12-20T08:00:00Z', updatedAt: '2026-12-20T08:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 50, scoreMax: 100 } },
      { id: 202, challengeId: 'refresh-ch', challengeTitle: 'Refresh Bench', challengeTitleZh: '刷新提分赛题', baseUrl: railBase, score: 62, createdAt: '2026-12-22T08:00:00Z', updatedAt: '2026-12-22T08:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 62, scoreMax: 100 } },
    ];
    const f = await submitFixture(t, {
      account: railAccount,
      platformBase: railBase,
      sessions: [],
      query: async (input) => {
        if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
        if (input.action === 'my_attempts') return { ok: true, baseUrl: railBase, items: attempts, attemptEvidence: attempts };
        if (input.action === 'challenge_leaderboard') return { ok: true, sota: { score: 95 } };
        if (input.action === 'attempt') return detailGate.promise;
        return { ok: true };
      },
    });
    f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks: [] }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], 'starfield-b05'));
    t.after(() => mounted.unmount());
    mounted.update();
    await settle();
    mounted.update();
    await settle();
    let tree = mounted.update();

    f.find(tree, (n) => n.props?.['data-challenge-id'] === 'refresh-ch' && n.props?.className === 'pg-star-group').props.onClick();
    tree = mounted.update();
    f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge').props.onClick();
    tree = mounted.update();

    let modalEl = f.component(tree, 'ShareCardModal');
    assert.ok(modalEl);
    drawnTexts = [];
    const beforeCanvas = modalEl.props.renderCanvas({ theme: 'dark' });
    assert.equal(beforeCanvas.model.score, 62);
    assert.deepEqual(beforeCanvas.model.scoreHistory.map((pt) => pt.score), [50, 62]);
    assert.equal(beforeCanvas.model.improvement, 12);
    const beforeKey = modalEl.props.renderKey;

    // Resolve attempt detail with a higher refreshed score (88.5).
    detailGate.resolve({
      ...attempts[1],
      score: 88.5,
      updatedAt: '2026-12-23T08:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88.5, scoreMax: 100 },
    });
    await settle();
    tree = mounted.update();
    modalEl = f.component(tree, 'ShareCardModal');
    assert.notEqual(modalEl.props.renderKey, beforeKey, 'renderKey updates when refreshed score changes');
    drawnTexts = [];
    const afterCanvas = modalEl.props.renderCanvas({ theme: 'dark' });
    assert.equal(afterCanvas.model.score, 88.5);
    assert.deepEqual(afterCanvas.model.scoreHistory.map((pt) => [pt.id, pt.score, pt.best]), [
      [201, 50, false],
      [202, 88.5, true],
    ]);
    assert.equal(afterCanvas.model.improvement, 38.5);
    const afterText = drawnTexts.join('\n');
    assert.match(afterText, /88\.5/);
    assert.match(afterText, /2 轮迭代 · \+38\.5/);
    assert.doesNotMatch(afterText, /\b62\b/, 'stale score 62 does not linger on refreshed poster');
  }

  // 2. B06 / B07: Complete vs partial/paginated history propagates cleanly from Starfield to Share poster.
  for (const [label, extraPayload, expectedZh, forbiddenZh] of [
    ['complete', {}, /首轮验证出分/, /已加载最早得分/],
    ['partial-flag', { partial: { reasons: ['history_incomplete'] } }, /已加载最早得分/, /首轮验证出分/],
    ['next-cursor', { nextCursor: 'cursor-page-2' }, /已加载最早得分/, /首轮验证出分/],
    ['has-more', { hasMore: true }, /已加载最早得分/, /首轮验证出分/],
  ]) {
    const single = {
      id: 301,
      challengeId: `comp-${label}`,
      challengeTitle: 'Single Point Bench',
      challengeTitleZh: '单点验分赛题',
      baseUrl: railBase,
      score: 71.5,
      createdAt: '2026-12-25T08:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 71.5, scoreMax: 100 },
    };
    const f = await submitFixture(t, {
      account: `acct-${label}`,
      platformBase: railBase,
      sessions: [],
      query: async (input) => {
        if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
        if (input.action === 'my_attempts') {
          return { ok: true, baseUrl: railBase, items: [single], attemptEvidence: [single], ...extraPayload };
        }
        if (input.action === 'challenge_leaderboard') return { ok: true, sota: { score: 90 } };
        if (input.action === 'attempt') return single;
        return { ok: true };
      },
    });
    f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks: [] }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], `starfield-b06-${label}`));
    t.after(() => mounted.unmount());
    mounted.update();
    await settle();
    mounted.update();
    await settle();
    let tree = mounted.update();

    f.find(tree, (n) => n.props?.['data-challenge-id'] === `comp-${label}` && n.props?.className === 'pg-star-group').props.onClick();
    tree = mounted.update();
    f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge').props.onClick();
    tree = mounted.update();

    const modalEl = f.component(tree, 'ShareCardModal');
    assert.ok(modalEl, `${label}: ShareCardModal opens`);
    drawnTexts = [];
    modalEl.props.renderCanvas({ theme: 'light' });
    const joined = drawnTexts.join('\n');
    assert.match(joined, expectedZh, `${label}: renders accurate history completeness copy`);
    assert.doesNotMatch(joined, forbiddenZh, `${label}: avoids misleading copy`);
  }

  // 3. [P2] Undated or older-revision attempt detail never downgrades a newer timestamped score in Starfield Share.
  for (const [caseName, staleDetail] of [
    ['undated-detail', {
      id: 402,
      challengeId: 'rev-guard-ch',
      score: 62,
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 62, scoreMax: 100 },
    }],
    ['older-timestamped-detail', {
      id: 402,
      challengeId: 'rev-guard-ch',
      score: 62,
      updatedAt: '2026-12-22T08:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 62, scoreMax: 100 },
    }],
  ]) {
    const attempts = [
      { id: 401, challengeId: 'rev-guard-ch', challengeTitle: 'Revision Guard', challengeTitleZh: '版本保护赛题', baseUrl: railBase, score: 50, createdAt: '2026-12-20T08:00:00Z', updatedAt: '2026-12-20T08:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 50, scoreMax: 100 } },
      { id: 402, challengeId: 'rev-guard-ch', challengeTitle: 'Revision Guard', challengeTitleZh: '版本保护赛题', baseUrl: railBase, score: 88.5, createdAt: '2026-12-22T08:00:00Z', updatedAt: '2026-12-23T08:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88.5, scoreMax: 100 } },
    ];
    const f = await submitFixture(t, {
      account: `acct-${caseName}`,
      platformBase: railBase,
      sessions: [],
      query: async (input) => {
        if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
        if (input.action === 'my_attempts') return { ok: true, baseUrl: railBase, items: attempts, attemptEvidence: attempts };
        if (input.action === 'challenge_leaderboard') return { ok: true, sota: { score: 95 } };
        if (input.action === 'attempt') return staleDetail;
        return { ok: true };
      },
    });
    f.find(f.renderElement(f.page), (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
    const view = f.component(f.renderElement(f.page), 'StarfieldView');
    const mounted = renderWithEffects(f, view, (node) => f.expand(f.renderElement(node, { workspaceTasks: [] }),
      ['StarfieldQuickSearch', 'StarfieldInspectorRail', 'OfficialProgressChart'], `starfield-${caseName}`));
    t.after(() => mounted.unmount());
    mounted.update();
    await settle();
    mounted.update();
    await settle();
    let tree = mounted.update();

    f.find(tree, (n) => n.props?.['data-challenge-id'] === 'rev-guard-ch' && n.props?.className === 'pg-star-group').props.onClick();
    tree = mounted.update();
    f.find(tree, (n) => n.props?.['data-action'] === 'share-challenge').props.onClick();
    mounted.update();
    await settle();
    tree = mounted.update();

    const modalEl = f.component(tree, 'ShareCardModal');
    assert.ok(modalEl, `${caseName}: ShareCardModal renders`);
    drawnTexts = [];
    const canvasOut = modalEl.props.renderCanvas({ theme: 'dark' });
    assert.equal(canvasOut.model.score, 88.5, `${caseName}: newer timestamped score is preserved`);
    assert.deepEqual(canvasOut.model.scoreHistory.map((pt) => pt.score), [50, 88.5], `${caseName}: curve keeps 88.5`);
    assert.equal(canvasOut.model.improvement, 38.5, `${caseName}: improvement delta keeps +38.5`);
    assert.doesNotMatch(drawnTexts.join('\n'), /\b62\b/, `${caseName}: stale detail score never overwrites newer timestamped score`);
  }
});

test('[B04-backoff] unrelated challenge TTL expiry does not bypass a failed challenge 5-minute SOTA retry backoff', async (t) => {
  const startMs = Date.UTC(2026, 11, 23, 10, 0, 0);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: startMs });
  const counts = { chA: 0, chB: 0 };
  let failA = true;
  const authScope = JSON.stringify([railBase, 'acct-b04-backoff']);
  const storage = new Map([
    // Pre-seed staggered cache timestamps: chA expires at T+1m, chB expires at T+3m.
    ['playground.starfield.sota.v1', JSON.stringify({
      authScope,
      savedAt: startMs,
      entries: [
        [JSON.stringify([railBase, 'chA']), 80, startMs - 59 * 60 * 1000],
        [JSON.stringify([railBase, 'chB']), 90, startMs - 57 * 60 * 1000],
      ],
    })],
  ]);
  const f = await submitFixture(t, {
    account: 'acct-b04-backoff',
    platformBase: railBase,
    sessions: [],
    browser: { localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) } },
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const items = [
          { id: 1, challengeId: 'chA', challengeTitle: 'A', baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } },
          { id: 2, challengeId: 'chB', challengeTitle: 'B', baseUrl: railBase, score: 75, scoringState: { scoreIsFinal: true } },
        ];
        return { ok: true, baseUrl: railBase, items, attemptEvidence: items };
      }
      if (input.action === 'challenge_leaderboard') {
        if (input.challengeId in counts) counts[input.challengeId] += 1;
        if (input.challengeId === 'chA' && failA) return { ok: false };
        return { ok: true, sota: { score: input.challengeId === 'chA' ? 85 : 92 } };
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
      'starfield-b04-backoff',
    ),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 0, chB: 0 }, 'both entries start fresh from staggered cache');

  // T+1m: chA expires and fails -> chA backoff holds until T+6m.
  t.mock.timers.tick(1 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 0 }, 'chA attempts refresh at T+1m and enters 5m backoff');

  // T+3m (only 2m after chA failed): chB expires and succeeds -> chA must NOT retry early!
  failA = false;
  t.mock.timers.tick(2 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 1 }, 'chB TTL expiry does not bypass chA 5-minute retry backoff');

  // T+6m (5m after chA failed): chA retries on schedule and recovers; chB stays cached.
  t.mock.timers.tick(3 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 2, chB: 1 }, 'chA retries right after its 5-minute backoff elapses');
});

test('[B04-chC-1] adding a new challenge chC after partial failure preserves the retained failed challenge 5-minute retry', async (t) => {
  const startMs = Date.UTC(2026, 11, 24, 10, 0, 0);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: startMs });
  const counts = { chA: 0, chB: 0, chC: 0 };
  let failA = true;
  let extraTasks = [];
  const f = await submitFixture(t, {
    account: 'acct-b04-chc-preserve',
    platformBase: railBase,
    sessions: [],
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const items = [
          { id: 1, challengeId: 'chA', challengeTitle: 'A', baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } },
          { id: 2, challengeId: 'chB', challengeTitle: 'B', baseUrl: railBase, score: 75, scoringState: { scoreIsFinal: true } },
        ];
        return { ok: true, baseUrl: railBase, items, attemptEvidence: items };
      }
      if (input.action === 'challenge_leaderboard') {
        if (input.challengeId in counts) counts[input.challengeId] += 1;
        if (input.challengeId === 'chA' && failA) return { ok: false };
        return { ok: true, sota: { score: 90 } };
      }
      return { ok: true };
    },
  });
  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => f.expand(
      f.render(node.type, { ...node.props, active: true, workspaceTasks: extraTasks, ...extra }),
      ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'],
      'starfield-b04-chc-preserve',
    ),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 1, chC: 0 }, 'initial batch queries chA (fails) and chB (succeeds)');

  // T+1m: add new challenge chC via workspaceTasks (changes sotaSig while authScope stays identical).
  failA = false;
  t.mock.timers.tick(1 * 60 * 1000);
  extraTasks = [{ childId: 'w-c', state: 'ended', challenge: { id: 'chC', title: 'C', baseUrl: railBase } }];
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 1, chC: 1 }, 'adding chC fetches only chC without retrying chA early');

  // T+5m (4m later): chA retries right on its original 5-minute deadline instead of missing retry!
  t.mock.timers.tick(4 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 2, chB: 1, chC: 1 }, 'retained failed chA still retries at its 5-minute deadline after chC was added');
});

test('[B04-chC-2] adding chC does not clear retained backoff or trigger early retry at 2 minutes on unrelated TTL expiry', async (t) => {
  const startMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: startMs });
  const counts = { chA: 0, chB: 0, chC: 0 };
  let failA = true;
  let extraTasks = [];
  const authScope = JSON.stringify([railBase, 'acct-b04-chc-backoff']);
  const storage = new Map([
    // Staggered cache: chA expires at T+1m, chB expires at T+3m.
    ['playground.starfield.sota.v1', JSON.stringify({
      authScope,
      savedAt: startMs,
      entries: [
        [JSON.stringify([railBase, 'chA']), 80, startMs - 59 * 60 * 1000],
        [JSON.stringify([railBase, 'chB']), 90, startMs - 57 * 60 * 1000],
      ],
    })],
  ]);
  const f = await submitFixture(t, {
    account: 'acct-b04-chc-backoff',
    platformBase: railBase,
    sessions: [],
    browser: { localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) } },
    query: async (input) => {
      if (input.action === 'atlas_schedules') return { ok: true, memberships: {} };
      if (input.action === 'my_attempts') {
        const items = [
          { id: 1, challengeId: 'chA', challengeTitle: 'A', baseUrl: railBase, score: 70, scoringState: { scoreIsFinal: true } },
          { id: 2, challengeId: 'chB', challengeTitle: 'B', baseUrl: railBase, score: 75, scoringState: { scoreIsFinal: true } },
        ];
        return { ok: true, baseUrl: railBase, items, attemptEvidence: items };
      }
      if (input.action === 'challenge_leaderboard') {
        if (input.challengeId in counts) counts[input.challengeId] += 1;
        if (input.challengeId === 'chA' && failA) return { ok: false };
        return { ok: true, sota: { score: 92 } };
      }
      return { ok: true };
    },
  });
  const mounted = renderWithEffects(
    f,
    f.page,
    (node, extra) => f.expand(
      f.render(node.type, { ...node.props, active: true, workspaceTasks: extraTasks, ...extra }),
      ['SubmitPage', 'StarfieldView', 'StarfieldInspectorRail', 'OfficialProgressChart'],
      'starfield-b04-chc-backoff',
    ),
  );
  t.after(() => mounted.unmount());

  let tree = mounted.update();
  f.find(tree, (n) => n.props?.['data-submit-tab'] === 'starfield').props.onClick();
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 0, chB: 0, chC: 0 });

  // T+1m: chA expires and fails -> enters 5-minute backoff until T+6m.
  t.mock.timers.tick(1 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 0, chC: 0 });

  // T+2m: add new challenge chC (changes sotaSig) -> fetches chC only and keeps chA backoff intact.
  failA = false;
  t.mock.timers.tick(1 * 60 * 1000);
  extraTasks = [{ childId: 'w-c2', state: 'ended', challenge: { id: 'chC', title: 'C', baseUrl: railBase } }];
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 0, chC: 1 }, 'adding chC does not clear chA backoff or retry chA');

  // T+3m (only 2m after chA failed): chB TTL expires -> ONLY chB refreshes; chA stays in backoff!
  t.mock.timers.tick(1 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 1, chB: 1, chC: 1 }, 'unrelated chB TTL expiry at 2m does not retry chA early after chC was added');

  // T+6m (5m after chA failed): chA retries right on schedule and succeeds.
  t.mock.timers.tick(3 * 60 * 1000 + 1);
  mounted.update();
  await settle();
  mounted.update();
  assert.deepEqual(counts, { chA: 2, chB: 1, chC: 1 }, 'chA retries at T+6m once its 5-minute backoff completes');
});
