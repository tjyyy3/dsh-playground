import {
  buildOptimizationPayload as buildCorePayload,
  buildOptimizationPrompt as buildCorePrompt,
  compactNumber,
  extractScoreDiagnosis as extractCoreDiagnosis,
  redactOptimizationText,
} from '../../../lib/score-optimization.js';
import { formatAttemptScore } from '../../../lib/task/evidence.js';
import { metricLabel } from '../shared/locale.js';
import { currentLanguage, msg } from '../shared/preferences.js';

export { compactNumber, redactOptimizationText };

export function extractScoreDiagnosis(input = {}) {
  const language = input.language ?? currentLanguage();
  return extractCoreDiagnosis({
    formatDimensionLabel: (label) => metricLabel(label),
    ...input,
    language,
  });
}

export function buildOptimizationPayload(diagnosisOrInput, options = {}) {
  const language = options.language ?? currentLanguage();
  const diagnosis = diagnosisOrInput?.__scoreDiagnosis
    ? diagnosisOrInput
    : extractScoreDiagnosis({ ...(diagnosisOrInput || {}), language });
  return buildCorePayload(diagnosis, { language });
}

export function buildOptimizationPrompt(diagnosisOrInput, options = {}) {
  const language = options.language ?? currentLanguage();
  const diagnosis = diagnosisOrInput?.__scoreDiagnosis
    ? diagnosisOrInput
    : extractScoreDiagnosis({ ...(diagnosisOrInput || {}), language });
  return buildCorePrompt(diagnosis, { language });
}

function formatCompactDimension(dim) {
  const scoreStr = formatAttemptScore(compactNumber(dim.score, 2));
  if (dim.max !== undefined) {
    const maxStr = formatAttemptScore(compactNumber(dim.max, 2));
    const lossStr = formatAttemptScore(compactNumber(dim.loss ?? Math.max(0, dim.max - dim.score), 2));
    return `${dim.label} ${scoreStr}/${maxStr} (-${lossStr})`;
  }
  if (dim.pct !== undefined) {
    return `${dim.label} ${scoreStr} (${dim.pct}%)`;
  }
  return `${dim.label} ${scoreStr}`;
}

/**
 * Format up to 3 compact summary lines for the Scorecard optimization card.
 */
export function formatScoreGapSummary(diagnosis) {
  if (!diagnosis || !Number.isFinite(diagnosis.score)) return [];
  const lines = [];
  const scoreStr = formatAttemptScore(compactNumber(diagnosis.score, 2), diagnosis.scoreMax);

  if (Number.isFinite(diagnosis.sotaScore)) {
    const sotaStr = formatAttemptScore(compactNumber(diagnosis.sotaScore, 2));
    if (diagnosis.matchedSota) {
      lines.push({
        kind: 'score',
        text: msg(
          `当前 ${scoreStr} · 已达/超越当前公开 SOTA（${sotaStr}）`,
          `Score ${scoreStr} · Matched or exceeded public SOTA (${sotaStr})`,
        ),
      });
    } else {
      const gapStr = formatAttemptScore(compactNumber(diagnosis.sotaGap, 2));
      const pctText = diagnosis.sotaPct !== undefined
        ? msg(`，达成 ${diagnosis.sotaPct}%`, `, ${diagnosis.sotaPct}%`)
        : '';
      lines.push({
        kind: 'score',
        text: msg(
          `当前 ${scoreStr} · 公开 SOTA ${sotaStr}（差 ${gapStr}${pctText}）`,
          `Score ${scoreStr} · Public SOTA ${sotaStr} (${gapStr} behind${pctText})`,
        ),
      });
    }
  } else {
    lines.push({
      kind: 'score',
      text: msg(
        `当前得分 ${scoreStr} · 公开 SOTA 暂不可用`,
        `Current score ${scoreStr} · Public SOTA unavailable`,
      ),
    });
  }

  if (diagnosis.weakDimensions?.length) {
    const joined = diagnosis.weakDimensions.map(formatCompactDimension).join(msg('、', ', '));
    lines.push({
      kind: 'dimensions',
      text: msg(`失分维度：${joined}`, `Weak dimensions: ${joined}`),
    });
  }

  if (diagnosis.zeroReason) {
    lines.push({
      kind: 'zero',
      text: msg(`零分原因：${diagnosis.zeroReason}`, `Zero-score reason: ${diagnosis.zeroReason}`),
    });
  } else if (diagnosis.nonScoredSubtype) {
    lines.push({
      kind: 'zero',
      text: msg(`未计分子类型：${diagnosis.nonScoredSubtype}`, `Non-scored subtype: ${diagnosis.nonScoredSubtype}`),
    });
  }

  if (lines.length < 3 && diagnosis.unachievedMilestones?.length) {
    const joined = diagnosis.unachievedMilestones.slice(0, 2).join(msg('；', '; '));
    lines.push({
      kind: 'milestones',
      text: msg(`未达成里程碑：${joined}`, `Unachieved milestones: ${joined}`),
    });
  }

  if (lines.length < 3 && diagnosis.rubricHighlights?.length) {
    lines.push({
      kind: 'rubric',
      text: msg(`评分要点：${diagnosis.rubricHighlights[0]}`, `Rubric note: ${diagnosis.rubricHighlights[0]}`),
    });
  }

  return lines.slice(0, 3);
}
