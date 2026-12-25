import * as React from 'react';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { challengeEndTime, challengeLifecycleState, parsePlatformTime } from '../../../lib/task/evidence.js';

// The rail above 全部赛题 lists the competitions, periods and loaded challenges that end or start within this
// many days, soonest first. Nothing here is personalized: every entry shows its own countdown as its reason.
export const DEADLINE_WINDOW_DAYS = 14;
// A countdown at most this long is marked urgent.
const URGENT_MS = 3 * 86_400_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const RAIL_MAX = 6;

// Competition and period times are instants with an offset or Z; a bare date is not one.
const parseInstant = (value) => (typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN);

// The whole days until `at`, or the whole hours under a day (a full day reads as 1 day, not 24 hours); null once
// `at` has passed. Both round up, like the info row's countdown.
export function timeUntil(at, now) {
  const left = at - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  const hours = Math.ceil(left / HOUR_MS);
  if (hours < 24) return { unit: 'hour', value: Math.max(1, hours), left };
  return { unit: 'day', value: Math.ceil(left / DAY_MS), left };
}

const withinWindow = (left, windowDays) => left <= windowDays * DAY_MS;

// A competition or one of its periods that ends within the window, else one that starts within it.
export function scheduleTarget({ startAt, endAt, status }, { now = Date.now(), windowDays = DEADLINE_WINDOW_DAYS } = {}) {
  if (status === 'ended') return null;
  const end = parseInstant(endAt);
  const untilEnd = Number.isFinite(end) ? timeUntil(end, now) : null;
  if (untilEnd && withinWindow(untilEnd.left, windowDays)) return { kind: 'deadline', at: end, ...untilEnd };
  const start = parseInstant(startAt);
  const untilStart = Number.isFinite(start) ? timeUntil(start, now) : null;
  if (untilStart && withinWindow(untilStart.left, windowDays)) return { kind: 'start', at: start, ...untilStart };
  return null;
}

// An open challenge whose deadline falls within the window.
export function challengeTarget(challenge, { now = Date.now(), windowDays = DEADLINE_WINDOW_DAYS } = {}) {
  if (challengeLifecycleState(challenge, now) !== 'open') return null;
  const end = parsePlatformTime(challengeEndTime(challenge));
  const until = Number.isFinite(end) ? timeUntil(end, now) : null;
  return until && withinWindow(until.left, windowDays) ? { at: end, ...until } : null;
}

// The words after the number: `3 天后截止`, `12 小时后截止`, `2 天后开赛`.
export function countdownLabel({ unit, value }, kind = 'deadline') {
  if (unit === 'hour') {
    return kind === 'start'
      ? msg('小时后开赛', value === 1 ? 'hour until start' : 'hours until start')
      : msg('小时后截止', value === 1 ? 'hour until deadline' : 'hours until deadline');
  }
  return kind === 'start'
    ? msg('天后开赛', value === 1 ? 'day until start' : 'days until start')
    : msg('天后截止', value === 1 ? 'day until deadline' : 'days until deadline');
}

// Collapsed, the head stands in for the rows and counts the chips they list, so expanding shows every entry counted.
const competitionCount = (shown) => msg(`${shown} 项比赛`, `${shown} competition${shown === 1 ? '' : 's'}`);
const challengeCount = (shown) => msg(`${shown} 道赛题`, `${shown} challenge${shown === 1 ? '' : 's'}`);

// `events` are `{ key, label, open: { value, period }, kind, unit, value, left }` competitions and periods, where
// `open` is what the chip selects; `challenges` are `{ item, unit, value, left }` open cards. Both arrive soonest
// first; each group is one row that scrolls sideways and shows its first RAIL_MAX. Nothing renders when both are
// empty. A challenge chip passes its button to `onOpenChallenge`, so closing the drawer returns focus to it.
export function DeadlineRail({ events, challenges, onOpenEvent, onOpenChallenge }) {
  // Ahead of the early return: the catalog keeps the element mounted while the data comes and goes, and a hook must
  // keep its place between renders.
  const [collapsed, setCollapsed] = React.useState(false);
  if (!events.length && !challenges.length) return null;
  // One group alone leaves its label out, which gives its chips the whole row.
  const bothGroups = events.length > 0 && challenges.length > 0;
  // The visible text leads with the countdown; the accessible name keeps that order so it contains the label.
  const countdown = (target, kind) => `${target.value} ${countdownLabel(target, kind)}`;
  // Only a deadline is urgent; a start is news, not a reason to hurry.
  const chip = (target, kind, title, { key, name, ...props }) => h('li', { key },
    h('button', { type: 'button', className: 'pg-deadline-chip', 'data-kind': kind,
      'data-urgent': kind === 'deadline' && target.left <= URGENT_MS ? 'true' : undefined,
      title: name, 'aria-label': name, ...props },
    h('span', { className: 'pg-deadline-when' }, h('strong', null, String(target.value)), countdownLabel(target, kind)),
    h('span', { className: 'pg-deadline-title' }, title)));
  const group = (label, items, render) => (items.length ? h('div', { className: 'pg-catalog-deadline-group', role: 'group', 'aria-label': label },
    bothGroups ? h('span', { className: 'pg-catalog-deadline-kind', 'aria-hidden': true }, label) : null,
    h('ul', { className: 'pg-catalog-deadline-list' }, items.slice(0, RAIL_MAX).map(render))) : null);
  const summary = [events.length ? competitionCount(Math.min(events.length, RAIL_MAX)) : null,
    challenges.length ? challengeCount(Math.min(challenges.length, RAIL_MAX)) : null].filter(Boolean).join(' · ');
  return h('section', { className: 'pg-catalog-deadlines', 'aria-label': msg('两周内开赛或截止', 'Starting or closing within two weeks') },
    h('div', { className: 'pg-catalog-deadline-head' },
      h('div', { className: 'pg-catalog-deadline-head-main' },
        h('h3', { className: 'pg-catalog-deadline-heading' }, msg('两周内开赛或截止', 'Starting or closing within two weeks')),
        collapsed ? h('span', { className: 'pg-catalog-deadline-summary' }, summary) : null),
      h('button', { type: 'button', className: 'pg-catalog-deadline-toggle', 'aria-expanded': !collapsed,
        'aria-controls': 'pg-catalog-deadline-lists', onClick: () => setCollapsed((previous) => !previous) },
        collapsed ? msg('展开', 'Expand') : msg('收起', 'Collapse'))),
    // Collapsing unmounts the rows, so a drawer closing onto a hidden chip falls back to its card.
    collapsed ? null : h('div', { className: 'pg-catalog-deadline-lists', id: 'pg-catalog-deadline-lists' },
      group(msg('比赛', 'Competitions'), events, (event) => chip(event, event.kind, event.label, {
        key: event.key,
        name: msg(`打开比赛：${countdown(event, event.kind)} ${event.label}`, `Open competition: ${countdown(event, event.kind)} ${event.label}`),
        onClick: () => onOpenEvent(event.open) })),
      group(msg('赛题', 'Challenges'), challenges, ({ item, ...target }) => {
        const title = msg(item.titleZh || item.title, item.title || item.titleZh) || item.id;
        return chip(target, 'deadline', title, { key: String(item.id), 'aria-haspopup': 'dialog',
          name: msg(`查看详情：${countdown(target, 'deadline')} ${title}`, `View details: ${countdown(target, 'deadline')} ${title}`),
          onClick: (event) => onOpenChallenge(item, event?.currentTarget) });
      })));
}
