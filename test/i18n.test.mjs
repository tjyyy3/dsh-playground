import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_DIR = path.join(ROOT, 'src', 'client');
const CJK_RE = /[\u4e00-\u9fff]/;

// Files whose own bilingual tables are verified by dedicated dictionary/map tests below.
const DICTIONARY_FILES = new Set([
  'src/client/shared/locale.js',
  'src/client/controller/messages.js',
]);

// Minimal, documented literal exceptions outside msg(zh, en) and bilingual tuples.
const ALLOWED_LITERALS = new Map([
  // Autonym for the Chinese language picker option (always shown as "中文").
  ['src/client/settings/appearance.js', new Set(['中文'])],
  // URL anchor pointing to the Chinese README section.
  ['src/client/shared/help.js', new Set(['/blob/main/README.md#让主控处理一道题'])],
  // Host caption prefix used with `.slice('上次运行：'.length)` when translating host captions.
  ['src/client/controller/task-caption.js', new Set(['上次运行：'])],
]);

// Sinks whose string payloads are translated through `controllerMessage(...)` before rendering.
const CONTROLLER_MESSAGE_SINKS = new Map([
  ['src/client/controller/index.js', new Set(['controllerMessage', 'setError', 'setTaskActionStatus', 'setDispatchState'])],
  ['src/client/tasks/start.js', new Set(['controllerMessage'])],
]);

const MATCHER_METHODS = new Set([
  'replace', 'replaceAll', 'startsWith', 'endsWith', 'includes', 'indexOf', 'lastIndexOf', 'split',
]);

function relPath(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function listJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listJsFiles(full));
    else if (entry.name.endsWith('.js')) results.push(full);
  }
  return results.sort();
}

function parseSource(source) {
  return parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
}

function parseModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  return { source, ast: parseSource(source) };
}

function walkAst(node, visitor, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  if (visitor(node, ancestors) === false) return;
  ancestors.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === 'object' && child.type) walkAst(child, visitor, ancestors);
      }
    } else if (value && typeof value === 'object' && value.type) {
      walkAst(value, visitor, ancestors);
    }
  }
  ancestors.pop();
}

function flattenJson(obj, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenJson(value, full, out);
    } else {
      out.set(full, value);
    }
  }
  return out;
}

function objectKeyName(prop) {
  if (prop.computed) return null;
  if (prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'Literal') return String(prop.key.value);
  return null;
}

function flattenAstObject(objExpr, prefix = '', out = new Map()) {
  assert.equal(objExpr.type, 'ObjectExpression', `expected object literal at ${prefix || 'root'}`);
  for (const prop of objExpr.properties) {
    assert.equal(prop.type, 'Property', `unexpected property type ${prop.type} in ${prefix || 'root'}`);
    const key = objectKeyName(prop);
    assert.ok(key !== null, `computed key not allowed in locale dictionary at ${prefix || 'root'}`);
    const full = prefix ? `${prefix}.${key}` : key;
    if (prop.value.type === 'ObjectExpression') {
      flattenAstObject(prop.value, full, out);
    } else {
      assert.equal(prop.value.type, 'Literal', `non-literal locale value at ${full}`);
      out.set(full, prop.value.value);
    }
  }
  return out;
}

function loadControllerMessages() {
  const filePath = path.join(ROOT, 'src', 'client', 'controller', 'messages.js');
  const { ast } = parseModule(filePath);
  const map = new Map();
  const duplicates = [];
  walkAst(ast, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.name === 'controllerMessages') {
      assert.equal(node.init?.type, 'NewExpression');
      const entries = node.init.arguments[0];
      assert.equal(entries?.type, 'ArrayExpression');
      for (const el of entries.elements) {
        assert.equal(el?.type, 'ArrayExpression');
        assert.equal(el.elements.length, 2);
        const [zhNode, enNode] = el.elements;
        assert.equal(zhNode?.type, 'Literal');
        assert.equal(enNode?.type, 'Literal');
        assert.equal(typeof zhNode.value, 'string');
        assert.equal(typeof enNode.value, 'string');
        if (map.has(zhNode.value)) duplicates.push(zhNode.value);
        map.set(zhNode.value, enNode.value);
      }
    }
  });
  return { map, duplicates };
}

function isStringLiteral(node) {
  return node?.type === 'Literal' && typeof node.value === 'string';
}

function templateHasCjk(node) {
  return node?.type === 'TemplateLiteral'
    && node.quasis.some((q) => CJK_RE.test(q.value.cooked ?? q.value.raw));
}

function isNonEmptyNoCjkTextExpr(node) {
  if (!node) return false;
  if (isStringLiteral(node)) return node.value.trim().length > 0 && !CJK_RE.test(node.value);
  if (node.type === 'TemplateLiteral') {
    const hasText = node.expressions.length > 0
      || node.quasis.some((q) => (q.value.cooked ?? q.value.raw).trim().length > 0);
    return hasText && !templateHasCjk(node);
  }
  return false;
}

function isEmptyTextLiteral(node) {
  if (isStringLiteral(node)) return node.value.trim().length === 0;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.every((q) => (q.value.cooked ?? q.value.raw).trim().length === 0);
  }
  return false;
}

function isLanguageEnTest(testNode) {
  if (!testNode || testNode.type !== 'BinaryExpression') return false;
  if (testNode.operator !== '===' && testNode.operator !== '==') return false;
  const check = (left, right) => {
    if (!isStringLiteral(right) || right.value !== 'en') return false;
    if (left.type === 'Identifier' && left.name === 'language') return true;
    if (left.type === 'CallExpression' && left.callee.type === 'Identifier'
      && (left.callee.name === 'currentLanguage' || left.callee.name === 'currentHostLanguage')) {
      return true;
    }
    return false;
  };
  return check(testNode.left, testNode.right) || check(testNode.right, testNode.left);
}

function isMatcherOrComparisonContext(node, ancestors) {
  const parent = ancestors[ancestors.length - 1];
  if (!parent) return false;
  if (parent.type === 'BinaryExpression' && (parent.operator === '===' || parent.operator === '!==' || parent.operator === '==' || parent.operator === '!=')) {
    return true;
  }
  if (parent.type === 'CallExpression'
    && parent.callee.type === 'MemberExpression'
    && !parent.callee.computed
    && parent.callee.property.type === 'Identifier'
    && MATCHER_METHODS.has(parent.callee.property.name)
    && parent.arguments[0] === node) {
    return true;
  }
  if (parent.type === 'ArrayExpression') {
    const grand = ancestors[ancestors.length - 2];
    const great = ancestors[ancestors.length - 3];
    if (grand?.type === 'MemberExpression' && grand.object === parent
      && !grand.computed && grand.property.type === 'Identifier' && grand.property.name === 'includes'
      && great?.type === 'CallExpression' && great.callee === grand) {
      return true;
    }
  }
  return false;
}

function findEnclosingMsgArg(ancestors, leaf) {
  let child = leaf;
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const curr = ancestors[i];
    if (curr.type === 'CallExpression' && curr.callee.type === 'Identifier' && curr.callee.name === 'msg') {
      const argIndex = curr.arguments.indexOf(child);
      if (argIndex !== -1) return { call: curr, argIndex };
    }
    child = curr;
  }
  return null;
}

function findEnclosingBilingualTuple(node, ancestors) {
  const parent = ancestors[ancestors.length - 1];
  if (parent?.type !== 'ArrayExpression') return null;
  const idx = parent.elements.indexOf(node);
  if (parent.elements.length === 2 && idx === 0 && isNonEmptyNoCjkTextExpr(parent.elements[1])) {
    return { pair: parent, enNode: parent.elements[1] };
  }
  if (parent.elements.length === 3 && idx === 1 && isNonEmptyNoCjkTextExpr(parent.elements[2])) {
    return { pair: parent, enNode: parent.elements[2] };
  }
  return null;
}

function isEnclosingLanguageConditionalZhBranch(node, ancestors) {
  let child = node;
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const curr = ancestors[i];
    if (curr.type === 'ConditionalExpression' && isLanguageEnTest(curr.test)
      && curr.alternate === child && !isEmptyTextLiteral(curr.consequent)) {
      return true;
    }
    child = curr;
  }
  return false;
}

function isInsideControllerMessageSink(ancestors, allowedSinks) {
  if (!allowedSinks) return false;
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const curr = ancestors[i];
    if (curr.type === 'CallExpression' && curr.callee.type === 'Identifier' && allowedSinks.has(curr.callee.name)) {
      return true;
    }
  }
  return false;
}

function scanClientAst(rel, ast, controllerMessages) {
  const issues = [];
  const isDictionaryFile = DICTIONARY_FILES.has(rel);
  const allowedLiterals = ALLOWED_LITERALS.get(rel);
  const allowedSinks = CONTROLLER_MESSAGE_SINKS.get(rel);

  walkAst(ast, (node, ancestors) => {
    // 1. Validate every msg(...) call across all client files (including dictionary helpers).
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'msg') {
      const line = node.loc.start.line;
      if (node.arguments.length === 1 && node.arguments[0].type === 'SpreadElement') {
        return;
      }
      if (node.arguments.length !== 2 || node.arguments.some((arg) => arg.type === 'SpreadElement')) {
        issues.push(`${rel}:${line} msg() must take 2 arguments (or a single ...pair spread), got ${node.arguments.length}`);
        return;
      }
      const [zhArg, enArg] = node.arguments;
      if (isEmptyTextLiteral(zhArg) || isEmptyTextLiteral(enArg)) {
        issues.push(`${rel}:${line} msg() arguments must not be empty strings`);
      }
      if (isStringLiteral(zhArg) && isStringLiteral(enArg)
        && CJK_RE.test(zhArg.value) && zhArg.value === enArg.value) {
        issues.push(`${rel}:${line} msg() has identical Chinese text in both arguments: ${JSON.stringify(enArg.value)}`);
      }
      return;
    }

    // 2. Validate language === 'en' ? en : zh conditionals have no CJK or empty English in the consequent.
    if (node.type === 'ConditionalExpression' && isLanguageEnTest(node.test)) {
      const line = node.loc.start.line;
      if (isEmptyTextLiteral(node.consequent)) {
        issues.push(`${rel}:${line} English branch of language conditional must not be empty`);
      }
      if (isStringLiteral(node.consequent) && CJK_RE.test(node.consequent.value)
        && !(allowedLiterals?.has(node.consequent.value))) {
        issues.push(`${rel}:${line} English branch of language conditional contains CJK: ${JSON.stringify(node.consequent.value)}`);
      }
      if (templateHasCjk(node.consequent)) {
        issues.push(`${rel}:${line} English branch of language conditional template contains CJK`);
      }
    }

    if (isDictionaryFile) return;

    // 3. Inspect every string literal and template literal containing CJK.
    const isStr = isStringLiteral(node) && CJK_RE.test(node.value);
    const isTpl = templateHasCjk(node);
    if (!isStr && !isTpl) return;

    const line = node.loc.start.line;
    const sample = isStr ? JSON.stringify(node.value) : '<template>';

    if (isMatcherOrComparisonContext(node, ancestors)) return;

    const enclosingMsg = findEnclosingMsgArg(ancestors, node);
    if (enclosingMsg) {
      if (enclosingMsg.argIndex === 0) return;
      if (enclosingMsg.argIndex === 1) {
        if (isStr && allowedLiterals?.has(node.value)) return;
        issues.push(`${rel}:${line} CJK found in English (2nd) argument of msg(): ${sample}`);
        return;
      }
    }

    if (findEnclosingBilingualTuple(node, ancestors)) return;
    if (isEnclosingLanguageConditionalZhBranch(node, ancestors)) return;
    if (isStr && allowedLiterals?.has(node.value)) return;
    if (isStr && controllerMessages.has(node.value) && isInsideControllerMessageSink(ancestors, allowedSinks)) return;

    issues.push(`${rel}:${line} raw CJK literal outside msg(zh, en): ${sample}`);
  });

  return issues;
}

test('locale/zh.json and locale/en.json have matching keys and valid bilingual strings', () => {
  const zh = flattenJson(JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', 'zh.json'), 'utf8')));
  const en = flattenJson(JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', 'en.json'), 'utf8')));

  assert.deepEqual([...zh.keys()].sort(), [...en.keys()].sort(), 'locale/zh.json and locale/en.json keys must match');
  for (const [key, value] of zh) {
    assert.equal(typeof value, 'string', `locale/zh.json ${key} must be a string`);
    assert.ok(value.trim().length > 0, `locale/zh.json ${key} must be non-empty`);
  }
  for (const [key, value] of en) {
    assert.equal(typeof value, 'string', `locale/en.json ${key} must be a string`);
    assert.ok(value.trim().length > 0, `locale/en.json ${key} must be non-empty`);
    assert.ok(!CJK_RE.test(value), `locale/en.json ${key} must not contain CJK: ${value}`);
  }
});

test('src/client/shared/locale.js zh and en dictionaries have strict key parity and valid strings', () => {
  const { ast } = parseModule(path.join(ROOT, 'src', 'client', 'shared', 'locale.js'));
  let localesInit = null;
  walkAst(ast, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.name === 'locales') {
      localesInit = node.init;
    }
  });
  assert.ok(localesInit?.type === 'ObjectExpression', 'locales object must exist in src/client/shared/locale.js');

  const topProps = new Map(localesInit.properties.map((p) => [objectKeyName(p), p.value]));
  assert.deepEqual([...topProps.keys()].sort(), ['en', 'zh']);

  const zhFlat = flattenAstObject(topProps.get('zh'));
  const enFlat = flattenAstObject(topProps.get('en'));

  // `locales.en.groupNames` is an intentional en-only lookup translating platform Chinese group names.
  const enSharedKeys = [...enFlat.keys()].filter((k) => !k.startsWith('groupNames.')).sort();
  const zhSharedKeys = [...zhFlat.keys()].sort();
  assert.deepEqual(enSharedKeys, zhSharedKeys, 'locales.zh and locales.en shared key sets must match');

  for (const [key, value] of zhFlat) {
    assert.equal(typeof value, 'string', `locales.zh.${key} must be a string`);
    assert.ok(value.trim().length > 0, `locales.zh.${key} must be non-empty`);
  }
  for (const [key, value] of enFlat) {
    assert.equal(typeof value, 'string', `locales.en.${key} must be a string`);
    assert.ok(value.trim().length > 0, `locales.en.${key} must be non-empty`);
    assert.ok(!CJK_RE.test(value), `locales.en.${key} must not contain CJK: ${value}`);
  }
});

test('src/client/**/*.js msg() calls are well-formed and no raw Chinese UI literals leak outside msg()', () => {
  const { map: controllerMessages } = loadControllerMessages();
  const issues = [];

  for (const filePath of listJsFiles(CLIENT_DIR)) {
    const rel = relPath(filePath);
    const { ast } = parseModule(filePath);
    issues.push(...scanClientAst(rel, ast, controllerMessages));
  }

  assert.deepEqual(issues, [], `i18n AST violations:\n${issues.join('\n')}`);
});

test('i18n AST scanner rejects malformed msg() calls and raw Chinese UI literals', () => {
  const emptyMap = new Map();
  const badSnippets = [
    ['single-arg msg()', `const a = msg('只有中文');`],
    ['empty English arg', `const a = msg('中文', '');`],
    ['identical Chinese in both args', `const a = msg('中文', '中文');`],
    ['swapped msg(en, zh)', `const a = msg('English', '中文');`],
    ['CJK in English template', 'const a = msg(`共 ${n} 项`, `共 ${n} items`);'],
    ['raw CJK literal outside msg()', `const a = h('p', null, '未翻译中文');`],
    ['raw CJK template outside msg()', 'const a = h("p", null, `第 ${n} 页`);'],
    ['bilingual tuple with Chinese in English slot', `const a = ['正在加载', '正在加载'];`],
    ['language conditional with CJK in English branch', `const a = language === 'en' ? '英文混了中文' : '中文';`],
    ['language conditional with empty English branch', `const a = language === 'en' ? '' : '中文';`],
  ];

  for (const [label, code] of badSnippets) {
    const found = scanClientAst('src/client/synthetic.js', parseSource(code), emptyMap);
    assert.ok(found.length > 0, `expected AST scanner to flag: ${label}`);
  }
});

test('Host blocked() Chinese messages in lib/controller/{handoff,lifecycle}.js are covered by src/client/controller/messages.js', () => {
  const { map: controllerMessages, duplicates } = loadControllerMessages();
  assert.deepEqual(duplicates, [], `duplicate keys in controllerMessages: ${duplicates.join(', ')}`);
  assert.ok(controllerMessages.size > 0, 'controllerMessages must not be empty');

  for (const [zh, en] of controllerMessages) {
    assert.ok(zh.trim().length > 0, 'controllerMessages key must be non-empty');
    assert.ok(en.trim().length > 0, `controllerMessages English value for "${zh}" must be non-empty`);
    assert.ok(!CJK_RE.test(en), `controllerMessages English value for "${zh}" must not contain CJK: ${en}`);
  }

  const missing = [];
  let checked = 0;

  for (const rel of ['lib/controller/handoff.js', 'lib/controller/lifecycle.js']) {
    const { ast } = parseModule(path.join(ROOT, rel));
    walkAst(ast, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'blocked') return;
      const line = node.loc.start.line;
      const reasonArg = node.arguments[1];
      assert.ok(isStringLiteral(reasonArg), `${rel}:${line} blocked() reason must be a string literal`);
      checked += 1;
      if (CJK_RE.test(reasonArg.value) && !controllerMessages.has(reasonArg.value)) {
        missing.push(`${rel}:${line} ${JSON.stringify(reasonArg.value)}`);
      }
    });
  }

  assert.ok(checked > 0, 'expected to inspect blocked() calls in handoff.js and lifecycle.js');
  assert.deepEqual(missing, [], `unmapped Host blocked() messages:\n${missing.join('\n')}`);
});
