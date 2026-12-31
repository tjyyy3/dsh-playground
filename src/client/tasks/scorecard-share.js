import { COMPETITIONS } from '../../../lib/competitions.js';
import { publicChallengeUrl } from '../../../lib/links.js';
import { cleanDetail } from '../../../lib/redaction.js';
import { attemptScore, formatAttemptScore, parsePlatformTime } from '../../../lib/task/evidence.js';
import { currentLanguage, msg } from '../shared/preferences.js';
import {
  buildScoreHistoryFromAttempts,
  formatBeijingShortDate,
  resolveScoreHistoryCompleteness,
} from '../shared/score-history.js';
import {
  SHARE_FONT_MONO,
  SHARE_FONT_SANS,
  createHiDpiCanvas,
  drawBottomColophon,
  drawCelestialBackdrop,
  drawTopMasthead,
  getSharePalette,
  measureTextWidth,
  roundRect,
  sanitizeDownloadFilename,
  sanitizeShareText,
  stripMarkdownSyntax,
  wrapLines,
} from '../shared/share-image.js';
import { resolveChallengeSeries } from '../starfield/domains.js';
import { formatScore, nebulaDisplayName } from '../starfield/format.js';

// Fixed exact 4:3 Frontier Journal dimensions (800 * 3 === 600 * 4 -> 1600x1200 at 2x Retina DPR).
const POSTER_WIDTH = 800;
const POSTER_HEIGHT = 600;
const PAD_X = 52;
const MAX_HISTORY_POINTS = 8;

function formatBeijingDateDots(timestamp, fallbackNow = Date.now()) {
  const parsed = parsePlatformTime(timestamp);
  const ms = Number.isFinite(parsed) ? parsed : parsePlatformTime(fallbackNow);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const beijing = new Date(safeMs + 8 * 60 * 60 * 1000);
  const year = beijing.getUTCFullYear();
  const month = String(beijing.getUTCMonth() + 1).padStart(2, '0');
  const day = String(beijing.getUTCDate()).padStart(2, '0');
  return `${year}.${month}.${day}`;
}

function formatJournalScore(value) {
  if (!Number.isFinite(value)) return '—';
  return formatScore(value, 2);
}

function formatSignedDelta(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  const rounded = Number(value.toPrecision(12));
  const prefix = rounded > 0 ? '+' : '-';
  return `${prefix}${formatJournalScore(Math.abs(rounded))}`;
}

export function scorecardShareFilename(attempt) {
  const rawChallenge = typeof attempt?.challengeId === 'string' ? attempt.challengeId : '';
  const safeChallenge = /^[a-z0-9][a-z0-9._-]{0,60}$/i.test(rawChallenge) ? rawChallenge : 'challenge';
  const id = Number.isSafeInteger(attempt?.id) ? attempt.id : 'scorecard';
  return sanitizeDownloadFilename(`playground-${safeChallenge}-${id}.png`, 'playground-scorecard.png');
}

const KNOWN_COMPETITION_SERIES = new Map();
const registerKnownCompetition = (keys, descriptor) => {
  for (const key of keys) {
    const normalized = typeof key === 'string' ? key.trim().toLowerCase() : '';
    if (normalized && !KNOWN_COMPETITION_SERIES.has(normalized)) {
      KNOWN_COMPETITION_SERIES.set(normalized, descriptor);
    }
  }
};
for (const comp of COMPETITIONS) {
  const descriptor = { id: comp.id, nameZh: comp.nameZh, nameEn: comp.nameEn || comp.nameZh };
  registerKnownCompetition([comp.id, comp.nameZh, comp.nameEn], descriptor);
}
registerKnownCompetition(
  ['paper2arm', 'Paper2Arm 黑客松', 'Paper2Arm Hackathon'],
  { id: 'paper2arm', labelPair: ['Paper2Arm 黑客松', 'Paper2Arm Hackathon'] },
);

function seriesNameInLanguage(item, lang) {
  if (!item) return '';
  if (item.labelPair) return lang === 'en' ? item.labelPair[1] : item.labelPair[0];
  return (lang === 'en' ? (item.nameEn || item.nameZh) : (item.nameZh || item.nameEn)) || item.id || '';
}

function localizeKnownCompetitionName(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  const exact = KNOWN_COMPETITION_SERIES.get(trimmed.toLowerCase());
  if (exact) return nebulaDisplayName(exact);
  const parts = trimmed.split(/\s*·\s*/).filter(Boolean);
  if (parts.length > 1) {
    const mapped = parts.map((part) => KNOWN_COMPETITION_SERIES.get(part.toLowerCase()));
    if (mapped.every(Boolean)) {
      return mapped.map(nebulaDisplayName).filter(Boolean).join(' · ');
    }
  }
  return null;
}

export function resolveScorecardCompetitionName(attempt = {}, { competitionName, liveMemberships } = {}) {
  const rawDirect = competitionName || attempt.competitionName || '';
  const direct = typeof rawDirect === 'string' ? rawDirect.trim() : '';
  const localizedDirect = localizeKnownCompetitionName(direct);
  if (localizedDirect) return localizedDirect;
  const cid = attempt.challengeId || attempt.id;
  const hasSeriesHints = Boolean(cid || attempt.competitions || attempt.series || attempt.season || attempt.tags);
  if (hasSeriesHints) {
    const seriesList = resolveChallengeSeries({
      id: attempt.challengeId ? String(attempt.challengeId) : '',
      competitions: attempt.competitions,
      series: attempt.series,
      season: attempt.season,
      tags: attempt.tags,
    }, liveMemberships);
    const named = seriesList.filter((item) => item && !item.isOther);
    if (named.length) {
      if (!direct) return named.map(nebulaDisplayName).filter(Boolean).join(' · ');
      const zhJoin = named.map((item) => seriesNameInLanguage(item, 'zh')).filter(Boolean).join(' · ');
      const enJoin = named.map((item) => seriesNameInLanguage(item, 'en')).filter(Boolean).join(' · ');
      if (direct.toLowerCase() === zhJoin.toLowerCase() || direct.toLowerCase() === enJoin.toLowerCase()) {
        return named.map(nebulaDisplayName).filter(Boolean).join(' · ');
      }
    }
  }
  return direct;
}

export function buildResultSummaryText(attempt = {}, topScore) {
  const summaryText = (value) => sanitizeShareText(stripMarkdownSyntax(value), { maxChars: 240 });
  const title = summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh))
    || msg('Playground 赛题', 'Playground challenge');
  const { finalScore, scoring } = attemptScore(attempt);
  const benchmark = Number.isFinite(topScore) && Number.isFinite(finalScore)
    ? finalScore >= topScore ? msg('（已追平或领先公开榜最高分）', ' (Matched or exceeded the top public score)')
      : msg(`（距公开榜首差 ${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))}）`,
        ` (${formatAttemptScore(Number((topScore - finalScore).toPrecision(12)))} behind the top public score)`)
    : '';
  const localPath = /^(?:[\\/~]|\.{1,2}[\\/]|[a-z]:)/i;
  // Reject unwrapped paths before redaction can reduce them to a filename,
  // and sanitize embedded relative paths or secrets consistently with image exports.
  const tags = [attempt.modelTag, attempt.harness].filter((tag) => typeof tag === 'string' && tag.trim()
    && !localPath.test(tag.trim()) && cleanDetail(tag) === tag.trim())
    .map((tag) => {
      const stripped = stripMarkdownSyntax(tag);
      if (!stripped || localPath.test(stripped)) return '';
      return sanitizeShareText(stripped, { maxChars: 120 });
    })
    .filter(Boolean);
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

export { buildScoreHistoryFromAttempts };

function normalizeHistoryPoints(rawHistory, currentAttempt, currentScore, { partial = false } = {}) {
  const raw = Array.isArray(rawHistory) ? rawHistory : [];
  const points = [];
  const indexById = new Map();
  const currentIdKey = currentAttempt?.id != null ? String(currentAttempt.id) : null;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const idKey = item.id != null ? String(item.id) : null;
    const isCurrent = Boolean(idKey != null && currentIdKey != null && idKey === currentIdKey);
    const numericScore = isCurrent && Number.isFinite(currentScore)
      ? currentScore
      : (Number.isFinite(item.score) ? item.score : attemptScore(item).finalScore);
    if (!Number.isFinite(numericScore)) continue;
    const rawDate = typeof item.date === 'string' && item.date.trim()
      ? item.date.trim().replace(/[-/]/g, '.')
      : formatBeijingShortDate(item.createdAt ?? item.updatedAt ?? (isCurrent ? (currentAttempt?.createdAt ?? currentAttempt?.updatedAt) : undefined));
    const entry = {
      id: item.id ?? null,
      score: numericScore,
      date: sanitizeShareText(rawDate, { maxChars: 12 }),
      rawLabel: typeof item.label === 'string' ? sanitizeShareText(item.label, { maxChars: 10 }) : '',
      ts: parsePlatformTime(item.createdAt ?? item.updatedAt),
    };
    if (idKey != null) {
      if (indexById.has(idKey)) {
        if (isCurrent && Number.isFinite(currentScore)) {
          const idx = indexById.get(idKey);
          points[idx] = { ...points[idx], score: currentScore, date: entry.date || points[idx].date };
        }
        continue;
      }
      indexById.set(idKey, points.length);
    }
    points.push(entry);
  }

  // Ensure current attempt is represented if scored and not yet in the list.
  if (Number.isFinite(currentScore) && (currentIdKey == null || !indexById.has(currentIdKey))) {
    if (!points.length || currentIdKey != null) {
      points.push({
        id: currentAttempt?.id ?? null,
        score: currentScore,
        date: formatBeijingShortDate(currentAttempt?.createdAt ?? currentAttempt?.updatedAt),
        rawLabel: '',
        ts: parsePlatformTime(currentAttempt?.createdAt ?? currentAttempt?.updatedAt),
      });
    }
  }

  if (!points.length) return { points: [], totalRounds: 0, improvement: null };

  const totalRounds = points.length;
  const firstScore = points[0].score;
  const bestValue = points.reduce((best, pt) => (pt.score > best ? pt.score : best), -Infinity);
  const improvement = totalRounds > 1 && bestValue > firstScore
    ? Number((bestValue - firstScore).toPrecision(12))
    : null;

  // Assign round labels before thinning so labels match real iteration order.
  // When history is partial/truncated, avoid fabricating false R1..Rn round indices.
  const labeled = points.map((pt, idx) => {
    let label;
    if (partial) {
      const explicitLabel = pt.rawLabel && !/^R\d+$/i.test(pt.rawLabel) ? pt.rawLabel : '';
      label = explicitLabel || (pt.date ? '' : (pt.id != null ? `#${pt.id}` : ''));
    } else {
      label = pt.rawLabel || `R${idx + 1}`;
    }
    return { ...pt, label };
  });

  // Thin long histories (> 8 rounds) while always keeping first, best, and latest points.
  let display = labeled;
  if (labeled.length > MAX_HISTORY_POINTS) {
    const keep = new Set([0, labeled.length - 1]);
    let bestIdx = 0;
    for (let i = 0; i < labeled.length; i += 1) {
      if (labeled[i].score >= labeled[bestIdx].score) bestIdx = i;
    }
    keep.add(bestIdx);
    const step = (labeled.length - 1) / (MAX_HISTORY_POINTS - 1);
    for (let slot = 1; slot < MAX_HISTORY_POINTS - 1 && keep.size < MAX_HISTORY_POINTS; slot += 1) {
      keep.add(Math.round(slot * step));
    }
    for (let i = labeled.length - 2; i > 0 && keep.size < MAX_HISTORY_POINTS; i -= 1) {
      keep.add(i);
    }
    display = [...keep].sort((a, b) => a - b).map((idx) => labeled[idx]);
  }

  // Mark the highest point (preferring the latest occurrence on ties) as best.
  let bestDisplayIdx = 0;
  for (let i = 0; i < display.length; i += 1) {
    if (display[i].score >= display[bestDisplayIdx].score) bestDisplayIdx = i;
  }
  const finalPoints = display.map((pt, idx) => ({
    id: pt.id,
    label: pt.label,
    score: pt.score,
    date: pt.date,
    best: idx === bestDisplayIdx,
  }));

  return { points: finalPoints, totalRounds, improvement };
}

export function buildScorecardShareModel({
  attempt = {},
  topScore,
  competitionName,
  liveMemberships,
  scoreHistory = [],
  scoreHistoryPartial,
  historyComplete,
  isChallengeBest,
  now,
} = {}) {
  const { finalScore, referenceScore, scoreIsFinal, scoring } = attemptScore(attempt);
  const score = Number.isFinite(finalScore) ? finalScore : referenceScore;
  const isFinal = Number.isFinite(finalScore) || scoreIsFinal;
  const rawScoreMax = attempt.scoringState?.scoreMax ?? scoring?.scoreMax;
  const scoreMax = Number.isFinite(score) && Number.isFinite(rawScoreMax) && rawScoreMax > 0 && score <= rawScoreMax
    ? rawScoreMax
    : undefined;

  const rawTitle = msg(
    attempt.challengeTitleZh || attempt.challengeTitle,
    attempt.challengeTitle || attempt.challengeTitleZh,
  ) || '';
  const title = sanitizeShareText(stripMarkdownSyntax(rawTitle), { maxChars: 120 })
    || msg('Playground 赛题', 'Playground challenge');

  const rawComp = resolveScorecardCompetitionName(attempt, { competitionName, liveMemberships });
  const competition = sanitizeShareText(stripMarkdownSyntax(rawComp), { maxChars: 48 });

  const idStr = attempt.id != null && String(attempt.id).trim()
    ? sanitizeShareText(String(attempt.id), { maxChars: 24 })
    : '—';
  const dateText = formatBeijingDateDots(attempt.createdAt, now);
  const mastheadRight = `RECORD #${idStr}  ·  ${dateText}`;
  const mastheadLeft = competition || msg('前沿科研评测记录', 'Open Research Evaluation');

  const scoreText = Number.isFinite(score) ? formatJournalScore(score) : '—';
  const scoreMaxText = scoreMax !== undefined ? formatJournalScore(scoreMax) : undefined;

  const hasSota = isFinal && Number.isFinite(score) && Number.isFinite(topScore);
  const isNewSota = hasSota && topScore >= 0 && score >= topScore;
  const leadDelta = hasSota && score > topScore ? Number((score - topScore).toPrecision(12)) : 0;
  const gapToSota = hasSota && topScore > score ? Number((topScore - score).toPrecision(12)) : 0;
  const sotaPct = hasSota && topScore > 0 ? Math.max(0, Math.min(999, (score / topScore) * 100)) : null;

  let achievementBadge;
  if (hasSota && isNewSota) {
    achievementBadge = {
      tone: 'gold',
      text: leadDelta > 0
        ? msg(`★ 刷新公开 SOTA · 超越原榜首 +${formatJournalScore(leadDelta)}`, `★ NEW SOTA RECORD · +${formatJournalScore(leadDelta)} ahead`)
        : msg('★ 刷新公开 SOTA · 已追平榜首', '★ NEW SOTA RECORD · Matched top'),
    };
  } else if (hasSota && sotaPct !== null) {
    const pctStr = sotaPct.toFixed(1);
    achievementBadge = {
      tone: 'emerald',
      text: sotaPct >= 80
        ? msg(`逼近公开榜首 · 达成 SOTA ${pctStr}%`, `Approaching SOTA · ${pctStr}% of top`)
        : msg(`已达成公开 SOTA ${pctStr}%`, `Reached ${pctStr}% of public SOTA`),
    };
  } else if (hasSota) {
    achievementBadge = {
      tone: 'emerald',
      text: msg(`公开榜首 SOTA ${formatJournalScore(topScore)}`, `Public SOTA ${formatJournalScore(topScore)}`),
    };
  } else {
    achievementBadge = {
      tone: 'emerald',
      text: isFinal ? msg('已确认最终评测得分', 'Verified Final Score') : msg('当前评测快照', 'Provisional Evaluation Snapshot'),
    };
  }

  const historyCompleteness = resolveScoreHistoryCompleteness({ scoreHistoryPartial, historyComplete });
  const isHistoryPartial = historyCompleteness === 'partial';
  const isHistoryComplete = historyCompleteness === 'complete';
  const { points: historyPoints, totalRounds, improvement } = normalizeHistoryPoints(
    scoreHistory,
    attempt,
    score,
    { partial: !isHistoryComplete },
  );
  const deltaText = improvement ? formatSignedDelta(improvement) : '';

  const rows = [];
  if (hasSota) {
    rows.push({
      label: msg('公开 SOTA', 'Public SOTA'),
      value: formatJournalScore(topScore),
      tone: 'gold',
    });
    if (isNewSota) {
      rows.push({
        label: leadDelta > 0 ? msg('领先优势', 'Lead over SOTA') : msg('榜首状态', 'Standing'),
        value: leadDelta > 0 ? `+${formatJournalScore(leadDelta)}` : msg('追平榜首', 'Tied top'),
        tone: 'gold',
      });
    } else {
      rows.push({
        label: msg('距榜首仅差', 'Gap to SOTA'),
        value: formatJournalScore(gapToSota),
        tone: 'emerald',
      });
    }
  } else if (scoreMaxText) {
    rows.push({
      label: msg('满分基准', 'Score scale'),
      value: scoreMaxText,
      tone: 'gold',
    });
    rows.push({
      label: msg('评测状态', 'Status'),
      value: isFinal ? msg('最终评分', 'Final') : msg('参考分', 'Provisional'),
      tone: 'emerald',
    });
  } else {
    rows.push({
      label: msg('提交编号', 'Record ID'),
      value: `#${idStr}`,
      tone: 'gold',
    });
    rows.push({
      label: msg('评测状态', 'Status'),
      value: isFinal ? msg('最终评分', 'Final') : msg('参考分', 'Provisional'),
      tone: 'emerald',
    });
  }

  let trajectoryValue;
  if (totalRounds > 1) {
    if (isHistoryComplete) {
      trajectoryValue = deltaText
        ? msg(`${totalRounds} 轮迭代 · ${deltaText}`, `${totalRounds} rounds · ${deltaText}`)
        : msg(`${totalRounds} 轮迭代`, `${totalRounds} rounds`);
    } else {
      trajectoryValue = deltaText
        ? msg(`已加载 ${totalRounds} 轮迭代 · ${deltaText}`, `${totalRounds} loaded · ${deltaText}`)
        : msg(`已加载 ${totalRounds} 轮迭代`, `${totalRounds} loaded`);
    }
  } else if (isFinal) {
    if (isHistoryComplete) {
      trajectoryValue = msg('首轮验证出分', 'First verified score');
    } else if (isHistoryPartial) {
      trajectoryValue = msg('已加载最早得分', 'Earliest loaded score');
    } else {
      trajectoryValue = msg('已验证得分', 'Verified score');
    }
  } else {
    trajectoryValue = !isHistoryComplete
      ? msg('已加载评测记录', 'Loaded evaluation record')
      : msg('评测记录', 'Evaluation record');
  }

  rows.push({
    label: msg('冲榜历程', 'Trajectory'),
    value: trajectoryValue,
    tone: 'ink',
  });

  const visualMode = historyPoints.length >= 2
    ? 'climb'
    : ((hasSota && topScore > 0) || (Number.isFinite(scoreMax) && scoreMax > 0)) ? 'gauge' : 'specimen';

  const maxHistoryScore = historyPoints.reduce((best, pt) => (pt.score > best ? pt.score : best), -Infinity);
  const resolvedChallengeBest = typeof isChallengeBest === 'boolean'
    ? isChallengeBest
    : !(Number.isFinite(score) && Number.isFinite(maxHistoryScore) && maxHistoryScore > score);

  return {
    competition,
    mastheadLeft,
    mastheadRight,
    idStr,
    dateText,
    title,
    isFinal,
    isChallengeBest: resolvedChallengeBest,
    score,
    scoreText,
    scoreMax,
    scoreMaxText,
    showScoreMaxDenominator: !hasSota && Boolean(scoreMaxText),
    hasSota,
    isNewSota,
    matchedSota: isNewSota,
    topScore: hasSota ? topScore : undefined,
    topScoreText: hasSota ? formatJournalScore(topScore) : undefined,
    sotaPct,
    achievementBadge,
    rows,
    scoreHistory: historyPoints,
    scoreHistoryPartial: !isHistoryComplete,
    historyComplete: isHistoryComplete,
    totalRounds,
    improvement,
    visualMode,
    colophonLeft: msg('碳基硅基各显本领  ·  Open Agentic Science', 'Open Agentic Science  ·  Carbon & Silicon Together'),
    colophonRight: 'play.bohrium.com',
  };
}

function drawClimbChart(ctx, x, y, w, h, palette, model) {
  const ptsInput = model.scoreHistory;
  const vals = ptsInput.map((p) => p.score).concat(model.hasSota ? [model.topScore] : []);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = rawMax - rawMin;
  const margin = Math.max(span * 0.18, rawMax <= 1 ? Math.max(rawMax * 0.12, 0.0005) : 3);
  const minV = rawMin >= 0 ? Math.max(0, rawMin - margin) : rawMin - margin;
  const maxV = rawMax + margin;
  const range = Math.max(1e-9, maxV - minV);
  const mapY = (v) => y + h - ((v - minV) / range) * (h - 28) - 12;

  const padL = 22;
  const padR = 24;
  const stepX = (w - padL - padR) / Math.max(1, ptsInput.length - 1);
  const pts = ptsInput.map((p, i) => ({
    ...p,
    px: x + padL + i * stepX,
    py: mapY(p.score),
  }));

  ctx.save();
  // Subtle horizontal reference grid
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i += 1) {
    const gy = y + 12 + ((h - 28) * i) / 3;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  // SOTA horizon dashed line + gold label
  if (model.hasSota) {
    const sotaY = mapY(model.topScore);
    ctx.strokeStyle = palette.gold;
    ctx.lineWidth = 1.5;
    ctx.setLineDash?.([5, 5]);
    ctx.beginPath();
    ctx.moveTo(x, sotaY);
    ctx.lineTo(x + w, sotaY);
    ctx.stroke();
    ctx.setLineDash?.([]);

    ctx.fillStyle = palette.gold;
    ctx.font = `700 11.5px ${SHARE_FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`SOTA ${model.topScoreText}`, x + w, Math.max(y + 12, sotaY - 6));
  }

  // Area gradient under Bezier climb curve
  let areaFill = model.isNewSota ? palette.goldSoft : palette.emeraldSoft;
  if (typeof ctx.createLinearGradient === 'function') {
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, model.isNewSota ? palette.chartFillTopGold : palette.chartFillTop);
    grad.addColorStop(1, palette.chartFillBot);
    areaFill = grad;
  }

  const traceBezier = () => {
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.px, p.py);
      else {
        const prev = pts[i - 1];
        const cx = (prev.px + p.px) / 2;
        if (typeof ctx.bezierCurveTo === 'function') {
          ctx.bezierCurveTo(cx, prev.py, cx, p.py, p.px, p.py);
        } else {
          ctx.lineTo(p.px, p.py);
        }
      }
    });
  };

  ctx.beginPath();
  traceBezier();
  ctx.lineTo(pts[pts.length - 1].px, y + h - 10);
  ctx.lineTo(pts[0].px, y + h - 10);
  ctx.closePath();
  ctx.fillStyle = areaFill;
  ctx.fill();

  // Luminous trajectory stroke
  const strokeTone = model.isNewSota ? palette.gold : palette.emerald;
  ctx.beginPath();
  traceBezier();
  ctx.strokeStyle = strokeTone;
  ctx.lineWidth = 2.8;
  ctx.stroke();

  // Points, score callouts, and round/date axis labels
  const dense = pts.length > 5;
  pts.forEach((p, idx) => {
    const isBest = Boolean(p.best);
    if (isBest) {
      ctx.beginPath();
      ctx.arc?.(p.px, p.py, 11, 0, Math.PI * 2);
      ctx.fillStyle = model.isNewSota ? palette.goldSoft : palette.emeraldSoft;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc?.(p.px, p.py, isBest ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = isBest ? strokeTone : palette.ink;
    ctx.fill();
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 2;
    ctx.stroke();

    const showVal = !dense || isBest || idx === 0 || idx === pts.length - 1;
    if (showVal) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = isBest ? strokeTone : palette.inkMuted;
      ctx.font = `${isBest ? '700' : '500'} 11.5px ${SHARE_FONT_MONO}`;
      ctx.fillText(formatJournalScore(p.score), p.px, p.py - (isBest ? 14 : 9));
    }

    const showTick = !dense || idx === 0 || idx === pts.length - 1 || isBest;
    if (showTick) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = palette.inkFaint;
      ctx.font = `500 10.5px ${SHARE_FONT_MONO}`;
      const tickLabel = p.label && p.date ? `${p.label} · ${p.date}` : (p.date || p.label);
      if (tickLabel) ctx.fillText(tickLabel, p.px, y + h - 2);
    }
  });
  ctx.restore();
}

function drawSingleGauge(ctx, x, y, w, h, palette, model) {
  const cx = x + w * 0.52;
  const cy = y + h * 0.72;
  const r = Math.min(w * 0.40, h * 0.62);
  const startA = Math.PI * 1.08;
  const endA = Math.PI * 1.92;
  const span = endA - startA;

  const refValue = model.hasSota && model.topScore > 0 ? model.topScore : model.scoreMax;
  const safeScore = Number.isFinite(model.score) ? Math.max(0, model.score) : 0;
  const dialMax = model.hasSota && model.topScore > 0
    ? Math.max(refValue * 1.08, safeScore * 1.05)
    : Math.max(refValue, safeScore, 1e-9);
  const valA = startA + span * Math.min(1, safeScore / dialMax);
  const refA = startA + span * Math.min(1, refValue / dialMax);
  const arcColor = model.isNewSota ? palette.gold : palette.emerald;

  ctx.save();
  // 24 radial dial tick marks
  for (let i = 0; i <= 24; i += 1) {
    const a = startA + (span * i) / 24;
    const inner = i % 6 === 0 ? r - 12 : r - 6;
    ctx.strokeStyle = i % 6 === 0 ? palette.ruleStrong : palette.rule;
    ctx.lineWidth = i % 6 === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r + 2), cy + Math.sin(a) * (r + 2));
    ctx.stroke();
  }

  // Track arc
  ctx.beginPath();
  ctx.arc?.(cx, cy, r - 20, startA, endA);
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Achieved arc
  if (safeScore > 0) {
    ctx.beginPath();
    ctx.arc?.(cx, cy, r - 20, startA, Math.max(startA + 0.03, valA));
    ctx.strokeStyle = arcColor;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Gold SOTA marker needle + label when SOTA exists
  if (model.hasSota && model.topScore > 0) {
    const sx1 = cx + Math.cos(refA) * (r - 32);
    const sy1 = cy + Math.sin(refA) * (r - 32);
    const sx2 = cx + Math.cos(refA) * (r - 4);
    const sy2 = cy + Math.sin(refA) * (r - 4);
    ctx.strokeStyle = palette.gold;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sx1, sy1);
    ctx.lineTo(sx2, sy2);
    ctx.stroke();

    ctx.fillStyle = palette.gold;
    ctx.font = `600 11px ${SHARE_FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lx = Math.min(x + w - 42, Math.max(x + 42, cx + Math.cos(refA) * (r + 18) - 8));
    const ly = Math.max(y + 10, cy + Math.sin(refA) * (r + 18));
    ctx.fillText(`▲ SOTA ${model.topScoreText}`, lx, ly);
  }

  // Center percentage readout
  const pct = refValue > 0 ? ((safeScore / refValue) * 100).toFixed(1) : '0.0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = arcColor;
  ctx.font = `700 34px ${SHARE_FONT_MONO}`;
  ctx.fillText(`${pct}%`, cx, cy - 26);

  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 12px ${SHARE_FONT_SANS}`;
  ctx.fillText(
    model.hasSota ? msg('公开 SOTA 达成率', 'Public SOTA Reach') : msg('基准达成率', 'Benchmark Reach'),
    cx,
    cy + 4,
  );
  ctx.restore();
}

function drawSpecimenReticle(ctx, x, y, w, h, palette, model) {
  const cx = x + w * 0.5;
  const cy = y + h * 0.52;
  const r = Math.min(w, h) * 0.36;

  ctx.save();
  ctx.strokeStyle = palette.ruleStrong;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc?.(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 1.4;
  ctx.setLineDash?.([4, 5]);
  ctx.beginPath();
  ctx.arc?.(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash?.([]);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.emerald;
  ctx.font = `700 22px ${SHARE_FONT_MONO}`;
  ctx.fillText(`#${model.idStr}`, cx, cy - 8);

  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 11.5px ${SHARE_FONT_SANS}`;
  ctx.fillText(msg('平台已核验结果', 'Platform verified'), cx, cy + 16);
  ctx.restore();
}

export function renderScorecardShareCanvas(data, { theme, dpr = 2, documentRef = globalThis.document, windowRef = globalThis.window } = {}) {
  const palette = getSharePalette(theme, { documentRef, windowRef });
  const model = buildScorecardShareModel(data);

  const { canvas, ctx } = createHiDpiCanvas(POSTER_WIDTH, POSTER_HEIGHT, dpr, documentRef);
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;

  // 1. Precision Observatory Backdrop & Archival Plate Frame
  drawCelestialBackdrop(ctx, W, H, palette, W * 0.74, H * 0.56);

  // 2. Top Masthead: Official Ag Badge + BOHRIUM PLAYGROUND + Competition + RECORD #id · date
  drawTopMasthead(ctx, W, palette, model.mastheadLeft, model.mastheadRight, { pad: PAD_X });

  // 3. Human Achievement Pill above Title
  const badgeColor = model.achievementBadge.tone === 'gold' ? palette.gold : palette.emerald;
  const badgeBg = model.achievementBadge.tone === 'gold' ? palette.goldSoft : palette.emeraldSoft;
  ctx.save();
  ctx.font = `600 12.5px ${SHARE_FONT_SANS}`;
  const maxBadgeTextW = W - PAD_X * 2 - 26;
  const [badgeLine] = wrapLines(ctx, model.achievementBadge.text, maxBadgeTextW, { maxLines: 1 });
  const bw = Math.min(W - PAD_X * 2, Math.ceil(measureTextWidth(ctx, badgeLine || '') + 26));
  roundRect(ctx, PAD_X, 114, bw, 28, 14);
  ctx.fillStyle = badgeBg;
  ctx.fill();
  ctx.strokeStyle = badgeColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = badgeColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (badgeLine) ctx.fillText(badgeLine, PAD_X + 13, 128.5);
  ctx.restore();

  // 4. Editorial Challenge Title (high-contrast, up to 2 lines)
  ctx.save();
  ctx.fillStyle = palette.ink;
  ctx.font = `700 28px ${SHARE_FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const titleLines = wrapLines(ctx, model.title, W - PAD_X * 2, { maxLines: 2 });
  titleLines.forEach((line, index) => {
    ctx.fillText(line, PAD_X, 160 + index * 38);
  });
  ctx.restore();

  // 5. Two-Column Editorial Specimen Grid
  const midTop = 258;
  const midH = 240;
  const leftW = 282;

  // Left Column: Monumental Score Specimen
  ctx.save();
  ctx.fillStyle = palette.inkMuted;
  const scoreEyebrow = model.isNewSota
    ? msg('新标杆验证分', 'NEW BENCHMARK SCORE')
    : !model.isFinal
      ? msg('暂定得分', 'PROVISIONAL SCORE')
      : model.isChallengeBest
        ? msg('历史最佳验证分', 'BEST VERIFIED SCORE')
        : msg('本次验证得分', 'VERIFIED SCORE');
  ctx.font = msg(`600 12px ${SHARE_FONT_SANS}`, `600 11.5px ${SHARE_FONT_MONO}`);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(scoreEyebrow, PAD_X, midTop);

  // Monumental tabular score numeral — auto-fit gracefully for long decimals (e.g. 0.00425)
  // and reserve room for the subtle "/ max" denominator only when NO public SOTA exists.
  const scoreMaxBoxW = leftW - 18;
  const denomText = model.showScoreMaxDenominator ? `/ ${model.scoreMaxText}` : '';
  ctx.font = `500 18px ${SHARE_FONT_MONO}`;
  const denomW = denomText ? measureTextWidth(ctx, denomText) + 8 : 0;
  let scoreFontSize = 84;
  ctx.font = `700 ${scoreFontSize}px ${SHARE_FONT_MONO}`;
  while (scoreFontSize > 40 && measureTextWidth(ctx, model.scoreText) + denomW > scoreMaxBoxW) {
    scoreFontSize -= 6;
    ctx.font = `700 ${scoreFontSize}px ${SHARE_FONT_MONO}`;
  }
  const scoreTopOffset = 22 + Math.round((84 - scoreFontSize) * 0.35);
  ctx.fillStyle = model.isNewSota ? palette.gold : palette.ink;
  ctx.fillText(model.scoreText, PAD_X - 3, midTop + scoreTopOffset);

  if (denomText) {
    const scoreW = measureTextWidth(ctx, model.scoreText);
    ctx.font = `500 18px ${SHARE_FONT_MONO}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(denomText, PAD_X + scoreW + 8, midTop + scoreTopOffset + scoreFontSize - 24);
  }
  ctx.restore();

  // 3 clean hairline key-value rows beneath hero score
  model.rows.forEach((row, idx) => {
    const ry = midTop + 134 + idx * 34;
    ctx.save();
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_X, ry);
    ctx.lineTo(PAD_X + leftW - 18, ry);
    ctx.stroke();

    ctx.fillStyle = palette.inkMuted;
    ctx.font = `500 12.5px ${SHARE_FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.label, PAD_X, ry + 18);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.tone === 'gold' ? palette.gold : row.tone === 'emerald' ? palette.emerald : palette.ink;
    ctx.font = `700 14px ${SHARE_FONT_MONO}`;
    ctx.fillText(row.value, PAD_X + leftW - 18, ry + 18);
    ctx.restore();
  });

  // Vertical architectural divider
  const divX = PAD_X + leftW + 10;
  ctx.save();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(divX, midTop);
  ctx.lineTo(divX, midTop + midH);
  ctx.stroke();
  ctx.restore();

  // Right Column: Climb Trajectory Curve OR Semi-Circular SOTA Frontier Dial
  const chartX = divX + 34;
  const chartW = W - PAD_X - chartX;
  const chartTop = midTop + 26;
  const chartH = midH - 42;

  ctx.save();
  ctx.fillStyle = palette.inkMuted;
  ctx.font = msg(`600 12px ${SHARE_FONT_SANS}`, `600 11.5px ${SHARE_FONT_MONO}`);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const rightEyebrow = model.visualMode === 'climb'
    ? (model.hasSota
      ? msg('迭代提分轨迹 · 对标公开 SOTA', 'ITERATION TRAJECTORY VS SOTA HORIZON')
      : msg('迭代提分轨迹', 'ITERATION SCORE TRAJECTORY'))
    : model.visualMode === 'gauge'
      ? (model.hasSota
        ? msg('SOTA 差距仪表盘', 'SOTA FRONTIER GAUGE')
        : msg('得分基准仪表盘', 'SCORE BENCHMARK GAUGE'))
      : msg('已验证评测快照', 'VERIFIED EVALUATION SPECIMEN');
  ctx.fillText(rightEyebrow, chartX, midTop);
  ctx.restore();

  if (model.visualMode === 'climb') {
    drawClimbChart(ctx, chartX, chartTop, chartW, chartH, palette, model);
  } else if (model.visualMode === 'gauge') {
    drawSingleGauge(ctx, chartX, chartTop, chartW, chartH, palette, model);
  } else {
    drawSpecimenReticle(ctx, chartX, chartTop, chartW, chartH, palette, model);
  }

  // 6. Editorial Bottom Colophon (zero privacy disclaimer on artwork)
  drawBottomColophon(ctx, W, H, palette, model.colophonLeft, model.colophonRight, { pad: PAD_X });

  return { canvas, width: W, height: H, dpr, palette, model };
}

export function buildScorecardShareModalProps({
  attempt,
  topScore,
  dimensions,
  competitionName,
  liveMemberships,
  scoreHistory,
  scoreHistoryPartial,
  historyComplete,
  isChallengeBest,
  subtitle,
  loading = false,
  renderKey,
  onClose,
}) {
  const language = currentLanguage();
  const resolvedRenderKey = renderKey != null ? `${renderKey}|lang:${language}` : `lang:${language}`;
  return {
    onClose,
    loading: Boolean(loading),
    renderKey: resolvedRenderKey,
    subtitle,
    filename: scorecardShareFilename(attempt),
    summaryText: buildResultSummaryText(attempt, topScore),
    getSummaryText: () => buildResultSummaryText(attempt, topScore),
    renderCanvas: ({ theme }) => renderScorecardShareCanvas({
      attempt,
      topScore,
      ...(dimensions !== undefined ? { dimensions } : {}),
      competitionName,
      liveMemberships,
      scoreHistory,
      ...(scoreHistoryPartial !== undefined ? { scoreHistoryPartial } : {}),
      ...(historyComplete !== undefined ? { historyComplete } : {}),
      ...(isChallengeBest !== undefined ? { isChallengeBest } : {}),
    }, { theme }),
  };
}
