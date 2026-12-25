import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HIGH_DENSITY_THRESHOLD,
  buildLiveChallengeSeriesIndex,
  computeStarfieldLayout,
  estimateTextWidth,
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
import {
  clientFixture,
  deferred,
  findAll,
  focusDom,
  railAccount,
  railBase,
  renderWithEffects,
  settle,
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
