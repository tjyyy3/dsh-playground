import { GROUP_KEY } from '../competitions.js';
import { fieldsOf, propertyName } from './static-bundle.js';

// A period as the Host keeps it: frozen, with each id once in first-seen order in the period and in each group.
// One id can still sit in two groups.
export function freezePeriod(period) {
  const unique = (ids) => Object.freeze([...new Set(ids)]);
  return Object.freeze({ ...period, challengeIds: unique(period.challengeIds),
    ...(period.groups && { groups: Object.freeze(period.groups.map((group) => Object.freeze({ ...group, challengeIds: unique(group.challengeIds) }))) }) });
}

// Groups are chosen by key on the wire, so a period keeps its groups only when every key is a distinct
// GROUP_KEY. Otherwise the period is listed ungrouped.
export function periodGroups(groups) {
  const keys = groups.map((group) => group.key);
  const valid = groups.length && new Set(keys).size === keys.length && keys.every((key) => typeof key === 'string' && GROUP_KEY.test(key));
  return valid ? { groups } : {};
}

// Official group rows in their order. Each language is optional, independently of the other.
export function readGroupRows({ resolve, stringValue }, findRows) {
  try {
    return findRows().map((row) => {
      const fields = fieldsOf(resolve(row));
      const title = resolve(fields.get('title'));
      const label = (language) => stringValue(title?.properties?.find((item) => propertyName(item) === language)?.value)?.trim();
      return { key: stringValue(fields.get('key')), labelZh: label('zh'), labelEn: label('en') };
    });
  } catch {
    return [];
  }
}

export function groupChallenges(rows, challenges) {
  return rows.map(({ key, labelZh, labelEn }) => ({ key, ...(labelZh && { labelZh }), ...(labelEn && { labelEn }),
    challengeIds: challenges.filter((challenge) => challenge.group === key).map((challenge) => challenge.id) }));
}
