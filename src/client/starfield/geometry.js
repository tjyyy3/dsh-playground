export const WORLD_W = 1040;
export const WORLD_H = 660;
export const ZOOM_MIN = 0.6;
export const ZOOM_MIN_DENSE = 0.45;
export const ZOOM_MAX = 2.2;
const ZOOM_L1 = 0.90;
export const ZOOM_L2 = 1.35;
export const HIGH_DENSITY_THRESHOLD = 13;

export function semanticZoomLevel(zoom, hasHighDensity = false) {
  if (!hasHighDensity) return zoom >= 1.12 ? 2 : 0;
  if (zoom < ZOOM_L1) return 0;
  if (zoom < ZOOM_L2) return 1;
  return 2;
}

export function starfieldLabelAlphas(z, hasHighDensity) {
  // Keep the two fades on opposite sides of the period/challenge boundary.
  const dense = smoothstep(ZOOM_L2, 1.42, z);
  return {
    period: hasHighDensity && z >= ZOOM_L1 ? 1 - smoothstep(1.30, ZOOM_L2, z) : 0,
    track: hasHighDensity ? dense : 0,
    dense,
    sparse: smoothstep(ZOOM_L1, 1, z),
  };
}

export function fitCamera(count, worldW = WORLD_W, worldH = WORLD_H, hasHighDensity = false) {
  if (hasHighDensity) {
    const zoom = worldW > 1800 ? 0.88 : 0.72;
    return { x: worldW / 2, y: worldH / 2, zoom };
  }
  const zoom = count === 1 ? 1.4 : count === 2 || count === 3 ? 1.2 : worldW > WORLD_W ? 0.94 : 1;
  return { x: worldW / 2, y: worldH / 2, zoom };
}

export function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

export function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function hashString(str) {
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

export function buildOrganicNebulaHull(memberPoints, padding = 64, worldW = WORLD_W, worldH = WORLD_H) {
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

export function shortChallengeTitle(title, maxChars = 14) {
  const raw = String(title ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const chars = Array.from(raw);
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : raw;
}

export function estimateTextWidth(text, fontSize = 11.5) {
  return [...String(text ?? '')].reduce((w, ch) => w + (ch.codePointAt(0) > 255 ? fontSize * 0.96 : fontSize * 0.58), 0);
}

function estimateLabelWidth(text, fontSize = 11.5) {
  return Math.max(40, estimateTextWidth(text, fontSize) + 10);
}

function boxesOverlap(a, b, pad = 2) {
  return a.minX - pad < b.maxX && a.maxX + pad > b.minX && a.minY - pad < b.maxY && a.maxY + pad > b.minY;
}

function labelBox(x, y, width, ascent, descent) {
  return { minX: x - width / 2, maxX: x + width / 2, minY: y - ascent, maxY: y + descent };
}

function findSlotAbove(center, baseline, width, ascent, descent, placed, worldW) {
  const half = width / 2;
  const pad = 4;
  // Try the anchor and each neighboring edge. At each X, sweep upward
  // from the rim so an adjustment can never move text into the cluster.
  const columns = [clamp(center, half, worldW - half)];
  for (const box of placed) {
    const left = Math.floor(box.minX) - pad - half;
    const right = Math.ceil(box.maxX) + pad + half;
    if (left >= half) columns.push(left);
    if (right <= worldW - half) columns.push(right);
  }
  const blockers = [...placed].sort((a, b) => b.minY - a.minY);
  let best;
  for (const x of columns) {
    if (best && Math.abs(center - x) >= best.distance) continue;
    let y = baseline;
    let box = labelBox(x, y, width, ascent, descent);
    for (const other of blockers) {
      if (!boxesOverlap(box, other, pad)) continue;
      y = Math.floor(other.minY) - pad - descent;
      box = labelBox(x, y, width, ascent, descent);
    }
    // Prefer keeping the label centered, and exhaust in-canvas slots first.
    const distance = Math.hypot((center - x) * 1.5, baseline - y) + (box.minY < 0 ? worldW : 0);
    if (!best || distance < best.distance) best = { x, y, box, distance };
    if (distance === 0) break;
  }
  return best;
}

// Reserve pills in every layer. Periods and tracks can reuse each other's
// space, but both must leave room for running titles and star cores.
export function placeFixedLabels(nebulae, stars, { worldW, worldH, titleOf }) {
  const periodBoxes = stars.map((star) => {
    const radius = star.group.unlit ? 5 : 16;
    return labelBox(star.x, star.y, radius * 2, radius, radius);
  });
  const hasDense = nebulae.some((nb) => nb.highDensity);
  const overviewZoom = hasDense ? (worldW > 1800 ? 0.88 : 0.72) : 1;
  const pillScale = clamp((worldW / overviewZoom) / 1280, 1, 2);
  const pillAscent = Math.ceil(17 * pillScale);
  const pillDescent = Math.ceil(16 * pillScale);
  const pillStep = Math.ceil(38 * pillScale);
  for (const nb of [...nebulae].sort((a, b) => b.labelY - a.labelY)) {
    // Shared stars can stack several rows of pills against the top edge.
    // Only pills may move down when all the slots above are occupied.
    const scaledW = Math.ceil(nb.pillW * pillScale);
    const slotAt = (y) => findSlotAbove(nb.labelX, y, scaledW, pillAscent, pillDescent, periodBoxes, worldW);
    let pill = slotAt(nb.labelY);
    for (let y = nb.labelY + pillStep; pill.box.minY < 0 && y <= worldH - pillDescent; y += pillStep) {
      pill = slotAt(y);
    }
    periodBoxes.push(pill.box);
    nb.labelX = pill.x;
    nb.labelY = pill.y;
    nb.pill = pill.box;
  }
  if (!nebulae.some((nb) => nb.highDensity)) return;

  // Running titles persist across levels. Keep their overview slots clear
  // so a crowded row of periods cannot take their last available position.
  if (stars.some((star) => star.status === 'running')) {
    const running = resolveStarLabels(stars, {
      z: ZOOM_MIN_DENSE, camX: worldW / 2, camY: worldH / 2,
      highDensityIds: new Set(nebulae.filter((nb) => nb.highDensity).map((nb) => nb.id)),
      obstacles: nebulae.map((nb) => nb.pill),
      titleOf,
    });
    for (const label of running.values()) periodBoxes.push(label.box);
  }
  const trackBoxes = [...periodBoxes];
  for (const nb of nebulae) {
    for (const sc of nb.subClusters) {
      const width = Math.max(estimateLabelWidth(sc.calloutTitle, 12.5), estimateLabelWidth(sc.calloutMeta, 10));
      // Clear even the enlarged selection ring, including the second line's descent.
      const rim = sc.bounds.minY - 24;
      const bottom = 14 + 5;
      const callout = findSlotAbove(sc.x, rim - 6 - bottom, width, 15, bottom, periodBoxes, worldW);
      periodBoxes.push(callout.box);
      sc.calloutX = callout.x;
      sc.calloutY = callout.y;
      sc.callout = callout.box;
      if (!sc.multiTrack) continue;
      for (const tr of sc.tracks) {
        const caption = findSlotAbove(tr.captionX, tr.captionY, estimateLabelWidth(tr.captionText, 10), 12, 5, trackBoxes, worldW);
        trackBoxes.push(caption.box);
        tr.captionX = caption.x;
        tr.captionY = caption.y;
        tr.caption = caption.box;
      }
    }
  }
}

// Place priority titles first. Every candidate, including hover and focus
// fallbacks, must clear the same fixed text, star cores and earlier titles.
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
    highDensityIds = new Set(),
    obstacles = [],
    titleOf = (star, dense) => shortChallengeTitle(star?.group?.challenge?.title || star?.group?.challenge?.id || '', dense ? 10 : 13),
    dimTitleOf = (star) => shortChallengeTitle(star?.group?.challenge?.title || star?.group?.challenge?.id || '', 8),
    scoreOf,
  } = options;

  const placed = new Map();
  const hasAnyDense = highDensityIds.size > 0;
  const hw = worldW / Math.max(0.2, z) / 2 + 64;
  const hh = worldH / Math.max(0.2, z) / 2 + 48;
  const inView = (star) => Math.abs(star.x - camX) <= hw && Math.abs(star.y - camY) <= hh;
  const rankOf = (star, dense, selected) => {
    if (star.key === hoveredKey) return 0;
    if (star.key === focusedKey) return 1;
    if (star.status === 'running') return 2;
    if (star.group?.unlit) return star.group.bookmarked ? 7 : 8;
    if (star.status === 'error' || star.status === 'attention') return 3;
    if (!dense) return 4;
    return selected ? 5 : 6;
  };

  const candidates = [];
  const cores = [];
  for (const star of stars ?? []) {
    const unlit = Boolean(star.group?.unlit);
    const radius = unlit ? 5 : hasAnyDense ? 13 : 15;
    cores.push(labelBox(star.x, star.y, 2 * radius, radius, radius));
    const dense = star.nebulae.some((id) => highDensityIds.has(id));
    const selected = Boolean(activeNebulaId && star.nebulae.includes(activeNebulaId));
    const rank = rankOf(star, dense, selected);
    if (rank > 2) {
      if (z < ZOOM_L1 || (z < ZOOM_L2 && (dense || (unlit && !selected)))) continue;
      if ((hasAnyDense || unlit) && !inView(star)) continue;
    }
    candidates.push({ star, rank, dense, unlit, selected });
  }
  candidates.sort((a, b) => a.rank - b.rank
    || Math.hypot(a.star.x - camX, a.star.y - camY) - Math.hypot(b.star.x - camX, b.star.y - camY));

  const placedBoxes = [...obstacles];
  const clear = (box) => !placedBoxes.some((other) => boxesOverlap(box, other, 3))
    && !cores.some((core) => boxesOverlap(box, core, 1));

  for (const { star, rank, dense, unlit, selected } of candidates) {
    const text = unlit ? dimTitleOf(star) : titleOf(star, dense);
    const fontSize = unlit ? 9.5 : dense ? 10.5 : 11.5;
    const width = estimateLabelWidth(text, fontSize);
    const ascent = unlit ? 10 : 12;
    const descent = unlit ? 3 : 4;
    const gap = unlit ? 8 : rank <= 1 ? 24 : dense ? 16 : 20;
    const above = { x: star.x, y: star.y - gap - descent, placement: 'above' };
    const below = { x: star.x, y: star.y + gap + ascent, placement: 'below' };
    const slots = unlit ? [below, above] : [above, below];
    slots.push(
      { x: star.x + gap + width / 2, y: star.y + 4, placement: 'right' },
      { x: star.x - gap - width / 2, y: star.y + 4, placement: 'left' },
    );
    if (rank <= 2) {
      for (const offset of [20, 40, 60]) {
        slots.push(
          { ...above, y: above.y - offset }, { ...below, y: below.y + offset },
          { ...above, x: star.x - offset }, { ...above, x: star.x + offset },
          { ...below, x: star.x - offset }, { ...below, x: star.x + offset },
        );
      }
    }
    for (const slot of slots) {
      const box = labelBox(slot.x, slot.y, width, ascent, descent);
      if (!clear(box)) continue;
      placedBoxes.push(box);
      placed.set(star.key, { ...slot, box, text, fontSize, unlit, emphasized: rank <= 2 || (selected && !dense) });
      break;
    }
  }

  // A score is optional and must never displace a challenge title.
  if (scoreOf) {
    for (const { star } of candidates) {
      const label = placed.get(star.key);
      if (!label || label.unlit) continue;
      const text = scoreOf(star);
      if (!text) continue;
      const y = label.placement === 'below' ? label.box.maxY + 14 : star.y + 29;
      const box = labelBox(star.x, y, estimateLabelWidth(text, 9.5), 10, 4);
      if (!clear(box)) continue;
      placedBoxes.push(box);
      label.score = { text, y, box };
    }
  }
  return placed;
}
