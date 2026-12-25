import { msg } from '../shared/preferences.js';

export function nebulaDisplayName(nebula) {
  if (!nebula) return '';
  if (nebula.labelPair) return msg(...nebula.labelPair);
  return msg(nebula.nameZh || nebula.nameEn, nebula.nameEn || nebula.nameZh) || nebula.id;
}

export function challengeDisplayTitle(challenge) {
  return msg(challenge?.titleZh || challenge?.title, challenge?.title || challenge?.titleZh) || challenge?.id || '';
}

export function starSearchText(star, extra = []) {
  const ch = star.group.challenge;
  return [
    ch.title, ch.titleZh, ch.id, ch.discipline, ...(ch.tags ?? []),
    ...(star.subClusterLabelPair ?? []), ...(star.trackLabelPair ?? []), ...extra,
  ].filter(Boolean).join(' ').toLowerCase();
}

export function formatScore(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const num = Number(value);
  if (num === 0) return '0';
  const abs = Math.abs(num);
  const effectiveDigits = abs < 1 ? Math.max(digits, 2) : digits;
  const threshold = effectiveDigits > 0 ? 10 ** -effectiveDigits : 1;
  if (abs < Math.max(0.01, threshold)) {
    return String(Number(num.toPrecision(3)));
  }
  const fixed = num.toFixed(effectiveDigits);
  return effectiveDigits > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
}
