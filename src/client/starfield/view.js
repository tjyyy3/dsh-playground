import * as React from 'react';
import {
  attemptScore,
  compareAttemptRevisions,
  keepsWorkerProgress,
  scoreDimensions,
  supersedesTransientLateZero,
} from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { useBookmarks } from '../shared/bookmarks.js';
import { buildScoreHistoryFromAttempts } from '../shared/score-history.js';
import { ShareCardModal } from '../shared/share-modal.js';
import { webRootOf } from '../shared/web-address.js';
import { ChallengeDetailDrawer } from '../catalog/detail.js';
import { buildScorecardShareModalProps } from '../tasks/scorecard-share.js';
import {
  HIGH_DENSITY_THRESHOLD,
  WORLD_H,
  WORLD_W,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_MIN_DENSE,
  atlasCompetitionIds,
  buildLiveChallengeSeriesIndex,
  clamp,
  computeStarfieldLayout,
  estimateTextWidth,
  fitCamera,
  mergeStarfieldChallenges,
  resolveChallengeSeries,
  resolveStarLabels,
  semanticZoomLevel,
  shortChallengeTitle,
  smoothstep,
} from './layout.js';
import { starfieldLabelAlphas } from './geometry.js';
import { periodLabelPair } from './constellation.js';
import { builtInPeriodsForCompetition } from './domains.js';
import { challengeDisplayTitle, formatScore, nebulaDisplayName, starSearchText } from './format.js';
import { attemptTimestampMs, scoreProgressOf } from './progress-frontier.js';
import { StarfieldInspectorRail } from './rail.js';
import { starfieldCss } from './styles.js';

const SCHEDULES_STORAGE_KEY = 'playground.starfield.schedules.v1';
const CATALOGS_STORAGE_KEY = 'playground.starfield.catalogs.v1';
const RAIL_WIDTH_STORAGE_KEY = 'playground.starfield.railWidth.v1';
const RAIL_WIDTH_DEFAULT = 340;
const RAIL_WIDTH_MIN = 260;
const RAIL_WIDTH_MAX = 580;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const accountEvidenceMemory = new Map();
const rejectedAccountAuth = new Map();
function saveAccountEvidenceMemory(authScope, items, savedAt = Date.now(), { partial = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  accountEvidenceMemory.delete(authScope);
  accountEvidenceMemory.set(authScope, {
    items: list.slice(0, ACCOUNT_EVIDENCE_MAX_ITEMS),
    savedAt,
    partial: Boolean(partial || list.length > ACCOUNT_EVIDENCE_MAX_ITEMS),
  });
  while (accountEvidenceMemory.size > 8) {
    accountEvidenceMemory.delete(accountEvidenceMemory.keys().next().value);
  }
}

function markAccountAuthRejected(authScope, authRevision, code) {
  rejectedAccountAuth.delete(authScope);
  rejectedAccountAuth.set(authScope, { authRevision, code });
  while (rejectedAccountAuth.size > 8) {
    rejectedAccountAuth.delete(rejectedAccountAuth.keys().next().value);
  }
}

function clearAccountEvidenceCache(authScope) {
  try {
    const parsed = readStorageJson(ACCOUNT_EVIDENCE_STORAGE_KEY);
    if (parsed?.authScope === authScope) {
      const storage = globalThis.window?.localStorage;
      if (typeof storage?.removeItem === 'function') storage.removeItem(ACCOUNT_EVIDENCE_STORAGE_KEY);
      else writeStorageJson(ACCOUNT_EVIDENCE_STORAGE_KEY, null);
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function readStorageJson(key) {
  try {
    const raw = globalThis.window?.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorageJson(key, value) {
  try {
    globalThis.window?.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore restricted storage or quota errors.
  }
}

// Runs at most `limit` async operations at once, preserving input order. The
// starfield fans out one RPC per SOTA score and competition preview; without a
// cap a cold mount saturates the DSH RPC channel with 24+ simultaneous calls.
async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const SOTA_STORAGE_KEY = 'playground.starfield.sota.v1';
const ACCOUNT_EVIDENCE_STORAGE_KEY = 'playground.starfield.accountEvidence.v1';
const SOTA_TTL_MS = 60 * 60 * 1000;
const SOTA_RETRY_MS = 5 * 60 * 1000;
const ACCOUNT_EVIDENCE_TTL_MS = 4 * 60 * 60 * 1000;
const ACCOUNT_EVIDENCE_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const ACCOUNT_EVIDENCE_RETRY_DELAY_MS = 2000;
const ACCOUNT_EVIDENCE_MAX_ITEMS = 200;
const SOTA_CONCURRENCY = 4;
const CATALOG_CONCURRENCY = 4;
const NON_TRANSIENT_AUTH_ERRORS = new Set([
  'authentication_required',
  'account_changed',
  'identity_unknown',
  'platform_changed',
]);
const isNonTransientAuthError = (code) => NON_TRANSIENT_AUTH_ERRORS.has(code);

function isOlderAttemptDetail(previous, incoming) {
  const order = compareAttemptRevisions(previous, incoming);
  if (order) return order < 0;
  if (supersedesTransientLateZero(previous, incoming)) return false;
  const before = attemptScore(previous);
  const after = attemptScore(incoming);
  if (before.scoreIsFinal || before.failed || previous.bundleNotReceived === true) {
    return !(after.scoreIsFinal || after.failed || incoming.bundleNotReceived === true);
  }
  return !after.scoreIsFinal && !after.failed && incoming.bundleNotReceived !== true && !keepsWorkerProgress(previous, incoming);
}

function mergeFresherAttempt(base, incoming) {
  if (!incoming || isOlderAttemptDetail(base, incoming)) return base;
  return {
    ...base,
    ...incoming,
    challengeId: incoming.challengeId || base.challengeId,
    challengeTitle: incoming.challengeTitle || base.challengeTitle,
    challengeTitleZh: incoming.challengeTitleZh || base.challengeTitleZh,
    baseUrl: incoming.baseUrl || base.baseUrl,
    ...(base.competitionName && !incoming.competitionName ? { competitionName: base.competitionName } : {}),
    createdAt: incoming.createdAt ?? base.createdAt,
  };
}

function readAccountEvidenceEntry(entry, { allowStale = false, bounded = true } = {}) {
  if (!entry || !Array.isArray(entry.items)) return null;
  const maxAge = allowStale ? ACCOUNT_EVIDENCE_STALE_MAX_MS : ACCOUNT_EVIDENCE_TTL_MS;
  if (Date.now() - (entry.savedAt ?? 0) > maxAge) return null;
  return bounded ? entry.items.slice(0, ACCOUNT_EVIDENCE_MAX_ITEMS) : entry.items;
}

function readAccountEvidenceSnapshot(entry, options) {
  const items = readAccountEvidenceEntry(entry, options);
  if (!items) return null;
  const partial = typeof entry.partial === 'boolean'
    ? Boolean(entry.partial || (options?.bounded !== false && entry.items.length > ACCOUNT_EVIDENCE_MAX_ITEMS))
    : true;
  return { items, partial };
}

function loadAccountEvidenceMemorySnapshot(authScope, options) {
  const entry = accountEvidenceMemory.get(authScope);
  if (!entry) return null;
  const snapshot = readAccountEvidenceSnapshot(entry, options);
  if (!snapshot && Date.now() - (entry.savedAt ?? 0) > ACCOUNT_EVIDENCE_STALE_MAX_MS) {
    accountEvidenceMemory.delete(authScope);
  }
  return snapshot;
}

// `accountEvidence` is the Host's already-whitelisted attempt-evidence list
// (challenge id/title, score and status metadata only; zero tokens/secrets).
// Keep a bounded, auth-scoped SWR copy (with up to 7d Stale-If-Error fallback)
// so a restart paints the full starfield in one frame and transient refresh
// failures preserve the last verified account-wide snapshot.
function loadAccountEvidenceCacheSnapshot(authScope, options) {
  const parsed = readStorageJson(ACCOUNT_EVIDENCE_STORAGE_KEY);
  if (parsed?.authScope !== authScope) return null;
  return readAccountEvidenceSnapshot(parsed, options);
}

function saveAccountEvidenceCache(authScope, items, savedAt = Date.now(), { partial = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  writeStorageJson(ACCOUNT_EVIDENCE_STORAGE_KEY, {
    authScope,
    items: list.slice(0, ACCOUNT_EVIDENCE_MAX_ITEMS),
    savedAt,
    partial: Boolean(partial || list.length > ACCOUNT_EVIDENCE_MAX_ITEMS),
  });
}

function accountEvidenceNoticeText(errorCode, hasCachedAccountEvidence) {
  if (errorCode === 'account_changed') {
    return msg('账号已更改，请重新检测登录状态；当前仅显示本地任务', 'Account changed. Check sign-in again; showing local tasks only');
  }
  if (errorCode === 'authentication_required') {
    return msg('登录状态已失效，请重新登录；当前仅显示本地任务', 'Sign-in required; showing local tasks only');
  }
  if (errorCode === 'identity_unknown') {
    return msg('无法确认当前账号，请重新检测登录状态；当前仅显示本地任务', 'Could not verify the account. Check sign-in again; showing local tasks only');
  }
  if (errorCode === 'platform_changed') {
    return msg('任务平台已更改，请核对连接设置；当前仅显示本地任务', 'Platform changed. Check Connection settings; showing local tasks only');
  }
  return hasCachedAccountEvidence
    ? msg('全账号战绩刷新失败，当前显示上次缓存', 'Refresh failed; showing cached account submissions')
    : msg('全账号提交读取失败，当前仅显示本地任务', 'Could not load account submissions; showing local tasks only');
}

function loadSotaCache(authScope) {
  const parsed = readStorageJson(SOTA_STORAGE_KEY);
  if (parsed?.authScope !== authScope || !Array.isArray(parsed.entries)) return null;
  const now = Date.now();
  const fallbackAt = Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0;
  const scores = new Map();
  for (const item of parsed.entries) {
    if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
    const score = item[1];
    const fetchedAt = Number.isFinite(item[2]) ? item[2] : fallbackAt;
    if (now - fetchedAt >= SOTA_TTL_MS) continue;
    if (score === null || Number.isFinite(score)) {
      scores.set(item[0], { score, fetchedAt });
    }
  }
  return scores.size ? scores : null;
}

function saveSotaCache(authScope, scores) {
  const now = Date.now();
  const entries = [];
  for (const [key, { score, fetchedAt }] of scores) {
    if (now - fetchedAt >= SOTA_TTL_MS) continue;
    if (score === null || Number.isFinite(score)) entries.push([key, score, fetchedAt]);
  }
  writeStorageJson(SOTA_STORAGE_KEY, {
    authScope,
    entries: entries.slice(-300),
    savedAt: now,
  });
}

function loadSchedulesCache(selection, baseScope) {
  if (selection?.starfieldSchedules?.baseScope === baseScope && selection.starfieldSchedules.memberships) {
    return selection.starfieldSchedules.memberships;
  }
  const saved = readStorageJson(SCHEDULES_STORAGE_KEY);
  if (saved?.baseScope === baseScope && saved.memberships && Date.now() - (saved.savedAt ?? 0) < CACHE_TTL_MS) {
    return saved.memberships;
  }
  return null;
}

function saveSchedulesCache(selection, baseScope, memberships) {
  const payload = { baseScope, memberships, savedAt: Date.now() };
  if (selection) selection.starfieldSchedules = payload;
  writeStorageJson(SCHEDULES_STORAGE_KEY, payload);
}

function compactCatalogEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const items = Array.isArray(entry.items)
    ? entry.items.slice(0, 24).filter((item) => item?.id && typeof item.title === 'string').map((item) => ({
      id: item.id,
      title: item.title,
      ...(item.titleZh ? { titleZh: item.titleZh } : {}),
      ...(item.status ? { status: item.status } : {}),
      ...(item.discipline ? { discipline: item.discipline } : {}),
      ...(Array.isArray(item.tags) && item.tags.length ? { tags: item.tags.slice(0, 6) } : {}),
      ...(item.webUrl ? { webUrl: item.webUrl } : {}),
    }))
    : [];
  return {
    total: Number.isInteger(entry.total) ? entry.total : items.length,
    items,
    currentPeriodIds: Array.isArray(entry.currentPeriodIds) ? entry.currentPeriodIds.slice(0, 40) : [],
    ...(entry.membership ? { membership: entry.membership } : {}),
    savedAt: Number.isFinite(entry.savedAt) ? entry.savedAt : Date.now(),
  };
}

function loadCatalogsCache(selection, authScope, wantedIds) {
  const wanted = wantedIds ? new Set(wantedIds.split(',').filter(Boolean)) : null;
  const pick = (map) => {
    if (!(map instanceof Map) || !map.size) return null;
    const out = new Map();
    for (const [id, entry] of map) {
      if (wanted && !wanted.has(id)) continue;
      if (entry && (!Number.isFinite(entry.savedAt) || Date.now() - entry.savedAt < CACHE_TTL_MS)) {
        out.set(id, entry);
      }
    }
    return out.size ? out : null;
  };
  if (selection?.starfieldCatalogCache?.authScope === authScope) {
    const hit = pick(selection.starfieldCatalogCache.pages);
    if (hit) return hit;
  }
  const parsed = readStorageJson(CATALOGS_STORAGE_KEY);
  if (parsed?.authScope !== authScope || !Array.isArray(parsed.entries)) return null;
  const map = new Map();
  for (const pair of parsed.entries) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
    const entry = compactCatalogEntry(pair[1]);
    if (entry) map.set(pair[0], entry);
  }
  return pick(map);
}

function saveCatalogsCache(selection, authScope, competition, entry) {
  const compact = compactCatalogEntry(entry);
  if (!compact) return;
  const existing = selection?.starfieldCatalogCache?.authScope === authScope
    ? new Map(selection.starfieldCatalogCache.pages)
    : new Map();
  existing.set(competition, compact);
  while (existing.size > 10) existing.delete(existing.keys().next().value);
  if (selection) selection.starfieldCatalogCache = { authScope, pages: existing };
  writeStorageJson(CATALOGS_STORAGE_KEY, { authScope, entries: [...existing.entries()].slice(-8) });
}

function statusStrokeVar(status) {
  if (status === 'running') return 'var(--pg-star-running)';
  if (status === 'attention') return 'var(--pg-star-attention)';
  if (status === 'error') return 'var(--pg-star-error)';
  return 'var(--pg-star-done)';
}

function starTitle(star, dense) {
  return shortChallengeTitle(challengeDisplayTitle(star.group.challenge), dense ? 10 : 13);
}

function starScoreText({ bestScore, sota, submissionCount }) {
  return Number.isFinite(bestScore) && Number.isFinite(sota)
    ? `${formatScore(bestScore, 1)} / ${formatScore(sota, 1)}`
    : Number.isFinite(bestScore)
      ? msg(`最佳 ${formatScore(bestScore, 2)}`, `Best ${formatScore(bestScore, 2)}`)
      : submissionCount > 0
        ? msg(`${submissionCount} 次提交`, `${submissionCount} subs`)
        : msg('本地探索中', 'Local work');
}

function prefersReducedMotion() {
  return Boolean(globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

const BG_DUST = Array.from({ length: 78 }, (_, index) => ({
  key: `dust-${index}`,
  x: ((index * 227 + 31) % (WORLD_W - 24)) + 12,
  y: ((index * 151 + 47) % (WORLD_H - 24)) + 12,
  r: index % 9 === 0 ? 1.35 : index % 3 === 0 ? 0.9 : 0.6,
  delay: `${((index % 11) * 0.32).toFixed(2)}s`,
}));

function buildSearchIndex(layout, catalogs) {
  const byId = new Map(layout.nebulae.map((nb) => [nb.id, nb]));
  return layout.stars.map((star) => {
    const { id } = star.group.challenge;
    const series = star.nebulae.map((key) => byId.get(key));
    // Sparse nebulae have no subclusters, and account evidence lacks catalog tags.
    const periods = series.flatMap((nb) => {
      const items = nb.membership?.periods?.length ? nb.membership.periods : builtInPeriodsForCompetition(nb.id);
      return items.filter((p) => p.challengeIds?.includes(id) || p.groups?.some((g) => g.challengeIds?.includes(id)));
    });
    const preview = series.flatMap((nb) => catalogs?.get(nb.id)?.items ?? []).find((item) => item.id === id);
    const text = starSearchText(star, [
      preview?.title, preview?.titleZh, preview?.discipline, ...(preview?.tags ?? []),
      ...series.flatMap((nb) => [nb.id, nb.nameZh, nb.nameEn, ...(nb.labelPair ?? [])]),
      ...periods.flatMap((p) => [p.slug, ...periodLabelPair(p)]),
    ]);
    const period = periods.length ? periodLabelPair(periods.at(-1)) : star.subClusterLabelPair;
    const context = [series.map(nebulaDisplayName).join(' ∩ '), period && msg(...period)].filter(Boolean).join(' · ');
    return { star, text, context };
  }).sort((a, b) => Number(Boolean(a.star.group.unlit)) - Number(Boolean(b.star.group.unlit)));
}

function buildQuickSuggestionGroups(index, layout, selectedNebulaId, metricsOf, language) {
  const activeNebula = selectedNebulaId ? layout.nebulae.find((nb) => nb.id === selectedNebulaId) : null;
  const scopedKeys = activeNebula ? new Set(activeNebula.members.map((star) => star.key)) : null;
  const candidates = index
    .filter((entry) => !entry.star.group.unlit && (!scopedKeys || scopedKeys.has(entry.star.key)))
    .map((entry) => {
      const metrics = metricsOf(entry.star.group);
      const latestTs = metrics.attempts.reduce((latest, item) => Math.max(latest, attemptTimestampMs(item) ?? -Infinity), -Infinity);
      const gap = Number.isFinite(metrics.bestScore) && Number.isFinite(metrics.sota)
        ? metrics.sota - metrics.bestScore
        : -Infinity;
      const title = challengeDisplayTitle(entry.star.group.challenge);
      return { ...entry, metrics, latestTs, gap, title };
    });

  const recentItems = [...candidates]
    .sort((a, b) => {
      if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
      const fallback = b.metrics.submissionCount - a.metrics.submissionCount || a.title.localeCompare(b.title, language);
      if (fallback) return fallback;
      return a.star.group.challenge.id.localeCompare(b.star.group.challenge.id) || a.star.key.localeCompare(b.star.key);
    })
    .slice(0, 5);
  const recentKeys = new Set(recentItems.map((item) => item.star.key));

  const farthestItems = candidates
    .filter((item) => item.gap > 0 && !recentKeys.has(item.star.key))
    .sort((a, b) => {
      if (a.gap !== b.gap) return b.gap - a.gap;
      return a.star.group.challenge.id.localeCompare(b.star.group.challenge.id) || a.star.key.localeCompare(b.star.key);
    })
    .slice(0, 3);

  const groups = [];
  let flatIndex = 0;
  if (recentItems.length) {
    groups.push({
      id: 'recent',
      label: msg('最近做过', 'Recently attempted'),
      items: recentItems.map((item) => ({ ...item, kind: 'recent', flatIndex: flatIndex++ })),
    });
  }
  if (farthestItems.length) {
    groups.push({
      id: 'farthest',
      label: msg('离榜首最远', 'Farthest from top'),
      items: farthestItems.map((item) => ({ ...item, kind: 'farthest', flatIndex: flatIndex++ })),
    });
  }
  return groups;
}

function StarfieldQuickSearch({ layout, catalogs, selectedNebulaId, metricsOf, onSelect }) {
  const language = usePluginLanguage();
  const listId = React.useId();
  const rootRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const optionRef = React.useRef(null);
  const [query, setQuery] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [cursor, setCursor] = React.useState(0);
  const needle = query.trim().toLowerCase();
  const index = React.useMemo(() => buildSearchIndex(layout, catalogs), [layout, catalogs, language]);
  const matches = React.useMemo(() => needle ? index.filter((entry) => entry.text.includes(needle)).slice(0, 8) : [], [needle, index]);
  const quickGroups = React.useMemo(
    () => (needle ? [] : buildQuickSuggestionGroups(index, layout, selectedNebulaId, metricsOf, language)),
    [needle, index, layout, selectedNebulaId, metricsOf, language],
  );
  const flatOptions = React.useMemo(
    () => (needle ? matches : quickGroups.flatMap((group) => group.items)),
    [needle, matches, quickGroups],
  );
  const expanded = open && (Boolean(needle) || flatOptions.length > 0);
  const active = flatOptions.length ? clamp(cursor, 0, flatOptions.length - 1) : -1;

  React.useEffect(() => {
    setCursor(0);
  }, [selectedNebulaId]);

  React.useLayoutEffect(() => {
    if (expanded) optionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded, active, needle]);

  React.useEffect(() => {
    if (!expanded) return undefined;
    const doc = rootRef.current?.ownerDocument ?? globalThis.document;
    if (typeof doc?.addEventListener !== 'function') return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains?.(event.target)) setOpen(false);
    };
    doc.addEventListener('pointerdown', onPointerDown, true);
    return () => doc.removeEventListener('pointerdown', onPointerDown, true);
  }, [expanded]);

  const changeQuery = (value) => {
    setQuery(value);
    setOpen(true);
    setCursor(0);
  };
  const openDropdown = () => {
    setOpen((wasOpen) => {
      if (!wasOpen) setCursor(0);
      return true;
    });
  };
  const handleBlur = (event) => {
    if (!event?.relatedTarget || !rootRef.current?.contains?.(event.relatedTarget)) setOpen(false);
  };
  const pick = (star) => {
    setOpen(false);
    onSelect(star);
  };
  const onKeyDown = (event) => {
    if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && (query || expanded)) {
      if (query) setQuery('');
      setOpen(false);
      setCursor(0);
    } else if (event.key === 'Enter' && expanded && active >= 0 && flatOptions[active]) {
      pick(flatOptions[active].star);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && flatOptions.length) {
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setCursor(expanded ? (active + delta + flatOptions.length) % flatOptions.length : delta > 0 ? 0 : flatOptions.length - 1);
      setOpen(true);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const renderOption = ({ star, context, kind, gap, metrics }, i) => {
    const resolvedMetrics = metrics ?? metricsOf(star.group);
    const { bestScore, sota, submissionCount } = resolvedMetrics;
    const title = challengeDisplayTitle(star.group.challenge);
    const isGapBadge = kind === 'farthest' && Number.isFinite(gap) && gap > 0;
    const scoreText = star.group.unlit
      ? msg('未做', 'Unlit')
      : isGapBadge
        ? msg(`差 ${formatScore(gap)}`, `-${formatScore(gap)}`)
        : Number.isFinite(bestScore) || Number.isFinite(sota)
          ? `${formatScore(bestScore)} / ${formatScore(sota)}`
          : submissionCount > 0
            ? msg(`${submissionCount} 次提交`, `${submissionCount} subs`)
            : msg('本地', 'Local');
    return h('div', {
      key: `${kind ?? 'match'}-${star.key}`,
      id: `${listId}-${i}`,
      role: 'option',
      'aria-selected': i === active,
      'data-challenge-id': star.group.challenge.id,
      ref: i === active ? optionRef : null,
      onMouseDown: (event) => event.preventDefault(),
      onClick: () => pick(star),
    },
    h('span', { className: 'pg-star-search-title', title }, title),
    context ? h('span', { className: 'pg-star-search-context', title: context }, context) : null,
    h('span', {
      className: 'pg-star-search-score',
      'data-unlit': star.group.unlit || undefined,
      'data-gap': isGapBadge ? 'true' : undefined,
      title: isGapBadge ? `${formatScore(bestScore)} / ${formatScore(sota)}` : undefined,
    }, scoreText));
  };

  return h('div', { ref: rootRef, className: 'pg-star-search' },
    h('div', { className: 'pg-star-search-field' },
      h('input', {
        ref: inputRef, type: 'search', role: 'combobox', autoComplete: 'off', value: query,
        placeholder: msg('搜索并定位赛题…', 'Find a challenge…'),
        'aria-label': msg('搜索并定位赛题', 'Find a challenge'),
        'aria-autocomplete': 'list', 'aria-expanded': expanded,
        'aria-controls': expanded ? listId : undefined,
        'aria-activedescendant': expanded && active >= 0 ? `${listId}-${active}` : undefined,
        onChange: (event) => changeQuery(event.target.value),
        onClick: openDropdown,
        onFocus: openDropdown,
        onBlur: handleBlur,
        onKeyDown,
      }),
      query ? h('button', {
        type: 'button', 'aria-label': msg('清空搜索', 'Clear search'),
        onBlur: handleBlur,
        onClick: () => { changeQuery(''); inputRef.current?.focus(); },
      }, '×') : null),
    expanded ? h('div', {
      id: listId,
      role: 'listbox',
      className: 'pg-star-search-results',
      'aria-label': needle ? msg('匹配的赛题', 'Matching challenges') : msg('快速跳转建议', 'Quick suggestions'),
      onMouseDown: (event) => event.preventDefault(),
    },
    needle
      ? [
          ...matches.map((entry, i) => renderOption(entry, i)),
          !matches.length ? h('div', { key: 'empty', role: 'status' }, msg('没有匹配的赛题。', 'No matching challenges.')) : null,
        ]
      : quickGroups.map((group) => h('div', {
          key: group.id,
          role: 'group',
          className: 'pg-star-search-group',
          'data-suggestion-group': group.id,
          'aria-labelledby': `${listId}-group-${group.id}`,
        },
        h('div', { id: `${listId}-group-${group.id}`, className: 'pg-star-search-group-label', role: 'presentation' }, group.label),
        group.items.map((item) => renderOption(item, item.flatIndex))))) : null);
}

export function StarfieldView({
  active = true,
  query,
  account,
  authStatus,
  authRevision = 0,
  platformBase,
  historyItems,
  workspaceTasks,
  controllerSelection,
  renderFactorySlot,
  handoff,
  requestTask,
  onOpenSubmissions,
  onHandoffChallenge,
  onOpenController,
  onBrowseCatalog,
}) {
  const language = usePluginLanguage();
  const bookmarks = useBookmarks();
  const verified = account != null && authStatus === 'authenticated';
  const [scopeChoice, setScopeChoice] = React.useState('account');
  const scopeMode = verified ? scopeChoice : 'workspace';
  const [showUnlit, setShowUnlit] = React.useState(true);
  const [selectedNebula, setSelectedNebula] = React.useState(null);
  const [activeSubClusterId, setActiveSubClusterId] = React.useState(null);
  const [hoveredSubClusterId, setHoveredSubClusterId] = React.useState(null);
  const [focusedKey, setFocusedKey] = React.useState(null);
  const [railMode, setRailMode] = React.useState('all');
  const [hoveredStarKey, setHoveredStarKey] = React.useState(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [drawerChallenge, setDrawerChallenge] = React.useState(null);
  const [shareTarget, setShareTarget] = React.useState(null);
  const [shareDetail, setShareDetail] = React.useState({});

  const markerPrefix = `pg-sf-${React.useId()}`;
  const pageRef = React.useRef(null);
  const svgRef = React.useRef(null);
  const animFrameRef = React.useRef(null);
  const dragRef = React.useRef({ dragging: false, moved: false, suppressClick: false, lx: 0, ly: 0 });
  const [railWidth, setRailWidth] = React.useState(() => {
    const raw = readStorageJson(RAIL_WIDTH_STORAGE_KEY);
    const saved = raw != null && raw !== '' ? Number(raw) : NaN;
    return Number.isFinite(saved) ? clamp(saved, RAIL_WIDTH_MIN, RAIL_WIDTH_MAX) : RAIL_WIDTH_DEFAULT;
  });
  const railWidthRef = React.useRef(railWidth);
  railWidthRef.current = railWidth;
  const [resizingRail, setResizingRail] = React.useState(false);
  const resizeRailRef = React.useRef({ dragging: false, startX: 0, startW: RAIL_WIDTH_DEFAULT });

  const baseScope = webRootOf(platformBase) || 'default';
  const authScope = JSON.stringify([baseScope, verified ? String(account) : '']);

  // 1. Live Host schedules (fixes newer periods like bohr-product 3-5 & pku units classifying as Other).
  const [schedulesState, setSchedulesState] = React.useState(() => {
    const cached = loadSchedulesCache(controllerSelection, baseScope);
    return cached ? { baseScope, memberships: cached } : null;
  });
  const liveMemberships = schedulesState?.baseScope === baseScope
    ? schedulesState.memberships
    : loadSchedulesCache(controllerSelection, baseScope);

  // 2. Full account-wide attempt evidence when signed in (with in-memory + localStorage SWR across restarts,
  // plus Stale-If-Error fallback and SubmitPage historyItems fallback while loading/retrying).
  const initialRejection = verified ? rejectedAccountAuth.get(authScope) : null;
  const initiallyRejected = Boolean(initialRejection && initialRejection.authRevision === authRevision);
  const [accountEvidenceState, setAccountEvidenceState] = React.useState(() => {
    if (!verified || initiallyRejected) return null;
    const memEntry = accountEvidenceMemory.get(authScope);
    const memSnap = readAccountEvidenceSnapshot(memEntry);
    if (memSnap) return { authScope, authRevision, items: memSnap.items, savedAt: memEntry.savedAt, authoritative: false, partial: memSnap.partial };
    const parsed = readStorageJson(ACCOUNT_EVIDENCE_STORAGE_KEY);
    if (parsed?.authScope === authScope) {
      const diskSnap = readAccountEvidenceSnapshot(parsed);
      if (diskSnap) return { authScope, authRevision, items: diskSnap.items, savedAt: parsed.savedAt, authoritative: false, partial: diskSnap.partial };
    }
    return null;
  });
  const [accountEvidenceErrorState, setAccountEvidenceErrorState] = React.useState(() => (
    initiallyRejected ? { authScope, authRevision, code: initialRejection.code } : null
  ));
  const [accountEvidenceRetrying, setAccountEvidenceRetrying] = React.useState(false);
  const [manualRetry, setManualRetry] = React.useState({ authScope: '', seq: 0 });
  const lastConsumedManualRetryRef = React.useRef({ authScope: '', seq: 0 });
  const accountRetryTimerRef = React.useRef(null);
  const scopeModeRef = React.useRef(scopeMode);
  scopeModeRef.current = scopeMode;

  const clearAccountEvidenceRetryTimer = React.useCallback(() => {
    if (accountRetryTimerRef.current != null) {
      clearTimeout(accountRetryTimerRef.current);
      accountRetryTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    if (scopeMode !== 'account') clearAccountEvidenceRetryTimer();
  }, [scopeMode, clearAccountEvidenceRetryTimer]);

  const persistedRejection = verified ? rejectedAccountAuth.get(authScope) : null;
  const accountEvidenceError = verified
    && accountEvidenceErrorState?.authScope === authScope
    && accountEvidenceErrorState?.authRevision === authRevision
    ? accountEvidenceErrorState
    : (persistedRejection && persistedRejection.authRevision === authRevision
      ? { authScope, authRevision, code: persistedRejection.code }
      : null);
  const authRejected = isNonTransientAuthError(accountEvidenceError?.code);

  const stateEntry = verified && !authRejected && accountEvidenceState?.authScope === authScope
    ? accountEvidenceState
    : null;
  const freshStateSnap = stateEntry
    ? readAccountEvidenceSnapshot(stateEntry, { bounded: !stateEntry.authoritative })
    : null;
  const liveStateSnap = stateEntry?.authoritative
    ? readAccountEvidenceSnapshot(stateEntry, { allowStale: true, bounded: false })
    : null;
  const isAuthoritativeEmpty = Boolean(
    stateEntry?.authoritative
    && stateEntry.authRevision === authRevision
    && !accountEvidenceError
    && Array.isArray(liveStateSnap?.items)
    && liveStateSnap.items.length === 0,
  );
  const cachedAccountEvidenceSnap = verified && !authRejected
    ? (freshStateSnap ?? liveStateSnap ?? loadAccountEvidenceMemorySnapshot(authScope) ?? loadAccountEvidenceCacheSnapshot(authScope))
    : null;
  const staleAccountEvidenceSnap = verified && !authRejected && accountEvidenceError && !cachedAccountEvidenceSnap
    ? ((stateEntry ? readAccountEvidenceSnapshot(stateEntry, { allowStale: true }) : null)
      ?? loadAccountEvidenceMemorySnapshot(authScope, { allowStale: true })
      ?? loadAccountEvidenceCacheSnapshot(authScope, { allowStale: true }))
    : null;
  const fallbackHistoryItems = verified && !authRejected && Array.isArray(historyItems) && historyItems.length > 0
    ? historyItems
    : null;

  let accountEvidence = null;
  let accountEvidencePartial = true;
  if (verified && !authRejected) {
    if (isAuthoritativeEmpty) {
      accountEvidence = liveStateSnap.items;
      accountEvidencePartial = Boolean(liveStateSnap.partial);
    } else if (Array.isArray(cachedAccountEvidenceSnap?.items) && cachedAccountEvidenceSnap.items.length > 0) {
      accountEvidence = cachedAccountEvidenceSnap.items;
      accountEvidencePartial = Boolean(cachedAccountEvidenceSnap.partial);
    } else if (Array.isArray(staleAccountEvidenceSnap?.items) && staleAccountEvidenceSnap.items.length > 0) {
      accountEvidence = staleAccountEvidenceSnap.items;
      accountEvidencePartial = true;
    } else if (fallbackHistoryItems) {
      accountEvidence = fallbackHistoryItems;
      accountEvidencePartial = true;
    } else {
      accountEvidence = cachedAccountEvidenceSnap?.items ?? staleAccountEvidenceSnap?.items ?? null;
      accountEvidencePartial = cachedAccountEvidenceSnap ? Boolean(cachedAccountEvidenceSnap.partial) : true;
    }
  }
  const hasCachedAccountEvidence = Boolean(
    !authRejected && Array.isArray(accountEvidence) && accountEvidence.length > 0,
  );

  // Coalesce the first cold-start wave (atlas_schedules + my_attempts) before
  // committing the first layout. Warm SWR caches and already-loaded historyItems
  // skip the gate and paint in 1 frame.
  const [schedulesSettledScope, setSchedulesSettledScope] = React.useState('');
  const [attemptsSettledScope, setAttemptsSettledScope] = React.useState('');
  const schedulesReady = Boolean(liveMemberships) || schedulesSettledScope === baseScope;
  const attemptsReady = !verified || scopeMode !== 'account' || authRejected || Boolean(cachedAccountEvidenceSnap || fallbackHistoryItems) || attemptsSettledScope === authScope;
  const initializing = Boolean(query) && !(schedulesReady && attemptsReady);

  React.useEffect(() => {
    if (!active || !query) return;
    const abort = new AbortController();
    void query({ action: 'atlas_schedules' }, abort.signal).then((result) => {
      if (abort.signal.aborted || !result?.ok || !result.memberships) return;
      saveSchedulesCache(controllerSelection, baseScope, result.memberships);
      setSchedulesState({ baseScope, memberships: result.memberships });
    }).catch(() => {}).finally(() => {
      if (!abort.signal.aborted) setSchedulesSettledScope(baseScope);
    });
    return () => abort.abort();
  }, [active, query, baseScope, controllerSelection]);

  const manualRetrySeq = manualRetry.authScope === authScope ? manualRetry.seq : 0;
  const retryAccountEvidence = React.useCallback(() => {
    if (!verified || scopeMode !== 'account' || accountEvidenceRetrying) return;
    setManualRetry((prev) => ({ authScope, seq: prev.authScope === authScope ? prev.seq + 1 : 1 }));
  }, [verified, scopeMode, accountEvidenceRetrying, authScope]);

  React.useEffect(() => {
    clearAccountEvidenceRetryTimer();
    if (!active || !query || !verified) {
      setAccountEvidenceRetrying(false);
      return undefined;
    }
    const abort = new AbortController();
    const request = platformBase
      ? {
          action: 'my_attempts',
          allChallenges: true,
          includeAttemptEvidence: true,
          expectedAccountId: String(account),
          baseUrl: platformBase,
          limit: 100,
        }
      : {
          action: 'my_attempts',
          allChallenges: true,
          limit: 100,
        };
    const consumed = lastConsumedManualRetryRef.current;
    const isManualRetry = manualRetrySeq > 0
      && (consumed.authScope !== authScope || consumed.seq !== manualRetrySeq);
    lastConsumedManualRetryRef.current = { authScope, seq: manualRetrySeq };
    const runFetch = (allowAutoRetry, isRetryAttempt) => {
      if (isRetryAttempt) setAccountEvidenceRetrying(true);
      const handleFailure = (errorCode) => {
        if (abort.signal.aborted) return;
        const rejected = isNonTransientAuthError(errorCode);
        if (rejected) {
          accountEvidenceMemory.delete(authScope);
          clearAccountEvidenceCache(authScope);
          markAccountAuthRejected(authScope, authRevision, errorCode);
          setAccountEvidenceState((prev) => (prev?.authScope === authScope ? null : prev));
        }
        setAccountEvidenceErrorState({ authScope, authRevision, code: errorCode });
        setAccountEvidenceRetrying(false);
        setAttemptsSettledScope(authScope);
        if (allowAutoRetry && !rejected && scopeModeRef.current === 'account') {
          clearAccountEvidenceRetryTimer();
          accountRetryTimerRef.current = setTimeout(() => {
            accountRetryTimerRef.current = null;
            if (abort.signal.aborted || scopeModeRef.current !== 'account') return;
            runFetch(false, true);
          }, ACCOUNT_EVIDENCE_RETRY_DELAY_MS);
          accountRetryTimerRef.current?.unref?.();
        }
      };
      let pending;
      try {
        pending = Promise.resolve(query(request, abort.signal));
      } catch {
        handleFailure('network_error');
        return;
      }
      void pending.then((result) => {
        if (abort.signal.aborted) return;
        const resolvedBase = result?.baseUrl || platformBase;
        const list = result?.ok !== false
          ? (Array.isArray(result?.attemptEvidence)
            ? result.attemptEvidence
            : Array.isArray(result?.items) ? result.items : null)
          : null;
        if (!list) {
          handleFailure(result?.error?.code || 'load_failed');
          return;
        }
        const normalized = list.map((item) => (item?.baseUrl || !resolvedBase ? item : { ...item, baseUrl: resolvedBase }));
        const responsePartial = Boolean(
          result?.partial
          || result?.nextCursor
          || result?.hasMore
          || result?.truncated,
        );
        const savedAt = Date.now();
        rejectedAccountAuth.delete(authScope);
        saveAccountEvidenceMemory(authScope, normalized, savedAt, { partial: responsePartial });
        saveAccountEvidenceCache(authScope, normalized, savedAt, { partial: responsePartial });
        setAccountEvidenceState({ authScope, authRevision, items: normalized, savedAt, authoritative: true, partial: responsePartial });
        setAccountEvidenceErrorState((prev) => (prev?.authScope === authScope ? null : prev));
        setAccountEvidenceRetrying(false);
        setAttemptsSettledScope(authScope);
      }).catch(() => {
        handleFailure('network_error');
      });
    };
    runFetch(!isManualRetry, isManualRetry);
    return () => {
      clearAccountEvidenceRetryTimer();
      abort.abort();
    };
  }, [active, query, verified, account, authRevision, platformBase, authScope, manualRetrySeq, clearAccountEvidenceRetryTimer]);

  const { entries, attemptsByKey } = React.useMemo(
    () => mergeStarfieldChallenges({ scopeMode, accountEvidence, workspaceTasks, platformBase }),
    [scopeMode, accountEvidence, workspaceTasks, platformBase],
  );

  // 3. Competition catalogs via fast atlasPreview + localStorage SWR.
  const competitionIds = React.useMemo(
    () => atlasCompetitionIds(entries, liveMemberships).join(','),
    [entries, liveMemberships],
  );
  const denseCompetitionSig = React.useMemo(() => {
    const liveIndex = buildLiveChallengeSeriesIndex(liveMemberships);
    const counts = new Map();
    for (const group of entries) {
      for (const series of resolveChallengeSeries(group.challenge, liveIndex)) {
        counts.set(series.id, (counts.get(series.id) ?? 0) + 1);
      }
    }
    return [...counts.entries()].filter(([, c]) => c >= HIGH_DENSITY_THRESHOLD).map(([id]) => id).sort().join(',');
  }, [entries, liveMemberships]);

  const catalogScope = JSON.stringify([authScope, competitionIds, denseCompetitionSig]);
  const [catalogState, setCatalogState] = React.useState(null);
  const persistedCatalogs = React.useMemo(
    () => (competitionIds ? loadCatalogsCache(controllerSelection, authScope, competitionIds) : null),
    [controllerSelection, authScope, competitionIds],
  );
  const competitionCatalogs = catalogState?.scope === catalogScope
    ? catalogState.pages
    : persistedCatalogs ?? undefined;

  React.useEffect(() => {
    if (!active || !query || !competitionIds || (!showUnlit && !denseCompetitionSig)) return;
    const abort = new AbortController();
    const denseSet = new Set(denseCompetitionSig ? denseCompetitionSig.split(',') : []);
    const ids = competitionIds.split(',').filter(Boolean);
    if (!ids.length) return undefined;
    const fetched = new Map();
    let disposed = false;
    const run = async () => {
      await mapWithConcurrency(ids, CATALOG_CONCURRENCY, async (competition) => {
        try {
          const isDense = denseSet.has(competition);
          if (!showUnlit && !isDense) return;
          const result = await query({
            action: 'catalog',
            competition,
            page: 1,
            per_page: 20,
            atlasPreview: true,
            ...(isDense ? { includeMembership: true } : {}),
          }, abort.signal);
          const page = result?.challenges;
          if (abort.signal.aborted || !result?.ok || !Array.isArray(page?.items)) return;
          const allItems = page.items.filter((item) => item?.id && typeof item.title === 'string');
          const total = Number.isInteger(page.total) ? page.total : allItems.length;
          const currentPeriodIds = Array.isArray(result.currentPeriodIds) ? result.currentPeriodIds.map(String) : [];
          fetched.set(competition, {
            total,
            items: allItems,
            currentPeriodIds,
            ...(result.membership ? { membership: result.membership } : {}),
            savedAt: Date.now(),
          });
        } catch {
          // Optional catalog enrichment; keep lit stars available offline.
        }
      });
      if (disposed || abort.signal.aborted || !fetched.size) return;
      for (const [competition, pageEntry] of fetched) {
        saveCatalogsCache(controllerSelection, authScope, competition, pageEntry);
      }
      setCatalogState((previous) => {
        const seed = previous?.scope === catalogScope
          ? previous.pages
          : loadCatalogsCache(controllerSelection, authScope, competitionIds) ?? [];
        const pages = new Map(seed);
        for (const [competition, pageEntry] of fetched) pages.set(competition, pageEntry);
        return { scope: catalogScope, pages };
      });
    };
    void run();
    return () => {
      disposed = true;
      abort.abort();
    };
  }, [active, query, catalogScope, authScope, competitionIds, showUnlit, denseCompetitionSig, controllerSelection]);

  // 4. SOTA leaderboard cache for lit challenges (bounded, account-scoped SWR).
  const [sotaState, setSotaState] = React.useState(() => {
    const cached = loadSotaCache(authScope);
    return cached ? { authScope, scores: cached } : { authScope: '', scores: new Map() };
  });
  const sotaByKey = React.useMemo(
    () => (sotaState.authScope === authScope ? sotaState.scores : (loadSotaCache(authScope) ?? new Map())),
    [sotaState, authScope],
  );
  const sotaTargets = React.useMemo(
    () => entries.slice(0, 24).map((g) => g.key),
    [entries],
  );
  const sotaSig = sotaTargets.join('|');
  const [sotaTick, setSotaTick] = React.useState(0);
  const [sotaRetryState, setSotaRetryState] = React.useState(() => ({ authScope: '', retries: new Map() }));
  const sotaRetryByKey = React.useMemo(
    () => (sotaRetryState.authScope === authScope ? sotaRetryState.retries : new Map()),
    [sotaRetryState, authScope],
  );
  React.useEffect(() => {
    setSotaRetryState((previous) => {
      if (previous.authScope !== authScope) {
        return { authScope, retries: new Map() };
      }
      if (!previous.retries.size) return previous;
      const targetSet = new Set(sotaTargets);
      let pruned = false;
      const nextMap = new Map();
      for (const [key, retryAt] of previous.retries) {
        if (targetSet.has(key)) nextMap.set(key, retryAt);
        else pruned = true;
      }
      return pruned ? { authScope, retries: nextMap } : previous;
    });
  }, [authScope, sotaSig]);
  React.useEffect(() => {
    if (!active || !query || !sotaTargets.length) return undefined;
    const now = Date.now();
    const pending = sotaTargets.filter((key) => {
      const retryAt = sotaRetryByKey.get(key);
      if (Number.isFinite(retryAt) && now < retryAt) return false;
      const entry = sotaByKey.get(key);
      return !entry || !Number.isFinite(entry.fetchedAt) || now - entry.fetchedAt >= SOTA_TTL_MS;
    });
    if (!pending.length) return undefined;
    const abort = new AbortController();
    const scores = new Map();
    const failedKeys = [];
    const run = async () => {
      await mapWithConcurrency(pending, SOTA_CONCURRENCY, async (key) => {
        let base;
        let id;
        try {
          [base, id] = JSON.parse(key);
        } catch {
          return;
        }
        try {
          const result = await query({ action: 'challenge_leaderboard', challengeId: id, ...(base ? { baseUrl: base } : {}) }, abort.signal);
          if (abort.signal.aborted) return;
          if (!result?.ok) {
            failedKeys.push(key);
            return;
          }
          const score = Number.isFinite(result.sota?.score) ? result.sota.score : null;
          scores.set(key, { score, fetchedAt: Date.now() });
        } catch {
          if (!abort.signal.aborted) failedKeys.push(key);
          // One failed leaderboard read must not blank the rest of the atlas.
        }
      });
      if (abort.signal.aborted) return;
      setSotaRetryState((previous) => {
        const prevMap = previous.authScope === authScope ? previous.retries : new Map();
        let changed = previous.authScope !== authScope;
        const nextMap = new Map(prevMap);
        for (const key of scores.keys()) {
          if (nextMap.delete(key)) changed = true;
        }
        if (failedKeys.length) {
          const retryAt = Date.now() + SOTA_RETRY_MS;
          for (const key of failedKeys) {
            nextMap.set(key, retryAt);
            changed = true;
          }
        }
        return changed ? { authScope, retries: nextMap } : previous;
      });
      if (!scores.size) return;
      setSotaState((previous) => {
        const baseScores = previous.authScope === authScope ? previous.scores : (loadSotaCache(authScope) ?? new Map());
        const merged = new Map(baseScores);
        for (const [key, entry] of scores) merged.set(key, entry);
        saveSotaCache(authScope, merged);
        return { authScope, scores: merged };
      });
    };
    void run();
    return () => abort.abort();
  }, [active, query, authScope, sotaSig, sotaTick]);

  // Refresh expired SOTA scores while Starfield remains continuously active (pausing when tab is hidden).
  React.useEffect(() => {
    if (!active || !query || !sotaTargets.length) return undefined;
    const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const now = Date.now();
    let nextWakeAt = Infinity;
    for (const key of sotaTargets) {
      const retryAt = sotaRetryByKey.get(key);
      if (Number.isFinite(retryAt) && retryAt > now && retryAt < nextWakeAt) {
        nextWakeAt = retryAt;
      }
      const entry = sotaByKey.get(key);
      if (!entry || !Number.isFinite(entry.fetchedAt)) continue;
      const expiresAt = entry.fetchedAt + SOTA_TTL_MS;
      if (expiresAt > now && expiresAt < nextWakeAt) nextWakeAt = expiresAt;
    }
    if (!Number.isFinite(nextWakeAt)) return undefined;
    let dueWhileHidden = false;
    const bump = () => {
      if (!pageVisible()) { dueWhileHidden = true; return; }
      dueWhileHidden = false;
      setSotaTick((tick) => tick + 1);
    };
    const timer = setTimeout(bump, Math.max(0, nextWakeAt - now + 1));
    timer?.unref?.();
    const onVisibility = () => {
      if (!pageVisible()) return;
      if (dueWhileHidden || Date.now() > nextWakeAt) {
        dueWhileHidden = false;
        setSotaTick((tick) => tick + 1);
      }
    };
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [active, query, authScope, sotaSig, sotaByKey, sotaRetryByKey]);

  // Submission count feeds only nebula pill widths in the layout pass, so it is
  // kept independent of `sotaByKey`: leaderboard responses must not re-run the
  // full `computeStarfieldLayout` force-separation every time one score lands.
  const pillSubmissionsOf = React.useCallback((group) => {
    if (!group || group.unlit) return 0;
    const attempts = attemptsByKey.get(group.key) ?? [];
    const localCount = (group.rows ?? []).reduce((sum, row) => sum + (Number(row.attemptCount) || 0), 0);
    return Math.max(attempts.length, localCount);
  }, [attemptsByKey]);

  const metricsOf = React.useCallback((group) => {
    if (!group || group.unlit) return { bestScore: undefined, sota: undefined, submissionCount: 0, attempts: [] };
    const attempts = attemptsByKey.get(group.key) ?? [];
    let bestScore;
    let scoreMax;
    for (const item of attempts) {
      const { finalScore, scoring } = attemptScore(item);
      if (Number.isFinite(finalScore) && (bestScore === undefined || finalScore > bestScore)) {
        bestScore = finalScore;
      }
      if (scoreMax === undefined && Number.isFinite(scoring.scoreMax) && scoring.scoreMax > 0) {
        scoreMax = scoring.scoreMax;
      }
    }
    const rawSota = sotaByKey.get(group.key)?.score;
    const sota = Number.isFinite(rawSota) ? rawSota : undefined;
    return { bestScore, sota, scoreMax, submissionCount: pillSubmissionsOf(group), attempts };
  }, [attemptsByKey, sotaByKey, pillSubmissionsOf]);

  const measurePill = (nb) => {
    const pillName = shortChallengeTitle(nebulaDisplayName(nb), 18);
    const nbSubs = nb.members.reduce((sum, star) => sum + (star.group.unlit ? 0 : pillSubmissionsOf(star.group)), 0);
    const pillMeta = !showUnlit
      ? msg(`${nb.litCount} 题 / ${nbSubs} 次提交`, `${nb.litCount} / ${nbSubs} subs`)
      : nb.total === 1
        ? msg(`1/1 · ${nbSubs} 次提交`, `1/1 · ${nbSubs} subs`)
        : msg(`点亮 ${nb.litCount}/${nb.total} · ${nbSubs} 次提交`, `${nb.litCount}/${nb.total} lit · ${nbSubs} subs`);
    const pillText = `${pillName} · ${pillMeta}`;
    const nameW = estimateTextWidth(pillName, 13) + 18;
    const metaW = estimateTextWidth(pillMeta, 10) + 14;
    const pillW = Math.max(132, Math.min(280, Math.max(nameW, metaW) + 16));
    return { pillName, pillMeta, pillText, pillW };
  };

  const layout = React.useMemo(() => computeStarfieldLayout(entries, {
    measurePill,
    localize: msg,
    titleOf: starTitle,
    unlitByCompetition: competitionCatalogs,
    showUnlit,
    bookmarks,
    liveMemberships,
  }), [entries, language, competitionCatalogs, showUnlit, bookmarks, liveMemberships, pillSubmissionsOf]);

  const worldW = layout.worldW ?? WORLD_W;
  const worldH = layout.worldH ?? WORLD_H;
  const hasHighDensity = Boolean(layout.hasHighDensity);
  const worldScale = Math.max(1, worldW / WORLD_W);
  const zoomMin = hasHighDensity ? (worldScale > 1.35 ? 0.78 : ZOOM_MIN_DENSE) : ZOOM_MIN;
  const zoomMax = Number(clamp(ZOOM_MAX * worldScale, ZOOM_MAX, 5.5).toFixed(2));
  const fit = fitCamera(layout.stars.length, worldW, worldH, hasHighDensity);
  const [manualCamera, setCamera] = React.useState(null);
  const camera = manualCamera ?? fit;
  const cameraRef = React.useRef(camera);
  cameraRef.current = camera;

  const cancelCameraAnimation = React.useCallback(() => {
    if (animFrameRef.current != null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(animFrameRef.current);
    }
    animFrameRef.current = null;
  }, []);

  // Reset camera and selection cleanly when switching scope mode, density tier, or account/platform.
  React.useEffect(() => {
    cancelCameraAnimation();
    setCamera(null);
    setSelectedNebula(null);
    setActiveSubClusterId(null);
    setHoveredSubClusterId(null);
    setFocusedKey(null);
    setHoveredStarKey(null);
    setRailMode('all');
  }, [scopeMode, hasHighDensity, authScope, cancelCameraAnimation]);

  React.useEffect(() => {
    setDrawerChallenge(null);
    setShareTarget(null);
    setShareDetail({});
  }, [authScope]);

  // Enrich the Starfield Share modal with full attempt scoring dimensions when opened.
  React.useEffect(() => {
    if (!active || !query || !verified || !shareTarget?.attempt?.id) return undefined;
    const targetAttempt = shareTarget.attempt;
    const targetKey = JSON.stringify([targetAttempt.challengeId, targetAttempt.id, targetAttempt.baseUrl || platformBase || '']);
    const abort = new AbortController();
    setShareDetail((previous) => ({ key: targetKey, attempt: previous.key === targetKey ? previous.attempt : undefined, busy: true }));
    void query({
      action: 'attempt',
      attemptId: targetAttempt.id,
      challengeId: targetAttempt.challengeId,
      includeScoringDetails: true,
      expectedAccountId: String(account),
      sync: false,
      ...(targetAttempt.baseUrl || platformBase ? { baseUrl: targetAttempt.baseUrl || platformBase } : {}),
    }, abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      if (result && result.ok !== false && Number(result.id) === targetAttempt.id) {
        setShareDetail({ key: targetKey, attempt: result, busy: false });
      } else {
        setShareDetail((previous) => (previous.key === targetKey ? { ...previous, busy: false } : previous));
      }
    }).catch(() => {
      if (!abort.signal.aborted) {
        setShareDetail((previous) => (previous.key === targetKey ? { ...previous, busy: false } : previous));
      }
    });
    return () => abort.abort();
  }, [active, query, verified, account, platformBase, shareTarget]);

  const animateCamera = React.useCallback((tx, ty, tz, duration = 420) => {
    cancelCameraAnimation();
    const target = { x: tx, y: ty, zoom: clamp(tz, zoomMin, zoomMax) };
    if (prefersReducedMotion() || typeof globalThis.requestAnimationFrame !== 'function' || duration <= 0) {
      setCamera(target);
      return;
    }
    const start = cameraRef.current;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const step = (nowMs) => {
      const cur = Number.isFinite(nowMs) ? nowMs : (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
      const p = clamp((cur - t0) / duration, 0, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      const next = {
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
        zoom: start.zoom + (target.zoom - start.zoom) * ease,
      };
      cameraRef.current = next;
      setCamera(next);
      if (p < 1) animFrameRef.current = globalThis.requestAnimationFrame(step);
      else animFrameRef.current = null;
    };
    animFrameRef.current = globalThis.requestAnimationFrame(step);
  }, [cancelCameraAnimation, zoomMin, zoomMax]);

  React.useEffect(() => cancelCameraAnimation, [cancelCameraAnimation]);

  // Drag pan + wheel zoom around cursor (re-binds when svg mounts after initializing gate / async load)
  const canvasReady = !initializing && entries.length > 0;
  React.useEffect(() => {
    const resetDrag = () => {
      dragRef.current.dragging = false;
      dragRef.current.moved = false;
      dragRef.current.suppressClick = false;
      setIsDragging(false);
    };
    const svg = svgRef.current;
    const win = svg?.ownerDocument?.defaultView ?? globalThis.window;
    if (!active || !canvasReady || !svg || typeof win?.addEventListener !== 'function') {
      resetDrag();
      return undefined;
    }
    const onMove = (event) => {
      if (!dragRef.current.dragging) return;
      const targetSvg = svgRef.current;
      if (!targetSvg) return;
      const dx = event.clientX - dragRef.current.lx;
      const dy = event.clientY - dragRef.current.ly;
      if (!dragRef.current.moved && Math.hypot(dx, dy) < 4) return;
      if (!dragRef.current.moved) {
        dragRef.current.moved = true;
        setIsDragging(true);
      }
      dragRef.current.lx = event.clientX;
      dragRef.current.ly = event.clientY;
      const rect = targetSvg.getBoundingClientRect();
      const scale = Math.min(rect.width / worldW, rect.height / worldH);
      if (!scale) return;
      const cam = cameraRef.current;
      const next = { x: cam.x - dx / (scale * cam.zoom), y: cam.y - dy / (scale * cam.zoom), zoom: cam.zoom };
      cameraRef.current = next;
      setCamera(next);
    };
    const onUp = () => {
      if (!dragRef.current.dragging) return;
      dragRef.current.dragging = false;
      if (dragRef.current.moved) {
        dragRef.current.suppressClick = true;
        setIsDragging(false);
      }
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
    win.addEventListener('blur', resetDrag);
    svg.addEventListener?.('lostpointercapture', onUp);
    return () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
      win.removeEventListener('blur', resetDrag);
      svg.removeEventListener?.('lostpointercapture', onUp);
      resetDrag();
    };
  }, [active, canvasReady, worldW, worldH]);

  React.useEffect(() => {
    const svg = svgRef.current;
    if (!active || !canvasReady || typeof svg?.addEventListener !== 'function') return undefined;
    const onWheel = (event) => {
      if (!event.deltaY) return;
      const rect = svg.getBoundingClientRect();
      const scale = Math.min(rect.width / worldW, rect.height / worldH);
      if (!scale) return;
      const cam = cameraRef.current;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const zoom = clamp(cam.zoom * Math.exp(-event.deltaY * unit * 0.0015), zoomMin, zoomMax);
      if (zoom === cam.zoom) return;
      event.preventDefault();
      cancelCameraAnimation();
      const dx = event.clientX - rect.left - rect.width / 2;
      const dy = event.clientY - rect.top - rect.height / 2;
      const shift = (1 / cam.zoom - 1 / zoom) / scale;
      const next = { x: cam.x + dx * shift, y: cam.y + dy * shift, zoom };
      cameraRef.current = next;
      setCamera(next);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [active, canvasReady, worldW, worldH, zoomMin, zoomMax, cancelCameraAnimation]);

  const maxRailWidth = React.useCallback(() => {
    const hostW = pageRef.current?.getBoundingClientRect?.().width;
    if (!hostW) return RAIL_WIDTH_MAX;
    return clamp(Math.floor(hostW * 0.56), RAIL_WIDTH_MIN, RAIL_WIDTH_MAX);
  }, []);

  const commitRailWidth = React.useCallback((nextWidth) => {
    const clamped = Math.round(clamp(nextWidth, RAIL_WIDTH_MIN, maxRailWidth()));
    railWidthRef.current = clamped;
    setRailWidth(clamped);
    writeStorageJson(RAIL_WIDTH_STORAGE_KEY, clamped);
  }, [maxRailWidth]);

  React.useEffect(() => {
    const resetRailDrag = () => {
      resizeRailRef.current.dragging = false;
      setResizingRail(false);
    };
    const page = pageRef.current;
    const win = page?.ownerDocument?.defaultView ?? globalThis.window;
    if (!active || typeof win?.addEventListener !== 'function') {
      resetRailDrag();
      return undefined;
    }
    const onMove = (event) => {
      if (!resizeRailRef.current.dragging) return;
      const delta = resizeRailRef.current.startX - event.clientX;
      const next = Math.round(clamp(resizeRailRef.current.startW + delta, RAIL_WIDTH_MIN, maxRailWidth()));
      railWidthRef.current = next;
      setRailWidth(next);
    };
    const onUp = () => {
      if (!resizeRailRef.current.dragging) return;
      resizeRailRef.current.dragging = false;
      setResizingRail(false);
      writeStorageJson(RAIL_WIDTH_STORAGE_KEY, railWidthRef.current);
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
    win.addEventListener('blur', onUp);
    page?.addEventListener?.('lostpointercapture', onUp);
    return () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
      win.removeEventListener('blur', onUp);
      page?.removeEventListener?.('lostpointercapture', onUp);
      resetRailDrag();
    };
  }, [active, maxRailWidth]);

  const z = camera.zoom;
  const vw = worldW / z;
  const vh = worldH / z;
  const viewBox = `${(camera.x - vw / 2).toFixed(1)} ${(camera.y - vh / 2).toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`;
  const activeNebulaId = railMode === 'nebula' ? selectedNebula : null;
  const semLevel = semanticZoomLevel(z, hasHighDensity);
  const labelAlpha = starfieldLabelAlphas(z, hasHighDensity);
  const showPeriods = labelAlpha.period > 0.04;
  const showTracks = labelAlpha.track > 0.04;
  const filamentAlpha = 0.14 + smoothstep(0.85, 1.35, z) * 0.42;
  const starScaleMorph = smoothstep(0.88, 1.34, z);

  // A wheel zoom can unmount the hovered callout without a mouseleave.
  React.useEffect(() => {
    if (!showPeriods) setHoveredSubClusterId(null);
  }, [showPeriods]);

  const nebulaById = new Map(layout.nebulae.map((nb) => [nb.id, nb]));
  const focusedStar = focusedKey ? layout.stars.find((s) => s.key === focusedKey) : null;
  const primaryDenseNebula = layout.nebulae.find((nb) => nb.highDensity && nb.id === selectedNebula)
    ?? layout.nebulae.find((nb) => nb.highDensity && focusedStar?.nebulae.includes(nb.id))
    ?? layout.nebulae.find((nb) => nb.highDensity)
    ?? null;
  const activeContextNebula = (selectedNebula ? nebulaById.get(selectedNebula) : null)
    ?? (focusedStar?.nebulae?.[0] ? nebulaById.get(focusedStar.nebulae[0]) : null)
    ?? primaryDenseNebula
    ?? layout.nebulae[0]
    ?? null;
  const activeSubCluster = primaryDenseNebula?.subClusters?.find((sc) => sc.id === activeSubClusterId)
    ?? primaryDenseNebula?.subClusters?.find((sc) => sc.id === focusedStar?.subClusterKey)
    ?? primaryDenseNebula?.subClusters?.[0]
    ?? null;

  const highDensityIds = React.useMemo(
    () => new Set(layout.nebulae.filter((nb) => nb.highDensity).map((nb) => nb.id)),
    [layout.nebulae],
  );
  const focusedStarKey = focusedStar?.key ?? null;
  const obstacles = React.useMemo(() => {
    const boxes = layout.nebulae.map((nb) => nb.pill);
    for (const nb of layout.nebulae) {
      for (const sc of nb.subClusters) {
        if (showPeriods) boxes.push(sc.callout);
        if (showTracks && sc.multiTrack) boxes.push(...sc.tracks.map((tr) => tr.caption));
      }
    }
    return boxes;
  }, [layout.nebulae, showPeriods, showTracks]);
  // Quantize the solver's viewport without rounding up across a semantic boundary.
  const labelZoom = Math.floor(z * 100) / 100;
  const labelCamX = Math.round(camera.x / 20) * 20;
  const labelCamY = Math.round(camera.y / 20) * 20;
  const scoreMetrics = activeNebulaId || railMode === 'challenge' ? metricsOf : null;
  const resolvedLabels = React.useMemo(() => resolveStarLabels(layout.stars, {
    z: labelZoom,
    camX: labelCamX,
    camY: labelCamY,
    worldW,
    worldH,
    focusedKey: focusedStarKey,
    hoveredKey: hoveredStarKey,
    activeNebulaId,
    highDensityIds,
    obstacles,
    scoreOf: scoreMetrics && ((star) => {
      const selected = activeNebulaId ? star.nebulae.includes(activeNebulaId) : star.key === focusedStarKey;
      return selected ? starScoreText(scoreMetrics(star.group)) : null;
    }),
    titleOf: starTitle,
    dimTitleOf: (star) => shortChallengeTitle(challengeDisplayTitle(star.group.challenge), 8),
  }), [layout.stars, labelZoom, labelCamX, labelCamY, worldW, worldH, focusedStarKey, hoveredStarKey, activeNebulaId, highDensityIds, obstacles, scoreMetrics, language]);

  const resetOverview = () => {
    setSelectedNebula(null);
    setActiveSubClusterId(null);
    setHoveredSubClusterId(null);
    setFocusedKey(null);
    setRailMode('all');
    animateCamera(fit.x, fit.y, fit.zoom, 420);
  };

  const selectStar = (star, { zoom = false } = {}) => {
    if (!star) return;
    setFocusedKey(star.key);
    if (selectedNebula && !star.nebulae.includes(selectedNebula)) setSelectedNebula(null);
    setActiveSubClusterId(star.subClusterKey ?? null);
    setRailMode(star.group.unlit ? 'unlit' : 'star');
    if (zoom) animateCamera(star.x, star.y, Math.min(zoomMax, Math.max(cameraRef.current.zoom, 1.48 * Math.min(worldScale, 1.65))), 420);
  };
  const flyToStar = (star) => selectStar(star, { zoom: true });

  const toggleNebula = (nebulaId) => {
    setActiveSubClusterId(null);
    if (railMode === 'nebula' && selectedNebula === nebulaId) {
      setSelectedNebula(null);
      setRailMode('all');
    } else {
      setSelectedNebula(nebulaId);
      setRailMode('nebula');
    }
  };

  const jumpLevel = (lv) => {
    if (lv === 0) {
      resetOverview();
      return;
    }
    if (lv === 1 && primaryDenseNebula) {
      setSelectedNebula(primaryDenseNebula.id);
      setActiveSubClusterId(null);
      setRailMode('nebula');
      animateCamera(primaryDenseNebula.cx, primaryDenseNebula.cy, 1.06, 420);
      return;
    }
    if (lv === 2) {
      if (hasHighDensity && activeSubCluster) {
        setActiveSubClusterId(activeSubCluster.id);
        animateCamera(activeSubCluster.x, activeSubCluster.y, Math.min(zoomMax, Math.max(1.46, 1.25 * worldScale)), 420);
        return;
      }
      if (activeContextNebula) {
        setSelectedNebula(activeContextNebula.id);
        setRailMode('nebula');
        animateCamera(activeContextNebula.cx, activeContextNebula.cy, Math.min(zoomMax, Math.max(1.36, 1.15 * worldScale)), 420);
      }
    }
  };

  const handleBlankClick = (event) => {
    if (dragRef.current.suppressClick) {
      dragRef.current.suppressClick = false;
      return;
    }
    if (event?.target?.closest?.('[data-star], [data-nebula], [data-subcluster-callout], button, a, input, select')) return;
    setSelectedNebula(null);
    setActiveSubClusterId(null);
    setFocusedKey(null);
    setRailMode('all');
  };

  const arcScale = worldW / WORLD_W;
  const outerCompassR = Number((490 * arcScale).toFixed(1));
  const compassTicks = Array.from({ length: 36 }, (_, idx) => {
    const a = (idx * 10 * Math.PI) / 180;
    const inner = idx % 3 === 0 ? outerCompassR - 10 : outerCompassR - 5;
    return {
      key: idx,
      x1: (worldW / 2 + Math.cos(a) * inner).toFixed(1),
      y1: (worldH / 2 + Math.sin(a) * inner).toFixed(1),
      x2: (worldW / 2 + Math.cos(a) * outerCompassR).toFixed(1),
      y2: (worldH / 2 + Math.sin(a) * outerCompassR).toFixed(1),
    };
  });

  const hoveredStar = hoveredStarKey ? layout.stars.find((s) => s.key === hoveredStarKey) : null;
  const hoveredMetrics = hoveredStar ? metricsOf(hoveredStar.group) : null;
  const levelChoices = hasHighDensity
    ? [[0, msg('星域', 'Galaxy')], [1, msg('分期', 'Periods')], [2, msg('星座', 'Constellations')]]
    : [[0, msg('星域', 'Galaxy')], [2, msg('星座', 'Constellations')]];

  return h('section', { ref: pageRef, className: 'pg-starfield-page', 'data-starfield-page': 'true', 'data-resizing-rail': resizingRail ? 'true' : undefined, 'aria-label': msg('参赛星海', 'Participation starfield') },
    h('style', null, starfieldCss),
    h('div', { className: 'pg-starfield-main' },
      h('div', { className: 'pg-starfield-toolbar' },
        h('div', { className: 'pg-starfield-zoom-group' },
          h('div', { className: 'pg-starfield-scope-seg', role: 'group', 'aria-label': msg('星海数据范围', 'Starfield data scope') },
            h('button', {
              type: 'button',
              className: 'pg-starfield-seg-btn',
              'data-scope-btn': 'account',
              'aria-pressed': scopeMode === 'account',
              disabled: !verified,
              title: verified ? msg('融合全账号提交与本地工作区任务', 'Merge account-wide submissions with local workspace tasks') : msg('登录后可查看跨工作区与终端全量战绩', 'Sign in to view account-wide submissions'),
              onClick: () => setScopeChoice('account'),
            }, msg('全部账号战绩', 'Account-wide')),
            h('button', {
              type: 'button',
              className: 'pg-starfield-seg-btn',
              'data-scope-btn': 'workspace',
              'aria-pressed': scopeMode === 'workspace',
              onClick: () => setScopeChoice('workspace'),
            }, msg('仅当前工作区', 'This workspace'))),
          entries.length ? h('div', { className: 'pg-starfield-level-seg', role: 'group', 'aria-label': msg('语义缩放层级', 'Semantic zoom levels') },
            levelChoices.map(([lv, label]) => h('button', {
              key: lv,
              type: 'button',
              className: 'pg-starfield-seg-btn',
              'data-level-btn': lv,
              'aria-pressed': semLevel === lv,
              onClick: () => jumpLevel(lv),
            }, label))) : null,
          entries.length ? h('label', { className: 'pg-starfield-zoom-label' },
            h('span', null, msg('缩放', 'Zoom')),
            h('input', {
              type: 'range',
              className: 'pg-starfield-zoom-slider',
              min: zoomMin,
              max: zoomMax,
              step: 0.01,
              value: Number(z.toFixed(2)),
              'aria-label': msg('画布缩放', 'Canvas zoom'),
              onChange: (event) => {
                cancelCameraAnimation();
                const nextZoom = clamp(Number(event.target.value), zoomMin, zoomMax);
                const next = { ...(cameraRef.current ?? fit), zoom: nextZoom };
                cameraRef.current = next;
                setCamera(next);
              },
            }),
            h('span', { className: 'pg-starfield-zoom-readout', 'data-zoom-readout': 'true' }, `${z.toFixed(2)}x`)) : null),
        h('div', { className: 'pg-starfield-actions' },
          entries.length ? h('button', {
            type: 'button',
            className: 'pg-starfield-cam-btn',
            'aria-pressed': showUnlit,
            onClick: () => {
              setShowUnlit((prev) => !prev);
              if (railMode === 'unlit') { setFocusedKey(null); setRailMode('all'); }
            },
          }, msg('未做暗星', 'Unlit stars')) : null,
          entries.length ? h('button', {
            type: 'button',
            className: 'pg-starfield-cam-btn',
            'data-action': 'reset-view',
            onClick: resetOverview,
          }, msg('全景复位', 'Reset view')) : null)),

      entries.length && (semLevel >= 1 || Boolean(selectedNebula)) ? h('nav', { className: 'pg-starfield-breadcrumb', 'aria-label': msg('星海层级导航', 'Starfield hierarchy') },
        h('button', { type: 'button', className: 'pg-starfield-crumb-btn', onClick: () => jumpLevel(0) }, msg('星海全景', 'Overview')),
        activeContextNebula ? h(React.Fragment, null,
          h('span', { className: 'pg-starfield-crumb-sep', 'aria-hidden': true }, '/'),
          h('button', {
            type: 'button',
            className: 'pg-starfield-crumb-btn',
            'aria-current': (!hasHighDensity || semLevel === 1) ? 'location' : undefined,
            onClick: () => jumpLevel(hasHighDensity ? 1 : 2),
          }, nebulaDisplayName(activeContextNebula))) : null,
        hasHighDensity && semLevel >= 2 && activeSubCluster ? h(React.Fragment, null,
          h('span', { className: 'pg-starfield-crumb-sep', 'aria-hidden': true }, '/'),
          h('button', {
            type: 'button',
            className: 'pg-starfield-crumb-btn',
            'aria-current': 'location',
            onClick: () => jumpLevel(2),
          }, msg(...activeSubCluster.labelPair))) : null) : null,

      verified && scopeMode === 'account' && accountEvidenceError ? h('div', {
        className: 'pg-starfield-evidence-notice',
        role: 'status',
        'data-account-evidence-notice': 'true',
        'data-fallback-mode': hasCachedAccountEvidence ? 'cached' : 'local',
        'data-error-code': accountEvidenceError.code,
      },
      h('span', { className: 'pg-starfield-evidence-notice-text' },
        h('span', { className: 'pg-starfield-evidence-notice-dot', 'aria-hidden': true }),
        h('span', null, accountEvidenceNoticeText(accountEvidenceError.code, hasCachedAccountEvidence))),
      h('button', {
        type: 'button',
        className: 'pg-starfield-evidence-retry',
        'data-action': 'retry-account-evidence',
        disabled: accountEvidenceRetrying,
        onClick: retryAccountEvidence,
      }, accountEvidenceRetrying ? msg('正在重试…', 'Retrying…') : msg('重试加载', 'Retry'))) : null,

      initializing ? h('div', { className: 'pg-starfield-loading', 'data-starfield-loading': 'true' },
        h('strong', null, msg('正在整理星海…', 'Gathering your starfield…'))) : entries.length ? h('div', { className: 'pg-starfield-stage', 'data-starfield': 'true', 'data-semantic-level': semLevel },
        h(StarfieldQuickSearch, { key: `${authScope}:${scopeMode}`, layout, catalogs: competitionCatalogs, selectedNebulaId: selectedNebula, metricsOf, onSelect: flyToStar }),
        h('svg', {
          ref: svgRef,
          className: 'pg-star-svg',
          viewBox,
          'data-dragging': isDragging ? 'true' : undefined,
          role: 'region',
          'aria-label': msg('参赛星海画布', 'Participation starfield canvas'),
          onPointerDown: (event) => {
            if (event.button && event.button !== 0) return;
            dragRef.current = { dragging: true, moved: false, suppressClick: false, lx: event.clientX, ly: event.clientY };
          },
          onClick: handleBlankClick,
        },
        h('defs', null,
          h('radialGradient', { id: `${markerPrefix}-light` },
            h('stop', { stopColor: '#fffdf8', stopOpacity: 0.9 }),
            h('stop', { offset: 1, stopColor: '#fffdf8', stopOpacity: 0 }))),
        h('g', { fill: 'none', stroke: 'var(--pg-atlas-arc)', strokeWidth: 0.85, pointerEvents: 'none', 'aria-hidden': true },
          [132, 242, 358, 490, 640].map((r) => h('circle', { key: r, cx: worldW / 2, cy: worldH / 2, r: Number((r * arcScale).toFixed(1)) })),
          compassTicks.map((tick) => h('line', { key: `t-${tick.key}`, x1: tick.x1, y1: tick.y1, x2: tick.x2, y2: tick.y2, strokeWidth: tick.key % 3 === 0 ? 1.1 : 0.7 })),
          h('ellipse', { cx: worldW / 2, cy: worldH / 2, rx: Number((690 * arcScale).toFixed(1)), ry: Number((186 * (worldH / WORLD_H)).toFixed(1)), transform: `rotate(-23 ${worldW / 2} ${worldH / 2})` }),
          h('path', { d: `M${-400} ${worldH / 2}H${worldW + 400}M${worldW / 2} ${-260}V${worldH + 260}` })),
        h('g', { className: 'pg-star-bg-dust', 'aria-hidden': true },
          BG_DUST.map((dot) => h('circle', {
            key: dot.key, cx: (dot.x * arcScale).toFixed(1), cy: (dot.y * (worldH / WORLD_H)).toFixed(1), r: dot.r,
            fill: 'var(--pg-star-muted)', className: 'pg-star-twinkle', style: { animationDelay: dot.delay }, pointerEvents: 'none',
          }))),
        h('g', { className: 'pg-star-nebulae' },
          layout.nebulae.map((nb, index) => {
            const isActive = activeNebulaId === nb.id;
            const isDimmed = Boolean(activeNebulaId && !isActive);
            const glow = `${markerPrefix}-gas-${index}`;
            const solo = nb.tier === 1;
            const center = solo ? nb.members[0] : { x: nb.cx, y: nb.cy };
            const rx = solo ? 54 : (nb.bounds.maxX - nb.bounds.minX) * 0.72;
            const ry = solo ? 54 : (nb.bounds.maxY - nb.bounds.minY) * 0.72;
            const { pillName, pillMeta, pillText, pillW } = nb;
            const pillScale = Number(clamp(vw / 1280, 1, 2).toFixed(3));
            const dotOffsetX = -Math.min(pillW / 2 - 8, estimateTextWidth(pillName, 13) / 2 + 9);
            return h('g', {
              key: nb.id,
              'data-nebula': nb.id,
              'data-high-density': nb.highDensity ? 'true' : undefined,
              'data-active': isActive ? 'true' : undefined,
              'data-dimmed': isDimmed ? 'true' : undefined,
              className: 'pg-star-fade',
              style: { '--pg-nebula-color': nb.color, opacity: isDimmed ? 0.18 : 1 },
              onClick: (event) => {
                event?.stopPropagation?.();
                if (dragRef.current.suppressClick) { dragRef.current.suppressClick = false; return; }
                toggleNebula(nb.id);
              },
            },
            h('path', { d: nb.path, className: 'pg-nebula-hull', 'data-nb-hull': nb.id, fill: 'transparent' }),
            h('defs', null, h('radialGradient', { id: glow },
              [0.5, 0.36, 0.22, 0.1, 0].map((stopOpacity, i) => h('stop', { key: i, offset: i / 4, stopColor: nb.color, stopOpacity })))),
            h('g', { pointerEvents: 'none', className: 'pg-atlas-gas' },
              (solo ? [[0, 0, 1]] : [[0, 0, 1], [-0.46, -0.16, 0.63], [0.4, 0.26, 0.7], [0.22, -0.38, 0.52]]).map(([ox, oy, k], i) =>
                h('ellipse', { key: i, cx: center.x + rx * ox, cy: center.y + ry * oy, rx: rx * k, ry: ry * k, fill: `url(#${glow})` }))),
            solo ? [42, 54].map((r) => h('circle', { key: r, cx: center.x, cy: center.y, r, fill: 'none', pointerEvents: 'none', stroke: nb.color, strokeWidth: 0.75, opacity: 0.45, strokeDasharray: r === 42 ? '2 6' : undefined })) : null,
            h('g', { pointerEvents: 'none', fill: nb.color, opacity: 0.55 },
              nb.dust.map(({ x, y }, i) => h('circle', { key: i, cx: x, cy: y, r: 0.8 + (i % 3) * 0.25 }))),
            nb.highDensity && nb.subClusterWeb?.length ? h('g', {
              pointerEvents: 'none', stroke: nb.color, strokeWidth: 0.9,
              opacity: semLevel === 0 ? 0.16 : semLevel === 1 ? 0.28 : 0.12,
            }, nb.subClusterWeb.map((line) => h('line', { key: line.key, x1: line.x1.toFixed(1), y1: line.y1.toFixed(1), x2: line.x2.toFixed(1), y2: line.y2.toFixed(1) }))) : null,
            nb.highDensity && nb.subClusters?.length
              ? nb.subClusters.map((sc) => {
                const scHovered = hoveredSubClusterId === sc.id;
                const siblingHovered = Boolean(hoveredSubClusterId && hoveredSubClusterId.startsWith(`${nb.id}:`) && !scHovered);
                return h('g', { key: sc.id, 'data-subcluster': sc.id, className: 'pg-star-fade', style: { opacity: siblingHovered ? 0.3 : 1 } },
                  sc.tracks.map((tr) => h('g', { key: tr.key },
                    tr.edges?.length ? h('g', {
                      pointerEvents: 'none', stroke: nb.color, strokeWidth: scHovered ? 1.2 : 0.85,
                      opacity: scHovered ? 0.72 : filamentAlpha.toFixed(2),
                    }, tr.edges.map((line) => h('line', { key: line.key, x1: line.x1.toFixed(1), y1: line.y1.toFixed(1), x2: line.x2.toFixed(1), y2: line.y2.toFixed(1) }))) : null,
                    sc.multiTrack && showTracks ? h('text', {
                      'data-track-caption': tr.key, x: tr.captionX.toFixed(1), y: tr.captionY.toFixed(1), textAnchor: 'middle',
                      className: 'pg-atlas-track-caption pg-star-fade', style: { opacity: (labelAlpha.track * 0.88).toFixed(2) },
                    }, tr.captionText) : null)),
                  showPeriods ? h('g', {
                    'data-subcluster-callout': sc.id, className: 'pg-atlas-callout pg-star-fade', role: 'button', tabIndex: 0,
                    'aria-label': `${sc.calloutTitle} · ${sc.calloutMeta}`, style: { opacity: labelAlpha.period.toFixed(2) },
                    onMouseEnter: () => setHoveredSubClusterId(sc.id),
                    onMouseLeave: () => setHoveredSubClusterId((prev) => (prev === sc.id ? null : prev)),
                    onClick: (event) => {
                      event?.stopPropagation?.();
                      if (dragRef.current.suppressClick) { dragRef.current.suppressClick = false; return; }
                      setHoveredSubClusterId(null);
                      setSelectedNebula(nb.id);
                      setActiveSubClusterId(sc.id);
                      setRailMode('nebula');
                      animateCamera(sc.x, sc.y, 1.46, 420);
                    },
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      event.stopPropagation();
                      setSelectedNebula(nb.id);
                      setActiveSubClusterId(sc.id);
                      setRailMode('nebula');
                      animateCamera(sc.x, sc.y, 1.46, 420);
                    },
                  },
                  h('circle', { cx: sc.x.toFixed(1), cy: sc.y.toFixed(1), r: sc.multiTrack ? 96 : 64, fill: 'transparent' }),
                  h('text', { x: sc.calloutX.toFixed(1), y: sc.calloutY.toFixed(1), textAnchor: 'middle', className: 'pg-atlas-callout-title' }, sc.calloutTitle),
                  h('text', { x: sc.calloutX.toFixed(1), y: (sc.calloutY + 14).toFixed(1), textAnchor: 'middle', className: 'pg-atlas-callout-meta' }, sc.calloutMeta)) : null);
              })
              : h('g', { 'data-nb-threads': nb.id, className: 'pg-star-fade', pointerEvents: 'none' },
                nb.threads.map((line) => h('line', { key: line.key, x1: line.x1.toFixed(1), y1: line.y1.toFixed(1), x2: line.x2.toFixed(1), y2: line.y2.toFixed(1), stroke: nb.color, strokeWidth: 0.95 }))),
            h('g', {
              'data-nb-pill': nb.id,
              className: 'pg-nebula-pill pg-star-fade',
              role: 'button',
              tabIndex: 0,
              'aria-pressed': isActive,
              'aria-label': pillText,
              transform: `translate(${nb.labelX.toFixed(1)} ${nb.labelY.toFixed(1)}) scale(${pillScale})`,
              onClick: nb.highDensity && semLevel === 0 ? (event) => {
                event?.stopPropagation?.();
                if (dragRef.current.suppressClick) { dragRef.current.suppressClick = false; return; }
                setSelectedNebula(nb.id);
                setActiveSubClusterId(null);
                setRailMode('nebula');
                animateCamera(nb.cx, nb.cy, 1.06, 420);
              } : undefined,
              onKeyDown: (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.stopPropagation();
                toggleNebula(nb.id);
              },
            },
            h('rect', { x: (-pillW / 2).toFixed(1), y: '-17', width: pillW.toFixed(1), height: 33, rx: 8, className: 'pg-nebula-pill-hit' }),
            h('circle', {
              cx: dotOffsetX.toFixed(1),
              cy: '-5',
              r: isActive ? 4 : 3.4,
              fill: nb.color,
            }),
            h('text', { x: '5', y: '-1', textAnchor: 'middle', className: 'pg-atlas-nebula-title' }, pillName),
            h('text', { x: '0', y: '12', textAnchor: 'middle', className: 'pg-atlas-nebula-sub' }, pillMeta)));
          })),
        h('g', { className: 'pg-star-nodes' },
          layout.stars.map((star) => {
            const isActive = star.status !== 'done';
            const isFocused = star.key === focusedStar?.key;
            const isOverlap = star.nebulae.length > 1;
            const inComp = !activeNebulaId || star.nebulae.includes(activeNebulaId);
            const inDense = star.nebulae.some((id) => highDensityIds.has(id));
            const hoveredSiblingCluster = Boolean(hoveredSubClusterId && inDense && star.subClusterKey
              && hoveredSubClusterId.split(':')[0] === star.subClusterKey.split(':')[0]
              && hoveredSubClusterId !== star.subClusterKey);
            const finalOp = hoveredSiblingCluster ? 0.3 : (inComp ? 1 : 0.18);
            if (star.group.unlit) {
              const title = challengeDisplayTitle(star.group.challenge);
              const dimLbl = resolvedLabels.get(star.key);
              const pick = (event) => {
                event?.stopPropagation?.();
                if (!dragRef.current.suppressClick) selectStar(star);
                dragRef.current.suppressClick = false;
              };
              return h('g', {
                key: star.key, transform: `translate(${star.x} ${star.y})`, className: 'pg-atlas-dim',
                'data-unlit': star.group.challenge.id, 'data-star': star.key, 'data-challenge-key': star.key,
                'data-focused': isFocused ? 'true' : undefined,
                role: 'button', tabIndex: 0, 'aria-label': title, 'aria-pressed': isFocused, opacity: finalOp,
                onMouseEnter: () => setHoveredStarKey(star.key),
                onMouseLeave: () => setHoveredStarKey((prev) => (prev === star.key ? null : prev)),
                onClick: pick,
                onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(event); } },
              },
              h('title', null, msg(`${title} · 点击查看未做赛题`, `${title} · Inspect unlit challenge`)),
              h('circle', { r: 12, fill: 'transparent' }),
              h('path', { d: 'M0 -3.2 Q0.55 -0.55 2.7 0 Q0.55 0.55 0 3.2 Q-0.55 0.55 -2.7 0 Q-0.55 -0.55 0 -3.2', opacity: isFocused ? 1 : 0.62 }),
              dimLbl ? h('text', { x: (dimLbl.x - star.x).toFixed(1), y: (dimLbl.y - star.y).toFixed(1), fontSize: dimLbl.fontSize, textAnchor: 'middle', className: 'pg-star-sub' }, dimLbl.text) : null);
            }
            const toneColor = statusStrokeVar(star.status);
            const metrics = metricsOf(star.group);
            const progress = scoreProgressOf(metrics);
            const hasProgressTrack = progress !== null;
            const pct = progress ? progress.pct : null;
            const showProgressArc = progress !== null && (progress.mode === 'sota' || progress.pct > 0);
            const morph = inDense ? starScaleMorph : 1;
            const ringAlpha = inDense ? 0.32 + 0.68 * smoothstep(0.25, 0.82, morph) : 1;
            const r = isActive ? 10.5 : 8.5;
            const circ = 2 * Math.PI * r;
            const coreS = inDense
              ? (isActive ? (5.2 + morph * 2.4) : (3.3 + ((pct ?? 0) > 0.85 ? 0.9 : 0) + morph * 3.8))
              : 8;
            const coreQ = (coreS * 0.15).toFixed(2);
            const coreW = (coreS * 0.88).toFixed(1);
            const coreH = coreS.toFixed(1);
            const fullTitle = challengeDisplayTitle(star.group.challenge);
            const labelPlacement = resolvedLabels.get(star.key);
            const titleAlpha = labelPlacement?.emphasized ? 1 : inDense ? labelAlpha.dense : labelAlpha.sparse;
            const score = labelPlacement?.score;
            return h('g', {
              key: star.key, className: 'pg-star-group', 'data-star': star.key, 'data-challenge-key': star.key,
              'data-challenge-id': star.group.challenge.id, 'data-status': star.status,
              'data-overlap': isOverlap ? 'true' : undefined, 'data-focused': isFocused ? 'true' : undefined,
              role: 'button', tabIndex: 0, 'aria-pressed': isFocused && railMode === 'star',
              'aria-label': `${fullTitle} · ${starScoreText(metrics)}`, style: { opacity: finalOp.toFixed(2) },
              onMouseEnter: () => setHoveredStarKey(star.key),
              onMouseLeave: () => setHoveredStarKey((prev) => (prev === star.key ? null : prev)),
              onClick: (event) => {
                event?.stopPropagation?.();
                if (dragRef.current.suppressClick) { dragRef.current.suppressClick = false; return; }
                selectStar(star);
              },
              onKeyDown: (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                selectStar(star);
              },
            },
            h('circle', { cx: star.x.toFixed(1), cy: star.y.toFixed(1), r: morph > 0.5 ? 26 : 16, fill: 'transparent', pointerEvents: 'all' }),
            h('g', { className: 'pg-star-visual' },
              h('circle', { cx: star.x, cy: star.y, r: inDense ? (9 + morph * 15) : 25, fill: `url(#${markerPrefix}-light)`, opacity: inDense ? (0.26 + morph * 0.16) : 0.42 }),
              star.status === 'running' ? h('circle', { cx: star.x.toFixed(1), cy: star.y.toFixed(1), r: inDense ? (6 + morph * 6) : 12, fill: 'none', stroke: toneColor, strokeWidth: 1.3, className: 'pg-star-pulse' }) : null,
              h('circle', {
                cx: star.x.toFixed(1), cy: star.y.toFixed(1), r, fill: 'var(--pg-star-card-bg)',
                stroke: hasProgressTrack ? 'var(--pg-track)' : toneColor, style: { '--pg-tone': toneColor },
                strokeOpacity: hasProgressTrack ? 0.44 : (isActive ? 0.58 : 0.38),
                opacity: ringAlpha < 1 ? ringAlpha.toFixed(2) : undefined, strokeWidth: 1.8,
              }),
              showProgressArc ? h('circle', {
                cx: star.x.toFixed(1), cy: star.y.toFixed(1), r, fill: 'none', stroke: toneColor, strokeWidth: 2, strokeLinecap: 'round',
                opacity: ringAlpha < 1 ? ringAlpha.toFixed(2) : undefined,
                strokeDasharray: `${(circ * pct).toFixed(1)} ${circ.toFixed(1)}`,
                transform: `rotate(-90 ${star.x.toFixed(1)} ${star.y.toFixed(1)})`,
                ...(progress.mode === 'sota'
                  ? { 'data-sota-arc': Math.round(pct * 100) }
                  : { 'data-score-arc': Math.round(pct * 100) }),
              }) : null,
              h('path', { transform: `translate(${star.x} ${star.y})`, fill: toneColor,
                d: `M0 -${coreH} Q${coreQ} -${coreQ} ${coreW} 0 Q${coreQ} ${coreQ} 0 ${coreH} Q-${coreQ} ${coreQ} -${coreW} 0 Q-${coreQ} -${coreQ} 0 -${coreH}` }),
              isOverlap && ringAlpha > 0.04 ? h('circle', { cx: star.x.toFixed(1), cy: star.y.toFixed(1), r: isActive ? 15.5 : 13, fill: 'none', stroke: 'var(--pg-star-text)', strokeOpacity: (0.34 * ringAlpha).toFixed(2), strokeWidth: 0.9 }) : null,
              h('circle', { 'data-sel-ring': star.key, cx: star.x.toFixed(1), cy: star.y.toFixed(1), r: 18.5, fill: 'none', stroke: toneColor, strokeWidth: 1.6, className: 'pg-star-fade', style: { opacity: isFocused && railMode === 'star' && ringAlpha > 0.4 ? 1 : 0 } })),
            labelPlacement ? h('text', {
              x: labelPlacement.x.toFixed(1), y: labelPlacement.y.toFixed(1), textAnchor: 'middle',
              fontSize: labelPlacement.fontSize, fontWeight: 700, className: 'pg-star-label pg-star-fade',
              style: { opacity: titleAlpha.toFixed(2) },
            }, labelPlacement.text) : null,
            score && ringAlpha > 0.6 ? h('text', {
              x: star.x.toFixed(1), y: score.y.toFixed(1), textAnchor: 'middle', fill: 'var(--pg-star-muted)', fontSize: 9.5,
              className: 'pg-star-sub pg-star-fade', style: { opacity: (titleAlpha * 0.92).toFixed(2) },
            }, score.text) : null);
          }))),
        hoveredStar ? h('div', { className: 'pg-star-hover-pill', role: 'status' },
          h('div', { className: 'pg-star-hover-title' }, challengeDisplayTitle(hoveredStar.group.challenge)),
          h('div', { className: 'pg-star-hover-series' }, hoveredStar.nebulae.map((id) => nebulaById.get(id)).filter(Boolean).map(nebulaDisplayName).join(' ∩ ')),
          h('div', { className: 'pg-star-hover-metrics' },
            hoveredStar.group.unlit
              ? msg('未做赛题 · 点击查看题面', 'Unlit challenge · Click to inspect')
              : [
                hoveredMetrics.submissionCount > 0 ? msg(`提交 ${hoveredMetrics.submissionCount} 次`, `${hoveredMetrics.submissionCount} subs`) : msg('本地探索中', 'Local work'),
                Number.isFinite(hoveredMetrics.bestScore)
                  ? Number.isFinite(hoveredMetrics.sota)
                    ? msg(`最佳 ${formatScore(hoveredMetrics.bestScore, 2)} / SOTA ${formatScore(hoveredMetrics.sota, 2)}`, `Best ${formatScore(hoveredMetrics.bestScore, 2)} / SOTA ${formatScore(hoveredMetrics.sota, 2)}`)
                    : msg(`最佳 ${formatScore(hoveredMetrics.bestScore, 2)}`, `Best ${formatScore(hoveredMetrics.bestScore, 2)}`)
                  : Number.isFinite(hoveredMetrics.sota) ? `SOTA ${formatScore(hoveredMetrics.sota, 2)}` : null,
              ].filter(Boolean).join(' · '))) : null,
        h('div', { className: 'pg-star-legend', 'aria-hidden': true },
          h('span', { className: 'pg-star-legend-item' }, h('span', { className: 'pg-star-legend-dot', 'data-tone': 'running' }), msg('运行中', 'Running')),
          h('span', { className: 'pg-star-legend-item' }, h('span', { className: 'pg-star-legend-dot', 'data-tone': 'done' }), msg('已点亮', 'Lit'))))
        : h('div', { className: 'pg-starfield-empty' },
          h('strong', null, scopeMode === 'workspace' && !verified
            ? msg('当前工作区暂无点亮赛题', 'No lit challenges in this workspace yet')
            : msg('暂无已点亮的参赛赛题', 'No lit challenges yet')),
          h('p', { style: { margin: 0, maxWidth: 420 } },
            !verified
              ? msg('登录后将自动融合全账号在各工作区与终端的提交战绩，或先去赛题库挑一题开始参赛。', 'Sign in to merge account-wide submissions, or pick a challenge from the catalog to start.')
              : msg('在赛题库挑一道赛题交给主控，或完成一次提交后，这里将点亮你的参赛星海。', 'Start a challenge from the catalog or submit a solution to light up your starfield.')),
          onBrowseCatalog ? h('button', { type: 'button', className: 'pg-button pg-primary', onClick: () => onBrowseCatalog() }, msg('浏览赛题库', 'Browse challenges')) : null)),

    h('div', {
      className: 'pg-starfield-splitter',
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': msg('调节主栏与侧边栏宽度', 'Resize starfield and inspector width'),
      'aria-valuemin': RAIL_WIDTH_MIN,
      'aria-valuemax': RAIL_WIDTH_MAX,
      'aria-valuenow': railWidth,
      'data-dragging': resizingRail ? 'true' : undefined,
      tabIndex: 0,
      title: msg('左右拖动调节宽度，双击复位', 'Drag to resize, double-click to reset'),
      onPointerDown: (event) => {
        if (event.button && event.button !== 0) return;
        event.preventDefault();
        resizeRailRef.current = { dragging: true, startX: event.clientX, startW: railWidthRef.current };
        setResizingRail(true);
      },
      onDoubleClick: () => commitRailWidth(RAIL_WIDTH_DEFAULT),
      onKeyDown: (event) => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); commitRailWidth(railWidthRef.current + 24); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); commitRailWidth(railWidthRef.current - 24); }
        else if (event.key === 'Home') { event.preventDefault(); commitRailWidth(RAIL_WIDTH_MIN); }
        else if (event.key === 'End') { event.preventDefault(); commitRailWidth(maxRailWidth()); }
      },
    }),

    h('aside', { className: 'pg-starfield-rail', style: { width: `${railWidth}px` }, 'aria-label': msg('星海战绩检查器', 'Starfield achievement inspector') },
      h('header', { className: 'pg-starfield-rail-head' },
        h('h2', null, msg('星海战绩检查器', 'Starfield inspector')),
        h('span', { className: 'pg-badge' }, scopeMode === 'account' ? msg('全账号融合', 'Account-wide') : msg('当前工作区', 'Workspace'))),
      h(StarfieldInspectorRail, {
        layout,
        mode: railMode,
        selectedNebulaId: selectedNebula,
        focusedStarKey: focusedKey,
        metricsOf,
        showUnlit,
        onSelectChallenge: flyToStar,
        onSelectNebula: (id) => { setSelectedNebula(id); setRailMode('nebula'); },
        onResetScope: () => {
          if ((railMode === 'star' || railMode === 'unlit') && selectedNebula) {
            setFocusedKey(null);
            setRailMode('nebula');
          } else {
            resetOverview();
          }
        },
        onOpenSubmissions,
        onOpenStatement: (ch) => setDrawerChallenge(ch),
        onShareChallenge: (payload) => setShareTarget(payload),
        onHandoffChallenge,
        onOpenController,
        onBrowseCatalog,
      })),

    drawerChallenge ? h(ChallengeDetailDrawer, {
      challenge: drawerChallenge,
      query,
      renderFactorySlot,
      handoff,
      requestTask,
      account,
      baseUrl: drawerChallenge.baseUrl || platformBase,
      close: () => setDrawerChallenge(null),
    }) : null,

    shareTarget ? (() => {
      const targetAttempt = shareTarget.attempt;
      const targetKey = JSON.stringify([targetAttempt.challengeId, targetAttempt.id, targetAttempt.baseUrl || platformBase || '']);
      const liveAttempts = shareTarget.starKey ? (attemptsByKey.get(shareTarget.starKey) ?? []) : [];
      const liveMatch = targetAttempt?.id != null
        ? liveAttempts.find((item) => item?.id != null && String(item.id) === String(targetAttempt.id))
        : undefined;
      const baseAttempt = mergeFresherAttempt(targetAttempt, liveMatch);
      const enriched = shareDetail.key === targetKey ? shareDetail.attempt : undefined;
      const mergedAttempt = mergeFresherAttempt(baseAttempt, enriched);
      const shareDims = scoreDimensions(mergedAttempt);
      const liveSota = shareTarget.starKey ? sotaByKey.get(shareTarget.starKey)?.score : undefined;
      const shareTopScore = Number.isFinite(liveSota) ? liveSota : shareTarget.topScore;
      const loadingDetail = Boolean(shareDetail.key === targetKey && shareDetail.busy && !enriched);
      const hasUnloadedAttempts = Number.isFinite(shareTarget.submissionCount) && shareTarget.submissionCount > liveAttempts.length;
      const shareHistoryPartial = Boolean(accountEvidencePartial || hasUnloadedAttempts);
      const shareScoreHistory = liveAttempts.length
        ? buildScoreHistoryFromAttempts(liveAttempts, mergedAttempt, { partial: shareHistoryPartial })
        : (Array.isArray(shareTarget.scoreHistory) && shareTarget.scoreHistory.length
          ? shareTarget.scoreHistory
          : buildScoreHistoryFromAttempts([], mergedAttempt, { partial: shareHistoryPartial }));
      const mergedScore = attemptScore(mergedAttempt).finalScore;
      const shareCompetition = Array.isArray(shareTarget.series) && shareTarget.series.length
        ? shareTarget.series.map(nebulaDisplayName).filter(Boolean).join(' · ')
        : shareTarget.competitionName;
      const shareKey = JSON.stringify([
        targetKey,
        mergedScore,
        mergedAttempt.scoringState?.scoreMax,
        shareTopScore,
        shareDims,
        shareCompetition,
        shareScoreHistory,
        shareHistoryPartial,
        loadingDetail,
        language,
      ]);
      return h(ShareCardModal, buildScorecardShareModalProps({
        attempt: mergedAttempt,
        topScore: shareTopScore,
        dimensions: shareDims,
        competitionName: shareCompetition,
        liveMemberships,
        scoreHistory: shareScoreHistory,
        scoreHistoryPartial: shareHistoryPartial,
        subtitle: `${challengeDisplayTitle(shareTarget.challenge)} · #${mergedAttempt.id}`,
        loading: loadingDetail,
        renderKey: shareKey,
        onClose: () => { setShareTarget(null); setShareDetail({}); },
      }));
    })() : null);
}
