import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildDistCommit } from '../scripts/build-dist-commit.mjs';
import { checkReleaseTag, releaseNotes, requiredFiles, sourceRequiredFiles } from '../scripts/validate-release.mjs';

test('release tags exactly match the package version and only allow stable or beta.N', () => {
  assert.equal(checkReleaseTag('1.0.0', 'v1.0.0'), false);
  assert.equal(checkReleaseTag('1.0.0-beta.1', 'v1.0.0-beta.1'), true);
  for (const version of ['1.0.0-preview.8', '1.0.0-beta', '1.0.0-beta.01', '1.0.0-beta.1.extra', '01.0.0', '1.0.0+build', '1.0.0-rc.1']) {
    assert.throws(() => checkReleaseTag(version, `v${version}`));
  }
  for (const tag of ['main', '1.0.0', 'v1.0.1', '-branch', 'v1.0.0\n', 'v1.0.0; echo bad']) {
    assert.throws(() => checkReleaseTag('1.0.0', tag));
  }
});

test('every previous release participates in monotonic SemVer admission', () => {
  assert.throws(() => checkReleaseTag('0.5.0-beta.99', 'v0.5.0-beta.99', ['v0.5.0-preview.7']));
  assert.equal(checkReleaseTag('0.5.1-beta.1', 'v0.5.1-beta.1', ['v0.5.0-preview.7']), true);
  for (const previous of ['v1.0.0-beta.10', '1.0.0', 'v2.0.0']) {
    assert.throws(() => checkReleaseTag('1.0.0-beta.2', 'v1.0.0-beta.2', ['v0.1.0', previous]));
  }
  assert.equal(checkReleaseTag('1.0.0-beta.10', 'v1.0.0-beta.10', ['v1.0.0-beta.9']), true);
  assert.throws(() => checkReleaseTag('1.0.0', 'v1.0.0', ['v1.0.0']));
  assert.throws(() => checkReleaseTag('1.0.0', 'v1.0.0', ['not-semver']), /Existing release tag not-semver is not a valid SemVer version/);
});

test('Release notes publish both source and built dist commit metadata with a paste-ready Git spec', () => {
  const distSha = 'a'.repeat(40);
  const sourceSha = 'b'.repeat(40);
  assert.equal(
    releaseNotes('# Changes\n', distSha, sourceSha),
    `# Changes\n\nSource commit: ${sourceSha}\nCommit: ${distSha}\nGit spec: github:tjyyy3/dsh-playground#${distSha}\n`,
  );
  for (const invalid of ['main', 'a'.repeat(39), `${distSha}\n`]) {
    assert.throws(() => releaseNotes('Changes', invalid, sourceSha));
    assert.throws(() => releaseNotes('Changes', distSha, invalid));
  }
  assert.ok(requiredFiles.includes('icon.svg'));
  assert.ok(requiredFiles.includes('client.js'));
  assert.ok(sourceRequiredFiles.includes('src/client/index.js'));
  assert.ok(!sourceRequiredFiles.includes('client.js'));
  assert.ok(!requiredFiles.includes('guide/releases.md'));
});

test('workflow validates input before checkout and drafts only pinned commit metadata', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.ok(workflow.indexOf('Validate tag before checkout') < workflow.indexOf('uses: actions/checkout'));
  const bashPattern = workflow.match(/RELEASE_TAG" =~ (.+) \]\]/)[1];
  const pattern = new RegExp(bashPattern);
  for (const tag of ['v1.0.0', 'v1.0.0-beta.0', 'v0.5.1-beta.1']) assert.ok(pattern.test(tag));
  for (const tag of ['main', 'v1.0.0-preview.1', 'v1.0.0-beta.01', 'v01.0.0', 'v1.0.0+build']) assert.ok(!pattern.test(tag));
  assert.match(workflow, /gh api --paginate/);
  assert.match(workflow, /scripts\/build-dist-commit\.mjs/);
  assert.match(workflow, /git push origin "\$dist_sha:refs\/heads\/dist"/);
  assert.match(workflow, /--require-built --tags-file.*--notes-file/);
  assert.match(workflow, /gh release create "\$RELEASE_TAG" compatibility\.json/);
  assert.match(workflow, /--verify-tag --draft --latest=false/);
  assert.doesNotMatch(workflow, /\.tgz|SHA256SUMS|release:pack/);
  const writeJob = workflow.slice(workflow.indexOf('\n  draft:'));
  for (const [, action] of writeJob.matchAll(/uses: ([^\s]+)/g)) assert.match(action, /@[0-9a-f]{40}$/);
  assert.ok([...workflow.matchAll(/run: npm ci(.*)/g)].every((match) => match[1].includes('--ignore-scripts')));
  const testWorkflow = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(testWorkflow, /release:pack|package-release/);
});

test('publish workflow publishes a released commit once with provenance and the matching dist-tag', () => {
  const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const workflow = read('publish.yml');
  assert.match(workflow, /^on:\n  release:\n    types: \[published\]\n\n/m);
  assert.match(workflow, /^permissions:\n  contents: read\n  id-token: write\n\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  const actions = [...workflow.matchAll(/uses: ([^\s]+)/g)].map((match) => match[1]);
  assert.ok(actions.length > 0);
  for (const action of actions) assert.match(action, /@[0-9a-f]{40}$/);
  assert.match(workflow, /== \*-beta\.\* \]\]; then tag=beta; expected=true; else tag=latest; expected=false; fi/);
  const publish = workflow.indexOf('npm publish "$RUNNER_TEMP/playground-package/dsh-playground-$version.tgz" --provenance --access public --tag "$DIST_TAG"');
  assert.ok(publish > 0);
  assert.ok(workflow.indexOf('npm run verify:package -- --output-dir "$RUNNER_TEMP/playground-package"') < publish);
  for (const step of ['npm view "dsh-playground@$version" version', 'skipping publish', "grep -q 'E404'",
    'npm view dsh-playground "dist-tags.$DIST_TAG"', 'compareVersions(next, current) > 0', 'refusing to move it back']) {
    const index = workflow.indexOf(step);
    assert.ok(index > 0 && index < publish, step);
  }
  assert.ok(workflow.indexOf('skipping publish') < workflow.indexOf('"dist-tags.$DIST_TAG"'));
  assert.match(workflow, /grep -qxF "Source commit: \$sha"/);
  assert.match(workflow, /git merge-base --is-ancestor "\$dist_sha" origin\/dist/);
  assert.match(workflow, /test "\$\(git diff --name-only "\$SOURCE_SHA" "\$DIST_SHA"\)" = "client\.js"/);
  assert.match(workflow, /cmp "\$RUNNER_TEMP\/dist-client\.js" client\.js/);
  assert.match(workflow, /runs-on: ubuntu-latest/);
  for (const name of ['test.yml', 'release.yml']) assert.match(read(name), /os: \[[^\]]*ubuntu-latest[^\]]*\]/, name);
});

test('buildDistCommit creates a clean dist commit with client.js, reuses identical builds, and chains parents', (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  mkdirSync(join(root, '_scratch'), { recursive: true });
  const repo = mkdtempSync(join(root, '_scratch', 'dist-commit-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout.trim();
  };
  git('init');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  writeFileSync(join(repo, '.gitignore'), '/client.js\n');
  writeFileSync(join(repo, 'index.js'), 'export const apply = () => {};\n');
  git('add', '.gitignore', 'index.js');
  git('commit', '-m', 'Initial source commit');
  const source1 = git('rev-parse', 'HEAD');

  const bundle1 = '// generated bundle v1\n';
  writeFileSync(join(repo, 'client.js'), bundle1);
  const dist1 = buildDistCommit({ sourceSha: source1, distRef: 'refs/heads/dist', version: '0.8.0-beta.3', cwd: repo });
  assert.match(dist1, /^[0-9a-f]{40}$/);
  git('update-ref', 'refs/heads/dist', dist1);
  assert.equal(git('show', `${dist1}:client.js`) + '\n', bundle1);
  assert.equal(git('show', `${dist1}:index.js`) + '\n', 'export const apply = () => {};\n');
  assert.match(git('show', '-s', '--format=%B', dist1), new RegExp(`Source-Commit: ${source1}`));
  assert.equal(git('rev-parse', 'HEAD'), source1);
  assert.equal(git('status', '--short'), '');

  // Idempotent rerun produces the exact same dist commit SHA.
  const dist1Again = buildDistCommit({ sourceSha: source1, distRef: 'refs/heads/dist', version: '0.8.0-beta.3', cwd: repo });
  assert.equal(dist1Again, dist1);

  // Subsequent release chains onto the previous dist commit as parent.
  writeFileSync(join(repo, 'index.js'), 'export const apply = () => 2;\n');
  git('add', 'index.js');
  git('commit', '-m', 'Second source commit');
  const source2 = git('rev-parse', 'HEAD');
  const bundle2 = '// generated bundle v2\n';
  writeFileSync(join(repo, 'client.js'), bundle2);
  const dist2 = buildDistCommit({ sourceSha: source2, distRef: 'refs/heads/dist', version: '0.8.0-beta.4', cwd: repo });
  assert.notEqual(dist2, dist1);
  assert.equal(git('rev-parse', `${dist2}^`), dist1);
  assert.equal(git('show', `${dist2}:client.js`) + '\n', bundle2);
  assert.match(git('show', '-s', '--format=%B', dist2), new RegExp(`Source-Commit: ${source2}`));
});

test('manifest version is releasable and ships compatibility metadata with the host floor', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const compatibility = JSON.parse(readFileSync(new URL('../compatibility.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => checkReleaseTag(manifest.version, `v${manifest.version}`));
  const minimum = compatibility.supportedHosts.find((host) => host.track === 'minimum');
  assert.equal(manifest.engines.dsh, `>=${minimum.version}`);
  assert.equal(compatibility.recommendedHost, '0.3.0-rc.2');
  assert.ok(compatibility.supportedHosts.some((host) => host.version === compatibility.recommendedHost && host.track === 'recommended'));
  assert.ok(compatibility.supportedHosts.some((host) => host.version === '0.2.2-rc.5'));
  assert.equal(compatibility.schemaVersion, 1);
  assert.ok(Array.isArray(manifest.dsh?.client?.external));
  assert.ok(manifest.dsh.client.external.includes('@deepseek-ai/dsh-client-ui-primitives'));
  assert.equal(manifest.dsh.client.external.includes(manifest.name), false);
  assert.ok(manifest.files.includes('icon.svg'));
  assert.ok(manifest.files.includes('compatibility.json'));
  assert.ok(manifest.files.includes('release-notes/*.md'));
  for (const file of [...requiredFiles, `release-notes/${manifest.version}.md`]) {
    assert.ok(readFileSync(new URL(`../${file}`, import.meta.url)).length > 0, file);
  }
});
