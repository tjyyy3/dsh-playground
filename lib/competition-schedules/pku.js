import { PKU_UNIT_SLUG } from '../competitions.js';
import { zonedTimestamp } from '../timestamp.js';
import { freezePeriod, groupChallenges, periodGroups, readGroupRows } from './period-groups.js';
import { arrayElements, fieldsOf, recordTable } from './static-bundle.js';

export function pkuPeriods(bundle) {
  const { resolve, stringValue, challengeId } = bundle;
  const trackRows = recordTable(bundle, ['key', 'name', 'desc']);
  const unitRows = recordTable(bundle, ['id', 'track', 'name', 'startAt', 'endAt', 'challenges']);
  function name(node) {
    const names = fieldsOf(resolve(node));
    return { zh: stringValue(names.get('zh'))?.trim(), en: stringValue(names.get('en'))?.trim() };
  }
  const tracks = new Map();

  for (const row of trackRows) {
    const fields = fieldsOf(resolve(row));
    const key = stringValue(fields.get('key'));
    const label = name(fields.get('name'));
    if (!key?.trim() || tracks.has(key) || !label.zh) throw new Error('Invalid PKU track metadata');
    tracks.set(key, label);
  }

  const slugs = new Set();
  return Object.freeze(unitRows.map((row) => {
    const fields = fieldsOf(resolve(row));
    const slug = stringValue(fields.get('id'));
    const track = tracks.get(stringValue(fields.get('track')));
    const round = name(fields.get('name'));
    const startAt = stringValue(fields.get('startAt'));
    const endAt = stringValue(fields.get('endAt'));
    if (!slug || !PKU_UNIT_SLUG.test(slug) || slugs.has(slug) || !track || !round.zh ||
        !zonedTimestamp.test(startAt) || !zonedTimestamp.test(endAt) || !(Date.parse(startAt) < Date.parse(endAt))) {
      throw new Error('Invalid PKU unit metadata');
    }
    slugs.add(slug);
    const challenges = arrayElements(resolve(fields.get('challenges'))).map((challenge) => {
      const challengeFields = fieldsOf(resolve(challenge));
      return { id: challengeId(challengeFields.get('id')), group: stringValue(challengeFields.get('group')) };
    });
    // A unit's own groups, each with its challenges whose `group` names it.
    const groups = groupChallenges(readGroupRows(bundle, () => arrayElements(resolve(fields.get('groups')))), challenges);
    return freezePeriod({ slug, labelZh: `${track.zh} · ${round.zh}`,
      ...(track.en || round.en ? { labelEn: `${track.en || track.zh} · ${round.en || round.zh}` } : {}), startAt, endAt,
      challengeIds: challenges.map((challenge) => challenge.id), ...periodGroups(groups) });
  }));
}
