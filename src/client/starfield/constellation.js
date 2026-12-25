import { HIGH_DENSITY_THRESHOLD, hashString } from './geometry.js';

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

export function constellationGeometry(id, total, count) {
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

/**
 * Prim's Euclidean Minimum Spanning Tree over final star coordinates.
 * Guarantees a connected, non-crossing constellation skeleton for large (>=13) nebulae.
 */
function mstThreads(prefix, members) {
  if (!Array.isArray(members) || members.length < 2) return [];
  const n = members.length;
  const inTree = new Uint8Array(n);
  inTree[0] = 1;
  const edges = [];
  for (let step = 1; step < n; step++) {
    let bestA = -1;
    let bestB = -1;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i]) continue;
      for (let j = 0; j < n; j++) {
        if (inTree[j]) continue;
        const d = Math.hypot(members[i].x - members[j].x, members[i].y - members[j].y);
        if (d < bestDist) {
          bestDist = d;
          bestA = i;
          bestB = j;
        }
      }
    }
    if (bestB === -1) break;
    inTree[bestB] = 1;
    edges.push({
      key: `${prefix}:mst:${step - 1}`,
      x1: members[bestA].x,
      y1: members[bestA].y,
      x2: members[bestB].x,
      y2: members[bestB].y,
    });
  }
  return edges;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export function periodLabelPair(period) {
  const zh = period?.labelZh || String(period?.slug || '');
  const en = period?.labelEn
    || (/^\d+$/.test(String(period?.slug || '')) ? `Period ${period.slug}` : period?.slug || zh);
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

export function buildHighDensitySubClusters(nb, groupByKey, membership, fallbackPeriods = []) {
  const litKeys = nb.memberKeys.filter((k) => !groupByKey.get(k)?.unlit);
  const periods = Array.isArray(membership?.periods) && membership.periods.length
    ? membership.periods
    : fallbackPeriods;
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

export function buildNebulaConnections(nb, members, starByKey, localize) {
  let threads = nb.shape.tier === 4
    ? mstThreads(nb.id, members)
    : nb.shape.edges.map(([a, b], i) => ({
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
      const tracks = sc.tracks.map((tr) => {
        const trStars = tr.memberKeys.map((k) => starByKey.get(k)).filter(Boolean);
        const trXs = trStars.map((s) => s.x);
        const trYs = trStars.map((s) => s.y);
        const trMinY = Math.min(...trYs);
        const cx = trXs.reduce((sum, v) => sum + v, 0) / trStars.length;
        const cy = trYs.reduce((sum, v) => sum + v, 0) / trStars.length;
        const edges = trStars.length >= HIGH_DENSITY_THRESHOLD
          ? mstThreads(`${sc.id}:${tr.key}`, trStars)
          : (tr.shape?.edges ?? []).flatMap(([a, b], i) => {
              const sa = trStars[a];
              const sb = trStars[b];
              return sa && sb ? [{ key: `${sc.id}:${tr.key}:${i}`, x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y }] : [];
            });
        return {
          ...tr,
          stars: trStars,
          cx,
          cy,
          captionText: `${localize(...tr.labelPair)} · ${trStars.length}`,
          captionX: cx,
          captionY: trMinY - 22,
          edges,
        };
      });
      const metaPair = sc.multiTrack
        ? [`${sc.litCount}/${sc.total} 题 · ${sc.tracks.length} 赛道`, `${sc.litCount}/${sc.total} · ${sc.tracks.length} tracks`]
        : [`${sc.litCount}/${sc.total} 题`, `${sc.litCount}/${sc.total}`];
      return {
        ...sc,
        stars: scStars,
        runningCount: scStars.filter((s) => s.status === 'running').length,
        x,
        y,
        bounds: { minX, maxX, minY, maxY },
        calloutTitle: localize(...sc.labelPair),
        calloutMeta: localize(...metaPair),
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
  return { threads, subClusters, subClusterWeb };
}
