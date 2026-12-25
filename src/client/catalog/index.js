import { currentLanguage, msg, usePluginLanguage } from '../shared/preferences.js';
import * as React from 'react';
import { h } from '../shared/react.js';
import { BookmarkButton, BookmarkStar, useBookmarks } from '../shared/bookmarks.js';
import { openWebButton, statusTone } from '../shared/display.js';
import { locales } from '../shared/locale.js';
import { challengeLifecycleState } from '../../../lib/task/evidence.js';
import { ChallengeDetailDrawer, DispatchChallengeButton } from './detail.js';
import { challengeLifecycleNotice } from './lifecycle.js';
import { DeadlineRail, challengeTarget, scheduleTarget } from './deadlines.js';
import { challengeProgress, progressSummary, revisitFromProgress } from './progress.js';
import { useChallengeDetailProgress } from './detail-progress.js';
import { catalogCss } from './styles.js';

// The competition selector. The Host returns built-in competitions (queried by `competition`) and API
// seasons the table lacks (queried by `season`); the select value says which. A bare value is a season slug.
const competitionGroups = () => [['live', msg('进行中', 'Live')], ['upcoming', msg('即将开始', 'Upcoming')], ['ended', msg('已结束', 'Ended')]];

const COMPETITION_TONES = { live: 'success', upcoming: 'warning' };

const competitionStatusText = (status) => (competitionGroups().find(([key]) => key === status) || [])[1] || '';

const competitionValue = (item) => (item.kind === 'season' ? `season:${item.season}` : `competition:${item.id}`);

function scheduleText(value) {
  if (!value || currentLanguage() === 'zh') return value;
  return value.replace('日期待定', 'Dates to be announced').replace(/^至 /, 'Until ').replace(/ 起/g, ' onward')
    .replaceAll('第一期', 'Period 1').replaceAll('第二期', 'Period 2').replaceAll('第三期', 'Period 3')
    .replaceAll('科学挑战', 'Science challenge').replaceAll('学术效率', 'Academic efficiency')
    .replaceAll('第一季', 'Season 1').replaceAll('第二季', 'Season 2').replace('每周计分轮，共 6 轮', '6 weekly scoring rounds');
}

const competitionName = (item) => item && (msg(item.nameZh || item.name, item.nameEn || item.name || item.nameZh) || item.id);
const periodName = (item) => item && (msg(item.labelZh, item.labelEn
  || (/^第[一二三四五六七八九十百\d]+期$/.test(item.labelZh) && /^\d+$/.test(item.slug) ? `Period ${item.slug}` : scheduleText(item.labelZh))) || item.slug);
const competitionLabel = (item) => [competitionName(item), competitionStatusText(item.status), scheduleText(item.dateText)].filter(Boolean).join(' · ');

function competitionFilter(value) {
  if (!value) return {};
  if (value.startsWith('competition:')) return { competition: value.slice('competition:'.length) };
  return { season: value.startsWith('season:') ? value.slice('season:'.length) : value };
}

// A competition with periods (玻尔产品周赛) gets a period choice: 全部期 ('') or one slug. Choosing the
// competition starts on the Host's `defaultPeriod` (the live period, else the most recently started one,
// else the first); one the periods do not hold starts on 全部期.
const competitionPeriods = (item) => (Array.isArray(item?.periods)
  ? item.periods.filter((period) => period && typeof period === 'object' && typeof period.slug === 'string' && period.slug) : []);

const startingPeriod = (item) => (competitionPeriods(item).some((period) => period.slug === item.defaultPeriod) ? item.defaultPeriod : '');

// A period that the website groups carries its official groups `{ key, labelZh?, count }` in the website's
// order, and a competition the website groups without periods carries its own the same way. The group choice
// is '' (全部) or one key; choosing another competition or period returns to 全部.
const officialGroups = (source) => (Array.isArray(source?.groups)
  ? source.groups.filter((group) => typeof group?.key === 'string' && group.key && Number.isSafeInteger(group.count)) : []);

// `labelZh` is optional: when the Host could not read a group's name, the plugin's own name for the key is shown, else the key.
function groupLabel(group) {
  const language = currentLanguage();
  // Keep an unfamiliar official name intact when the platform supplies only Chinese.
  if (language === 'en') {
    if (group.labelEn) return group.labelEn;
    if (Object.hasOwn(locales.en.groupNames, group.labelZh)) return locales.en.groupNames[group.labelZh];
    const round = /^第\s*(\d+)\s*轮$/.exec(group.labelZh);
    if (round) return `Round ${round[1]}`;
  }
  const fallback = locales[language].challengeGroups;
  return group.labelZh || (Object.hasOwn(fallback, group.key) ? fallback[group.key] : group.key);
}

// The competition, period and group a list was read for; its cards show only under the same choice.
const listSelection = ({ season, period, group }) => JSON.stringify([season, period, group]);

// Catalog filters. 来源 and 排序 are the list API's own values. 学科 lists the top disciplines the Host
// sends (`disciplineFacets`) and 其他, which opens a free-text field for one exact discipline key: the API
// matches `disc` exactly and cannot ask for "none of the top ones". The API has no open-status filter, so
// 只看开放 hides the loaded cards that are not open and reads nothing.
const CATALOG_PER_PAGE = 20;
const CATALOG_BUCKET_MAX = 24;
const CATALOG_BUCKET_STALE_MS = 30_000;
const CATALOG_SKELETON_COUNT = 6;

const OTHER_DISCIPLINE = '__other__';

const originOptions = () => [['', msg('全部来源', 'All sources')], ['community', msg('社区', 'Community')], ['benchmark', msg('基准', 'Benchmark')], ['hackathon', msg('黑客松', 'Hackathon')], ['arena', msg('竞技场', 'Arena')]];

const sortOptions = () => [['newest', msg('最新', 'Newest')], ['attempts', msg('提交最多', 'Most submissions')]];

// The catalog query of one filter set; defaults (all origins, all disciplines, newest, page 1) are left out.
function catalogInput(filters, page = 1) {
  return { action: 'catalog', search: filters.search.trim(), ...competitionFilter(filters.season),
    ...(filters.period ? { period: filters.period } : {}), ...(filters.group ? { group: filters.group } : {}),
    ...(filters.origin ? { origin: filters.origin } : {}), ...(filters.discipline ? { discipline: filters.discipline } : {}),
    ...(filters.sort === 'attempts' ? { sort: 'attempts' } : {}), ...(page > 1 ? { page } : {}), per_page: CATALOG_PER_PAGE };
}

// Cards with an id, each id once; `seen` holds the ids already listed when a page is appended.
function uniqueCards(items, seen = new Set()) {
  const cards = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object' || item.id === undefined || item.id === null || seen.has(String(item.id))) continue;
    seen.add(String(item.id));
    cards.push(item);
  }
  return cards;
}

function catalogFacets(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.top)) return undefined;
  const key = (entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 100;
  return { top: value.top.filter((entry) => key(entry?.key)).map((entry) => entry.key),
    otherKeys: Array.isArray(value.otherKeys) ? value.otherKeys.filter(key) : [] };
}

// The list facts of one catalog page. `missing` counts the fixed ids the Host could not read (0 when none).
const pageFacts = (page) => ({ total: Number.isInteger(page?.total) ? page.total : undefined, hasMore: page?.hasMore === true,
  pageSignature: page?.pageSignature,
  missing: Number.isSafeInteger(page?.missing) && page.missing > 0 ? page.missing : 0 });

function CatalogPanel({ renderFactorySlot, query, handoff, onWebBase, requestTask, controllerRows, account, destination, active = true, taskSessions = [], webBase }) {
  usePluginLanguage();
  const catalogNotice = handoff?.catalogNotice;
  const target = catalogNotice?.target;
  const noticeTitle = catalogNotice && msg(catalogNotice.titleZh || catalogNotice.title, catalogNotice.title || catalogNotice.titleZh);
  const noticeCompetition = target?.competition ? `competition:${target.competition}` : target?.season ? `season:${target.season}` : '';
  const [gatedIds] = React.useState(() => new Set(target?.gatedChallengeId ? [target.gatedChallengeId] : []));
  const [search, setSearch] = React.useState('');
  const [season, setSeason] = React.useState(noticeCompetition || destination?.value || '');
  // The chosen period of a competition with periods; '' is 全部期 and the value for every other choice.
  const [period, setPeriod] = React.useState(target?.period ?? destination?.period ?? '');
  // The chosen official group of that period; '' is 全部 and the value whenever the period has no groups.
  const [group, setGroup] = React.useState(target?.group ?? '');
  const [origin, setOrigin] = React.useState('');
  // The 学科 select: '' (all), a top discipline key, or OTHER_DISCIPLINE with the key typed in `otherDiscipline`.
  const [disciplineChoice, setDisciplineChoice] = React.useState('');
  const [otherDiscipline, setOtherDiscipline] = React.useState('');
  const [appliedOther, setAppliedOther] = React.useState(null);
  const [sort, setSort] = React.useState('newest');
  const [openOnly, setOpenOnly] = React.useState(false);
  const [savedOnly, setSavedOnly] = React.useState(false);
  const bookmarks = useBookmarks();
  const [competitionTable, setCompetitionTable] = React.useState(null);
  // The shown list: the cards of every page read so far for one query (`input`), the last page's facts,
  // and the competition, period and group it was read for (`selection`); the grid stays hidden while they
  // differ from the controls.
  const [list, setList] = React.useState(null);
  // The first available 学科 choices, replaced by an explicit refresh that returns new choices.
  const [facets, setFacets] = React.useState(null);
  // '' when idle, 'load' for a foreground page-1 read, 'revalidate' for a silent background SWR refresh, 'more' for an appended page.
  const [busy, setBusy] = React.useState('');
  // The failed read: { kind: 'load', filters } or { kind: 'more' }. Its text is fixed; causes are not shown.
  const [failure, setFailure] = React.useState(null);
  const [status, setStatus] = React.useState(null);
  const [notice, setNotice] = React.useState(null);
  // Only the newest read may update the panel. An in-flight first read can be kept for its metadata alone.
  // Its focus targets come from callback refs: the heading, the count line, 加载更多 and each card's 查看详情 by id.
  // `refocus` holds the ids a last 加载更多 added while it had focus; the effect below moves focus once they render.
  // `buckets` keeps a bounded per-query LRU cache scoped by account, query and platform webBase.
  const [latest] = React.useState(() => ({
    controller: null, revalidating: false, metadataOnly: false, facets: null, heading: null, count: null, more: null,
    details: new Map(), refocus: null, buckets: new Map(), bucketScope: null, bucketQuery: null, bucketWebBase: '',
    identityInitialized: false, lastAccount: undefined, lastWebBase: '', resolvedWebBase: '', currentAccountKey: '', currentWebBaseKey: '',
  }));
  const currentAccountKey = `${account ?? ''}`;
  const currentWebBaseKey = typeof webBase === 'string' ? webBase : '';
  latest.currentAccountKey = currentAccountKey;
  latest.currentWebBaseKey = currentWebBaseKey;
  const listMatchesPlatform = (entry) => {
    if (!entry) return false;
    const entryBase = entry.webBase || '';
    if (currentWebBaseKey) return entryBase === currentWebBaseKey;
    return !entryBase || entryBase === latest.resolvedWebBase;
  };
  const ensureBucketScope = (nextWebBase = currentWebBaseKey) => {
    const normalizedBase = typeof nextWebBase === 'string' ? nextWebBase : '';
    const scope = currentAccountKey;
    if (latest.bucketScope !== scope || latest.bucketQuery !== query) {
      latest.buckets.clear();
      latest.bucketScope = scope;
      latest.bucketQuery = query;
      latest.bucketWebBase = normalizedBase;
      return;
    }
    if (normalizedBase && latest.bucketWebBase !== normalizedBase) {
      latest.buckets.clear();
      latest.bucketWebBase = normalizedBase;
    }
  };
  ensureBucketScope(currentWebBaseKey);
  const bucketKey = (input) => JSON.stringify(input);
  const readBucket = (key) => {
    ensureBucketScope(webBase);
    const hit = latest.buckets.get(key);
    if (!hit) return undefined;
    latest.buckets.delete(key);
    latest.buckets.set(key, hit);
    return hit;
  };
  const writeBucket = (key, entry, responseWebBase) => {
    ensureBucketScope(typeof responseWebBase === 'string' ? responseWebBase : webBase);
    latest.buckets.delete(key);
    latest.buckets.set(key, { entry, cachedAt: Date.now() });
    while (latest.buckets.size > CATALOG_BUCKET_MAX) {
      const oldest = latest.buckets.keys().next().value;
      if (oldest === undefined) break;
      latest.buckets.delete(oldest);
    }
  };
  // The catalog card whose detail drawer is open; the drawer reads the full detail itself.
  const [detail, setDetail] = React.useState(null);
  const [catalogHistory, setCatalogHistory] = React.useState(null);
  // Give each opening its own identity, including consecutive openings of the same card.
  // A drawer opened from a deadline chip returns focus to that chip; one opened from a card to the card's button.
  const openDetail = (item, trigger) => { latest.railTrigger = trigger ?? null; setDetail({ ...item }); };
  // null waits for an applied Other key; '' is a query for all disciplines.
  const discipline = disciplineChoice === OTHER_DISCIPLINE ? appliedOther : disciplineChoice;
  const otherPending = discipline === null;
  const filters = { search, season, period, group, origin, sort, discipline };
  const waitForDiscipline = () => {
    const controller = latest.controller;
    if (controller && competitionTable === null) {
      latest.metadataOnly = true;
    } else {
      latest.controller = null;
      controller?.abort();
    }
    latest.refocus = null;
    setList(null); setBusy(''); setFailure(null); setNotice(null);
    setStatus(['输入学科后按回车筛选', 'Enter a discipline and press Enter to filter']);
  };
  const handleReadFailure = (kind, requestedFilters, error, refresh = false) => {
    if (requestedFilters.period && (error?.reason === 'period_not_available' || error?.reason === 'competition_has_no_periods')) {
      setPeriod(''); setGroup('');
      return readFirstPage({ ...requestedFilters, period: '', group: '' }, { refresh, notice: ['之前选择的分期已不在列表中，已改为显示全部期。', 'The selected period is no longer listed. Showing all periods.'] });
    }
    // The fresh official schedule cannot give this group now; the reason does not say why.
    if (requestedFilters.group && (error?.reason === 'group_not_available' || error?.reason === 'competition_has_no_groups')) {
      setGroup('');
      // A competition the website groups without periods has no 本期 to fall back to, only its own list.
      return readFirstPage({ ...requestedFilters, group: '' }, { refresh,
        notice: requestedFilters.period
          ? ['之前选择的分类现在不可用，已改为显示本期全部赛题。', 'The selected group is unavailable. Showing all challenges in this period.']
          : ['之前选择的分类现在不可用，已改为显示全部赛题。', 'The selected group is unavailable. Showing all challenges.'] });
    }
    if (kind === 'more' && error?.code === 'catalog_changed') {
      setFailure({ kind: 'changed', message: error.message });
      setStatus(['赛题列表已变化，请从第一页重新读取。', 'The challenge list has changed. Reload from the first page.']);
      return;
    }
    const firstPage = kind === 'load';
    if (firstPage && list && (list.accountKey ?? '') !== currentAccountKey) setList(null);
    setFailure(firstPage ? { kind, filters: requestedFilters, refresh } : { kind });
    setStatus(firstPage ? ['赛题目录读取失败。', 'Could not load the challenge catalog.'] : ['加载更多赛题失败。', 'Could not load more challenges.']);
  };
  // Read page 1 for an accepted filter set. A fallback reuses the filters of the request that triggered it.
  const readFirstPage = async (next, { refresh = false, notice: nextNotice = null, bypassBucket = false } = {}) => {
    latest.controller?.abort();
    const requestAccount = currentAccountKey;
    const requestWebBase = currentWebBaseKey;
    const input = catalogInput(next);
    const key = bucketKey(input);
    const cached = !refresh && !bypassBucket ? readBucket(key) : undefined;
    const background = Boolean(cached);
    if (cached) {
      setList(cached.entry);
      setFailure(null);
      setNotice(nextNotice);
    }
    const controller = new AbortController();
    latest.controller = controller;
    latest.revalidating = background;
    latest.metadataOnly = false;
    if (background) {
      setBusy('revalidate');
      if (Date.now() - cached.cachedAt >= CATALOG_BUCKET_STALE_MS) {
        setStatus(['正在后台刷新赛题目录…', 'Refreshing challenge catalog in background…']);
      }
    } else {
      setBusy('load'); setFailure(null); setNotice(nextNotice); setStatus(['正在读取比赛和赛题…', 'Loading competitions and challenges…']);
    }
    try {
      const result = await query(refresh ? { ...input, refresh: true } : input, controller.signal);
      if (latest.controller !== controller) return;
      const responseWebBase = typeof result?.webBase === 'string' ? result.webBase : '';
      if (latest.currentAccountKey !== requestAccount
        || (latest.currentWebBaseKey && requestWebBase !== latest.currentWebBaseKey && responseWebBase !== latest.currentWebBaseKey)) return;
      if (result?.ok === false) {
        if (!latest.metadataOnly) {
          if (background && !['period_not_available', 'group_not_available'].includes(result.error?.reason)) return;
          return handleReadFailure('load', next, result.error, refresh);
        }
        return;
      }
      const table = Array.isArray(result?.competitionTable) ? result.competitionTable : undefined;
      setCompetitionTable(table ?? []);
      const received = refresh || !latest.facets ? catalogFacets(result?.disciplineFacets) : undefined;
      if (received) { latest.facets = received; setFacets(received); }
      const entryWebBase = responseWebBase || latest.currentWebBaseKey || requestWebBase;
      if (responseWebBase) {
        latest.resolvedWebBase = responseWebBase;
        ensureBucketScope(responseWebBase);
        onWebBase?.(responseWebBase);
      }
      if (latest.metadataOnly) return;

      const facts = pageFacts(result?.challenges);
      const overviewOnly = result?.overviewOnly === true;
      const nextEntry = { selection: listSelection(next), filters: next, input, page: 1, items: uniqueCards(result?.challenges?.items), updatedAt: Date.now(), periodTotal: result?.periodCounts?.count, overviewOnly, accountKey: requestAccount, webBase: entryWebBase, ...facts };
      // A chosen competition the new table no longer lists: go back to 全部比赛 and read once more.
      if (next.season && table && !table.some((item) => item && typeof item === 'object' && competitionValue(item) === next.season)) {
        latest.buckets.delete(key);
        setList(nextEntry);
        setSeason(''); setPeriod(''); setGroup('');
        return readFirstPage({ ...next, season: '', period: '', group: '' }, { bypassBucket: true, notice: ['之前选择的比赛已不在列表中，已改为显示全部比赛。', 'The selected competition is no longer listed. Showing all competitions.'] });
      }
      // Keep the filters with the results so 重试 can repeat the same query, and save to the scoped bucket cache.
      writeBucket(key, nextEntry, entryWebBase);
      setList(nextEntry);
      setStatus(facts.missing ? [`赛题目录已更新，有 ${facts.missing} 道赛题读取失败。`, `Catalog updated. Challenges that failed to load: ${facts.missing}.`] : ['赛题目录已更新。', 'Challenge catalog updated.']);
    } catch {
      if (latest.controller === controller && !latest.metadataOnly && !background) handleReadFailure('load', next, undefined, refresh);
    } finally {
      if (latest.controller === controller) { latest.controller = null; latest.revalidating = false; latest.metadataOnly = false; setBusy(''); }
    }
  };
  const load = (changes = {}, { discipline: nextDiscipline = discipline, ...options } = {}) => {
    // Only applying or selecting a discipline can leave the waiting state. A retry may carry older filters.
    if (nextDiscipline === null || (savedOnly && !options.refresh)) return;
    return readFirstPage({ ...filters, discipline: nextDiscipline, ...changes }, options);
  };
  const toggleSavedOnly = (enabled) => {
    setSavedOnly(enabled);
    const staleAccount = Boolean(list && (list.accountKey ?? '') !== currentAccountKey);
    if (!enabled && !otherPending && (staleAccount || JSON.stringify(list?.input) !== JSON.stringify(catalogInput(filters)))) readFirstPage(filters);
  };
  const identityMatchedList = listMatchesPlatform(list) ? list : null;
  const accountMismatch = Boolean(identityMatchedList && (identityMatchedList.accountKey ?? '') !== currentAccountKey);
  const sameCompetition = Boolean(identityMatchedList && (identityMatchedList.filters?.season ?? '') === filters.season);
  const matchesSelection = Boolean(identityMatchedList && identityMatchedList.selection === listSelection(filters));
  const matchesQuery = Boolean(matchesSelection && !accountMismatch && JSON.stringify(identityMatchedList.input) === JSON.stringify(catalogInput(filters)));
  // Within the same competition (changing period, group, sort, search, origin, discipline) or during a
  // same-platform account transition, keep previous cards visible in a subtle dimmed non-interactive
  // placeholder state. When cold-switching to a different uncached competition (or initial cold load),
  // show lightweight skeleton cards instead of another competition's cards.
  const isPlaceholderData = Boolean(
    !savedOnly && !otherPending && identityMatchedList && !failure
    && ((accountMismatch && (busy === 'load' || latest.lastAccount !== currentAccountKey))
      || (sameCompetition && !matchesQuery && busy === 'load')),
  );
  const showSkeleton = Boolean(
    !savedOnly && !otherPending && busy === 'load' && !failure
    && !isPlaceholderData && (!identityMatchedList || !sameCompetition),
  );
  // 加载更多 is offered only while the shown list is the one the controls describe: never while showing
  // placeholder or skeleton state, not after a failed page-1 read, not while controls hold unread edits,
  // and not while 其他 waits for a key. Otherwise it would append the old query's next page.
  const canLoadMore = Boolean(identityMatchedList?.hasMore) && matchesQuery && !isPlaceholderData && !showSkeleton && (!failure || failure.kind === 'more') && !otherPending;
  // The next page of the shown list's own query, appended without repeats.
  const loadMore = async () => {
    const shown = list;
    if (!canLoadMore || (latest.controller && !latest.revalidating)) return;
    if (latest.revalidating) {
      latest.controller?.abort();
      latest.revalidating = false;
    }
    const controller = new AbortController();
    latest.controller = controller;
    setBusy('more'); setFailure(null); setStatus(['正在加载更多赛题…', 'Loading more challenges…']);
    try {
      const page = shown.page + 1;
      const result = await query({ ...shown.input, page, ...(shown.pageSignature ? { page_signature: shown.pageSignature } : {}) }, controller.signal);
      if (latest.controller !== controller) return;
      if (result?.ok === false) return handleReadFailure('more', shown.filters, result.error);
      const facts = pageFacts(result?.challenges);
      const added = uniqueCards(result?.challenges?.items, new Set(shown.items.map((item) => String(item.id))));
      // An empty page ends the list even if it claims more.
      const hasMore = facts.hasMore && Array.isArray(result?.challenges?.items) && result.challenges.items.length > 0;
      // The last page removes 加载更多; if it still had focus, focus moves on instead of falling to the page.
      if (!hasMore && latest.more && typeof document !== 'undefined' && document.activeElement === latest.more) latest.refocus = added.map((item) => String(item.id));
      // Each page re-reads the fixed ids, so an id that page 1 could not read may still be absent: the larger
      // unread count stays until the next page-1 read.
      const nextEntry = { ...shown, page, items: [...shown.items, ...added], updatedAt: Date.now(), ...facts, total: facts.total ?? shown.total,
        missing: Math.max(shown.missing, facts.missing), hasMore };
      writeBucket(bucketKey(shown.input), nextEntry, webBase);
      setList(nextEntry);
      setStatus(added.length ? [`已加载 ${added.length} 道赛题。`, `Challenges loaded: ${added.length}.`] : ['没有更多赛题。', 'No more challenges.']);
    } catch {
      if (latest.controller === controller) handleReadFailure('more', shown.filters);
    } finally {
      if (latest.controller === controller) { latest.controller = null; setBusy(''); }
    }
  };
  // A failed append is retried as long as the controls still describe the shown list; after edits since,
  // 重试 reads page 1 of the controls.
  const retry = () => (failure?.kind === 'more' ? (canLoadMore ? loadMore() : load()) : load(failure?.filters, { refresh: failure?.refresh }));
  React.useEffect(() => {
    latest.identityInitialized = true;
    latest.lastAccount = currentAccountKey;
    latest.lastWebBase = currentWebBaseKey;
    load();
    return () => { latest.controller?.abort(); latest.controller = null; latest.revalidating = false; };
  }, [query]);
  // Synchronously fence old in-flight requests, clear cached buckets, and reload on account or platform change.
  React.useLayoutEffect(() => {
    if (!latest.identityInitialized) return;
    const accountChanged = latest.lastAccount !== currentAccountKey;
    const resolvedOwnBase = Boolean(!latest.lastWebBase && currentWebBaseKey && latest.resolvedWebBase === currentWebBaseKey);
    const webBaseChanged = Boolean(currentWebBaseKey !== latest.lastWebBase && !resolvedOwnBase);
    latest.lastAccount = currentAccountKey;
    latest.lastWebBase = currentWebBaseKey;
    if (!accountChanged && !webBaseChanged) return;
    latest.controller?.abort();
    latest.controller = null;
    latest.revalidating = false;
    latest.resolvedWebBase = '';
    latest.buckets.clear();
    if (webBaseChanged || otherPending || savedOnly) setList(null);
    setFailure(null);
    if (!otherPending && !savedOnly) load();
  }, [currentAccountKey, currentWebBaseKey]);
  // After the last 加载更多: the first added card that is shown (只看开放 may hide it), else the count line, else
  // the heading (the count line is absent when the list reports no total).
  React.useEffect(() => {
    const ids = latest.refocus;
    if (!ids) return;
    latest.refocus = null;
    [...ids.map((id) => latest.details.get(id)), latest.count, latest.heading].find(Boolean)?.focus?.();
  });
  const competitions = (competitionTable ?? []).filter((item) => item && typeof item === 'object');
  const selectedCompetition = season ? competitions.find((item) => competitionValue(item) === season) : undefined;
  const periods = competitionPeriods(selectedCompetition);
  const selectedPeriod = period ? periods.find((item) => item.slug === period) : undefined;
  // The chosen period's groups, else the competition's own; a competition with periods groups inside a period.
  const groups = officialGroups(selectedPeriod ?? (periods.length ? undefined : selectedCompetition));
  // Choosing a group reads page 1 of it with the other controls; choosing the current one again reads nothing.
  const chooseGroup = (key) => {
    if (key === group) return;
    setGroup(key);
    load({ group: key });
  };
  // Show exact selection cards when matched, or keep previous cards dimmed as placeholder data while loading.
  const exactList = !otherPending && matchesSelection && !(accountMismatch && failure) ? identityMatchedList : null;
  const shownList = exactList ?? (isPlaceholderData ? identityMatchedList : null);
  const loaded = shownList ? shownList.items : [];
  const exactLoaded = exactList ? exactList.items : [];
  const catalogHandoff = handoff && {
    state: handoff.state,
    gatedIds: catalogNotice ? gatedIds : handoff.gatedIds,
    direct: catalogNotice ? undefined : handoff.direct,
    start: (challenge, options) => {
      if (catalogNotice && gatedIds.has(challenge.id)) return;
      // Keep the notice for deduplication within its competition. The Host verifies exact membership.
      const fromNoticeCompetition = !isPlaceholderData && noticeCompetition && exactList?.filters.season === noticeCompetition
        && exactLoaded.some((item) => String(item.id) === challenge.id);
      return handoff.start(challenge, fromNoticeCompetition ? catalogNotice : undefined,
        { competition: competitionName(selectedCompetition), period: periodName(selectedPeriod), webBase },
        fromNoticeCompetition ? undefined : options);
    },
  };
  const loadedById = new Map(loaded.map((item) => [String(item.id), item]));
  const searchText = search.trim().toLowerCase();
  const savedChallenges = savedOnly ? bookmarks.map((item) => ({ ...item, ...loadedById.get(item.id) })).filter((item) =>
    (!searchText || [item.id, item.title, item.titleZh, item.origin, item.discipline, ...(Array.isArray(item.tags) ? item.tags : [])]
      .filter(Boolean).join(' ').toLowerCase().includes(searchText))
    && (!origin || item.origin === origin) && (!discipline || item.discipline === discipline)) : [];
  if (savedOnly && sort === 'attempts') savedChallenges.sort((a, b) => (b.attempts || 0) - (a.attempts || 0));
  const candidates = savedOnly ? savedChallenges : loaded;
  const challenges = openOnly ? candidates.filter((item) => item.status === 'open' && challengeLifecycleState(item) === 'open') : candidates;
  const total = exactList?.total;
  const signedIn = account != null && account !== '';
  React.useEffect(() => {
    if (!signedIn) {
      setCatalogHistory(null);
      return;
    }
    if (!active || !webBase) return;
    const abort = new AbortController();
    const read = async () => {
      const result = await Promise.resolve().then(() => query({ action: 'my_attempts_summary' }, abort.signal)).catch(() => undefined);
      if (!abort.signal.aborted) setCatalogHistory({ account, webBase, query, byId: result?.ok === true ? result.byId : undefined });
    };
    void read();
    return () => abort.abort();
  }, [active, account, webBase, query]);
  const detailProgress = useChallengeDetailProgress({ detail, active, account, webBase, query, controllerRows, taskSessions });
  const matchesAccount = (snapshot) => snapshot && snapshot.account === account && snapshot.webBase === webBase && snapshot.query === query;
  const historyById = matchesAccount(catalogHistory) ? catalogHistory.byId : undefined;
  const progressFor = (item, history) => challengeProgress(item.id, controllerRows, taskSessions, history, webBase, account);
  const groupFor = (item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return groups.filter((entry) => entry.key === group || tags.includes(entry.key) || (entry.labelZh && tags.includes(entry.labelZh)))
      .map(groupLabel).join(' · ');
  };
  const chooseCompetition = (value) => {
    if (value === season) return;
    const nextPeriod = startingPeriod(competitions.find((item) => competitionValue(item) === value));
    setSeason(value); setPeriod(nextPeriod); setGroup(''); load({ season: value, period: nextPeriod, group: '' });
  };
  const choosePeriod = (value) => {
    if (value === period) return;
    setPeriod(value); setGroup(''); load({ period: value, group: '' });
  };
  // 全部赛题 lists what ends or starts soon: the competitions and periods of the loaded schedule, and the deadlines
  // of the loaded cards. Both are ordered by time and each entry shows its own countdown; a competition view
  // already has its countdown in the info row.
  const railNow = Date.now();
  const deadlineEvents = [];
  if (!season && !savedOnly) {
    for (const item of competitions) {
      const value = competitionValue(item);
      const entries = competitionPeriods(item).map((entry) => ({ label: [competitionName(item), periodName(entry)].join(' · '), period: entry.slug, ...entry }));
      for (const entry of entries.length ? entries : [{ label: competitionName(item), period: '', ...item }]) {
        const target = scheduleTarget(entry, { now: railNow });
        // The target's own `value` is the countdown; what the chip opens travels apart in `open`.
        if (target) deadlineEvents.push({ ...target, open: { value, period: entry.period }, key: `${value}:${entry.period}`, label: entry.label });
      }
    }
    deadlineEvents.sort((a, b) => a.at - b.at);
  }
  const deadlineChallenges = [];
  if (!season && !savedOnly && !isPlaceholderData && !showSkeleton) {
    for (const item of challenges) {
      const target = challengeTarget(item, { now: railNow });
      if (target) deadlineChallenges.push({ item, ...target });
    }
    deadlineChallenges.sort((a, b) => a.at - b.at);
  }
  // The chip that opened a competition view leaves the panel with it, so focus moves to the count line or heading.
  const openDeadlineEvent = ({ value, period: nextPeriod }) => {
    latest.refocus = [];
    setSeason(value); setPeriod(nextPeriod); setGroup(''); load({ season: value, period: nextPeriod, group: '' });
  };
  // Fixed ids of the shown list that the Host could not read; the info row says the list is incomplete.
  const missing = !isPlaceholderData && exactList ? (exactList.missing || 0) : 0;
  // Under 只看开放 the grid shows fewer cards than are loaded, so the line counts loaded, then open ones.
  const countLine = savedOnly ? msg(`显示 ${challenges.length} 道收藏赛题`, `${challenges.length} saved challenges shown`)
    : exactList && !isPlaceholderData ? [total !== undefined ? msg(`共 ${total} 道`, `${total} total`) : '',
    openOnly ? msg(`已加载 ${exactLoaded.length} 道`, `${exactLoaded.length} loaded`) : total !== undefined && exactLoaded.length < total ? msg(`已显示 ${exactLoaded.length} 道`, `${exactLoaded.length} shown`) : '',
    openOnly ? msg(`其中开放 ${challenges.length} 道（只看开放仅筛选已加载的赛题）`, `${challenges.length} open (among loaded challenges)`) : ''].filter(Boolean).join(' · ') : '';
  // The info row describes the chosen period when there is one, else the whole competition.
  const infoStatus = selectedPeriod ? selectedPeriod.status : selectedCompetition?.status;
  const schedule = selectedPeriod || selectedCompetition;
  const time = scheduleText(schedule?.timeText || schedule?.dateText) || msg('日期待定', 'Dates to be announced');
  const infoTime = selectedPeriod ? msg(`${periodName(selectedPeriod)} · ${time}`, `${periodName(selectedPeriod)} · ${time}`)
    : msg(`时间：${time}`, `Dates: ${time}`);
  const infoName = [competitionName(selectedCompetition), periodName(selectedPeriod)].filter(Boolean).join(' · ');
  const endAt = schedule?.endAt;
  const startAt = schedule?.startAt;
  const contestContext = !isPlaceholderData && !savedOnly && selectedCompetition && exactList?.filters.season === season && infoStatus === 'ended'
    ? { contestStatus: infoStatus, contestEndAt: endAt }
    : undefined;
  const parseScheduleInstant = (value) => (typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN);
  const startTime = parseScheduleInstant(startAt);
  const endTime = parseScheduleInstant(endAt);
  const daysUntilStart = infoStatus === 'upcoming' ? Math.ceil((startTime - Date.now()) / 86_400_000) : NaN;
  const daysLeft = infoStatus === 'upcoming' ? NaN : Math.ceil((endTime - Date.now()) / 86_400_000);
  const hasExactFilter = Boolean(exactList?.filters?.search?.trim() || exactList?.filters?.discipline || exactList?.filters?.origin || exactList?.filters?.group);
  const isOverviewOnly = Boolean(
    selectedCompetition && (selectedCompetition.kind === 'overview' || selectedCompetition.overviewOnly === true)
    || (exactList?.overviewOnly === true && exactList?.filters?.season === season),
  );
  const overviewSummary = (selectedCompetition?.summaryZh || selectedCompetition?.summary)
    ? msg(selectedCompetition.summaryZh || selectedCompetition.summary, selectedCompetition.summary || selectedCompetition.summaryZh)
    : '';
  const periodTotal = selectedPeriod?.count ?? exactList?.periodTotal ?? (!group && !search.trim() && !origin && !discipline ? total : undefined);
  const lastRead = exactList && !isPlaceholderData && new Intl.DateTimeFormat(currentLanguage() === 'zh' ? 'zh-CN' : 'en-GB', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(exactList.updatedAt);
  const failureText = failure?.kind === 'changed' ? msg(failure.message,
    (failure.message || '').replace('赛题列表已变化。', 'The challenge list has changed. ').replace(/有 (\d+) 道赛题读取失败，列表不完整。/, 'Failed to load $1 challenges. ').replace('请从第一页重新读取。', 'Reload from the first page.'))
    : failure?.kind === 'more' ? msg('加载更多赛题失败，已加载的赛题仍保留。', 'Could not load more challenges. Previously loaded challenges are still shown.')
    : failure ? (loaded.length ? msg('赛题目录读取失败，下面仍是上一次读取的赛题。', 'Could not refresh the catalog. Showing the previously loaded challenges.') : msg('赛题目录读取失败。', 'Could not load the challenge catalog.')) : '';
  const disciplineOptions = facets?.top || [];
  const activeDisciplineMissing = disciplineChoice && disciplineChoice !== OTHER_DISCIPLINE && !disciplineOptions.includes(disciplineChoice);
  const applyOther = () => {
    const key = otherDiscipline.trim();
    if (!key) return;
    setAppliedOther(key);
    load({}, { discipline: key });
  };
  return h('section', { className: 'pg-guide pg-catalog', 'aria-label': msg('Playground 赛题目录', 'Playground challenge catalog'), 'aria-busy': busy === 'load' || busy === 'more' },
    h('p', { className: 'pg-sr-only', role: 'status', 'aria-live': 'polite' }, status && msg(...status)),
    h('style', null, catalogCss),
    h('nav', { className: 'pg-catalog-sidebar', 'aria-label': msg('比赛', 'Competitions') },
      h('div', { className: 'pg-catalog-caption' }, msg(`比赛 · ${competitions.length + 1}`, `Competitions · ${competitions.length + 1}`)),
      h('select', { className: 'pg-input pg-catalog-mobile-select', 'aria-label': msg('选择比赛', 'Choose a competition'), value: season, onChange: (event) => chooseCompetition(event.target.value) },
        h('option', { value: '' }, msg('全部比赛', 'All competitions')),
        competitionGroups().map(([key, label]) => {
          const members = competitions.filter((item) => item.status === key);
          return members.length ? h('optgroup', { key, label }, members.map((item) => h('option', { key: competitionValue(item), value: competitionValue(item) }, competitionLabel(item)))) : null;
        })),
      h('div', { className: 'pg-catalog-competitions' },
        h('button', { type: 'button', 'aria-pressed': !season, className: 'pg-catalog-competition', onClick: () => chooseCompetition('') },
          h('span', { className: 'pg-catalog-dot' }),
          h('span', null, h('strong', null, msg('全部赛题', 'All challenges')), h('small', null, msg('不限比赛', 'Any competition')))),
        competitions.length ? h('hr', { className: 'pg-catalog-divider', 'aria-hidden': true }) : null,
        competitions.map((item) => {
          const value = competitionValue(item);
          const current = value === season;
          const edition = current && selectedPeriod ? selectedPeriod : competitionPeriods(item).find((entry) => entry.slug === item.defaultPeriod);
          const meta = edition
            ? [periodName(edition), current && periodTotal !== undefined ? msg(`${periodTotal} 道`, `${periodTotal} challenges`) : competitionStatusText(edition.status)].filter(Boolean).join(' · ')
            : scheduleText(item.dateText) || competitionStatusText(item.status);
          return h('button', { type: 'button', key: value, 'aria-pressed': current, className: 'pg-catalog-competition', onClick: () => chooseCompetition(value) },
            h('span', { className: 'pg-catalog-dot', 'data-state': item.status }),
            h('span', null, h('strong', null, competitionName(item)), meta ? h('small', null, meta) : null));
        }))),
    h('div', { className: 'pg-catalog-main' },
      h('div', { className: 'pg-competition-info', role: selectedCompetition ? 'group' : undefined, 'aria-label': selectedCompetition ? msg('比赛信息', 'Competition details') : undefined },
        h('div', { className: 'pg-competition-summary' },
          h('div', { className: 'pg-competition-title' },
            h('h2', { className: 'pg-brand', tabIndex: -1, ref: (node) => { latest.heading = node; } },
              competitionName(selectedCompetition) || msg('选择比赛或赛题', 'Choose a competition or challenge')),
            infoStatus ? h('span', { className: 'pg-badge', 'data-tone': COMPETITION_TONES[infoStatus] }, competitionStatusText(infoStatus)) : null),
          selectedCompetition ? h('p', { className: 'pg-note pg-competition-time' }, infoTime,
            !selectedPeriod && selectedCompetition.rounds ? msg(` · 轮次：${selectedCompetition.rounds}`, ` · Rounds: ${scheduleText(selectedCompetition.rounds)}`) : '') : null),
        periods.length ? h('div', { className: 'pg-catalog-period-select' },
          h('select', { className: 'pg-input pg-catalog-mobile-select', 'aria-label': msg('选择分期', 'Choose a period'), value: period, onChange: (event) => choosePeriod(event.target.value) },
            h('option', { value: '' }, msg('全部期', 'All periods')),
            periods.map((item) => h('option', { key: item.slug, value: item.slug },
              [periodName(item), competitionStatusText(item.status), scheduleText(item.timeText || item.dateText)].filter(Boolean).join(' · ')))),
          h('div', { className: 'pg-catalog-periods', role: 'group', 'aria-label': msg('分期', 'Periods') },
            [...periods, null].map((item) => {
              const value = item?.slug || '';
              return h('button', { type: 'button', key: value, className: 'pg-button', 'aria-pressed': period === value, onClick: () => choosePeriod(value) },
                item ? periodName(item) : msg('全部期', 'All periods'));
            }))) : null,
        daysUntilStart > 0 ? h('div', { className: 'pg-catalog-deadline' }, h('strong', null, daysUntilStart),
          h('span', null, msg('天后开赛', daysUntilStart === 1 ? 'day until start' : 'days until start')))
          : daysLeft > 0 ? h('div', { className: 'pg-catalog-deadline' }, h('strong', null, daysLeft),
            h('span', null, msg('天后截止', daysLeft === 1 ? 'day until deadline' : 'days until deadline'))) : null,
        openWebButton(schedule?.webUrl, infoName, { label: msg('查看比赛', 'View competition'), className: 'pg-catalog-open' }),
        missing ? h('div', { className: 'pg-catalog-incomplete' },
          h('p', { className: 'pg-note pg-catalog-missing' }, msg(`有 ${missing} 道赛题读取失败，列表不完整。`, `The list is incomplete. Challenges that failed to load: ${missing}.`)),
          !failure ? h('button', { type: 'button', className: 'pg-button', disabled: Boolean(busy) || otherPending, onClick: () => load(shownList.filters) }, msg('重试', 'Retry')) : null) : null),
      catalogNotice ? h('p', { className: 'pg-note' },
        msg(`来自「${noticeTitle}」的提醒。请选择具体赛题，再确认工作区和主控。`, `You opened the catalog from “${noticeTitle}”. Choose a challenge, then confirm its workspace and controller.`),
        catalogNotice.webUrl ? h('a', { href: catalogNotice.webUrl, target: '_blank', rel: 'noopener noreferrer', style: { marginInlineStart: 8 } }, msg('查看比赛', 'View competition')) : null) : null,
      h('div', { className: 'pg-catalog-toolbar' },
        h('div', { className: 'pg-catalog-search' },
          h('input', { className: 'pg-input', type: 'search', 'aria-label': msg('搜索 Playground 赛题', 'Search Playground challenges'), placeholder: msg('按题目名称、方向或关键词搜索', 'Search by title, discipline, or keyword'), value: search, onChange: (event) => setSearch(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter' && !savedOnly) load(); } })),
        // Saved challenges are filtered locally; other catalog choices read page 1. Open-only reads nothing.
        h('div', { className: 'pg-catalog-filters', role: 'group', 'aria-label': msg('筛选赛题', 'Filter challenges') },
          h('label', { className: 'pg-filter pg-filter-discipline' }, h('span', null, msg('学科', 'Discipline')),
            h('select', { className: 'pg-input', 'aria-label': msg('按学科筛选', 'Filter by discipline'), value: disciplineChoice, onChange: (event) => {
              const value = event.target.value;
              setDisciplineChoice(value);
              const nextDiscipline = value === OTHER_DISCIPLINE ? appliedOther : value;
              if (nextDiscipline === null) waitForDiscipline();
              else load({}, { discipline: nextDiscipline });
            } },
              h('option', { value: '' }, msg('全部学科', 'All disciplines')),
              disciplineOptions.map((key) => h('option', { key, value: key }, key)),
              activeDisciplineMissing ? h('option', { value: disciplineChoice }, disciplineChoice) : null,
              h('option', { value: OTHER_DISCIPLINE }, msg('其他（输入学科）', 'Other (enter a discipline)')))),
          h('label', { className: 'pg-filter' }, h('span', null, msg('来源', 'Source')),
            h('select', { className: 'pg-input', 'aria-label': msg('按来源筛选', 'Filter by source'), value: origin, onChange: (event) => { setOrigin(event.target.value); load({ origin: event.target.value }); } },
              originOptions().map(([value, label]) => h('option', { key: value || 'all', value }, label)))),
          disciplineChoice === OTHER_DISCIPLINE ? h('div', { className: 'pg-filter pg-filter-other' },
            h('label', { htmlFor: 'pg-other-discipline' }, msg('其他学科（英文学科名，精确匹配）', 'Other discipline (exact English name)')),
            h('div', { className: 'pg-filter-row' },
              h('input', { id: 'pg-other-discipline', className: 'pg-input', value: otherDiscipline, maxLength: 100, placeholder: msg('例如 science，按回车筛选', 'For example, science. Press Enter to filter.'),
                ...(facets?.otherKeys?.length ? { list: 'pg-other-discipline-keys' } : {}),
                onChange: (event) => {
                  const value = event.target.value;
                  setOtherDiscipline(value);
                  if (appliedOther !== null && value.trim() !== appliedOther) {
                    setAppliedOther(null);
                    waitForDiscipline();
                  }
                }, onKeyDown: (event) => { if (event.key === 'Enter') applyOther(); } }),
              h('button', { type: 'button', className: 'pg-button', onClick: applyOther }, msg('筛选', 'Apply filter'))),
            facets?.otherKeys?.length ? h('datalist', { id: 'pg-other-discipline-keys' }, facets.otherKeys.map((key) => h('option', { key, value: key }))) : null) : null,
          h('label', { className: 'pg-filter' }, h('span', null, msg('排序', 'Sort')),
            h('select', { className: 'pg-input', 'aria-label': msg('排序方式', 'Sort order'), value: sort, onChange: (event) => { setSort(event.target.value); load({ sort: event.target.value }); } },
              sortOptions().map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', { className: 'pg-filter-check', title: savedOnly ? msg('仅筛选收藏的赛题', 'Filters saved challenges only') : msg('仅筛选已加载的赛题', 'Filters loaded challenges only') },
            h('input', { type: 'checkbox', checked: openOnly, onChange: (event) => setOpenOnly(event.target.checked) }), msg('只看开放', 'Open only'),
            !savedOnly ? h('span', { className: 'pg-sr-only' }, msg('（仅筛选已加载的赛题）', '(loaded challenges only)')) : null),
          h('label', { className: 'pg-filter-check pg-filter-saved' },
            h('input', { type: 'checkbox', checked: savedOnly, onChange: (event) => toggleSavedOnly(event.target.checked) }),
            h('span', { className: 'pg-filter-star' }, h(BookmarkStar, { filled: true })),
            msg('只看收藏', 'Saved only'), bookmarks.length ? ` (${bookmarks.length})` : ''))),
      selectedCompetition?.periodsStale ? h('p', { className: 'pg-note', role: 'status' }, msg('赛程暂未同步，当前显示已有分期。', 'The schedule is out of date. Showing available periods.')) : null,
      selectedCompetition?.groupsStale ? h('p', { className: 'pg-note', role: 'status' }, msg('官方分类暂未同步，当前显示已有分类。', 'The official groups could not be refreshed. Showing the available groups.')) : null,
      selectedCompetition?.overviewStale ? h('p', { className: 'pg-note', role: 'status' }, msg('官网赛事列表暂未同步，当前显示已缓存的赛事信息。', 'Website contest list could not be refreshed. Showing cached contest details.')) : null,
      // Wraps onto further lines in a narrow column, so every group stays reachable.
      groups.length ? h('div', { className: 'pg-catalog-groups', role: 'group', 'aria-label': msg('按分类筛选', 'Filter by group') },
        h('button', { type: 'button', className: 'pg-group-chip', 'aria-pressed': !group, onClick: () => chooseGroup('') }, msg('全部', 'All'),
          periodTotal !== undefined ? h('span', { className: 'pg-group-count', 'aria-hidden': true }, periodTotal) : null),
        groups.map((item) => {
          const label = groupLabel(item);
          return h('button', { key: item.key, type: 'button', className: 'pg-group-chip', 'aria-pressed': group === item.key,
            'aria-label': msg(`${label} ${item.count} 道`, `${label}, ${item.count} ${item.count === 1 ? 'challenge' : 'challenges'}`), onClick: () => chooseGroup(item.key) },
          label, h('span', { className: 'pg-group-count' }, item.count));
        })) : null,
      notice ? h('p', { className: 'pg-note' }, msg(...notice)) : null,
      failure ? h('div', { className: 'pg-catalog-failure' }, h('p', { className: 'pg-error', role: 'alert' }, failureText),
        h('button', { type: 'button', className: 'pg-button', disabled: Boolean(busy) || otherPending, onClick: retry }, failure.kind === 'changed' ? msg('从第一页重新读取', 'Reload from the first page') : msg('重试', 'Retry'))) : null,
      busy === 'load' && competitionTable === null ? h('p', { className: 'pg-note', role: 'status' }, msg('正在读取比赛和赛题…', 'Loading competitions and challenges…')) : null,
      busy === 'load' && competitionTable !== null && (!exactList || isPlaceholderData || showSkeleton) ? h('p', { className: 'pg-note pg-catalog-loading', role: 'status' }, msg('正在读取所选比赛的赛题…', 'Loading challenges for this competition…')) : null,
      savedOnly && !challenges.length ? h('div', { className: 'pg-catalog-saved-empty' },
        h('p', { className: 'pg-note', role: 'status' }, msg('暂无收藏赛题', 'No saved challenges match')),
        h('button', { type: 'button', className: 'pg-button', onClick: () => toggleSavedOnly(false) }, msg('显示全部赛题', 'Show all challenges'))) : null,
      !savedOnly && exactList && !isPlaceholderData && !showSkeleton && !exactLoaded.length ? (
        isOverviewOnly ? h('div', { className: 'pg-card pg-overview-empty', 'data-overview-only': 'true', role: 'region', 'aria-label': msg('官网自动发现赛事', 'Auto-discovered competition') },
          h('div', { className: 'pg-overview-empty-head' },
            h('span', { className: 'pg-badge' }, msg('官网自动发现', 'Auto-discovered')),
            infoStatus ? h('span', { className: 'pg-badge', 'data-tone': COMPETITION_TONES[infoStatus] }, competitionStatusText(infoStatus)) : null,
            h('span', { className: 'pg-note pg-overview-empty-time' }, infoTime)),
          overviewSummary ? h('p', { className: 'pg-overview-summary' }, overviewSummary) : null,
          h('p', { className: 'pg-note' },
            infoStatus === 'upcoming'
              ? msg('该赛事由官网自动发现，尚未开赛，赛题列表尚未同步到本地目录。', 'Auto-discovered from the website; this competition has not started yet and its challenge list is not synced locally.')
              : msg('该赛事由官网自动发现，赛题列表尚未同步到本地目录。', 'Auto-discovered from the website; challenge list is not synced yet.')),
          h('div', { className: 'pg-actions' },
            openWebButton(selectedCompetition?.webUrl, infoName, { label: msg('前往官网查看比赛', 'Open official contest page'), className: 'pg-primary pg-catalog-open' }),
            h('button', { type: 'button', className: 'pg-button', onClick: () => {
              setSeason(''); setPeriod(''); setGroup(''); setSearch(''); setOrigin(''); setOpenOnly(false);
              setDisciplineChoice(''); setOtherDiscipline(''); setAppliedOther(null);
              load({ season: '', period: '', group: '', search: '', origin: '' }, { discipline: '' });
            } }, msg('浏览全部赛题', 'Browse all challenges'))))
          : h('p', { className: 'pg-note' },
            infoStatus === 'upcoming' && !hasExactFilter
              ? msg('赛题将在开赛后公布。', 'Challenges will be published when the competition starts.')
              : msg('没有找到匹配赛题。换一个关键词或筛选条件试试。', 'No matching challenges. Try another keyword or filter.'))
      ) : null,
      !savedOnly && exactList && !isPlaceholderData && !showSkeleton && exactLoaded.length > 0 && !challenges.length ? h('p', { className: 'pg-note' }, `${msg('已加载的赛题中没有开放的题。', 'No open challenges among those loaded. ')}${canLoadMore ? msg('可以点“加载更多”继续查找。', 'Select “Load more” to keep looking.') : ''}`) : null,
      otherPending ? h('p', { className: 'pg-note pg-catalog-hint' }, msg('输入学科后按回车筛选', 'Enter a discipline and press Enter to filter')) : null,
      h(DeadlineRail, { events: deadlineEvents, challenges: deadlineChallenges, onOpenEvent: openDeadlineEvent, onOpenChallenge: openDetail }),
      h('div', { className: 'pg-catalog-stats' },
        countLine ? h('p', { className: 'pg-note pg-catalog-count', tabIndex: -1, ref: (node) => { latest.count = node; } }, countLine) : null,
        h('span', { className: 'pg-catalog-stats-line', 'aria-hidden': true }),
        lastRead ? h('span', null, msg(`目录更新于 ${lastRead}`, `Catalog updated at ${lastRead}`)) : null,
        h('button', { className: 'pg-button pg-catalog-refresh', disabled: busy === 'load' || otherPending, onClick: () => load({}, { refresh: true }) },
          busy === 'load' ? msg('正在刷新…', 'Refreshing…') : msg('刷新目录', 'Refresh catalog'))),
      showSkeleton ? h('div', { className: 'pg-challenge-grid is-skeleton', 'data-skeleton': 'true', 'aria-hidden': true },
        Array.from({ length: CATALOG_SKELETON_COUNT }, (_, index) => h('div', { key: `sk-${index}`, className: 'pg-card pg-challenge-skeleton' },
          h('div', { className: 'pg-skeleton-row' },
            h('span', { className: 'pg-skeleton-bar is-short' }),
            h('span', { className: 'pg-skeleton-bar is-pill' })),
          h('span', { className: 'pg-skeleton-bar is-title' }),
          h('span', { className: 'pg-skeleton-bar is-meta' }),
          h('span', { className: 'pg-skeleton-bar is-short' }),
          h('span', { className: 'pg-skeleton-bar is-action' }))))
        : h('div', {
          className: isPlaceholderData ? 'pg-challenge-grid is-placeholder' : 'pg-challenge-grid',
          'data-placeholder': isPlaceholderData ? 'true' : undefined,
          'aria-hidden': isPlaceholderData ? true : undefined,
          inert: isPlaceholderData ? '' : undefined,
        }, challenges.map((item) => {
        const title = msg(item.titleZh || item.title, item.title || item.titleZh) || item.id;
        const id = String(item.id);
        const history = historyById?.[id];
        const progress = progressFor(item, history);
        const progressLines = progressSummary(progress, msg);
        const revisit = revisitFromProgress(progress, history, account, id);
        const cardTarget = revisit ? { ...item, revisit } : item;
        const itemGroup = groupFor(item);
        const lifecycle = challengeLifecycleNotice(item, contestContext);
        const status = lifecycle && !lifecycle.keepOriginalBadge ? lifecycle.pillLabel : (item.status && (locales[currentLanguage()].states[item.status] || item.status));
        const badgeTone = lifecycle && !lifecycle.keepOriginalBadge ? lifecycle.tone : statusTone(item.status);
        const difficulty = Number.isFinite(item.difficulty) ? item.difficulty : undefined;
        const attempts = Number.isFinite(item.attempts) ? item.attempts : undefined;
        return h('article', { className: 'pg-card pg-challenge', key: item.id,
          onClick: isPlaceholderData ? undefined : (event) => { if (!event.target.closest('button, a[href]') && !window.getSelection?.()?.toString()) openDetail(cardTarget); } },
          h('div', { className: 'pg-head pg-challenge-head' },
            h('span', { className: 'pg-challenge-id' }, isPlaceholderData ? String(item.id) : (openWebButton(item.webUrl, title, { label: String(item.id) }) || item.id)),
            status ? h('span', { className: 'pg-badge', 'data-tone': badgeTone }, status) : null,
            isPlaceholderData ? null : h(BookmarkButton, { challenge: item })),
          h('h3', null, title),
          h('p', { className: 'pg-note pg-challenge-meta' }, [itemGroup, item.discipline || item.origin].filter(Boolean).join(' · ') || msg('Playground 赛题', 'Playground challenge')),
          difficulty !== undefined || attempts !== undefined ? h('div', { className: 'pg-challenge-facts' },
            difficulty !== undefined ? h('span', { 'aria-label': msg(`难度 ${difficulty}`, `Difficulty ${difficulty}`) }, msg('难度', 'Difficulty'),
              h('span', { className: 'pg-challenge-meter', 'aria-hidden': true }, [1, 2, 3, 4, 5].map((step) => h('i', { key: step, 'data-filled': step <= difficulty })))) : null,
            attempts !== undefined ? h('span', null, msg('提交', 'Submissions'), ' ', h('strong', null, attempts)) : null) : null,
          lifecycle ? h('p', { className: 'pg-lifecycle-notice', 'data-lifecycle': lifecycle.state, role: 'note' }, lifecycle.cardNotice) : null,
          progressLines.length ? h('div', { className: 'pg-challenge-progress-group' },
            progressLines.map(({ text, tone }) => h('p', { key: tone, className: 'pg-challenge-progress', 'data-tone': tone }, text))) : null,
          h('div', { className: 'pg-actions' },
            h('button', { type: 'button', className: 'pg-button pg-challenge-detail', disabled: isPlaceholderData, tabIndex: isPlaceholderData ? -1 : undefined, 'aria-haspopup': 'dialog', 'aria-label': msg(`查看详情：${title}`, `View details: ${title}`), onClick: isPlaceholderData ? undefined : () => openDetail(cardTarget),
              ref: (node) => { if (node) latest.details.set(String(item.id), node); else latest.details.delete(String(item.id)); } }, msg('查看详情', 'View details')),
            !isPlaceholderData && handoff ? h(DispatchChallengeButton, { challenge: cardTarget, handoff: catalogHandoff }) : null));
      })),
      // aria-disabled, not disabled, while a read runs: a disabled button would drop keyboard focus. loadMore
      // itself ignores a press while any read is running.
      !savedOnly && canLoadMore ? h('button', { type: 'button', className: 'pg-button pg-load-more', 'aria-disabled': busy && busy !== 'revalidate' ? true : undefined, 'aria-busy': busy === 'more', onClick: loadMore,
        ref: (node) => { latest.more = node; } }, busy === 'more' ? msg('正在加载…', 'Loading…') : msg('加载更多', 'Load more')) : null),
    // Keyed by challenge, so opening another card (or reopening this one) mounts a fresh drawer that reads again.
    detail ? h(ChallengeDetailDrawer, { key: String(detail.id), challenge: detail, renderFactorySlot, query, handoff: catalogHandoff, requestTask, competition: infoName, group: groupFor(detail),
      contestStatus: contestContext?.contestStatus, contestEndAt: contestContext?.contestEndAt,
      progress: detailProgress, account, baseUrl: webBase, close: () => setDetail(null),
      focusFallback: () => [latest.railTrigger, latest.details.get(String(detail.id)), latest.heading] }) : null);
}

export { CatalogPanel, competitionName, competitionStatusText, competitionValue, periodName, startingPeriod };
