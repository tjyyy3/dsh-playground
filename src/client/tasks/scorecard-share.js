import { publicChallengeUrl } from '../../../lib/links.js';
import { cleanDetail } from '../../../lib/redaction.js';
import { attemptScore, formatAttemptScore, parsePlatformTime } from '../../../lib/task/evidence.js';
import { metricLabel } from '../shared/locale.js';
import { msg } from '../shared/preferences.js';
import {
  SHARE_FONT_MONO,
  SHARE_FONT_SANS,
  SHARE_FONT_TITLE,
  createHiDpiCanvas,
  drawBrandFooter,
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

// Fixed exact 4:3 poster dimensions (760 * 3 === 570 * 4 -> 1520x1140 at 2x DPR).
const POSTER_WIDTH = 760;
const POSTER_HEIGHT = 570;
const PADDING_X = 28;
const CONTENT_WIDTH = POSTER_WIDTH - PADDING_X * 2;
const FOOTER_HEIGHT = 44;
const MAX_DIMENSIONS = 6;
const LOW_DIMENSION_THRESHOLD = 0.65;

function formatBeijingDate(timestamp, fallbackNow = Date.now()) {
  const parsed = parsePlatformTime(timestamp);
  const ms = Number.isFinite(parsed) ? parsed : parsePlatformTime(fallbackNow);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  // Shift to UTC+8 (Beijing date) deterministically without locale quirks.
  const beijing = new Date(safeMs + 8 * 60 * 60 * 1000);
  const year = beijing.getUTCFullYear();
  const month = String(beijing.getUTCMonth() + 1).padStart(2, '0');
  const day = String(beijing.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatPercentage(ratio) {
  const pct = Math.max(0, Math.min(99.9, ratio * 100));
  if (pct > 0 && pct < 1) return Number(pct.toFixed(1));
  return Math.round(pct);
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeDimensionRatio(score, validScoreMax, maxPositiveDim) {
  if (!Number.isFinite(score) || score <= 0) return 0;
  if (score <= 1) return clamp01(score);
  if (score <= 100) return clamp01(score / 100);
  if (Number.isFinite(validScoreMax) && validScoreMax > 0 && score <= validScoreMax) {
    return clamp01(score / validScoreMax);
  }
  return maxPositiveDim > 0 ? clamp01(score / maxPositiveDim) : 0;
}

export function scorecardShareFilename(attempt) {
  const rawChallenge = typeof attempt?.challengeId === 'string' ? attempt.challengeId : '';
  const safeChallenge = /^[a-z0-9][a-z0-9._-]{0,60}$/i.test(rawChallenge) ? rawChallenge : 'challenge';
  const id = Number.isSafeInteger(attempt?.id) ? attempt.id : 'scorecard';
  return sanitizeDownloadFilename(`playground-${safeChallenge}-${id}.png`, 'playground-scorecard.png');
}

export function resolveScorecardCompetitionName(attempt = {}, { competitionName, liveMemberships } = {}) {
  const direct = competitionName || attempt.competitionName || '';
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const cid = attempt.challengeId || attempt.id;
  if (!cid && !attempt.competitions && !attempt.series && !attempt.season && !attempt.tags) return '';
  const seriesList = resolveChallengeSeries({
    id: attempt.challengeId ? String(attempt.challengeId) : '',
    competitions: attempt.competitions,
    series: attempt.series,
    season: attempt.season,
    tags: attempt.tags,
  }, liveMemberships);
  const named = seriesList.filter((item) => item && !item.isOther);
  if (!named.length) return '';
  return named.map(nebulaDisplayName).filter(Boolean).join(' · ');
}

export function buildResultSummaryText(attempt = {}, topScore) {
  const summaryText = (value) => stripMarkdownSyntax(cleanDetail(value, { preserveLayout: true }));
  const title = cleanDetail(summaryText(msg(attempt?.challengeTitleZh || attempt?.challengeTitle, attempt?.challengeTitle || attempt?.challengeTitleZh)))
    || msg('Playground 赛题', 'Playground challenge');
  const { finalScore, scoring } = attemptScore(attempt);
  const benchmark = Number.isFinite(topScore) && Number.isFinite(finalScore)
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

export function buildScorecardShareModel({ attempt = {}, topScore, dimensions = [], competitionName, liveMemberships, scoreHistory = [], now } = {}) {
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

  const idPart = attempt.id != null && String(attempt.id).trim() ? `#${sanitizeShareText(String(attempt.id), { maxChars: 24 })}` : '#—';
  const stageTag = isFinal ? msg('最终分', 'Final') : msg('参考分', 'Provisional');
  const attemptTag = `${idPart} · ${stageTag}`;

  const scoreText = Number.isFinite(score) ? formatScore(score) : '—';
  const scoreMaxText = scoreMax !== undefined ? formatScore(scoreMax) : undefined;

  const hasSota = isFinal && Number.isFinite(score) && Number.isFinite(topScore);
  const matchedSota = hasSota && score >= topScore;
  let sotaBadge = null;
  if (hasSota) {
    if (matchedSota) {
      sotaBadge = {
        tone: 'green',
        text: msg('已达当前公开 SOTA', 'Matched public SOTA'),
      };
    } else if (topScore > 0) {
      const pct = formatPercentage(Math.max(0, score) / topScore);
      sotaBadge = {
        tone: 'accent',
        text: msg(`公开榜首 SOTA ${formatScore(topScore)}（达 ${pct}%）`, `Public SOTA ${formatScore(topScore)} (${pct}%)`),
      };
    } else {
      sotaBadge = {
        tone: 'accent',
        text: msg(`公开榜首 SOTA ${formatScore(topScore)}`, `Public SOTA ${formatScore(topScore)}`),
      };
    }
  }

  const scale = Math.max(
    scoreMax || 0,
    hasSota && topScore > 0 ? topScore : 0,
    Number.isFinite(score) && score > 0 ? score : 0,
  );
  const progressRatio = scale > 0 && Number.isFinite(score) ? clamp01(Math.max(0, score) / scale) : null;
  const sotaRatio = hasSota && scale > 0 && topScore >= 0 ? clamp01(topScore / scale) : null;

  const validDims = (Array.isArray(dimensions) ? dimensions : [])
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1]));
  const maxPositiveDim = validDims.reduce((max, [, val]) => (val > max ? val : max), 0);
  const renderedDimensions = validDims.slice(0, MAX_DIMENSIONS).map(([rawLabel, val]) => {
    const localized = metricLabel(rawLabel);
    const label = sanitizeShareText(localized, { maxChars: 48 })
      || sanitizeShareText(rawLabel, { maxChars: 48 })
      || msg('维度', 'Dimension');
    const ratio = normalizeDimensionRatio(val, scoreMax, maxPositiveDim);
    return {
      label,
      score: val,
      scoreText: formatScore(val),
      ratio,
      low: ratio < LOW_DIMENSION_THRESHOLD,
    };
  });

  const dateText = formatBeijingDate(attempt.createdAt, now);
  const footerMeta = `${dateText} · ${msg('仅含公开得分与脱敏维度', 'Public score & redacted metrics')}`;

  return {
    competition,
    attemptTag,
    title,
    isFinal,
    score,
    scoreText,
    scoreMax,
    scoreMaxText,
    hasSota,
    matchedSota,
    topScore: hasSota ? topScore : undefined,
    topScoreText: hasSota ? formatScore(topScore) : undefined,
    sotaBadge,
    progressRatio,
    sotaRatio,
    dimensions: renderedDimensions,
    totalDimensions: validDims.length,
    scoreHistory: Array.isArray(scoreHistory) ? scoreHistory : [],
    dateText,
    footerMeta,
  };
}

function drawPill(ctx, x, y, text, { bg, border, color, font, height = 24, paddingX = 10, maxWidth }) {
  ctx.save();
  ctx.font = font;
  const innerMax = maxWidth ? Math.max(24, maxWidth - paddingX * 2) : Infinity;
  const [label] = wrapLines(ctx, text, innerMax, { maxLines: 1 });
  const textW = measureTextWidth(ctx, label || '');
  const pillW = Math.min(maxWidth || Infinity, Math.ceil(textW + paddingX * 2));
  roundRect(ctx, x, y, pillW, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (label) ctx.fillText(label, x + paddingX, y + height / 2 + 0.5);
  ctx.restore();
  return pillW;
}

export function renderScorecardShareCanvas(data, { theme, dpr = 2, documentRef = globalThis.document, windowRef = globalThis.window } = {}) {
  const palette = getSharePalette(theme, { documentRef, windowRef });
  const model = buildScorecardShareModel(data);

  const { canvas, ctx } = createHiDpiCanvas(POSTER_WIDTH, POSTER_HEIGHT, dpr, documentRef);
  const posterHeight = POSTER_HEIGHT;

  // Measure title lines directly on the poster context (up to 2 wrapped lines).
  ctx.font = `700 22px ${SHARE_FONT_TITLE}`;
  const titleLines = wrapLines(ctx, model.title, CONTENT_WIDTH, { maxLines: 2 });
  const titleLineHeight = 28;
  const titleHeight = Math.max(1, titleLines.length) * titleLineHeight;

  const hasProgress = model.progressRatio !== null;
  const heroCardHeight = hasProgress ? 144 : 112;
  const dimCount = model.dimensions.length;
  const useTwoColumns = dimCount >= 4;
  const dimRows = dimCount > 0 ? (useTwoColumns ? Math.ceil(dimCount / 2) : dimCount) : 0;
  const dimRowStep = useTwoColumns ? 48 : 44;
  const preferredLowerHeight = dimCount > 0
    ? Math.max(108, 48 + Math.max(0, dimRows - 1) * dimRowStep + 26 + 18)
    : 112;

  const topPad = 24;
  const headerHeight = 26;
  const baseGapHeader = 12;
  const baseGapTitle = 14;
  const baseGapHero = 14;
  const bottomPad = 16;
  const usableBottom = posterHeight - FOOTER_HEIGHT - bottomPad;
  const baseContentHeight = topPad + headerHeight + baseGapHeader + titleHeight
    + baseGapTitle + heroCardHeight + baseGapHero + preferredLowerHeight;
  const extraSpace = Math.max(0, usableBottom - baseContentHeight);

  // 1. Background canvas & subtle top accent hairline
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, POSTER_WIDTH, posterHeight);

  // Subtle dot grid texture in background
  ctx.fillStyle = palette.gridDot;
  for (let gx = 16; gx < POSTER_WIDTH; gx += 24) {
    for (let gy = 16; gy < posterHeight - FOOTER_HEIGHT; gy += 24) {
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
  }

  // Crisp top brand hairline
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, POSTER_WIDTH, 3);

  // 2. Header row: competition pill (if known) + #attemptId · Final/Provisional mono tag
  let cursorY = topPad;
  const tagFont = `500 11.5px ${SHARE_FONT_MONO}`;
  ctx.font = tagFont;
  const tagWidth = Math.ceil(measureTextWidth(ctx, model.attemptTag) + 20);

  if (model.competition) {
    const compMaxWidth = Math.max(120, CONTENT_WIDTH - tagWidth - 12);
    drawPill(ctx, PADDING_X, cursorY, model.competition, {
      bg: palette.accentSoft,
      border: palette.accentBorder,
      color: palette.accent,
      font: `600 11.5px ${SHARE_FONT_SANS}`,
      height: headerHeight,
      paddingX: 11,
      maxWidth: compMaxWidth,
    });
    drawPill(ctx, POSTER_WIDTH - PADDING_X - tagWidth, cursorY, model.attemptTag, {
      bg: palette.surface,
      border: palette.border,
      color: palette.muted,
      font: tagFont,
      height: headerHeight,
      paddingX: 10,
      maxWidth: tagWidth,
    });
  } else {
    drawPill(ctx, PADDING_X, cursorY, model.attemptTag, {
      bg: palette.surface,
      border: palette.border,
      color: palette.muted,
      font: tagFont,
      height: headerHeight,
      paddingX: 10,
      maxWidth: CONTENT_WIDTH,
    });
  }

  // 3. Challenge Title (up to 2 wrapped lines)
  cursorY += headerHeight + baseGapHeader;
  ctx.save();
  ctx.font = `700 22px ${SHARE_FONT_TITLE}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  titleLines.forEach((line, index) => {
    ctx.fillText(line, PADDING_X, cursorY + index * titleLineHeight);
  });
  ctx.restore();

  // 4. Hero Score Card
  const extraBeforeHero = Math.min(20, Math.round(extraSpace * 0.25));
  const extraBeforeLower = Math.min(20, Math.round(extraSpace * 0.25));
  cursorY += titleHeight + baseGapTitle + extraBeforeHero;
  const heroX = PADDING_X;
  const heroY = cursorY;
  const heroInnerPad = 20;

  roundRect(ctx, heroX, heroY, CONTENT_WIDTH, heroCardHeight, 14);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Hero top row: label on left, SOTA comparison badge on right
  ctx.save();
  ctx.font = `500 12px ${SHARE_FONT_SANS}`;
  ctx.fillStyle = palette.label;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const heroLabel = model.isFinal ? msg('最终得分', 'Final score') : msg('参考分（非最终分）', 'Reference score (not final)');
  ctx.fillText(heroLabel, heroX + heroInnerPad, heroY + 24);
  ctx.restore();

  if (model.sotaBadge) {
    const badgeColors = model.sotaBadge.tone === 'green'
      ? { bg: palette.greenSoft, border: palette.greenBorder, color: palette.green }
      : { bg: palette.accentSoft, border: palette.accentBorder, color: palette.accent };
    const badgeFont = `600 11.5px ${SHARE_FONT_SANS}`;
    ctx.font = badgeFont;
    const badgeW = Math.min(CONTENT_WIDTH - 170, Math.ceil(measureTextWidth(ctx, model.sotaBadge.text) + 22));
    drawPill(ctx, heroX + CONTENT_WIDTH - heroInnerPad - badgeW, heroY + 12, model.sotaBadge.text, {
      ...badgeColors,
      font: badgeFont,
      height: 24,
      paddingX: 11,
      maxWidth: badgeW,
    });
  }

  // Big Hero Score + / scoreMax
  const scoreBaseY = heroY + 80;
  ctx.save();
  ctx.font = `700 40px ${SHARE_FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(model.scoreText, heroX + heroInnerPad, scoreBaseY);
  const scoreW = measureTextWidth(ctx, model.scoreText);
  if (model.scoreMaxText) {
    ctx.font = `500 19px ${SHARE_FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(`/ ${model.scoreMaxText}`, heroX + heroInnerPad + scoreW + 10, scoreBaseY - 2);
  }
  ctx.restore();

  // Progress bar with SOTA marker tick
  if (hasProgress) {
    const trackX = heroX + heroInnerPad;
    const trackY = heroY + 104;
    const trackW = CONTENT_WIDTH - heroInnerPad * 2;
    const trackH = 9;

    roundRect(ctx, trackX, trackY, trackW, trackH, 4.5);
    ctx.fillStyle = palette.surfaceSubtle;
    ctx.fill();
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const fillW = Math.max(model.progressRatio > 0 ? 6 : 0, Math.round(trackW * model.progressRatio));
    if (fillW > 0) {
      roundRect(ctx, trackX, trackY, Math.min(trackW, fillW), trackH, 4.5);
      ctx.fillStyle = model.matchedSota ? palette.green : palette.accent;
      ctx.fill();
    }

    if (model.sotaRatio !== null) {
      const markerX = trackX + Math.max(2, Math.min(trackW - 2, Math.round(trackW * model.sotaRatio)));
      ctx.save();
      ctx.fillStyle = palette.marker;
      roundRect(ctx, markerX - 1.5, trackY - 3, 3, trackH + 6, 1.5);
      ctx.fill();

      ctx.font = `600 10px ${SHARE_FONT_MONO}`;
      ctx.fillStyle = palette.label;
      ctx.textBaseline = 'top';
      ctx.textAlign = model.sotaRatio > 0.85 ? 'right' : model.sotaRatio < 0.15 ? 'left' : 'center';
      const labelX = model.sotaRatio > 0.85 ? trackX + trackW : model.sotaRatio < 0.15 ? trackX : markerX;
      ctx.fillText(`SOTA ${model.topScoreText}`, labelX, trackY + trackH + 7);
      ctx.restore();
    }
  }

  // 5. Dimension Breakdown Card (1-col for 1-3 dims, crisp 2-col grid for 4-6 dims)
  //    OR Redacted Status Summary Strip (0 dims), always fitting inside exact 4:3 bounds.
  cursorY += heroCardHeight + baseGapHero + extraBeforeLower;
  const lowerX = PADDING_X;
  const lowerY = cursorY;
  const lowerCardHeight = Math.min(usableBottom - lowerY, preferredLowerHeight + Math.min(24, Math.round(extraSpace * 0.25)));

  roundRect(ctx, lowerX, lowerY, CONTENT_WIDTH, lowerCardHeight, 14);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (dimCount > 0) {
    ctx.save();
    ctx.font = `600 12.5px ${SHARE_FONT_SANS}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg('分维度评分', 'Score dimensions'), lowerX + heroInnerPad, lowerY + 23);

    if (model.totalDimensions > dimCount) {
      ctx.font = `400 11px ${SHARE_FONT_SANS}`;
      ctx.fillStyle = palette.label;
      ctx.textAlign = 'right';
      ctx.fillText(
        msg(`展示前 ${dimCount} / ${model.totalDimensions} 项`, `Showing ${dimCount} of ${model.totalDimensions}`),
        lowerX + CONTENT_WIDTH - heroInnerPad,
        lowerY + 23,
      );
    }
    ctx.restore();

    const innerW = CONTENT_WIDTH - heroInnerPad * 2;
    const cols = useTwoColumns ? 2 : 1;
    const colGap = 24;
    const cellW = cols === 2 ? Math.floor((innerW - colGap) / 2) : innerW;
    const startY = lowerY + 48;

    model.dimensions.forEach((dim, index) => {
      const col = cols === 2 ? index % 2 : 0;
      const row = cols === 2 ? Math.floor(index / 2) : index;
      const cellX = lowerX + heroInnerPad + col * (cellW + colGap);
      const cellY = startY + row * dimRowStep;

      ctx.save();
      ctx.font = `600 12px ${SHARE_FONT_MONO}`;
      const valW = measureTextWidth(ctx, dim.scoreText);
      const labelMaxW = Math.max(72, cellW - valW - 12);

      ctx.font = `500 12px ${SHARE_FONT_SANS}`;
      const [labelLine] = wrapLines(ctx, dim.label, labelMaxW, { maxLines: 1 });
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (labelLine) ctx.fillText(labelLine, cellX, cellY + 7);

      ctx.font = `600 12px ${SHARE_FONT_MONO}`;
      ctx.fillStyle = dim.low ? palette.amber : palette.muted;
      ctx.textAlign = 'right';
      ctx.fillText(dim.scoreText, cellX + cellW, cellY + 7);
      ctx.restore();

      const barY = cellY + 19;
      const barH = 6;
      roundRect(ctx, cellX, barY, cellW, barH, 3);
      ctx.fillStyle = palette.surfaceSubtle;
      ctx.fill();

      const dimFillW = dim.ratio > 0 ? Math.max(5, Math.round(cellW * dim.ratio)) : 0;
      if (dimFillW > 0) {
        roundRect(ctx, cellX, barY, Math.min(cellW, dimFillW), barH, 3);
        ctx.fillStyle = dim.low ? palette.amber : palette.accent;
        ctx.fill();
      }
    });
  } else {
    // Clean redacted status summary strip when no dimensions exist
    ctx.save();
    const stripTitle = model.isFinal
      ? msg('已确认最终评测结果', 'Verified final evaluation result')
      : msg('当前评测快照', 'Current evaluation snapshot');
    ctx.font = `600 13px ${SHARE_FONT_SANS}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(stripTitle, lowerX + heroInnerPad, lowerY + 22);

    const summaryNote = msg(
      '本提交未包含公开分维度明细，分享图已自动隐藏本地路径、账号信息与私有日志。',
      'No public dimension breakdown was returned. Local paths, account details, and private logs are omitted.',
    );
    ctx.font = `400 12px ${SHARE_FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    const noteLines = wrapLines(ctx, summaryNote, CONTENT_WIDTH - heroInnerPad * 2, { maxLines: 2 });
    noteLines.forEach((line, index) => {
      ctx.fillText(line, lowerX + heroInnerPad, lowerY + 48 + index * 19);
    });
    ctx.restore();
  }

  // 6. Restrained Brand Footer
  drawBrandFooter(ctx, POSTER_WIDTH, posterHeight, palette, model.footerMeta, {
    footerHeight: FOOTER_HEIGHT,
    paddingX: PADDING_X,
  });

  return { canvas, width: POSTER_WIDTH, height: posterHeight, dpr, palette, model };
}
