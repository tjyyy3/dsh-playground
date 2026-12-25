import {
  WORLD_H,
  WORLD_W,
  ZOOM_L2,
  buildOrganicNebulaHull,
  clamp,
  hashString,
  placeFixedLabels,
} from './geometry.js';
import {
  buildHighDensitySubClusters,
  buildNebulaConnections,
  constellationGeometry,
} from './constellation.js';
import {
  NEBULA_PALETTE,
  OTHER_NEBULA_COLOR,
  OTHER_NEBULA_ID,
  addCatalogStars,
  buildLiveChallengeSeriesIndex,
  builtInPeriodsForCompetition,
  planNebulaLayout,
  resolveChallengeSeries,
  starStatusOf,
} from './domains.js';

export {
  HIGH_DENSITY_THRESHOLD,
  WORLD_H,
  WORLD_W,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_MIN_DENSE,
  clamp,
  estimateTextWidth,
  fitCamera,
  resolveStarLabels,
  semanticZoomLevel,
  shortChallengeTitle,
  smoothstep,
} from './geometry.js';
export {
  atlasCompetitionIds,
  buildLiveChallengeSeriesIndex,
  mergeStarfieldChallenges,
  resolveChallengeSeries,
  starStatusOf,
} from './domains.js';

export function computeStarfieldLayout(groups, options = {}) {
  const {
    measurePill = () => ({ pillW: 320 }),
    localize = (zh) => zh,
    titleOf,
    unlitByCompetition,
    showUnlit = true,
    bookmarks = [],
    liveMemberships = null,
  } = typeof options === 'function' ? { measurePill: options } : options;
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
  const baseWorldW = hasHighDensity ? Math.min(2200, Math.round(1560 + grow * 8)) : WORLD_W;
  const baseWorldH = hasHighDensity ? Math.min(1320, Math.round(940 + grow * 5)) : WORLD_H;

  // Build hierarchical period/track sub-clusters and measure pills before placing nebulae
  // so radius-aware spacing accounts for every mega-nebula's real sub-cluster & pill footprint.
  const starMetaByKey = new Map();
  const pillMetricsById = new Map();
  for (const nb of nebulae) {
    const pillMetrics = measurePill({
      ...nb,
      members: nb.memberKeys.map((k) => ({ group: groupByKey.get(k) })).filter((m) => m.group),
    });
    pillMetricsById.set(nb.id, pillMetrics);
    if (Number.isFinite(pillMetrics?.pillW)) nb.pillW = pillMetrics.pillW;
    if (!nb.highDensity) {
      nb.subClusters = [];
      continue;
    }
    const { subClusters, starMetaByKey: metaMap } = buildHighDensitySubClusters(
      nb,
      groupByKey,
      nb.membership,
      builtInPeriodsForCompetition(nb.id),
    );
    nb.subClusters = subClusters;
    for (const [k, v] of metaMap) {
      if (!starMetaByKey.has(k)) starMetaByKey.set(k, v);
    }
  }

  const { centers, worldW, worldH } = planNebulaLayout(nebulae, baseWorldW, baseWorldH);
  const globalCenter = {
    x: [...centers.values()].reduce((sum, pt) => sum + pt.x, 0) / centers.size,
    y: [...centers.values()].reduce((sum, pt) => sum + pt.y, 0) / centers.size,
  };

  // Position sub-cluster & track star anchors around each high-density nebula's relaxed center.
  const denseStarAnchors = new Map();
  for (const nb of nebulae) {
    if (!nb.highDensity) continue;
    const nbCenter = centers.get(nb.id) ?? globalCenter;
    const subClusters = nb.subClusters;
    const scCount = subClusters.length;
    const orbitRx = clamp(165 + nb.litCount * 3.1, 175, Math.min(340, worldW * 0.24));
    const orbitRy = clamp(128 + nb.litCount * 2.2, 136, Math.min(255, worldH * 0.27));
    const putLastCenter = scCount >= 5;
    const ringCount = putLastCenter ? scCount - 1 : scCount;

    subClusters.forEach((sc, idx) => {
      let sx = nbCenter.x;
      let sy = nbCenter.y;
      if (putLastCenter && idx === scCount - 1) {
        sx = nbCenter.x - 8;
        sy = nbCenter.y - 6;
      } else if (ringCount > 1) {
        const angle = -Math.PI * 0.78 + (idx / ringCount) * Math.PI * 2;
        sx = nbCenter.x + Math.cos(angle) * orbitRx;
        sy = nbCenter.y + Math.sin(angle) * orbitRy;
      }
      sc.anchorX = clamp(sx, 140, worldW - 140);
      sc.anchorY = clamp(sy, 150, worldH - 130);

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
      ...(meta ?? {}),
      targetX: worldW / 2,
      targetY: worldH / 2,
      x: worldW / 2,
      y: worldH / 2,
    };
  });

  const bucketSizes = new Map();
  const overlappingNebulaIds = new Set();
  for (const star of stars) {
    bucketSizes.set(star.bucketKey, (bucketSizes.get(star.bucketKey) ?? 0) + 1);
    if (star.nebulae.length > 1) {
      for (const nid of star.nebulae) overlappingNebulaIds.add(nid);
    }
  }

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

    if (!isMulti && nebulae.length > 1 && overlappingNebulaIds.has(star.nebulae[0])) {
      // Gently bias pure single-series challenges outward into their nebula's own lobe
      // when that nebula shares cross-competition stars with a neighbor.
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
    // Keep solitary competition titles above the star for clean visual balance.
    const placeBottom = !shared && !nb.highDensity && nb.shape.tier !== 1 && members.length > 1 && nebulae.length >= 3 && hull.cy > worldH * 0.60;
    const labelX = clamp(hull.cx, 166, worldW - 166);
    const labelY = clamp(placeBottom ? hull.bounds.maxY + 2 : hull.bounds.minY - 2, 34, worldH - 26);
    const { threads, subClusters, subClusterWeb } = buildNebulaConnections(nb, members, starByKey, localize);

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
      ...pillMetricsById.get(nb.id),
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
      const halfView = worldW / ZOOM_L2 / 2 - 6;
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

  // Leave room for lit titles before fixing the global label positions.
  for (const nb of laidNebulae) {
    const placeBottom = nb.labelY > nb.cy;
    for (const star of lit) {
      if (Math.abs(nb.labelX - star.x) < nb.pillW / 2 + 64 && Math.abs(nb.labelY - (star.y - 35)) < 24) {
        nb.labelY = placeBottom
          ? clamp(Math.max(nb.labelY, star.y + 46), 28, worldH - 28)
          : clamp(Math.min(nb.labelY, star.y - 62), 28, worldH - 28);
      }
    }
  }
  placeFixedLabels(laidNebulae, stars, { worldW, worldH, titleOf });

  return { nebulae: laidNebulae, stars, worldW, worldH, hasHighDensity };
}
