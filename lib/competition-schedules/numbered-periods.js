import { FUTURE_INDUSTRIES_ID, NUMBERED_PERIOD_SLUG, SCIENTIFIC_FACILITIES_ID } from '../competitions.js';
import { validZonedTimestamp } from '../timestamp.js';
import { overviewCardById } from './overview.js';
import { freezePeriod, groupChallenges, periodGroups, readGroupRows } from './period-groups.js';
import { fieldsOf, propertyName, recordTable, recordTables, unfreeze } from './static-bundle.js';
import { hasPeriodQuestionJoin, transitiveReferencedIdentifiers } from './table-references.js';

function tableDirectionKeys(bundle, elements) {
  const keys = new Set();
  for (const element of elements) {
    const row = bundle.resolve(element);
    if (row?.type !== 'ObjectExpression') return undefined;
    const fields = fieldsOf(row);
    const direction = bundle.stringValue(fields.get('direction'))?.trim();
    if (!direction) return undefined;
    keys.add(direction);
  }
  return keys.size ? keys : undefined;
}

function tableHasAnyProp(bundle, elements, propNames) {
  return elements.some((element) => {
    const row = bundle.resolve(element);
    if (row?.type !== 'ObjectExpression') return false;
    return row.properties.some((prop) => propNames.has(propertyName(prop)));
  });
}

function allKeysIn(subset, superset) {
  if (!subset?.size || !superset?.size) return false;
  for (const key of subset) {
    if (!superset.has(key)) return false;
  }
  return true;
}

const FI_ONLY_QUESTION_PROPS = new Set(['resources', 'dailyLimit']);
const SF_ONLY_QUESTION_PROPS = new Set(['facts']);
const SUMMARY_QUESTION_PROPS = new Set(['summary']);

function scientificFacilitiesDirectionKeys(bundle) {
  const tables = recordTables(bundle, ['key', 'sources', 'title']);
  if (tables.length !== 1) return undefined;
  const rows = readGroupRows(bundle, () => tables[0].elements);
  if (!rows.length) return undefined;
  const keys = new Set(rows.map((row) => row.key).filter(Boolean));
  return keys.size === rows.length ? keys : undefined;
}

function futureIndustriesDirectionTables(bundle) {
  return recordTables(bundle, ['key', 'title', 'summary'])
    .filter(({ elements }) => !elements.some((element) => {
      const row = bundle.resolve(element);
      return row?.type === 'ObjectExpression' && row.properties.some((prop) => propertyName(prop) === 'sources');
    }))
    .map(({ elements }) => readGroupRows(bundle, () => elements))
    .map((rows) => {
      if (!rows.length) return undefined;
      const keys = new Set(rows.map((row) => row.key).filter(Boolean));
      return keys.size === rows.length ? { rows, keys } : undefined;
    })
    .filter(Boolean);
}

function scientificFacilitiesQuestionTables(bundle) {
  const sfDirs = scientificFacilitiesDirectionKeys(bundle);
  const fiDirsList = futureIndustriesDirectionTables(bundle);
  const hasFiContext = fiDirsList.length > 0 || Boolean(overviewCardById(bundle, FUTURE_INDUSTRIES_ID));
  return recordTables(bundle, ['code', 'period', 'direction', 'challengeId'])
    .filter(({ elements }) => {
      if (tableHasAnyProp(bundle, elements, FI_ONLY_QUESTION_PROPS)) return false;
      const rowDirs = tableDirectionKeys(bundle, elements);
      if (sfDirs && !allKeysIn(rowDirs, sfDirs)) return false;
      if (fiDirsList.some(({ keys }) => allKeysIn(rowDirs, keys))) return false;
      if (!sfDirs && hasFiContext && tableHasAnyProp(bundle, elements, SUMMARY_QUESTION_PROPS) && !tableHasAnyProp(bundle, elements, SF_ONLY_QUESTION_PROPS)) return false;
      return true;
    });
}

function futureIndustriesQuestionTables(bundle) {
  const sfDirs = scientificFacilitiesDirectionKeys(bundle);
  const fiDirsList = futureIndustriesDirectionTables(bundle);
  if (!fiDirsList.length) return [];
  return recordTables(bundle, ['code', 'direction', 'challengeId'])
    .flatMap(({ name, elements }) => {
      if (tableHasAnyProp(bundle, elements, SF_ONLY_QUESTION_PROPS)) return [];
      const rowDirs = tableDirectionKeys(bundle, elements);
      if (!rowDirs || (sfDirs && allKeysIn(rowDirs, sfDirs))) return [];
      const matches = fiDirsList.filter(({ keys }) => allKeysIn(rowDirs, keys));
      return matches.length === 1 ? [{ name, elements, directions: matches[0].rows }] : [];
    });
}

function selectOwnedPeriodTable(bundle, ownCardId, otherCardId, { name: questionTableName, elements: questionRows }, canJoin = true) {
  const otherQuestionTables = recordTables(bundle, ['code', 'direction', 'challengeId'])
    .filter(({ name }) => name !== questionTableName);
  const candidates = recordTables(bundle, ['key', 'name', 'openAt', 'endAt']);
  if (!candidates.length) throw new Error('Expected one static record table');

  const callables = [
    ...bundle.functions.values(),
    ...[...bundle.bindings.values()].map(unfreeze)
      .filter((node) => node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression'),
  ];
  const ownCard = overviewCardById(bundle, ownCardId);
  const otherCard = overviewCardById(bundle, otherCardId);
  const ownRefs = ownCard && transitiveReferencedIdentifiers(bundle, ownCard);
  const otherRefs = otherCard && transitiveReferencedIdentifiers(bundle, otherCard);
  if (otherRefs?.has(questionTableName)) throw new Error('Conflicting question ownership');

  const ownJoinNames = new Set(canJoin
    ? candidates.filter(({ name }) => callables.some((fn) => hasPeriodQuestionJoin(fn, name, questionTableName))).map(({ name }) => name)
    : []);
  const ownCardNames = new Set(ownRefs
    ? candidates.filter(({ name }) => ownRefs.has(name)).map(({ name }) => name)
    : []);

  const otherJoinNames = new Set(otherQuestionTables.length
    ? candidates.filter(({ name }) => otherQuestionTables.some((q) => callables.some((fn) => hasPeriodQuestionJoin(fn, name, q.name)))).map(({ name }) => name)
    : []);
  const otherCardNames = new Set(otherRefs
    ? candidates.filter(({ name }) => otherRefs.has(name)).map(({ name }) => name)
    : []);
  const otherOwnedNames = new Set([...otherJoinNames, ...otherCardNames]);

  if (ownJoinNames.size > 1 || ownCardNames.size > 1) {
    throw new Error('Expected one static record table');
  }
  // Without SF directions, shared period-bearing rows need an independent FI signal.
  if (ownCardId === FUTURE_INDUSTRIES_ID && canJoin && !scientificFacilitiesDirectionKeys(bundle)
    && !ownRefs?.has(questionTableName) && !ownJoinNames.size
    && !tableHasAnyProp(bundle, questionRows, FI_ONLY_QUESTION_PROPS)) {
    throw new Error('Ambiguous question ownership');
  }
  const [joinWinner] = ownJoinNames;
  const [cardWinner] = ownCardNames;
  if (joinWinner && cardWinner && joinWinner !== cardWinner) {
    throw new Error('Expected one static record table');
  }
  const ownWinner = joinWinner ?? cardWinner;
  if (ownWinner) {
    if (otherOwnedNames.has(ownWinner)) {
      throw new Error('Expected one static record table');
    }
    return candidates.find(({ name }) => name === ownWinner).elements;
  }

  if (candidates.length === 1) {
    const [sole] = candidates;
    if (otherOwnedNames.has(sole.name) || otherCard || otherQuestionTables.length > 0) {
      throw new Error('Expected one static record table');
    }
    return sole.elements;
  }
  throw new Error('Expected one static record table');
}

function parseNumberedPeriods(bundle, periodRows, label) {
  const { resolve, literalValue, stringValue } = bundle;
  function optionalDate(node) {
    const date = literalValue(node);
    if (date === null) return undefined;
    if (typeof date !== 'string') throw new Error(`Invalid ${label} period date`);
    const isValidDay = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)
      && Number.isFinite(Date.parse(date))
      && new Date(date).toISOString().slice(0, 10) === date;
    if (!isValidDay && !validZonedTimestamp(date)) {
      throw new Error(`Invalid ${label} period date`);
    }
    return date;
  }
  const periods = new Map();
  for (const row of periodRows) {
    const fields = fieldsOf(resolve(row));
    const key = stringValue(fields.get('key'));
    const slug = key?.slice(1);
    const nameFields = fieldsOf(resolve(fields.get('name')));
    const labelZh = stringValue(nameFields.get('zh'))?.trim();
    const labelEn = stringValue(nameFields.get('en'))?.trim();
    if (!key?.startsWith('p') || !NUMBERED_PERIOD_SLUG.test(slug) || periods.has(key) || !labelZh) {
      throw new Error(`Invalid ${label} period metadata`);
    }
    const startAt = optionalDate(fields.get('openAt'));
    const endAt = optionalDate(fields.get('endAt'));
    if (startAt && endAt && !(Date.parse(startAt) < Date.parse(endAt))) throw new Error(`Invalid ${label} period range`);
    periods.set(key, { slug, labelZh, ...(labelEn && { labelEn }), ...(startAt && { startAt }), ...(endAt && { endAt }) });
  }
  if (!periods.size) throw new Error(`Expected nonempty ${label} periods`);
  return periods;
}

function freezeNumberedPeriods(periods, questions, directions) {
  return Object.freeze([...periods.values()].map((period) => {
    const listed = questions.filter((question) => question.period === period);
    const groups = groupChallenges(directions, listed).filter((group) => group.challengeIds.length);
    return freezePeriod({ ...period, challengeIds: listed.map((question) => question.id), ...periodGroups(groups) });
  }));
}

export function scientificFacilitiesPeriods(bundle) {
  const { resolve, literalValue, stringValue, challengeId } = bundle;
  const questionTables = scientificFacilitiesQuestionTables(bundle);
  if (questionTables.length !== 1) throw new Error('Expected one static record table');
  const [{ elements: questionRows }] = questionTables;
  const periodRows = selectOwnedPeriodTable(bundle, SCIENTIFIC_FACILITIES_ID, FUTURE_INDUSTRIES_ID, questionTables[0]);
  // The website lists its questions by research direction, in the order of its direction table. A period's
  // groups are the directions that hold its challenges.
  const directions = readGroupRows(bundle, () => recordTable(bundle, ['key', 'sources', 'title']));

  const periods = new Map();
  for (const [key, period] of parseNumberedPeriods(bundle, periodRows, 'Scientific Facilities')) {
    const { labelEn: _omitEn, ...rest } = period;
    periods.set(key, rest);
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

  return freezeNumberedPeriods(periods, questions, directions);
}

export function futureIndustriesPeriods(bundle) {
  const { resolve, literalValue, stringValue, challengeId } = bundle;
  const questionTables = futureIndustriesQuestionTables(bundle);
  if (questionTables.length !== 1) throw new Error('Expected one static record table');
  const [{ elements: questionRows, directions }] = questionTables;
  if (!questionRows.length) throw new Error('Expected nonempty Future Industries questions');

  const parsedRows = questionRows.map((row) => fieldsOf(resolve(row)));
  const hasPeriodField = parsedRows.some((fields) => fields.has('period'));
  const periodRows = selectOwnedPeriodTable(bundle, FUTURE_INDUSTRIES_ID, SCIENTIFIC_FACILITIES_ID, questionTables[0], hasPeriodField);
  const periods = parseNumberedPeriods(bundle, periodRows, 'Future Industries');
  const solePeriod = periods.size === 1 ? [...periods.values()][0] : undefined;

  const questions = [];
  for (const fields of parsedRows) {
    const code = stringValue(fields.get('code'))?.trim();
    const direction = stringValue(fields.get('direction'))?.trim();
    if (!code || !direction) throw new Error('Invalid Future Industries question metadata');
    let period;
    if (fields.has('period')) {
      period = periods.get(stringValue(fields.get('period')));
    } else if (solePeriod) {
      period = solePeriod;
    }
    if (!period) throw new Error('Invalid Future Industries question period');
    const id = fields.get('challengeId');
    if (literalValue(id) !== null) questions.push({ period, group: direction, id: challengeId(id) });
  }

  return freezeNumberedPeriods(periods, questions, directions);
}
