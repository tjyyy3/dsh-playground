import { webRootOf } from '../shared/web-address.js';
import { msg } from '../shared/preferences.js';
import { currentReply } from './task-evidence.js';

export const stopReasonLabels = () => ({
  completed: { detail: msg('完成', 'Completed') }, aborted: { detail: msg('已中止', 'Aborted'), state: msg('已中止', 'Aborted') },
  'max-tokens': { detail: msg('达到输出上限', 'Output limit reached'), state: msg('达到输出上限', 'Output limit reached') },
  refusal: { detail: msg('拒绝', 'Refused'), state: msg('拒绝执行', 'Task refused') }, error: { detail: msg('出错', 'Error'), state: msg('运行出错', 'Run failed') },
});

export function taskState(row) {
  if (row.state === 'running') return msg('运行中', 'Running');
  if (row.source === 'controller-direct') return msg('主控直做', 'Controller direct');
  if (row.source === 'standalone') {
    return row.recognition === 'auto'
      ? msg('自动识别', 'Auto-recognized')
      : msg('独立任务', 'Standalone task');
  }
  const reason = stopReasonLabels()[row.liveEnd?.stopReason || (row.state === 'settled' ? row.noticeStopReason : undefined)];
  if (reason?.state) return `${row.state === 'settled' ? msg('上次', 'Previous run: ') : ''}${reason.state}`;
  if (row.state === 'settled') return msg('已收到历史结果', 'Received a previous result');
  if (currentReply(row)) return msg('本次运行已结束 · 已收到结果', 'Run ended · Result received');
  return { ended: msg('本次运行已结束', 'Run ended'), unknown: msg('状态未知', 'Status unknown') }[row.state]
    || msg('状态未知', 'Status unknown');
}

export function taskTone(row) {
  if (row.state === 'running') return 'running';
  const reason = row.liveEnd?.stopReason || (row.state === 'settled' ? row.noticeStopReason : undefined);
  if (stopReasonLabels()[reason]?.state) return 'error';
  if (row.terminalText || row.state === 'ended' || row.source === 'controller-direct' || row.source === 'standalone') return 'result';
  return 'unknown';
}

export function taskProvider({ provider, mode, source }, language) {
  if (source === 'controller-direct' || mode === 'controller-direct') {
    return language === 'en' ? 'Controller direct' : '主控直做';
  }
  if (source === 'standalone' || mode === 'standalone') {
    return language === 'en' ? 'Standalone chat' : '独立对话';
  }
  const known = provider || (mode === 'continuable' || mode === 'one-shot' ? 'dsh' : undefined);
  if (known === 'codex') return 'Codex';
  if (known === 'dsh' || known === 'spawn' || known === 'fork') return language === 'en' ? 'DSH subagent' : 'DSH 子智能体';
  return known || (language === 'en' ? 'Unknown provider' : '提供方未知');
}

export function challengeSubtitle({ id, baseUrl }, configuredBase) {
  const taskPlatform = webRootOf(baseUrl);
  const configuredPlatform = webRootOf(configuredBase);
  return taskPlatform && configuredPlatform && taskPlatform !== configuredPlatform
    ? `${id} · ${taskPlatform}` : id;
}

function asDate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export const LINKING_GRACE_MS = 30_000;
export const LINKING_GRACE_CONTROLLER_MS = 60_000;

export function linkingGraceRemainingMs(row, { now = Date.now(), controllerRunning = false } = {}) {
  if (!row || (row.challenge?.id && row.challenge?.baseUrl)) return 0;
  if (row.category === 'maintenance' || row.source === 'standalone' || row.source === 'controller-direct') return 0;
  if (row.state !== 'running') return 0;
  const stamp = asDate(row.createdAt) || asDate(row.activeSince);
  const windowMs = controllerRunning ? LINKING_GRACE_CONTROLLER_MS : LINKING_GRACE_MS;
  if (!stamp) return controllerRunning ? windowMs : 0;
  const age = now - stamp.getTime();
  if (age < -5000 || age > windowMs) return 0;
  return Math.max(0, windowMs - Math.max(0, age));
}

export function isLinkingChallenge(row, options) {
  return linkingGraceRemainingMs(row, options) > 0;
}

export function calendarTime(value, language, now = Date.now()) {
  const date = asDate(value);
  if (!date) return null;
  const today = new Date(now);
  const time = date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let label = time;
  if (date.toDateString() !== today.toDateString()) {
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const prefix = language === 'en' ? 'Yesterday' : '昨天';
    label = date.toDateString() === yesterday.toDateString()
      ? `${prefix} ${time}`
      : date.toLocaleDateString(language, { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return { dateTime: date.toISOString(), title: date.toLocaleString(language), label };
}

export function taskRowTime(row, language, now = Date.now()) {
  const stamp = calendarTime(row.createdAt, language, now);
  if (!stamp) return null;
  return { ...stamp, label: language === 'en' ? `Created ${stamp.label}` : `创建于 ${stamp.label}` };
}

export function taskRunningTime(row, language, now = Date.now()) {
  const since = row.mode !== 'external' && row.state === 'running' && asDate(row.activeSince);
  if (!since || since.getTime() > now) return taskRowTime(row, language, now);
  const seconds = Math.floor((now - since.getTime()) / 1000);
  const duration = [Math.floor(seconds / 60), String(seconds % 60).padStart(2, '0')].join(':');
  return { dateTime: since.toISOString(), title: since.toLocaleString(language),
    duration };
}
