import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { PlaygroundApiError } from './api.js';

const purpose = 'challenge-materials';
export const fullyQualified = (path) => typeof path === 'string' && (process.platform === 'win32'
  ? /^(?:[a-z]:[\\/]|\\\\)/i.test(path) : isAbsolute(path));
export const within = (directory, path, recursive = true) => {
  const rest = relative(directory, path);
  return rest === '' || (!isAbsolute(rest) && rest !== '..' && !rest.startsWith(`..${sep}`)
    && (recursive || !rest.includes(sep)));
};
const covers = (scope, item) => scope.kind === 'directory'
  ? relative(scope.path, item.path) === '' || ((scope.recursive || item.kind === 'file') && within(scope.path, item.path, scope.recursive))
  : item.kind === 'file' && relative(scope.path, item.path) === '';
const failure = (code, message) => new PlaygroundApiError(message, { code });
const expired = () => failure('material_authorization_expired', '这次材料授权已失效或不属于本次操作，请重新提供材料引用并由用户授权。');
const verifiedSubmitOwner = (owner) => owner?.accountId != null && Boolean(owner.baseUrl);
const sameSubmitOwner = (first, second) => verifiedSubmitOwner(first) && verifiedSubmitOwner(second)
  && String(first.accountId) === String(second.accountId) && first.baseUrl === second.baseUrl;
const belongsTo = (entry, record, owner) => entry.operation !== 'submit'
  || (sameSubmitOwner(entry.owner, owner) && entry.owner.workspaceKey === record.key);
const grantKey = (record, operation, owner) => operation === 'check' ? 'check'
  : verifiedSubmitOwner(owner) ? JSON.stringify([operation, String(owner.accountId), owner.baseUrl, record.key]) : undefined;

function grantGroup(record, key) {
  if (!record.grants.has(key)) record.grants.set(key, { scopes: [], lifetime: new AbortController() });
  return record.grants.get(key);
}
const canDecide = (entry) => entry && (!entry.authorized || entry.resumable);
// An empty submit group can still back a one-operation approval in a live handoff.
const hasSubmitAccess = (record, includeInFlight) =>
  [...record.grants].some(([key, grants]) => key !== 'check' && (includeInFlight || grants.scopes.length))
  || [...record.pending.values()].some((entry) => entry.operation === 'submit' && (includeInFlight || canDecide(entry)));
const fingerprint = (input) => JSON.stringify(Object.keys(input).filter((key) => !['material_request_id', 'action'].includes(key))
  .sort().map((key) => [key, input[key]]));

/** Grants live only for this Host instance. They survive DSH unloading and reloading the same conversation. */
export function createMaterialAccess(ctx, getSubmitOwner) {
  const sessions = new Map();
  const archived = (sessionId) => ctx.workspaceRegistry?.archivedSessionIds?.includes(sessionId);
  function forget(sessionId) {
    const record = sessions.get(sessionId);
    sessions.delete(sessionId);
    record?.handoffs.abort(expired());
  }
  ctx.on?.('session/event', (session, event) => {
    if (event.type === 'working-directory/change') forget(session.id);
    const change = event.type === 'tool/result' ? event.data.meta?.playgroundWorkflow : undefined;
    if (change?.kind === 'task' || change?.kind === 'bind') forget(session.id);
  });
  ctx.on?.('workspace/session-stop', ({ sessionId }) => forget(sessionId));
  ctx.on?.('domain/changed', (change) => {
    if (change.domain === 'workspace' && change.table === '' && change.operation === 'put') {
      for (const id of change.value.archivedSessionIds || []) forget(id);
    }
  });
  ctx.effect?.(() => () => {
    for (const id of sessions.keys()) forget(id);
  });

  async function context(exec) {
    // An access begun before DSH unloaded the conversation validates against its reloaded session.
    const session = ctx.agents?.get(exec?.agent?.id)?.session ?? exec?.agent?.session;
    const task = session && ctx.sessionProjections.stateOf(session, 'playgroundTask')?.task;
    const directory = session && ctx.workingDirectory?.get(session);
    const refuse = () => {
      throw failure('workspace_required', '无法确认当前赛题任务的已注册工作区，已停止材料读取。请先在当前对话绑定赛题并选择工作区。');
    };
    if (session && archived(session.id)) {
      forget(session.id);
      return refuse();
    }
    if (!session || !task || !fullyQualified(task.cwd) || !fullyQualified(directory) || !ctx.workspaceRegistry?.resolveByPath) return refuse();
    const workspace = await ctx.workspaceRegistry.resolveByPath(task.cwd).catch(() => undefined);
    const workspaceRoot = workspace && await realpath(workspace.path).catch(() => undefined);
    const current = await realpath(directory).catch(() => undefined);
    if (!workspaceRoot || !current || !within(workspaceRoot, current)) return refuse();
    let record = sessions.get(session.id);
    const key = JSON.stringify([workspace.id, workspaceRoot, current, task.challengeId]);
    const latestTask = ctx.sessionProjections.stateOf(session, 'playgroundTask')?.task;
    if (ctx.workingDirectory.get(session) !== directory || latestTask?.cwd !== task.cwd
      || latestTask?.challengeId !== task.challengeId) return refuse();
    if (!record || record.key !== key || record.directory !== directory || record.taskDirectory !== task.cwd) {
      forget(session.id);
      record = { session, key, directory, taskDirectory: task.cwd, cwd: current,
        workspaceRoot, workspaceId: workspace.id, challengeId: task.challengeId,
        grants: new Map(), pending: new Map(), handoffs: new AbortController() };
      sessions.set(session.id, record);
    }
    record.session = session;
    return record;
  }

  function stillBound(record, exec) {
    const { session, challengeId, directory, taskDirectory } = record;
    // Without a loaded Agent the conversation cannot change, so only removal ends the record.
    if (exec && !exec.agent) return sessions.get(session.id) === record && !archived(session.id);
    const task = ctx.sessionProjections.stateOf(session, 'playgroundTask')?.task;
    return sessions.get(session.id) === record && !archived(session.id)
      && ctx.workingDirectory.get(session) === directory && task?.cwd === taskDirectory && task?.challengeId === challengeId;
  }

  function request(record, input, operation, scopes, owner) {
    const id = randomUUID();
    const entry = { id, input: { ...input }, operation, purpose, scopes, fingerprint: fingerprint(input),
      ...(owner && { owner: { ...owner, workspaceKey: record.key } }) };
    record.pending.set(id, entry);
    for (const [key, value] of record.pending) {
      if (key !== id && value.operation === operation && belongsTo(value, record, owner)) record.pending.delete(key);
    }
    const error = failure('material_authorization_required', '需要用户授权外部比赛材料。请在任务详情的“外部材料权限”中核对文件或目录，选择仅本次操作或本次任务。读取授权不代表提交授权。');
    error.materialAccess = view(entry);
    throw error;
  }
  const view = (entry) => ({ requestId: entry.id, purpose: entry.purpose, operation: entry.operation,
    ...(entry.resumable && { resumable: true }),
    scopes: entry.scopes.map(({ path, kind, recursive }) => ({ path, kind, recursive })) });

  async function begin(exec, input, operation = 'check', verifiedOwner) {
    if (!['check', 'submit'].includes(operation)) throw failure('material_purpose_invalid', '此授权仅用于比赛材料读取和检查。');
    const record = await context(exec);
    const id = input.material_request_id;
    const owner = operation === 'submit' ? verifiedOwner ?? await getSubmitOwner?.(exec) : undefined;
    if (operation === 'submit' && !verifiedSubmitOwner(owner)) {
      if (id !== undefined) throw expired();
      throw failure('identity_unknown', '无法核对提交账号，未派发请求。');
    }
    if (!stillBound(record)) throw expired();
    const key = grantKey(record, operation, owner);
    let once = [];
    if (id !== undefined) {
      const pending = record.pending.get(id);
      if (!pending?.authorized || pending.operation !== operation || pending.fingerprint !== fingerprint(input)
        || !belongsTo(pending, record, owner)) throw expired();
      // Consume before any await: another command cannot reuse the same one-operation grant.
      record.pending.delete(id);
      once = pending.scopes;
    }
    const group = operation === 'check' || once.length ? grantGroup(record, key) : record.grants.get(key);
    const grants = group?.scopes ?? [];
    const grantSignal = operation === 'check' ? group.lifetime.signal
      : group ? AbortSignal.any([group.lifetime.signal, record.handoffs.signal]) : record.handoffs.signal;
    let references = [];
    let usesExternalAuthorization = false;
    function assertGrantCurrent(signal = exec.signal) {
      signal?.throwIfAborted();
      grantSignal.throwIfAborted();
      if (!stillBound(record) || (group && record.grants.get(key) !== group)) throw expired();
    }
    async function assertCurrent(signal = exec.signal) {
      assertGrantCurrent(signal);
      if (await context(exec) !== record) throw failure('material_authorization_expired', '任务或工作区已变化，材料授权已失效，请重新授权。');
      assertGrantCurrent(signal);
    }
    async function resolveAll(paths) {
      await assertCurrent();
      const resolved = await Promise.all(paths.map(async ({ path, optional = false }) => {
        if (typeof path !== 'string' || !path.trim()) throw failure('invalid_argument', '材料路径不能为空。');
        const absolute = resolve(record.cwd, path);
        let canonical;
        try { canonical = await realpath(absolute); } catch (error) {
          if (optional && error.code === 'ENOENT') return null;
          throw failure('invalid_argument', `材料路径不存在或不可访问：${absolute}`);
        }
        const info = await stat(canonical);
        if (!info.isDirectory() && !info.isFile()) throw failure('invalid_argument', `比赛材料必须是普通文件或目录：${canonical}`);
        return { path: canonical, kind: info.isDirectory() ? 'directory' : 'file', recursive: false };
      }));
      await assertCurrent();
      const scopes = resolved.filter(Boolean);
      const external = scopes.filter((item) => !within(record.workspaceRoot, item.path));
      const missing = external.filter((item) => !once.some((scope) => covers(scope, item))
        && !grants.some((grant) => covers(grant, item)));
      if (missing.length) request(record, input, operation, [...new Map(missing.map((scope) => [scope.path, scope])).values()], owner);
      usesExternalAuthorization = external.length > 0;
      references = scopes.map((item) => ({ ...item, recursive: item.kind === 'directory'
        && (within(record.workspaceRoot, item.path) || [...once, ...grants].some((scope) => covers(scope, item) && scope.recursive)) }));
      return resolved.map((item) => item?.path);
    }
    return {
      cwd: record.cwd,
      workspaceId: record.workspaceId,
      workspaceRoot: record.workspaceRoot,
      resolveAll,
      assertCurrent,
      assertGrantCurrent,
      grantSignal,
      requiresSubmitOwner: () => id !== undefined || usesExternalAuthorization,
      references: () => references.map((item) => ({ ...item })),
      async resolve(path) { return (await resolveAll([{ path }]))[0]; },
    };
  }

  async function confirmSubmitOwner(exec, record) {
    const owner = await getSubmitOwner?.(exec);
    if (exec.agent && await context(exec) !== record) throw expired();
    const confirmed = await getSubmitOwner?.(exec);
    exec.signal?.throwIfAborted();
    if (!stillBound(record, exec)) throw expired();
    if (!verifiedSubmitOwner(owner) || !verifiedSubmitOwner(confirmed)) return undefined;
    if (!sameSubmitOwner(owner, confirmed)) throw expired();
    return confirmed;
  }

  // Without exec.agent, browser decisions use the retained record of an unloaded conversation by exec.sessionId.
  const retained = async (exec) => exec.agent ? context(exec) : sessions.get(exec.sessionId);

  async function status(exec) {
    const record = await retained(exec);
    if (!record) return { ok: true, requests: [], grants: [] };
    const owner = hasSubmitAccess(record, false) ? await confirmSubmitOwner(exec, record) : undefined;
    if (!stillBound(record, exec)) throw expired();
    const submitGrants = record.grants.get(grantKey(record, 'submit', owner))?.scopes ?? [];
    const grants = [...record.grants.get('check')?.scopes ?? [], ...submitGrants];
    return { ok: true, requests: [...record.pending.values()].filter((entry) =>
      canDecide(entry) && belongsTo(entry, record, owner)).map(view),
    grants: grants.map(({ path, kind, recursive }) => ({ path, kind, recursive })), cwd: record.cwd };
  }

  async function revoke(exec) {
    const record = await retained(exec);
    if (!record) return { ok: true };
    if (!stillBound(record, exec)) throw expired();
    record.grants.get('check')?.lifetime.abort(expired());
    record.grants.delete('check');
    for (const [id, entry] of record.pending) {
      if (entry.operation === 'check') record.pending.delete(id);
    }
    if (!hasSubmitAccess(record, true)) return { ok: true };

    const owner = await confirmSubmitOwner(exec, record);
    if (!verifiedSubmitOwner(owner)) {
      const previous = record.handoffs;
      record.handoffs = new AbortController();
      previous.abort(expired());
      throw failure('identity_unknown', '本地检查权限已撤销。暂时无法核对提交账号，已停止等待交接的请求，提交授权仍保留。请在账号恢复后重试撤销。');
    }
    const key = grantKey(record, 'submit', owner);
    const group = record.grants.get(key);
    record.grants.delete(key);
    for (const [id, entry] of record.pending) {
      if (entry.operation === 'submit' && belongsTo(entry, record, owner)) record.pending.delete(id);
    }
    group?.lifetime.abort(expired());
    return { ok: true };
  }

  async function preserveSubmitRequest(exec, requestId) {
    const record = await context(exec);
    const pending = record.pending.get(requestId);
    if (pending?.operation !== 'submit' || !pending.authorized) return;
    const owner = await confirmSubmitOwner(exec, record);
    if (!stillBound(record) || record.pending.get(requestId) !== pending || !belongsTo(pending, record, owner)) throw expired();
    pending.resumable = true;
  }

  async function decisionContext(input, exec) {
    const record = await retained(exec);
    const pending = record?.pending.get(input.requestId);
    if (!canDecide(pending)) throw expired();
    if (pending.operation === 'submit') {
      const owner = await confirmSubmitOwner(exec, record);
      if (!belongsTo(pending, record, owner)) throw expired();
    }
    return { record, pending };
  }

  async function authorize(input, exec) {
    const { record, pending } = await decisionContext(input, exec);
    if (!stillBound(record, exec) || record.pending.get(input.requestId) !== pending || !canDecide(pending)) throw expired();
    if (!pending.authorized) {
      const scopes = pending.scopes.map((scope) => ({ ...scope, recursive: scope.kind === 'directory' && input.recursive === true }));
      if (input.scope === 'task') grantGroup(record, grantKey(record, pending.operation, pending.owner)).scopes.push(...scopes);
      pending.scopes = scopes;
      pending.authorized = true;
    }
    return { ok: true, operation: pending.operation, input: { ...pending.input,
      material_request_id: pending.id } };
  }
  async function deny(input, exec) {
    const { record, pending } = await decisionContext(input, exec);
    if (!stillBound(record, exec) || record.pending.get(input.requestId) !== pending || !canDecide(pending)) throw expired();
    record.pending.delete(input.requestId);
    return { ok: true, operation: pending.operation };
  }
  return { begin, status, authorize, deny, revoke, preserveSubmitRequest };
}
