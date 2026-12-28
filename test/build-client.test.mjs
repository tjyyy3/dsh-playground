import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { minifyEmbeddedCss } from '../scripts/build-client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('Client builds are deterministic and freshness checks detect missing or stale files without overwriting', async (t) => {
  await mkdir(join(root, '_scratch'), { recursive: true });
  const fixture = await mkdtemp(join(root, '_scratch', 'client-build-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  await cp(join(root, 'icon.svg'), join(fixture, 'icon.svg'));
  await cp(join(root, 'src'), join(fixture, 'src'), { recursive: true });
  await mkdir(join(fixture, 'lib/task'), { recursive: true });
  await cp(join(root, 'lib/task/evidence.js'), join(fixture, 'lib/task/evidence.js'));
  await cp(join(root, 'lib/redaction.js'), join(fixture, 'lib/redaction.js'));
  await cp(join(root, 'lib/links.js'), join(fixture, 'lib/links.js'));
  await cp(join(root, 'lib/authoring-metadata.js'), join(fixture, 'lib/authoring-metadata.js'));
  await cp(join(root, 'lib/authoring-account.js'), join(fixture, 'lib/authoring-account.js'));
  await cp(join(root, 'lib/competitions.js'), join(fixture, 'lib/competitions.js'));
  await cp(join(root, 'lib/release-versions.js'), join(fixture, 'lib/release-versions.js'));
  await mkdir(join(fixture, 'lib/host'));
  await cp(join(root, 'lib/host/compatibility.js'), join(fixture, 'lib/host/compatibility.js'));
  await cp(join(root, 'lib/score-optimization.js'), join(fixture, 'lib/score-optimization.js'));
  await mkdir(join(fixture, 'lib/submission'));
  await cp(join(root, 'lib/submission/policy.js'), join(fixture, 'lib/submission/policy.js'));
  await cp(join(root, 'lib/submission/activity.js'), join(fixture, 'lib/submission/activity.js'));
  await mkdir(join(fixture, 'scripts'));
  await cp(join(root, 'scripts/build-client.mjs'), join(fixture, 'scripts/build-client.mjs'));
  await writeFile(join(fixture, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(fixture, 'index.js'), 'Host sentinel\n');
  const run = (...args) => spawnSync(process.execPath, ['scripts/build-client.mjs', ...args], {
    cwd: fixture, encoding: 'utf8', windowsHide: true,
  });
  const build = () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
  };
  assert.notEqual(run('--check').status, 0);
  build();
  const generated = await readFile(join(fixture, 'client.js'), 'utf8');
  assert.equal(generated, (await readFile(join(root, 'client.js'), 'utf8')).replace(/\r\n/g, '\n'));
  build();
  assert.equal(await readFile(join(fixture, 'client.js'), 'utf8'), generated);
  assert.equal(await readFile(join(fixture, 'index.js'), 'utf8'), 'Host sentinel\n');
  assert.deepEqual((await readdir(fixture)).sort(), ['client.js', 'icon.svg', 'index.js', 'lib', 'package.json', 'scripts', 'src']);
  assert.equal(generated.includes(root), false);
  assert.equal(generated.includes(fixture), false);
  assert.equal(run('--check').status, 0);

  await writeFile(join(fixture, 'client.js'), generated + '\n// stale output\n');
  assert.notEqual(run('--check').status, 0);
  assert.match(await readFile(join(fixture, 'client.js'), 'utf8'), /stale output/);
  build();
  const sourcePath = join(fixture, 'src/client/dsh.js');
  const source = await readFile(sourcePath, 'utf8');
  const changed = source.replace("label: () => 'Playground'", "label: () => 'Changed fixture'");
  assert.notEqual(changed, source);
  await writeFile(sourcePath, changed);
  assert.notEqual(run('--check').status, 0);
  assert.equal(await readFile(join(fixture, 'client.js'), 'utf8'), generated);
  build();
  assert.notEqual(await readFile(join(fixture, 'client.js'), 'utf8'), generated);
  assert.equal(run('--check').status, 0);
});

test('test and delivery paths explicitly build and verify the delivery package after script-free install', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.match(manifest.scripts.test, /^npm run build:client && npm run check:client &&/);
  assert.match(manifest.scripts['verify:package'], /^npm run build:client && npm run check:client &&/);
  for (const name of ['test', 'release', 'publish']) {
    const workflow = await readFile(join(root, '.github/workflows', `${name}.yml`), 'utf8');
    assert.match(workflow, /npm ci --ignore-scripts/);
    assert.ok(workflow.indexOf('npm ci --ignore-scripts') < workflow.indexOf('npm test'));
    assert.ok(workflow.indexOf('npm test') < workflow.indexOf('npm run verify:package'));
  }
});

test('static CSS template literals are minified and shrink without breaking the module', async () => {
  const source = [
    'export const css = `',
    '  .pg-a { color: red; margin: 0px 0px 0px 0px; }',
    '  .pg-b { display: flex; gap: 8px; }',
    '`;',
  ].join('\n');
  const result = await minifyEmbeddedCss(source);
  assert.ok(result.length < source.length);
  assert.match(result, /^export const css = "\.pg-a\{color:red;margin:0\}\.pg-b\{display:flex;gap:8px\}/);
  assert.doesNotMatch(result, /\n  \.pg-/);
});

test('template literals with ${...} interpolation are preserved byte-for-byte', async () => {
  const source = [
    'const gap = 8;',
    'export const css = `',
    '  .pg-a { width: calc(100% - ${gap}px); }',
    '`;',
  ].join('\n');
  assert.equal(await minifyEmbeddedCss(source), source);
});

test('CSS escapes and functional notation survive minification without corruption', async () => {
  const source = [
    'export const css = `',
    '  .pg-item::before { content: "\\\\2022"; width: calc(100% - 16px); background: url(data:image/svg+xml,%3Csvg%3E%3C/svg%3E); color: color-mix(in srgb, red 50%, blue); }',
    '`;',
  ].join('\n');
  const result = await minifyEmbeddedCss(source);
  assert.ok(result.includes('content:'));
  assert.ok(result.includes('\u2022'), 'the "\\\\2022" CSS escape should decode to a bullet without losing its backslash');
  assert.doesNotMatch(result, /content:[^;]*2022[^;]*/);
  assert.ok(result.includes('width:calc(100% - 16px)'));
  assert.ok(result.includes('background:url(data:image/svg+xml,%3Csvg%3E%3C/svg%3E)'));
  assert.ok(result.includes('color:color-mix(in srgb,red 50%,blue)'));
});

test('non-CSS static templates, strings, comments and regexes are left untouched', async () => {
  const source = [
    "const verb = `hello world`;",
    "const quoted = 'a ` backtick and \\\\ slash';",
    '/* a comment with a ` backtick */',
    'const re = /`not a template`/;',
    'export const css = `',
    '  .pg-a { color: rgb(1 2 3); }',
    '`;',
  ].join('\n');
  const result = await minifyEmbeddedCss(source);
  assert.ok(result.includes('`hello world`'));
  assert.ok(result.includes('a ` backtick and \\\\ slash'));
  assert.ok(result.includes('/* a comment with a ` backtick */'));
  assert.ok(result.includes('/`not a template`/'));
  assert.ok(result.includes('.pg-a{color:#010203}'));
});

test('CSS minification is byte-for-byte deterministic across repeated runs', async () => {
  const source = [
    'export const css = `',
    '  @media (min-width: 600px) { .pg-a { color: var(--pg-accent); } }',
    '  .pg-b { animation: pg-spin 1s linear infinite; }',
    '`;',
  ].join('\n');
  const first = await minifyEmbeddedCss(source);
  assert.equal(await minifyEmbeddedCss(source), first);

  assert.match(first, /@media\(min-width:600px\)\{\.pg-a\{color:var\(--pg-accent\)\}\}/);
});

test('tags, nested substitutions, regexes and division preserve their JS context', async () => {
  const prefix = [
    'const aCss = css`.a { color: red; }`;',
    'const bCss = String.raw /* tag */ `.b { content: "\\2022"; }`;',
    'const cCss = getTag()`.c { color: blue; }`;',
    'const dCss = `${foo(`bar${/}/.test(x)}`)} .d { color: red; }`;',
    'function f() { return /`.a { color: red; }`/; }',
    'const ratio = n++ / 2; // `',
    "const text = 'it\\'s `';",
    'const other = ".a \\" `";',
    'const message = `hello { world: yes; }`;',
  ].join('\n') + '\n';
  const result = await minifyEmbeddedCss(prefix + 'const css = `.ok { color: red; }`;');
  assert.ok(result.startsWith(prefix));
  assert.ok(result.includes('.ok{color:red}'));
});

test('JS cooks escapes and line endings before CSS parsing and rejects invalid escapes', async () => {
  const sheet = raw => minifyEmbeddedCss('const css = `' + raw + '`;');
  const expected = await sheet('.a { color: red; }');
  for (const newline of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    assert.equal(await sheet('.\\x61 { co\\' + newline + 'lor: \\u0072\\u{65}d; }'), expected);
  }
  for (const escape of ['\\01', '\\8', '\\xZ', '\\uZZZZ', '\\u{110000}']) {
    await assert.rejects(sheet('.a { content: "' + escape + '"; }'), SyntaxError);
  }
  assert.equal(await sheet('.a { content: "\\0"; }'), await sheet('.a { content: "\\x00"; }'));
});

test('CSS warnings leave the original template intact', async () => {
  const source = 'const css = `.a { color red; }`;';
  assert.equal(await minifyEmbeddedCss(source), source);
});

test('container queries, custom properties and keyframes survive together', async () => {
  const result = await minifyEmbeddedCss('const css = `@container (width > 1px) { .a { --gap: 2px; width: calc(100% - var(--gap)); } } @keyframes spin { to { opacity: 0; } }`;');
  assert.match(result, /@container.*--gap: 2px;.*calc\(100% - var\(--gap\)\).*@keyframes spin/);
});
