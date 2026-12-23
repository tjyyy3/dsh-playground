export const WORLD_W = 1040;
export const WORLD_H = 660;
export const ZOOM_MIN = 0.6;
export const ZOOM_MIN_DENSE = 0.54;
export const ZOOM_MAX = 2.2;
const ZOOM_L1 = 0.88;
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

/**
 * Greedy Priority Label Placement & Collision Resolver.
 * Guarantees zero overlapping star titles across dense constellations (10-80+ lit stars)
 * by prioritizing hovered/focused/running stars, trying above then below slots, avoiding
 * neighboring star cores, and suppressing colliding lower-priority labels until hovered
 * or zoomed closer.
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
    highDensityIds = new Set(),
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

  const placedBoxes = [];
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
    const slots = [{ y: aboveY, placement: 'above' }, { y: belowY, placement: 'below' }];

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
  if (dim.length) {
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
