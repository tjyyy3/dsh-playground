import { attemptScore, taskAttemptIds, taskAttemptScope } from './task/evidence.js';
import { followupText } from './followup-text.js';

const blocked = (reason) => ({ kind: 'blocked', reason });
const changed = () => blocked('账号或平台已变化，请在当前身份下重新确认。');
const unavailable = () => blocked('无法核实原对话的归属，请查看工作区和任务记录。');
const unknown = { kind: 'unknown', reason: '接收回执不明，请先查看原对话。' };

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
          return blocked('提交编号的任务归属不唯一，请先核对任务记录。');
        }
      }
    }
  }
  const parent = parents[1];
  let address = { kind: 'session', sessionId };
  if (parent) {
    const child = (await ctx.get('subagents')?.listChildren?.(parent, signal))?.find(item => item.id === sessionId);
    if (!child || child.mode !== 'continuable' || snapshot.values.subagent?.mode !== child.mode) {
      return blocked('该子会话无法确认可续聊，请复制问题。');
    }
    address = { kind: 'subagent', parentSessionId: parent, childSessionId: sessionId, mode: child.mode };
  }
  return { address, current: () => currentWorkspace() && !parents.some(id => registry.archivedSessionIds.includes(id)) };
}

export function createFollowups(client, controller, lifetime) {
  // A native child records requestId as provenance but can admit the same ID twice.
  // Keep the outcome of each actual delivery for this Host lifetime, including lost receipts.
  const deliveries = new Map();
  async function send(ctx, peer, input, signal) {
    const { operation, sessionId, challengeId, baseUrl, account, attemptId, requestId } = input;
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
      if (detail?.id !== challengeId || detail.contentGated !== false) return blocked('无法核实当前身份可查看官方题面，请重新打开赛题。');
    }
    if (operation === 'analyze') {
      const rows = await client.getUserSubmissions(options);
      const row = rows.find(item => item?.attemptId === attemptId && String(item.challengeId) === challengeId && String(item.authorId) === account);
      if (!row) return blocked('当前账号的提交历史无法核实这条记录。');
      const detail = await client.getAttempt(attemptId, options);
      const score = attemptScore(detail);
      if (detail?.id !== attemptId || String(detail.challengeId) !== challengeId || (detail.authorId != null && String(detail.authorId) !== account)
        || !(score.scoreIsFinal || score.failed)) return blocked('无法核实这次提交的最终成绩或失败状态。');
    }
    const target = await verifiedTarget(ctx, input, signal);
    if (!target.address) return target;
    if (!await sameIdentity()) return changed();
    if (operation === 'explain') {
      const selected = await controller.inspect({ workspaceId: input.workspaceId }, signal);
      if (selected.kind !== 'existing' || selected.sessionId !== sessionId || selected.archived) {
        return blocked('所选主控已变更或不可用，请重新确认。');
      }
    }
    // The identity read used the captured token. Check the active credential after resolving the target.
    if (await client.currentToken() !== token || client.baseUrl !== baseUrl) return changed();
    signal.throwIfAborted();
    if (peer !== ctx.get('connection')?.browserPeer || peer.signal?.aborted) return blocked('无法核实工作台用户操作。');
    if (!target.current()) return blocked('原对话已归档或离开工作区。');
    const { address } = target;
    const child = address.kind === 'subagent';
    const ids = child ? [address.parentSessionId, sessionId] : [sessionId];
    const canOpen = permitted(ctx, peer, 'session/follow', { address }, ids);
    const open = canOpen ? { address } : {};
    const content = [{ type: 'text', text: followupText(input) }];
    const request = child ? { parentSessionId: address.parentSessionId, childSessionId: sessionId, mode: 'continuable', delivery: 'queue', requestId, content }
      : { sessionId, mode: 'queue', requestId, content };
    const service = child ? ctx.get('subagents') : ctx.sessionController;
    if (typeof service?.prompt !== 'function' || !permitted(ctx, peer, child ? 'subagents/prompt' : 'session/prompt', request, ids)) {
      return { ...blocked('缺少向原对话发送问题的能力或权限，可复制问题。'), ...open };
    }
    if (child && !ctx.agents.get(address.parentSessionId)) return { ...blocked('请先打开直接父会话，再向原子会话提问。'), ...open };
    const key = JSON.stringify([operation, baseUrl, account, input.workspaceId, sessionId, challengeId, attemptId]);
    const previous = deliveries.get(requestId);
    if (previous && previous.key !== key) return blocked('此请求编号已用于另一项操作。');
    if (!previous) {
      signal.throwIfAborted();
      const deliver = async () => {
        try {
          const ack = await service.prompt(request, signal);
          if (child ? typeof ack?.messageId === 'string' && !!ack.messageId : ack?.accepted === true) return { kind: 'accepted' };
          return ack?.accepted === false ? blocked('DSH 拒收了问题，可复制问题。') : unknown;
        } catch (error) {
          if (error?.code === 'subagent/parent-unavailable') return blocked('请先打开直接父会话，再向原子会话提问。');
          if (child && error?.code === 'subagent/delivery-unavailable') return blocked('子会话当前无法接收排队问题，可复制问题。');
          if (child && error?.code === 'subagent/not-resumable') return blocked('该子会话无法续聊，可复制问题。');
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
    if (!peer || peer !== ctx.get('connection')?.browserPeer || peer.signal?.aborted) return blocked('无法核实工作台用户操作。');
    const signals = [signal, peer.signal, lifetime].filter(Boolean);
    try { return await send(ctx, peer, input, AbortSignal.any(signals)); }
    catch { return blocked('无法核实当前身份、题面或目标对话，请重新核对。'); }
  };
}
