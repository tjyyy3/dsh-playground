/**
 * Participant history: one account's submissions grouped by competition → round → challenge.
 *
 * The input is the account's normalized attempt items (the `items` of a submission overview read
 * without a challenge filter) and a catalog that attributes challenge ids to competitions and rounds.
 * The output keeps only the challenges the account actually submitted to. Each challenge becomes one
 * group carrying its scored trail — first/best/latest final score and the deltas between adjacent
 * scored submissions — placed in the first catalog round that lists it, or under `standalone` when no
 * round lists it. Nothing here reads the platform; lib/workflow.js wires the pieces together.
 */

import { COMPETITIONS } from '../competitions.js';
import { attemptScore } from '../task/evidence.js';
import { parsePlatformTime } from '../submission/policy.js';

const DELTA_PRECISION = 1e6;
const roundDelta = (value) => Math.round(value * DELTA_PRECISION) / DELTA_PRECISION;
const textValue = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const timeOf = (value) => parsePlatformTime(value) ?? 0;
const recencyOf = (group) => timeOf(group.lastAt);
// The most authored paper rows one history carries.
const AUTHORED_LIMIT = 50;
const REASON_LIMIT = 200;
const defined = (value) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
const boundedReason = (value) => {
  const text = textValue(value);
  return text ? (text.length > REASON_LIMIT ? `${text.slice(0, REASON_LIMIT)}…` : text) : undefined;
};

/** Season slugs whose rounds can attribute challenges: the ones the built-in table selects. */
export function historySeasonSlugs() {
  return [...new Set(COMPETITIONS.map((item) => item.select?.season).filter(Boolean))];
}

/**
 * The catalog that attributes challenges to competitions and rounds, without reading the platform: one
 * entry per built-in competition with fixed ids (one per published period where the table has periods),
 * then one entry per season whose rounds the caller fetched. A tag-selected competition names no ids
 * here, so its challenges stay standalone until a later read supplies them. `seasonRounds` maps a
 * season slug to that season's `rounds` array as getSeasonRounds returns it; a slug without rounds —
 * not fetched, or fetch failed — contributes no entry. An empty period contributes none either. The
 * order is the table's, then the table's own season order, and it decides placement: a challenge that
 * several rounds list joins the first one.
 */
export function historyCatalog({ seasonRounds = {} } = {}) {
  const entries = [];
  for (const item of COMPETITIONS) {
    const name = textValue(item.nameZh) ?? item.id;
    if (item.periods) {
      for (const period of item.periods) {
        const ids = Array.isArray(period.challengeIds) ? period.challengeIds : [];
        if (!ids.length) continue;
        entries.push({ key: `${item.id}/${period.slug}`, competitionId: item.id,
          labelZh: period.labelZh ? `${name} · ${period.labelZh}` : `${name} · ${period.slug}`,
          ...(period.startAt ? { startAt: period.startAt } : {}), ...(period.endAt ? { endAt: period.endAt } : {}),
          rounds: [{ challengeIds: ids.map(String) }] });
      }
    } else if (Array.isArray(item.select?.challengeIds) && item.select.challengeIds.length) {
      entries.push({ key: item.id, competitionId: item.id, labelZh: name,
        ...(item.startAt ? { startAt: item.startAt } : {}), ...(item.endAt ? { endAt: item.endAt } : {}),
        rounds: [{ challengeIds: item.select.challengeIds.map(String) }] });
    }
  }
  for (const slug of historySeasonSlugs()) {
    const rounds = Array.isArray(seasonRounds?.[slug]) ? seasonRounds[slug] : [];
    if (!rounds.length) continue;
    const tableEntry = COMPETITIONS.find((item) => item.select?.season === slug);
    const competitionId = tableEntry?.id ?? `season:${slug}`;
    entries.push({ key: competitionId, competitionId, labelZh: textValue(tableEntry?.nameZh) ?? `season ${slug}`,
      ...(tableEntry?.startAt ? { startAt: tableEntry.startAt } : {}), ...(tableEntry?.endAt ? { endAt: tableEntry.endAt } : {}),
      rounds: rounds.map((round) => ({
        ...(Number.isSafeInteger(round?.seq) ? { seq: round.seq } : {}),
        ...(textValue(round?.phase) ? { label: round.phase } : {}),
        ...(textValue(round?.startAt) ? { startAt: round.startAt } : {}),
        ...(textValue(round?.endAt) ? { endAt: round.endAt } : {}),
        challengeIds: (Array.isArray(round?.challengeIds) ? round.challengeIds : []).map(String) })) });
  }
  return entries;
}

/**
 * historyCatalog with the season rounds read from the platform (anonymous getSeasonRounds, one read
 * per season the table selects). A season that fails to read contributes no entry instead of failing
 * the whole history: its challenges group standalone until a later read. Cancellation still
 * propagates, the way countsFor treats it.
 */
export async function historyCatalogFor(client, exec = {}) {
  const seasonRounds = {};
  await Promise.all(historySeasonSlugs().map(async (slug) => {
    try {
      const value = await client.getSeasonRounds(slug, { signal: exec.signal });
      if (Array.isArray(value?.rounds) && value.rounds.length) seasonRounds[slug] = value.rounds;
    } catch (error) {
      if (exec.signal?.aborted || error?.code === 'cancelled') throw error;
    }
  }));
  return historyCatalog({ seasonRounds });
}

/**
 * One challenge's group. `scores` lists the chronologically ordered submissions that carry a final
 * score; `firstScored`, `best` and `latestScored` point into that list (a tie keeps the earlier), and
 * `deltas` holds each adjacent pair's score difference. Submissions without a final score still count
 * and set `lastAt` but join no trail. `attempts` lists every submission, newest first, with the
 * evidence a status tag needs: the final `score` when there is one, the platform `status`, the scoring
 * `state` with a provisional score or an action request, the bundle status, the non-scored subtype,
 * a bounded `reason` (why a late submission scored zero), the evaluation flags and whether an Agent
 * account made it (`identity: 'agent'`).
 */
function challengeGroup(challengeId, list) {
  const sorted = [...list].sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt)
    || Number(a.id) - Number(b.id));
  const title = sorted.map((item) => textValue(item.challengeTitle)).find(Boolean);
  const titleZh = sorted.map((item) => textValue(item.challengeTitleZh)).find(Boolean);
  const scores = [];
  for (const item of sorted) {
    const { finalScore } = attemptScore(item);
    if (Number.isFinite(finalScore)) scores.push({ id: item.id, at: item.createdAt, score: finalScore });
  }
  let best;
  for (const entry of scores) if (best === undefined || entry.score > best.score) best = entry;
  const deltas = [];
  for (let index = 1; index < scores.length; index++) {
    deltas.push({ from: scores[index - 1].id, to: scores[index].id,
      delta: roundDelta(scores[index].score - scores[index - 1].score) });
  }
  const attempts = sorted.map((item) => attemptTrailEntry(item)).reverse();
  return { challengeId,
    ...(title ? { title } : {}), ...(titleZh ? { titleZh } : {}),
    submissionCount: sorted.length, firstAt: sorted[0].createdAt, lastAt: sorted.at(-1).createdAt, attempts,
    ...(scores.length ? { firstScored: scores[0], best, latestScored: scores.at(-1), scores, deltas } : {}) };
}

/** One submission's compact evidence row for `group.attempts`. */
function attemptTrailEntry(item) {
  const scoring = item.scoringState && typeof item.scoringState === 'object' ? item.scoringState : undefined;
  const { finalScore } = attemptScore(item);
  return defined({
    id: item.id,
    at: item.createdAt,
    ...(Number.isFinite(finalScore) ? { score: finalScore } : {}),
    status: textValue(item.status),
    outcome: textValue(item.outcome),
    state: textValue(scoring?.state),
    ...(Number.isFinite(scoring?.provisionalScore) ? { provisional: scoring.provisionalScore } : {}),
    ...(scoring?.actionNeeded === true ? { actionNeeded: true } : {}),
    worker: textValue(scoring?.workerStatus),
    bundle: textValue(item.bundleStatus),
    subtype: textValue(item.nonScoredSubtype),
    reason: boundedReason(item.zeroReason ?? scoring?.zeroReason),
    ...(item.bundleNotReceived === true ? { bundleNotReceived: true } : {}),
    ...(item.evaluationFailed === true ? { evaluationFailed: true } : {}),
    ...(item.lateZeroSettled === true ? { lateZeroSettled: true } : {}),
    ...(item.bundleReadyWithoutJob === true ? { bundleReadyWithoutJob: true } : {}),
    ...(item.identity === 'agent' ? { identity: 'agent' } : {}),
  });
}

/**
 * Groups one account's attempt items by competition → round → challenge. `items` are the normalized
 * attempt items of a submission overview read without a challenge filter; every item is already the
 * account's own. A challenge joins the first catalog round that lists it, in catalog order, so a
 * challenge that several rounds list appears once. Challenges no round lists group under `standalone`
 * (omitted when empty). Entries and rounds with nothing submitted are left out; within a round the
 * challenges sort by latest activity, and `standalone` sorts the same way. `papers` are the account's
 * authored paper rows (the `/user-submissions` rows that carry neither an attempt nor a challenge id);
 * they become `authored`, newest first and at most AUTHORED_LIMIT of them, so the authoring side of an
 * account sits next to its participating side.
 */
export function participantHistory({ items = [], catalog = [], papers = [] } = {}) {
  const paperRows = Array.isArray(papers) ? papers.filter((paper) => paper && typeof paper === 'object') : [];
  const authoredPapers = [...paperRows].sort((a, b) => timeOf(b.at) - timeOf(a.at)).slice(0, AUTHORED_LIMIT);
  const owner = new Map();
  catalog.forEach((entry, entryIndex) => {
    (entry.rounds ?? []).forEach((round, roundIndex) => {
      for (const id of round.challengeIds ?? []) {
        const key = String(id);
        if (!owner.has(key)) owner.set(key, `${entryIndex}:${roundIndex}`);
      }
    });
  });
  const byChallenge = new Map();
  for (const item of items ?? []) {
    if (!item || item.challengeId === undefined || item.challengeId === null || item.challengeId === '') continue;
    const key = String(item.challengeId);
    if (!byChallenge.has(key)) byChallenge.set(key, []);
    byChallenge.get(key).push(item);
  }
  const groupsByRound = new Map();
  const unlisted = new Map();
  let submissionCount = 0;
  for (const [challengeId, list] of byChallenge) {
    submissionCount += list.length;
    const group = challengeGroup(challengeId, list);
    const roundKey = owner.get(challengeId);
    if (roundKey === undefined) unlisted.set(challengeId, group);
    else {
      if (!groupsByRound.has(roundKey)) groupsByRound.set(roundKey, new Map());
      groupsByRound.get(roundKey).set(challengeId, group);
    }
  }
  const entries = [];
  let challengeCount = 0;
  catalog.forEach((entry, entryIndex) => {
    const rounds = [];
    let entryCount = 0;
    (entry.rounds ?? []).forEach((round, roundIndex) => {
      const bucket = groupsByRound.get(`${entryIndex}:${roundIndex}`);
      if (!bucket?.size) return;
      const challenges = [...bucket.values()].sort((a, b) => recencyOf(b) - recencyOf(a));
      const roundCount = challenges.reduce((sum, group) => sum + group.submissionCount, 0);
      rounds.push({ ...(Number.isSafeInteger(round.seq) ? { seq: round.seq } : {}),
        ...(textValue(round.label) ? { label: round.label } : {}),
        ...(textValue(round.startAt) ? { startAt: round.startAt } : {}),
        ...(textValue(round.endAt) ? { endAt: round.endAt } : {}),
        challenges, submissionCount: roundCount });
      entryCount += roundCount;
    });
    if (!rounds.length) return;
    challengeCount += rounds.reduce((sum, round) => sum + round.challenges.length, 0);
    entries.push({ key: entry.key, competitionId: entry.competitionId, labelZh: entry.labelZh,
      ...(entry.startAt ? { startAt: entry.startAt } : {}), ...(entry.endAt ? { endAt: entry.endAt } : {}),
      rounds, submissionCount: entryCount });
  });
  const standalone = [...unlisted.values()].sort((a, b) => recencyOf(b) - recencyOf(a));
  challengeCount += standalone.length;
  const standaloneCount = standalone.reduce((sum, group) => sum + group.submissionCount, 0);
  return { entries, ...(standalone.length ? { standalone: { challenges: standalone, submissionCount: standaloneCount } } : {}),
    submissionCount, challengeCount, authored: { count: paperRows.length, papers: authoredPapers } };
}
