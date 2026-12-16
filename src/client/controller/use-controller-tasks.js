import * as React from 'react';
import { taskAttemptIds } from '../../../lib/task/evidence.js';
import { useRequestScope } from '../shared/request-scope.js';

function snapshotRevisions(snapshot, { expectedId, workspaceId, controllerSelection, workspaceSessionIdsRef }) {
  if (!snapshot || typeof snapshot !== 'object') return { structural: snapshot, activity: snapshot };
  const { byId, phase, projectionsBySession } = snapshot;
  const projection = (id) => projectionsBySession?.[id]?.values ?? byId?.[id]?.projectionValues;
  const parent = projection(expectedId);
  const children = parent?.subagentCatalog ?? [];
  const saved = controllerSelection.taskSnapshot;
  const rows = saved?.workspaceId === workspaceId && saved.sessionId === expectedId ? saved.value.rows : [];
  const taskIds = [...new Set([...children.map(({ id }) => id),
    ...(rows ?? []).filter(({ source }) => source !== 'controller-direct').map(({ childId }) => childId)])];
  const knownWorkspaceIds = workspaceSessionIdsRef.current;
  const workspaceSessionIdsList = [...new Set([
    ...(knownWorkspaceIds ?? []),
    ...Object.values(byId ?? {}).filter((session) => session && session.workspaceId === workspaceId).map((session) => session.id),
  ])].filter((id) => id && id !== expectedId).sort();
  const structural = JSON.stringify([phase, parent?.subagentCatalog, parent?.playgroundController, parent?.playgroundControllerNotices,
    parent?.playgroundObserved, byId?.[expectedId]?.workspaceId, byId?.[expectedId]?.running,
    taskIds.map((id) => {
      const child = projection(id);
      return [id, byId?.[id]?.running, child?.subagentTiming?.active?.since,
        child?.subagentTiming?.lastTurnCompleted, taskAttemptIds(child?.playgroundTask)];
    }),
    workspaceSessionIdsList.map((id) => {
      const sibling = projection(id);
      return [id, byId?.[id]?.running, byId?.[id]?.displayTitle,
        sibling?.playgroundController, sibling?.subagentCatalog, sibling?.playgroundControllerNotices,
        sibling?.playgroundTask?.task?.challengeId, sibling?.playgroundTask?.task?.baseUrl,
        sibling?.playgroundObserved?.latest];
    })]);
  const activity = JSON.stringify(taskIds.map((id) => {
    const child = projection(id);
    return [id, byId?.[id]?.updatedAt, child?.turnOutline];
  }));
  return { structural, activity };
}

export function useControllerTaskSnapshot({ workspaceId, expectedId, tasksVisible, controllerTasks, includeChallengeId, taskRetry, controllerSelection, controllerTaskChanges, workspaceSessionIdsRef }) {
  const [taskSnapshot, setTaskSnapshot] = React.useState(null);
  const taskReadScope = useRequestScope([workspaceId, expectedId, controllerTasks, includeChallengeId, tasksVisible, taskRetry]);
  React.useEffect(() => {
    setTaskSnapshot((current) => current?.workspaceId === workspaceId && current.sessionId === expectedId ? current : null);
  }, [workspaceId, expectedId]);
  React.useEffect(() => {
    if (!tasksVisible || !workspaceId || !expectedId || !controllerTasks) return;
    let queued = false;
    const refresh = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (taskReadScope.pending('tasks')) { queued = true; return; }
      const read = taskReadScope.begin('tasks');
      if (!read) return;
      try {
        const value = await controllerTasks({ workspaceId, sessionId: expectedId, ...(includeChallengeId && { includeChallengeId }) }, read.signal);
        if (read.isCurrent()) {
          const snapshot = { workspaceId, sessionId: expectedId, value, updatedAt: Date.now() };
          if (value?.kind === 'ready') controllerSelection.taskSnapshot = snapshot;
          setTaskSnapshot(snapshot);
        }
      } catch {
        if (read.isCurrent()) setTaskSnapshot({ workspaceId, sessionId: expectedId, value: { kind: 'unavailable' } });
      } finally {
        const current = read.isCurrent();
        read.finish();
        if (current && queued) { queued = false; void refresh(); }
      }
    };
    const changes = controllerTaskChanges;
    const revisions = (snapshot) => snapshotRevisions(snapshot, { expectedId, workspaceId, controllerSelection, workspaceSessionIdsRef });
    let observed = revisions(changes?.getSnapshot());
    let activityWindowOpen = true;
    let dirty = false;
    const stop = changes?.subscribe(() => {
      const next = revisions(changes.getSnapshot());
      const structuralChanged = next.structural !== observed.structural;
      const activityChanged = next.activity !== observed.activity;
      observed = next;
      if (structuralChanged) {
        dirty = false;
        activityWindowOpen = false;
        void refresh();
        return;
      }
      if (!activityChanged) return;
      if (activityWindowOpen) {
        activityWindowOpen = false;
        dirty = false;
        void refresh();
      } else {
        dirty = true;
      }
    });
    const timer = setInterval(() => {
      if (!changes?.getSnapshot() || dirty) {
        dirty = false;
        activityWindowOpen = false;
        void refresh();
      } else {
        activityWindowOpen = true;
      }
    }, 4000);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      dirty = false;
      activityWindowOpen = false;
      void refresh();
    };
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibility);
    void refresh();
    return () => {
      stop?.();
      clearInterval(timer);
      taskReadScope.abort('tasks');
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [workspaceId, expectedId, controllerTasks, includeChallengeId, tasksVisible, taskReadScope, controllerTaskChanges, controllerSelection]);
  return { taskSnapshot, setTaskSnapshot };
}
