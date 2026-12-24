import { COMPETITIONS } from '../../../lib/competitions.js';
import { webRootOf } from '../shared/web-address.js';
import { constellationGeometry } from './constellation.js';
import { HIGH_DENSITY_THRESHOLD, WORLD_H, WORLD_W } from './geometry.js';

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

export function nebulaCentersForCount(nebulae, worldW = WORLD_W, worldH = WORLD_H) {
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
