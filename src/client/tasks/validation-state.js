import * as React from 'react';
import { useRequestScope } from '../shared/request-scope.js';

const empty = Object.freeze([]);
const refreshMs = 12000;

export function useValidationRecords({ validation, workspaceId, account, platformBase, view, active }) {
  const [snapshot, setSnapshot] = React.useState({});
  const [operation, setOperation] = React.useState({});
  const [draftState, setDraftState] = React.useState({});
  const scope = useRequestScope([validation, workspaceId, account, platformBase]);
  const address = { workspaceId, expectedAccountId: String(account), expectedBaseUrl: platformBase };
  const enabled = typeof validation === 'function' && Boolean(workspaceId && platformBase) && account != null;

  React.useEffect(() => {
    if (!active || !enabled) return;
    let stopped = false;
    let timer;
    const refresh = async () => {
      if (stopped) return;
      if (!globalThis.document?.hidden && !scope.pending('mutation') && !scope.pending('list')) {
        const request = scope.begin('list');
        try {
          if (request) {
            const value = await validation({ action: 'list', ...address }, request.signal);
            if (request.isCurrent()) setSnapshot({ scope, entries: value.kind === 'ready' ? value.entries : empty });
          }
        } catch {
          // Keep the last successful read for this account and workspace during a transport interruption.
        } finally {
          request?.finish();
        }
      }
      if (!stopped) timer = setTimeout(refresh, refreshMs);
    };
    const visible = () => {
      if (globalThis.document?.hidden || scope.pending('list')) return;
      clearTimeout(timer);
      void refresh();
    };
    void refresh();
    globalThis.document?.addEventListener?.('visibilitychange', visible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      scope.abort('list');
      globalThis.document?.removeEventListener?.('visibilitychange', visible);
    };
  }, [active, enabled, validation, workspaceId, scope, view]);

  async function update(input) {
    if (!active || !enabled || scope.pending('mutation')) return;
    const request = scope.begin('mutation');
    if (!request) return;
    scope.abort('list');
    setOperation({ scope, pending: input.action, attemptId: input.attemptId, id: input.id });
    let error;
    try {
      const value = await validation(input.action === 'list' ? { action: 'list', ...address } : { ...input, ...address }, request.signal);
      if (!request.isCurrent()) return;
      if (value.kind === 'ready') setSnapshot((previous) => {
        if (input.action === 'list') return { scope, entries: value.entries };
        const changes = new Map(value.entries.map((entry) => [entry.id, entry]));
        for (const entry of previous.scope === scope ? previous.entries : empty) {
          if (!changes.has(entry.id)) changes.set(entry.id, entry);
        }
        return { scope, entries: [...changes.values()] };
      });
      else if (input.action !== 'start') error = value.code ?? 'unavailable';
      return value;
    } catch {
      if (input.action === 'start') return { kind: 'blocked', code: 'validation_unavailable' };
      error = 'unavailable';
    } finally {
      if (request.isCurrent()) setOperation({ scope, error, attemptId: input.attemptId, id: input.id });
      request.finish();
    }
  }

  function saveDraft(attemptId, field, value) {
    if (!enabled || !scope.isCurrent()) return;
    setDraftState((previous) => {
      const items = new Map(previous.scope === scope ? previous.items : []);
      items.set(attemptId, { ...items.get(attemptId), [field]: value });
      return { scope, items };
    });
  }

  async function inspect(attemptId, signal) {
    if (!active || !enabled || !scope.isCurrent()) return;
    const value = await validation({ action: 'preview', ...address, attemptId }, signal);
    if (scope.isCurrent() && !signal.aborted) return value;
  }

  return {
    scope,
    enabled,
    platformBase,
    entries: enabled && snapshot.scope === scope ? snapshot.entries : empty,
    operation: operation.scope === scope ? operation : undefined,
    draftItems: draftState.scope === scope ? draftState.items : undefined,
    saveDraft,
    inspect,
    update,
  };
}

export function validationActions(flow, entry, attemptId = entry?.attemptId) {
  const operation = flow?.operation;
  const current = operation && (entry ? operation.id === entry.id || operation.attemptId === attemptId : operation.attemptId === attemptId);
  return {
    pending: Boolean(operation?.pending),
    error: current && operation.error,
    confirm: entry && (() => flow.update({ action: 'confirm', id: entry.id })),
    refresh: entry && (() => flow.update({ action: 'list', id: entry.id })),
    saveNote: entry && (async (note) => (await flow.update({ action: 'note', id: entry.id, note }))?.kind === 'ready'),
    draft: flow?.draftItems?.get(attemptId),
    saveDraft: flow?.saveDraft && ((field, value) => flow.saveDraft(attemptId, field, value)),
  };
}
