import { OVERVIEW_CONTEST_ID, OVERVIEW_PAGE_PATH } from '../competitions.js';
import { validZonedTimestamp } from '../timestamp.js';
import { callReceiver, fieldsOf, identifier, recordTable, recordTables, staticProperty } from './static-bundle.js';

const overviewFields = ['id', 'track', 'title', 'description', 'enterTarget'];

export function competitionOverview(bundle) {
  const { resolve, stringValue } = bundle;
  const ids = new Set();
  const paths = new Set();
  const cards = [];

  function targetValue(node, depth = 0) {
    if (depth > 8) return undefined;
    const value = resolve(node);
    if (value?.type !== 'TemplateLiteral') return stringValue(node);
    if (value.quasis.some(({ value: quasi }) => typeof quasi.cooked !== 'string')) return undefined;
    const parts = value.expressions.map((expression) => targetValue(expression, depth + 1));
    if (parts.includes(undefined)) return undefined;
    return value.quasis.map(({ value: quasi }, index) => quasi.cooked + (parts[index] ?? '')).join('');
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
    if (!id || !OVERVIEW_CONTEST_ID.test(id) || !pagePath || !titleZh || ids.has(id) || paths.has(pagePath)) throw new Error('Invalid contest card identity');
    ids.add(id);
    paths.add(pagePath);
    if (!OVERVIEW_PAGE_PATH.test(pagePath)) continue;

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

export function overviewCardById(bundle, contestKey) {
  const overviewTables = recordTables(bundle, overviewFields);
  if (overviewTables.length > 1) throw new Error('Expected one static record table');
  if (overviewTables.length !== 1) return undefined;
  const matched = overviewTables[0].elements.map((entry) => bundle.resolve(entry)).filter((row) =>
    row?.type === 'ObjectExpression' &&
    bundle.stringValue(staticProperty({ ...row, properties: row.properties.filter((property) => property.type !== 'SpreadElement') }, 'id')) === contestKey);
  if (matched.length > 1) throw new Error('Expected one static record table');
  return matched[0];
}
