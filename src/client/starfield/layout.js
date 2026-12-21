import { COMPETITIONS } from '../../../lib/competitions.js';
import { webRootOf } from '../shared/web-address.js';

export const WORLD_W = 1040;
export const WORLD_H = 660;
export const ZOOM_MIN = 0.6;
export const ZOOM_MIN_DENSE = 0.54;
export const ZOOM_MAX = 2.2;
export const ZOOM_L1 = 0.88;
export const ZOOM_L2 = 1.3;
export const HIGH_DENSITY_THRESHOLD = 13;

export function semanticZoomLevel(zoom, hasHighDensity = false) {
  if (!hasHighDensity) return zoom >= 1.12 ? 2 : 0;
  if (zoom < ZOOM_L1) return 0;
  if (zoom < ZOOM_L2) return 1;
  return 2;
}

export function fitCamera(count, worldW = WORLD_W, worldH = WORLD_H, hasHighDensity = false) {
  if (hasHighDensity) {
    return { x: worldW / 2, y: worldH / 2, zoom: 0.72 };
  }
  const zoom = count === 1 ? 1.4 : count === 2 || count === 3 ? 1.2 : 1;
  return { x: worldW / 2, y: worldH / 2, zoom };
}

export const OTHER_NEBULA_ID = 'other';
export const OTHER_NEBULA_LABEL = Object.freeze(['其他赛题星域', 'Other challenges']);
export const OTHER_NEBULA_COLOR = '#a78bfa';

export const NEBULA_PALETTE = Object.freeze([
  '#f472b6',
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#fb7185',
  '#60a5fa',
]);

const PAPER2ARM_SERIES = Object.freeze({
  id: 'paper2arm',
  labelPair: Object.freeze(['Paper2Arm 黑客松', 'Paper2Arm Hackathon']),
});

export function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

export function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalizeBuiltInSeries(comp) {
  if (comp.id.startsWith('paper2arm-')) {
    return { id: PAPER2ARM_SERIES.id, labelPair: PAPER2ARM_SERIES.labelPair };
  }
  return {
    id: comp.id,
    nameZh: comp.nameZh,
    nameEn: comp.nameEn || comp.nameZh,
  };
}

const COMPETITION_BY_ID = new Map();
const COMPETITION_BY_CHALLENGE_ID = new Map();
const COMPETITION_BY_SEASON = new Map();
const COMPETITION_BY_TAG = new Map();
const BUILT_IN_PERIODS_BY_COMP = new Map();

for (const comp of COMPETITIONS) {
  const series = normalizeBuiltInSeries(comp);
  COMPETITION_BY_ID.set(comp.id, series);
  if (!COMPETITION_BY_ID.has(series.id)) COMPETITION_BY_ID.set(series.id, series);
  if (Array.isArray(comp.periods) && comp.periods.length) {
    BUILT_IN_PERIODS_BY_COMP.set(series.id, comp.periods.map((period) => ({
      slug: period.slug,
      labelZh: period.labelZh,
      labelEn: period.labelEn,
      challengeIds: [...(period.challengeIds ?? [])],
      ...(Array.isArray(period.groups) ? { groups: period.groups } : {}),
    })));
  }
  const ids = [
    ...(comp.select?.challengeIds ?? []),
    ...(comp.periods ?? []).flatMap((period) => period.challengeIds ?? []),
  ];
  for (const cid of ids) {
    if (!COMPETITION_BY_CHALLENGE_ID.has(cid)) COMPETITION_BY_CHALLENGE_ID.set(cid, []);
    const list = COMPETITION_BY_CHALLENGE_ID.get(cid);
    if (!list.some((item) => item.id === series.id)) list.push(series);
  }
  if (comp.select?.season) COMPETITION_BY_SEASON.set(comp.select.season, series);
  if (comp.select?.tag) COMPETITION_BY_TAG.set(comp.select.tag, series);
}

function addUniqueSeries(target, seen, candidate) {
  if (!candidate || !candidate.id || seen.has(candidate.id)) return;
  seen.add(candidate.id);
  target.push(candidate);
}

/**
 * Build a fast challengeId -> Series[] lookup from live Host `atlas_schedules`
 * memberships so newer competition periods (e.g. bohr-product periods 3-5, pku units)
 * classify accurately instead of falling into Other.
 */
export function buildLiveChallengeSeriesIndex(liveMemberships) {
  const index = new Map();
  if (!liveMemberships || typeof liveMemberships !== 'object') return index;
  const entries = liveMemberships instanceof Map
    ? [...liveMemberships.entries()]
    : Object.entries(liveMemberships);
  const attach = (cid, series) => {
    const id = String(cid ?? '').trim();
    if (!id || !series) return;
    if (!index.has(id)) index.set(id, []);
    const list = index.get(id);
    if (!list.some((item) => item.id === series.id)) list.push(series);
  };
  for (const [compId, entry] of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const series = COMPETITION_BY_ID.get(compId) ?? { id: compId, nameZh: compId, nameEn: compId };
    for (const period of entry.periods ?? []) {
      for (const cid of period?.challengeIds ?? []) attach(cid, series);
      for (const grp of period?.groups ?? []) {
        for (const cid of grp?.challengeIds ?? []) attach(cid, series);
      }
    }
    for (const grp of entry.groups ?? []) {
      for (const cid of grp?.challengeIds ?? []) attach(cid, series);
    }
  }
  return index;
}

/**
 * Resolve series-level competition memberships for one challenge.
 * Multiple periods of the same competition merge into one series nebula.
 * Challenges belonging to multiple series appear in every matching series so
 * they sit naturally inside the Bubble-Sets overlap zone.
 */
export function resolveChallengeSeries(challenge, liveIndexOrMemberships = null) {
  const found = [];
  const seen = new Set();
  const explicit = [
    ...(Array.isArray(challenge?.competitions) ? challenge.competitions : []),
    ...(Array.isArray(challenge?.series) ? challenge.series : []),
  ];
  for (const item of explicit) {
    if (typeof item === 'string' && item.trim()) {
      const id = item.trim();
      const builtIn = COMPETITION_BY_ID.get(id);
      addUniqueSeries(found, seen, builtIn ?? { id, nameZh: id, nameEn: id });
    } else if (item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()) {
      const rawId = item.id.trim();
      const builtIn = COMPETITION_BY_ID.get(rawId);
      const id = builtIn?.id ?? rawId;
      addUniqueSeries(found, seen, {
        id,
        nameZh: item.nameZh || item.titleZh || item.name || builtIn?.nameZh || id,
        nameEn: item.nameEn || item.title || item.name || builtIn?.nameEn || id,
        ...(item.labelPair ? { labelPair: item.labelPair } : builtIn?.labelPair ? { labelPair: builtIn.labelPair } : {}),
        ...(item.color ? { color: item.color } : {}),
      });
    }
  }
  const cid = challenge?.id ? String(challenge.id) : '';
  const liveIndex = liveIndexOrMemberships instanceof Map
    ? liveIndexOrMemberships
    : liveIndexOrMemberships ? buildLiveChallengeSeriesIndex(liveIndexOrMemberships) : null;
  if (cid && liveIndex?.has(cid)) {
    for (const series of liveIndex.get(cid)) addUniqueSeries(found, seen, series);
  }
  if (cid && COMPETITION_BY_CHALLENGE_ID.has(cid)) {
    for (const series of COMPETITION_BY_CHALLENGE_ID.get(cid)) addUniqueSeries(found, seen, series);
  }
  if (typeof challenge?.season === 'string' && COMPETITION_BY_SEASON.has(challenge.season)) {
    addUniqueSeries(found, seen, COMPETITION_BY_SEASON.get(challenge.season));
  }
  if (Array.isArray(challenge?.tags)) {
    for (const tag of challenge.tags) {
      if (typeof tag === 'string' && COMPETITION_BY_TAG.has(tag)) {
        addUniqueSeries(found, seen, COMPETITION_BY_TAG.get(tag));
      }
    }
  }
  if (!found.length) {
    found.push({ id: OTHER_NEBULA_ID, labelPair: OTHER_NEBULA_LABEL, isOther: true });
  }
  return found;
}

export function shortChallengeTitle(title, maxChars = 14) {
  const raw = String(title ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const chars = Array.from(raw);
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : raw;
}

function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function convexHull(points) {
  if (points.length <= 2) return [...points];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function smoothClosedHullPath(hull, tension = 0.22) {
  const n = hull.length;
  if (n < 3) return '';
  const parts = [`M ${hull[0].x.toFixed(1)} ${hull[0].y.toFixed(1)}`];
  for (let i = 0; i < n; i++) {
    const p0 = hull[(i - 1 + n) % n];
    const p1 = hull[i];
    const p2 = hull[(i + 1) % n];
    const p3 = hull[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) * tension;
    const c1y = p1.y + (p2.y - p0.y) * tension;
    const c2x = p2.x - (p3.x - p1.x) * tension;
    const c2y = p2.y - (p3.y - p1.y) * tension;
    parts.push(`C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function buildOrganicNebulaHull(memberPoints, padding = 64, worldW = WORLD_W, worldH = WORLD_H) {
  if (!memberPoints.length) return { path: '', bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 }, cx: worldW / 2, cy: worldH / 2 };
  const samples = [];
  const ringSteps = 12;
  const rx = memberPoints.length === 1 ? padding * 1.28 : padding;
  const ry = memberPoints.length === 1 ? padding * 0.96 : padding * 0.92;
  for (const pt of memberPoints) {
    for (let i = 0; i < ringSteps; i++) {
      const angle = (i / ringSteps) * Math.PI * 2;
      samples.push({
        x: clamp(pt.x + Math.cos(angle) * rx, 26, worldW - 26),
        y: clamp(pt.y + Math.sin(angle) * ry, 42, worldH - 36),
      });
    }
  }
  const rawHull = convexHull(samples);
  const pruned = [];
  for (const pt of rawHull) {
    const prev = pruned[pruned.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 16) pruned.push(pt);
  }
  const hull = pruned.length >= 6 ? pruned : rawHull;
  const xs = hull.map((p) => p.x);
  const ys = hull.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const cx = memberPoints.reduce((sum, p) => sum + p.x, 0) / memberPoints.length;
  const cy = memberPoints.reduce((sum, p) => sum + p.y, 0) / memberPoints.length;
  return {
    path: smoothClosedHullPath(hull),
    bounds: { minX, maxX, minY, maxY },
    cx,
    cy,
  };
}

function nebulaCentersForCount(nebulae, worldW = WORLD_W, worldH = WORLD_H) {
  const count = nebulae.length;
  const sx = worldW / WORLD_W;
  const sy = worldH / WORLD_H;
  const map = new Map();
  if (count === 0) return map;
  if (count === 1) {
    map.set(nebulae[0].id, { x: worldW / 2, y: worldH / 2 + 8 * sy });
    return map;
  }
  if (count === 2) {
    const denseFirst = nebulae[0].highDensity && !nebulae[1].highDensity;
    map.set(nebulae[0].id, { x: (denseFirst ? 390 : 325) * sx, y: 330 * sy });
    map.set(nebulae[1].id, { x: (denseFirst ? 805 : 715) * sx, y: 330 * sy });
    return map;
  }
  if (count === 3) {
    const denseFirst = nebulae[0].highDensity;
    if (denseFirst) {
      map.set(nebulae[0].id, { x: 375 * sx, y: 340 * sy });
      map.set(nebulae[1].id, { x: 805 * sx, y: 222 * sy });
      map.set(nebulae[2].id, { x: 812 * sx, y: 495 * sy });
      return map;
    }
    map.set(nebulae[0].id, { x: 315 * sx, y: 265 * sy });
    map.set(nebulae[1].id, { x: 725 * sx, y: 265 * sy });
    map.set(nebulae[2].id, nebulae[2].memberKeys.length === 1
      ? { x: 680 * sx, y: 506 * sy } : { x: 520 * sx, y: 472 * sy });
    return map;
  }
  if (count === 4 && nebulae[3].isOther) {
    map.set(nebulae[0].id, { x: 305 * sx, y: 270 * sy });
    map.set(nebulae[1].id, { x: 715 * sx, y: 270 * sy });
    map.set(nebulae[2].id, nebulae[2].memberKeys.length === 1
      ? { x: 350 * sx, y: 506 * sy } : { x: 500 * sx, y: 492 * sy });
    map.set(nebulae[3].id, { x: 868 * sx, y: 530 * sy });
    return map;
  }
  const rx = 290 * sx;
  const ry = 168 * sy;
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI * 0.72 + (i / count) * Math.PI * 2;
    map.set(nebulae[i].id, {
      x: worldW / 2 + Math.cos(angle) * rx,
      y: worldH / 2 + Math.sin(angle) * ry,
    });
  }
  return map;
}

function rowStopError(row) {
  const stop = row?.liveEnd?.stopReason ?? (row?.state === 'settled' ? row?.noticeStopReason : undefined);
  return ['error', 'aborted', 'max-tokens', 'refusal'].includes(stop);
}

export function starStatusOf(group) {
  if (group.statusHint) return group.statusHint;
  const rows = group.rows ?? [];
  if (rows.some((row) => row.state === 'running')) return 'running';
  if (rows.some((row) => ['failed', 'error'].includes(row.state) || rowStopError(row))) return 'error';
  if (rows.some((row) => ['waiting', 'attention'].includes(row.state))) return 'attention';
  return 'done';
}

export function ownerControllerOfGroup(group) {
  const counts = new Map();
  for (const row of group.rows ?? []) {
    if (!row.ownerControllerId) continue;
    const id = row.ownerControllerId;
    const index = row.ownerControllerIndex || 1;
    const entry = counts.get(id) ?? { id, index, total: 0, running: 0 };
    entry.total += 1;
    if (row.state === 'running') entry.running += 1;
    counts.set(id, entry);
  }
  const ranked = [...counts.values()].sort((a, b) => b.running - a.running || b.total - a.total || a.index - b.index);
  return ranked[0] ?? null;
}

export function mergeStarfieldChallenges({ scopeMode, accountEvidence, workspaceTasks, platformBase }) {
  const fallbackBase = webRootOf(platformBase) || 'https://play.bohrium.com';
  const groups = new Map();
  const attemptsByKey = new Map();

  const ensureGroup = (id, baseUrl, meta = {}) => {
    const cid = String(id ?? '').trim();
    if (!cid) return null;
    const normBase = webRootOf(baseUrl) || fallbackBase;
    const key = JSON.stringify([normBase, cid]);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        challenge: {
          id: cid,
          baseUrl: normBase,
          title: meta.title || cid,
          ...(meta.titleZh ? { titleZh: meta.titleZh } : {}),
          ...(Array.isArray(meta.competitions) ? { competitions: meta.competitions } : {}),
          ...(Array.isArray(meta.tags) ? { tags: meta.tags } : {}),
          ...(meta.discipline ? { discipline: meta.discipline } : {}),
          ...(meta.season ? { season: meta.season } : {}),
        },
        rows: [],
      });
    } else {
      const existing = groups.get(key).challenge;
      if ((!existing.title || existing.title === cid) && meta.title) existing.title = meta.title;
      if (!existing.titleZh && meta.titleZh) existing.titleZh = meta.titleZh;
      if (!existing.discipline && meta.discipline) existing.discipline = meta.discipline;
      if (!existing.season && meta.season) existing.season = meta.season;
      if (!existing.tags?.length && meta.tags?.length) existing.tags = meta.tags;
      if (!existing.competitions?.length && meta.competitions?.length) existing.competitions = meta.competitions;
    }
    return groups.get(key);
  };

  for (const item of Array.isArray(accountEvidence) ? accountEvidence : []) {
    if (!item?.challengeId) continue;
    const normBase = webRootOf(item.baseUrl) || fallbackBase;
    const key = JSON.stringify([normBase, String(item.challengeId)]);
    if (!attemptsByKey.has(key)) attemptsByKey.set(key, []);
    attemptsByKey.get(key).push(item);
    if (scopeMode === 'account') {
      ensureGroup(item.challengeId, normBase, {
        title: item.challengeTitle || item.challengeTitleZh || String(item.challengeId),
        titleZh: item.challengeTitleZh,
      });
    }
  }

  for (const row of Array.isArray(workspaceTasks) ? workspaceTasks : []) {
    if (row?.category === 'maintenance' || !row?.challenge?.id) continue;
    const ch = row.challenge;
    const group = ensureGroup(ch.id, ch.baseUrl, ch);
    if (group) group.rows.push(row);
  }

  return {
    entries: [...groups.values()],
    attemptsByKey,
  };
}

export function atlasCompetitionIds(challenges, liveMemberships = null) {
  const liveIndex = buildLiveChallengeSeriesIndex(liveMemberships);
  const ids = new Set();
  for (const item of challenges ?? []) {
    if (item?.category === 'maintenance') continue;
    const ch = item?.challenge ?? item;
    if (!ch?.id) continue;
    for (const { id } of resolveChallengeSeries(ch, liveIndex)) {
      if (COMPETITION_BY_ID.has(id)) ids.add(id);
    }
  }
  return [...ids].slice(0, 8);
}

// Vertices are ordered so the first five form a connected skeleton.
// Subsequent points complete the figure, then add neighboring stars.
const constellations = [
  {
    name: 'dipper',
    points: [[-9,-3],[-6,-5],[-3,-4],[0,-1],[5,1],[8,-4],[2,-5],[-8,2],[-3,2],[1,5],[8,5],[-6,6]],
    edges: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,3],[0,7],[7,8],[8,9],[4,10],[7,11]],
  },
  {
    name: 'orion',
    points: [[-5,-5],[5,-4],[-3,1],[0,0],[3,-1],[-5,6],[5,5],[0,-7],[-9,-7],[9,-2],[9,3],[0,5]],
    edges: [[0,2],[1,4],[2,3],[3,4],[2,5],[4,6],[0,7],[7,1],[0,8],[1,9],[9,10],[3,11]],
  },
  {
    name: 'cassiopeia',
    points: [[-9,-3],[-5,4],[0,-1],[4,5],[9,-5],[-4,-6],[3,-6],[9,2],[-9,3],[0,6],[6,0],[-4,-1]],
    edges: [[0,1],[1,2],[2,3],[3,4],[0,5],[4,6],[4,7],[1,8],[3,9],[7,10],[5,11]],
  },
  {
    name: 'cygnus',
    points: [[2,-7],[0,-2],[-5,-3],[5,0],[-3,7],[-9,-1],[9,4],[-1,3],[-6,4],[7,-5],[-3,-7],[3,6]],
    edges: [[0,1],[1,2],[1,3],[1,4],[2,5],[3,6],[1,7],[7,4],[5,8],[3,9],[2,10],[6,11]],
  },
];

function constellationGeometry(id, total, count) {
  if (total >= 13) {
    const points = Array.from({ length: count }, (_, i) => {
      const t = Math.floor(i / 2) / Math.max(1, Math.ceil(count / 2) - 1);
      const angle = 5.4 * t + (i % 2) * Math.PI;
      const radius = 2 * Math.exp(1.65 * t);
      return [radius * Math.cos(angle), radius * Math.sin(angle) * 0.72];
    });
    return { tier: 4, name: 'spiral', points, edges: points.slice(2).map((_, i) => [i, i + 2]) };
  }
  if (total >= 5) {
    const index = Math.floor(hashString(id) * constellations.length) % constellations.length;
    const shape = count < 7 && index === 0 ? constellations[2] : constellations[index];
    return { ...shape, tier: 3, edges: shape.edges.filter(([a,b]) =>
      a < count && b < count && !(shape.name === 'cygnus' && count >= 8 && b === 4 && a === 1)) };
  }
  const points = [[], [[0,0]], [[-4,1],[4,-1]], [[0,-4],[-5,3],[5,3]], [[-6,-2],[1,-4],[6,2],[-1,4]]][count];
  const edges = points.slice(1).map((_, i) => [i, i + 1]);
  if (count > 2) edges.push([count - 1, 0]);
  return { tier: total === 1 ? 1 : 2, name: ['','solitary','binary','triangle','diamond'][count], points, edges };
}

// Interpolate through the final (collision-adjusted) positions on each arm.
function armPath(points) {
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const before = points[i - 2] ?? a;
    const after = points[i + 1] ?? b;
    const x1 = a.x + (b.x - before.x) / 6;
    const y1 = a.y + (b.y - before.y) / 6;
    const x2 = b.x - (after.x - a.x) / 6;
    const y2 = b.y - (after.y - a.y) / 6;
    path += ` C ${x1} ${y1} ${x2} ${y2} ${b.x} ${b.y}`;
  }
  return path;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function periodLabelPair(period) {
  const zh = period?.labelZh || String(period?.slug || '');
  const en = period?.labelEn
    || (/^\d+$/.test(String(period?.slug || '')) ? `Period ${period.slug}` : zh);
  return [zh, en];
}

function groupLabelPair(item) {
  const zh = item?.labelZh || String(item?.key || '');
  const en = item?.labelEn || zh;
  return [zh, en];
}

function primaryChallengeTag(challenge) {
  if (typeof challenge?.discipline === 'string' && challenge.discipline.trim()) {
    return challenge.discipline.trim();
  }
  if (Array.isArray(challenge?.tags)) {
    for (const tag of challenge.tags) {
      if (typeof tag === 'string' && tag.trim()) return tag.trim();
    }
  }
  return '';
}

function splitBalancedChunks(memberKeys, targetSize = 8, prefixPair = ['星群', 'Cluster']) {
  const [prefixZh, prefixEn] = prefixPair;
  const count = Math.max(2, Math.ceil(memberKeys.length / targetSize));
  const size = Math.ceil(memberKeys.length / count);
  const chunks = [];
  for (let i = 0; i < count; i++) {
    const slice = memberKeys.slice(i * size, (i + 1) * size);
    if (!slice.length) continue;
    const tag = ROMAN[i] || String(i + 1);
    chunks.push({
      key: `chunk-${i + 1}`,
      labelPair: [`${prefixZh} ${tag}`, `${prefixEn} ${tag}`],
      memberKeys: slice,
    });
  }
  return chunks;
}

function capBuckets(buckets, maxNamed = 5, otherPair = ['其他方向', 'Other tracks']) {
  if (buckets.length <= maxNamed + 1) return buckets;
  const sorted = [...buckets].sort((a, b) => b.memberKeys.length - a.memberKeys.length || a.key.localeCompare(b.key));
  const kept = sorted.slice(0, maxNamed);
  const restKeys = sorted.slice(maxNamed).flatMap((b) => b.memberKeys);
  if (restKeys.length) kept.push({ key: 'other-tracks', labelPair: otherPair, memberKeys: restKeys });
  return kept;
}

function subdivideIntoTracks(subCluster, groupByKey, periodGroups = []) {
  const keys = subCluster.memberKeys;
  if (keys.length < HIGH_DENSITY_THRESHOLD) {
    return [{
      key: `${subCluster.key}:main`,
      labelPair: subCluster.labelPair,
      memberKeys: [...keys],
    }];
  }
  const byTrack = new Map();
  const addTo = (key, labelPair, starKey) => {
    if (!byTrack.has(key)) byTrack.set(key, { key, labelPair, memberKeys: [] });
    byTrack.get(key).memberKeys.push(starKey);
  };
  for (const starKey of keys) {
    const ch = groupByKey.get(starKey)?.challenge;
    const cid = String(ch?.id ?? '');
    const official = periodGroups.find((g) => Array.isArray(g.challengeIds) && g.challengeIds.includes(cid));
    if (official) {
      addTo(`g:${official.key}`, groupLabelPair(official), starKey);
      continue;
    }
    const tag = primaryChallengeTag(ch);
    if (tag) {
      addTo(`t:${tag}`, [tag, tag], starKey);
      continue;
    }
    addTo('misc', ['综合', 'General'], starKey);
  }
  let tracks = capBuckets([...byTrack.values()], 5, ['其他方向', 'Other tracks']);
  if (tracks.length < 2) {
    tracks = splitBalancedChunks(keys, 7, ['星组', 'Group']);
  }
  return tracks;
}

function buildHighDensitySubClusters(nb, groupByKey, membership) {
  const litKeys = nb.memberKeys.filter((k) => !groupByKey.get(k)?.unlit);
  const periods = Array.isArray(membership?.periods) && membership.periods.length
    ? membership.periods
    : (BUILT_IN_PERIODS_BY_COMP.get(nb.id) ?? []);
  const topGroups = Array.isArray(membership?.groups) ? membership.groups : [];
  const periodGroupsByKey = new Map();
  const buckets = new Map();
  const addBucket = (key, labelPair, starKey, order, totalCount = 0) => {
    if (!buckets.has(key)) {
      buckets.set(key, { key, labelPair, order, total: totalCount, memberKeys: [] });
    }
    buckets.get(key).memberKeys.push(starKey);
  };

  for (const starKey of litKeys) {
    const ch = groupByKey.get(starKey)?.challenge;
    const cid = String(ch?.id ?? '');
    let matchedPeriod = null;
    let matchedPeriodIndex = -1;
    // Latest matching period wins so each challenge appears in strictly ONE primary sub-cluster.
    for (let i = periods.length - 1; i >= 0; i--) {
      if (Array.isArray(periods[i]?.challengeIds) && periods[i].challengeIds.includes(cid)) {
        matchedPeriod = periods[i];
        matchedPeriodIndex = i;
        break;
      }
    }
    if (matchedPeriod) {
      const pKey = `p:${matchedPeriod.slug}`;
      if (Array.isArray(matchedPeriod.groups) && matchedPeriod.groups.length && !periodGroupsByKey.has(pKey)) {
        periodGroupsByKey.set(pKey, matchedPeriod.groups);
      }
      addBucket(pKey, periodLabelPair(matchedPeriod), starKey, matchedPeriodIndex, matchedPeriod.challengeIds?.length ?? 0);
      continue;
    }
    const matchedGroupIndex = topGroups.findIndex((g) => Array.isArray(g.challengeIds) && g.challengeIds.includes(cid));
    if (matchedGroupIndex >= 0) {
      const g = topGroups[matchedGroupIndex];
      addBucket(`g:${g.key}`, groupLabelPair(g), starKey, matchedGroupIndex, g.challengeIds?.length ?? 0);
      continue;
    }
    const tag = primaryChallengeTag(ch);
    if (tag) {
      addBucket(`t:${tag}`, [tag, tag], starKey, 1000);
      continue;
    }
    addBucket('misc', ['其他赛题', 'Other'], starKey, 2000);
  }

  let subClusters = [...buckets.values()].sort((a, b) => a.order - b.order || b.memberKeys.length - a.memberKeys.length);
  const usingOfficialPeriods = periods.length > 0 && subClusters.some((sc) => sc.key.startsWith('p:'));
  if (!usingOfficialPeriods) {
    subClusters = capBuckets(subClusters, 5, ['其他方向', 'Other tracks']);
  }
  if (subClusters.length < 2 && litKeys.length >= HIGH_DENSITY_THRESHOLD) {
    subClusters = splitBalancedChunks(litKeys, 9, ['星群', 'Cluster']).map((chunk, idx) => ({ ...chunk, order: idx, total: chunk.memberKeys.length }));
  }

  const starMetaByKey = new Map();
  const finalized = subClusters.map((sc) => {
    const tracks = subdivideIntoTracks(sc, groupByKey, periodGroupsByKey.get(sc.key) ?? []);
    const multiTrack = tracks.length > 1;
    for (const tr of tracks) {
      for (const starKey of tr.memberKeys) {
        starMetaByKey.set(starKey, {
          subClusterKey: `${nb.id}:${sc.key}`,
          subClusterLabelPair: sc.labelPair,
          trackKey: `${nb.id}:${sc.key}:${tr.key}`,
          trackLabelPair: tr.labelPair,
        });
      }
    }
    return {
      ...sc,
      id: `${nb.id}:${sc.key}`,
      total: Math.max(sc.total || 0, sc.memberKeys.length),
      litCount: sc.memberKeys.length,
      multiTrack,
      tracks,
    };
  });
  return { subClusters: finalized, starMetaByKey };
}

function membershipTotalOf(entry) {
  if (!entry || typeof entry !== 'object') return 0;
  const ids = new Set();
  for (const period of entry.periods ?? []) {
    for (const id of period?.challengeIds ?? []) ids.add(String(id));
  }
  for (const grp of entry.groups ?? []) {
    for (const id of grp?.challengeIds ?? []) ids.add(String(id));
  }
  return ids.size;
}

function addCatalogStars(list, nebulaMap, groupSeries, catalogs, bookmarks = [], rawCatalogs = null, liveMemberships = null, liveIndex = null) {
  const lit = new Set(list.map(group => String(group.challenge?.id)));
  const bookmarkedIds = new Set((Array.isArray(bookmarks) ? bookmarks : []).map(item => String(item?.id ?? '')).filter(Boolean));
  const currentPeriodByNebula = new Map();
  const candidates = new Map();
  for (const nb of nebulaMap.values()) {
    nb.litCount = nb.memberKeys.length;
    nb.highDensity = nb.litCount >= HIGH_DENSITY_THRESHOLD;
    nb.suppressedUnlit = nb.highDensity;
    const page = catalogs?.get(nb.id);
    const metaPage = page ?? rawCatalogs?.get(nb.id);
    const liveMem = liveMemberships?.[nb.id];
    nb.loaded = Boolean(page || (nb.highDensity && (metaPage || liveMem)));
    nb.total = Math.max(metaPage?.total ?? 0, membershipTotalOf(liveMem));
    nb.membership = metaPage?.membership ?? liveMem;
    if (nb.highDensity || !page) continue;
    const curIds = new Set(Array.isArray(page?.currentPeriodIds) ? page.currentPeriodIds.map(String) : []);
    currentPeriodByNebula.set(nb.id, curIds);
    for (const item of page?.items ?? []) {
      const id = String(item.id);
      if (lit.has(id)) continue;
      if (!candidates.has(id)) {
        const series = resolveChallengeSeries(item, liveIndex).map(s => s.id).filter(key => nebulaMap.has(key) && catalogs.has(key) && !nebulaMap.get(key).highDensity);
        candidates.set(id, { item, series: new Set(series) });
      }
      candidates.get(id).series.add(nb.id);
    }
  }
  if (catalogs) {
    for (const bookmark of Array.isArray(bookmarks) ? bookmarks : []) {
      const id = String(bookmark?.id ?? '');
      if (!id || lit.has(id) || candidates.has(id)) continue;
      const series = resolveChallengeSeries(bookmark, liveIndex).map(s => s.id).filter(key => nebulaMap.has(key) && catalogs.has(key) && !nebulaMap.get(key).highDensity);
      if (!series.length) continue;
      candidates.set(id, { item: bookmark, series: new Set(series) });
    }
  }
  const named = new Map();
  for (const nb of nebulaMap.values()) {
    if (nb.highDensity) {
      nb.total = Math.max(nb.total, nb.litCount);
      nb.curatedDimCount = 0;
      nb.remaining = Math.max(0, nb.total - nb.litCount);
      nb.shape = constellationGeometry(nb.id, nb.total, nb.memberKeys.length);
      continue;
    }
    const matches = [...candidates.values()].filter(c => c.series.has(nb.id));
    nb.total = Math.max(nb.total, nb.litCount + matches.length);
    const curIds = currentPeriodByNebula.get(nb.id) ?? new Set();
    const order = new Map(catalogs?.get(nb.id)?.items.map((item, i) => [String(item.id), i]));
    matches.sort((a, b) => {
      const idA = String(a.item.id);
      const idB = String(b.item.id);
      return Number(bookmarkedIds.has(idB)) - Number(bookmarkedIds.has(idA))
        || Number(curIds.has(idB)) - Number(curIds.has(idA))
        || Number(b.series.size > 1) - Number(a.series.size > 1)
        || Number(b.item.status === 'open') - Number(a.item.status === 'open')
        || (order.get(idA) ?? Infinity) - (order.get(idB) ?? Infinity);
    });
    for (const { item } of matches.slice(0, 16)) {
      const id = String(item.id);
      const challenge = { ...item, baseUrl: list[0].challenge.baseUrl };
      const key = JSON.stringify([challenge.baseUrl, challenge.id]);
      if (!named.has(key)) {
        named.set(key, {
          key,
          challenge,
          rows: [],
          unlit: true,
          bookmarked: bookmarkedIds.has(id),
          currentPeriod: curIds.has(id),
        });
      } else if (curIds.has(id)) {
        named.get(key).currentPeriod = true;
      }
      if (!groupSeries.has(key)) groupSeries.set(key, []);
      if (!groupSeries.get(key).includes(nb.id)) groupSeries.get(key).push(nb.id);
      if (!nb.memberKeys.includes(key)) nb.memberKeys.push(key);
    }
    nb.curatedDimCount = Math.max(0, nb.memberKeys.length - nb.litCount);
    nb.remaining = Math.max(0, nb.total - nb.memberKeys.length);
    nb.shape = constellationGeometry(nb.id, nb.total, nb.memberKeys.length);
  }
  list.push(...named.values());
}

export function computeStarfieldLayout(groups, options = {}) {
  const { measurePill = () => ({ pillW: 320 }), unlitByCompetition, showUnlit = true, bookmarks = [], liveMemberships = null } =
    typeof options === 'function' ? { measurePill: options } : options;
  const list = Array.isArray(groups) ? [...groups] : [];
  if (!list.length) {
    return { nebulae: [], stars: [], worldW: WORLD_W, worldH: WORLD_H, hasHighDensity: false };
  }

  // 1. Collect unique competition series present in this atlas (live Host schedules + static table).
  const liveIndex = buildLiveChallengeSeriesIndex(liveMemberships);
  const nebulaMap = new Map();
  const groupSeries = new Map();
  for (const group of list) {
    const seriesList = resolveChallengeSeries(group.challenge, liveIndex);
    groupSeries.set(group.key, seriesList.map((item) => item.id));
    for (const series of seriesList) {
      if (!nebulaMap.has(series.id)) {
        nebulaMap.set(series.id, {
          ...series,
          memberKeys: [],
        });
      }
      nebulaMap.get(series.id).memberKeys.push(group.key);
    }
  }
  addCatalogStars(list, nebulaMap, groupSeries, showUnlit ? unlitByCompetition : null, bookmarks, unlitByCompetition, liveMemberships, liveIndex);

  // Order nebulae: largest named series first, 'other' always last.
  const nebulae = [...nebulaMap.values()].sort((a, b) =>
    Number(Boolean(a.isOther)) - Number(Boolean(b.isOther))
    || b.memberKeys.length - a.memberKeys.length
    || a.id.localeCompare(b.id),
  );
  let colorCursor = 0;
  for (const nb of nebulae) {
    nb.color = nb.color || (nb.isOther ? OTHER_NEBULA_COLOR : NEBULA_PALETTE[colorCursor++ % NEBULA_PALETTE.length]);
  }

  const groupByKey = new Map(list.map((g) => [g.key, g]));
  const hasHighDensity = nebulae.some((nb) => nb.highDensity);
  const totalLit = list.filter((g) => !g.unlit).length;
  const grow = Math.max(0, totalLit - 36);
  const worldW = hasHighDensity ? Math.min(2200, Math.round(1560 + grow * 8)) : WORLD_W;
  const worldH = hasHighDensity ? Math.min(1320, Math.round(940 + grow * 5)) : WORLD_H;

  const centers = nebulaCentersForCount(nebulae, worldW, worldH);
  const globalCenter = {
    x: [...centers.values()].reduce((sum, pt) => sum + pt.x, 0) / centers.size,
    y: [...centers.values()].reduce((sum, pt) => sum + pt.y, 0) / centers.size,
  };

  // Build hierarchical period/track sub-clusters for every high-density nebula (>= 13 lit stars).
  const denseStarAnchors = new Map();
  const starMetaByKey = new Map();
  for (const nb of nebulae) {
    if (!nb.highDensity) {
      nb.subClusters = [];
      continue;
    }
    const nbCenter = centers.get(nb.id) ?? globalCenter;
    const { subClusters, starMetaByKey: metaMap } = buildHighDensitySubClusters(nb, groupByKey, nb.membership);
    nb.subClusters = subClusters;
    for (const [k, v] of metaMap) {
      if (!starMetaByKey.has(k)) starMetaByKey.set(k, v);
    }

    const scCount = subClusters.length;
    const orbitRx = clamp(165 + nb.litCount * 3.1, 175, Math.min(340, worldW * 0.24));
    const orbitRy = clamp(128 + nb.litCount * 2.2, 136, Math.min(255, worldH * 0.27));
    const putLastCenter = scCount >= 5;
    const ringCount = putLastCenter ? scCount - 1 : scCount;

    subClusters.forEach((sc, idx) => {
      let sx = nbCenter.x;
      let sy = nbCenter.y;
      let dirX = 0;
      let dirY = -1;
      if (putLastCenter && idx === scCount - 1) {
        sx = nbCenter.x - 8;
        sy = nbCenter.y - 6;
        dirX = 0;
        dirY = -1;
      } else if (ringCount > 1) {
        const angle = -Math.PI * 0.78 + (idx / ringCount) * Math.PI * 2;
        dirX = Math.cos(angle);
        dirY = Math.sin(angle);
        sx = nbCenter.x + dirX * orbitRx;
        sy = nbCenter.y + dirY * orbitRy;
      }
      sc.anchorX = clamp(sx, 140, worldW - 140);
      sc.anchorY = clamp(sy, 150, worldH - 130);
      sc.calloutDir = [dirX, dirY];

      const trCount = sc.tracks.length;
      const trOrbit = trCount <= 2 ? 78 : trCount === 3 ? 98 : 114;
      sc.tracks.forEach((tr, tIdx) => {
        const trAngle = -Math.PI * 0.75 + (tIdx / Math.max(1, trCount)) * Math.PI * 2;
        tr.anchorX = sc.multiTrack ? sc.anchorX + Math.cos(trAngle) * trOrbit : sc.anchorX;
        tr.anchorY = sc.multiTrack ? sc.anchorY + Math.sin(trAngle) * trOrbit * 0.82 : sc.anchorY;
        const tmpl = constellationGeometry(`${nb.id}:${sc.key}:${tr.key}`, tr.memberKeys.length, tr.memberKeys.length);
        tr.shape = tmpl;
        const rawPoints = tmpl.points;
        const maxExtent = Math.max(1, ...rawPoints.flatMap(([px, py]) => [Math.abs(px), Math.abs(py)]));
        const radius = sc.multiTrack ? 52 : (tr.memberKeys.length >= 8 ? 82 : tr.memberKeys.length >= 5 ? 70 : 56);
        const scale = radius / maxExtent;
        tr.memberKeys.forEach((starKey, sIdx) => {
          const [px, py] = rawPoints[sIdx] ?? [0, 0];
          if (!denseStarAnchors.has(starKey)) {
            denseStarAnchors.set(starKey, {
              x: clamp(tr.anchorX + px * scale, 92, worldW - 92),
              y: clamp(tr.anchorY + py * scale, 118, worldH - 96),
            });
          }
        });
      });
    });
  }

  // 2. Initial target anchor for every unique challenge star.
  const bucketOffsets = new Map();
  const stars = list.map((group) => {
    const nbIds = groupSeries.get(group.key) ?? [OTHER_NEBULA_ID];
    const bucketKey = [...nbIds].sort().join('|');
    const slot = bucketOffsets.get(bucketKey) ?? 0;
    bucketOffsets.set(bucketKey, slot + 1);
    const meta = starMetaByKey.get(group.key);
    return {
      group,
      key: group.key,
      nebulae: nbIds,
      bucketKey,
      slot,
      status: group.unlit ? 'unlit' : starStatusOf(group),
      owner: ownerControllerOfGroup(group),
      ...(meta ?? {}),
      targetX: worldW / 2,
      targetY: worldH / 2,
      x: worldW / 2,
      y: worldH / 2,
    };
  });

  const bucketSizes = new Map();
  for (const star of stars) bucketSizes.set(star.bucketKey, (bucketSizes.get(star.bucketKey) ?? 0) + 1);

  for (const star of stars) {
    const denseAnchor = denseStarAnchors.get(star.key);
    if (denseAnchor) {
      star.targetX = denseAnchor.x;
      star.targetY = denseAnchor.y;
      star.x = denseAnchor.x;
      star.y = denseAnchor.y;
      continue;
    }
    const count = bucketSizes.get(star.bucketKey) ?? 1;
    const isMulti = star.nebulae.length > 1;
    let cx = 0;
    let cy = 0;
    for (const nid of star.nebulae) {
      const c = centers.get(nid) ?? globalCenter;
      cx += c.x;
      cy += c.y;
    }
    cx /= star.nebulae.length;
    cy /= star.nebulae.length;

    if (!isMulti && nebulae.length > 1) {
      // Gently bias pure single-series challenges outward into their nebula's own lobe
      // so they do not drift into neighboring nebulae.
      const vx = cx - globalCenter.x;
      const vy = cy - globalCenter.y;
      const len = Math.hypot(vx, vy) || 1;
      cx += (vx / len) * 32;
      cy += (vy / len) * 24;
    }
    const nb = nebulaMap.get(star.nebulae[0]);
    const scale = nebulae.length === 1 ? 24 : nebulae.length <= 3 ? 16 : 12;
    // Alternate the two spiral arms along the tapered sides of the lens.
    if (isMulti && count > 1) {
      const t = 2 * star.slot / (count - 1) - 1;
      cx += (star.slot % 2 ? 1 : -1) * (16 + 46 * (1 - t * t));
      cy += t * Math.min(134, 18 * (count - 1));
    }
    const [dx, dy] = isMulti ? [0, 0] : nb.shape.points[nb.memberKeys.indexOf(star.key)];
    star.targetX = clamp(cx + dx * scale, 118, worldW - 118);
    star.targetY = clamp(cy + dy * scale, 140, worldH - 110);
    star.x = star.targetX;
    star.y = star.targetY;
  }

  // 3. Deterministic force-separation relaxation so stars never overlap.
  const litSpacing = hasHighDensity ? 48 : stars.length <= 10 ? 92 : stars.length <= 18 ? 78 : 66;
  const iterations = stars.length > 1 ? (hasHighDensity ? 22 : 30) : 0;
  const minXBound = hasHighDensity ? 90 : 112;
  const maxXBound = worldW - minXBound;
  const minYBound = hasHighDensity ? 116 : 138;
  const maxYBound = worldH - (hasHighDensity ? 94 : 104);
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const a = stars[i];
        const b = stars[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 0.01) {
          const fallbackAngle = (i * 1.618 + j * 0.75) * Math.PI;
          dx = Math.cos(fallbackAngle);
          dy = Math.sin(fallbackAngle);
          dist = 1;
        }
        const minDist = a.group.unlit && b.group.unlit ? 38 : a.group.unlit || b.group.unlit ? 56 : litSpacing;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.38;
          const ux = dx / dist;
          const uy = dy / dist;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
    for (const star of stars) {
      star.x = clamp(star.x + (star.targetX - star.x) * 0.14, minXBound, maxXBound);
      star.y = clamp(star.y + (star.targetY - star.y) * 0.14, minYBound, maxYBound);
    }
  }

  // The last pull toward anchors can undo separation. Reserve lit labels
  // first, then move only conflicting dim stars to the nearest clear ring.
  const lit = stars.filter(s => !s.group.unlit);
  const solitary = lit.filter(s => s.nebulae.some(id => nebulaMap.get(id).memberKeys.length === 1));
  const placed = [];
  const clear = (x, y) => x >= minXBound && x <= maxXBound && y >= minYBound && y <= maxYBound
    && lit.every(s => Math.abs(x - s.x) >= 88 || Math.abs(y - s.y) >= 64)
    && solitary.every(s => Math.hypot(x - s.x, y - s.y) >= 96)
    && placed.every(s => Math.hypot(x - s.x, y - s.y) >= 28);
  for (const star of stars.filter(s => s.group.unlit)) {
    if (!clear(star.x, star.y)) {
      search: for (let radius = 4; radius < worldW; radius += 4) {
        const steps = Math.ceil(radius * Math.PI / 2);
        for (let i = 0; i < steps; i++) {
          const angle = 2 * Math.PI * i / steps;
          const x = star.x + radius * Math.cos(angle);
          const y = star.y + radius * Math.sin(angle);
          if (!clear(x, y)) continue;
          star.x = x;
          star.y = y;
          break search;
        }
      }
    }
    placed.push(star);
  }

  const starByKey = new Map(stars.map((s) => [s.key, s]));

  // 4. Build organic rounded hulls & floating label pills for each nebula.
  // Membership lists follow the same workspace order, so equal sets share a key.
  const siblings = new Map();
  for (const nb of nebulae) {
    const key = JSON.stringify(nb.memberKeys);
    if (!siblings.has(key)) siblings.set(key, []);
    siblings.get(key).push(nb);
  }
  const laidNebulae = nebulae.map((nb) => {
    const members = nb.memberKeys.map((k) => starByKey.get(k)).filter(Boolean);
    const peers = siblings.get(JSON.stringify(nb.memberKeys));
    const shared = peers.length > 1;
    const angle = Math.PI + 2 * Math.PI * peers.indexOf(nb) / peers.length;
    const dx = shared ? 40 * Math.cos(angle) : 0;
    const dy = shared ? 40 * Math.sin(angle) : 0;
    // Shift only the padded contours. Stars and threads stay in the intersection.
    const points = shared ? members.map(({ x, y }) => ({ x: x + dx, y: y + dy })) : members;
    const hull = buildOrganicNebulaHull(points, shared ? 84 : members.length === 1 ? 66 : 62, worldW, worldH);
    // Keep Tier-1 solitary stars' pills above the star so the space below stays 100% clear for micro DAG expansion.
    const placeBottom = !shared && !nb.highDensity && nb.shape.tier !== 1 && members.length > 1 && nebulae.length >= 3 && hull.cy > worldH * 0.60;
    const labelX = clamp(hull.cx, 166, worldW - 166);
    const labelY = clamp(placeBottom ? hull.bounds.maxY + 2 : hull.bounds.minY - 2, 34, worldH - 26);

    let threads = nb.shape.edges.map(([a, b], i) => ({
      key: nb.id + ':' + i,
      x1: members[a].x, y1: members[a].y,
      x2: members[b].x, y2: members[b].y,
    }));
    let subClusters = [];
    let subClusterWeb = [];
    if (nb.highDensity && nb.subClusters?.length) {
      threads = [];
      subClusters = nb.subClusters.map((sc) => {
        const scStars = sc.memberKeys.map((k) => starByKey.get(k)).filter(Boolean);
        const xs = scStars.map((s) => s.x);
        const ys = scStars.map((s) => s.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const x = xs.reduce((sum, v) => sum + v, 0) / scStars.length;
        const y = ys.reduce((sum, v) => sum + v, 0) / scStars.length;
        const [cdx, cdy] = sc.calloutDir ?? [0, -1];
        const calloutX = clamp(x + cdx * 12, 110, worldW - 110);
        const calloutY = clamp(cdy < 0 ? minY - 24 : maxY + 28, 56, worldH - 36);
        const tracks = sc.tracks.map((tr) => {
          const trStars = tr.memberKeys.map((k) => starByKey.get(k)).filter(Boolean);
          const trXs = trStars.map((s) => s.x);
          const trYs = trStars.map((s) => s.y);
          const trMinY = Math.min(...trYs);
          const cx = trXs.reduce((sum, v) => sum + v, 0) / trStars.length;
          const cy = trYs.reduce((sum, v) => sum + v, 0) / trStars.length;
          const edges = (tr.shape?.edges ?? []).flatMap(([a, b], i) => {
            const sa = trStars[a];
            const sb = trStars[b];
            return sa && sb ? [{ key: `${sc.id}:${tr.key}:${i}`, x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y }] : [];
          });
          return {
            ...tr,
            stars: trStars,
            cx,
            cy,
            captionX: cx,
            captionY: Math.max(46, trMinY - 22),
            edges,
          };
        });
        return {
          ...sc,
          stars: scStars,
          runningCount: scStars.filter((s) => s.status === 'running').length,
          x,
          y,
          bounds: { minX, maxX, minY, maxY },
          calloutX,
          calloutY,
          tracks,
        };
      });
      for (let i = 1; i < subClusters.length; i++) {
        subClusterWeb.push({
          key: `${nb.id}:web:${i}`,
          x1: subClusters[i - 1].x, y1: subClusters[i - 1].y,
          x2: subClusters[i].x, y2: subClusters[i].y,
        });
      }
    }

    const dust = nb.highDensity ? [] : Array.from({ length: Math.min(48, nb.remaining) }, (_, i) => {
      const anchor = members[members.length - 1 - i % Math.ceil(members.length / 2)];
      const angle = i * 2.4;
      const radius = 12 + hashString(nb.id + ':' + i) * 38;
      return { x: anchor.x + radius * Math.cos(angle), y: anchor.y + radius * Math.sin(angle) };
    });
    return {
      ...nb,
      members, dust, tier: nb.shape.tier, template: nb.shape.name,
      subClusters, subClusterWeb,
      arms: !nb.highDensity && nb.shape.tier === 4 && members.length >= 4
        ? [0, 1].map(side => armPath(members.filter((_, i) => i % 2 === side))) : [],
      ...measurePill({ ...nb, members }),
      path: hull.path,
      bounds: hull.bounds,
      cx: hull.cx,
      cy: hull.cy,
      labelX,
      labelY,
      threads,
    };
  });

  // Reserve two full-width pills per row above the common contour.
  for (const peers of siblings.values()) {
    if (peers.length < 2) continue;
    const lobes = laidNebulae.filter((nb) => peers.some((peer) => peer.id === nb.id));
    const center = clamp(lobes.reduce((sum, nb) => sum + nb.cx, 0) / lobes.length, 334, worldW - 334);
    const top = Math.min(...lobes.map((nb) => nb.bounds.minY)) - 2;
    lobes.sort((a, b) => a.cx - b.cx || a.cy - b.cy);
    // Keep a pair inside the focused viewport, shifting the gap for unequal titles.
    if (lobes.length === 2) {
      const [left, right] = lobes;
      const halfView = worldW / DAG_ZOOM / 2 - 6;
      if (left.pillW + right.pillW + 16 > 2 * halfView) {
        left.labelX = right.labelX = center;
        left.labelY = Math.max(28, top - 32);
        right.labelY = left.labelY + 32;
        continue;
      }
      const split = clamp(center, center - halfView + left.pillW + 8, center + halfView - right.pillW - 8);
      left.labelX = split - 8 - left.pillW / 2;
      right.labelX = split + 8 + right.pillW / 2;
      left.labelY = right.labelY = Math.max(28, top);
      continue;
    }
    const columns = [lobes.slice(0, Math.ceil(lobes.length / 2)), lobes.slice(Math.ceil(lobes.length / 2))];
    columns.forEach((column, side) => {
      column.sort((a, b) => b.cy - a.cy).forEach((nb, row) => {
        nb.labelX = center + (side ? 168 : -168);
        nb.labelY = Math.max(28, top - row * 32);
      });
    });
  }

  // Keep nebula title pills clear of lit-star titles, then separate overlapping pills upward first.
  const litStars = stars.filter((star) => !star.group?.unlit);
  for (const nb of laidNebulae) {
    const placeBottom = nb.labelY > nb.cy;
    for (const star of litStars) {
      if (Math.abs(nb.labelX - star.x) < nb.pillW / 2 + 64 && Math.abs(nb.labelY - (star.y - 35)) < 24) {
        nb.labelY = placeBottom
          ? clamp(Math.max(nb.labelY, star.y + 46), 28, worldH - 28)
          : clamp(Math.min(nb.labelY, star.y - 62), 28, worldH - 28);
      }
    }
  }
  for (let i = 0; i < laidNebulae.length; i++) {
    for (let j = i + 1; j < laidNebulae.length; j++) {
      const a = laidNebulae[i];
      const b = laidNebulae[j];
      if (Math.abs(a.labelX - b.labelX) < (a.pillW + b.pillW) / 2 && Math.abs(a.labelY - b.labelY) < 38) {
        const [upper, lower] = a.labelY <= b.labelY ? [a, b] : [b, a];
        const shiftedUp = lower.labelY - 38;
        if (shiftedUp >= 28) {
          upper.labelY = Math.min(upper.labelY, shiftedUp);
        } else {
          lower.labelY = clamp(upper.labelY + 38, 28, worldH - 28);
        }
      }
    }
  }

  return { nebulae: laidNebulae, stars, worldW, worldH, hasHighDensity };
}

function estimateLabelWidth(text, fontSize = 11.5) {
  const est = [...String(text ?? '')].reduce((w, ch) => w + (ch.codePointAt(0) > 255 ? fontSize * 0.96 : fontSize * 0.58), 0);
  return Math.max(40, est + 10);
}

function boxesOverlap(a, b, pad = 2) {
  return a.minX - pad < b.maxX && a.maxX + pad > b.minX && a.minY - pad < b.maxY && a.maxY + pad > b.minY;
}

/**
 * Greedy Priority Label Placement & Collision Resolver.
 * Guarantees zero overlapping star titles across dense constellations (10-80+ lit stars)
 * by prioritizing hovered/focused/running stars, trying above then below slots, avoiding
 * neighboring star cores and the focused DAG zone, and suppressing colliding lower-priority
 * labels until hovered or zoomed closer.
 */
export function resolveStarLabels(stars, options = {}) {
  const {
    z = 1,
    camX = WORLD_W / 2,
    camY = WORLD_H / 2,
    worldW = WORLD_W,
    worldH = WORLD_H,
    focusedKey = null,
    hoveredKey = null,
    activeNebulaId = null,
    micro = false,
    highDensityIds = new Set(),
    dagBox = null,
    titleOf = (star) => shortChallengeTitle(star?.group?.challenge?.title || star?.group?.challenge?.id || '', 13),
    dimTitleOf = (star) => shortChallengeTitle(star?.group?.challenge?.title || star?.group?.challenge?.id || '', 8),
  } = options;

  const placed = new Map();
  const allStars = stars ?? [];
  const lit = allStars.filter((star) => !star.group?.unlit);
  const dim = allStars.filter((star) => star.group?.unlit);
  if (!lit.length && !dim.length) return placed;

  const hasAnyDense = highDensityIds.size > 0;
  const hw = worldW / Math.max(0.2, z) / 2 + 64;
  const hh = worldH / Math.max(0.2, z) / 2 + 48;
  const inView = (star) => Math.abs(star.x - camX) <= hw && Math.abs(star.y - camY) <= hh;

  const candidates = lit.filter((star) => {
    const isFocused = star.key === focusedKey;
    const isHovered = star.key === hoveredKey;
    if (isFocused || isHovered) return true;
    const denseStar = star.nebulae.some((id) => highDensityIds.has(id));
    if (denseStar) {
      if (z < 1.32) return false;
      return inView(star);
    }
    return !hasAnyDense || inView(star);
  });

  const rankOf = (star) => {
    if (star.key === hoveredKey) return 0;
    if (star.key === focusedKey) return 1;
    if (star.status === 'running') return 2;
    if (star.status === 'error' || star.status === 'attention') return 3;
    const denseStar = star.nebulae.some((id) => highDensityIds.has(id));
    if (!denseStar) return 4;
    if (activeNebulaId && star.nebulae.includes(activeNebulaId)) return 5;
    return 6;
  };

  candidates.sort((a, b) =>
    rankOf(a) - rankOf(b)
    || Math.hypot(a.x - camX, a.y - camY) - Math.hypot(b.x - camX, b.y - camY),
  );

  // Obstacles: placed labels + focused micro DAG box.
  const placedBoxes = dagBox ? [{ ...dagBox }] : [];
  const coreRadius = hasAnyDense ? 13 : 15;
  const labelH = 16;

  for (const star of candidates) {
    const denseStar = star.nebulae.some((id) => highDensityIds.has(id));
    const isFocused = star.key === focusedKey;
    const isHovered = star.key === hoveredKey;
    const mustShow = isFocused || isHovered;
    const text = titleOf(star, denseStar);
    const fontSize = denseStar ? 10.5 : 11.5;
    const w = estimateLabelWidth(text, fontSize);
    const aboveY = star.y - (denseStar ? 20 : 24);
    const belowY = star.y + (denseStar ? 24 : 28);
    const slots = micro && isFocused
      ? [{ y: aboveY, placement: 'above' }]
      : [{ y: aboveY, placement: 'above' }, { y: belowY, placement: 'below' }];

    let chosen = null;
    for (const slot of slots) {
      const box = {
        minX: star.x - w / 2,
        maxX: star.x + w / 2,
        minY: slot.y - labelH + 4,
        maxY: slot.y + 4,
      };
      const hitsLabel = placedBoxes.some((other) => boxesOverlap(box, other, 3));
      if (hitsLabel) continue;
      // Avoid painting a label directly on top of a neighboring lit star core.
      const hitsCore = lit.some((other) => other.key !== star.key && boxesOverlap(box, {
        minX: other.x - coreRadius, maxX: other.x + coreRadius,
        minY: other.y - coreRadius, maxY: other.y + coreRadius,
      }, 1));
      if (hitsCore && !mustShow) continue;
      chosen = { x: star.x, y: slot.y, placement: slot.placement, box, text, fontSize };
      break;
    }

    if (!chosen && mustShow) {
      // Shift vertically away from any already-placed higher-priority label (e.g. adjacent hovered star).
      let candidateY = aboveY;
      for (const offset of [0, -18, 18, -36]) {
        const y = aboveY + offset;
        const box = { minX: star.x - w / 2, maxX: star.x + w / 2, minY: y - labelH + 4, maxY: y + 4 };
        if (!placedBoxes.some((other) => boxesOverlap(box, other, 2))) {
          candidateY = y;
          chosen = { x: star.x, y: candidateY, placement: 'above', box, text, fontSize };
          break;
        }
      }
      if (!chosen && isFocused) {
        const box = { minX: star.x - w / 2, maxX: star.x + w / 2, minY: candidateY - labelH + 4, maxY: candidateY + 4 };
        chosen = { x: star.x, y: candidateY, placement: 'above', box, text, fontSize };
      }
    }
    if (chosen) {
      placedBoxes.push(chosen.box);
      placed.set(star.key, chosen);
    }
  }

  // Place eligible unlit dim-star labels only where they never collide with lit labels, cores, or sibling dim labels.
  if (!micro && dim.length) {
    const dimCandidates = dim.filter((star) => {
      if (star.key === hoveredKey || star.key === focusedKey) return true;
      const inActive = Boolean(activeNebulaId && star.nebulae.includes(activeNebulaId));
      return (z >= 1.34 || inActive) && inView(star);
    });
    dimCandidates.sort((a, b) => {
      const aP = a.key === hoveredKey ? 0 : a.key === focusedKey ? 1 : a.group?.bookmarked ? 2 : 3;
      const bP = b.key === hoveredKey ? 0 : b.key === focusedKey ? 1 : b.group?.bookmarked ? 2 : 3;
      return aP - bP || Math.hypot(a.x - camX, a.y - camY) - Math.hypot(b.x - camX, b.y - camY);
    });
    const dimFontSize = 9.5;
    const dimLabelH = 13;
    for (const star of dimCandidates) {
      const mustShow = star.key === hoveredKey || star.key === focusedKey;
      const text = dimTitleOf(star);
      const w = estimateLabelWidth(text, dimFontSize);
      const slots = [
        { y: star.y + 17, placement: 'below' },
        { y: star.y - 12, placement: 'above' },
      ];
      let chosen = null;
      for (const slot of slots) {
        const box = {
          minX: star.x - w / 2,
          maxX: star.x + w / 2,
          minY: slot.y - dimLabelH + 3,
          maxY: slot.y + 3,
        };
        if (placedBoxes.some((other) => boxesOverlap(box, other, 2))) continue;
        const hitsLitCore = lit.some((other) => boxesOverlap(box, {
          minX: other.x - coreRadius, maxX: other.x + coreRadius,
          minY: other.y - coreRadius, maxY: other.y + coreRadius,
        }, 1));
        if (hitsLitCore && !mustShow) continue;
        chosen = { x: star.x, y: slot.y, placement: slot.placement, box, text, fontSize: dimFontSize, unlit: true };
        break;
      }
      if (!chosen && mustShow) {
        const y = star.y + 17;
        const box = { minX: star.x - w / 2, maxX: star.x + w / 2, minY: y - dimLabelH + 3, maxY: y + 3 };
        chosen = { x: star.x, y, placement: 'below', box, text, fontSize: dimFontSize, unlit: true };
      }
      if (chosen) {
        placedBoxes.push(chosen.box);
        placed.set(star.key, chosen);
      }
    }
  }
  return placed;
}

export function workerCollaboration(row) {
  return {
    role: row.collaboration?.role ?? row.role,
    dependsOn: row.collaboration?.dependsOn ?? row.dependsOn,
    reviews: row.collaboration?.reviews ?? row.reviews,
  };
}

export function workerStageColumn(row) {
  const collab = workerCollaboration(row);
  if (['plan', 'baseline', 'planner', 'decompose'].includes(collab.role)) return 0;
  if (['reviewer', 'review'].includes(collab.role) || collab.reviews?.length) return 2;
  return 1;
}

export function workerDagRelations(rows) {
  const ids = new Set(rows.map((row) => row.childId));
  return rows.flatMap((row) => {
    const collab = workerCollaboration(row);
    const rawDeps = Array.isArray(collab.dependsOn) ? collab.dependsOn : [];
    const deps = [...new Set(rawDeps)]
      .filter((id) => id !== row.childId && ids.has(id))
      .map((id) => ({
        key: JSON.stringify(['depends', row.childId, id]),
        from: id,
        to: row.childId,
        owner: row.childId,
        kind: 'depends',
      }));
    const rawRevs = Array.isArray(collab.reviews) ? collab.reviews : [];
    const revs = rawRevs
      .map((review) => (typeof review === 'string' ? { childId: review } : review))
      .filter((review, index, list) => review && review.childId !== row.childId && ids.has(review.childId)
        && list.findIndex((item) => item?.childId === review.childId) === index)
      .map((review) => ({
        key: JSON.stringify(['reviews', row.childId, review.childId]),
        from: row.childId,
        to: review.childId,
        owner: row.childId,
        kind: 'reviews',
        verdict: review.verdict,
      }));
    return [...deps, ...revs];
  });
}

export function assignWorkerCodes(rows) {
  const delegated = [0, 0, 0];
  let standalone = 0;
  return rows.map((row) => {
    const col = workerStageColumn(row);
    const code = row.source === 'controller-direct'
      ? 'DIR'
      : row.source === 'standalone'
        ? `T${++standalone}`
        : `${['P', 'S', 'R'][col]}${++delegated[col]}`;
    return { row, col, code };
  });
}

/**
 * Zero-overlap single-focus DAG layout rendered directly beneath the focused
 * challenge star in a dedicated top-most SVG layer.
 */
export function layoutFocusedDag(star, rows) {
  const cardW = 124;
  const cardH = 38;
  if (!star || !rows?.length) return { nodes: [], edges: [], cardW, cardH };
  const colSpacing = cardW + 24;
  const rowSpacing = 48;

  const coded = assignWorkerCodes(rows);
  const byCol = new Map();
  for (const item of coded) {
    if (!byCol.has(item.col)) byCol.set(item.col, []);
    byCol.get(item.col).push(item);
  }
  const colsUsed = [...byCol.keys()].sort((a, b) => a - b);
  const midCol = (colsUsed[0] + colsUsed[colsUsed.length - 1]) / 2;
  const maxRowsInCol = Math.max(1, ...[...byCol.values()].map((list) => list.length));
  const verticalSpan = (maxRowsInCol - 1) * rowSpacing;
  const baseY = star.y + 78 + verticalSpan / 2;

  const nodes = [];
  for (const col of colsUsed) {
    const colItems = byCol.get(col);
    colItems.forEach((item, idx) => {
      const rowOffset = idx - (colItems.length - 1) / 2;
      nodes.push({
        ...item,
        nx: star.x + (col - midCol) * colSpacing,
        ny: baseY + rowOffset * rowSpacing,
      });
    });
  }

  const byId = new Map(nodes.map((node) => [node.row.childId, node]));
  const relations = workerDagRelations(rows);
  // Only depends_on edges establish downstream hierarchy; review edges should not hide a root solver's entry link.
  const incoming = new Set(relations.filter((edge) => edge.kind === 'depends').map((edge) => edge.to));
  const edges = [];

  const addEntryEdge = (node) => {
    const x1 = star.x;
    const y1 = star.y + 42;
    const x2 = node.nx;
    const y2 = node.ny - cardH / 2 - 2;
    const midY = (y1 + y2) / 2;
    edges.push({
      key: `entry:${star.key}:${node.row.childId}`,
      kind: 'entry',
      source: node.row.source,
      to: node.row.childId,
      owner: node.row.childId,
      running: node.row.state === 'running',
      d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    });
  };
  for (const node of nodes) {
    if (!incoming.has(node.row.childId)) addEntryEdge(node);
  }
  if (nodes.length && !edges.length) addEntryEdge(nodes[0]);

  for (const rel of relations) {
    const from = byId.get(rel.from);
    const to = byId.get(rel.to);
    if (!from || !to) continue;
    const ownerRow = byId.get(rel.owner)?.row;
    const running = ownerRow?.state === 'running';
    const sameCol = Math.abs(from.nx - to.nx) < 1;
    let d;
    let vx;
    let vy;
    if (sameCol) {
      const gutter = Math.min(from.nx, to.nx) - cardW / 2 - 20;
      const x1 = from.nx - cardW / 2 - 2;
      const y1 = from.ny;
      const x2 = to.nx - cardW / 2 - 3;
      const y2 = to.ny;
      d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${gutter.toFixed(1)} ${y1.toFixed(1)}, ${gutter.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      vx = gutter;
      vy = (y1 + y2) / 2;
    } else {
      const forward = from.nx < to.nx;
      const x1 = forward ? from.nx + cardW / 2 + 2 : from.nx - cardW / 2 - 2;
      const y1 = from.ny;
      const x2 = forward ? to.nx - cardW / 2 - 3 : to.nx + cardW / 2 + 3;
      const y2 = to.ny;
      const cx = (x1 + x2) / 2;
      const lift = rel.kind === 'reviews' && !forward && Math.abs(y1 - y2) < 4 ? 26 : 0;
      d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx.toFixed(1)} ${(y1 - lift).toFixed(1)}, ${cx.toFixed(1)} ${(y2 - lift).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      vx = cx;
      vy = (y1 + y2) / 2 - lift * 0.72;
    }
    edges.push({
      ...rel,
      running,
      d,
      vx,
      vy,
    });
  }

  return { nodes, edges, cardW, cardH };
}
