import { webRootOf } from '../shared/web-address.js';

export function controllerNativeAddresses(rows, catalog, archivedIds, controllerId, workspaceId) {
  return new Map(rows?.flatMap(({ childId, mode, ownerControllerId }) => {
    const owner = ownerControllerId || controllerId;
    const child = catalog.byId[childId];
    if (!owner || !child || child.id !== childId || child.parentId !== owner
      || (child.workspaceId && child.workspaceId !== workspaceId) || archivedIds?.includes(childId)
      || (mode !== 'continuable' && mode !== 'one-shot')) return [];
    return [[childId, { parentSessionId: owner, childSessionId: childId, mode }]];
  }));
}

export function controllerTaskProjection(catalog, id, challenge, includeCached) {
  const projection = catalog.projectionsBySession?.[id];
  if (projection && projection.state !== 'ready' && !includeCached) return;
  const values = projection?.state === 'ready' ? projection.values : catalog.byId[id]?.projectionValues;
  const task = values?.playgroundTask?.task;
  if (task && (!task.mode || task.mode === 'participate') && (!challenge || (String(task.challengeId) === String(challenge.id)
    && (!task.baseUrl || !challenge.baseUrl || webRootOf(task.baseUrl) === webRootOf(challenge.baseUrl))))) return values;
}

export function playgroundTaskSessions(catalog, controllerAddresses, controllerLinks) {
  // rc5 includes cataloged and retained subagents in byId even when they are absent from ids.
  const ids = new Set([...catalog.ids, ...controllerAddresses?.keys() ?? []]);
  return [...ids].map((id) => catalog.byId[id]).filter((session) => {
    if (!session) return false;
    if (!session.parentId) return session.projectionValues?.playgroundTask?.task || session.displayTitle?.startsWith('Playground · ');
    if (controllerAddresses?.get(session.id)?.parentSessionId !== session.parentId) return false;
    const challenge = controllerLinks?.get(session.id)?.challenge;
    return Boolean(controllerTaskProjection(catalog, session.id, challenge, true));
  });
}

export function resolveControllerDestination(target, catalog, addresses, links, archivedIds, rowsPending) {
  const { childSessionId, parentSessionId, mode } = target.address;
  const session = catalog.byId[childSessionId];
  const address = addresses?.get(childSessionId);
  const link = links?.get(childSessionId);
  const matchesAddress = (current) => current?.parentSessionId === parentSessionId
    && current.childSessionId === childSessionId && current.mode === mode;
  const unavailable = { kind: 'unavailable' };
  if (!childSessionId || !parentSessionId || !target.workspaceId || !target.baseUrl
    || (mode !== 'continuable' && mode !== 'one-shot') || archivedIds?.includes(childSessionId) || archivedIds?.includes(parentSessionId)
    || (session && (session.id !== childSessionId || session.parentId !== parentSessionId
      || (session.workspaceId && session.workspaceId !== target.workspaceId)))
    || (address && !matchesAddress(address)) || (link && (!matchesAddress(link.address) || link.workspaceId !== target.workspaceId
      || link.challenge.baseUrl !== target.baseUrl || link.challenge.id !== target.challengeId))) return unavailable;
  if (!session || (!address && !link)) return rowsPending ? { kind: 'pending' } : unavailable;

  const projection = catalog.projectionsBySession?.[childSessionId];
  if (projection ? projection.state !== 'ready' : !session.projectionValues) return { kind: 'pending', readProjection: true };
  const values = projection ? projection.values : session.projectionValues;
  const task = values?.playgroundTask?.task;
  if (task) {
    return task.baseUrl === target.baseUrl && String(task.challengeId) === target.challengeId
      && (!task.mode || task.mode === 'participate') ? { kind: 'bound' } : unavailable;
  }
  return link && !target.attempt && !target.requireBinding ? { kind: 'linked', link } : unavailable;
}

export function knownTaskStates(catalog, archivedIds) {
  const ids = new Set([...catalog.ids, ...archivedIds ?? [], ...Object.keys(catalog.projectionsBySession ?? {})]);
  for (const session of Object.values(catalog.byId)) {
    if (session?.parentId) ids.add(session.id);
  }
  const owners = new Map();
  for (const id of ids) {
    const projection = catalog.projectionsBySession?.[id];
    const values = projection?.state === 'ready' ? projection.values : catalog.byId[id]?.projectionValues;
    if (values?.playgroundTask) owners.set(id, values.playgroundTask);
  }
  return owners;
}
