import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { uploadAccountIdentity } from './authoring-account.js';
import { publicChallengeUrl } from './links.js';
import { uploadJournal, uploadJournalVersion } from './authoring-upload-journal.js';
import { ownerExited } from './authoring-storage.js';

const schema = 'playground-task-package-upload/v1';
const timeout = 20 * 60 * 1000;
const uploadLease = timeout + 60 * 1000;
const keyPattern = /^[A-Za-z0-9._:-]{8,128}$/;
const confirmationLifetime = 60 * 60 * 1000;
const active = new Map();
const failure = (error) => ({ status: 'unavailable', error });

function endpointOf(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[?#]/.test(value)) return;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || !url.pathname.endsWith('/task-packages') || url.pathname.endsWith('//task-packages')) return;
    return url;
  } catch { /* CLI endpoint is invalid. */ }
}

function secure(endpoint) {
  return endpoint.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
}

function planMatches(value, expected, status) {
  return value?.schema_version === schema && value.status === status
    && value.package_sha256 === expected.sha256 && value.package_bytes === expected.sizeBytes
    && value.visibility === expected.visibility;
}

const includesCredential = (text, token) => text.includes(token) || text.includes(encodeURIComponent(token));

function challengeLink(site, id) {
  if (!site || !id || id === '.' || id === '..') return;
  try {
    const url = new URL(publicChallengeUrl(site, id));
    if (['https:', 'http:'].includes(url.protocol)) return url.href;
  } catch { /* The configured site does not provide a valid public link. */ }
}

function safeReceipt(value, record, site, token) {
  // The CLI computes both outer digests from its local file. Only the Worker
  // body can attest which package the service received.
  if (value.worker_response?.package_sha256 !== record.sha256) return;
  const clean = (text) => typeof text === 'string' && !includesCredential(text, token);
  const id = (value) => {
    if (Number.isSafeInteger(value) && value > 0) value = String(value);
    return clean(value) && /^[A-Za-z0-9._:-]{1,200}$/.test(value) ? value : undefined;
  };
  const challengeId = id(value.challenge_id);
  if (!challengeId || challengeId === '.' || challengeId === '..') return;
  const sourceQuestionId = id(value.sourceQuestionId);
  const receipt = { challengeId };
  if (sourceQuestionId) receipt.sourceQuestionId = sourceQuestionId;
  if (value.package?.readiness === 'worker_accepted') receipt.readiness = 'worker_accepted';
  if (value.package?.wenyon === 'pending') receipt.wenyon = 'pending';
  const url = challengeLink(site, challengeId);
  if (clean(url)) receipt.challengeUrl = url;
  return receipt;
}

const activeKey = (root, { id, attempt }) => JSON.stringify([root, id, attempt]);

function project(record, site) {
  const { id, attempt, accountName, endpoint, sha256, sizeBytes, visibility, idempotencyKey,
    startedAt, status, httpStatus, draftId, receiptUnverified, packageRetained, retentionCheckFailed } = record;
  let { receipt } = record;
  if (receipt?.challengeUrl && receipt.challengeUrl !== challengeLink(site, receipt.challengeId)) {
    // Old journals allowed other same-origin routes in the persisted receipt.
    const { challengeUrl, ...fields } = receipt;
    receipt = fields;
  }
  return { id, attempt, draftId, accountName, endpoint, sha256, sizeBytes, visibility, idempotencyKey, startedAt, timeout,
    status, ...(receipt ? { receipt } : {}), ...(httpStatus ? { httpStatus } : {}),
    ...(receiptUnverified ? { receiptUnverified } : {}), ...(status === 'unknown' ? { packageRetained } : {}),
    ...(retentionCheckFailed ? { retentionCheckFailed } : {}) };
}

function processStartIdentity(pid) {
  if (process.platform !== 'linux' || !Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) return;
  try {
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // After the parenthesized command name, starttime (field 22) is at index 19.
    const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    if (boot && /^\d+$/.test(start)) return `${boot}:${start}`;
  } catch { /* An unreadable process identity still has a bounded lease. */ }
}

export function uploadWriterActive(root, record) {
  if (active.has(activeKey(root, record))) return true;
  if (record.status !== 'uploading' || record.pid === process.pid || ownerExited(record.pid)) return false;
  const observed = record.ownerStart && processStartIdentity(record.pid);
  return !observed || observed === record.ownerStart;
}

function recover(root, journal, record) {
  if (record?.status !== 'uploading' || active.has(activeKey(root, record))) return record;
  const age = Date.now() - Date.parse(record.startedAt);
  if (age >= 0 && age < uploadLease && uploadWriterActive(root, record)) return record;
  const interrupted = { ...record, status: 'unknown' };
  // Another Host remains the only writer of its attempt. A late receipt must
  // win over this recovery projection, even when its lease has elapsed.
  if (record.pid === process.pid) {
    try { journal.write(interrupted); } catch { /* Keep the interrupted projection if storage is unavailable. */ }
  }
  return interrupted;
}

const sameAccount = (a, b) => a.accountId === b.accountId && a.accountEmail === b.accountEmail;

export function createAuthoringUploads({ storage, cli, identifyUploadAccount, site, hostSignal, track,
  workspaceFor, sessionFor, requestSignal, trustedDraft, invalidateDraft, checkZip, retention }) {
  async function account(signal) {
    try {
      const value = await identifyUploadAccount?.(signal);
      signal.throwIfAborted();
      if (typeof value?.token !== 'string' || !value.token || /\s/.test(value.token)) return;
      const key = uploadAccountIdentity(value);
      if (!key) return { error: 'account_identity_missing' };
      if (includesCredential(key.accountId ?? key.accountEmail, value.token)
        || (key.accountEmail && includesCredential(value.email, value.token))) return;
      const label = value.name || value.email;
      const name = typeof label === 'string' && !includesCredential(label, value.token) ? label.slice(0, 300) : '';
      return { ...key, name: name || 'Playground', token: value.token };
    } catch { /* An unavailable identity cannot authorize an upload. */ }
  }

  function associated(journal, record, input, session) {
    if (journal.associate(record, input)) return true;
    const archive = session?.drafts.get(input.draftId)?.ready?.summary.archive;
    return archive?.sha256 === record.sha256 && archive?.sizeBytes === record.sizeBytes;
  }

  async function projectOperation(journal, record, signal) {
    if (record.status !== 'unknown') return project(record, site);
    try {
      const packageRetained = await journal.packageRetained(record, signal);
      return project({ ...record, packageRetained }, site);
    } catch {
      signal.throwIfAborted();
      return project({ ...record, packageRetained: undefined, retentionCheckFailed: true }, site);
    }
  }

  async function plan(input, signal, peerSignal) {
    const current = requestSignal(signal, peerSignal);
    if (current.aborted || !workspaceFor(input.workspaceId)) return failure('prepare_again');
    if (input.visibility !== 'private') return failure('invalid_visibility');
    const session = sessionFor(peerSignal);
    const confirmation = { workspaceId: input.workspaceId, taskDir: input.taskDir };
    const { draftId, visibility, operationId } = input;
    session.confirmations.set(draftId, confirmation);
    const latest = () => !current.aborted && session.confirmations.get(draftId) === confirmation;
    try {
      const root = await storage.directory();
      const journal = uploadJournal(root, retention);
      if (operationId) {
        const identity = await account(current);
        if (!identity || identity.error) return failure(identity?.error ?? 'account_required');
        if (!latest()) return failure('confirm_again');
        const record = journal.read(operationId)[0];
        if (!record || !sameAccount(identity, record) || record.visibility !== visibility
          || !associated(journal, record, input, session)) return failure('confirm_again');
        // CLI 0.1.58 only creates packages by POST. The challenge detail
        // reader requires an ID and cannot reconcile an upload by key.
        return { ...await projectOperation(journal, recover(root, journal, record), current), draftId };
      }
      const ready = await trustedDraft(input, current, session);
      if (!ready) return failure('prepare_again');
      const expected = { ...ready.summary.archive, visibility, run: ready.run, folderStat: ready.folderStat, zipStat: ready.zipStat };
      const identity = await account(current);
      if (!identity || identity.error) return failure(identity?.error ?? 'account_required');
      if (!latest()) return failure('confirm_again');
      const target = cli.taskUploadTarget?.();
      if (target === null) return failure('upload_worker_not_configured');
      const packagePath = join(expected.run.folder, 'task.zip');
      const value = await cli.taskUploadPlan({ packagePath, visibility, target, signal: current });
      if (!latest()) return failure('confirm_again');
      if (value?.package_sha256 !== expected.sha256 || value?.package_bytes !== expected.sizeBytes) {
        await invalidateDraft(input, session, ready, current);
        return failure('prepare_again');
      }
      const endpoint = endpointOf(value.endpoint);
      if (!planMatches(value, expected, 'dry_run') || !endpoint || (target && endpoint.href !== target + '/task-packages')
        || typeof value.idempotency_key !== 'string'
        || !keyPattern.test(value.idempotency_key) || includesCredential(endpoint.href, identity.token)
        || includesCredential(value.idempotency_key, identity.token)) return failure('upload_plan_failed');

      const fields = { accountName: identity.name, endpoint: endpoint.href, visibility, sha256: expected.sha256,
        sizeBytes: expected.sizeBytes, idempotencyKey: value.idempotency_key, timeout };
      const accountKey = identity.accountId ?? ['email', identity.accountEmail];
      const id = createHash('sha256').update(JSON.stringify([accountKey, fields.endpoint, fields.sha256, visibility, fields.idempotencyKey])).digest('hex');
      const previous = recover(root, journal, journal.read(id)[0]);
      if (previous) {
        journal.associate(previous, input, true);
        if (previous.status !== 'rejected') return { ...await projectOperation(journal, previous, current), draftId };
      }
      const confirmationId = randomUUID();
      Object.assign(confirmation, {
        confirmationId, accountId: identity.accountId, accountEmail: identity.accountEmail,
        fields, id, ready, expected, target, rejectedAttempt: previous?.attempt,
        expires: Date.now() + confirmationLifetime,
      });
      return { status: 'confirm_upload', confirmationId, canUpload: secure(endpoint), ...fields };
    } catch {
      return failure('upload_plan_failed');
    }
  }

  function existing(root, journal, record, input, signal) {
    const run = active.get(activeKey(root, record));
    const forDraft = (value) => ({ ...value, draftId: input.draftId });
    return (run ?? projectOperation(journal, record, signal)).then(forDraft);
  }

  async function start(input, current, session, confirmation) {
    const { ready, expected, target, fields, id, accountId, accountEmail, rejectedAttempt } = confirmation;
    if (!secure(new URL(fields.endpoint))) return failure('insecure_endpoint');
    const latest = () => !current.aborted && session.confirmations.get(input.draftId) === confirmation
      && confirmation.expires > Date.now();
    let root, journal, identity;
    try {
      root = await storage.directory();
      journal = uploadJournal(root, retention);
      identity = await account(current);
      if (!identity || identity.error || !sameAccount(identity, confirmation) || !latest()) {
        return failure(identity?.error ?? 'confirm_again');
      }
      if (ready !== await trustedDraft(input, current, session)) return failure('prepare_again');
      await checkZip(expected, current);
    } catch { return failure('prepare_again'); }
    if (!latest() || target !== cli.taskUploadTarget?.() || includesCredential(fields.endpoint, identity.token)
      || includesCredential(fields.idempotencyKey, identity.token)) return failure('confirm_again');

    let record;
    try {
      const previous = recover(root, journal, journal.read(id)[0]);
      if (!previous && rejectedAttempt) return failure('confirm_again');
      if (previous && (previous.attempt !== rejectedAttempt || previous.status !== 'rejected')) {
        journal.associate(previous, input, true);
        return await existing(root, journal, previous, input, current);
      }
      record = { version: uploadJournalVersion, id, attempt: (previous?.attempt ?? 0) + 1, pid: process.pid,
        ownerStart: processStartIdentity(process.pid), accountId, accountEmail,
        ...fields, accountName: identity.name, workspaceId: previous?.workspaceId ?? input.workspaceId,
        draftId: previous?.draftId ?? input.draftId, status: 'uploading', startedAt: new Date().toISOString(),
        run: expected.run, folderStat: expected.folderStat, zipStat: expected.zipStat };
      journal.pin(record.run);
      if (!journal.write(record, true)) {
        const winner = recover(root, journal, journal.read(id)[0]);
        journal.associate(winner, input, true);
        return await existing(root, journal, winner, input, current);
      }
    } catch { return failure('upload_record_failed'); }

    const key = activeKey(root, record);
    // From this point the operation belongs to the Host, independently of the
    // browser request. Only a later explicit confirmation can start a new attempt.
    const run = Promise.resolve().then(async () => {
      let result = { ...record, status: 'unknown' };
      try {
        const value = await cli.taskUploadPackage({
          packagePath: join(record.run.folder, 'task.zip'), endpoint: record.endpoint, visibility: record.visibility,
          idempotencyKey: record.idempotencyKey, token: identity.token, timeout, signal: hostSignal,
        });
        const httpStatus = value?.rejection;
        if (Number.isInteger(httpStatus) && httpStatus >= 300 && httpStatus < 500 && httpStatus !== 408 && httpStatus !== 429) {
          result = { ...record, status: 'rejected', httpStatus };
        }
        else if (planMatches(value, record, 'uploaded') && endpointOf(value.endpoint)?.href === record.endpoint
          && value.idempotency_key === record.idempotencyKey) {
          const receipt = safeReceipt(value, record, site, identity.token);
          if (receipt) result = { ...record, status: 'received', receipt,
            receiptAttestation: { challengeId: receipt.challengeId, sha256: value.worker_response.package_sha256 } };
        }
      } catch { /* A started invocation without conclusive output needs reconciliation. */ }
      try {
        if (result.status === 'unknown') journal.write(result);
        else {
          const { run, folderStat, zipStat, ...summary } = result;
          journal.write(summary);
        }
      }
      catch { result = { ...record, status: 'unknown' }; }
      // The upload itself belongs to the Host. Do not fail a completed
      // operation response if the Host stops during the optional ZIP check.
      return projectOperation(journal, result, hostSignal).catch(() => project(result, site));
    }).finally(() => active.delete(key));
    active.set(key, run);
    return track(run).then((value) => ({ ...value, draftId: input.draftId }));
  }

  return {
    plan(input, signal, peerSignal) { return track(plan(input, signal, peerSignal)); },
    confirm(input, signal, peerSignal) {
      const session = sessionFor(peerSignal);
      const confirmation = session.confirmations.get(input.draftId);
      if (!confirmation?.confirmationId || confirmation.confirmationId !== input.confirmationId
        || confirmation.workspaceId !== input.workspaceId || confirmation.taskDir !== input.taskDir) return failure('confirm_again');
      confirmation.claim ??= track(start(input, requestSignal(signal, peerSignal), session, confirmation));
      return confirmation.claim;
    },
    cancelUpload(input, signal, peerSignal) {
      const { confirmations } = sessionFor(peerSignal);
      const current = confirmations.get(input.draftId);
      if (current?.confirmationId === input.confirmationId && current.workspaceId === input.workspaceId) confirmations.delete(input.draftId);
      return { status: 'cancelled' };
    },
    async uploadStatus(input, signal, peerSignal) {
      const current = requestSignal(signal, peerSignal);
      if (!workspaceFor(input.workspaceId)) return { operations: [] };
      const identity = await account(current);
      if (!identity || identity.error) return { operations: [], ...(identity?.error ? { error: identity.error } : {}) };
      try {
        const root = await storage.directory();
        const journal = uploadJournal(root, retention);
        const session = sessionFor(peerSignal);
        const records = journal.read().filter((record) => sameAccount(record, identity) && associated(journal, record, input, session))
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((record) => recover(root, journal, record));
        const operations = [];
        for (const record of records) operations.push(await projectOperation(journal, record, current));
        return { operations };
      } catch { return { operations: [], error: 'upload_record_failed' }; }
    },
  };
}
