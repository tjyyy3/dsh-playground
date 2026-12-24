import * as React from 'react';
import { currentLanguage, msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { subagentCheck } from '../shared/subagent-check.js';
import { BookmarkStar, removeBookmark, useBookmarks } from '../shared/bookmarks.js';
import { useRequestScope } from '../shared/request-scope.js';
import { ChallengeDetailDrawer } from '../catalog/detail.js';
import { competitionName, competitionStatusText, competitionValue, periodName, startingPeriod } from '../catalog/index.js';
import { useChallengeDetailProgress } from '../catalog/detail-progress.js';
import { attemptScore, formatAttemptScore } from '../../../lib/task/evidence.js';
import { noticeScheduleDate } from '../controller/competition-notice-state.js';
import { ACTIVITY_DAYS, DAY_MS } from '../../../lib/submission/activity.js';
import { beijingDate } from '../../../lib/submission/policy.js';
import { competitionSelection } from '../../../lib/competitions.js';
import { useHomeActivity, workQueue } from './activity.js';
import { homeCss } from './styles.js';

const HOME_REFRESH_MS = 5 * 60 * 1000;
const HOME_SECTIONS = ['facets', 'participation', 'discussions', 'competitions', 'challenges', 'feed'];
const updateTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const positiveCount = (value) => Number.isSafeInteger(value) && value > 0;
const formatHomeNumber = (value) => new Intl.NumberFormat(currentLanguage() === 'zh' ? 'zh-CN' : 'en').format(value);
const offsetTime = /[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

function feedText(value) {
  if (typeof value !== 'string') return '';
  // A template's content is inert. Return text only and discard non-display markup.
  const template = globalThis.document?.createElement?.('template');
  if (!template) return value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  template.innerHTML = value;
  template.content.querySelectorAll('script, style, template, noscript').forEach((node) => node.remove());
  return template.content.textContent.replace(/\s+/g, ' ').trim();
}

function relativeFeedTime(value, now) {
  if (typeof value !== 'string' || !offsetTime.test(value)) return undefined;
  const seconds = Math.round((Date.parse(value) - now) / 1000);
  if (!Number.isFinite(seconds)) return undefined;
  const format = new Intl.RelativeTimeFormat(currentLanguage() === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' });
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return msg('刚刚', 'Just now');
}

function deadline(schedule, now) {
  const { startAt: start, endAt: end, status } = schedule;
  const value = status === 'upcoming' ? start : end;
  if (!value) return undefined;
  const date = noticeScheduleDate(value);
  if (!date) return undefined;
  if (date.ms === null) return msg('时区未注明', 'Time zone unspecified');
  const left = date.ms - now;
  if (!Number.isFinite(left) || left <= 0) return undefined;
  const days = Math.ceil(left / DAY_MS);
  const hours = Math.ceil(left / 3600000);
  return status === 'upcoming'
    ? (hours < 24 ? msg('约 ' + hours + ' 小时后开始', 'Starts in ~' + hours + ' h') : msg(days + ' 天后开赛', 'Starts in ' + days + ' d'))
    : (hours < 24 ? msg('约剩 ' + hours + ' 小时', '~' + hours + ' h left') : msg('剩 ' + days + ' 天', days + ' d left'));
}

function homeAction(label, onClick, variant = '') {
  return h('button', { type: 'button', className: ('pg-button ' + variant).trim(), onClick }, label);
}

function sectionStatus(block) {
  if (block?.status === 'ready') return null;
  const updatedAt = block?.entry?.updatedAt;
  const time = Number.isFinite(updatedAt) ? updateTime.format(updatedAt) : null;
  const failure = block?.status === 'partial'
    ? block.entry?.metadataStale ? msg('赛事信息暂未同步', 'Some competition information could not be refreshed')
      : msg('有赛程未更新', 'Some schedules could not be refreshed')
    : msg('读取失败', 'Could not load');
  return h('span', { className: 'pg-home-section-status' },
    time && h('time', { dateTime: new Date(updatedAt).toISOString() }, msg('更新于 ' + time, 'Updated at ' + time)),
    ['failed', 'partial'].includes(block?.status)
      ? h('span', { role: 'status' }, failure)
      : h('span', { role: 'status' }, msg('加载中', 'Loading')));
}

function statsRow(sections) {
  const fields = [
    ['facets', 'challenges', msg('开放挑战', 'Open challenges')],
    ['facets', 'disciplines', msg('学科', 'Disciplines')],
    ['facets', 'attempts', msg('累计尝试', 'Total attempts')],
    ['discussions', null, msg('讨论', 'Discussions')],
    ['participation', null, msg('骑士', 'Knights')],
  ];
  return h('dl', { className: 'pg-home-stats' }, fields.map(([name, key, label]) => {
    const block = sections[name];
    const data = block?.entry?.value;
    const value = key ? data?.[key] : data;
    const count = Number.isSafeInteger(value) && value >= 0 ? formatHomeNumber(value) : null;
    const status = !key || key === 'challenges'
      ? sectionStatus(block) : null;
    return h('div', { key: key ?? name }, h('dt', null, label),
      h('dd', null, count ?? '—'),
      status && h('dd', { className: 'pg-home-stat-status' }, status));
  }));
}

export function useHomeSections(query) {
  const scope = useRequestScope([query]);
  const [home, setHome] = React.useState(null);
  const [revision, setRevision] = React.useState(0);
  const [manualScope, setManualScope] = React.useState(null);
  const update = (change) => setHome((current) => ({
    scope, sections: change(current?.scope === scope ? current.sections : {}),
  }));
  const setSection = (name, change) => update((sections) => ({
    ...sections, [name]: change(sections[name]),
  }));

  async function refresh(name) {
    const request = scope.begin(name);
    if (!request) return;
    setSection(name, (previous) => ({ ...previous, status: 'loading' }));
    try {
      const result = await query({ action: 'home_section', section: name }, request.signal);
      if (!request.isCurrent()) return;
      if (result?.value !== undefined) {
        const { value, updatedAt, metadataStale } = result;
        const partial = name === 'competitions' && (metadataStale || value.some(({ periodsStale }) => periodsStale));
        const status = result.ok ? partial ? 'partial' : 'ready' : 'failed';
        setSection(name, () => ({ status, entry: { value, updatedAt, metadataStale } }));
      } else {
        setSection(name, (previous) => ({ ...previous, status: 'failed' }));
      }
    } catch {
      if (request.isCurrent()) setSection(name, (previous) => ({ ...previous, status: 'failed' }));
    } finally {
      request.finish();
    }
  }

  const refreshAll = () => {
    setRevision((value) => value + 1);
    return Promise.all(HOME_SECTIONS.map(refresh));
  };

  async function refreshHome() {
    if (scope.pending('manual-refresh') && !retryable) return;
    const request = scope.begin('manual-refresh');
    if (!request) return;
    setManualScope(scope);
    try {
      await refreshAll();
    } finally {
      if (request.isCurrent()) {
        request.finish();
        setManualScope(null);
      }
    }
  }

  React.useEffect(() => {
    if (!query) return;
    const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const request = scope.begin('cache');
    if (!request) return;
    const showCached = async () => {
      try {
        const result = await query({ action: 'home_cache' }, request.signal);
        if (!request.isCurrent() || !result?.ok) return;
        update((sections) => {
          const next = { ...sections };
          for (const name of HOME_SECTIONS) {
            const entry = result.sections?.[name];
            if (entry && !next[name]?.entry) next[name] = { ...next[name], entry };
          }
          return next;
        });
      } catch {} finally {
        request.finish();
      }
    };
    void showCached();
    let needsRefresh = !pageVisible();
    if (!needsRefresh) HOME_SECTIONS.forEach(refresh);
    const timer = setInterval(() => {
      if (!pageVisible()) { needsRefresh = true; return; }
      if (!scope.pending('manual-refresh')) { needsRefresh = false; void refreshAll(); }
    }, HOME_REFRESH_MS);
    const onVisibility = () => {
      if (!pageVisible() || !needsRefresh || scope.pending('manual-refresh')) return;
      needsRefresh = false;
      void refreshAll();
    };
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [scope, query]);

  const sections = home?.scope === scope ? home.sections : {};
  const retryable = HOME_SECTIONS.some((name) => ['failed', 'partial'].includes(sections[name]?.status));
  const refreshing = manualScope === scope;
  return [sections, refreshHome, refreshing, refreshing && !retryable, revision];
}

function readiness({ workspace, inspection, authStatus, actions }) {
  const agent = subagentCheck(workspace, inspection);
  const signedIn = authStatus === 'authenticated';
  const steps = [
    [true, msg('插件已加载', 'Plugin loaded'), msg('Playground 工作台已就绪', 'Playground Workbench is ready'),
      msg('查看版本', 'View version'), actions.versions],
    [agent.ready, msg('子智能体检查', 'Subagent check'), agent.detail,
      msg('检查子智能体', 'Check subagents'), workspace ? actions.recheck : actions.focusWorkspace, agent.status],
    [Boolean(workspace), msg('选择工作区', 'Choose a workspace'),
      [workspace?.title, msg('在 DSH 中登记、用于存放比赛文件的文件夹。', 'A folder registered in DSH for your competition files.')].filter(Boolean).join(' · '),
      msg('选择工作区', 'Choose workspace'), actions.focusWorkspace],
    [false, msg('创建主控对话', 'Create a controller chat'),
      msg('主控会在选定工作区协调赛题工作', 'The controller coordinates challenges in your workspace'),
      msg('创建主控对话', 'Set up controller'), actions.controller],
    [signedIn, msg('登录 Playground（可选）', 'Sign in to Playground (optional)'),
      msg('查看个人提交和请求评测时需要', 'For viewing your submissions and requesting evaluation'),
      signedIn ? msg('查看账号', 'View account') : msg('用 API 令牌登录', 'Sign in with an API token'), actions.settings],
  ];
  const next = steps.findIndex(([done], index) => !done && index > 1);
  return h('details', { className: 'pg-home-checks' }, h('summary', null, msg('准备就绪检查', 'Readiness check')),
    h('ol', { className: 'pg-home-readiness' }, steps.map(([done, title, detail, label, run, status], index) =>
      h('li', { key: index, 'data-state': done ? 'done' : index === next ? 'next' : 'todo' },
        h('span', { className: 'pg-home-step', 'aria-hidden': true }, done ? '✓' : String(index + 1).padStart(2, '0')),
        h('div', null, h('strong', null, title), h('small', null, detail)),
        h('span', { className: 'pg-home-step-status' }, status ?? (done ? msg('就绪', 'Ready') : msg('待完成', 'Pending'))),
        homeAction(label, run)))));
}

const titleOf = (item) => item && (msg(item.titleZh || item.title, item.title || item.titleZh) || item.id);
const scoreText = (result) => formatAttemptScore(result.score, result.scoreMax);
const scoreTone = (result) => result.failed ? 'error' : result.score === 0 ? 'warning' : 'score';

function welcome(actions, checks, heading) {
  return h('section', { className: 'pg-home-welcome' },
    h('div', null,
      h('h1', { tabIndex: -1, ref: heading }, msg('欢迎使用 Playground 工作台', 'Welcome to Playground Workbench')),
      h('p', null, msg('浏览公开赛题无需登录。', 'Browse public challenges without signing in.'))),
    h('div', { className: 'pg-home-actions' },
      homeAction(msg('浏览赛题', 'Browse challenges'), () => actions.browse(), 'pg-primary'),
      homeAction(msg('初始化工作区主控', 'Set up workspace controller'), actions.controller),
      homeAction(msg('AI 辅助出题', 'AI Author Task'), actions.authoring, 'pg-home-author')),
    checks);
}

function commandBar(controllerId, running, activity, now, actions, heading) {
  const status = running ? msg(running + ' 个子任务运行中', running + (running === 1 ? ' task running' : ' tasks running'))
    : controllerId ? msg('主控就绪', 'Controller ready') : msg('未初始化主控', 'No controller');
  const today = activity?.days?.get(beijingDate(now)) ?? 0;
  const lit = activity?.challenges?.length;
  const latest = activity?.latestScore;
  const lastAttempt = activity?.challenges?.[0]?.first;
  const { referenceScore, scoring } = attemptScore(lastAttempt);
  return h('header', { className: 'pg-home-command' },
    h('h1', { className: 'pg-sr-only', tabIndex: -1, ref: heading }, msg('工作台概览', 'Workbench overview')),
    h('div', { className: 'pg-home-telemetry' },
      h('span', { className: 'pg-home-status', 'data-tone': running ? 'running' : controllerId ? 'ready' : 'idle' }, status),
      lit != null && !activity.partial && h('span', null, msg('今日提交 ' + today + ' 次', today + (today === 1 ? ' submission today' : ' submissions today'))),
      lit != null && h('span', null, msg('已点亮 ' + lit + ' 题', lit + (lit === 1 ? ' challenge lit' : ' challenges lit'))),
      lastAttempt && h('button', { type: 'button', className: 'pg-home-link', onClick: actions.submissions,
        title: msg('查看提交', 'View submissions') },
      latest && latest.id !== lastAttempt.id ? msg('最近出分 #', 'Latest score #') + latest.id
        : msg('最近提交 #', 'Latest #') + lastAttempt.id,
      latest ? h('strong', { 'data-tone': scoreTone(latest) }, '· ' + scoreText(latest))
        : referenceScore != null && msg('· 参考分 ', '· Reference score ') + formatAttemptScore(referenceScore, scoring.scoreMax))),
    h('div', { className: 'pg-home-actions' },
      homeAction(controllerId ? msg('打开主控', 'Open controller') : msg('创建主控', 'Create controller'), actions.controller, 'pg-primary'),
      homeAction(msg('AI 辅助出题', 'AI Author Task'), actions.authoring, 'pg-home-author'),
      homeAction(msg('浏览赛题', 'Browse challenges'), () => actions.browse())));
}

function competitionsSection(block, now, actions, litIds) {
  const title = msg('正在进行的比赛', 'Live competitions');
  const items = block?.entry?.value;
  const status = sectionStatus(block);
  return h('section', { className: 'pg-home-competitions', 'aria-label': title },
    h('header', { className: 'pg-home-section-head' },
      h('h2', null, title),
      h('button', { type: 'button', className: 'pg-home-link', onClick: () => actions.browse() }, msg('查看全部 →', 'View all →'))),
    status,
    !items?.length ? !status && h('p', { className: 'pg-home-hint' }, msg('暂无进行中或即将开始的比赛。', 'No live or upcoming competitions.'))
      : h('ul', { className: 'pg-home-contest-list' }, items.map((item) => {
        const period = item.periods?.find(({ slug }) => slug === startingPeriod(item));
        const schedule = period || item;
        const remaining = deadline(schedule, now);
        const start = noticeScheduleDate(schedule.startAt)?.ms;
        const end = noticeScheduleDate(schedule.endAt)?.ms;
        const elapsed = Number.isFinite(start) && Number.isFinite(end) && start < end && now < end
          ? Math.max(0, (now - start) / (end - start)) : undefined;
        const ids = new Set((schedule.challengeIds ?? item.challengeIds ?? competitionSelection(item.id, period?.slug)?.challengeIds ?? []).map(String));
        const count = schedule.count ?? ids.size;
        const known = litIds && positiveCount(count) && ids.size === count && !item.periodsStale && !block.entry.metadataStale;
        const lit = known ? [...ids].filter((id) => litIds.has(id)).length : undefined;
        const progress = known ? lit / count : elapsed;
        return h('li', { key: item.id, className: 'pg-home-contest' },
          h('div', null,
            h('h3', null, [competitionName(item), periodName(period)].filter(Boolean).join(' · ')),
            h('div', { className: 'pg-home-contest-meta' },
              h('span', { 'data-status': schedule.status }, competitionStatusText(schedule.status)),
              item.periodsStale && h('span', null, msg('赛程暂未同步', 'Schedule out of date')),
              remaining && h('span', null, remaining),
              positiveCount(count) && h('span', null, known
                ? msg('已点亮 ' + lit + ' / ' + count + ' 题', lit + ' / ' + count + ' challenges lit')
                : msg(formatHomeNumber(count) + ' 道题', formatHomeNumber(count) + ' challenges')),
              !known && elapsed !== undefined && h('span', null, msg('赛程进度 ', 'Time elapsed ') + Math.floor(elapsed * 100) + '%')),
            progress !== undefined && h('progress', { className: 'pg-home-contest-progress', value: progress, max: 1,
              'data-personal': Boolean(known), 'aria-label': known ? msg('赛题点亮进度', 'Challenges lit') : msg('比赛时间进度', 'Competition time elapsed') })),
          homeAction(msg('看赛题', 'View challenges'), () => actions.browse({ value: competitionValue(item), period: period?.slug })));
      })));
}

function continueWorking(queue, checks, actions, openDetail, heading) {
  const title = msg('继续推进', 'Continue working');
  return h('section', { className: 'pg-home-queue', 'aria-label': title },
    h('header', { className: 'pg-home-section-head' }, h('h2', null, title)),
    !queue.length ? h('p', { className: 'pg-home-hint' }, msg('运行中的任务、收藏和最近提交的赛题会显示在这里。', 'Running tasks, saved challenges and recent submissions appear here.'))
      : h('ul', { className: queue.some((row) => row.bookmark) ? 'pg-home-saved' : undefined },
        queue.map(({ key, challenge, task, bookmark, progress }) => {
          const label = challenge?.title || challenge?.titleZh ? titleOf(challenge) : titleOf(progress?.challenge) || task?.label || challenge?.id || task.childId;
          const best = progress?.best;
          const count = progress?.count;
          const remove = msg(`移除收藏：${label}`, `Remove saved challenge: ${label}`);
          return h('li', { key },
            bookmark && h('span', { className: 'pg-sr-only' }, msg('收藏的赛题', 'Saved challenges')),
            h('button', { type: 'button', className: 'pg-home-row-title', title: label,
              ...(challenge ? openDetail(challenge, 'queue:' + key) : { onClick: actions.controller }) }, label),
            h('span', { className: 'pg-home-row-meta' },
              task && h('span', { 'data-tone': 'running' }, msg('运行中', 'Running')),
              best && h('span', { className: 'pg-home-score', 'data-tone': scoreTone(best) },
                (progress.incomplete ? msg('出分 ', 'Score ') : msg('最佳 ', 'Best ')) + scoreText(best)),
              count && !task && h('span', null, msg('提交 ' + count + ' 次', count + (count === 1 ? ' submission' : ' submissions')))),
            bookmark && h('button', { type: 'button', className: 'pg-button pg-bookmark', 'aria-label': remove, title: remove,
              onClick: () => { removeBookmark(bookmark.id); heading.current?.focus(); } }, h(BookmarkStar, { filled: true })));
        })),
    checks);
}

function heatmap(activity, now) {
  const dates = Array.from({ length: ACTIVITY_DAYS }, (_, i) => beijingDate(now - (ACTIVITY_DAYS - 1 - i) * DAY_MS));
  const weekday = new Intl.DateTimeFormat(currentLanguage() === 'zh' ? 'zh-CN' : 'en', { weekday: 'short', timeZone: 'UTC' });
  return h('div', { className: 'pg-home-calendar' },
    h('div', { className: 'pg-home-heatmap' },
      h('span', { 'aria-hidden': true }),
      dates.slice(0, 7).map((day) => h('span', { key: day, 'aria-hidden': true }, weekday.format(Date.parse(day)))),
      dates.map((day, i) => {
        const count = activity.days.get(day) ?? 0;
        const level = count >= 4 ? 3 : count >= 2 ? 2 : count;
        const label = day + ' · ' + msg('提交 ' + count + ' 次', count + (count === 1 ? ' submission' : ' submissions'));
        return h(React.Fragment, { key: day },
          i % 7 === 0 && h('time', { dateTime: day, 'aria-hidden': true }, day.slice(5).replace('-', '/')),
          h('svg', { role: 'img', 'aria-label': label, 'data-level': level, 'data-date': day, 'data-count': count },
            h('title', null, label), h('rect', { width: '100%', height: '100%', rx: 3, fill: 'currentColor' })));
      })),
    h('div', { className: 'pg-home-legend' },
      h('span', null, msg('北京时间', 'Beijing time')),
      ['0', '1', '2–3', '4+'].map((label, level) => h('span', { key: level }, h('i', { 'data-level': level }), label))));
}

function activityCard(activity, signedIn, taskRows, now, actions) {
  const title = msg('近 4 周解题活跃度', '4-Week Activity');
  const stat = (label, count) => h('div', null, h('dt', null, label), h('dd', null, count == null ? '—' : formatHomeNumber(count)));
  const visible = activity?.days?.size > 0;
  return h('section', { className: 'pg-home-activity', 'aria-label': title },
    h('header', { className: 'pg-home-section-head' }, h('h2', null, title),
      h('button', { type: 'button', className: 'pg-home-link', onClick: actions.submissions }, msg('参赛星海 →', 'Starfield →'))),
    visible ? heatmap(activity, now)
      : h('p', { className: 'pg-home-hint' },
        !signedIn ? msg('登录后可查看个人提交记录。', 'Sign in to see your submissions.')
          : !activity ? msg('正在读取提交记录…', 'Loading submissions…')
          : activity.failed ? msg('暂时无法读取提交记录。', 'Submissions are unavailable.')
          : msg('近 4 周暂无提交记录。', 'No submissions in the last 4 weeks.'),
        !signedIn && h('button', { type: 'button', className: 'pg-home-link', onClick: actions.settings }, msg('登录', 'Sign in'))),
    h('dl', { className: 'pg-home-metrics' },
      stat(msg('已点亮赛题', 'Challenges lit'), activity?.challenges?.length),
      stat(msg('累计提交', 'Total submissions'), activity?.total),
      stat(msg('工作区任务', 'Workspace tasks'), taskRows?.length)),
    activity?.partial && h('p', { className: 'pg-home-hint' }, msg('记录不完整，仅统计可核实的数据。', 'History is incomplete. Only verified records are shown.')));
}

function myActivity(running, events, actions) {
  const title = msg('需要关注 · 我的动态', 'My Activity');
  return h('section', { className: 'pg-home-events', 'aria-label': title },
    h('header', { className: 'pg-home-section-head' }, h('h2', null, title),
      h('button', { type: 'button', className: 'pg-home-link', onClick: actions.submissions }, msg('查看提交 →', 'View submissions →'))),
    !running.length && !events.length ? h('p', { className: 'pg-home-hint' }, msg('暂无运行中的任务或近期出分。', 'No running tasks or recent scores.'))
      : h('ul', null,
        running.slice(0, 3).map((row) => h('li', { key: row.childId },
          h('button', { type: 'button', onClick: actions.controller },
            h('span', { 'data-tone': 'running' }, msg('运行中', 'Running')),
            h('span', null, row.label || titleOf(row.challenge) || row.childId)))),
        events.map((event) => h('li', { key: event.id },
          h('button', { type: 'button', onClick: actions.submissions },
            h('span', null, '#' + event.id), h('span', null, titleOf(event.challenge)),
            h('strong', { className: 'pg-home-score', 'data-tone': scoreTone(event) },
              event.failed ? msg('评测失败', 'Failed') : scoreText(event)))))));
}

function listSection(title, block, list) {
  const status = sectionStatus(block);
  if (!list && !status) return null;
  return h('section', { 'aria-label': title }, h('h2', null, title), status, list);
}

function community(sections, now, feed, openDetail, { expanded, setExpanded, plazaId, plaza }) {
  const live = msg('实时动态', 'Live activity');
  const challenges = sections.challenges?.entry?.value;
  const latestList = expanded && challenges?.length ? h('ul', { className: 'pg-home-latest' }, challenges.map((item) =>
    h('li', { key: item.id }, h('button', { type: 'button', ...openDetail(item, 'latest:' + item.id) }, titleOf(item)),
      positiveCount(item.attempts) && h('span', null, msg(formatHomeNumber(item.attempts) + ' 次', formatHomeNumber(item.attempts) + ' attempts'))))) : null;
  const feedList = expanded && feed.length ? h('ul', { className: 'pg-home-feed' }, feed.map((item, index) => {
    const when = relativeFeedTime(item.time, now);
    return h('li', { key: index }, h('span', null, item.text),
      when ? h('time', { dateTime: item.time }, when) : null);
  })) : null;
  const latestSection = listSection(msg('最新挑战', 'Latest challenges'), sections.challenges, latestList);
  const feedSection = listSection(live, sections.feed, feedList);
  return h('section', { className: 'pg-home-community', ref: plaza, 'aria-label': msg('平台广场', 'Platform plaza') },
    h('div', { className: 'pg-home-pulse' },
      statsRow(sections),
      h('div', { className: 'pg-home-live' },
        h('strong', { 'data-live': Boolean(feed.length && sections.feed?.status === 'ready') }, live),
        feed.length ? h('span', { title: feed[0].text }, feed[0].text)
          : sectionStatus(sections.feed) || h('span', null, msg('暂无动态', 'No recent activity'))),
      h('button', { type: 'button', className: 'pg-home-link', 'aria-expanded': expanded, 'aria-controls': plazaId,
        onClick: () => setExpanded(!expanded) },
      expanded ? msg('收起平台广场 ▴', 'Hide platform plaza ▴') : msg('展开平台广场 ▾', 'Show platform plaza ▾'))),
    h('div', { id: plazaId, hidden: !expanded },
      expanded && h('div', { className: 'pg-home-lists' }, latestSection, feedSection,
        !latestSection && !feedSection && h('p', { className: 'pg-home-hint' }, msg('暂无新挑战或动态。', 'No new challenges or activity.')))));
}

export function HomePanel({ active = true, sections, revision, query, account, authStatus, workspace, inspection, controllerId, taskRows, controllerRows, taskSessions, webBase, actions, handoff, requestTask, renderFactorySlot }) {
  usePluginLanguage();
  const bookmarks = useBookmarks();
  const [detail, setDetail] = React.useState(null);
  const [expanded, setExpanded] = React.useState(false);
  const plazaId = React.useId();
  const plaza = React.useRef(null);
  React.useLayoutEffect(() => {
    if (expanded) plaza.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);
  const heading = React.useRef(null);
  const entries = React.useRef(new Map());
  const signedInAccount = authStatus === 'authenticated' ? account : undefined;
  const activity = useHomeActivity({ active, query, account: signedInAccount, webBase, revision });
  const detailProgress = useChallengeDetailProgress({ detail, active, query, webBase, controllerRows, taskSessions,
    account: signedInAccount });
  const now = Date.now();
  const myAttempts = activity?.challenges ?? [];
  const hasPersonalActivity = Boolean(controllerId || taskRows?.length || myAttempts.length || bookmarks.length);
  const running = taskRows?.filter((row) => row.state === 'running') ?? [];
  const queue = workQueue(running, bookmarks, myAttempts, webBase);
  const feedItems = sections.feed?.entry?.value;
  const feed = React.useMemo(() => (feedItems ?? []).map((item) => ({ ...item, text: feedText(item.text) }))
    .filter((item) => item.text).sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0)).slice(0, 8), [feedItems]);
  const openDetail = (item, focusKey) => ({
    'aria-haspopup': 'dialog',
    ref: (node) => { if (node) entries.current.set(focusKey, node); else entries.current.delete(focusKey); },
    onClick: () => setDetail({ ...item, focusKey }),
  });
  const checks = !controllerId && readiness({ workspace, inspection, authStatus, actions });
  const litIds = activity?.challenges && new Set(myAttempts.map(({ challenge }) => challenge.id));
  const competitions = competitionsSection(sections.competitions, now, actions, litIds);
  return h('main', { className: 'pg-home', 'aria-label': msg('Playground 首页', 'Playground home') },
    h('style', null, homeCss),
    hasPersonalActivity
      ? h(React.Fragment, null,
        commandBar(controllerId, running.length, activity, now, actions, heading),
        h('div', { className: 'pg-home-grid' },
          h('div', null, competitions, continueWorking(queue, checks, actions, openDetail, heading)),
          h('div', null, activityCard(activity, signedInAccount != null, taskRows, now, actions),
            myActivity(running, activity?.events ?? [], actions))))
      : h(React.Fragment, null, welcome(actions, checks, heading), competitions),
    community(sections, now, feed, openDetail, { expanded, setExpanded, plazaId, plaza }),
    detail ? h(ChallengeDetailDrawer, { key: detail.id, challenge: detail, query, handoff, requestTask, renderFactorySlot,
      progress: detailProgress, account: signedInAccount, baseUrl: webBase,
      close: () => setDetail(null), focusFallback: () => [entries.current.get(detail.focusKey), heading.current] }) : null);
}
