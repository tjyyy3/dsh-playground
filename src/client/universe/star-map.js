/**
 * The participation universe: a pure model and layout that turn the `participant_history`
 * and `challenge_disciplines` query results into discipline sectors, one star per
 * challenge, one diamond per authored paper, and the lines that join the stars of one
 * competition. Discipline decides the angle, time decides the orbit, the final score
 * decides the tone. No React and no DOM live here: the component only renders the result.
 */
import { currentLanguage, msg } from '../shared/preferences.js';

export const UNCATEGORIZED = 'uncategorized';
export const UNIVERSE_SIZE = 1000;
export const PAPER_LIMIT = 50;
/** Score scale used for the tone when the host reports no maximum. */
export const DEFAULT_SCORE_MAX = 100;
const CENTER = UNIVERSE_SIZE / 2;
const TAU = Math.PI * 2;
/** Radians of empty sky between two sectors. */
const SECTOR_GAP = 0.06;
/** Orbits as a fraction of half the map: challenges between inner and outer, papers on their own ring. */
const ORBIT = { inner: 0.3, outer: 0.8, paper: 0.905, label: 0.965 };
const STAR = { base: 7, perSubmission: 2.4, max: 18 };
const PAPER_STAR = 4.5;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const list = (value) => (Array.isArray(value) ? value : []);
export const timeOf = (value) => {
  const time = typeof value === 'string' || typeof value === 'number' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : undefined;
};
const finalScore = (step) => (Number.isFinite(step?.score) ? step.score : undefined);
/** The most recent final score of a group, from its ordered trail or its latest scored attempt. */
const latestScore = (group) => finalScore(historyTrail(group).at(-1)) ?? finalScore(group?.latestScored);
/** Whether the newest attempt of a group still needs the author's attention. */
const needsAttention = (group) => {
  const latest = list(group?.attempts)[0];
  return Boolean(latest && (latest.actionNeeded || latest.evaluationFailed || latest.bundleNotReceived || latest.bundleReadyWithoutJob));
};

export function formatScore(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(4))) : '—';
}

/** The calendar day of a platform time or date string, or '' when it carries none. */
export function formatDay(value) {
  const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})/.exec(value.trim()) : null;
  return match ? match[1] : '';
}

export const signedDelta = (value) => (!Number.isFinite(value) ? ''
  : value > 0 ? `+${formatScore(value)}` : value < 0 ? `-${formatScore(-value)}` : '±0');

/** One challenge group's final scores in order, each carrying its delta to the previous score. */
export function historyTrail(group) {
  const deltas = new Map(list(group?.deltas).map((item) => [String(item?.to), Number(item?.delta)]));
  return list(group?.scores).map((step) => ({ ...step, delta: deltas.get(String(step.id)) }));
}

/** Tone of a final score against the scale it was graded on. */
export function toneFor(score, max) {
  if (!Number.isFinite(score)) return undefined;
  const scale = Number.isFinite(max) && max > 0 ? max : DEFAULT_SCORE_MAX;
  const ratio = score / scale;
  return ratio >= 0.7 ? 'high' : ratio >= 0.4 ? 'mid' : 'low';
}

/** Stable pseudo-random number in [0, 1) for animation phases and jitter. */
export function hashOf(value) {
  let hash = 2166136261;
  for (const ch of String(value)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % 10000) / 10000;
}

/** The discipline sector a challenge belongs to, from the public index, or the unclassified sector. */
export function disciplineOf(index, challengeId) {
  return text(index?.byId?.[challengeId]?.discipline) || UNCATEGORIZED;
}

const roundLabel = (round) => round?.label || (Number.isSafeInteger(round?.seq) ? msg(`第 ${round.seq} 轮`, `Round ${round.seq}`) : '');
const lastDelta = (group) => {
  const deltas = list(group?.deltas);
  return deltas.length ? Number(deltas[deltas.length - 1]?.delta) : undefined;
};
const trendOf = (values) => {
  const sum = values.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);
  return values.length ? (sum > 0 ? 'up' : sum < 0 ? 'down' : 'flat') : undefined;
};

/**
 * The universe model. `history` is the `participant_history` result (entries, standalone,
 * authored) and `index` the `challenge_disciplines` result (byId), which may be missing.
 */
export function buildUniverse(history, index, { scoreMax } = {}) {
  const nodes = [];
  const papers = list(history?.authored?.papers).slice(0, PAPER_LIMIT).map((paper, position) => ({
    id: `p:${position}`, kind: 'paper', discipline: text(paper?.discipline) || UNCATEGORIZED,
    title: text(paper?.title), titleZh: text(paper?.titleZh), status: text(paper?.status), type: text(paper?.type), at: paper?.at,
  }));
  const links = [];
  const addChallenge = (group, competition, round) => {
    if (!group?.challengeId) return;
    const challengeId = String(group.challengeId);
    const card = index?.byId?.[challengeId] ?? {};
    const best = finalScore(group.best);
    nodes.push({
      id: `c:${challengeId}`, kind: 'challenge', challengeId,
      title: text(group.title) || text(card.title), titleZh: text(group.titleZh) || text(card.titleZh),
      discipline: disciplineOf(index, challengeId), card, competition, round,
      origin: text(card.origin), difficulty: Number.isSafeInteger(card.difficulty) ? card.difficulty : undefined,
      tags: list(card.tags).slice(0, 6), submissionCount: Number.isSafeInteger(group.submissionCount) ? group.submissionCount : list(group.attempts).length,
      best, latest: latestScore(group), attention: needsAttention(group), firstAt: group.firstAt, lastAt: group.lastAt,
      attempts: list(group.attempts), group,
    });
  };
  list(history?.entries).forEach((entry) => {
    const key = String(entry.key ?? entry.competitionId ?? '');
    const competition = { key, label: text(entry.labelZh) || key, startAt: entry.startAt, endAt: entry.endAt };
    list(entry.rounds).forEach((round) => list(round.challenges).forEach((group) => addChallenge(group, competition, roundLabel(round))));
  });
  const standalone = history?.standalone;
  if (standalone) {
    const competition = { key: 'standalone', label: msg('其他赛题', 'Other challenges') };
    list(standalone.challenges).forEach((group) => addChallenge(group, competition, ''));
  }
  const seen = new Set();
  const unique = nodes.filter((node) => (seen.has(node.challengeId) ? false : (seen.add(node.challengeId), true)));
  const byCompetition = new Map();
  unique.forEach((node) => byCompetition.set(node.competition.key, [...(byCompetition.get(node.competition.key) ?? []), node]));
  byCompetition.forEach((members, key) => links.push({ key, label: members[0].competition.label,
    challengeIds: members.slice().sort((a, b) => (timeOf(a.firstAt) ?? 0) - (timeOf(b.firstAt) ?? 0)).map((node) => node.challengeId) }));
  links.sort((a, b) => a.label.localeCompare(b.label));

  const sectors = new Map([[UNCATEGORIZED, { key: UNCATEGORIZED, nodes: [], papers: [] }]]);
  const sectorFor = (key) => {
    if (!sectors.has(key)) sectors.set(key, { key, nodes: [], papers: [] });
    return sectors.get(key);
  };
  unique.forEach((node) => {
    node.tone = toneFor(node.latest ?? node.best, scoreMax);
    node.trend = lastDelta(node.group);
    sectorFor(node.discipline).nodes.push(node);
  });
  papers.forEach((paper) => sectorFor(paper.discipline).papers.push(paper));
  const ordered = [...sectors.values()].sort((a, b) => (a.key === UNCATEGORIZED ? 1 : b.key === UNCATEGORIZED ? -1
    : (b.nodes.length + b.papers.length) - (a.nodes.length + a.papers.length) || a.key.localeCompare(b.key)));
  const learned = ordered.map((sector) => {
    const scored = sector.nodes.map((node) => node.best).filter(Number.isFinite);
    const scores = sector.nodes.length ? scored.reduce((total, score) => total + score, 0) / scored.length : undefined;
    return {
      key: sector.key, challenges: sector.nodes.length, papers: sector.papers.length,
      submissions: sector.nodes.reduce((total, node) => total + node.submissionCount, 0),
      best: scored.length ? Math.max(...scored) : undefined,
      average: Number.isFinite(scores) ? Number(scores.toFixed(2)) : undefined,
      trend: trendOf(sector.nodes.map((node) => node.trend).filter((value) => value !== undefined)),
      scored: scored.length,
    };
  });
  const scoredNodes = unique.filter((node) => node.best !== undefined);
  const bests = scoredNodes.map((node) => node.best);
  return {
    nodes: unique, papers, links, sectors: ordered, learned,
    totals: {
      competitions: links.length, challenges: unique.length,
      submissions: unique.reduce((total, node) => total + node.submissionCount, 0),
      scored: scoredNodes.length, best: bests.length ? Math.max(...bests) : undefined,
      papers: papers.length, disciplines: ordered.filter((sector) => sector.key !== UNCATEGORIZED).length,
      firstAt: unique.map((node) => node.firstAt).filter((value) => timeOf(value) !== undefined).sort()[0],
      lastAt: unique.map((node) => node.lastAt).filter((value) => timeOf(value) !== undefined).sort().at(-1),
    },
    trend: trendOf(unique.map((node) => node.trend).filter((value) => value !== undefined)),
    indexIncomplete: Boolean(index?.ok === false) || list(index?.disciplines).some((item) => item?.incomplete === true),
  };
}

const starRadius = (count) => Math.min(STAR.max, STAR.base + STAR.perSubmission * Math.max(0, (Number.isSafeInteger(count) ? count : 1) - 1));

/**
 * Positions for the model: each sector gets an equal slice of sky starting at the top, a
 * star's orbit follows its first submission time, papers sit on an outer author ring.
 */
export function layoutUniverse(model, { size = UNIVERSE_SIZE } = {}) {
  const half = size / 2;
  const sectors = model.sectors.length ? model.sectors : [{ key: UNCATEGORIZED, nodes: [], papers: [] }];
  const count = sectors.length;
  const span = (TAU - SECTOR_GAP * count) / count;
  const times = model.nodes.map((node) => timeOf(node.firstAt)).filter((value) => value !== undefined);
  const first = times.length ? Math.min(...times) : undefined;
  const last = times.length ? Math.max(...times) : undefined;
  const orbitOf = (value) => {
    const time = timeOf(value);
    const fraction = time === undefined || first === last ? 0.5 : (time - first) / (last - first);
    return ORBIT.inner + (ORBIT.outer - ORBIT.inner) * (0.08 + 0.84 * fraction);
  };
  const place = (angle, orbit) => ({ x: CENTER + Math.cos(angle) * orbit * half, y: CENTER + Math.sin(angle) * orbit * half });
  const spread = (index, total) => (total <= 1 ? 0.5 : index / (total - 1));
  const nodes = [];
  const paperNodes = [];
  const sectorGeometry = sectors.map((sector, position) => {
    const start = -Math.PI / 2 + position * (span + SECTOR_GAP);
    sector.nodes.forEach((node, index) => {
      const angle = start + span * (0.14 + 0.72 * spread(index, sector.nodes.length));
      const orbit = orbitOf(node.firstAt);
      nodes.push({ ...node, ...place(angle, orbit), radius: starRadius(node.submissionCount), angle, orbit, sector: position, phase: hashOf(node.id) });
    });
    sector.papers.forEach((paper, index) => {
      const angle = start + span * (0.14 + 0.72 * spread(index, sector.papers.length)) + (hashOf(paper.id) - 0.5) * span * 0.08 / Math.max(1, sector.papers.length);
      const orbit = ORBIT.paper + (hashOf(`${paper.id}:r`) - 0.5) * 0.02;
      paperNodes.push({ ...paper, ...place(angle, orbit), radius: PAPER_STAR, angle, orbit, sector: position, phase: hashOf(paper.id) });
    });
    const label = place(start + span / 2, ORBIT.label);
    const path = (inner, outer) => {
      const a0 = start + SECTOR_GAP / 2;
      const a1 = start + span + SECTOR_GAP / 2;
      const p = (orbit, angle) => `${(CENTER + Math.cos(angle) * orbit * half).toFixed(2)} ${(CENTER + Math.sin(angle) * orbit * half).toFixed(2)}`;
      return `M ${p(inner, a0)} A ${inner * half} ${inner * half} 0 0 1 ${p(inner, a1)} L ${p(outer, a1)} A ${outer * half} ${outer * half} 0 0 0 ${p(outer, a0)} Z`;
    };
    return { key: sector.key, label, start, end: start + span, count: sector.nodes.length + sector.papers.length,
      wedge: path(ORBIT.inner - 0.06, ORBIT.paper + 0.04) };
  });
  const byChallenge = new Map(nodes.map((node) => [node.challengeId, node]));
  const links = model.links.map((link) => ({ ...link,
    points: link.challengeIds.filter((id) => byChallenge.has(id)).map((id) => byChallenge.get(id)) }))
    .filter((link) => link.points.length >= 2);
  const rings = [
    { orbit: ORBIT.inner, radius: ORBIT.inner * half, day: formatDay(first !== undefined ? new Date(first).toISOString() : '') },
    { orbit: ORBIT.outer, radius: ORBIT.outer * half, day: formatDay(last !== undefined ? new Date(last).toISOString() : '') },
    { orbit: ORBIT.paper, radius: ORBIT.paper * half, day: '' },
  ];
  return { size, nodes, papers: paperNodes, sectors: sectorGeometry, links, rings };
}

/** The challenge title in the reader's language, falling back to either, then to the id. */
export function challengeTitle(node, language) {
  const zh = text(node?.titleZh);
  const en = text(node?.title);
  if (language === 'en') return en || zh || node?.challengeId || '';
  return zh || en || node?.challengeId || '';
}

/** A prepared prompt for a retrospective in the controller chat, in the reader's language. */
export function reviewPrompt(node) {
  const title = challengeTitle(node, currentLanguage());
  const competition = [node?.competition?.label, node?.round].filter(Boolean).join(' · ');
  const trail = historyTrail(node?.group).map((step) => `${formatDay(step.at)} ${formatScore(step.score)}${step.delta !== undefined && Number.isFinite(step.delta) ? ` (${signedDelta(step.delta)})` : ''}`);
  const attempts = list(node?.attempts).map((attempt) => `#${attempt.id} ${formatDay(attempt.at)} ${Number.isFinite(attempt.score) ? formatScore(attempt.score) : attempt.state ?? attempt.status ?? ''}`.trim());
  const discipline = node?.discipline && node.discipline !== UNCATEGORIZED ? node.discipline : '';
  const lines = [
    msg(`请复盘我在 Playground 赛题《${title}》上的表现。`, `Please review my work on the Playground challenge "${title}".`),
    competition ? msg(`比赛：${competition}`, `Competition: ${competition}`) : '',
    discipline ? msg(`学科：${discipline}`, `Discipline: ${discipline}`) : '',
    trail.length ? msg(`最终得分轨迹（从早到晚）：${trail.join(' → ')}`, `Final score trail (oldest first): ${trail.join(' → ')}`) : msg('尚无最终得分。', 'No final score yet.'),
    attempts.length ? msg(`提交记录（从新到旧）：${attempts.join(' | ')}`, `Submissions (newest first): ${attempts.join(' | ')}`) : '',
    msg('总结做得好的地方、需要改进的地方，以及下一步可以尝试什么。', 'Summarize what went well, what to improve, and what to try next.'),
  ];
  return lines.filter(Boolean).join('\n');
}
