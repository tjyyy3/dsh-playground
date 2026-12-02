export function playgroundTaskSessions(catalog, controllerTasks) {
  const ids = new Set([...catalog.ids, ...controllerTasks?.keys() ?? []]);
  return [...ids].map((id) => catalog.byId[id]).filter((session) => {
    if (!session) return false;
    if (session.parentId) return controllerTasks?.get(session.id)?.parentSessionId === session.parentId;
    return session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ');
  });
}

export function matchesControllerTask(target, catalog, addresses, archivedIds) {
  const id = target.address.childSessionId;
  const session = catalog.byId[id];
  const projection = catalog.projectionsBySession?.[id];
  const values = projection ? projection.state === 'ready' && projection.values : session?.projectionValues;
  const task = values?.playgroundTask?.task;
  return Boolean(task && matchesAddress(target, session, addresses?.get(id), archivedIds)
    && target.baseUrl && task.baseUrl === target.baseUrl && String(task.challengeId) === target.challengeId);
}

export function matchesLinkedControllerTask(target, catalog, links, archivedIds) {
  const id = target.address.childSessionId;
  const session = catalog.byId[id];
  const projection = catalog.projectionsBySession?.[id];
  const values = projection?.state === 'ready' ? projection.values : session?.projectionValues;
  const link = links?.get(id);
  return Boolean(link && !values?.playgroundTask?.task && link.workspaceId === target.workspaceId
    && target.baseUrl && link.challenge.baseUrl === target.baseUrl && link.challenge.id === target.challengeId
    && matchesAddress(target, session, link.address, archivedIds));
}

function matchesAddress(target, session, current, archivedIds) {
  const { childSessionId, parentSessionId, mode } = target.address;
  return parentSessionId && !archivedIds?.includes(childSessionId) && session?.parentId === parentSessionId
    && current?.parentSessionId === parentSessionId && current.childSessionId === childSessionId && current.mode === mode
    && (!session.workspaceId || session.workspaceId === target.workspaceId);
}
