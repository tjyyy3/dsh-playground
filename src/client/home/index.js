import * as React from 'react';
import { currentLanguage, msg, usePluginLanguage } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import {
  CLI_GUIDE_URL,
  evaluateHealthCheck,
  healthSummaryHeadline,
  MyWorkHealth,
  useEnvironmentDiagnostics,
} from '../shared/health-check.js';
import { removeBookmark, useBookmarks } from '../shared/bookmarks.js';
import { useRequestScope } from '../shared/request-scope.js';
import { ChallengeDetailDrawer } from '../catalog/detail.js';
import { competitionName, competitionStatusText, competitionValue, periodName, startingPeriod } from '../catalog/index.js';
import { useChallengeDetailProgress } from '../catalog/detail-progress.js';
import { attemptScore, formatAttemptScore } from '../../../lib/task/evidence.js';
import { noticeScheduleDate } from '../controller/competition-notice-state.js';
import { personalActivity } from './activity.js';
import { ContributionHeatmap } from './heatmap.js';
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
  const days = Math.ceil(left / 86400000);
  const hours = Math.ceil(left / 3600000);
  return status === 'upcoming'
    ? (hours < 24 ? msg('约 ' + hours + ' 小时后开始', 'Starts in ~' + hours + ' h') : msg(days + ' 天后开始', 'Starts in ' + days + ' d'))
    : (hours < 24 ? msg('约剩 ' + hours + ' 小时', '~' + hours + ' h left') : msg('剩 ' + days + ' 天', days + ' d left'));
}

function homeAction(label, onClick, primary = false) {
  return h('button', { type: 'button', className: 'pg-button' + (primary ? ' pg-primary' : ''), onClick }, label);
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
  const [manualScope, setManualScope] = React.useState(null);
  const [revision, setRevision] = React.useState(0);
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

  const refreshAll = () => Promise.all(HOME_SECTIONS.map(refresh));

  async function refreshHome() {
    if (scope.pending('manual-refresh') && !retryable) return;
    const request = scope.begin('manual-refresh');
    if (!request) return;
    setManualScope(scope);
    setRevision((value) => value + 1);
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
    if (!needsRefresh) void refreshAll();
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

function stepGlyph(status, done, index) {
  if (done || status === 'pass') return '✓';
  if (status === 'fail') return '×';
  if (status === 'warn') return '!';
  if (status === 'checking') return '…';
  return String(index + 1).padStart(2, '0');
}

function readiness({ workspace, health, checking, canCheck, runCheck, checkCli, copyState, copyInstallCommand, actions }) {
  const byId = Object.fromEntries(health.items.map((item) => [item.id, item]));
  const hostItem = byId.host;
  const subagentItem = byId.subagent;
  const cliItem = byId.cli;
  const accountItem = byId.account;

  const hostDetail = ['fail', 'checking'].includes(hostItem.status)
    ? hostItem.detail
    : msg('插件已加载 · ', 'Plugin loaded · ') + hostItem.detail;

  const cliAction = () => {
    if (cliItem.actionKind === 'check_cli' && canCheck) {
      return h('button', { type: 'button', className: 'pg-button', disabled: checking, onClick: runCheck || checkCli },
        msg('检测 CLI', 'Check CLI'));
    }
    if (cliItem.actionKind === 'install_cli') {
      return h('button', { type: 'button', className: 'pg-button', onClick: copyInstallCommand },
        copyState?.status === 'copied' ? msg('已复制', 'Copied') : health.installCopy.buttonLabel);
    }
    if (cliItem.actionKind === 'install_cli_recheck') {
      return h('span', { className: 'pg-home-readiness-actions' },
        canCheck ? h('button', { type: 'button', className: 'pg-button', disabled: checking, onClick: runCheck || checkCli },
          msg('重新检测', 'Re-check')) : null,
        h('button', { type: 'button', className: 'pg-button', onClick: copyInstallCommand },
          copyState?.status === 'copied' ? msg('已复制', 'Copied') : health.installCopy.buttonLabel));
    }
    if (cliItem.actionKind === 'cli_guide') {
      return h('a', { className: 'pg-button', href: CLI_GUIDE_URL, target: '_blank', rel: 'noopener noreferrer' },
        msg('更新指南', 'Update guide'));
    }
    return null;
  };

  const cliExtra = (cliItem.actionKind === 'install_cli' || cliItem.actionKind === 'install_cli_recheck')
    ? (copyState?.status === 'copied'
      ? h('span', { className: 'pg-health-copy-status', role: 'status' }, msg('已复制到剪贴板', 'Copied to clipboard'))
      : copyState?.status === 'fallback'
        ? h('code', { className: 'pg-health-copy-fallback', role: 'status' }, copyState.value)
        : null)
    : null;

  const accountActionLabel = accountItem.status === 'pass'
    ? msg('查看账号', 'View account')
    : accountItem.actionKind === 'account'
      ? msg('前往账号设置', 'Account settings')
      : msg('用 API 令牌登录', 'Sign in with an API token');

  const steps = [
    {
      id: 'host',
      done: hostItem.status === 'pass',
      status: hostItem.status,
      title: hostItem.title,
      detail: hostDetail,
      statusLabel: hostItem.statusLabel,
      control: homeAction(msg('查看版本', 'View version'), actions.versions),
    },
    {
      id: 'workspace',
      done: Boolean(workspace),
      status: workspace ? 'pass' : 'todo',
      title: msg('选择工作区', 'Choose a workspace'),
      detail: [workspace?.title, msg('在 DSH 中登记、用于存放比赛文件的文件夹。', 'A folder registered in DSH for your competition files.')].filter(Boolean).join(' · '),
      statusLabel: workspace ? msg('已就绪', 'Ready') : msg('待完成', 'Pending'),
      control: homeAction(msg('选择工作区', 'Choose workspace'), actions.focusWorkspace),
    },
    {
      id: 'controller',
      done: false,
      status: 'todo',
      title: msg('创建主控对话', 'Create a controller chat'),
      detail: msg('主控会在选定工作区协调赛题工作', 'The controller coordinates challenges in your workspace'),
      statusLabel: msg('待完成', 'Pending'),
      control: homeAction(msg('创建主控对话', 'Set up controller'), actions.controller),
    },
    {
      id: 'subagent',
      optional: true,
      done: subagentItem.status === 'pass',
      status: subagentItem.status,
      title: subagentItem.status === 'pass'
        ? subagentItem.title
        : msg('Codex / 子智能体（可选）', 'Codex / Subagents (optional)'),
      detail: subagentItem.detail,
      statusLabel: subagentItem.statusLabel,
      control: homeAction(
        workspace ? msg('检查子智能体', 'Check subagents') : msg('选择工作区', 'Choose workspace'),
        workspace ? actions.recheck : actions.focusWorkspace,
      ),
    },
    {
      id: 'cli',
      optional: true,
      done: cliItem.status === 'pass',
      status: cliItem.status,
      title: cliItem.status === 'pass' || cliItem.status === 'warn'
        ? msg('Playground CLI', 'Playground CLI')
        : msg('Playground CLI（可选）', 'Playground CLI (optional)'),
      detail: cliItem.detail,
      extra: cliExtra,
      statusLabel: cliItem.statusLabel,
      control: cliAction(),
    },
    {
      id: 'account',
      optional: true,
      done: accountItem.status === 'pass',
      status: accountItem.status,
      title: accountItem.status === 'optional'
        ? msg('账号与凭据一致性（可选）', 'Account & credential alignment (optional)')
        : msg('账号与凭据一致性', 'Account & credential alignment'),
      detail: accountItem.detail,
      statusLabel: accountItem.statusLabel,
      control: homeAction(accountActionLabel, actions.settings),
    },
  ];
  const nextId = workspace ? 'controller' : 'workspace';
  return h('div', null,
    h('div', { className: 'pg-home-readiness-head' },
      h('h3', null, msg('准备就绪检查', 'Readiness check')),
      h('span', { className: 'pg-home-readiness-summary', 'data-tone': health.overallTone },
        h('span', { className: 'pg-health-dot', 'data-tone': health.overallTone, 'aria-hidden': true }),
        healthSummaryHeadline(health))),
    h('ol', { className: 'pg-home-readiness' }, steps.map((step, index) =>
      h('li', {
        key: step.id,
        'data-check': step.id,
        'data-optional': step.optional ? 'true' : undefined,
        'data-state': step.done ? 'done' : step.id === nextId ? 'next' : 'todo',
        'data-status': step.status,
      },
      h('span', { className: 'pg-home-step', 'aria-hidden': true }, stepGlyph(step.status, step.done, index)),
      h('div', null, h('strong', null, step.title), h('small', null, step.detail), step.extra || null),
      h('span', { className: 'pg-home-step-status' }, step.statusLabel),
      step.control || h('span', null)))));
}

function myWork({ workspace, health, diagnostics, checking, canCheck, runCheck, checkCli, copyState, copyInstallCommand, controllerId, taskRows, authStatus, latest, activity, now, actions, savedList }) {
  const running = taskRows?.filter((row) => row.state === 'running').length ?? 0;
  const { finalScore, referenceScore, scoring } = attemptScore(latest);
  const score = formatAttemptScore(finalScore ?? referenceScore, scoring.scoreMax);
  const signedIn = authStatus === 'authenticated';
  const latestText = latest
    ? '#' + latest.id + (Number.isFinite(finalScore) ? ' · ' + score
      : referenceScore !== undefined ? msg(' · 参考分 ', ' · Reference score ') + score : '')
    : null;
  const litValue = activity && !activity.failed ? formatHomeNumber(activity.challenges.length) : '—';
  const subValue = activity && !activity.failed ? formatHomeNumber(activity.total) : '—';
  const taskValue = taskRows ? formatHomeNumber(taskRows.length) : '—';
  return h('section', { className: 'pg-home-work' },
    h('div', { className: 'pg-home-work-head' },
      h('h2', null, msg('我的工作', 'My work')),
      controllerId
        ? h('span', { className: 'pg-home-ready', 'data-running': running > 0 ? 'true' : undefined },
          running > 0 ? msg(`已初始化 · ${running} 运行中`, `Initialized · ${running} running`) : msg('已初始化', 'Initialized'))
        : canCheck
          ? h('button', {
            type: 'button',
            className: 'pg-button pg-home-health-trigger',
            disabled: checking,
            onClick: runCheck,
          }, checking ? msg('正在体检…', 'Checking…') : diagnostics ? msg('重新体检', 'Re-check') : msg('一键体检', 'Run check'))
          : null),
    controllerId
      ? h(React.Fragment, null,
        h('dl', { className: 'pg-home-work-kpis' },
          h('div', null, h('dt', null, msg('已点亮赛题', 'Lit challenges')), h('dd', null, litValue)),
          h('div', null, h('dt', null, msg('累计提交', 'Submissions')), h('dd', null, subValue)),
          h('div', null, h('dt', null, msg('派出的任务', 'Dispatched tasks')),
            h('dd', { title: workspace?.title || workspace?.workspaceId }, taskValue))),
        latestText ? h('p', { className: 'pg-home-work-latest' },
          h('span', null, msg('最近提交', 'Latest submission')),
          h('strong', null, latestText)) : null,
        signedIn
          ? h(ContributionHeatmap, { days: activity && !activity.failed ? activity.days : null, now, onOpenStarfield: actions.submissions })
          : h('p', { className: 'pg-note pg-home-heatmap-signed-out' },
            msg('登录 Playground 后展示近 26 周解题热力图。', 'Sign in to Playground to see your 26-week activity heatmap.')),
        h(MyWorkHealth, {
          summary: health,
          diagnostics,
          checking,
          canCheck,
          onRunCheck: runCheck,
          checkCli,
          actions,
        }),
        h('div', { className: 'pg-home-actions' },
          homeAction(msg('打开主控', 'Open controller'), actions.controller, true),
          homeAction(msg('看提交', 'View submissions'), actions.submissions),
          actions.authoring ? homeAction(msg('出题工坊', 'Authoring Studio'), actions.authoring) : null))
      : readiness({ workspace, health, checking, canCheck, runCheck, checkCli, copyState, copyInstallCommand, actions }), savedList);
}

function competitionsSection(block, now, actions) {
  const title = msg('进行中的比赛', 'Ongoing competitions');
  const items = block?.entry?.value;
  const status = sectionStatus(block);
  if (!items?.length) return status && h('section', { className: 'pg-home-competitions pg-home-placeholder', 'aria-label': title },
    h('strong', null, title), status);
  return h('section', { className: 'pg-home-competitions', 'aria-label': title },
    h('header', { className: 'pg-home-section-head' },
      h('h2', null, title),
      h('small', null, msg(items.length + ' 场', items.length + ' competitions')),
      homeAction(msg('查看全部 →', 'View all →'), actions.browse)),
    status,
    h('ul', { className: 'pg-home-contest-list' }, items.map((item) => {
      const period = item.periods?.find(({ slug }) => slug === startingPeriod(item));
      const schedule = period || item;
      const status = schedule.status;
      const remaining = deadline(schedule, now);
      const count = period ? period.count : item.count;
      const start = noticeScheduleDate(schedule.startAt)?.ms;
      const end = noticeScheduleDate(schedule.endAt)?.ms;
      const progress = status === 'live' && Number.isFinite(start) && Number.isFinite(end) && start < now && now < end
        ? (now - start) / (end - start) : undefined;
      return h('li', { key: item.id, className: 'pg-home-contest' },
        h('h3', null, [competitionName(item), periodName(period)].filter(Boolean).join(' · ')),
        h('div', { className: 'pg-home-contest-meta' },
          h('span', { 'data-status': status }, competitionStatusText(status)),
          item.periodsStale && h('span', null, msg('赛程暂未同步', 'Schedule out of date')),
          remaining && h('span', null, remaining),
          positiveCount(count) && h('span', null, msg(formatHomeNumber(count) + ' 道题', formatHomeNumber(count) + ' challenges'))),
        progress !== undefined ? h('progress', { className: 'pg-home-contest-progress', value: progress, max: 1,
          'aria-label': msg('比赛时间进度', 'Competition time elapsed') }) : null,
        homeAction(msg('看赛题', 'View challenges'), () => actions.browse({ value: competitionValue(item), period: period?.slug })));
    })));
}

function listSection(title, block, list) {
  const status = sectionStatus(block);
  if (!list && !status) return null;
  return h('section', { className: list ? undefined : 'pg-home-placeholder', 'aria-label': title },
    h(list ? 'h2' : 'strong', null, title), status, list);
}

function latestAttempt(result, account) {
  if (!result?.ok) return undefined;
  const when = ({ createdAt }) => Date.parse(createdAt) || 0;
  return Object.values(result.byId ?? {}).flatMap(({ items }) => items ?? [])
    .filter((item) => positiveCount(item?.id) && (item.authorId == null || String(item.authorId) === String(account)))
    .reduce((latest, item) => !latest || when(item) > when(latest) || (when(item) === when(latest) && item.id > latest.id)
      ? item : latest, undefined);
}

export function HomePanel({ active = true, sections, revision = 0, query, account, authStatus, authReason, credentialDrift, cliResult, cliUpdate, checkCli, diagnosticsResult, diagnosticsChecking, onRunDiagnostics, diagnosticsQuery, onDiagnosticsResult, workspace, inspection, controllerId, taskRows, controllerRows, taskSessions, webBase, actions, handoff, requestTask, renderFactorySlot }) {
  usePluginLanguage();
  const bookmarks = useBookmarks();
  const [attempt, setAttempt] = React.useState(null);
  const [detail, setDetail] = React.useState(null);
  const [copyState, setCopyState] = React.useState(null);
  const copyScope = useRequestScope([]);
  const heading = React.useRef(null);
  const entries = React.useRef(new Map());
  const { diagnostics, checking, runCheck } = useEnvironmentDiagnostics({
    query,
    checkCli,
    externalResult: diagnosticsResult,
    externalChecking: diagnosticsChecking,
    externalRunCheck: onRunDiagnostics,
    externalQuery: diagnosticsQuery,
    onResult: onDiagnosticsResult,
    autoRun: active && typeof onRunDiagnostics !== 'function',
  });
  const health = evaluateHealthCheck({
    diagnostics,
    checkingDiagnostics: checking,
    workspace,
    inspection,
    cliResult,
    cliUpdate,
    authStatus,
    authReason,
    credentialDrift,
  });
  const canCheck = typeof query === 'function' || typeof checkCli === 'function';
  const copyInstallCommand = async () => {
    const request = copyScope.begin('copy-install');
    if (!request) return;
    const { command } = health.installCopy;
    setCopyState(null);
    try {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('clipboard unavailable');
      await globalThis.navigator.clipboard.writeText(command);
      if (request.isCurrent()) setCopyState({ status: 'copied' });
    } catch {
      if (request.isCurrent()) setCopyState({ status: 'fallback', value: command });
    } finally {
      request.finish();
    }
  };

  React.useEffect(() => {
    setAttempt(null);
    if (!active || !controllerId || authStatus !== 'authenticated' || account == null) return;
    const abort = new AbortController();
    void Promise.resolve().then(() => query({ action: 'my_attempts_summary' }, abort.signal)).then((result) => {
      if (!abort.signal.aborted) {
        setAttempt({ account, webBase, value: latestAttempt(result, account), activity: personalActivity(result, account, webBase) });
      }
    }).catch(() => {});
    return () => abort.abort();
  }, [active, query, controllerId, authStatus, account, webBase, revision]);

  const signedInAccount = authStatus === 'authenticated' ? account : undefined;
  const detailProgress = useChallengeDetailProgress({ detail, active, query, webBase, controllerRows, taskSessions,
    account: signedInAccount });
  const now = Date.now();
  const feed = sections.feed?.entry?.value?.slice(0, 8).map((item) => ({ ...item, text: feedText(item.text) })).filter((item) => item.text);
  const challenges = sections.challenges?.entry?.value?.slice(0, 6);
  const savedList = bookmarks.length ? h('section', { className: 'pg-home-saved', 'aria-label': msg('收藏的赛题', 'Saved challenges') },
    h('h3', null, msg('收藏的赛题', 'Saved challenges')),
    h('ul', null, bookmarks.slice(0, 5).map((item) => {
      const title = msg(item.titleZh || item.title, item.title || item.titleZh) || item.id;
      const focusKey = `saved:${item.id}`;
      return h('li', { key: item.id },
        h('button', { type: 'button', className: 'pg-button', 'aria-haspopup': 'dialog',
          ref: (node) => { if (node) entries.current.set(focusKey, node); else entries.current.delete(focusKey); },
          onClick: () => setDetail({ ...item, focusKey }) }, title),
        h('button', { type: 'button', className: 'pg-button', 'aria-label': msg(`移除收藏：${title}`, `Remove saved challenge: ${title}`),
          onClick: () => {
            removeBookmark(item.id);
            heading.current?.focus();
          } }, msg('移除', 'Remove')));
    }))) : null;
  const latestList = challenges?.length ? h('ul', { className: 'pg-home-latest' }, challenges.map((item) => {
    const title = msg(item.titleZh || item.title, item.title || item.titleZh) || item.id;
    return h('li', { key: item.id }, h('button', { type: 'button', 'aria-haspopup': 'dialog',
      ref: (node) => { if (node) entries.current.set(item.id, node); else entries.current.delete(item.id); },
      onClick: () => setDetail({ ...item }) }, title),
    positiveCount(item.attempts) ? h('span', null, msg(formatHomeNumber(item.attempts) + ' 次', formatHomeNumber(item.attempts) + ' attempts')) : null);
  })) : null;
  const feedList = feed?.length ? h('ul', { className: 'pg-home-feed' }, feed.map((item, index) => {
    const when = relativeFeedTime(item.time, now);
    return h('li', { key: index }, h('span', null, item.text),
      when ? h('time', { dateTime: item.time }, when) : null);
  })) : null;
  const latestSection = listSection(msg('最新挑战', 'Latest challenges'), sections.challenges, latestList);
  const feedSection = listSection(msg('实时动态', 'Live activity'), sections.feed, feedList);
  return h('main', { className: 'pg-home', 'aria-label': msg('Playground 首页', 'Playground home') },
    h('style', null, homeCss),
    h('div', { className: 'pg-home-top' },
      h('section', { className: 'pg-home-hero' },
        h('p', { className: 'pg-home-kicker' }, msg('OPEN AGENTIC SCIENCE PLATFORM', 'OPEN AGENTIC SCIENCE PLATFORM')),
        h('h1', { tabIndex: -1, ref: heading }, msg('从一道题直击科研现场', 'Start with a real research challenge')),
        h('p', { className: 'pg-home-tagline' }, msg('碳基硅基各显本领。', 'A place for people and agents to do science.')),
        h('div', { className: 'pg-home-actions' }, homeAction(msg('浏览赛题', 'Browse challenges'), () => actions.browse(), true),
          homeAction(controllerId ? msg('继续主控对话', 'Continue controller chat') : msg('创建主控', 'Set up a controller'), actions.controller),
          actions.authoring ? homeAction(msg('出题工坊', 'Authoring Studio'), actions.authoring) : null),
        h('p', { className: 'pg-note pg-home-browse-hint' }, msg('浏览公开赛题无需登录。', 'Browse public challenges without signing in.')),
        statsRow(sections)),
      myWork({ workspace, health, diagnostics, checking, canCheck, runCheck, checkCli, copyState, copyInstallCommand,
        controllerId, taskRows, authStatus, now,
        latest: authStatus === 'authenticated' && attempt?.account === account && attempt?.webBase === webBase ? attempt?.value : undefined,
        activity: authStatus === 'authenticated' && attempt?.account === account && attempt?.webBase === webBase ? attempt?.activity : undefined,
        actions, savedList })),
    competitionsSection(sections.competitions, now, actions),
    latestSection || feedSection ? h('div', { className: 'pg-home-lists' }, latestSection, feedSection) : null,
    detail ? h(ChallengeDetailDrawer, { key: detail.id, challenge: detail, query, handoff, requestTask, renderFactorySlot,
      progress: detailProgress, account: signedInAccount, baseUrl: webBase,
      close: () => setDetail(null), focusFallback: () => [entries.current.get(detail.focusKey ?? detail.id), heading.current] }) : null);
}
