import { attemptScore, taskAttemptIds, taskAttemptScope } from './task/evidence.js';
import { explanationRequestPrefix, followupText } from './followup-text.js';

const blocked = (code) => ({ kind: 'blocked', code });
const changed = () => blocked('identity_changed');
const unavailable = () => blocked('target_unverified');
const unknown = { kind: 'unknown' };

// Use the admitted browser principal and the actual DSH method, arguments and target resources.
function permitted(ctx, peer, action, request, ids) {
  return peer.principal && ctx.get('remoteAccess')?.decide({ principal: peer.principal, action,
    resources: ids.map(id => ({ kind: 'session', id })), args: { request } })?.kind === 'allow';
}

async function verifiedTarget(ctx, input, signal) {
  const { operation, workspaceId, sessionId, challengeId, baseUrl, attemptId } = input;
  const registry = ctx.workspaceRegistry;
  const records = await ctx.get('sessionQuery').listSessions(signal);
  const headers = new Map(records.map(({ header }) => [header.id, header]));
  const header = headers.get(sessionId);
  if (!header) return unavailable();
  const parents = [sessionId];
  let root = header;
  while (root.origin === 'subagent') {
    if (parents.includes(root.parentSession) || !headers.has(root.parentSession)) return unavailable();
    parents.push(root.parentSession);
    root = headers.get(root.parentSession);
  }
  const currentWorkspace = () => registry.list().find(workspace => workspace.id === workspaceId && workspace.sessionIds.includes(root.id));
  if (!currentWorkspace()) return unavailable();
  const snapshot = await ctx.sessionController.projections({ sessionId }, signal);
  if (snapshot?.kind !== 'sequenced') return unavailable();
  const state = snapshot.values.playgroundTask;
  const cwd = snapshot.values.workingDirectory || header.cwd;
  if (!cwd || (await registry.resolveByPath(cwd))?.id !== workspaceId) return unavailable();
  if (operation === 'explain') {
    if (parents.length !== 1) return unavailable();
  } else {
    if (state?.task?.mode !== 'participate' || String(state.task.challengeId) !== challengeId ||
      state.task.baseUrl !== baseUrl || taskAttemptScope(state).conflict) return unavailable();
    if (operation === 'analyze') {
      if (!taskAttemptIds(state).includes(attemptId)) return unavailable();
      // Include cold and archived conversations, even outside the selected workspace.
      for (const { header: other } of records) {
        if (other.id === sessionId) continue;
        const projection = await ctx.sessionController.projections({ sessionId: other.id }, signal);
        if (projection?.kind !== 'sequenced') return unavailable();
        const candidate = projection.values.playgroundTask;
        if (!taskAttemptIds(candidate).includes(attemptId)) continue;
        const scope = taskAttemptScope(candidate);
        if (scope.conflict || ((!scope.baseUrl || scope.baseUrl === baseUrl) && (!scope.challengeId || scope.challengeId === challengeId))) {
          return blocked('attempt_owner_ambiguous');
        }
      }
    }
  }
  const parent = parents[1];
  const childMode = snapshot.values.subagent?.mode;
  if (parent && childMode !== 'continuable') return blocked('child_mode_unverified');
  const scopeBlock = () => {
    const archived = registry.archivedSessionIds;
    if (!currentWorkspace() || archived.includes(sessionId)) return 'target_changed';
    if (parents.slice(1).some(id => archived.includes(id))) return 'parent_archived';
  };
  const reason = scopeBlock();
  if (reason) return blocked(reason);
  let address = { kind: 'session', sessionId };
  if (parent) {
    const child = (await ctx.get('subagents')?.listChildren?.(parent, signal))?.find(item => item.id === sessionId);
    if (!child || child.mode !== childMode) {
      return blocked('child_mode_unverified');
    }
    address = { kind: 'subagent', parentSessionId: parent, childSessionId: sessionId, mode: child.mode };
  }
  return { address, scopeBlock };
}

export function createFollowups(client, controller, lifetime) {
  // A native child records requestId as provenance but can admit the same ID twice.
  // Keep the outcome of each actual delivery for this Host lifetime, including lost receipts.
  const deliveries = new Map();
  async function send(ctx, peer, input, signal) {
    const { operation, challengeId, baseUrl, account, attemptId } = input;
    const token = await client.currentToken();
    const options = { token, signal };
    if (baseUrl !== client.baseUrl) return changed();
    const sameIdentity = async () => {
      const auth = await client.getCurrentUser(options);
      return account === null ? operation === 'explain' && !token && auth.authenticated === false && auth.reason === 'no_token'
        : auth.authenticated === true && auth.user?.id != null && String(auth.user.id) === account;
    };
    if (!await sameIdentity()) return changed();
    if (operation === 'explain') {
      const detail = await client.getChallenge(challengeId, options);
      if (detail?.id !== challengeId || detail.contentGated !== false) return blocked('statement_unverified');
    }
    if (operation === 'analyze') {
      const rows = await client.getUserSubmissions(options);
      const row = rows.find(item => item?.attemptId === attemptId && String(item.challengeId) === challengeId && String(item.authorId) === account);
      if (!row) return blocked('attempt_history_unverified');
      const detail = await client.getAttempt(attemptId, options);
      const score = attemptScore(detail);
      if (detail?.id !== attemptId || String(detail.challengeId) !== challengeId || (detail.authorId != null && String(detail.authorId) !== account)
        || !(score.scoreIsFinal || score.failed)) return blocked('attempt_result_unverified');
    }
    const target = await verifiedTarget(ctx, input, signal);
    if (!target.address) return target;
    if (!await sameIdentity()) return changed();

    async function sendIfCurrent(controllerCurrent) {
      // The platform reads used the captured token. Check the active credential before invoking DSH.
      if (await client.currentToken() !== token || client.baseUrl !== baseUrl) return changed();
      signal.throwIfAborted();
      if (peer !== ctx.get('connection')?.browserPeer || peer.signal?.aborted) return blocked('peer_unverified');
      if (controllerCurrent && !controllerCurrent()) return blocked('controller_changed');
      const reason = target.scopeBlock();
      if (reason) return blocked(reason);
      return admit(ctx, peer, input, signal, target.address);
    }

    if (operation === 'explain') {
      return (await controller.withController(input, signal, sendIfCurrent)) ?? blocked('controller_changed');
    }
    return sendIfCurrent();
  }

  async function admit(ctx, peer, input, signal, address) {
    const { operation, sessionId, challengeId, baseUrl, account, attemptId, requestId } = input;
    const child = address.kind === 'subagent';
    const ids = child ? [address.parentSessionId, sessionId] : [sessionId];
    const canOpen = permitted(ctx, peer, 'session/follow', { address }, ids);
    const open = canOpen ? { address } : {};
    const content = [{ type: 'text', text: followupText(input) }];
    const request = child ? { parentSessionId: address.parentSessionId, childSessionId: sessionId, mode: 'continuable', delivery: 'queue', requestId, content }
      : { sessionId, mode: 'queue', requestId: operation === 'explain' ? explanationRequestPrefix + requestId : requestId, content };
    const service = child ? ctx.get('subagents') : ctx.sessionController;
    if (typeof service?.prompt !== 'function' || !permitted(ctx, peer, child ? 'subagents/prompt' : 'session/prompt', request, ids)) {
      return { ...blocked('send_unavailable'), ...open };
    }
    if (child && !ctx.agents.get(address.parentSessionId)) return { ...blocked('parent_unavailable'), ...open };
    const key = JSON.stringify([operation, baseUrl, account, input.workspaceId, sessionId, challengeId, attemptId]);
    const previous = deliveries.get(requestId);
    if (previous && previous.key !== key) return blocked('request_conflict');
    if (!previous) {
      signal.throwIfAborted();
      const deliver = async () => {
        try {
          const ack = await service.prompt(request, signal);
          if (child ? typeof ack?.messageId === 'string' && !!ack.messageId : ack?.accepted === true) return { kind: 'accepted' };
          return ack?.accepted === false ? blocked('prompt_refused') : unknown;
        } catch (error) {
          if (child && error?.code === 'subagent/parent-unavailable') return blocked('parent_unavailable');
          if (child && error?.code === 'subagent/delivery-unavailable') return blocked('child_delivery_unavailable');
          if (child && error?.code === 'subagent/not-resumable') return blocked('child_not_resumable');
          return unknown;
        }
      };
      const { promise: result, resolve } = Promise.withResolvers();
      deliveries.set(requestId, { key, result });
      resolve(deliver());
    }
    return { ...await deliveries.get(requestId).result, ...open };
  }
  return async (ctx, input, signal) => {
    const peer = ctx.invocation?.peer;
    if (!peer || peer !== ctx.get('connection')?.browserPeer || peer.signal?.aborted) return blocked('peer_unverified');
    const signals = [signal, peer.signal, lifetime].filter(Boolean);
    try { return await send(ctx, peer, input, AbortSignal.any(signals)); }
    catch { return blocked('verification_failed'); }
  };
}
