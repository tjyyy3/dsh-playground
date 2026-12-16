import { attemptScore, compareAttemptRevisions, formatAttemptScore, keepsWorkerProgress, parsePlatformTime, supersedesTransientLateZero } from '../../../lib/task/evidence.js';
import { publicChallengeUrl } from '../../../lib/links.js';
import { cleanDetail } from '../../../lib/redaction.js';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { submissionStatus } from './submit-evidence.js';

const stages = () => [
  msg('任务创建', 'Task created'), msg('Agent 执行', 'Agent execution'), msg('请求提交', 'Request submission'),
  msg('取得编号', 'Submission ID'), msg('平台评测', 'Platform evaluation'), msg('最终结果', 'Final result'),
];
const sources = () => ({ agent: msg('Agent 报告', 'Agent report'), host: msg('宿主记录', 'Host record'), platform: msg('平台回执', 'Platform receipt') });
const briefTime = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: 'numeric', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const displayTime = (value) => {
  const time = parsePlatformTime(value);
  return Number.isFinite(time) ? briefTime.format(time).replace('/', '.').replace(', ', ' ') : '—';
};
const titleOf = (session, task) => task?.title || session?.displayTitle?.replace(/^Playground · /, '') || msg('Playground 任务', 'Playground task');
const stateOf = (session) => session?.projectionValues?.playgroundTask;
const rowKey = ({ id, challengeId, baseUrl }) => JSON.stringify([challengeId, id, baseUrl]);
const button = (label, onClick, props) => h('button', { type: 'button', className: 'pg-button', onClick, ...props }, label);
const historyContext = () => msg('当前账号 · 包括在终端或其他工具中完成的提交', 'Current account · Includes submissions made in the terminal and other tools');
const description = () => msg('按时间从新到旧 · 包括在终端和其他工具中完成的提交', 'Newest first · Includes submissions made in the terminal and other tools');
const summaryText = (value) => cleanDetail(value, { preserveLayout: true })
  .replace(/^[ \t]{0,3}\[[^\]\r\n]+\]:[^\r\n]*$/gm, '')
  .replace(/!?\[([^\]\r\n]*)\](?:\((?:[^\s()]|\([^\s()]*\))*(?:[ \t]+["'][^"'\r\n]*["'])?\)?|\[[^\]\r\n]*\])/g, '$1')
  .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
  .replace(/^[ \t]{0,3}(?:#{1,6}(?:[ \t]+|$)|[-+*][ \t]+|\d+[.)][ \t]+)/gm, '')
  .replace(/[ \t]+#{1,6}[ \t]*$/gm, '')
  .replace(/^[ \t]{0,3}(?:=+|-+)[ \t]*$/gm, '')
  .replace(/`+|\*+|~{2,}/g, '')
  .replace(/(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '').trim();

const attemptChallengeTitle = (attempt) => msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh) || attempt?.challengeId;

function resultSummary(attempt, topScore) {
  const title = cleanDetail(summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh))) || msg('Playground 赛题', 'Playground challenge');
  const { finalScore, scoring } = attemptScore(attempt);
  const benchmark = Number.isFinite(topScore)
    ? finalScore >= topScore ? msg('（已追平或领先公开榜最高分）', ' (Matched or exceeded the top public score)')
      : msg(`（距公开榜首差 ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))}）`,
        ` (${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))} behind the top public score)`)
    : '';
  const localPath = /^(?:[\\/~]|\.{1,2}[\\/]|[a-z]:)/i;
  // Reject unwrapped paths before redaction can reduce them to a filename.
  const tags = [attempt.modelTag, attempt.harness].filter((tag) => typeof tag === 'string' && tag.trim()
    && !localPath.test(tag.trim()) && cleanDetail(tag) === tag.trim()).map(summaryText)
    .filter((tag) => tag && !localPath.test(tag)).map((tag) => cleanDetail(tag));
  // Share the public origin only; exclude credentials, query strings and local paths.
  let webBase = 'https://play.bohrium.com';
  try {
    const base = new URL(attempt.baseUrl);
    if (['https:', 'http:'].includes(base.protocol)) webBase = base.origin;
  } catch {}
  const challengeId = /^[a-z0-9][a-z0-9._-]{0,199}$/i.test(attempt.challengeId) ? attempt.challengeId : '';
  return [msg('【Bohrium Playground 战绩】', 'Bohrium Playground result'),
    `${msg('赛题：', 'Challenge: ')}${title}`,
    `${msg('最终得分：', 'Final score: ')}${formatAttemptScore(finalScore, scoring.scoreMax)}${benchmark}`,
    `${msg('提交编号：', 'Attempt: ')}#${attempt.id}`,
    tags.length ? `${msg('模型 / Harness：', 'Model / Harness: ')}${tags.join(' · ')}` : null,
    challengeId ? `${msg('赛题链接：', 'Challenge link: ')}${publicChallengeUrl(webBase, challengeId)}` : null].filter(Boolean).join('\n');
}

const readerUnavailable = (code) => ['account_changed', 'authentication_required', 'identity_unknown'].includes(code);
const HISTORY_FRESH_MS = 60_000;

function scoreAnalysisPrompt(attempt, feedback, topScore) {
  const title = cleanDetail(summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh))) || msg('Playground 赛题', 'Playground challenge');
  const challengeId = /^[a-z0-9][a-z0-9._-]{0,199}$/i.test(String(attempt?.challengeId || '')) ? String(attempt.challengeId) : '';
  const { finalScore, scoring } = attemptScore(attempt || {});
  const scoreText = formatAttemptScore(finalScore, scoring.scoreMax);
  const benchmark = Number.isFinite(topScore) && Number.isFinite(finalScore)
    ? finalScore >= topScore
      ? msg('，已追平或领先公开榜最高分', ', matched or exceeded the top public score')
      : msg(`，距公开榜最高分 ${formatAttemptScore(topScore)} 差 ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))}`,
        `, ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))} behind the top public score ${formatAttemptScore(topScore)}`)
    : '';
  const rawSummary = !feedback?.redacted && typeof feedback?.summary === 'string'
    ? cleanDetail(summaryText(feedback.summary), { maxChars: 180 }).replace(/\s+/g, ' ').trim()
    : '';
  const feedbackNote = rawSummary
    ? msg(`。平台评分说明摘要：「${rawSummary}」`, `. Platform scoring summary: "${rawSummary}"`)
    : '';
  const challengeRef = challengeId ? msg(`「${title}」（${challengeId}）`, `"${title}" (${challengeId})`) : msg(`「${title}」`, `"${title}"`);
  return msg(
    `请结合当前工作区代码，分析赛题${challengeRef}的提交 #${attempt?.id}（最终得分 ${scoreText}${benchmark}）的评分结果${feedbackNote}。请先检查工作区是否已有对应代码，再给出下一轮优化与验证计划，等我确认后再动手修改或提交。`,
    `Analyze submission #${attempt?.id} for challenge ${challengeRef} (final score ${scoreText}${benchmark})${feedbackNote}. Check this workspace for matching code first, then propose a next-round optimization and validation plan and wait for my confirmation before making edits or submitting.`,
  );
}

function observationOf(attempt) {
  const { scoring, scoreIsFinal, finalScore, referenceScore } = attemptScore(attempt);
  return JSON.stringify([attempt.updatedAt, attempt.scoringQueue?.workerReceivedAt ?? attempt.lastWorkerReceivedAt,
    attempt.scoringQueue?.stage, attempt.scoringQueue?.queuePosition, attempt.scoringQueue?.waitingSeconds,
    attempt.status, attempt.bundleStatus, attempt.execStatus, attempt.jobId, attempt.bundleNotReceived, attempt.lateZeroSettled,
    attempt.countsTowardQuota, attempt.nonScoredSubtype, attempt.zeroReason, attempt.workerStatus, attempt.submissionState,
    scoring.state, scoring.workerStatus, scoring.zeroReason, scoreIsFinal, finalScore, referenceScore, scoring.scoreMax]);
}

function olderDetail(summary, detail) {
  const order = compareAttemptRevisions(summary, detail);
  if (order) return order < 0;
  if (supersedesTransientLateZero(summary, detail)) return false;
  const before = attemptScore(summary);
  const after = attemptScore(detail);
  if (before.scoreIsFinal || before.failed || summary.bundleNotReceived === true) {
    return !(after.scoreIsFinal || after.failed || detail.bundleNotReceived === true);
  }
  return !after.scoreIsFinal && !after.failed && detail.bundleNotReceived !== true && !keepsWorkerProgress(summary, detail);
}

function relationText(row) {
  const identity = row.attempt.identity === 'agent' || row.attempt.authorIsAgent ? msg('Agent 账号', 'Agent account')
    : row.attempt.identity === 'self' ? msg('本人', 'My account') : msg('身份未知', 'Identity unknown');
  return row.session ? `${identity} · ${msg('本对话', 'Task chat')}` : identity;
}

function relationLabel(row) {
  const identity = row.attempt.identity === 'agent' || row.attempt.authorIsAgent ? msg('Agent 账号', 'Agent account')
    : row.attempt.identity === 'self' ? msg('本人', 'My account') : msg('身份未知', 'Identity unknown');
  return h('span', { className: 'pg-submit-relation', title: relationText(row) }, h('span', null, identity),
    row.session ? h('small', null, msg('本对话', 'Task chat')) : null);
}

function statusBadge(row) {
  const { tone, shape, label } = submissionStatus(row.attempt, row.bundleMissing);
  return h('span', { className: 'pg-badge pg-submit-status', title: label, 'data-tone': tone, 'data-shape': shape },
    h('span', { className: 'pg-submit-status-label' }, label));
}

function compactScore(score, decimals = 2) {
  if (!Number.isFinite(score)) return score;
  const factor = 10 ** decimals;
  const rounded = Math.round((score + Number.EPSILON) * factor) / factor;
  return rounded === 0 && score !== 0 ? Number(score.toPrecision(2)) : rounded;
}

function compactDimensionScore(score) {
  if (!Number.isFinite(score)) return score;
  return compactScore(score, 2);
}

function historyScore(score, scoreMax) {
  if (!Number.isFinite(score)) return h('span', { className: 'pg-submit-score-cell' }, h('strong', null, '—'));
  const formatted = compactScore(score, 2);
  const denominator = Number.isFinite(scoreMax) && scoreMax > 0 && score <= scoreMax ? scoreMax : undefined;
  return h('span', { className: 'pg-submit-score-cell', title: formatted !== score ? `${score}${denominator ? ` / ${denominator}` : ''}` : undefined },
    h('strong', null, String(formatted)), denominator !== undefined ? h('small', null, `/ ${denominator}`) : null);
}

const loadMoreLabel = (busy) => busy ? msg('正在加载…', 'Loading…') : msg('加载更多', 'Load more');

const isLifecycleOnlyRequest = (request) => request?.status === 'awaiting_user'
  && Array.isArray(request.policy?.reasons) && request.policy.reasons.length > 0
  && request.policy.reasons.every((reason) => reason === 'challenge_unstarted' || reason === 'challenge_closed');

const linkedTitle = (session, link) => link.label || titleOf(session);
const readOnlyLabel = () => msg('只读提交历史', 'Read-only submission history');

function detailReadError(error) {
  if (error?.code === 'account_changed') return msg('账号已更改，请在连接设置中重新检测。', 'The account changed. Check sign-in again in Connection settings.');
  if (error?.code === 'authentication_required') return msg('请登录后查看评分详情。', 'Sign in to view score details.');
  if (['forbidden', 'not_found'].includes(error?.code)) return msg('无法查看这次提交的评分详情。', 'Score details are unavailable for this submission.');
  return msg('评分详情读取失败。', 'Could not load score details.');
}

export {
  stages, sources, displayTime, titleOf, stateOf, rowKey, button, historyContext, description,
  summaryText, attemptChallengeTitle, resultSummary, readerUnavailable, HISTORY_FRESH_MS, scoreAnalysisPrompt,
  relationText, relationLabel, statusBadge, compactScore, compactDimensionScore, historyScore, loadMoreLabel,
  isLifecycleOnlyRequest, linkedTitle, readOnlyLabel, detailReadError, observationOf, olderDetail,
};
