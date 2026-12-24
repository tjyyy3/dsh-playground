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
  const fixed = Number(value).toFixed(digits);
  return digits > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
}
