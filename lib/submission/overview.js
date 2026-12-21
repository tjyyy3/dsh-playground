import { normalizeAttempt, PlaygroundApiError } from '../api.js';
import { scopeHashFor } from '../read-cache.js';
import { attemptScore, submissionNeedsAttention } from '../task/evidence.js';
import { beijingDate, countSubmissions, parsePlatformTime } from './policy.js';

export const SUBMISSION_OVERVIEW_TTL_MS = 60_000;

const hasHistoryId = (value) => typeof value === 'string' ? Boolean(value.trim()) : Number.isSafeInteger(value);
const isAuthoredPaper = (row) => row?.method === 'submitted' && row.attemptId == null && row.challengeId == null;
const cleanRowText = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
// An authored paper row (a paper the account submitted to propose a challenge), reduced to what a
// history shows; the fields the platform omits stay out.
const authoredPaper = (row) => Object.fromEntries(Object.entries({
  at: cleanRowText(row?.time),
  title: cleanRowText(row?.paper),
  titleZh: cleanRowText(row?.paperZh),
  status: cleanRowText(row?.status),
  type: cleanRowText(row?.type),
  discipline: cleanRowText(row?.discipline ?? row?.disc),
}).filter(([, value]) => value !== undefined));
// The changelog a history row carries, bounded so one long text cannot bloat every history read; the
// full text stays on the attempt read.
const CHANGELOG_LIMIT = 500;
function boundedChangelog(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return undefined;
  const clipped = text.slice(0, CHANGELOG_LIMIT);
  return clipped.length === text.length ? clipped : `${clipped}…`;
}

function attemptEvidence(item) {
  const { id, challengeId, challengeTitle, challengeTitleZh, authorId, createdAt, updatedAt, status, scoringState, score, bundleStatus, bundleNotReceived, execStatus, jobId, evaluationFailed, bundleReadyWithoutJob, lateZeroSettled, countsTowardQuota, nonScoredSubtype, scoringQueue, zeroReason, workerStatus } = item;
  return { id, challengeId, challengeTitle, challengeTitleZh, authorId, createdAt, updatedAt, status, scoringState, score, bundleStatus, bundleNotReceived, execStatus, jobId, evaluationFailed, bundleReadyWithoutJob, lateZeroSettled, countsTowardQuota, nonScoredSubtype, scoringQueue, zeroReason, workerStatus };
}

export function createSubmissionOverview(client, { readCache = client?.readCache } = {}) {
  const cache = new Map();

  function summarizeRows(rows, challengeId, userId, historyIncomplete = false) {
    const byId = new Map();
    let partial = historyIncomplete;
    const papers = [];
    for (const row of rows) {
      if (isAuthoredPaper(row)) {
        if (!challengeId) papers.push(authoredPaper(row));
        continue;
      }
      const author = row?.authorId;
      const challenge = row?.challengeId;
      const hasAuthor = hasHistoryId(author);
      const hasChallenge = hasHistoryId(challenge);
      if (challengeId != null && hasChallenge && String(challenge) !== String(challengeId)) continue;
      if (hasAuthor && String(author) !== String(userId)) continue;
      if (!hasAuthor || !hasChallenge || !Number.isSafeInteger(row?.attemptId) || row.attemptId <= 0) {
        partial = true;
        continue;
      }
      if (byId.has(row.attemptId)) continue;
      const item = normalizeAttempt({ id: row.attemptId, createdAt: row.time, status: row.status, method: row.method,
        scoringState: row.scoringState ?? row.scoring_state, execStatus: row.execStatus ?? row.exec_status, updatedAt: row.updatedAt ?? row.updated_at,
        bundleStatus: row.bundleStatus ?? row.bundle_status,
        ...('jobId' in row ? { jobId: row.jobId } : {}),
        ...('job_id' in row ? { job_id: row.job_id } : {}),
        changelog: row.changelog, execLog: row.execLog ?? row.exec_log, scoringQueue: row.scoringQueue ?? row.scoring_queue,
        authorName: row.authorName ?? row.author_name, authorIsAgent: row.authorIsAgent ?? row.author_is_agent,
        challengeId: String(row.challengeId), authorId: String(row.authorId),
        challenge_title: row.paper || row.paperZh, challenge_title_zh: row.paperZh,
        score: row.scoringState?.scoreIsFinal === true ? row.scoringState.displayScore : undefined,
        countsTowardQuota: row.countsTowardQuota, counts_toward_quota: row.counts_toward_quota,
        quotaCharged: row.quotaCharged, quota_charged: row.quota_charged,
        nonScoredSubtype: row.nonScoredSubtype, non_scored_subtype: row.non_scored_subtype,
        zeroReason: row.zeroReason ?? row.zero_reason,
        workerStatus: row.workerStatus ?? row.worker_status }, { detailed: false });
      const changelog = boundedChangelog(row.changelog);
      byId.set(item.id, { ...item, identity: item.authorIsAgent ? 'agent' : 'self', ...(changelog ? { changelog } : {}) });
    }
    const items = [...byId.values()].sort((a, b) => (parsePlatformTime(b.createdAt) || 0) - (parsePlatformTime(a.createdAt) || 0) || b.id - a.id);
    const counts = countSubmissions(items, { partial: partial ? ['history_incomplete'] : [] });
    return { items, counts, partial, papers };
  }

  async function historyAccount(exec, { token, user } = {}) {
    const options = { signal: exec.signal, token: token ?? await client.currentToken?.() };
    if (!user) {
      const auth = await client.getCurrentUser(options);
      if (!auth?.authenticated) throw new PlaygroundApiError('登录后可查看提交历史。', { code: 'authentication_required' });
      user = auth.user;
    }
    if (!['string', 'number'].includes(typeof user?.id) || !String(user.id).trim()) {
      throw new PlaygroundApiError('无法确认当前账号，未读取提交历史。', { code: 'identity_unknown' });
    }
    return { user, options };
  }

  async function submissionOverview(challengeId, exec, { token, user: knownUser, expectedAccountId, limits = [], fresh = false } = {}) {
    const { user, options } = await historyAccount(exec, { token, user: knownUser });
    if (expectedAccountId != null && String(user.id) !== expectedAccountId) {
      throw new PlaygroundApiError('当前账号已更改，请重新核对登录状态。', { code: 'account_changed' });
    }
    const key = JSON.stringify([client.baseUrl, String(user.id), challengeId ?? null]);
    const cached = cache.get(key);
    let value;
    if (fresh && cached?.value && Date.now() - cached.at < SUBMISSION_OVERVIEW_TTL_MS && cached.value.counts.date === beijingDate(new Date())) {
      value = cached.value;
    } else {
      // A newer read or a tracked attempt supersedes this read while the platform request is pending.
      const pending = { challengeId };
      cache.set(key, pending);
      try {
        value = summarizeRows(await client.getUserSubmissions(options), challengeId, user.id);
        if (cache.get(key) === pending) cache.set(key, { at: Date.now(), challengeId, value });
      } catch (error) {
        if (cache.get(key) === pending) cache.delete(key);
        throw error;
      }
    }
    return { ...value, counts: { ...value.counts, limits } };
  }

  function historyPage(overview, args) {
    const items = args.status ? overview.items.filter((item) => item.status === args.status) : overview.items;
    const limit = Math.min(100, Math.max(1, Math.trunc(args.limit) || 50));
    const cursor = args.cursor ? items.findIndex((item) => String(item.id) === args.cursor) : -1;
    if (args.cursor && cursor === -1) throw new PlaygroundApiError('提交历史已变化，请重新读取第一页。', { code: 'invalid_argument' });
    const page = items.slice(cursor + 1, cursor + 1 + limit);
    const partial = overview.partial ? { partial: { reasons: ['history_incomplete'], note: '平台记录信息不完整，仅列出可核实的提交。' } } : {};
    if (args.includeAttemptEvidence) {
      const evidence = overview.items.map((item) => ({ ...attemptEvidence(item),
        lastWorkerReceivedAt: item.scoringQueue?.workerReceivedAt ?? item.lastWorkerReceivedAt }));
      return { baseUrl: client.baseUrl, items: evidence.slice(0, limit), attemptEvidence: evidence, ...partial };
    }
    // An account overview includes one milestone per challenge.
    const milestones = new Map();
    if (args.allChallenges && !args.cursor) {
      for (const item of overview.items) {
        const previous = milestones.get(item.challengeId);
        if (!previous || (!Number.isFinite(attemptScore(previous).finalScore) && Number.isFinite(attemptScore(item).finalScore))) {
          milestones.set(item.challengeId, attemptEvidence(item));
        }
      }
    }
    return { items: page, baseUrl: client.baseUrl, ...(args.allChallenges ? { milestones: [...milestones.values()],
      challenges: [...new Map(overview.items.map((item) => [item.challengeId, item.challengeTitle])).entries()],
      challengeTitles: [...new Map(overview.items.map((item) => [item.challengeId, { title: item.challengeTitle, titleZh: item.challengeTitleZh }])).entries()],
      scoringTotals: { final: overview.items.filter((item) => attemptScore(item).scoreIsFinal).length,
        attention: overview.items.filter((item) => submissionNeedsAttention(item)).length } } : {}), nextCursor: cursor + 1 + limit < items.length ? String(page.at(-1).id) : null, limit,
      submissionCounts: overview.counts, ...partial };
  }

  async function history(args, exec) {
    return historyPage(await submissionOverview(args.challengeId, exec, { expectedAccountId: args.expectedAccountId }), args);
  }

  async function computeHistorySummary(user, options) {
    const rows = await client.getUserSubmissions(options);
    const rowsById = new Map();
    let unknownChallenge = false;
    for (const row of rows) {
      if (isAuthoredPaper(row) || (hasHistoryId(row?.authorId) && String(row.authorId) !== String(user.id))) continue;
      if (!hasHistoryId(row?.challengeId)) {
        unknownChallenge = true;
        continue;
      }
      const id = String(row.challengeId);
      if (!rowsById.has(id)) rowsById.set(id, []);
      rowsById.get(id).push(row);
    }
    const histories = [];
    for (const [id, entries] of rowsById) {
      const overview = summarizeRows(entries, id, user.id, unknownChallenge);
      if (overview.items.length) histories.push([id, historyPage(overview, { limit: 1, challengeId: id })]);
    }
    return { byId: Object.fromEntries(histories) };
  }

  async function historySummary(exec, { refresh = false } = {}) {
    const { user, options } = await historyAccount(exec);
    if (!readCache) return computeHistorySummary(user, options);
    const outcome = await readCache.read(
      {
        namespace: 'submission-history-summary',
        key: beijingDate(new Date()),
        baseUrl: client.baseUrl,
        visibility: 'private',
        scopeHash: scopeHashFor(user.id),
        persist: false,
      },
      () => computeHistorySummary(user, { token: options.token }),
      {
        freshMs: SUBMISSION_OVERVIEW_TTL_MS,
        staleMs: 0,
        staleIfErrorMs: 0,
        refresh: refresh === true,
        signal: exec?.signal,
      },
    );
    return outcome.value;
  }

  async function countsFor(challengeId, exec, options) {
    try { return (await submissionOverview(challengeId, exec, options)).counts; }
    catch (error) {
      if (exec.signal?.aborted || error?.code === 'cancelled') throw error;
      return undefined;
    }
  }

  // The all-challenges items behind the participant history: one account read, grouped by the caller.
  async function historyItems(exec, { expectedAccountId } = {}) {
    const { user, options } = await historyAccount(exec);
    const overview = await submissionOverview(null, exec, { token: options.token, user, expectedAccountId });
    return { items: overview.items, counts: overview.counts, partial: overview.partial, papers: overview.papers, accountId: String(user.id) };
  }

  function forgetOverview(challengeId) {
    for (const [key, entry] of cache) if (entry.challengeId == null || String(entry.challengeId) === String(challengeId)) cache.delete(key);
    readCache?.invalidate({ namespace: 'submission-history-summary', baseUrl: client.baseUrl });
  }

  return { history, historySummary, historyItems, countsFor, forgetOverview };
}
