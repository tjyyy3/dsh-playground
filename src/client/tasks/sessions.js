export function playgroundTaskSessions(catalog, controllerTasks) {
  // rc5 includes cataloged and retained subagents in byId even when they are absent from ids.
  const ids = controllerTasks?.size ? [...new Set([...catalog.ids, ...controllerTasks.keys()])] : catalog.ids;
  return ids.map((id) => catalog.byId[id]).filter((session) => {
    if (!session) return false;
    if (session.parentId) return controllerTasks?.get(session.id)?.parentSessionId === session.parentId;
    return session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ');
  });
}
