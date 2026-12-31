import { identifier, memberObject, unfreeze } from './static-bundle.js';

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

export function transitiveReferencedIdentifiers(bundle, rootNode, maxHops = 4) {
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

export function hasPeriodQuestionJoin(callable, periodTableName, questionTableName) {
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
