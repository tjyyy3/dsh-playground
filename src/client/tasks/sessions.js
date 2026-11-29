export function playgroundTaskSessions(catalog) {
  return catalog.ids.map((id) => catalog.byId[id]).filter((session) =>
    session && !session.parentId && (session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ')));
}
