import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runInNewContext } from 'node:vm';
import { compareVersions, parseVersion } from '../lib/release-versions.js';
import { requiredFiles } from './validate-release.mjs';

const STABLE_BADGE_RE = /\[!\[Stable\s+([^\]]+)\]\(https:\/\/img\.shields\.io\/badge\/stable-([0-9]+\.[0-9]+\.[0-9]+)-[0-9a-zA-Z]+\)\]\(https:\/\/github\.com\/tjyyy3\/dsh-playground\/releases\/tag\/v([^)]+)\)/;
const BETA_BADGE_RE = /\[!\[Beta\s+([^\]]+)\]\(https:\/\/img\.shields\.io\/badge\/beta-([0-9]+\.[0-9]+\.[0-9]+--[0-9A-Za-z.-]+)-[0-9a-zA-Z]+\)\]\(https:\/\/github\.com\/tjyyy3\/dsh-playground\/releases\/tag\/v([^)]+)\)/;
const AGENTS_STABLE_RE = /`([0-9]+\.[0-9]+\.[0-9]+)`\s+is the latest stable release/;
const AGENTS_BETA_RE = /`([0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z.-]+)`\s+(?:is the latest|was the last) beta release/;

export function extractReadmeBadges(content, filename = 'README.md') {
  assert.equal(typeof content, 'string', `${filename} content must be a string.`);
  const stableMatch = STABLE_BADGE_RE.exec(content);
  assert.ok(stableMatch, `${filename} is missing a valid Stable release badge.`);
  const [, stableAlt, stableBadge, stableTag] = stableMatch;
  assert.equal(stableAlt, stableBadge, `${filename} Stable badge alt (${stableAlt}) differs from badge version (${stableBadge}).`);
  assert.equal(stableBadge, stableTag, `${filename} Stable badge version (${stableBadge}) differs from release tag (v${stableTag}).`);
  const parsedStable = parseVersion(stableBadge);
  assert.ok(parsedStable && parsedStable.prerelease.length === 0, `${filename} Stable badge version (${stableBadge}) must be a stable SemVer.`);

  const betaMatch = BETA_BADGE_RE.exec(content);
  let beta = null;
  if (betaMatch) {
    const [, betaAlt, betaBadgeRaw, betaTag] = betaMatch;
    const betaBadge = betaBadgeRaw.replaceAll('--', '-');
    assert.equal(betaAlt, betaBadge, `${filename} Beta badge alt (${betaAlt}) differs from badge version (${betaBadge}).`);
    assert.equal(betaBadge, betaTag, `${filename} Beta badge version (${betaBadge}) differs from release tag (v${betaTag}).`);
    const parsedBeta = parseVersion(betaBadge);
    assert.ok(parsedBeta && parsedBeta.prerelease.length > 0, `${filename} Beta badge version (${betaBadge}) must be a prerelease SemVer.`);
    beta = betaBadge;
  }

  return { stable: stableBadge, beta };
}

export function verifyVersionConsistency({ version, readme, readmeEn, agentsMd } = {}) {
  const parsed = parseVersion(version);
  assert.ok(parsed, `package.json version (${String(version)}) is not a valid SemVer.`);
  const isPrerelease = parsed.prerelease.length > 0;

  const zhBadges = extractReadmeBadges(readme, 'README.md');
  const enBadges = extractReadmeBadges(readmeEn, 'README.en.md');

  if (!isPrerelease) {
    assert.equal(zhBadges.stable, version, `README.md Stable badge (${zhBadges.stable}) does not match package.json version (${version}).`);
    assert.equal(enBadges.stable, version, `README.en.md Stable badge (${enBadges.stable}) does not match package.json version (${version}).`);
  } else {
    assert.ok(zhBadges.beta, `README.md is missing a Beta release badge for prerelease version ${version}.`);
    assert.ok(enBadges.beta, `README.en.md is missing a Beta release badge for prerelease version ${version}.`);
    assert.equal(zhBadges.beta, version, `README.md Beta badge (${zhBadges.beta}) does not match package.json prerelease version (${version}).`);
    assert.equal(enBadges.beta, version, `README.en.md Beta badge (${enBadges.beta}) does not match package.json prerelease version (${version}).`);
    assert.ok(
      compareVersions(parseVersion(zhBadges.stable), parsed) < 0,
      `README.md Stable badge (${zhBadges.stable}) must be older than prerelease package.json version (${version}).`,
    );
    assert.ok(
      compareVersions(parseVersion(enBadges.stable), parsed) < 0,
      `README.en.md Stable badge (${enBadges.stable}) must be older than prerelease package.json version (${version}).`,
    );
  }

  assert.equal(zhBadges.stable, enBadges.stable, `README.md (${zhBadges.stable}) and README.en.md (${enBadges.stable}) Stable badges differ.`);
  assert.equal(zhBadges.beta, enBadges.beta, `README.md (${zhBadges.beta ?? 'none'}) and README.en.md (${enBadges.beta ?? 'none'}) Beta badges differ.`);

  if (typeof agentsMd === 'string') {
    const agentsStableMatch = AGENTS_STABLE_RE.exec(agentsMd);
    assert.ok(agentsStableMatch, 'AGENTS.md is missing a latest stable release version statement.');
    const agentsStable = agentsStableMatch[1];
    assert.equal(agentsStable, zhBadges.stable, `AGENTS.md latest stable release (${agentsStable}) does not match README Stable badge (${zhBadges.stable}).`);
    if (!isPrerelease) {
      assert.equal(agentsStable, version, `AGENTS.md latest stable release (${agentsStable}) does not match package.json version (${version}).`);
    }

    const agentsBetaMatch = AGENTS_BETA_RE.exec(agentsMd);
    if (isPrerelease) {
      assert.ok(agentsBetaMatch, `AGENTS.md is missing a beta release version statement for ${version}.`);
      assert.equal(agentsBetaMatch[1], version, `AGENTS.md beta release (${agentsBetaMatch[1]}) does not match package.json prerelease version (${version}).`);
    } else if (agentsBetaMatch && zhBadges.beta) {
      assert.equal(agentsBetaMatch[1], zhBadges.beta, `AGENTS.md beta release (${agentsBetaMatch[1]}) does not match README Beta badge (${zhBadges.beta}).`);
    }
  }

  return {
    version,
    channel: isPrerelease ? 'beta' : 'stable',
    stable: zhBadges.stable,
    beta: zhBadges.beta,
  };
}

const isMain = Boolean(process.argv[1]) && (
  process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
    : resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
);

if (isMain) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' } } });
  assert.ok(process.env.npm_execpath, 'Run this check with npm run verify:package.');
  await mkdir(join(root, '_scratch'), { recursive: true });
  const temporary = await mkdtemp(join(root, '_scratch', 'package-check-'));
  const destination = values['output-dir'] ? resolve(values['output-dir']) : temporary;
  await mkdir(destination, { recursive: true });

  function run(command, args) {
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  }

  const npm = (...args) => JSON.parse(run(process.execPath, [process.env.npm_execpath, ...args]));
  try {
    const [preview] = npm('pack', '--dry-run', '--ignore-scripts', '--json');
    const [packed] = npm('pack', '--ignore-scripts', '--json', '--pack-destination', destination);
    const names = (result) => result.files.map((file) => file.path).sort();
    assert.deepEqual(names(packed), names(preview), 'The dry run and packed file lists differ.');
    const tarball = join(destination, packed.filename);
    const unpacked = join(temporary, 'unpacked');
    await mkdir(unpacked);
    run('tar', ['-xzf', tarball, '-C', unpacked]);
    const packageRoot = join(unpacked, 'package');
    const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
    assert.equal(manifest.exports['./client'], './client.js');
    verifyVersionConsistency({
      version: manifest.version,
      readme: await readFile(join(packageRoot, 'README.md'), 'utf8'),
      readmeEn: await readFile(join(packageRoot, 'README.en.md'), 'utf8'),
      agentsMd: await readFile(join(root, 'AGENTS.md'), 'utf8'),
    });
    const shipped = new Set(names(packed));
    const hostModules = (await readdir(join(root, 'lib'), { recursive: true }))
      .filter((name) => name.endsWith('.js')).map((name) => `lib/${name.replaceAll('\\', '/')}`);
    const required = [...requiredFiles, ...hostModules, `release-notes/${manifest.version}.md`];
    for (const file of required) assert.ok(shipped.has(file), `Package is missing ${file}.`);
    for (const file of shipped) {
      assert.doesNotMatch(file, /^(?:src|scripts|test|node_modules)\/|\.map$/, `Unexpected development file ${file}.`);
      assert.deepEqual(await readFile(join(packageRoot, file)), await readFile(join(root, file)), `Packed ${file} differs from the checked file.`);
    }
    const host = await import(pathToFileURL(join(packageRoot, 'index.js')));
    assert.equal(typeof host.apply, 'function', 'The packed Host entry must load.');
    let registration;
    runInNewContext(await readFile(join(packageRoot, 'client.js'), 'utf8'), {
      window: { __ModuleLoader__: { load(value) { registration = value; } } },
    });
    assert.equal(registration?.id, 'dsh-playground');
    const dependencies = new Set();
    const plugin = registration.factory((name) => {
      dependencies.add(name);
      if (name === 'react') return { createElement() {}, createContext() { return { Provider() {} }; } };
      if (name === '@deepseek-ai/dsh-client-ui-primitives') return { Modal() {} };
      if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore() {} };
      assert.fail(`Unexpected Client dependency ${name}.`);
    });
    assert.deepEqual([...dependencies].sort(), ['@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-primitives', 'react']);
    assert.equal(typeof plugin.apply, 'function', 'The factory must return the plugin directly.');
    assert.ok(Array.isArray(plugin.inject));
    assert.equal(plugin.default, undefined);
    console.log(`Verified ${packed.filename}: ${shipped.size} files, release version/badges (${manifest.version}), packed Host imports, Client loader, and resource bytes.`);
    if (values['output-dir']) console.log(`Verified tarball: ${tarball}`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
