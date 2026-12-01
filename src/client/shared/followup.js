import * as React from 'react';
import { followupText } from '../../../lib/followup-text.js';
import { h } from './react.js';
import { msg } from './preferences.js';
import { useRequestScope } from './request-scope.js';

export function FollowupAction({ operation, sessionId, workspaceId, challengeId, attemptId, baseUrl, account, active = true,
  followup, open, label, autoOpen = false }) {
  const scope = useRequestScope([operation, sessionId, workspaceId, challengeId, attemptId, baseUrl, account, active, followup]);
  const [state, setState] = React.useState({});
  const result = state.scope === scope ? state : {};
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
  const send = async () => {
    if (!active || !scope.isCurrent() || scope.pending('send')) return;
    const request = scope.begin('send');
    // Keep this confirmation consumed until its target unmounts or changes.
    setState({ scope, busy: true });
    const input = { operation, requestId: crypto.randomUUID(), workspaceId, sessionId, baseUrl,
      account: account == null ? null : String(account), challengeId, ...(attemptId && { attemptId }) };
    let response;
    if (!followup || !baseUrl || !workspaceId || (operation !== 'explain' && account == null)) {
      response = { reason: msg('无法核实账号、工作区或发送能力，可复制问题。', 'Could not verify the account, workspace or messaging capability. Copy the question instead.') };
    } else {
      try { response = await followup(input, request.signal); }
      catch { response = { kind: 'unknown' }; }
    }
    if (!request.isCurrent()) return;
    setState({ scope, done: true, ...response });
    if (response?.kind === 'accepted' && autoOpen) await openOriginal(response.address);
  };
  return h('div', { className: 'pg-actions' },
    !result.done ? h('button', { className: 'pg-button', type: 'button', disabled: !active || result.busy, onClick: send }, label) : null,
    result.done ? h('span', { role: 'status' }, result.kind === 'accepted' ? msg('问题已排队。', 'Question queued.')
      : result.reason || msg('接收回执不明，请先查看原对话。', 'Delivery is uncertain. Check the original chat first.')) : null,
    result.done && result.kind !== 'accepted' && result.kind !== 'unknown' ? h('button', { className: 'pg-button', type: 'button',
      onClick: async () => {
        try { await navigator.clipboard.writeText(text); if (scope.isCurrent()) setState(previous => ({ ...previous, note: msg('已复制问题。', 'Question copied.') })); }
        catch { if (scope.isCurrent()) setState(previous => ({ ...previous, note: text })); }
      } }, msg('复制问题', 'Copy question')) : null,
    result.address && open ? h('button', { className: 'pg-button', type: 'button', onClick: () => openOriginal(result.address) },
      msg('打开原对话', 'Open original chat')) : null,
    result.note ? h('span', { role: 'status' }, result.note) : null);
}
