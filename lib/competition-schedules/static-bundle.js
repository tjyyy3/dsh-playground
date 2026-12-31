import { parse } from 'acorn';

const MAX_RESOLVE_DEPTH = 16;

export function identifier(node, name) {
  return node?.type === 'Identifier' && node.name === name;
}

export function memberObject(node, name) {
  if (node?.type === 'MemberExpression' && !node.computed && !node.optional && identifier(node.property, name)) {
    return node.object;
  }
}

export function callReceiver(node, name) {
  if (node?.type === 'CallExpression' && !node.optional && node.arguments.length === 1) {
    return memberObject(node.callee, name);
  }
}

export function unfreeze(node) {
  return identifier(callReceiver(node, 'freeze'), 'Object') ? node.arguments[0] : node;
}

export function propertyName(node) {
  if (node?.type !== 'Property' || node.computed || node.method || node.kind !== 'init') return undefined;
  if (node.key.type === 'Identifier') return node.key.name;
  if (typeof node.key.value === 'string') return node.key.value;
}

export function fieldsOf(node) {
  if (node?.type !== 'ObjectExpression') throw new Error('Expected a static record');
  const fields = new Map();
  for (const property of node.properties) {
    const key = propertyName(property);
    if (key === undefined || fields.has(key)) throw new Error('Ambiguous record property');
    fields.set(key, property.value);
  }
  return fields;
}

export function arrayElements(node) {
  if (node?.type !== 'ArrayExpression') throw new Error('Expected a static array');
  return node.elements;
}

export function staticProperty(objectNode, key) {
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

export function parseStaticBundle(bundle) {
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

export function recordTables({ bindings, resolve }, keys) {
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

export function recordTable(bundle, keys) {
  const tables = recordTables(bundle, keys);
  if (tables.length !== 1) throw new Error('Expected one static record table');
  return tables[0].elements;
}
