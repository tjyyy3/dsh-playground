import { BOHR_PERIOD_SLUG } from '../competitions.js';
import { zonedTimestamp } from '../timestamp.js';
import { freezePeriod, periodGroups } from './period-groups.js';
import { arrayElements, callReceiver, fieldsOf, identifier, memberObject, propertyName, unfreeze } from './static-bundle.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CANONICAL_CHALLENGE_ROOT = 'https://play.bohrium.com/challenge/';

function firstArrowParameter(node) {
  if (node?.type === 'ArrowFunctionExpression' && !node.async && node.params[0]?.type === 'Identifier') {
    return node.params[0].name;
  }
}

function bohrPeriodArray(initializer) {
  const map = unfreeze(initializer);
  const array = callReceiver(map, 'map');
  if (map === initializer || array?.type !== 'ArrayExpression') return undefined;

  const [project] = map.arguments;
  const period = firstArrowParameter(project);
  if (!period) return undefined;
  const record = unfreeze(project.body);
  if (record?.type !== 'ObjectExpression' || record.properties.length !== 2) return undefined;
  const [spread, ids] = record.properties;
  if (spread.type !== 'SpreadElement' || !identifier(spread.argument, period) ||
      propertyName(ids) !== 'challengeIds') return undefined;

  const filter = unfreeze(ids.value);
  const slotsMap = callReceiver(filter, 'filter');
  const slots = memberObject(callReceiver(slotsMap, 'map'), 'slots');
  if (!identifier(slots, period) || !identifier(filter.arguments[0], 'Boolean')) return undefined;
  const [selectId] = slotsMap.arguments;
  const slot = firstArrowParameter(selectId);
  if (slot && identifier(memberObject(selectId.body, 'challengeId'), slot)) return array;
}

// Only read the weekly contest's own bilingual landing-page copy. A period's
// prize pool is indexed by its copy key; prizes for a different week do not apply.
function bohrNoticeCopy({ initializers, resolve, stringValue }) {
  const messages = { zh: [], en: [] };
  function field(node, key) {
    return resolve(node?.properties?.find((p) => (propertyName(p) ?? String(p.key?.value)) === key)?.value);
  }
  function visit(node, language) {
    const record = unfreeze(node);
    if (record?.type !== 'ObjectExpression') return;
    if (field(record, 'chatCardCompute') && field(record, 'themeTitle') && field(record, 'periods')) {
      const lang = language === 'en' ? 'en' : /\p{Script=Han}/u.test(stringValue(field(record, 'chatCardCompute'))) ? 'zh' : undefined;
      if (lang) messages[lang].push(record);
      return;
    }
    for (const p of record.properties) visit(p.value, propertyName(p));
  }
  initializers.forEach((node) => visit(node));
  return (slug, copy) => {
    const notice = {};
    for (const [lang, records] of Object.entries(messages)) {
      if (records.length !== 1) continue;
      const [record] = records;
      const suffix = lang === 'zh' ? 'Zh' : '';
      const period = field(field(record, 'periods'), slug);
      const summary = stringValue(field(period, 'intro')) || stringValue(field(period, 'theme'));
      const resources = stringValue(field(record, 'chatCardCompute'));
      const reward = stringValue(field(copy ? field(record, copy) : record, 'rewardPool'));
      if (summary) notice['summary' + suffix] = summary;
      if (resources) notice['resources' + suffix] = resources;
      if (reward) notice['reward' + suffix] = reward;
    }
    return Object.keys(notice).length ? { notice } : {};
  };
}

export function bohrProductPeriods({ initializers, functions, resolve, literalValue, stringValue, challengeId }, pageUrl) {
  const arrays = initializers.map(bohrPeriodArray).filter(Boolean);
  if (arrays.length !== 1 || !arrays[0].elements.length) throw new Error('Expected one nonempty period table');
  const noticeCopy = bohrNoticeCopy({ initializers, resolve, stringValue });

  function slotId(node) {
    const value = literalValue(node);
    if (!node || value === null || value === '') return undefined;
    return challengeId(node);
  }
  function slotIds(node) {
    const slots = resolve(node);
    if (slots?.type === 'ArrayExpression') {
      return slots.elements.map((slot) => slotId(fieldsOf(resolve(slot)).get('challengeId'))).filter(Boolean);
    }
    const source = callReceiver(slots, 'map');
    if (!source) throw new Error('Expected static slots');
    const [project] = slots.arguments;
    const id = firstArrowParameter(project);
    if (!id || !identifier(fieldsOf(unfreeze(project.body)).get('challengeId'), id)) {
      throw new Error('Unexpected slot projection');
    }
    return arrayElements(resolve(source)).map(slotId).filter(Boolean);
  }
  // The page text has one table per language, each holding `<copy>: {tracks: {<group key>: name}}`. The Chinese
  // labels are recognized by their Han text. Only an explicitly keyed English table supplies English labels.
  // Ambiguity or absence in one language leaves the other language available.
  const trackNamesByCopy = new Map();
  function trackNames(copy) {
    if (!copy) return {};
    if (trackNamesByCopy.has(copy)) return trackNamesByCopy.get(copy);
    const chinese = [];
    const english = [];
    const visit = (node, language) => {
      const value = unfreeze(node);
      if (value?.type === 'ArrayExpression') value.elements.forEach((item) => visit(item, language));
      if (value?.type !== 'ObjectExpression') return;
      for (const property of value.properties) {
        if (propertyName(property) === copy) {
          const tracks = resolve(resolve(property.value)?.properties?.find((item) => propertyName(item) === 'tracks')?.value);
          const names = tracks?.type === 'ObjectExpression' ? tracks.properties.map((item) => [propertyName(item), stringValue(item.value)?.trim()])
            .filter(([key, name]) => key !== undefined && name) : [];
          if (language === 'en') english.push(new Map(names));
          else if (names.some(([, name]) => /\p{Script=Han}/u.test(name))) chinese.push(new Map(names));
        }
        visit(property.value, propertyName(property));
      }
    };
    initializers.forEach((item) => visit(item));
    const names = { zh: chinese.length === 1 ? chinese[0] : undefined, en: english.length === 1 ? english[0] : undefined };
    trackNamesByCopy.set(copy, names);
    return names;
  }
  // The website's own grouping: its groups, then the shared bonus challenge as the group `bonus`.
  function officialGroups(groups, bonusId, copy) {
    const rows = resolve(groups);
    const official = rows?.type === 'ArrayExpression' ? rows.elements.map((group) => {
      const groupFields = fieldsOf(resolve(group));
      return { key: stringValue(groupFields.get('key')), challengeIds: arrayElements(resolve(groupFields.get('challengeIds'))).map(challengeId) };
    }) : linkedGroups(rows);
    if (bonusId && literalValue(bonusId) !== null) official.push({ key: 'bonus', challengeIds: [challengeId(bonusId)] });
    const names = trackNames(copy);
    return official.map((group) => {
      const labelZh = names.zh?.get(group.key);
      const labelEn = names.en?.get(group.key);
      return { ...group, ...(labelZh && { labelZh }), ...(labelEn && { labelEn }) };
    });
  }

  // The monthly edition projects {key, links} rows to the same {key, challengeIds} shape.
  function linkedGroups(groups) {
    const source = callReceiver(groups, 'map');
    if (!source) throw new Error('Expected static groups or a link projection');
    const [project] = groups.arguments;
    const [row] = project.params ?? [];
    if (project.type !== 'ArrowFunctionExpression' || project.async || project.params.length !== 1 ||
        row?.type !== 'ObjectPattern' || row.properties.length !== 2) throw new Error('Unexpected group link projection');
    const binding = (key) => row.properties.find((property) => propertyName(property) === key)?.value;
    const fields = fieldsOf(unfreeze(project.body));
    const ids = unfreeze(fields.get('challengeIds'));
    const links = callReceiver(ids, 'map');
    if (fields.size !== 2 || !identifier(fields.get('key'), binding('key')?.name) ||
        !identifier(links, binding('links')?.name) || ids.arguments[0].type !== 'Identifier') {
      throw new Error('Unexpected group link projection');
    }

    const selectId = functions.get(ids.arguments[0].name);
    const [result] = selectId?.body.body ?? [];
    const match = result?.argument;
    const pattern = match?.object?.arguments?.[0]?.regex;
    if (!selectId || selectId.async || selectId.generator || selectId.params.length !== 1 ||
        selectId.params[0].type !== 'Identifier' || selectId.body.body.length !== 1 || result?.type !== 'ReturnStatement' ||
        match?.type !== 'MemberExpression' || !match.computed || match.optional || match.property.value !== 1 ||
        !identifier(callReceiver(match.object, 'match'), selectId.params[0].name) ||
        pattern?.pattern !== /\/challenge\/([^/]+)/.source || pattern.flags !== '') {
      throw new Error('Unexpected challenge link projection');
    }

    const challengeRoots = [new URL('challenge/', pageUrl).href];
    if (LOOPBACK_HOSTS.has(pageUrl.hostname)) challengeRoots.push(CANONICAL_CHALLENGE_ROOT);
    return arrayElements(resolve(source)).map((group) => {
      const groupFields = fieldsOf(resolve(group));
      const challengeIds = arrayElements(resolve(groupFields.get('links'))).map((node) => {
        const link = stringValue(node);
        const root = challengeRoots.find((prefix) => link?.startsWith(prefix));
        const path = root ? link.slice(root.length) : '';
        const id = path.endsWith('/guide') ? path.slice(0, -6) : path;
        if (!id || id === '.' || id === '..' || encodeURIComponent(id) !== id) throw new Error('Invalid challenge link');
        return id;
      });
      return { key: stringValue(groupFields.get('key')), challengeIds };
    });
  }

  const slugs = new Set();
  return Object.freeze(arrays[0].elements.map((node) => {
    const fields = fieldsOf(resolve(node));
    const slug = stringValue(fields.get('slug'));
    const labelZh = stringValue(fields.get('labelZh'));
    const startAt = stringValue(fields.get('startAt'));
    const endAt = stringValue(fields.get('endAt'));
    if (!BOHR_PERIOD_SLUG.test(slug) || slugs.has(slug) || !labelZh?.trim() ||
        !zonedTimestamp.test(startAt) || !zonedTimestamp.test(endAt) || !(Date.parse(startAt) < Date.parse(endAt))) {
      throw new Error('Invalid period metadata');
    }
    slugs.add(slug);
    const layout = stringValue(fields.get('layout'));
    let challengeIds;
    let groups = [];
    if (layout === 'trackGroups') {
      const slots = resolve(fields.get('slots'));
      const groupsNode = fields.get('groups');
      const bonus = fields.get('bonusId');
      const copy = stringValue(fields.get('copy'));
      if (slots?.type === 'ArrayExpression') {
        // Written-out slots decide the period's challenges. Its groups keep the website's order and only the ids
        // that the slots list; a grouping that cannot be read leaves the period ungrouped.
        challengeIds = slotIds(slots);
        try {
          groups = officialGroups(groupsNode, bonus, copy)
            .map((group) => ({ ...group, challengeIds: group.challengeIds.filter((id) => challengeIds.includes(id)) }));
        } catch {}
      } else {
        if (slots?.type !== 'CallExpression' || slots.optional || slots.callee.type !== 'Identifier' ||
            slots.arguments.length !== (bonus ? 2 : 1) || resolve(slots.arguments[0]) !== resolve(groupsNode) ||
            (bonus && literalValue(slots.arguments[1]) !== literalValue(bonus))) {
          throw new Error('Unexpected grouped slot projection');
        }
        groups = officialGroups(groupsNode, bonus, copy);
        challengeIds = groups.flatMap((group) => group.challengeIds);
      }
    } else if (layout === 'tracks' || layout === 'challenges') {
      challengeIds = slotIds(fields.get('slots'));
    } else {
      throw new Error('Unknown period layout');
    }
    return freezePeriod({ slug, labelZh, startAt, endAt, challengeIds, ...periodGroups(groups),
      ...noticeCopy(slug, stringValue(fields.get('copy'))) });
  }));
}
