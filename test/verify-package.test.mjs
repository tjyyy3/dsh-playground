import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { extractReadmeBadges, verifyVersionConsistency } from '../scripts/verify-package.mjs';

function makeReadme({ stable = '0.9.0', beta = '0.9.0-beta.3', stableAlt = stable, stableTag = stable, betaAlt = beta, betaTag = beta } = {}) {
  const lines = [
    '# Playground Workbench',
    stable
      ? `[![Stable ${stableAlt}](https://img.shields.io/badge/stable-${stable}-2563eb)](https://github.com/tjyyy3/dsh-playground/releases/tag/v${stableTag})`
      : '',
    beta
      ? `[![Beta ${betaAlt}](https://img.shields.io/badge/beta-${beta.replaceAll('-', '--')}-0ea5e9)](https://github.com/tjyyy3/dsh-playground/releases/tag/v${betaTag})`
      : '',
  ];
  return lines.filter(Boolean).join('\n');
}

function makeAgents({ stable = '0.9.0', beta = '0.9.0-beta.3', betaVerb = 'was the last' } = {}) {
  return `Version \`0.6.0\` was the first stable release, \`${stable}\` is the latest stable release on npm under the \`latest\` dist-tag, and \`${beta}\` ${betaVerb} beta release on \`beta\`.`;
}

test('repository package.json, README.md, README.en.md, and AGENTS.md are version-consistent', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const readmeEn = readFileSync(new URL('../README.en.md', import.meta.url), 'utf8');
  const agentsMd = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');

  const summary = verifyVersionConsistency({
    version: manifest.version,
    readme,
    readmeEn,
    agentsMd,
  });

  assert.equal(summary.version, manifest.version);
  if (summary.channel === 'stable') {
    assert.equal(summary.stable, manifest.version);
  } else {
    assert.equal(summary.channel, 'beta');
    assert.equal(summary.beta, manifest.version);
    assert.equal(Boolean(summary.stable), true);
  }
});

test('stable release passes when README.md, README.en.md, and AGENTS.md match package.json', () => {
  const readme = makeReadme({ stable: '1.2.0', beta: '1.2.0-beta.2' });
  const result = verifyVersionConsistency({
    version: '1.2.0',
    readme,
    readmeEn: readme,
    agentsMd: makeAgents({ stable: '1.2.0', beta: '1.2.0-beta.2' }),
  });
  assert.deepEqual(result, {
    version: '1.2.0',
    channel: 'stable',
    stable: '1.2.0',
    beta: '1.2.0-beta.2',
  });

  const withoutBeta = makeReadme({ stable: '1.2.0', beta: null });
  const resultNoBeta = verifyVersionConsistency({
    version: '1.2.0',
    readme: withoutBeta,
    readmeEn: withoutBeta,
    agentsMd: 'Version `1.2.0` is the latest stable release on npm.',
  });
  assert.deepEqual(resultNoBeta, {
    version: '1.2.0',
    channel: 'stable',
    stable: '1.2.0',
    beta: null,
  });
});

test('prerelease version passes when beta badges match package.json and stable badge is an older stable release', () => {
  const readme = makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.1' });
  const result = verifyVersionConsistency({
    version: '0.10.0-beta.1',
    readme,
    readmeEn: readme,
    agentsMd: makeAgents({ stable: '0.9.0', beta: '0.10.0-beta.1', betaVerb: 'is the latest' }),
  });
  assert.deepEqual(result, {
    version: '0.10.0-beta.1',
    channel: 'beta',
    stable: '0.9.0',
    beta: '0.10.0-beta.1',
  });
});

test('detects stale stable badge drift in README.md or README.en.md', () => {
  assert.throws(
    () => verifyVersionConsistency({
      version: '0.9.0',
      readme: makeReadme({ stable: '0.8.0', beta: '0.9.0-beta.3' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      agentsMd: makeAgents({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
    }),
    /README\.md Stable badge \(0\.8\.0\) does not match package\.json version \(0\.9\.0\)/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: '0.9.0',
      readme: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      readmeEn: makeReadme({ stable: '0.8.0', beta: '0.9.0-beta.3' }),
      agentsMd: makeAgents({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
    }),
    /README\.en\.md Stable badge \(0\.8\.0\) does not match package\.json version \(0\.9\.0\)/,
  );
});

test('detects internal badge drift between alt text, shields URL, and GitHub release tag', () => {
  assert.throws(
    () => extractReadmeBadges(makeReadme({ stable: '0.9.0', stableAlt: '0.8.0', stableTag: '0.9.0' }), 'README.md'),
    /Stable badge alt \(0\.8\.0\) differs from badge version \(0\.9\.0\)/,
  );
  assert.throws(
    () => extractReadmeBadges(makeReadme({ stable: '0.9.0', stableAlt: '0.9.0', stableTag: '0.8.0' }), 'README.en.md'),
    /Stable badge version \(0\.9\.0\) differs from release tag \(v0\.8\.0\)/,
  );
  assert.throws(
    () => extractReadmeBadges(makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.1', betaTag: '0.10.0-beta.2' }), 'README.md'),
    /Beta badge version \(0\.10\.0-beta\.1\) differs from release tag \(v0\.10\.0-beta\.2\)/,
  );
});

test('detects prerelease beta badge drift, missing beta badge, or invalid stable version order', () => {
  assert.throws(
    () => verifyVersionConsistency({
      version: '0.10.0-beta.2',
      readme: makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.1' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.2' }),
      agentsMd: makeAgents({ stable: '0.9.0', beta: '0.10.0-beta.2', betaVerb: 'is the latest' }),
    }),
    /README\.md Beta badge \(0\.10\.0-beta\.1\) does not match package\.json prerelease version \(0\.10\.0-beta\.2\)/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: '0.10.0-beta.2',
      readme: makeReadme({ stable: '0.9.0', beta: null }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: null }),
    }),
    /README\.md is missing a Beta release badge for prerelease version 0\.10\.0-beta\.2/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: '0.9.0-beta.3',
      readme: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
    }),
    /README\.md Stable badge \(0\.9\.0\) must be older than prerelease package\.json version \(0\.9\.0-beta\.3\)/,
  );
});

test('detects cross-README beta mismatch and AGENTS.md drift', () => {
  assert.throws(
    () => verifyVersionConsistency({
      version: '0.9.0',
      readme: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.2' }),
      agentsMd: makeAgents({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
    }),
    /README\.md \(0\.9\.0-beta\.3\) and README\.en\.md \(0\.9\.0-beta\.2\) Beta badges differ/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: '0.9.0',
      readme: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
      agentsMd: makeAgents({ stable: '0.8.0', beta: '0.9.0-beta.3' }),
    }),
    /AGENTS\.md latest stable release \(0\.8\.0\) does not match README Stable badge \(0\.9\.0\)/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: '0.10.0-beta.1',
      readme: makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.1' }),
      readmeEn: makeReadme({ stable: '0.9.0', beta: '0.10.0-beta.1' }),
      agentsMd: makeAgents({ stable: '0.9.0', beta: '0.9.0-beta.3' }),
    }),
    /AGENTS\.md beta release \(0\.9\.0-beta\.3\) does not match package\.json prerelease version \(0\.10\.0-beta\.1\)/,
  );

  assert.throws(
    () => verifyVersionConsistency({
      version: 'not-a-version',
      readme: makeReadme(),
      readmeEn: makeReadme(),
    }),
    /not a valid SemVer/,
  );
});
