import { parse } from 'acorn';
import { validZonedTimestamp, zonedTimestamp } from './timestamp.js';
import {
  BOHR_PERIOD_SLUG, BOHR_PRODUCT_ID, FUTURE_INDUSTRIES_ID, GROUP_KEY, NUMBERED_PERIOD_SLUG, OVERVIEW_CONTEST_ID, OVERVIEW_PAGE_PATH,
  PKU_ID, PKU_UNIT_SLUG, SCIENTIFIC_FACILITIES_ID,
} from './competitions.js';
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

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CANONICAL_CHALLENGE_ROOT = 'https://play.bohrium.com/challenge/';
const MAX_RESOLVE_DEPTH = 16;

function staticProperty(objectNode, key) {
  if (objectNode?.type !== 'ObjectExpression') return undefined;
  let found;
  let seen = false;
  for (const property of objectNode.properties) {
    if (property.type === 'SpreadElement') {
      if (seen) return undefined;
      continue;
    }
    if (property.type !== 'Property') return undefined;
    if (property.computed) {
      const computedKey = property.key?.type === 'Literal' ? String(property.key.value) : undefined;
      if (computedKey === key) {
        if (seen || property.method || property.kind !== 'init') return undefined;
        found = property.value;
        seen = true;
        continue;
      }
      if (computedKey === undefined && seen) return undefined;
      continue;
    }
    const name = property.key.type === 'Identifier' ? property.key.name
      : typeof property.key.value === 'string' || typeof property.key.value === 'number' ? String(property.key.value) : undefined;
    if (name !== key) continue;
    if (seen || property.method || property.kind !== 'init') return undefined;
    found = property.value;
    seen = true;
  }
  return seen ? found : undefined;
}

function patternBindings(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Identifier') { out.add(node.name); return; }
  if (node.type === 'RestElement') { patternBindings(node.argument, out); return; }
  if (node.type === 'AssignmentPattern') { patternBindings(node.left, out); return; }
  if (node.type === 'ArrayPattern') { node.elements.forEach((item) => patternBindings(item, out)); return; }
  if (node.type === 'ObjectPattern') {
    node.properties.forEach((prop) => patternBindings(prop.type === 'RestElement' ? prop.argument : prop.value, out));
  }
}

function patternReferences(node, out, shadowed) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'RestElement') { patternReferences(node.argument, out, shadowed); return; }
  if (node.type === 'AssignmentPattern') {
    patternReferences(node.left, out, shadowed);
    referencedIdentifiers(node.right, out, shadowed);
    return;
  }
  if (node.type === 'ArrayPattern') {
    for (const item of node.elements) patternReferences(item, out, shadowed);
    return;
  }
  if (node.type === 'ObjectPattern') {
    for (const prop of node.properties) {
      if (prop.type === 'RestElement') {
        patternReferences(prop.argument, out, shadowed);
      } else {
        if (prop.computed) referencedIdentifiers(prop.key, out, shadowed);
        patternReferences(prop.value, out, shadowed);
      }
    }
  }
}

function collectVarBindings(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return;
  if (node.type === 'VariableDeclaration' && node.kind === 'var') {
    for (const declarator of node.declarations) patternBindings(declarator.id, out);
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    if (Array.isArray(value)) {
      for (const item of value) collectVarBindings(item, out);
    } else if (value && typeof value === 'object') {
      collectVarBindings(value, out);
    }
  }
}

function collectLexicalBindings(statements, out) {
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) patternBindings(declarator.id, out);
    } else if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id) {
      out.add(statement.id.name);
    }
  }
}

function referencedIdentifiers(node, out = new Set(), shadowed = new Set()) {
  if (!node || typeof node !== 'object' || node.type === 'MetaProperty') return out;
  if (node.type === 'Identifier') {
    if (!shadowed.has(node.name)) out.add(node.name);
    return out;
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    const inner = new Set(shadowed);
    if (node.id) inner.add(node.id.name);
    for (const param of node.params) patternBindings(param, inner);
    for (const param of node.params) patternReferences(param, out, inner);
    collectVarBindings(node.body, inner);
    referencedIdentifiers(node.body, out, inner);
    return out;
  }
  if (node.type === 'BlockStatement') {
    const inner = new Set(shadowed);
    collectLexicalBindings(node.body, inner);
    for (const statement of node.body) referencedIdentifiers(statement, out, inner);
    return out;
  }
  if (node.type === 'SwitchStatement') {
    referencedIdentifiers(node.discriminant, out, shadowed);
    const inner = new Set(shadowed);
    for (const switchCase of node.cases) collectLexicalBindings(switchCase.consequent, inner);
    for (const switchCase of node.cases) referencedIdentifiers(switchCase, out, inner);
    return out;
  }
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    referencedIdentifiers(node.superClass, out, shadowed);
    const inner = new Set(shadowed);
    if (node.id) inner.add(node.id.name);
    referencedIdentifiers(node.body, out, inner);
    return out;
  }
  if (node.type === 'CatchClause') {
    const inner = new Set(shadowed);
    if (node.param) {
      patternBindings(node.param, inner);
      patternReferences(node.param, out, inner);
    }
    referencedIdentifiers(node.body, out, inner);
    return out;
  }
  if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
    const inner = new Set(shadowed);
    const decl = node.type === 'ForStatement' ? node.init : node.left;
    if (decl?.type === 'VariableDeclaration') {
      for (const declarator of decl.declarations) patternBindings(declarator.id, inner);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      if (value && typeof value === 'object') referencedIdentifiers(value, out, inner);
    }
    return out;
  }
  if (node.type === 'VariableDeclarator') {
    patternReferences(node.id, out, shadowed);
    referencedIdentifiers(node.init, out, shadowed);
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    if (key === 'property' && node.type === 'MemberExpression' && !node.computed) continue;
    if (key === 'key' && (node.type === 'Property' || node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') && !node.computed) continue;
    if (key === 'label' && (node.type === 'LabeledStatement' || node.type === 'BreakStatement' || node.type === 'ContinueStatement')) continue;
    if (Array.isArray(value)) {
      for (const item of value) referencedIdentifiers(item, out, shadowed);
    } else if (value && typeof value === 'object') {
      referencedIdentifiers(value, out, shadowed);
    }
  }
  return out;
}

const ITERATION_METHODS = new Set(['map', 'forEach', 'filter', 'flatMap', 'find', 'some', 'every']);

function callbackParamName(node) {
  if ((node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression') &&
      !node.async && !node.generator && node.params[0]?.type === 'Identifier') {
    return node.params[0].name;
  }
}

function staticTruthiness(node) {
  if (!node) return undefined;
  if (node.type === 'Literal') return Boolean(node.value);
  if (node.type === 'UnaryExpression' && node.operator === '!') {
    const inner = staticTruthiness(node.argument);
    return inner === undefined ? undefined : !inner;
  }
  if (node.type === 'UnaryExpression' && node.operator === 'void') return false;
  return undefined;
}

function walkAst(node, shadowed, visit) {
  if (!node || typeof node !== 'object' || node.type === 'MetaProperty') return false;
  if (visit(node, shadowed)) return true;
  if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') {
    const truthy = staticTruthiness(node.test);
    if (walkAst(node.test, shadowed, visit)) return true;
    if (truthy === false) return walkAst(node.alternate, shadowed, visit);
    if (truthy === true) return walkAst(node.consequent, shadowed, visit);
    return walkAst(node.consequent, shadowed, visit) || walkAst(node.alternate, shadowed, visit);
  }
  if (node.type === 'LogicalExpression') {
    const truthy = staticTruthiness(node.left);
    if (walkAst(node.left, shadowed, visit)) return true;
    if ((node.operator === '&&' && truthy === false) || (node.operator === '||' && truthy === true) ||
        (node.operator === '??' && node.left?.type === 'Literal' && node.left.value !== null)) {
      return false;
    }
    return walkAst(node.right, shadowed, visit);
  }
  if (node.type === 'WhileStatement') {
    if (walkAst(node.test, shadowed, visit)) return true;
    if (staticTruthiness(node.test) === false) return false;
    return walkAst(node.body, shadowed, visit);
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    const inner = new Set(shadowed);
    if (node.id) inner.add(node.id.name);
    for (const param of node.params) patternBindings(param, inner);
    collectVarBindings(node.body, inner);
    return walkAst(node.body, inner, visit);
  }
  if (node.type === 'BlockStatement') {
    const inner = new Set(shadowed);
    collectLexicalBindings(node.body, inner);
    return node.body.some((statement) => walkAst(statement, inner, visit));
  }
  if (node.type === 'SwitchStatement') {
    if (walkAst(node.discriminant, shadowed, visit)) return true;
    const inner = new Set(shadowed);
    for (const switchCase of node.cases) collectLexicalBindings(switchCase.consequent, inner);
    return node.cases.some((switchCase) => walkAst(switchCase, inner, visit));
  }
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    if (walkAst(node.superClass, shadowed, visit)) return true;
    const inner = new Set(shadowed);
    if (node.id) inner.add(node.id.name);
    return walkAst(node.body, inner, visit);
  }
  if (node.type === 'CatchClause') {
    const inner = new Set(shadowed);
    if (node.param) patternBindings(node.param, inner);
    return walkAst(node.body, inner, visit);
  }
  if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
    const inner = new Set(shadowed);
    const decl = node.type === 'ForStatement' ? node.init : node.left;
    if (decl?.type === 'VariableDeclaration') {
      for (const declarator of decl.declarations) patternBindings(declarator.id, inner);
    }
    if (node.type === 'ForStatement' && staticTruthiness(node.test) === false) {
      return walkAst(node.init, inner, visit) || walkAst(node.test, inner, visit);
    }
    return Object.entries(node).some(([key, value]) =>
      key !== 'type' && key !== 'start' && key !== 'end' && key !== 'loc' && key !== 'range' &&
      value && typeof value === 'object' && walkAst(value, inner, visit));
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    if (key === 'property' && node.type === 'MemberExpression' && !node.computed) continue;
    if (key === 'key' && (node.type === 'Property' || node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') && !node.computed) continue;
    if (key === 'label' && (node.type === 'LabeledStatement' || node.type === 'BreakStatement' || node.type === 'ContinueStatement')) continue;
    if (Array.isArray(value)) {
      if (value.some((item) => walkAst(item, shadowed, visit))) return true;
    } else if (value && typeof value === 'object') {
      if (walkAst(value, shadowed, visit)) return true;
    }
  }
  return false;
}

const COLLECTION_TRANSFORMS = new Set(['reverse', 'slice', 'toReversed']);

function isTableCollection(node, tableName, shadowed, depth = 0) {
  if (!node || depth > 4) return false;
  const current = unfreeze(node);
  if (current?.type === 'Identifier') return current.name === tableName && !shadowed.has(tableName);
  if (current?.type === 'ArrayExpression' && current.elements.length === 1 && current.elements[0]?.type === 'SpreadElement') {
    return isTableCollection(current.elements[0].argument, tableName, shadowed, depth + 1);
  }
  if (current?.type === 'CallExpression' && !current.optional && current.arguments.length === 0 &&
      current.callee?.type === 'MemberExpression' && !current.callee.computed && !current.callee.optional &&
      current.callee.property?.type === 'Identifier' && COLLECTION_TRANSFORMS.has(current.callee.property.name)) {
    return isTableCollection(current.callee.object, tableName, shadowed, depth + 1);
  }
  return false;
}

function comparesPeriodAndKey(body, periodParam, questionParam) {
  let expr = body;
  if (expr?.type === 'BlockStatement') {
    if (expr.body.length !== 1 || expr.body[0]?.type !== 'ReturnStatement') return false;
    expr = expr.body[0].argument;
  }
  if (expr?.type !== 'BinaryExpression' || expr.operator !== '===') return false;
  const isMatch = (left, right) =>
    identifier(memberObject(left, 'period'), questionParam) && identifier(memberObject(right, 'key'), periodParam);
  return isMatch(expr.left, expr.right) || isMatch(expr.right, expr.left);
}

function hasPeriodQuestionJoin(callable, periodTableName, questionTableName) {
  return walkAst(callable, new Set(), (outer, outerShadowed) => {
    if (outer.type !== 'CallExpression' || outer.optional ||
        outer.callee?.type !== 'MemberExpression' || outer.callee.computed || outer.callee.optional ||
        outer.callee.property?.type !== 'Identifier' || !ITERATION_METHODS.has(outer.callee.property.name) ||
        !isTableCollection(outer.callee.object, periodTableName, outerShadowed)) {
      return false;
    }
    const outerCb = outer.arguments[0];
    const periodParam = callbackParamName(outerCb);
    if (!periodParam || !outerCb?.body) return false;
    const outerCallbackShadowed = new Set(outerShadowed);
    if (outerCb.id) outerCallbackShadowed.add(outerCb.id.name);
    for (const param of outerCb.params) patternBindings(param, outerCallbackShadowed);
    collectVarBindings(outerCb.body, outerCallbackShadowed);
    const outerOtherBindings = new Set();
    if (outerCb.id && outerCb.id.name !== periodParam) outerOtherBindings.add(outerCb.id.name);
    for (const param of outerCb.params.slice(1)) patternBindings(param, outerOtherBindings);
    collectVarBindings(outerCb.body, outerOtherBindings);
    if (outerCallbackShadowed.has(questionTableName) || outerOtherBindings.has(periodParam)) return false;
    return walkAst(outerCb.body, new Set(), (inner, bodyShadowed) => {
      if (bodyShadowed.has(periodParam)) return false;
      const effectiveShadowed = new Set([...outerCallbackShadowed, ...bodyShadowed]);
      if (inner.type === 'CallExpression' && !inner.optional &&
          inner.callee?.type === 'MemberExpression' && !inner.callee.computed && !inner.callee.optional &&
          inner.callee.property?.type === 'Identifier' && ITERATION_METHODS.has(inner.callee.property.name) &&
          isTableCollection(inner.callee.object, questionTableName, effectiveShadowed)) {
        const innerCb = inner.arguments[0];
        const questionParam = callbackParamName(innerCb);
        if (!questionParam || questionParam === periodParam) return false;
        const innerShadowed = new Set();
        if (innerCb.id && innerCb.id.name !== questionParam) innerShadowed.add(innerCb.id.name);
        for (const param of innerCb.params.slice(1)) patternBindings(param, innerShadowed);
        if (innerShadowed.has(periodParam) || innerShadowed.has(questionParam)) return false;
        if (comparesPeriodAndKey(innerCb.body, periodParam, questionParam)) return true;
      }
      return false;
    });
  });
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
  function resolve(node, depth = 0) {
    let current = unfreeze(node);
    for (let steps = depth; steps < MAX_RESOLVE_DEPTH && current; steps++) {
      if (current.type === 'Identifier') {
        current = unfreeze(bindings.get(current.name));
      } else if (current.type === 'MemberExpression' && !current.computed && !current.optional && current.property.type === 'Identifier') {
        const object = resolve(current.object, steps + 1);
        if (object?.type !== 'ObjectExpression') return current;
        current = unfreeze(staticProperty(object, current.property.name));
      } else {
        return current;
      }
    }
    return undefined;
  }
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
  return { initializers: [...bindings.values()], bindings, functions, resolve, literalValue, stringValue, challengeId };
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

function recordTables({ bindings, resolve }, keys) {
  const tables = [];
  for (const [name, init] of bindings) {
    const initializer = unfreeze(init);
    if (initializer?.type === 'ArrayExpression' && initializer.elements.some((element) => {
      const row = resolve(element);
      if (row?.type !== 'ObjectExpression') return false;
      const names = new Set(row.properties.map(propertyName));
      return keys.every((key) => names.has(key));
    })) {
      tables.push({ name, elements: initializer.elements });
    }
  }
  return tables;
}

function recordTable(bundle, keys) {
  const tables = recordTables(bundle, keys);
  if (tables.length !== 1) throw new Error('Expected one static record table');
  return tables[0].elements;
}

const overviewFields = ['id', 'track', 'title', 'description', 'enterTarget'];

function competitionOverview(bundle) {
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

const TRANSITIVE_BINDING_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'CallExpression',
  'MemberExpression',
  'BinaryExpression',
  'ConditionalExpression',
  'LogicalExpression',
  'TemplateLiteral',
  'UnaryExpression',
]);

function transitiveReferencedIdentifiers(bundle, rootNode, maxHops = 4) {
  const refs = referencedIdentifiers(rootNode);
  let frontier = [...refs];
  for (let hop = 0; hop < maxHops && frontier.length; hop += 1) {
    const next = [];
    for (const name of frontier) {
      const target = bundle.functions.get(name) ?? unfreeze(bundle.bindings.get(name));
      if (!target || !TRANSITIVE_BINDING_TYPES.has(target.type)) continue;
      for (const child of referencedIdentifiers(target)) {
        if (!refs.has(child)) {
          refs.add(child);
          next.push(child);
        }
      }
    }
    frontier = next;
  }
  return refs;
}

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

function overviewCardById(bundle, contestKey) {
  const overviewTables = recordTables(bundle, overviewFields);
  if (overviewTables.length > 1) throw new Error('Expected one static record table');
  if (overviewTables.length !== 1) return undefined;
  const matched = overviewTables[0].elements.map((entry) => bundle.resolve(entry)).filter((row) =>
    row?.type === 'ObjectExpression' &&
    bundle.stringValue(staticProperty({ ...row, properties: row.properties.filter((property) => property.type !== 'SpreadElement') }, 'id')) === contestKey);
  if (matched.length > 1) throw new Error('Expected one static record table');
  return matched[0];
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

function scientificFacilitiesPeriods(bundle) {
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

function futureIndustriesPeriods(bundle) {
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
    { id: FUTURE_INDUSTRIES_ID, decode: futureIndustriesPeriods },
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
      if (!keys.every((id) => validTableIds.has(id) && Array.isArray(data.snapshots[id]))) return false;
      let fallbackCount = 0;
      if (data.fallbacks !== undefined) {
        if (!data.fallbacks || typeof data.fallbacks !== 'object' || Array.isArray(data.fallbacks)) return false;
        for (const [id, fb] of Object.entries(data.fallbacks)) {
          if (!validTableIds.has(id) || Object.hasOwn(data.snapshots, id)) return false;
          if (!fb || typeof fb !== 'object' || Array.isArray(fb)) return false;
          if (typeof fb.entryUrl !== 'string' || fb.entryUrl === data.entryUrl) return false;
          const parsedFb = URL.parse(fb.entryUrl);
          if (!parsedFb || parsedFb.origin !== pageUrl.origin) return false;
          if (!Array.isArray(fb.snapshot)) return false;
          fallbackCount += 1;
        }
      }
      return keys.length > 0 || fallbackCount > 0;
    },
  } : null;
  const entries = new Map();
  const lastGoodEntries = new Map();
  const validatedAt = new Map();
  let entryUrl;
  let pendingFlight;
  let hydrated = !cache;
  let hydrating;
  let diskWrittenAt;
  let diskOnly = false;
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
            const hydratedFallbacks = [];
            if (hit.value.fallbacks && typeof hit.value.fallbacks === 'object') {
              for (const { id } of tables) {
                const fb = hit.value.fallbacks[id];
                if (!fb || snapshots.has(id) || typeof fb.entryUrl !== 'string' || fb.entryUrl === hit.value.entryUrl) continue;
                if (!Number.isFinite(fb.writtenAt) || Date.now() - fb.writtenAt >= staleIfErrorMs) continue;
                const hydratedFallback = hydrateSnapshots({ [id]: fb.snapshot }).get(id);
                if (hydratedFallback) hydratedFallbacks.push({ id, writtenAt: fb.writtenAt, entryUrl: fb.entryUrl, snapshot: hydratedFallback });
              }
            }
            if ((snapshots.size > 0 || hydratedFallbacks.length > 0) && !hasNetworkChecked) {
              if (snapshots.size > 0) {
                entries.set(hit.value.entryUrl, { snapshots, retryAt: 0 });
                for (const id of snapshots.keys()) {
                  lastGoodEntries.set(id, hit.value.entryUrl);
                  validatedAt.set(id, hit.writtenAt);
                }
              }
              for (const { id, writtenAt, entryUrl: fbUrl, snapshot: fbSnap } of hydratedFallbacks) {
                const fbEntry = entries.get(fbUrl) ?? { snapshots: new Map(), retryAt: 0 };
                fbEntry.snapshots.set(id, fbSnap);
                entries.set(fbUrl, fbEntry);
                lastGoodEntries.set(id, fbUrl);
                validatedAt.set(id, writtenAt);
              }
              entryUrl = hit.value.entryUrl;
              diskWrittenAt = hit.writtenAt;
              diskOnly = true;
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

  function fallback(id) {
    if (Date.now() - validatedAt.get(id) >= staleIfErrorMs) return undefined;
    return snapshot(lastGoodEntries.get(id), id);
  }

  function current(includeOverview) {
    const schedules = Object.fromEntries(contests.map(({ id }) => {
      const periods = snapshot(entryUrl, id);
      return [id, periods ? { periods } : { periods: fallback(id), stale: true }];
    }));
    if (includeOverview) {
      const overview = snapshot(entryUrl, overviewTable.id);
      const diskOverviewStale = diskOnly && diskWrittenAt !== undefined && Math.max(0, Date.now() - diskWrittenAt) >= freshMs;
      if (overview) {
        schedules.overview = overview;
        if (diskOverviewStale) schedules.overviewStale = true;
      } else {
        const lastGoodOverview = fallback(overviewTable.id);
        if (lastGoodOverview) {
          schedules.overview = lastGoodOverview;
          schedules.overviewStale = true;
        }
      }
    }
    return schedules;
  }

  function persistDisk(currentEntryHref, currentSnapshots) {
    if (!cache || !cacheDescriptor) return;
    const fallbacks = {};
    for (const { id } of tables) {
      if (currentSnapshots.has(id)) continue;
      const fallbackUrl = lastGoodEntries.get(id);
      const fallbackSnapshot = fallback(id);
      if (fallbackUrl && fallbackUrl !== currentEntryHref && Array.isArray(fallbackSnapshot)) {
        fallbacks[id] = { entryUrl: fallbackUrl, writtenAt: validatedAt.get(id), snapshot: fallbackSnapshot };
      }
    }
    const fallbackKeys = Object.keys(fallbacks);
    if (currentSnapshots.size === 0 && fallbackKeys.length === 0) return;
    const writtenAt = currentSnapshots.size > 0 ? Date.now() : (diskWrittenAt ?? Date.now());
    diskWrittenAt = writtenAt;
    cache.set(cacheDescriptor, {
      entryUrl: currentEntryHref,
      snapshots: Object.fromEntries(currentSnapshots),
      ...(fallbackKeys.length ? { fallbacks } : {}),
    }, { writtenAt });
  }

  function abortError(signal) {
    if (signal?.reason !== undefined) return signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    return error;
  }

  function raceWithAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => rejectPromise(abortError(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolvePromise(value);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          rejectPromise(error);
        },
      );
    });
  }

  async function check(includeOverview, flightSignal) {
    try {
      // Both regular schedule reads and overview checks download the same ~2 MB public bundle on first visit.
      const timeoutSignal = AbortSignal.timeout(Math.ceil(includeOverview ? timeoutMs : Math.min(timeoutMs, SCHEDULE_TIMEOUT_MS)));
      const signal = flightSignal ? AbortSignal.any([timeoutSignal, flightSignal]) : timeoutSignal;
      const entry = moduleUrl(await readText(pageUrl, { signal }), pageUrl);
      signal.throwIfAborted();
      const results = entries.get(entry.href) ?? { snapshots: new Map(), retryAt: 0 };
      const pendingTables = tables.filter(({ id }) => !results.snapshots.has(id));
      if (Date.now() >= results.retryAt && pendingTables.some((table) => includeOverview || table !== overviewTable)) {
        let bundle;
        try {
          bundle = await readText(entry, { signal });
          signal.throwIfAborted();
        } catch (error) {
          if (!flightSignal?.aborted) persistDisk(entry.href, results.snapshots);
          throw error;
        }
        entries.set(entry.href, results);
        let source;
        try {
          source = parseStaticBundle(bundle);
        } catch (error) {
          results.retryAt = Date.now() + decodeRetryMs;
          persistDisk(entry.href, results.snapshots);
          throw error;
        }
        for (const { id, decode } of pendingTables) {
          try {
            results.snapshots.set(id, decode(source, pageUrl));
          } catch {
            // Other tables in this same script may still be usable.
          }
        }
        results.retryAt = results.snapshots.size < tables.length ? Date.now() + decodeRetryMs : 0;
      }
      if (flightSignal?.aborted) return;
      for (const { id } of tables) {
        if (results.snapshots.has(id)) {
          lastGoodEntries.set(id, entry.href);
          validatedAt.set(id, Date.now());
        }
      }
      hasNetworkChecked = true;
      entryUrl = entry.href;
      diskOnly = false;
      persistDisk(entry.href, results.snapshots);
    } catch {
      if (flightSignal?.aborted) return;
      hasNetworkChecked = true;
      entryUrl = undefined;
      diskOnly = false;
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

  function startFlight(includeOverview, { background = false, signal } = {}) {
    if (!background) signal?.throwIfAborted();
    let flight = pendingFlight;
    if (flight && !flight.controller.signal.aborted) {
      if (background) flight.background = true;
      else flight.waiters += 1;
    } else {
      const controller = new AbortController();
      flight = {
        controller,
        background,
        waiters: background ? 0 : 1,
        settled: false,
        promise: null,
      };
      pendingFlight = flight;
      flight.promise = check(includeOverview, controller.signal)
        .catch(() => {})
        .finally(() => {
          flight.settled = true;
          if (pendingFlight === flight) pendingFlight = undefined;
        });
    }

    if (background) {
      return flight.promise;
    }

    let released = false;
    const release = (aborted, reason) => {
      if (released) return;
      released = true;
      flight.waiters = Math.max(0, flight.waiters - 1);
      if (aborted && !flight.settled && !flight.background && flight.waiters === 0) {
        if (pendingFlight === flight) pendingFlight = undefined;
        flight.controller.abort(reason);
      }
    };

    if (!signal) {
      return flight.promise.finally(() => release(false));
    }
    if (signal.aborted) {
      const err = abortError(signal);
      release(true, err);
      return Promise.reject(err);
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => {
        const err = abortError(signal);
        release(true, err);
        rejectPromise(err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      flight.promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          resolvePromise(value);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          release(false);
          rejectPromise(error);
        },
      );
    });
  }

  return {
    async read({ revalidate = true, includeOverview = false, refresh = false, signal } = {}) {
      signal?.throwIfAborted();
      await raceWithAbort(ensureHydrated(), signal);
      signal?.throwIfAborted();
      if (!revalidate && !refresh && (contests.some(({ id }) => lastGoodEntries.has(id))
        || (includeOverview && lastGoodEntries.has(overviewTable.id)))) {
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
          startFlight(includeOverview, { background: true });
          return current(includeOverview);
        }
      }
      await startFlight(includeOverview, { background: false, signal });
      signal?.throwIfAborted();
      return current(includeOverview);
    },
    pendingRevalidation: () => pendingFlight?.promise,
    flush: () => cache?.flush?.() ?? Promise.resolve(),
  };
}
