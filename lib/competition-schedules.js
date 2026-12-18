import { parse } from 'acorn';
import { validZonedTimestamp, zonedTimestamp } from './timestamp.js';
import { BOHR_PERIOD_SLUG, BOHR_PRODUCT_ID, GROUP_KEY, NUMBERED_PERIOD_SLUG, PKU_ID, PKU_UNIT_SLUG, SCIENTIFIC_FACILITIES_ID } from './competitions.js';
import { publicPageUrl } from './links.js';
import { ANON_SCOPE, createReadCache } from './read-cache.js';

function moduleUrl(html, pageUrl) {
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|title|textarea|template)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const attributes = /\s+([^\s=/"'<>`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/gy;
  let entry;
  for (const [, tag, attrs] of html.matchAll(tags)) {
    if (tag?.toLowerCase() !== 'script') continue;
    const values = new Map();
    let attributeEnd = 0;
    for (const [attribute, key, doubleQuoted, singleQuoted, bare] of attrs.matchAll(attributes)) {
      attributeEnd += attribute.length;
      const name = key.toLowerCase();
      if (name !== 'src' && name !== 'type') continue;
      if (values.has(name)) throw new Error('Ambiguous module attributes');
      values.set(name, (doubleQuoted ?? singleQuoted ?? bare ?? '').trim());
    }
    const remainder = attrs.slice(attributeEnd).trim();
    if (remainder && remainder !== '/') continue;
    const src = values.get('src');
    if (values.get('type')?.toLowerCase() !== 'module' || !src) continue;
    const url = URL.parse(src, pageUrl);
    if (!url || !/^https?:$/.test(url.protocol) || url.origin !== pageUrl.origin ||
        url.username || url.password || !/\.m?js$/i.test(url.pathname)) continue;
    if (entry) throw new Error('Multiple same-origin entry modules');
    url.hash = '';
    entry = url;
  }
  if (!entry) throw new Error('No same-origin entry module');
  return entry;
}

function identifier(node, name) {
  return node?.type === 'Identifier' && node.name === name;
}

function memberObject(node, name) {
  if (node?.type === 'MemberExpression' && !node.computed && !node.optional && identifier(node.property, name)) {
    return node.object;
  }
}

function callReceiver(node, name) {
  if (node?.type === 'CallExpression' && !node.optional && node.arguments.length === 1) {
    return memberObject(node.callee, name);
  }
}

function unfreeze(node) {
  return identifier(callReceiver(node, 'freeze'), 'Object') ? node.arguments[0] : node;
}

function firstArrowParameter(node) {
  if (node?.type === 'ArrowFunctionExpression' && !node.async && node.params[0]?.type === 'Identifier') {
    return node.params[0].name;
  }
}

function propertyName(node) {
  if (node?.type !== 'Property' || node.computed || node.method || node.kind !== 'init') return undefined;
  if (node.key.type === 'Identifier') return node.key.name;
  if (typeof node.key.value === 'string') return node.key.value;
}

function fieldsOf(node) {
  if (node?.type !== 'ObjectExpression') throw new Error('Expected a static record');
  const fields = new Map();
  for (const property of node.properties) {
    const key = propertyName(property);
    if (key === undefined || fields.has(key)) throw new Error('Ambiguous record property');
    fields.set(key, property.value);
  }
  return fields;
}

function arrayElements(node) {
  if (node?.type !== 'ArrayExpression') throw new Error('Expected a static array');
  return node.elements;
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

function parseStaticBundle(bundle) {
  const bindings = new Map();
  const functions = new Map();
  for (const statement of parse(bundle, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type === 'FunctionDeclaration' && declaration.id) functions.set(declaration.id.name, declaration);
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const { id, init } of declaration.declarations) {
      if (id.type === 'Identifier') bindings.set(id.name, init);
    }
  }
  const resolve = (node) => unfreeze(node?.type === 'Identifier' ? bindings.get(node.name) : node);
  function literalValue(node) {
    const value = resolve(node);
    if (value?.type === 'Literal') return value.value;
  }
  function stringValue(node) {
    const value = literalValue(node);
    if (typeof value === 'string') return value;
  }
  function challengeId(node) {
    const id = stringValue(node);
    if (!id || id === '.' || id === '..' || /[\s/\\?#%\x00-\x1f\x7f]/u.test(id) || !id.isWellFormed()) {
      throw new Error('Invalid challenge ID');
    }
    return id;
  }
  return { initializers: [...bindings.values()], functions, resolve, literalValue, stringValue, challengeId };
}

// A period as the Host keeps it: frozen, with each id once in first-seen order in the period and in each group.
// One id can still sit in two groups.
function freezePeriod(period) {
  const unique = (ids) => Object.freeze([...new Set(ids)]);
  return Object.freeze({ ...period, challengeIds: unique(period.challengeIds),
    ...(period.groups && { groups: Object.freeze(period.groups.map((group) => Object.freeze({ ...group, challengeIds: unique(group.challengeIds) }))) }) });
}

// Groups are chosen by key on the wire, so a period keeps its groups only when every key is a distinct
// GROUP_KEY. Otherwise the period is listed ungrouped.
function periodGroups(groups) {
  const keys = groups.map((group) => group.key);
  const valid = groups.length && new Set(keys).size === keys.length && keys.every((key) => typeof key === 'string' && GROUP_KEY.test(key));
  return valid ? { groups } : {};
}

// Official group rows in their order. Each language is optional, independently of the other.
function readGroupRows({ resolve, stringValue }, findRows) {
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

function groupChallenges(rows, challenges) {
  return rows.map(({ key, labelZh, labelEn }) => ({ key, ...(labelZh && { labelZh }), ...(labelEn && { labelEn }),
    challengeIds: challenges.filter((challenge) => challenge.group === key).map((challenge) => challenge.id) }));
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

function bohrProductPeriods({ initializers, functions, resolve, literalValue, stringValue, challengeId }, pageUrl) {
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

    const challengeRoot = new URL('challenge/', pageUrl).href;
    return arrayElements(resolve(source)).map((group) => {
      const groupFields = fieldsOf(resolve(group));
      const challengeIds = arrayElements(resolve(groupFields.get('links'))).map((node) => {
        const link = stringValue(node);
        const path = link?.startsWith(challengeRoot) ? link.slice(challengeRoot.length) : '';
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

function recordTable({ initializers, resolve }, keys) {
  const tables = initializers.map(unfreeze).filter((initializer) => initializer?.type === 'ArrayExpression' &&
    initializer.elements.some((element) => {
      const row = resolve(element);
      if (row?.type !== 'ObjectExpression') return false;
      const names = new Set(row.properties.map(propertyName));
      return keys.every((key) => names.has(key));
    }));
  if (tables.length !== 1) throw new Error('Expected one static record table');
  return tables[0].elements;
}

const overviewFields = ['id', 'track', 'title', 'description', 'enterTarget'];
const contestId = /^[a-z][a-z0-9-]{0,79}$/;
const standalonePath = /^(?:competition|questions)\/[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

function competitionOverview(bundle) {
  const { resolve, stringValue } = bundle;
  const ids = new Set();
  const paths = new Set();
  const cards = [];

  function targetValue(node) {
    const value = resolve(node);
    if (value?.type !== 'TemplateLiteral') return stringValue(node);
    const parts = value.expressions.map(stringValue);
    if (parts.includes(undefined)) return undefined;
    return value.quasis.map(({ value }, index) => value.cooked + (parts[index] ?? '')).join('');
  }

  function dateValue(node) {
    return validZonedTimestamp(stringValue(node));
  }

  for (const entry of recordTable(bundle, overviewFields)) {
    // Campus stations are projected from a separate table.
    if (entry?.type === 'SpreadElement' && resolve(callReceiver(entry.argument, 'map'))?.type === 'ArrayExpression') continue;
    const row = resolve(entry);
    if (row?.type !== 'ObjectExpression') throw new Error('Expected a contest card');
    // Overview cards can spread clock-driven status or date fields.
    const fields = fieldsOf({ ...row, properties: row.properties.filter((property) => property.type !== 'SpreadElement') });
    if (!overviewFields.every((name) => fields.has(name))) throw new Error('Missing contest card fields');
    const id = stringValue(fields.get('id'));
    const pagePath = targetValue(fields.get('enterTarget'));
    const copy = (name) => {
      const value = stringValue(fields.get(name))?.trim();
      return value?.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ? value || undefined : undefined;
    };
    const titleZh = copy('title');
    const title = copy('titleEn') ?? titleZh;
    if (!id || !contestId.test(id) || !pagePath || !titleZh || ids.has(id) || paths.has(pagePath)) throw new Error('Invalid contest card identity');
    ids.add(id);
    paths.add(pagePath);
    if (!standalonePath.test(pagePath)) continue;

    const date = resolve(fields.get('date'));
    const dates = date?.type === 'CallExpression' && !date.optional && date.arguments.length === 2 ? date.arguments : [];
    // The overview date window formats these source timestamps without a year in the display text.
    const sourceDate = (node) => identifier(callReceiver(node, 'parse'), 'Date') ? node.arguments[0] : undefined;
    const startAt = dateValue(fields.get('startAt') ?? sourceDate(dates[0]));
    const endAt = dateValue(fields.get('endAt') ?? sourceDate(dates[1]));
    const datesValid = !startAt || !endAt || Date.parse(startAt) < Date.parse(endAt);
    const summaryZh = copy('description');
    const summary = copy('descriptionEn');
    cards.push(Object.freeze({ id, pagePath, titleZh, title, ...(summaryZh && { summaryZh }), ...(summary && { summary }),
      ...(datesValid && startAt && { startAt }), ...(datesValid && endAt && { endAt }) }));
  }
  return Object.freeze(cards);
}

function scientificFacilitiesPeriods(bundle) {
  const { resolve, literalValue, stringValue, challengeId } = bundle;
  const periodRows = recordTable(bundle, ['key', 'name', 'openAt', 'endAt']);
  const questionRows = recordTable(bundle, ['code', 'period', 'direction', 'challengeId']);
  // The website lists its questions by research direction, in the order of its direction table. A period's
  // groups are the directions that hold its challenges.
  const directions = readGroupRows(bundle, () => recordTable(bundle, ['key', 'sources', 'title']));

  function optionalDate(node) {
    const date = literalValue(node);
    if (date === null) return undefined;
    if (typeof date !== 'string' || !(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || zonedTimestamp.test(date)) || !Number.isFinite(Date.parse(date))) {
      throw new Error('Invalid Scientific Facilities period date');
    }
    return date;
  }

  const periods = new Map();
  for (const row of periodRows) {
    const fields = fieldsOf(resolve(row));
    const key = stringValue(fields.get('key'));
    const slug = key?.slice(1);
    const labelZh = stringValue(fieldsOf(resolve(fields.get('name'))).get('zh'));
    if (!key?.startsWith('p') || !NUMBERED_PERIOD_SLUG.test(slug) || periods.has(key) || !labelZh?.trim()) {
      throw new Error('Invalid Scientific Facilities period metadata');
    }
    const startAt = optionalDate(fields.get('openAt'));
    const endAt = optionalDate(fields.get('endAt'));
    if (startAt && endAt && !(Date.parse(startAt) < Date.parse(endAt))) throw new Error('Invalid Scientific Facilities period range');
    periods.set(key, { slug, labelZh, ...(startAt && { startAt }), ...(endAt && { endAt }) });
  }

  const questions = [];
  for (const row of questionRows) {
    const fields = fieldsOf(resolve(row));
    const period = periods.get(stringValue(fields.get('period')));
    const direction = stringValue(fields.get('direction'));
    if (!period || !stringValue(fields.get('code'))?.trim() || direction === undefined) {
      throw new Error('Invalid Scientific Facilities question metadata');
    }
    const id = fields.get('challengeId');
    if (literalValue(id) !== null) questions.push({ period, group: direction, id: challengeId(id) });
  }

  return Object.freeze([...periods.values()].map((period) => {
    const listed = questions.filter((question) => question.period === period);
    const groups = groupChallenges(directions, listed).filter((group) => group.challengeIds.length);
    return freezePeriod({ ...period, challengeIds: listed.map((question) => question.id), ...periodGroups(groups) });
  }));
}

function pkuPeriods(bundle) {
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

const DECODE_RETRY_MS = 5 * 60 * 1000;
const SCHEDULE_TIMEOUT_MS = 15_000;
const SCHEDULE_DISK_FRESH_MS = 5 * 60 * 1000;
const SCHEDULE_DISK_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEDULE_DISK_STALE_IF_ERROR_MS = 30 * 24 * 60 * 60 * 1000;

export function createCompetitionSchedulesReader({
  baseUrl,
  readText,
  timeoutMs = SCHEDULE_TIMEOUT_MS,
  decodeRetryMs = DECODE_RETRY_MS,
  readCache,
  diskDir,
  persist = false,
  freshMs = SCHEDULE_DISK_FRESH_MS,
  staleMs = SCHEDULE_DISK_STALE_MS,
  staleIfErrorMs = SCHEDULE_DISK_STALE_IF_ERROR_MS,
}) {
  const pageUrl = new URL(publicPageUrl(baseUrl, 'contests'));
  const contests = [
    { id: BOHR_PRODUCT_ID, decode: bohrProductPeriods },
    { id: SCIENTIFIC_FACILITIES_ID, decode: scientificFacilitiesPeriods },
    { id: PKU_ID, decode: pkuPeriods },
  ];
  const overviewTable = { id: 'overview', decode: competitionOverview };
  const tables = [...contests, overviewTable];
  const validTableIds = new Set(tables.map(({ id }) => id));
  const cache = readCache ?? (diskDir || persist ? createReadCache({ diskDir, persist }) : null);
  const cacheDescriptor = cache ? {
    namespace: 'competition-schedules',
    key: 'bundle',
    baseUrl: pageUrl.href,
    visibility: 'public',
    scopeHash: ANON_SCOPE,
    validate(data) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
      if (typeof data.entryUrl !== 'string') return false;
      const parsedEntry = URL.parse(data.entryUrl);
      if (!parsedEntry || parsedEntry.origin !== pageUrl.origin) return false;
      if (!data.snapshots || typeof data.snapshots !== 'object' || Array.isArray(data.snapshots)) return false;
      const keys = Object.keys(data.snapshots);
      if (keys.length === 0) return false;
      return keys.every((id) => validTableIds.has(id) && Array.isArray(data.snapshots[id]));
    },
  } : null;
  const entries = new Map();
  const lastGoodEntries = new Map();
  let entryUrl;
  let pending;
  let hydrated = !cache;
  let hydrating;
  let diskWrittenAt;
  let hasNetworkChecked = false;
  const snapshot = (url, id) => entries.get(url)?.snapshots.get(id);

  function hydrateSnapshots(rawSnapshots) {
    const map = new Map();
    for (const { id } of tables) {
      const value = rawSnapshots[id];
      if (!Array.isArray(value)) continue;
      if (id === overviewTable.id) {
        map.set(id, Object.freeze(value.map((card) => Object.freeze({ ...card }))));
      } else {
        map.set(id, Object.freeze(value.map((period) => freezePeriod(period))));
      }
    }
    return map;
  }

  async function ensureHydrated() {
    if (hydrated || !cache || !cacheDescriptor) return;
    hydrating ??= (async () => {
      try {
        const hit = await cache.peekAsync(cacheDescriptor);
        if (hit?.value && Number.isFinite(hit.writtenAt)) {
          const age = Math.max(0, Date.now() - hit.writtenAt);
          if (age < staleIfErrorMs) {
            const snapshots = hydrateSnapshots(hit.value.snapshots);
            if (snapshots.size > 0 && !hasNetworkChecked) {
              entries.set(hit.value.entryUrl, { snapshots, retryAt: 0 });
              for (const id of snapshots.keys()) lastGoodEntries.set(id, hit.value.entryUrl);
              entryUrl = hit.value.entryUrl;
              diskWrittenAt = hit.writtenAt;
            }
          }
        }
      } catch {
        // Ignore hydration errors and fall back to network fetch.
      } finally {
        hydrated = true;
        hydrating = undefined;
      }
    })();
    await hydrating;
  }

  function current(includeOverview) {
    const schedules = Object.fromEntries(contests.map(({ id }) => {
      const periods = snapshot(entryUrl, id);
      return [id, periods ? { periods } : { periods: snapshot(lastGoodEntries.get(id), id), stale: true }];
    }));
    const overview = snapshot(entryUrl, overviewTable.id);
    if (includeOverview && overview) schedules.overview = overview;
    return schedules;
  }

  async function check(includeOverview) {
    hasNetworkChecked = true;
    try {
      // Both regular schedule reads and overview checks download the same ~2 MB public bundle on first visit.
      const signal = AbortSignal.timeout(Math.ceil(includeOverview ? timeoutMs : Math.min(timeoutMs, SCHEDULE_TIMEOUT_MS)));
      const entry = moduleUrl(await readText(pageUrl, { signal }), pageUrl);
      signal.throwIfAborted();
      const results = entries.get(entry.href) ?? { snapshots: new Map(), retryAt: 0 };
      const pendingTables = tables.filter(({ id }) => !results.snapshots.has(id));
      let updated = false;
      if (Date.now() >= results.retryAt && pendingTables.some((table) => includeOverview || table !== overviewTable)) {
        const bundle = await readText(entry, { signal });
        signal.throwIfAborted();
        entries.set(entry.href, results);
        let source;
        try {
          source = parseStaticBundle(bundle);
        } catch (error) {
          results.retryAt = Date.now() + decodeRetryMs;
          throw error;
        }
        for (const { id, decode } of pendingTables) {
          try {
            results.snapshots.set(id, decode(source, pageUrl));
            updated = true;
          } catch {
            // Other tables in this same script may still be usable.
          }
        }
        results.retryAt = results.snapshots.size < tables.length ? Date.now() + decodeRetryMs : 0;
      }
      for (const { id } of tables) {
        if (results.snapshots.has(id)) lastGoodEntries.set(id, entry.href);
      }
      entryUrl = entry.href;
      if (cache && cacheDescriptor && results.snapshots.size > 0 && (updated || diskWrittenAt === undefined || entryUrl !== undefined)) {
        const writtenAt = Date.now();
        diskWrittenAt = writtenAt;
        cache.set(cacheDescriptor, {
          entryUrl: entry.href,
          snapshots: Object.fromEntries(results.snapshots),
        }, { writtenAt });
      }
    } catch {
      entryUrl = undefined;
    } finally {
      const now = Date.now();
      for (const [url, results] of entries) {
        if (results.retryAt > now) continue;
        for (const id of results.snapshots.keys()) {
          if (lastGoodEntries.get(id) !== url) results.snapshots.delete(id);
        }
        if (!results.snapshots.size) entries.delete(url);
      }
    }
  }

  return {
    async read({ revalidate = true, includeOverview = false, refresh = false } = {}) {
      await ensureHydrated();
      if (!revalidate && !refresh && contests.some(({ id }) => lastGoodEntries.has(id))) {
        return current(includeOverview);
      }
      if (!refresh && !hasNetworkChecked && diskWrittenAt !== undefined) {
        const age = Math.max(0, Date.now() - diskWrittenAt);
        const hasNeeded = contests.some(({ id }) => snapshot(entryUrl, id))
          && (!includeOverview || Boolean(snapshot(entryUrl, overviewTable.id)));
        if (hasNeeded && age < freshMs) {
          return current(includeOverview);
        }
        if (hasNeeded && age < staleMs) {
          pending ??= check(includeOverview).catch(() => {}).finally(() => { pending = undefined; });
          return current(includeOverview);
        }
      }
      pending ??= check(includeOverview).finally(() => { pending = undefined; });
      await pending;
      return current(includeOverview);
    },
    pendingRevalidation: () => pending,
    flush: () => cache?.flush?.() ?? Promise.resolve(),
  };
}
