import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseVersion } from '../lib/releases.js';

const shaPattern = /^[0-9a-f]{40}$/;

function git(args, { cwd, env, input } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    input,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout.trim();
}

function tryRevParse(ref, cwd) {
  if (!ref) return null;
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) return null;
  const sha = result.stdout.trim();
  return shaPattern.test(sha) ? sha : null;
}

export function buildDistCommit({
  sourceSha,
  distRef = 'refs/remotes/origin/dist',
  version,
  clientFile = 'client.js',
  cwd = process.cwd(),
} = {}) {
  if (!shaPattern.test(sourceSha ?? '')) {
    throw new Error('buildDistCommit requires a 40-character lowercase source commit SHA.');
  }
  if (!parseVersion(version)) {
    throw new Error(`Invalid release version: ${version}`);
  }
  const repoDir = resolve(cwd);
  const resolvedSource = tryRevParse(sourceSha, repoDir);
  if (resolvedSource !== sourceSha) {
    throw new Error(`Source commit ${sourceSha} does not exist in ${repoDir}.`);
  }
  const clientPath = resolve(repoDir, clientFile);
  const clientBytes = readFileSync(clientPath, 'utf8').replace(/\r\n/g, '\n');
  if (!clientBytes.length) {
    throw new Error(`Built client bundle ${clientPath} is empty.`);
  }

  const tempDir = mkdtempSync(join(tmpdir(), 'dsh-playground-dist-'));
  const tempIndex = join(tempDir, 'index');
  try {
    const indexEnv = { GIT_INDEX_FILE: tempIndex };
    git(['read-tree', sourceSha], { cwd: repoDir, env: indexEnv });
    const blobSha = git(['hash-object', '-w', '--stdin'], { cwd: repoDir, input: clientBytes });
    git(['update-index', '--add', '--cacheinfo', `100644,${blobSha},client.js`], { cwd: repoDir, env: indexEnv });
    const treeSha = git(['write-tree'], { cwd: repoDir, env: indexEnv });

    const parentSha = tryRevParse(distRef, repoDir);
    if (parentSha) {
      const parentTree = git(['rev-parse', `${parentSha}^{tree}`], { cwd: repoDir });
      const parentBody = git(['show', '-s', '--format=%B', parentSha], { cwd: repoDir }).replace(/\r\n/g, '\n');
      if (
        parentTree === treeSha
        && parentBody.split('\n').includes(`Source-Commit: ${sourceSha}`)
        && parentBody.split('\n').includes(`Version: ${version}`)
      ) {
        return parentSha;
      }
    }

    const message = `Build Playground Workbench v${version}\n\nSource-Commit: ${sourceSha}\nVersion: ${version}\n`;
    const commitArgs = ['commit-tree', treeSha];
    if (parentSha) commitArgs.push('-p', parentSha);
    const identityEnv = {
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'github-actions[bot]',
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || '41898282+github-actions[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'github-actions[bot]',
      GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || '41898282+github-actions[bot]@users.noreply.github.com',
    };
    return git(commitArgs, { cwd: repoDir, env: identityEnv, input: message });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      'source-sha': { type: 'string' },
      'dist-ref': { type: 'string', default: 'refs/remotes/origin/dist' },
      version: { type: 'string' },
      'client-file': { type: 'string', default: 'client.js' },
      cwd: { type: 'string', default: process.cwd() },
    },
  });
  const distSha = buildDistCommit({
    sourceSha: values['source-sha'],
    distRef: values['dist-ref'],
    version: values.version,
    clientFile: values['client-file'],
    cwd: values.cwd,
  });
  console.log(distSha);
}
