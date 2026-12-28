import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { compactScore, ScoreChart } from '../shared/score-chart.js';
import { formatAttemptScore } from '../../../lib/task/evidence.js';

function statValue(score, scoreMax) {
  return h('span', null,
    h('strong', null, compactScore(score)),
    scoreMax && score <= scoreMax ? h('small', null, ' / ', scoreMax) : null);
}

function buildLaneCards(lane, { partial, sota, onSelect }) {
  const { points, first, best, latest, scoreMax } = lane;
  const hasSota = Number.isFinite(sota);
  const sameBestLatest = String(best.id) === String(latest.id);
  const sameFirstBest = String(first.id) === String(best.id);

  // Card 1: Personal best (always primary).
  const cards = [{
    key: 'best',
    label: partial ? msg('已加载最佳', 'Best shown') : msg('历史最佳', 'Personal best'),
    value: statValue(best.score, scoreMax),
    sub: `#${best.id} ↗`,
    subClass: 'pg-trail-id',
    title: formatAttemptScore(best.score, scoreMax),
    onClick: () => onSelect(best.row),
  }];

  // Card 2: Public SOTA + gap/reach when available; otherwise First score.
  if (hasSota) {
    const gapRaw = Number((sota - best.score).toPrecision(12));
    const matched = best.score >= sota;
    const pct = sota > 0 ? Math.min(999, (best.score / sota) * 100) : null;
    const sub = matched
      ? msg('已追平或领先公开榜首', 'Matched or exceeded public SOTA')
      : pct !== null
        ? msg(`距榜首差 ${compactScore(gapRaw, 2)} · 达成 ${pct.toFixed(1)}%`, `${compactScore(gapRaw, 2)} behind · ${pct.toFixed(1)}%`)
        : msg(`距榜首差 ${compactScore(gapRaw, 2)}`, `${compactScore(gapRaw, 2)} behind top`);
    cards.push({
      key: 'sota',
      label: msg('公开 SOTA', 'Public SOTA'),
      value: statValue(sota, scoreMax),
      sub,
      subClass: matched ? 'pg-trail-sota-matched' : 'pg-trail-sota-gap',
      title: formatAttemptScore(sota, scoreMax),
    });
  } else {
    cards.push({
      key: 'first',
      label: partial ? msg('最早可见', 'Earliest shown') : msg('首次得分', 'First score'),
      value: statValue(first.score, scoreMax),
      sub: `#${first.id} ↗`,
      subClass: 'pg-trail-id',
      title: formatAttemptScore(first.score, scoreMax),
      onClick: () => onSelect(first.row),
    });
  }

  // Card 3: Latest score when distinct from best; otherwise Climb delta from first; otherwise single-score count.
  if (!sameBestLatest) {
    cards.push({
      key: 'latest',
      label: msg('最近得分', 'Latest score'),
      value: statValue(latest.score, scoreMax),
      sub: `#${latest.id} ↗`,
      subClass: 'pg-trail-id',
      title: formatAttemptScore(latest.score, scoreMax),
      onClick: () => onSelect(latest.row),
    });
  } else if (!sameFirstBest) {
    const gain = Number((best.score - first.score).toPrecision(12));
    const signed = `${gain >= 0 ? '+' : ''}${compactScore(gain, 2)}`;
    cards.push({
      key: 'gain',
      label: partial ? msg('较最早可见提升', 'Gain since earliest shown') : msg('较首次提升', 'Gain since first'),
      value: h('span', null, h('strong', { className: gain > 0 ? 'pg-trail-gain' : undefined }, signed)),
      sub: partial
        ? msg(`最早 ${compactScore(first.score)} · #${first.id} ↗`, `Earliest ${compactScore(first.score)} · #${first.id} ↗`)
        : msg(`首次 ${compactScore(first.score)} · #${first.id} ↗`, `First ${compactScore(first.score)} · #${first.id} ↗`),
      subClass: 'pg-trail-id',
      title: formatAttemptScore(first.score, scoreMax),
      onClick: () => onSelect(first.row),
    });
  } else {
    cards.push({
      key: 'count',
      label: msg('有效评分', 'Scored submissions'),
      value: h('span', null, h('strong', null, points.length), h('small', null, ' ', msg('次', 'scored'))),
      sub: `#${best.id}`,
      subClass: 'pg-trail-meta',
    });
  }

  return cards;
}

function Lane({ lane, selectedId, onSelect, partial, sota }) {
  const { points, scoreMax } = lane;
  const cards = buildLaneCards(lane, { partial, sota, onSelect });
  return h('section', { className: 'pg-trail-lane' },
    h('div', { className: 'pg-trail-stats' }, ...cards.map((card) => (
      card.onClick
        ? h('button', { key: card.key, type: 'button', onClick: card.onClick, title: card.title, 'data-stat': card.key },
          h('small', null, card.label),
          card.value,
          h('span', { className: card.subClass }, card.sub))
        : h('div', { key: card.key, className: 'pg-trail-stat-static', title: card.title, 'data-stat': card.key },
          h('small', null, card.label),
          card.value,
          h('span', { className: card.subClass }, card.sub))
    ))),
    h('div', { className: 'pg-trail-caption' },
      h('h3', null, msg('评分走势', 'Score trail'), ' · ', scoreMax ? msg(`满分 ${scoreMax}`, `Max ${scoreMax}`) : msg('分制未知', 'Unknown scale')),
      h('small', null, msg('按提交先后', 'Submission order')),
      h('small', { className: 'pg-trail-actual' }, msg('实际得分', 'Score')),
      points.length > 1 ? h('small', { className: 'pg-trail-key' }, msg('个人最佳', 'Personal best')) : null,
      Number.isFinite(sota) ? h('small', { className: 'pg-trail-sota' }, 'SOTA ', compactScore(sota)) : null),
    h(ScoreChart, { lane, selectedId, onSelect, sota }));
}

export function ScoreTrail({ trail, selectedId, onSelect, partial, sota }) {
  return h('div', { className: 'pg-trail' },
    trail.undated ? h('p', { className: 'pg-note' },
      msg(`${trail.undated} 条记录缺少时间，未计入走势。`, `${trail.undated} undated submissions excluded from the chart.`)) : null,
    trail.lanes.length ? trail.lanes.map((lane) => h(Lane, { key: lane.key, lane, sota: trail.lanes.length === 1 ? sota : undefined, selectedId, onSelect, partial }))
      : h('p', { className: 'pg-note' }, msg('暂无带时间的最终成绩。', 'No dated final scores yet.')));
}
