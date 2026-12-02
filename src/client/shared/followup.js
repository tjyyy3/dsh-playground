import * as React from 'react';
import { explanationRequestPrefix, followupText } from '../../../lib/followup-text.js';
import { h } from './react.js';
import { msg, usePluginLanguage } from './preferences.js';
import { useRequestScope } from './request-scope.js';

const reasons = {
  identity_changed: ['账号或平台已变化，请在当前身份下重新确认。', 'The account or platform changed. Confirm again with your current account and platform.'],
  target_unverified: ['无法核实原对话的归属，请查看工作区和任务记录。', 'Could not verify which chat owns this request. Check the workspace and task records.'],
  attempt_owner_ambiguous: ['提交编号的任务归属不唯一，请先核对任务记录。', 'More than one task claims this submission ID. Check the task records first.'],
  child_mode_unverified: ['该子会话无法确认可续聊，请复制问题。', 'Could not verify that this child chat can be resumed. You can copy the question.'],
  statement_unverified: ['无法核实当前身份可查看官方题面，请重新打开赛题。', 'Could not verify access to the official statement. Reopen the challenge.'],
  attempt_history_unverified: ['当前账号的提交历史无法核实这条记录。', 'Could not verify this submission in the current account’s history.'],
  attempt_result_unverified: ['无法核实这次提交的最终成绩或失败状态。', 'Could not verify a final score or failure for this submission.'],
  controller_changed: ['所选主控已变更或不可用，请重新确认。', 'The selected controller changed or is unavailable. Confirm the controller again.'],
  peer_unverified: ['无法核实工作台用户操作。', 'Could not verify this Workbench action.'],
  target_changed: ['原对话已归档或离开工作区。', 'The original chat was archived or left the workspace.'],
  send_unavailable: ['缺少向原对话发送问题的能力或权限，可复制问题。', 'Messaging the original chat is unavailable or denied. You can copy the question.'],
  parent_unavailable: ['请先打开直接父会话，再向原子会话提问。', 'Open the direct parent chat before asking the child chat.'],
  parent_archived: ['父会话或其上级已归档，请先恢复并打开直接父会话。', 'A parent chat is archived. Restore it, then open the direct parent chat.'],
  request_conflict: ['此请求编号已用于另一项操作。', 'This request ID is already in use for another action.'],
  prompt_refused: ['DSH 拒收了问题，可复制问题。', 'DSH refused the question. You can copy it.'],
  child_delivery_unavailable: ['子会话当前无法接收排队问题，可复制问题。', 'The child chat cannot queue questions right now. You can copy the question.'],
  child_not_resumable: ['该子会话无法续聊，可复制问题。', 'This child chat cannot be resumed. You can copy the question.'],
  verification_failed: ['无法核实当前身份、题面或目标对话，请重新核对。', 'Could not verify the account, challenge statement or target chat. Check them and try again.'],
  request_unavailable: ['无法核实账号、工作区或发送能力，可复制问题。', 'Could not verify the account, workspace or messaging capability. You can copy the question.'],
  rpc_unavailable: ['当前 DSH 无法发送此问题，可复制问题。', 'This DSH installation cannot send the question. You can copy it.'],
  rpc_denied: ['当前连接没有发送此问题的权限，可复制问题。', 'This connection cannot send the question. You can copy it.'],
};

function deliveryStatus({ kind, code }) {
  if (kind === 'accepted') return msg('问题已排队。', 'Question queued.');
  if (kind === 'blocked') return Object.hasOwn(reasons, code) ? msg(...reasons[code])
    : msg('无法发送问题，可复制问题。', 'Could not send the question. You can copy it.');
  return msg('接收回执不明，请先查看原对话。', 'Delivery is uncertain. Check the original chat first.');
}

export const explanationLabel = () => msg('AI 讲解，以官方题面为准', 'AI explanation. Refer to the official statement.');

export function ExplanationTurnLabel({ turn, useChat }) {
  usePluginLanguage();
  const explained = useChat(snapshot => snapshot.locations.getTurn(turn.turn).some(key => {
    const node = snapshot.nodes.get(key);
    return (node?.kind === 'user' || node?.kind === 'steering') && node.data.source?.kind === 'user' &&
      node.data.source.rpcId?.startsWith(explanationRequestPrefix);
  }));
  return explained ? h('small', null, explanationLabel()) : null;
}

export function FollowupAction({ operation, sessionId, workspaceId, challengeId, attemptId, baseUrl, account, active = true,
  followup, open, useSessionAccess, label, autoOpen = false }) {
  usePluginLanguage();
  const canOpenSelectedController = useSessionAccess?.(sessionId, 'session/follow') === true;
  const scope = useRequestScope([operation, sessionId, workspaceId, challengeId, attemptId, baseUrl, account, active, followup]);
  const [state, setState] = React.useState({});
  const senderFocus = React.useRef(null);
  const result = state.scope === scope ? state : {};
  const rpcRefused = result.kind === 'blocked' && (result.code === 'rpc_unavailable' || result.code === 'rpc_denied');
  const address = result.address ?? (rpcRefused && operation === 'explain' && canOpenSelectedController ? { kind: 'session', sessionId } : undefined);
  const text = followupText({ operation, challengeId, attemptId });
  const openOriginal = async (address) => {
    if (!scope.isCurrent() || !active || !address || !open) return;
    try {
      await open(address.kind === 'session' ? address.sessionId : {
        parentSessionId: address.parentSessionId, childSessionId: address.childSessionId, mode: address.mode });
    } catch {
      if (scope.isCurrent()) setState(previous => ({ ...previous, note: msg('无法打开原对话，请再试一次。', 'Could not open the original chat. Try opening it again.') }));
    }
  };
  const send = async (event) => {
    if (!active || !scope.isCurrent() || scope.pending('send')) return;
    const request = scope.begin('send');
    const trigger = event?.currentTarget;
    senderFocus.current = trigger && typeof document !== 'undefined' && document.activeElement === trigger
      ? { scope, trigger } : null;
    // Keep this confirmation consumed until its target unmounts or changes.
    setState({ scope, busy: true });
    const input = { operation, requestId: crypto.randomUUID(), workspaceId, sessionId, baseUrl,
      account: account == null ? null : String(account), challengeId, ...(attemptId && { attemptId }) };
    let response;
    if (!followup || !baseUrl || !workspaceId || (operation !== 'explain' && account == null)) {
      response = { kind: 'blocked', code: 'request_unavailable' };
    } else {
      try { response = await followup(input, request.signal); }
      catch { response = { kind: 'unknown' }; }
    }
    if (!request.isCurrent()) return;
    setState({ scope, done: true, ...response });
    if (response?.kind === 'accepted' && autoOpen) await openOriginal(response.address);
  };
  const focusStatus = (node) => {
    if (!node || senderFocus.current?.scope !== scope) return;
    const { trigger } = senderFocus.current;
    senderFocus.current = null;
    if (document.activeElement === trigger || document.activeElement === document.body) node.focus();
  };
  return h('div', { className: 'pg-actions' },
    !result.done ? h('button', { className: 'pg-button', type: 'button', disabled: !active || result.busy, onClick: send }, label) : null,
    result.done ? h('span', { role: 'status', tabIndex: -1, ref: focusStatus }, deliveryStatus(result)) : null,
    result.done && result.kind === 'blocked' ? h('button', { className: 'pg-button', type: 'button',
      onClick: async () => {
        try { await navigator.clipboard.writeText(text); if (scope.isCurrent()) setState(previous => ({ ...previous, note: msg('已复制问题。', 'Question copied.') })); }
        catch { if (scope.isCurrent()) setState(previous => ({ ...previous, note: text })); }
      } }, msg('复制问题', 'Copy question')) : null,
    address && open ? h('button', { className: 'pg-button', type: 'button', onClick: () => openOriginal(address) },
      msg('打开原对话', 'Open original chat')) : null,
    result.note ? h('span', { role: 'status' }, result.note) : null);
}
