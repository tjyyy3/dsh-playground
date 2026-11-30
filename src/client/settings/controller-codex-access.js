import * as React from 'react';
import { useRequestScope } from '../shared/request-scope.js';

export function useControllerCodexAccess(active, query, update) {
  const scope = useRequestScope([active, query, update]);
  const [snapshot, setSnapshot] = React.useState(null);
  const [saving, setSaving] = React.useState(null);
  const state = snapshot?.scope === scope ? snapshot.state : {};
  const show = (next) => setSnapshot({ scope, state: next });

  async function readSetting(signal) {
    try {
      const value = await query({ action: 'controller_codex_access' }, signal);
      if (typeof value?.enabled === 'boolean' && typeof value.editable === 'boolean') {
        return update ? value : { enabled: value.enabled, editable: false, reason: 'editor_unavailable' };
      }
    } catch {}
    return { reason: 'read_failed' };
  }

  async function read() {
    if (!active || scope.pending('save') || scope.pending('read')) return;
    const request = scope.begin('read');
    if (!request) return;
    show({});
    const next = await readSetting(request.signal);
    if (request.isCurrent()) {
      request.finish();
      show(next);
    }
  }
  React.useEffect(() => { read(); }, [scope]);

  async function save(enabled) {
    if (!state.editable || scope.pending('save')) return;
    const request = scope.begin('save');
    if (!request) return;
    scope.abort('read');
    setSaving(scope);
    let result;
    try {
      result = await update(enabled, request.signal);
    } catch {
      // The Loader can disconnect the old service while applying a persisted change.
      // Read the active value after reconnecting. A dropped reply never triggers another write.
    }
    if (!request.isCurrent()) return;
    let next;
    if (result?.ok === false) {
      const current = await readSetting(request.signal);
      const reason = result.reason || 'save_failed';
      const readOnly = ['editor_unavailable', 'entry_unavailable', 'editor_path_incompatible', 'config_layer_read_only'].includes(reason);
      next = {
        enabled: current.enabled ?? state.enabled,
        editable: current.editable ?? (readOnly ? false : undefined),
        reason: current.editable && readOnly ? 'save_failed' : current.editable === false ? current.reason ?? reason : reason,
      };
    } else {
      for (const delay of [0, 150, 400, 800, 1500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!request.isCurrent()) return;
        next = await readSetting(request.signal);
        if (next.enabled === enabled) break;
      }
      next = next.enabled === enabled ? { ...next, saved: true }
        : { enabled: next.enabled, reason: result?.ok ? 'refresh_after_save' : 'save_unconfirmed' };
    }
    if (request.isCurrent()) {
      request.finish();
      show(next);
      setSaving(null);
    }
  }

  return { state, busy: saving === scope, read, save };
}
