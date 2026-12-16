import { usageSteps } from './shared/help.js';
import { resolveText } from './shared/locale.js';
import { msg, usePluginLanguage } from './shared/preferences.js';
import * as React from 'react';
import { attemptKey, attemptRefreshMs, clock, noArchiveError, receiptAttemptId, receiptKey, receiptPending, refreshAttempts, taskAttemptScope, unarchiveFocusMs, visibleRefreshGapMs, withLatestAttempt } from './tasks/attempts.js';
import { h } from './shared/react.js';
import { useRequestScope } from './shared/request-scope.js';
import { css } from './shared/styles.js';
import { SubmitPage } from './tasks/submit-page.js';
import { AuthStatusPanel } from './settings/auth.js';
import { CatalogPanel } from './catalog/index.js';
import { knownTaskStates, resolveControllerDestination, playgroundTaskSessions } from './tasks/sessions.js';
import { ArchivedTaskRow, TaskDetailDrawer, TaskSummaryRow } from './tasks/list.js';

function PlaygroundWorkbench({ libraryOnly, section, active = true, t: hostText, useSessions, useSessionAccess, refreshProjections, openTask, openChat, run, query, requestTask, handoff, controllerRows, controllerTaskAddresses, controllerTaskLinks, controllerRowsPending, controllerWorkspaceId, submissionDestination, account, accountName, authStatus, authRevision, catalogDestination, login, previewToken, saveToken, clearToken, credentialChanges, useWorkspaces, archiveTask, unarchiveTask, ...props }) {
  usePluginLanguage();
  const t = resolveText(hostText);
  // Subscribe to the session slices this view reads instead of the whole sessions store, so updates to
  // unrelated fields (streaming output, focus, etc.) do not re-render the catalog and task list.
  const sessionIds = useSessions((state) => state.ids);
  const sessionsById = useSessions((state) => state.byId);
  const projectionsBySession = useSessions((state) => state.projectionsBySession);
  const catalog = React.useMemo(() => ({
    ids: sessionIds ?? [], byId: sessionsById ?? {}, projectionsBySession,
  }), [sessionIds, sessionsById, projectionsBySession]);
  // DSH's archive set lives on the workspace list snapshot. Without it nothing counts as archived and
  // the archive controls stay hidden.
  const archivedIds = typeof useWorkspaces === 'function' ? useWorkspaces((value) => value?.archivedSessionIds) : undefined;
  const workspaceItems = typeof useWorkspaces === 'function' ? useWorkspaces((value) => value?.items) : undefined;
  const archiveAvailable = Array.isArray(archivedIds);
  const archivedSet = new Set(archiveAvailable ? archivedIds : []);
  const allTaskSessions = playgroundTaskSessions(catalog, controllerTaskAddresses, controllerTaskLinks)
    .filter((session) => !archivedSet.has(session.parentId));
  // Everything below counts, refreshes and selects by default from the tasks that are not archived.
  const taskSessions = allTaskSessions.filter((session) => !archivedSet.has(session.id));
  const archivedTasks = allTaskSessions.filter((session) => archivedSet.has(session.id));
  const [selected, setSelected] = React.useState(() => taskSessions.find((session) => (session.retainedBy?.mainView ?? 0) > 0)?.id || taskSessions[0]?.id || '');
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [navigation, setNavigation] = React.useState({});
  const newDestination = active && submissionDestination && submissionDestination !== navigation.received ? submissionDestination : null;
  const unavailable = msg('参赛任务已不可见，或父子对话地址已变更。请重新选择任务。', 'The task is unavailable or its child chat address changed. Select a task again.');
  const destination = newDestination ?? navigation.target;
  const targetKind = newDestination ? undefined : navigation.targetKind;
  const resolveDestination = (target, requireBinding) => {
    if (target.address && controllerWorkspaceId && target.workspaceId !== controllerWorkspaceId) {
      return { kind: 'unavailable' };
    }
    const checkingAuth = authStatus === 'checking' || authStatus === 'unavailable';
    const accountMismatch = target.account !== account && (!checkingAuth || account != null);
    const platformMismatch = target.baseUrl !== props.platformBase && (!checkingAuth || props.platformBase);
    if (accountMismatch || platformMismatch) return { kind: 'unavailable' };
    if (checkingAuth) return { kind: 'pending' };
    return target.address
      ? resolveControllerDestination(requireBinding ? { ...target, requireBinding: true } : target, catalog, controllerTaskAddresses, controllerTaskLinks, archivedIds, controllerRowsPending)
      : { kind: 'bound' };
  };
  const destinationResolution = destination && (!newDestination && navigation.failed
    ? { kind: 'unavailable' } : resolveDestination(destination, targetKind === 'bound'));
  const lostTarget = destinationResolution?.kind === 'unavailable';
  const verifiedKind = destination?.address && ['bound', 'linked'].includes(destinationResolution.kind) ? destinationResolution.kind : targetKind;
  const previous = newDestination && navigation.targetKind && !navigation.failed && !navigation.target.attempt
    ? { target: navigation.target, kind: navigation.targetKind } : navigation.verifiedTask;
  const previousResolution = lostTarget && previous && previous.kind !== 'unavailable'
    ? previous.target === destination || previous.target.workspaceId !== controllerWorkspaceId
      ? destinationResolution : resolveDestination(previous.target, previous.kind === 'bound')
    : undefined;
  const restorePrevious = ['bound', 'linked', 'pending'].includes(previousResolution?.kind);
  const visibleDestination = restorePrevious ? previous.target : lostTarget ? undefined : destination;
  const resolution = restorePrevious ? previousResolution : destinationResolution;
  const previousKind = previousResolution?.kind;
  const remember = previousKind && previousKind !== 'pending' && previous.kind !== previousKind;
  React.useLayoutEffect(() => {
    if (newDestination || (lostTarget && !navigation.failed) || verifiedKind !== targetKind || remember) {
      setNavigation({ received: destination, target: destination, failed: lostTarget, targetKind: verifiedKind,
        verifiedTask: remember ? { ...previous, kind: previousKind } : previous });
    }
  }, [newDestination, destination, lostTarget, navigation.failed, verifiedKind, targetKind, remember, previous, previousKind]);
  const [showArchived, setShowArchived] = React.useState(false);
  // Id of the conversation whose archive change is in flight, and the last failure with the conversation
  // it belongs to: a drawer shows only its own task's failure.
  const [archiveStatus, setArchiveStatus] = React.useState({});
  const clearArchiveError = () => setArchiveStatus((previous) => ({ ...previous, error: undefined }));
  const [split, setSplit] = React.useState(50);
  const [notice, setNotice] = React.useState({});
  const setAnnouncement = (text, owner) => setNotice({ text, owner, scope: actions });
  // Focus targets from callback refs: each task row's main button and each archived row's 取消归档 by id, the
  // archived-list toggle and the 任务总览 heading. `restored` is a successful 取消归档 from the archived list whose
  // focus move is still due: { id, next, previous } with the archived rows around it when it was pressed.
  const [nav] = React.useState(() => ({ rows: new Map(), archived: new Map(), toggle: null, heading: null, restored: null }));
  const refInto = (map, id) => (node) => { if (node) map.set(id, node); else map.delete(id); };
  // Web root reported by the latest catalog read; only tasks recorded without webUrl or baseUrl use it.
  const [webBase, setWebBase] = React.useState('');
  const [openFailure, setOpenFailure] = React.useState({});
  const clearOpenError = () => setOpenFailure({});
  // Latest platform state of each task's submission. Mutable holder plus a version counter: it lives
  // in memory only and never reaches a session projection, so refreshing writes no conversation record.
  const [, setVersion] = React.useState(0);
  const shouldPoll = active && section !== 'catalog' && resolution?.kind !== 'pending';
  const polling = useRequestScope([shouldPoll, section, account, query]);
  const store = React.useMemo(() => {
    const holder = { attempts: {}, refreshedAt: undefined, failed: false, partial: false, startedAt: undefined,
      version: 0, query: null, pendingKeys: [], taskKeys: [], receipts: new Map() };
    holder.publish = () => setVersion(++holder.version);
    return holder;
  }, [account, query]);
  const receipts = new Map();
  const pendingKeys = new Set();
  for (const item of taskSessions) {
    const state = item.projectionValues?.playgroundTask;
    const receipt = state?.receipt;
    const scope = taskAttemptScope(state);
    const attemptId = receiptAttemptId(receipt);
    const key = attemptKey(scope, attemptId);
    if (!key) continue;
    if (!receipts.has(key)) receipts.set(key, { scope, attemptId, snapshots: new Map() });
    receipts.get(key).snapshots.set(receiptKey(item.id, receipt), receipt);
    if (receiptPending(withLatestAttempt(state, store.attempts, item.id))) pendingKeys.add(key);
  }
  const anyPending = pendingKeys.size > 0;
  // The timers and listeners below read these at call time. Declared first, so they are current
  // when the mount and polling effects run.
  React.useLayoutEffect(() => { store.query = query; store.taskKeys = [...receipts.keys()]; store.pendingKeys = [...pendingKeys]; store.receipts = receipts; });
  const refresh = (keys) => refreshAttempts(store, keys, polling);
  const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  // Opening the workbench reads the pending submissions once. A mount that follows a cleanup, as in
  // StrictMode, starts over.
  React.useEffect(() => {
    if (shouldPoll && pageVisible()) refresh(store.pendingKeys);
    return () => polling.abort('attempts');
  }, [polling]);
  // While any submission is unscored: every two minutes, and when the page becomes visible again unless a
  // round began in the last 30 seconds. It depends on whether anything is pending, not on which ids, so a
  // task finishing neither requests again nor resets the timer. The ids are read when a round starts.
  React.useEffect(() => {
    if (!shouldPoll || !anyPending) return undefined;
    const tick = () => { if (pageVisible()) refresh(store.pendingKeys); };
    const onVisibility = () => { if (store.startedAt === undefined || Date.now() - store.startedAt >= visibleRefreshGapMs) tick(); };
    // Pending submissions that appear before any round has run (a list that loaded after mounting).
    if (store.startedAt === undefined) tick();
    const timer = setInterval(tick, attemptRefreshMs);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [polling, anyPending]);
  const refreshing = polling.pending('attempts');
  // A task archived from its open drawer stays selected so the drawer can offer "撤销"; once the drawer
  // is closed, the selection moves back to a task that is not archived.
  React.useEffect(() => {
    if (destination) return;
    if (selected && !allTaskSessions.some((session) => session.id === selected)) { setSelected(taskSessions[0]?.id || ''); setDrawerOpen(false); }
    else if (!drawerOpen && archivedSet.has(selected)) setSelected(taskSessions[0]?.id || '');
  }, [selected, drawerOpen, allTaskSessions.map((session) => session.id).join(','), archivedTasks.map((session) => session.id).join(',')]);
  // After 取消归档 in the archived list. While DSH's archive set still holds the task its row and button stay, with
  // focus. Once it is gone: the restored task's row, else the archived row after it (or before it, for the last),
  // else the archived-list toggle, else the 任务总览 heading (the toggle is gone with the last archived task).
  // Focus the user moved elsewhere in the meantime is left alone. The move expires `unarchiveFocusMs` after the
  // change succeeded: DSH normally publishes its archive set at once, and a move much later would pull focus away
  // from whatever the user does by then (a click on empty space also leaves focus on body). After expiry focus
  // stays where it is, as without the move. The window uses the monotonic `performance.now()`, so a system clock
  // adjustment neither stretches nor cuts it.
  React.useEffect(() => {
    const pending = nav.restored;
    if (!pending) return;
    if (!isVisible(pending)) { nav.restored = null; return; }
    if (performance.now() - pending.at > unarchiveFocusMs) { nav.restored = null; return; }
    if (archivedSet.has(pending.id)) return;
    nav.restored = null;
    const active = typeof document === 'undefined' ? undefined : document.activeElement;
    if (active && active !== document.body && active.isConnected !== false) return;
    [nav.rows.get(pending.id), nav.archived.get(pending.next), nav.archived.get(pending.previous), nav.toggle, nav.heading].find(Boolean)?.focus?.();
  });
  const fallbackTasks = lostTarget ? taskSessions.filter(({ id }) => id !== destination.address?.childSessionId
    && id !== previous?.target.address.childSessionId) : taskSessions;
  const selectedSession = (!lostTarget && drawerOpen ? allTaskSessions : fallbackTasks).find((item) => item.id === selected) ?? fallbackTasks[0];
  const session = visibleDestination ? catalog.byId[visibleDestination.address?.childSessionId] : selectedSession;
  const verifiedAddress = resolution?.kind === 'bound' || resolution?.kind === 'linked' ? visibleDestination.address : undefined;
  const currentAddress = verifiedAddress ?? (session && controllerTaskAddresses?.get(session.id));
  const actions = useRequestScope([active, section, account, section === 'submissions' ? session?.id : undefined,
    currentAddress?.parentSessionId, currentAddress?.mode, session?.parentId, destination, visibleDestination, resolution?.kind]);
  const isVisible = (entry) => entry.scope === actions && (!entry.owner || entry.owner.isCurrent());
  const archiveBusy = isVisible(archiveStatus) ? archiveStatus.busy : '';
  const archiveError = isVisible(archiveStatus) ? archiveStatus.error ?? noArchiveError : noArchiveError;
  const announcement = isVisible(notice) ? notice.text : '';
  const openError = isVisible(openFailure) ? openFailure.message : '';
  // Archive changes belong to their conversation. Keep the old neighbours for focus restoration.
  const toggleArchive = async (id, archive, { fromList = false, owner } = {}) => {
    if (!active || (owner && !owner.isCurrent()) || actions.pending('archive')) return;
    const action = actions.begin('archive');
    if (!action) return;
    const isCurrent = () => action.isCurrent() && (!owner || owner.isCurrent());
    const target = { scope: actions, owner };
    setArchiveStatus({ ...target, busy: id });
    setAnnouncement('', owner);
    nav.restored = null;
    const order = archivedTasks.map((item) => item.id);
    const index = order.indexOf(id);
    const neighbours = { next: order[index + 1], previous: order[index - 1] };
    try {
      let result;
      try {
        await Promise.resolve();
        if (!isCurrent()) return;
        result = await (archive ? archiveTask : unarchiveTask)(id);
      }
      catch {
        result = { ok: false, message: archive ? msg('归档未完成，请重试。', 'Could not archive the task. Try again.') : msg('取消归档未完成，请重试。', 'Could not unarchive the task. Try again.') };
      }
      if (!isCurrent()) return;
      if (result?.ok === false) {
        setArchiveStatus({ ...target, error: { id, message: result.message } });
        setAnnouncement(result.message, owner);
      } else {
        setArchiveStatus(target);
        setAnnouncement(archive ? msg('任务已归档', 'Task archived') : msg('任务已取消归档', 'Task restored'), owner);
        if (fromList && !archive) nav.restored = { ...target, id, ...neighbours, at: performance.now() };
      }
    } finally { action.finish(); }
  };
  const archive = archiveAvailable ? { busy: archiveBusy, change: toggleArchive } : undefined;
  const closeDrawer = () => { setDrawerOpen(false); clearArchiveError(); };
  const openable = session && !archivedSet.has(session.id) ? session : taskSessions[0];
  const openConversation = async (id, owner) => {
    if (!active || (owner && !owner.isCurrent())) return;
    const action = actions.begin('open');
    if (!action) return;
    const isCurrent = () => action.isCurrent() && (!owner || owner.isCurrent());
    setAnnouncement('', owner);
    clearOpenError();
    try {
      // Let a caller close its drawer before navigation, and validate again after yielding.
      await Promise.resolve();
      if (!isCurrent()) return;
      const address = verifiedAddress ?? controllerTaskAddresses?.get(id);
      const item = catalog.byId[id];
      if (!item || archivedSet.has(id) || archivedSet.has(item.parentId) || (item.parentId || address) && (!address || address.parentSessionId !== item.parentId)
        || resolution?.kind === 'pending' || verifiedAddress && (address.childSessionId !== id
          || resolveDestination(visibleDestination, resolution.kind === 'bound').kind !== resolution.kind)) {
        setOpenFailure({ scope: actions, owner, message: unavailable });
        return;
      }
      await openTask(address ?? id);
    } catch (failure) {
      if (!isCurrent()) return;
      console.warn('Playground: failed to open the task conversation', failure);
      const message = msg('无法打开任务对话，请重试。', 'Could not open the task chat. Try again.');
      setAnnouncement(message, owner);
      setOpenFailure({ scope: actions, owner, message });
    } finally { action.finish(); }
  };
  if (section === 'submissions') return h(SubmitPage, {
    active, account, accountName, authStatus, authRevision, destination, resolution, owners: knownTaskStates(catalog, archivedIds), destinationError: lostTarget ? unavailable : '',
    workspaces: workspaceItems, taskSessions, archivedTasks, archive,
    byId: catalog.byId, projections: catalog.projectionsBySession, selected: session?.id, select: (id) => {
      const address = controllerTaskAddresses?.get(id);
      const projection = catalog.projectionsBySession?.[id];
      const values = projection ? projection.values : catalog.byId[id]?.projectionValues;
      const task = values?.playgroundTask?.task;
      const target = address && task && { address, challengeId: String(task.challengeId), baseUrl: task.baseUrl, account, workspaceId: controllerWorkspaceId };
      const verifiedTask = target && resolveDestination(target, true).kind === 'bound' ? { target, kind: 'bound' } : undefined;
      const next = lostTarget || destination?.address?.childSessionId !== id ? { received: navigation.received } : navigation;
      setNavigation({ ...next, verifiedTask });
      setSelected(id); setDrawerOpen(archivedSet.has(id)); clearOpenError(); clearArchiveError();
    },
    showArchived, setShowArchived, nav, refInto, announcement, openError, openConversation, nativeTaskAddress: currentAddress,
    archiveError, taskFeedback: (owner) => ({
      announcement: notice.scope === actions && notice.owner === owner ? notice.text : '',
      openError: openFailure.scope === actions && openFailure.owner === owner ? openFailure.message : '',
      archiveError: archiveStatus.scope === actions && archiveStatus.owner === owner ? archiveStatus.error ?? noArchiveError : noArchiveError,
      archiveBusy: archiveStatus.scope === actions && archiveStatus.owner === owner ? archiveStatus.busy : '',
    }), store, useSessionAccess, refreshProjections, run, query, ...props, t,
  });
  return h('main', { className: section === 'catalog' ? 'pg-workbench pg-workbench-catalog' : 'pg-workbench', 'aria-label': msg('Playground 工作台', 'Playground Workbench') },
    h('style', null, css + '.pg-workbench{box-sizing:border-box;min-width:0;width:100%;height:100%;overflow:auto;padding:calc(var(--dsh-frame-top-clearance,0px) + 24px) 24px 32px;color:var(--pg-text);background:var(--pg-base)}.pg-workbench-inner{max-width:1180px;margin:0 auto}.pg-workbench h1{font-size:22px;margin:0}.pg-workbench .pg-toolbar{margin:20px 0;display:grid;gap:8px}.pg-search{display:grid;grid-template-columns:minmax(0,2fr) minmax(180px,1fr);gap:8px;margin-top:14px}.pg-competition-info{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:10px}.pg-competition-info .pg-note{flex:1 1 280px;min-width:0;margin:0;overflow-wrap:anywhere}.pg-catalog-filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 10px;margin-top:10px}.pg-filter{display:grid;gap:4px;flex:1 1 130px;min-width:0;font-size:12px;color:var(--pg-muted)}.pg-filter .pg-input{width:100%;min-width:0;box-sizing:border-box}.pg-filter-other{flex:2 1 240px}.pg-filter-row{display:flex;gap:6px;min-width:0}.pg-filter-row .pg-input{flex:1 1 auto}.pg-filter-check{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;flex:1 1 150px;min-height:32px;font-size:12px}.pg-filter-check .pg-note{margin:0;font-size:11px}.pg-catalog-count{margin:10px 0 0;overflow-wrap:anywhere}.pg-catalog-groups{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}.pg-catalog-groups-label{margin-right:2px;font-size:12px;color:var(--pg-muted)}.pg-group-chip{min-height:32px;padding:5px 11px;border:1px solid var(--pg-line);border-radius:999px;background:var(--pg-base);color:var(--pg-text);font:inherit;font-size:12px;line-height:1.4;white-space:nowrap;cursor:pointer}.pg-group-chip:hover{background:var(--pg-hover)}.pg-group-chip[aria-pressed=true]{border-color:var(--pg-accent);background:var(--pg-accent-soft);color:var(--pg-accent-strong);font-weight:600}.pg-group-chip:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}.pg-group-count{margin-left:5px;color:var(--pg-muted);font-variant-numeric:tabular-nums}.pg-group-chip[aria-pressed=true] .pg-group-count{color:inherit}.pg-catalog-failure{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-top:10px}.pg-catalog-failure .pg-error{flex:1 1 220px;margin:0}.pg-load-more{display:block;margin:12px auto 0}.pg-workbench .pg-guide{padding:20px}.pg-workbench-grid{display:grid;gap:12px;align-items:start;margin-top:12px}.pg-workbench-column{min-width:0}.pg-column-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;padding:0 2px}.pg-column-heading h2{font-size:14px;line-height:1.4}.pg-refresh-controls{display:flex;align-items:center;gap:8px}.pg-refresh{min-height:32px;padding:5px 10px}.pg-refresh-status{margin:0 2px 8px}.pg-task-empty{padding:20px 14px;border:1px dashed var(--pg-line);border-radius:10px;color:var(--pg-muted);font-size:12px;line-height:1.6}.pg-challenge{margin-top:8px;cursor:pointer}.pg-challenge:hover{border-color:var(--pg-line-strong)}.pg-task-list{display:grid;gap:6px}.pg-task-row{width:100%;min-width:0;box-sizing:border-box;display:flex;align-items:center;gap:6px;padding-right:10px;border:1px solid var(--pg-line);border-radius:10px;background:var(--pg-panel);color:var(--pg-text)}.pg-task-row-select{flex:1 1 auto;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;padding:11px 12px;border:0;border-radius:9px;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer}.pg-task-row-open{flex:none;min-height:28px;padding:4px 8px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-base);color:var(--pg-accent-strong);font:inherit;font-size:11px;line-height:1.4;white-space:nowrap;cursor:pointer}.pg-task-row-open:hover{background:var(--pg-hover)}.pg-task-row-select:focus-visible,.pg-task-row-open:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}.pg-task-row:hover{background:var(--pg-hover)}.pg-task-row.is-selected{background:var(--pg-hover)}.pg-task-row-main{display:grid;min-width:0;gap:4px}.pg-task-row-main strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}.pg-task-row-meta,.pg-task-row-updated{font-size:11px;color:var(--pg-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pg-task-row-side{display:grid;justify-items:end;gap:3px;min-width:78px}.pg-task-row-score{font-family:var(--pg-font-mono);font-size:12px;font-weight:600;color:var(--pg-accent-strong)}.pg-task-row-updated{font-family:var(--pg-font-mono);font-size:10px}.pg-split-control{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin:8px 0 0;color:var(--pg-muted);font-size:11px}.pg-split-control input{width:118px;accent-color:var(--pg-accent)}.pg-drawer-backdrop{position:fixed;inset:0;z-index:20;background:rgba(15,23,42,.22);display:flex;justify-content:flex-end}.pg-drawer{box-sizing:border-box;width:min(640px,100vw);height:100%;overflow:auto;padding:calc(var(--dsh-frame-top-clearance,0px) + 24px) 24px 24px;background:var(--pg-base);color:var(--pg-text);box-shadow:-12px 0 30px rgba(15,23,42,.16)}.pg-drawer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:4px}.pg-drawer-title{margin:0;font-size:18px;line-height:1.4;overflow-wrap:anywhere}.pg-drawer-close,.pg-drawer-open{min-height:32px;padding:5px 9px;white-space:nowrap}.pg-drawer-heading{flex:1;min-width:0}.pg-drawer-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;flex:0 0 auto;max-width:50%}.pg-drawer .pg-workflow{margin-top:14px}.pg-drawer .pg-history{margin-top:14px}.pg-history-side{display:grid;justify-items:end;gap:4px}.pg-drawer .pg-archive{align-items:center;flex-wrap:wrap}.pg-archived{margin-top:10px;display:grid;gap:6px}.pg-archived-toggle{justify-self:start;min-height:28px;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--pg-muted);font:inherit;font-size:12px;cursor:pointer}.pg-archived-toggle:hover{color:var(--pg-accent-strong);background:var(--pg-accent-soft)}.pg-archived-toggle:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}.pg-archived-row{justify-content:space-between;padding:8px 10px 8px 12px;background:var(--pg-base)}.pg-archived-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--pg-muted)}.pg-workbench .pg-help{margin-top:20px;font-size:12px;line-height:1.8;color:var(--pg-muted)}@media(max-width:820px){.pg-workbench-grid{grid-template-columns:1fr!important}.pg-split-control{justify-content:flex-start}}@media(max-width:600px){.pg-workbench{padding-right:14px;padding-left:14px}.pg-workbench .pg-guide{padding:14px}.pg-search{grid-template-columns:1fr}.pg-filter,.pg-filter-other{flex-basis:100%}.pg-load-more{width:100%}.pg-split-control input{width:96px}.pg-task-row{padding-right:8px}.pg-task-row-select{gap:8px;padding:10px}.pg-task-row-side{min-width:0}.pg-drawer{padding:calc(var(--dsh-frame-top-clearance,0px) + 16px) 16px 16px}}'),
    h('div', { className: 'pg-workbench-inner' },
      section ? null : h('header', { className: 'pg-head' },
        h('h1', null, msg('Playground 主控面板', 'Playground controller panel')),
        h('button', { className: 'pg-button', onClick: () => requestTask({ kind: 'controller' }) }, msg('打开工作区主控', 'Open workspace controller')),
        h('button', { className: 'pg-button', onClick: () => openable ? openTask(openable.id) : openChat() }, openable ? msg('返回所选任务对话', 'Return to selected task chat') : msg('打开 DSH 对话', 'Open DSH chat'))),
      libraryOnly ? null : h(AuthStatusPanel, { query, login, previewToken, saveToken, clearToken, credentialChanges }),
      h('p', { className: 'pg-sr-only', role: 'status', 'aria-live': 'polite' }, announcement),
      section ? null : h('div', { className: 'pg-split-control' },
        h('span', null, msg('调整左右栏宽度', 'Adjust column widths')),
        h('input', { type: 'range', min: 35, max: 65, step: 5, value: split, 'aria-label': msg('调整左右栏宽度', 'Adjust column widths'), 'aria-valuetext': msg(`左侧 ${split}%，右侧 ${100 - split}%`, `Left ${split}%, right ${100 - split}%`), onChange: (event) => setSplit(Number(event.target.value)) }),
        h('span', null, `${split}% / ${100 - split}%`)),
      h('div', { className: 'pg-workbench-grid', style: { gridTemplateColumns: section ? 'minmax(0,1fr)' : `minmax(0,${split}fr) minmax(0,${100 - split}fr)` } },
        section === 'submissions' ? null : h('section', { className: 'pg-workbench-column', 'aria-label': msg('Playground 赛题目录', 'Playground challenge catalog') },
          section === 'catalog' ? null : h('div', { className: 'pg-column-heading' }, h('h2', null, msg('赛题目录', 'Challenge catalog'))),
          h(CatalogPanel, { key: handoff?.catalogNotice ? 'notice:' + handoff.catalogNotice.visit : 'tab:' + (catalogDestination?.visit ?? 0),
            destination: catalogDestination, renderFactorySlot: props.renderFactorySlot, query, handoff, requestTask, controllerRows, account, active, taskSessions, webBase, onWebBase: setWebBase })),
        section === 'catalog' ? null : h('section', { className: 'pg-workbench-column', 'aria-label': msg('Playground 任务总览', 'Playground task overview') },
          h('div', { className: 'pg-column-heading' }, h('h2', { tabIndex: -1, ref: (node) => { nav.heading = node; } }, msg('任务总览', 'Task overview')),
            h('span', { className: 'pg-refresh-controls' }, h('span', { className: 'pg-badge' }, msg(`${taskSessions.length} 个任务`, `${taskSessions.length} task${taskSessions.length === 1 ? "" : "s"}`)),
              taskSessions.length ? h('button', { type: 'button', className: 'pg-button pg-refresh', disabled: refreshing || !receipts.size,
                onClick: () => refresh(store.taskKeys) }, refreshing ? msg('正在刷新…', 'Refreshing…') : msg('刷新', 'Refresh')) : null)),
          store.failed ? h('p', { className: 'pg-note pg-refresh-status pg-error', role: 'status' },
            store.partial ? msg('刷新失败，部分任务显示的不是最新状态', 'Refresh failed. Some task statuses may be out of date.')
              : store.refreshedAt ? msg(`刷新失败，显示的是 ${clock(store.refreshedAt)} 的状态`, `Refresh failed. Showing statuses from ${clock(store.refreshedAt)}.`) : msg('刷新失败，显示的是任务记录中的状态', 'Refresh failed. Showing the statuses saved in the task records.'))
            : store.refreshedAt ? h('p', { className: 'pg-note pg-refresh-status' }, msg(`状态更新于 ${clock(store.refreshedAt)}`, `Status updated at ${clock(store.refreshedAt)}`)) : null,
          // Visible copy of the navigation failure; the live region above already announces it.
          openError ? h('p', { className: 'pg-note pg-error pg-open-error', role: 'none' }, openError) : null,
          taskSessions.length ? h('div', { className: 'pg-task-list', role: 'list', 'aria-label': msg('Playground 任务列表', 'Playground task list') },
            taskSessions.map((item) => h(TaskSummaryRow, { key: item.id, session: item, attempts: store.attempts, selected: item.id === selected, onSelect: () => { setSelected(item.id); setDrawerOpen(true); clearArchiveError(); setAnnouncement(msg(`已打开任务：${item.displayTitle}`, `Opened task: ${item.displayTitle}`)); }, onOpen: () => openConversation(item.id), selectRef: refInto(nav.rows, item.id) })))
            : h('p', { className: 'pg-task-empty' }, archivedTasks.length ? msg('没有未归档的任务。', 'No active tasks.') : msg('还没有 Playground 任务。先从赛题目录选择一个题目。', 'No Playground tasks yet. Select a challenge from the catalog to get started.')),
          // Visible copy of an archive failure while the drawer is closed; the drawer shows its own.
          archive && archiveError.message && !drawerOpen ? h('p', { className: 'pg-note pg-error pg-archive-error', role: 'none' }, archiveError.message) : null,
          archive && archivedTasks.length ? h('div', { className: 'pg-archived' },
            h('button', { type: 'button', className: 'pg-archived-toggle', 'aria-expanded': showArchived, 'aria-controls': 'pg-archived-list',
              onClick: () => setShowArchived(!showArchived), ref: (node) => { nav.toggle = node; } }, msg(`已归档 ${archivedTasks.length} 个`, `Archived (${archivedTasks.length})`)),
            showArchived ? h('div', { id: 'pg-archived-list', className: 'pg-task-list pg-archived-list', role: 'list', 'aria-label': msg('已归档的 Playground 任务', 'Archived Playground tasks') },
              archivedTasks.map((item) => h(ArchivedTaskRow, { key: item.id, session: item, archive, buttonRef: refInto(nav.archived, item.id) }))) : null) : null)),
      // The drawer gives focus back to the row that opened it. When that node is gone it tries the task's current
      // row (archive then 撤销 in the drawer remounts the row as a new node), then, for a task archived in the
      // drawer, the 任务总览 heading.
      drawerOpen && session ? h(TaskDetailDrawer, { session, projection: catalog.projectionsBySession[session.id], close: closeDrawer, focusFallback: () => [nav.rows.get(session.id), nav.heading], attempts: store.attempts, useSessionAccess, refreshProjections, openTask, openConversation, run, query, webBase, account,
        archive: archive && { ...archive, archived: archivedSet.has(session.id), error: archiveError.id === session.id ? archiveError.message : '' }, ...props, t }) : null,
      section === 'submissions' ? null : h('details', { className: 'pg-help' }, h('summary', null, msg('如何使用', 'How to use the workbench')),
        usageSteps())));
}

export { PlaygroundWorkbench };
