export function playgroundTaskSessions(catalog, controllerTasks) {
  const ids = new Set([...catalog.ids, ...controllerTasks?.keys() ?? []]);
  return [...ids].map((id) => catalog.byId[id]).filter((session) => {
    if (!session) return false;
    if (session.parentId) return controllerTasks?.get(session.id)?.parentSessionId === session.parentId;
    return session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ');
  });
}

export function matchesControllerTask(target, catalog, addresses, archivedIds) {
  const { childSessionId: id, parentSessionId, mode } = target.address;
  const current = addresses?.get(id);
  const session = catalog.byId[id];
  const projection = catalog.projectionsBySession?.[id];
  const values = projection ? projection.state === 'ready' && projection.values : session?.projectionValues;
  const task = values?.playgroundTask?.task;
  return Boolean(task && !archivedIds?.includes(id) && session?.parentId === parentSessionId
    && current?.parentSessionId === parentSessionId && current.mode === mode && (!session.workspaceId || session.workspaceId === target.workspaceId)
    && target.baseUrl && task.baseUrl === target.baseUrl && String(task.challengeId) === target.challengeId);
}
