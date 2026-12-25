import { COMPETITIONS } from '../../../lib/competitions.js';
import { webRootOf } from '../shared/web-address.js';
import { constellationGeometry } from './constellation.js';
import { HIGH_DENSITY_THRESHOLD, WORLD_H, WORLD_W, clamp } from './geometry.js';

export const OTHER_NEBULA_ID = 'other';
const OTHER_NEBULA_LABEL = Object.freeze(['其他赛题星域', 'Other challenges']);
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

export function builtInPeriodsForCompetition(id) {
  return BUILT_IN_PERIODS_BY_COMP.get(id) ?? [];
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

export function estimateNebulaFootprint(nb, { count = 1, hasHighDensity = false } = {}) {
  const memberCount = nb?.memberKeys?.length ?? nb?.litCount ?? 1;
  const litCount = nb?.litCount ?? memberCount;
  const pillHalf = Number.isFinite(nb?.pillW) ? nb.pillW / 2 + 10 : 112;

  if (nb?.highDensity) {
    const subClusters = Array.isArray(nb.subClusters) ? nb.subClusters : [];
    const scCount = subClusters.length;
    const orbitRx = scCount > 1 ? clamp(165 + litCount * 3.1, 175, 340) : 0;
    const orbitRy = scCount > 1 ? clamp(128 + litCount * 2.2, 136, 255) : 0;
    let maxScX = 0;
    let maxScY = 0;
    if (scCount > 0) {
      for (const sc of subClusters) {
        const tracks = Array.isArray(sc.tracks) ? sc.tracks : [];
        const trCount = tracks.length;
        const trOrbit = sc.multiTrack ? (trCount <= 2 ? 78 : trCount === 3 ? 98 : 114) : 0;
        const maxTrRadius = tracks.reduce((best, tr) => {
          const n = tr.memberKeys?.length ?? 0;
          const r = sc.multiTrack ? 52 : (n >= 8 ? 82 : n >= 5 ? 70 : 56);
          return Math.max(best, r);
        }, 56);
        maxScX = Math.max(maxScX, trOrbit + maxTrRadius);
        maxScY = Math.max(maxScY, trOrbit * 0.82 + maxTrRadius);
      }
    } else {
      maxScX = litCount >= 30 ? 150 : 100;
      maxScY = litCount >= 30 ? 132 : 90;
    }
    const rx = Math.round(Math.max(pillHalf, orbitRx + maxScX + 88));
    const ry = Math.round(orbitRy + maxScY + 96);
    return { rx, ry, r: Math.hypot(rx, ry) };
  }

  if (memberCount <= 1) {
    const rx = Math.round(Math.max(106, pillHalf));
    const ry = 106;
    return { rx, ry, r: Math.hypot(rx, ry) };
  }

  const scale = count === 1 ? 24 : count <= 3 ? 16 : 12;
  const pts = nb?.shape?.points;
  let spreadX = 0;
  let spreadY = 0;
  if (Array.isArray(pts) && pts.length) {
    for (const [px, py] of pts) {
      spreadX = Math.max(spreadX, Math.abs(px) * scale);
      spreadY = Math.max(spreadY, Math.abs(py) * scale);
    }
  }
  const hasCuratedUnlit = (nb?.curatedDimCount ?? 0) > 0;
  const spacingEst = hasCuratedUnlit ? Math.max(hasHighDensity ? 64 : 78, 64) : (hasHighDensity ? 54 : 76);
  const packedR = Math.sqrt(memberCount) * spacingEst * 0.62;
  const starExtentX = Math.max(spreadX, packedR);
  const starExtentY = Math.max(spreadY, packedR * 0.9);
  const rx = Math.round(Math.max(126, pillHalf, starExtentX + 86));
  const ry = Math.round(Math.max(118, starExtentY + 90));
  return { rx, ry, r: Math.hypot(rx, ry) };
}

function buildPlacementClusters(nebulae, hasHighDensity) {
  const count = nebulae.length;
  const bySignature = new Map();
  const clusters = [];
  for (let i = 0; i < count; i++) {
    const nb = nebulae[i];
    const keys = Array.isArray(nb.memberKeys) ? nb.memberKeys : [];
    const sig = keys.length ? JSON.stringify([...keys].sort()) : `__solo__${i}`;
    let cluster = bySignature.get(sig);
    if (!cluster) {
      cluster = {
        id: nb.id,
        nebulae: [],
        memberSet: new Set(keys),
        highDensity: false,
        isOther: Boolean(nb.isOther),
        rx: 0,
        ry: 0,
        x: 0,
        y: 0,
      };
      bySignature.set(sig, cluster);
      clusters.push(cluster);
    }
    const fp = estimateNebulaFootprint(nb, { count, hasHighDensity });
    cluster.nebulae.push(nb);
    cluster.highDensity = cluster.highDensity || Boolean(nb.highDensity);
    cluster.isOther = cluster.isOther && Boolean(nb.isOther);
    cluster.rx = Math.max(cluster.rx, fp.rx);
    cluster.ry = Math.max(cluster.ry, fp.ry);
  }
  for (const cluster of clusters) {
    if (cluster.nebulae.length > 1) {
      cluster.rx += 40;
      cluster.ry += 40 + Math.min(96, (cluster.nebulae.length - 1) * 18);
    }
  }
  return clusters;
}

function clustersShareStar(a, b) {
  if (!a.memberSet.size || !b.memberSet.size) return false;
  const [small, large] = a.memberSet.size <= b.memberSet.size ? [a.memberSet, b.memberSet] : [b.memberSet, a.memberSet];
  for (const key of small) {
    if (large.has(key)) return true;
  }
  return false;
}

export function planNebulaLayout(nebulae, baseW = WORLD_W, baseH = WORLD_H, { allowExpand = true } = {}) {
  const count = nebulae.length;
  const sx = baseW / WORLD_W;
  const sy = baseH / WORLD_H;
  const centers = new Map();
  if (count === 0) return { centers, worldW: baseW, worldH: baseH };

  const hasHighDensity = nebulae.some((nb) => nb.highDensity);
  if (count === 1) {
    const fp = estimateNebulaFootprint(nebulae[0], { count: 1, hasHighDensity });
    const worldW = allowExpand ? Math.max(baseW, fp.rx * 2 + 120) : baseW;
    const worldH = allowExpand ? Math.max(baseH, fp.ry * 2 + 120) : baseH;
    centers.set(nebulae[0].id, { x: worldW / 2, y: worldH / 2 + 8 * (worldH / WORLD_H) });
    return { centers, worldW, worldH };
  }

  const clusters = buildPlacementClusters(nebulae, hasHighDensity);
  if (clusters.length === 1) {
    const pt = { x: baseW / 2, y: baseH / 2 + 8 * sy };
    for (const nb of nebulae) centers.set(nb.id, { ...pt });
    return { centers, worldW: baseW, worldH: baseH };
  }

  const gCount = clusters.length;
  const gap = hasHighDensity ? 72 : 52;

  // 1. Radius-aware initial seed placement around origin (0, 0).
  if (gCount === 2 && !hasHighDensity) {
    const shared = clustersShareStar(clusters[0], clusters[1]);
    const halfSep = shared ? 195 * sx : Math.max(195 * sx, (clusters[0].rx + clusters[1].rx + gap) / 2);
    clusters[0].x = -halfSep;
    clusters[0].y = 0;
    clusters[1].x = halfSep;
    clusters[1].y = 0;
  } else if (clusters[0].highDensity) {
    const primary = clusters[0];
    primary.x = 0;
    primary.y = 0;
    const satellites = clusters.slice(1);
    if (satellites.length === 1) {
      satellites[0].x = primary.rx + satellites[0].rx + gap;
      satellites[0].y = 0;
    } else if (satellites.length === 2) {
      const a0 = -Math.PI * 0.22;
      const a1 = Math.PI * 0.22;
      satellites[0].x = Math.cos(a0) * (primary.rx + satellites[0].rx + gap * 1.15);
      satellites[0].y = Math.sin(a0) * (primary.ry + satellites[0].ry + gap * 1.15);
      satellites[1].x = Math.cos(a1) * (primary.rx + satellites[1].rx + gap * 1.15);
      satellites[1].y = Math.sin(a1) * (primary.ry + satellites[1].ry + gap * 1.15);
    } else {
      const weights = satellites.map((c) => Math.max(c.rx, c.ry) + gap * 0.6);
      const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
      let angleCursor = -Math.PI * 0.14;
      satellites.forEach((sat, idx) => {
        const span = (weights[idx] / totalWeight) * Math.PI * 2;
        const angle = angleCursor + span * 0.5;
        angleCursor += span;
        const orbX = primary.rx + sat.rx + gap * 1.25;
        const orbY = primary.ry + sat.ry + gap * 1.25;
        sat.x = Math.cos(angle) * orbX;
        sat.y = Math.sin(angle) * orbY;
      });
    }
  } else if (gCount === 3) {
    const sepX = Math.max(205 * sx, (clusters[0].rx + clusters[1].rx + gap) / 2);
    const sepY = Math.max(105 * sy, (Math.max(clusters[0].ry, clusters[1].ry) + clusters[2].ry + gap) * 0.55);
    clusters[0].x = -sepX;
    clusters[0].y = -sepY * 0.55;
    clusters[1].x = sepX;
    clusters[1].y = -sepY * 0.55;
    clusters[2].x = clusters[2].nebulae[0]?.memberKeys?.length === 1 ? sepX * 0.65 : 0;
    clusters[2].y = sepY;
  } else if (gCount === 4 && clusters[3].isOther) {
    const sepX = Math.max(205 * sx, (clusters[0].rx + clusters[1].rx + gap) / 2);
    const sepY = Math.max(125 * sy, (Math.max(clusters[0].ry, clusters[1].ry) + Math.max(clusters[2].ry, clusters[3].ry) + gap) / 2);
    clusters[0].x = -sepX;
    clusters[0].y = -sepY * 0.5;
    clusters[1].x = sepX;
    clusters[1].y = -sepY * 0.5;
    clusters[2].x = clusters[2].nebulae[0]?.memberKeys?.length === 1 ? -sepX * 0.78 : -sepX * 0.2;
    clusters[2].y = sepY * 0.65;
    clusters[3].x = sepX * 1.25;
    clusters[3].y = sepY * 0.75;
  } else {
    const weights = clusters.map((c) => Math.max(c.rx, c.ry) + gap * 0.6);
    const perimeter = weights.reduce((sum, w) => sum + w * 2, 0);
    const rx = Math.max(290 * sx, (perimeter / (Math.PI * 2)) * 1.18);
    const ry = Math.max(168 * sy, rx * 0.64);
    const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
    let angleCursor = -Math.PI * 0.72;
    clusters.forEach((c, idx) => {
      const span = (weights[idx] / totalWeight) * Math.PI * 2;
      const angle = angleCursor + span * 0.5;
      angleCursor += span;
      c.x = Math.cos(angle) * rx;
      c.y = Math.sin(angle) * ry;
    });
  }

  // 2. Deterministic AABB-aware center-repulsion relaxation for disjoint competitions.
  const pairShared = Array.from({ length: gCount }, (_, i) =>
    Array.from({ length: gCount }, (_, j) => i !== j && clustersShareStar(clusters[i], clusters[j])),
  );
  const invMass = clusters.map((c) => 1 / Math.max(1, c.rx * c.ry));
  for (let iter = 0; iter < 96; iter++) {
    let moved = false;
    for (let i = 0; i < gCount; i++) {
      for (let j = i + 1; j < gCount; j++) {
        const a = clusters[i];
        const b = clusters[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const wSum = invMass[i] + invMass[j];
        const wi = invMass[i] / wSum;
        const wj = invMass[j] / wSum;

        if (pairShared[i][j]) {
          const dist = Math.hypot(dx, dy);
          const minSharedDist = (a.highDensity || b.highDensity)
            ? Math.max(160, Math.abs(a.rx - b.rx) * 0.72)
            : 120;
          if (dist < minSharedDist) {
            const angle = dist > 0.01 ? Math.atan2(dy, dx) : (i * 2.39996 + j * 1.1);
            const push = (minSharedDist - dist) * 0.5;
            const ux = Math.cos(angle);
            const uy = Math.sin(angle);
            a.x -= ux * push * wi;
            a.y -= uy * push * wi;
            b.x += ux * push * wj;
            b.y += uy * push * wj;
            moved = true;
          }
          continue;
        }

        const reqX = a.rx + b.rx + gap;
        const reqY = a.ry + b.ry + gap;
        const overlapX = reqX - Math.abs(dx);
        const overlapY = reqY - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
            const angle = i * 2.39996 + j * 1.1;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
          }
          if (overlapX / reqX <= overlapY / reqY) {
            const step = overlapX * 0.64 * (dx >= 0 ? 1 : -1);
            a.x -= step * wi;
            b.x += step * wj;
          } else {
            const step = overlapY * 0.64 * (dy >= 0 ? 1 : -1);
            a.y -= step * wi;
            b.y += step * wj;
          }
          moved = true;
        }
      }
    }
    if (iter < 28) {
      for (const c of clusters) {
        c.x *= 0.994;
        c.y *= 0.994;
      }
    } else if (!moved) {
      break;
    }
  }

  // 3. Size world generously around all relaxed footprints and re-center cleanly.
  const minX = Math.min(...clusters.map((c) => c.x - c.rx));
  const maxX = Math.max(...clusters.map((c) => c.x + c.rx));
  const minY = Math.min(...clusters.map((c) => c.y - c.ry));
  const maxY = Math.max(...clusters.map((c) => c.y + c.ry));
  const padX = hasHighDensity ? 56 : 44;
  const padY = hasHighDensity ? 56 : 44;
  const spanW = Math.ceil(maxX - minX + padX * 2);
  const spanH = Math.ceil(maxY - minY + padY * 2);

  let worldW = baseW;
  let worldH = baseH;
  if (allowExpand) {
    worldW = Math.max(baseW, spanW);
    worldH = Math.max(baseH, spanH);
    if (worldW > baseW || worldH > baseH) {
      worldW = Math.max(worldW, Math.round(worldH * 1.38));
      worldH = Math.max(worldH, Math.round(worldW * 0.56));
    }
  }

  const shiftX = worldW / 2 - (minX + maxX) / 2;
  const shiftY = worldH / 2 - (minY + maxY) / 2;
  for (const cluster of clusters) {
    const cx = allowExpand ? cluster.x + shiftX : clamp(cluster.x + shiftX, Math.min(worldW / 2, padX + cluster.rx), Math.max(worldW / 2, worldW - padX - cluster.rx));
    const cy = allowExpand ? cluster.y + shiftY : clamp(cluster.y + shiftY, Math.min(worldH / 2, padY + cluster.ry), Math.max(worldH / 2, worldH - padY - cluster.ry));
    for (const nb of cluster.nebulae) {
      centers.set(nb.id, { x: cx, y: cy });
    }
  }
  return { centers, worldW, worldH };
}

export function nebulaCentersForCount(nebulae, worldW = WORLD_W, worldH = WORLD_H) {
  return planNebulaLayout(nebulae, worldW, worldH, { allowExpand: false }).centers;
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

export function addCatalogStars(list, nebulaMap, groupSeries, catalogs, bookmarks = [], rawCatalogs = null, liveMemberships = null, liveIndex = null) {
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
