export function playgroundTaskSessions(catalog, controllerTasks) {
  return catalog.ids.map((id) => catalog.byId[id]).filter((session) => {
    if (!session) return false;
    if (session.parentId) return controllerTasks?.get(session.id)?.parentSessionId === session.parentId;
    return session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ');
  });
}
