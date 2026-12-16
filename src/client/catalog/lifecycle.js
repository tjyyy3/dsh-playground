import { challengeEndTime, challengeLifecycleState, challengeStartTime, parsePlatformTime } from '../../../lib/task/evidence.js';
import { msg } from '../shared/preferences.js';

const beijingClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatLifecycleTime(value) {
  const ms = parsePlatformTime(value);
  if (!Number.isFinite(ms)) return '';
  const parts = Object.fromEntries(beijingClock.formatToParts(new Date(ms)).map(({ type, value: part }) => [type, part]));
  const month = parts.month.padStart(2, '0');
  const day = parts.day.padStart(2, '0');
  return msg(
    `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute}（北京时间）`,
    `${parts.year}-${month}-${day} ${parts.hour}:${parts.minute} (Beijing time)`,
  );
}

export function formatShortLifecycleTime(value) {
  const ms = parsePlatformTime(value);
  if (!Number.isFinite(ms)) return '';
  const parts = Object.fromEntries(beijingClock.formatToParts(new Date(ms)).map(({ type, value: part }) => [type, part]));
  const month = parts.month.padStart(2, '0');
  const day = parts.day.padStart(2, '0');
  return msg(
    `${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute}`,
    `${parts.year}-${month}-${day} ${parts.hour}:${parts.minute}`,
  );
}

export function challengeLifecycleNotice(challenge, optionsOrNow) {
  const options = optionsOrNow && typeof optionsOrNow === 'object' && !(optionsOrNow instanceof Date)
    ? optionsOrNow
    : { now: optionsOrNow };
  const state = challengeLifecycleState(challenge, options.now);
  if (state === 'open') {
    if (options.contestStatus !== 'ended') return null;
    const endAt = options.contestEndAt;
    const fullTime = endAt ? formatLifecycleTime(endAt) : '';
    return {
      state: 'contest_ended',
      tone: 'neutral',
      keepOriginalBadge: true,
      timestamp: endAt,
      cardNotice: msg(
        '所属赛事已结束 · 题面仍开放赛后练习与提交',
        'Competition round ended · Challenge remains open for post-contest practice and submissions',
      ),
      drawerNotice: fullTime
        ? msg(
          `所属赛事期次已结束（结束时间：${fullTime}），但本题仍处于开放状态，可正常练习与提交（通常不计入原赛事期次排名）。`,
          `This competition round has ended (ended ${fullTime}), but this challenge remains open for practice and submissions (typically outside the ended round’s ranking).`,
        )
        : msg(
          '所属赛事期次已结束，但本题仍处于开放状态，可正常练习与提交（通常不计入原赛事期次排名）。',
          'This competition round has ended, but this challenge remains open for practice and submissions (typically outside the ended round’s ranking).',
        ),
    };
  }
  if (state === 'unstarted') {
    const startAt = challengeStartTime(challenge);
    const shortTime = startAt ? formatShortLifecycleTime(startAt) : '';
    const fullTime = startAt ? formatLifecycleTime(startAt) : '';
    return {
      state,
      tone: 'warning',
      timestamp: startAt,
      pillLabel: msg('尚未开赛', 'Not started yet'),
      cardNotice: shortTime
        ? msg(
          `尚未开赛（预计 ${shortTime} 开赛）· 可先浏览题面与本地准备`,
          `Not started yet (opens ${shortTime}) · Preview and local prep available`,
        )
        : msg(
          '尚未开赛 · 可先浏览题面与本地准备',
          'Not started yet · Preview and local prep available',
        ),
      drawerNotice: fullTime
        ? msg(
          `该赛题尚未开赛（开赛时间：${fullTime}）。你仍可浏览题面并在本地提前准备；开赛前提交需额外确认且可能被平台拒绝。`,
          `This challenge has not started yet (opens ${fullTime}). You can still preview the statement and prepare locally; submitting before start requires extra confirmation and may be rejected.`,
        )
        : msg(
          '该赛题尚未开赛。你仍可浏览题面并在本地提前准备；开赛前提交需额外确认且可能被平台拒绝。',
          'This challenge has not started yet. You can still preview the statement and prepare locally; submitting before start requires extra confirmation and may be rejected.',
        ),
    };
  }
  const endAt = challengeEndTime(challenge);
  const shortTime = endAt ? formatShortLifecycleTime(endAt) : '';
  const fullTime = endAt ? formatLifecycleTime(endAt) : '';
  return {
    state: 'closed',
    tone: 'neutral',
    timestamp: endAt,
    pillLabel: msg('已截止', 'Closed'),
    cardNotice: shortTime
      ? msg(
        `已截止（${shortTime}）· 仍可本地练习，正式提交可能计为赛后或被拒`,
        `Closed (${shortTime}) · Local practice allowed; official submissions may be late-scored or rejected`,
      )
      : msg(
        '已截止 · 仍可本地练习，正式提交可能计为赛后或被拒',
        'Closed · Local practice allowed; official submissions may be late-scored or rejected',
      ),
    drawerNotice: fullTime
      ? msg(
        `该赛题已截止（截止时间：${fullTime}）。你仍可创建本地任务或交给主控练习；正式提交可能计为赛后评分或被平台拒收，提交前会再次确认。`,
        `This challenge is closed (deadline: ${fullTime}). You can still start a local task or hand it off to the controller for practice; official submissions may be late-scored or rejected and require extra confirmation.`,
      )
      : msg(
        '该赛题已截止或已关闭。你仍可创建本地任务或交给主控练习；正式提交可能计为赛后评分或被平台拒收，提交前会再次确认。',
        'This challenge is closed. You can still start a local task or hand it off to the controller for practice; official submissions may be late-scored or rejected and require extra confirmation.',
      ),
  };
}
