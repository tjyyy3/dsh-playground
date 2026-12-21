import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('Client builds are deterministic and freshness checks detect missing or stale files without overwriting', async (t) => {
  await mkdir(join(root, '_scratch'), { recursive: true });
  const fixture = await mkdtemp(join(root, '_scratch', 'client-build-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  await cp(join(root, 'icon.svg'), join(fixture, 'icon.svg'));
  await cp(join(root, 'node_modules/@lezer'), join(fixture, 'node_modules/@lezer'), { recursive: true });
  await cp(join(root, 'src'), join(fixture, 'src'), { recursive: true });
  await mkdir(join(fixture, 'lib/task'), { recursive: true });
  await cp(join(root, 'lib/task/evidence.js'), join(fixture, 'lib/task/evidence.js'));
  await cp(join(root, 'lib/redaction.js'), join(fixture, 'lib/redaction.js'));
  await cp(join(root, 'lib/links.js'), join(fixture, 'lib/links.js'));
  await cp(join(root, 'lib/authoring-metadata.js'), join(fixture, 'lib/authoring-metadata.js'));
  await cp(join(root, 'lib/authoring-account.js'), join(fixture, 'lib/authoring-account.js'));
  await cp(join(root, 'lib/competitions.js'), join(fixture, 'lib/competitions.js'));
  await cp(join(root, 'lib/release-versions.js'), join(fixture, 'lib/release-versions.js'));
  await mkdir(join(fixture, 'lib/submission'));
  await cp(join(root, 'lib/submission/policy.js'), join(fixture, 'lib/submission/policy.js'));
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
  assert.deepEqual((await readdir(fixture)).sort(), ['client.js', 'icon.svg', 'index.js', 'lib', 'node_modules', 'package.json', 'scripts', 'src']);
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
