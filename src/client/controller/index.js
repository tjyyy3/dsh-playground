import { SotaFrontier, SotaSummary } from './sota-frontier.js';
import { taskAttemptIds } from '../../../lib/task/evidence.js';
import { msg, usePluginLanguage, useThemeClass } from '../shared/preferences.js';
import * as React from 'react';
import { PlaygroundIcon } from '../shared/brand-icon.js';
import { h } from '../shared/react.js';
import { workspaceOptions } from '../shared/workspaces.js';
import { webRootOf } from '../shared/web-address.js';
import { css } from '../shared/styles.js';
import { HelpDialog, taskFaq } from '../shared/help.js';
import { AuthStatusPanel } from '../settings/auth.js';
import { PreferenceMenu } from '../settings/appearance.js';
import { SettingsPage } from '../settings/page.js';
import { ReleaseStatusPanel, ReleaseIndicator } from '../settings/releases.js';
import { controllerMessage } from './messages.js';
import { codexCss, ExternalCodexChats } from './codex-chats.js';
import { ControllerHandoffDialog, noticeHandoffCopy } from './handoff.js';
import { ControllerStarterScope } from './starters.js';
import { CompetitionNotices, CompetitionNoticeSetting, useCompetitionNoticeReader, useNoticeEnabled } from './competition-notices.js';
import { controllerPanelCss } from './styles.js';
import { HomePanel, useHomeSections } from '../home/index.js';
import { controllerNativeAddresses, knownTaskStates, playgroundTaskSessions, resolveControllerDestination } from '../tasks/sessions.js';
import { AuthoringPanel } from '../authoring/index.js';
import { currentReply, taskEvidence } from './task-evidence.js';
import { challengeProgress } from './challenge-progress.js';
import { calendarTime, challengeSubtitle, taskProvider, taskRowTime, taskRunningTime } from './task-presentation.js';
import { ControllerAttention, ControllerResultsReader, ControllerRailResults, ControllerRailSchedule, RailProjectionReader, RailTaskAction, controllerRunning, controllerWorkflowTasks, mergeControllerResults } from './right-rail.js';
import { useRequestScope } from '../shared/request-scope.js';
import { ValidationPanel } from '../tasks/validation.js';
import { validationStyles } from '../tasks/validation-styles.js';
import { useValidationRecords, validationActions } from '../tasks/validation-state.js';

function lineIcon(path, size = 16, viewBox = '0 0 16 16') {
  return h('svg', { width: size, height: size, viewBox, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }));
}

const refreshIcon = (size) => lineIcon('M13 8a5 5 0 1 1-1.46-3.54M13 2.5v2.75h-2.75', size);

function controllerBrand(onClick, label = msg('Playground 首页', 'Playground home')) {
  return h('button', { type: 'button', className: 'pg-controller-brand', onClick, 'aria-label': label },
    h(PlaygroundIcon, { size: 26 }),
    h('strong', null, 'Playground'), h('small', null, 'DSH'));
}

function evidenceMark(evidence, label, description) {
  return h('span', { className: 'pg-controller-evidence', 'data-evidence': evidence, title: description }, label);
}

function groupHeading(title, rows, subtitle, summarize) {
  const running = rows.filter((row) => row.state === 'running').length;
  const received = rows.filter(currentReply).length;
  const summary = summarize ? msg(
    rows.length + ' 个任务 · ' + running + ' 运行中 · ' + received + ' 已回结果',
    rows.length + ' tasks · ' + running + ' running · ' + received + ' with results') : null;
  return h('summary', { className: 'pg-controller-group' }, lineIcon('M3.5 2 6.5 5l-3 3', 10, '0 0 10 10'),
    h('span', { className: 'pg-controller-group-label' }, h('span', null, title), subtitle ? h('small', null, subtitle) : null,
      summary ? h('small', { className: 'pg-controller-group-overview' }, summary) : null),
    summarize ? null : h('span', { className: 'pg-controller-task-count' }, rows.length));
}

function challengeMilestones({ milestones, detail }) {
  if (!milestones.length) return h('strong', null, msg('待核实', 'Unverified'));
  const current = milestones.at(-1);
  const labels = { working: current === 'working' ? msg('在做', 'In progress') : msg('解题记录', 'Work recorded'),
    submitted: msg('已提交', 'Submitted'), scored: msg('已出分', 'Scored') };
  return h('ol', { 'aria-label': msg('赛题进度', 'Challenge progress'), role: 'list' }, milestones.map((milestone) =>
    h('li', { key: milestone, 'aria-current': milestone === current ? 'step' : undefined },
      labels[milestone],
      milestone === 'submitted' && current === 'scored' ? h('span', { className: 'pg-sr-only' }, msg('，已完成', ', completed')) : null,
      milestone === current && detail ? h('small', null, detail) : null)));
}

function taskTime(stamp) {
  return stamp ? h('time', { dateTime: stamp.dateTime, title: stamp.title }, stamp.label) : null;
}

const stopReasonLabels = () => ({
  completed: { detail: msg('完成', 'Completed') }, aborted: { detail: msg('已中止', 'Aborted'), state: msg('已中止', 'Aborted') },
  'max-tokens': { detail: msg('达到输出上限', 'Output limit reached'), state: msg('达到输出上限', 'Output limit reached') },
  refusal: { detail: msg('拒绝', 'Refused'), state: msg('拒绝执行', 'Task refused') }, error: { detail: msg('出错', 'Error'), state: msg('运行出错', 'Run failed') },
});

function taskState(row) {
  if (row.state === 'running') return msg('运行中', 'Running');
  const reason = stopReasonLabels()[row.liveEnd?.stopReason || (row.state === 'settled' ? row.noticeStopReason : undefined)];
  if (reason?.state) return `${row.state === 'settled' ? msg('上次', 'Previous run: ') : ''}${reason.state}`;
  if (row.state === 'settled') return msg('已收到历史结果', 'Received a previous result');
  if (currentReply(row)) return msg('本次运行已结束 · 已收到结果', 'Run ended · Result received');
  return { ended: msg('本次运行已结束', 'Run ended'), unknown: msg('状态未知', 'Status unknown') }[row.state];
}

function taskTone(row) {
  if (row.state === 'running') return 'running';
  const reason = row.liveEnd?.stopReason || (row.state === 'settled' ? row.noticeStopReason : undefined);
  if (stopReasonLabels()[reason]?.state) return 'error';
  if (row.terminalText || row.state === 'ended') return 'result';
  return 'unknown';
}

function controllerHeader(sessionId, viewSwitch) {
  return h('div', { className: 'pg-controller-chat-head' },
    h('h2', null, msg('工作区主控', 'Workspace controller')),
    sessionId ? h('span', { className: 'pg-badge', 'data-tone': 'open' }, msg('已初始化', 'Initialized')) : null,
    sessionId ? h('span', { className: 'pg-controller-session', title: sessionId },
      sessionId.length > 18 ? `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}` : sessionId) : null,
    viewSwitch);
}

function nextStep(row) {
  if (row.state === 'running') return msg('AI 助手正在工作，可以等待。', 'The assistant is working. You can wait.');
  if (row.state === 'ended') {
    if (stopReasonLabels()[row.liveEnd?.stopReason]?.state) return msg('可以回主控对话调整安排。', 'Return to the controller chat to revise the plan.');
    return currentReply(row) ? msg('这一轮已结束，可以阅读回复。', 'This run ended. You can read its reply.')
      : msg('这一轮已结束，没有取得本轮回复正文。', 'This run ended without a readable reply.');
  }
  if (row.state === 'settled') return stopReasonLabels()[row.noticeStopReason]?.state
    ? msg('可以展开历史通知，并回主控对话核对这一轮的安排。', 'Read the earlier notification and check this run’s plan in the controller chat.')
    : msg('可以展开历史通知。这一轮的状态待核实。', 'Expand the earlier notification. The current run has yet to be verified.');
  return msg('未收到结果通知，也未观察到本次运行记录。可能发生在重启后，这不表示任务失败。', 'No result notification or current run record is available. This can happen after a restart even if the task succeeded.');
}

const TRAJECTORY_VIEW_ID = 'trajectory';
const controllerViews = [['chat', () => msg('对话', 'Chat')], [TRAJECTORY_VIEW_ID, () => msg('轨迹', 'Trajectory')]].map(([id, label]) => ({
  id, label, slots: { views: ({ renderSlot }) => renderSlot('conversation.session', { view: id }) },
}));
const [chatView, trajectoryView] = controllerViews;

function ControllerSession({ sessionId, useSession, useConversation, useSessions, renderSlot, expectedId, onPromote, busy }) {
  usePluginLanguage();
  const session = useSession((value) => value);
  const conversation = useConversation((value) => value);
  const blank = useSessions((value) => sessionId === undefined ? undefined : value.byId[sessionId]?.blank);
  if (!expectedId) return sessionId && onPromote ? h('button', { className: 'pg-button', disabled: busy, onClick: () => onPromote(sessionId) }, msg('把当前对话设为主控', 'Use this chat as the controller')) : null;
  if (sessionId !== expectedId) return h('div', { className: 'pg-controller-placeholder', role: 'status' }, msg('正在打开所选主控对话…', 'Opening the selected controller chat…'));
  if (session?.openState === 'error') return h('div', { className: 'pg-controller-placeholder pg-controller-error', role: 'alert' }, msg('无法加载主控对话，请重新打开。', 'Could not load the controller chat. Reopen it to try again.'));
  if (!session || !conversation) return h('div', { className: 'pg-controller-placeholder', role: 'status' }, msg('正在加载主控对话…', 'Loading controller chat…'));
  const shellPhase = conversation.activeTargets.size > 0 || !session.blank && !session.awaitingFirstTurn || session.running
    ? 'active' : session.promptAttempted ? 'engaging' : 'blank';
  const settling = shellPhase === 'blank' && session.openState === 'loading' && blank !== true
    || session.subagent?.address.mode === 'continuable' && session.subagent.parentAvailable === undefined;
  const hero = shellPhase === 'blank' && (session.openState === 'open' || blank === true);
  return renderSlot('playground.controller.content', { expectedId, phase: settling ? 'settling' : hero ? 'hero' : 'active', hero,
    canSwitchView: shellPhase === 'active' && !settling });
}

function ControllerSessionContent({ sessionId, expectedId, initializeDraft, phase, hero, canSwitchView, useControllerTrajectory, useStore, renderFactorySlot }) {
  usePluginLanguage();
  const trajectoryAvailable = useControllerTrajectory((value) => value);
  const viewRequest = useStore?.((value) => value.viewRequest);
  const [traceSessionId, setTraceSessionId] = React.useState(null);
  const showViewSwitch = trajectoryAvailable && canSwitchView;
  React.useEffect(() => {
    if (showViewSwitch && viewRequest?.view === TRAJECTORY_VIEW_ID) setTraceSessionId(sessionId);
  }, [sessionId, showViewSwitch, viewRequest]);
  const view = showViewSwitch && traceSessionId === sessionId ? trajectoryView : chatView;
  return h(React.Fragment, null,
    controllerHeader(sessionId, showViewSwitch ? h('div', { className: 'pg-controller-view-switch', role: 'group', 'aria-label': msg('主控视图', 'Controller view') },
      controllerViews.map((item) => h('button', { key: item.id, className: 'pg-button', type: 'button', 'aria-pressed': view === item,
        onClick: () => setTraceSessionId(item === trajectoryView ? sessionId : null) }, item.label()))) : null),
    h(ControllerStarterScope, { sessionId, initializeDraft,
      enabled: view === chatView && phase !== 'settling' && sessionId === expectedId },
    renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, { slots: view.slots })));
}

const PRIMARY_TABS = ['home', 'controller', 'catalog', 'submissions', 'author'];

function ControllerPanel(props) {
  const themeClass = useThemeClass('pg-controller');
  const language = usePluginLanguage();
  const workbenchActive = props.usePanelInfo?.((info) => info.activePanelId === 'playground') ?? true;
  const readNotices = useCompetitionNoticeReader(props.query, workbenchActive);
  const noticeEnabled = useNoticeEnabled(props.noticeMemory);
  const { useWorkspaces, useSessions, useControllerTarget, renderSlot, renderFactorySlot, inspectController, openController, openControllerChat, openTask, promoteController, controllerTasks, controllerChallengeTasks, dispatchChallenge } = props;
  const workspaces = useWorkspaces((value) => value);
  const sessions = useSessions((value) => value);
  const controllerTarget = useControllerTarget((value) => value);
  const selectedSession = sessions.ids.map((id) => sessions.byId[id]).find((item) => (item?.retainedBy?.mainView ?? 0) > 0);
  const selectedMarker = selectedSession?.projectionValues?.playgroundController;
  const [workspaceId, setWorkspaceId] = React.useState(() => props.controllerSelection.workspaceId || (selectedMarker?.sessionId === selectedSession?.id ? selectedMarker?.workspaceId : '') || '');
  const [inspection, setInspection] = React.useState(null);
  const [expectedId, setExpectedId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [errorMessage, setError] = React.useState('');
  const [view, updateView] = React.useState(() => props.controllerSelection.view || 'home');
  const [stage, setStage] = React.useState('chat');
  const [frontierVisited, setFrontierVisited] = React.useState(false);
  const [frontierChoice, setFrontierChoice] = React.useState(null);
  const homeView = view === 'home';
  const [homeSections, refreshHome, refreshingHome] = useHomeSections(homeView ? props.query : null);
  const homeRefreshLabelId = React.useId();
  const setView = (next, { followValidation = true } = {}) => {
    if (followValidation && view === 'controller' && next !== 'controller') {
      const existing = validationReturn.current;
      const visit = existing?.scope === validationScope ? existing.visit : validationVisit;
      const scoreChoice = validationScoreChoice.current;
      validationReturn.current = { scope: validationScope, visit: Math.max(visit, choiceAt + 1,
        scoreChoice?.scope === validationScope ? scoreChoice.at + 1 : 0) };
    }
    props.controllerSelection.view = next;
    updateView(next);
  };
  const [authorWorkspaceId, setAuthorWorkspaceId] = React.useState(() => props.authoringMemory?.workspaceId || '');
  const authoringView = view === 'author';
  const [releaseVisit, setReleaseVisit] = React.useState(0);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [releaseAvailable, setReleaseAvailable] = React.useState(null);
  const connectionButton = React.useRef(null);
  const settingsOpener = React.useRef(null);
  const restoreSettingsFocus = React.useRef(false);
  const openSettings = (event) => {
    if (view !== 'settings') {
      props.controllerSelection.settingsReturnView = view;
      settingsOpener.current = event?.currentTarget;
    }
    setView('settings');
  };
  const closeSettings = () => {
    restoreSettingsFocus.current = true;
    setReleaseVisit(0);
    setReleaseAvailable(null);
    const previous = props.controllerSelection.settingsReturnView;
    setView(PRIMARY_TABS.includes(previous) ? previous : 'home');
  };
  React.useLayoutEffect(() => {
    if (view === 'settings' || !restoreSettingsFocus.current) return;
    restoreSettingsFocus.current = false;
    const opener = settingsOpener.current;
    const target = opener?.isConnected ? opener : connectionButton.current;
    target?.focus();
    settingsOpener.current = null;
  }, [view]);
  const error = controllerMessage(errorMessage);
  const [dispatchState, setDispatchState] = React.useState(null);
  const [catalogNotice, setCatalogNotice] = React.useState(null);
  const [submissionDestination, setSubmissionDestination] = React.useState(null);
  const [resultsSnapshot, setResultsSnapshot] = React.useState(null);
  const [catalogDestination, setCatalogDestination] = React.useState(null);
  const workspacePicker = React.useRef(null);
  const selectTab = (tab) => {
    if (tab === 'catalog' && view !== 'catalog') setCatalogNotice(null);
    if (tab === 'author' && !authorWorkspaceId) {
      const id = workspaceId || (workspaces.items.length === 1 ? workspaces.items[0].workspaceId : '');
      setAuthorWorkspaceId(id);
      if (props.authoringMemory) props.authoringMemory.workspaceId = id;
    }
    setView(tab);
  };
  const browse = (destination) => {
    setCatalogNotice(null);
    setCatalogDestination((previous) => ({ ...destination, visit: (previous?.visit ?? 0) + 1 }));
    setView('catalog');
  };
  const [dispatchControls] = React.useState(() => ({ busy: false }));
  const [authStatus, setAuthStatus] = React.useState('checking');
  const [authRevision, setAuthRevision] = React.useState(0);
  const [accountName, setAccountName] = React.useState('');
  const [accountId, setAccountId] = React.useState(undefined);
  const [configuredBase, setConfiguredBase] = React.useState('');
  const [authReason, setAuthReason] = React.useState('');
  const selection = props.controllerSelection;
  const [cliUpdate, setCliUpdate] = React.useState(() => selection.cliUpdate);
  const [cliResult, setCliResult] = React.useState(() => selection.cliResult);
  const cliScope = useRequestScope([props.query]);
  const checkCli = async () => {
    if (cliScope.pending('version')) return;
    const request = cliScope.begin('version');
    if (!request) return;
    const updateAtCheck = selection.cliUpdate;
    setCliResult({ status: 'checking', previous: selection.cliResult });
    let result;
    try {
      result = await props.query({ action: 'cli_version' }, request.signal);
    } catch {
      result = { status: 'failed' };
    }
    if (request.isCurrent()) {
      selection.cliResult = { ...result, updateAtCheck };
      setCliResult(selection.cliResult);
    }
    request.finish();
  };
  const [updateAuthStatus] = React.useState(() => (status, user, baseUrl, update, reason) => {
    setAuthStatus(status);
    if (status === 'checking') {
      setAuthRevision((revision) => revision + 1);
      return;
    }
    setAuthReason(reason);
    setAccountName(status === 'authenticated' ? user?.name || user?.email || '' : '');
    setAccountId(status === 'authenticated' ? user?.id : undefined);
    setConfiguredBase(baseUrl || '');
    // A cache replay keeps its identity. Rechecking the same version pair is new evidence.
    if (selection.cliUpdate?.current !== update?.current || selection.cliUpdate?.latest !== update?.latest
      || selection.cliUpdate?.observedAt !== update?.observedAt) {
      selection.cliUpdate = update;
      setCliUpdate(update);
    }
  });
  const [diagnosticRelease, setDiagnosticRelease] = React.useState(null);
  const [visited] = React.useState(() => new Set());
  if (view === 'catalog' || view === 'submissions') visited.add(view);
  const [preferences] = React.useState(() => {
    try { return JSON.parse(window.localStorage?.getItem('playground.controller.pane') || '{}'); } catch { return {}; }
  });
  const [showTasks, setShowTasks] = React.useState(() => props.controllerSelection.showTasks ?? preferences.open ?? !window.matchMedia?.('(max-width: 600px)').matches);
  const [taskWidth, setTaskWidth] = React.useState(() => Math.min(520, Math.max(300, Number(props.controllerSelection.taskWidth ?? preferences.width) || 380)));
  const [selectedTask, setSelectedTask] = React.useState('');
  const [taskDetailsOpen, setTaskDetailsOpen] = React.useState(false);
  const [taskListOpen, setTaskListOpen] = React.useState(false);
  const railVisible = showTasks && !taskListOpen;
  const [groupOpen, setGroupOpen] = React.useState(() => new Map());
  const [taskActionStatus, setTaskActionStatus] = React.useState('');
  const [pane] = React.useState(() => ({ toggle: null, body: null, heading: null, back: null, rows: new Map(),
    railRows: new Map(), fromRail: false, focus: '', drag: null, listHeading: null, listEntry: null }));
  const savePane = (change) => { Object.assign(preferences, change); try { window.localStorage?.setItem('playground.controller.pane', JSON.stringify(preferences)); } catch {} };
  const resize = (width) => { const next = Math.min(520, Math.max(300, width)); props.controllerSelection.taskWidth = next; savePane({ width: next }); setTaskWidth(next); };
  const toggleTasks = () => { if (!showTasks && pane.body?.clientWidth <= 720) pane.focus = 'heading'; props.controllerSelection.showTasks = !showTasks; savePane({ open: !showTasks }); setShowTasks(!showTasks); };
  React.useEffect(() => {
    if (pane.focus === 'heading') pane.heading?.focus();
    else if (pane.focus === 'back') pane.back?.focus();
    else if (pane.focus === 'list') pane.listHeading?.focus();
    else if (pane.focus === 'list-entry') (pane.listEntry || pane.toggle)?.focus();
    else if (pane.focus === 'rail-toggle') pane.toggle?.focus();
    else if (pane.focus) {
      const target = pane.fromRail ? pane.railRows.get(pane.focus) || pane.listEntry || pane.heading
        : pane.rows.get(pane.focus) || pane.listHeading;
      target?.focus();
    }
    pane.focus = '';
  }, [selectedTask, showTasks, taskDetailsOpen, taskListOpen]);
  const [taskSnapshot, setTaskSnapshot] = React.useState(null);
  // Keep the last verified list across panel remounts, scoped to this plugin instance.
  const savedTasks = props.controllerSelection.taskSnapshot;
  const cachedTasks = savedTasks?.workspaceId === workspaceId && savedTasks.sessionId === expectedId ? savedTasks : null;
  const [includeChallengeId, setIncludeChallengeId] = React.useState('');
  const tasks = taskSnapshot?.workspaceId === workspaceId && taskSnapshot.sessionId === expectedId ? taskSnapshot.value : null;
  const [retry, setRetry] = React.useState(0);
  const [taskRetry, setTaskRetry] = React.useState(0);
  const selectWorkspace = (id) => {
    if (id === workspaceId) return;
    props.retainControllerDraft?.(expectedId);
    props.controllerSelection.workspaceId = id;
    props.controllerSelection.sessionId = '';
    setExpectedId('');
    setInspection(null);
    setError('');
    setSelectedTask('');
    setTaskDetailsOpen(false);
    setTaskListOpen(false);
    setTaskSnapshot(null);
    setIncludeChallengeId('');
    setGroupOpen(new Map());
    setWorkspaceId(id);
  };
  const targetWorkspaceId = controllerTarget && (controllerTarget.workspaceId ||
    workspaces.items.find((item) => item.sessionIds?.includes(controllerTarget.sessionId))?.workspaceId);
  React.useEffect(() => {
    if (!targetWorkspaceId) return;
    setView('controller');
    if (targetWorkspaceId !== workspaceId) selectWorkspace(targetWorkspaceId);
    else if (controllerTarget.sessionId !== expectedId) setRetry(retry + 1);
    props.clearControllerTarget(controllerTarget);
  }, [controllerTarget, targetWorkspaceId]);
  React.useEffect(() => {
    const media = window.matchMedia?.('(max-width: 600px)');
    if (!media) return;
    const changed = (event) => { if (event.matches) setShowTasks(false); else setShowTasks(props.controllerSelection.showTasks ?? true); };
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  React.useEffect(() => {
    if (!workspaceId && selectedMarker?.sessionId === selectedSession?.id && selectedMarker?.workspaceId) {
      props.controllerSelection.workspaceId = selectedMarker.workspaceId;
      setWorkspaceId(selectedMarker.workspaceId);
    }
  }, [workspaceId, selectedSession?.id, selectedMarker?.workspaceId]);
  React.useEffect(() => {
    setExpectedId(''); setInspection(null); setError('');
    if (!workspaceId) return;
    const abort = new AbortController();
    inspectController({ workspaceId }, abort.signal).then(async (value) => {
      if (abort.signal.aborted) return;
      setInspection(value);
      if (value.kind !== 'existing' || value.archived) return;
      try { await openControllerChat(value.sessionId); }
      catch { if (!abort.signal.aborted) setError('无法打开主控对话，请重试。'); return; }
      if (!abort.signal.aborted) {
        props.controllerSelection.sessionId = value.sessionId;
        setExpectedId(value.sessionId);
      }
    }).catch((failure) => { if (!abort.signal.aborted) setError(failure.message); });
    return () => abort.abort();
  }, [workspaceId, retry]);
  React.useEffect(() => {
    setTaskSnapshot((current) => current?.workspaceId === workspaceId && current.sessionId === expectedId ? current : null);
  }, [workspaceId, expectedId]);
  const tasksVisible = workbenchActive && view === 'controller';
  const taskReadScope = useRequestScope([workspaceId, expectedId, controllerTasks, includeChallengeId, tasksVisible, taskRetry]);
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
          if (value?.kind === 'ready') props.controllerSelection.taskSnapshot = snapshot;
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
    const changes = props.controllerTaskChanges;
    const snapshotRevisions = (snapshot) => {
      if (!snapshot || typeof snapshot !== 'object') return { structural: snapshot, activity: snapshot };
      const { byId, phase, projectionsBySession } = snapshot;
      const projection = (id) => projectionsBySession?.[id]?.values ?? byId?.[id]?.projectionValues;
      const parent = projection(expectedId);
      const children = parent?.subagentCatalog ?? [];
      const saved = props.controllerSelection.taskSnapshot;
      const rows = saved?.workspaceId === workspaceId && saved.sessionId === expectedId ? saved.value.rows : [];
      const taskIds = [...new Set([...children.map(({ id }) => id),
        ...(rows ?? []).map(({ childId }) => childId)])];
      const structural = JSON.stringify([phase, parent?.subagentCatalog, parent?.playgroundController, parent?.playgroundControllerNotices,
        byId?.[expectedId]?.workspaceId, taskIds.map((id) => {
          const child = projection(id);
          return [id, byId?.[id]?.running, child?.subagentTiming?.active?.since,
            child?.subagentTiming?.lastTurnCompleted, taskAttemptIds(child?.playgroundTask)];
        })]);
      const activity = JSON.stringify(taskIds.map((id) => {
        const child = projection(id);
        return [id, byId?.[id]?.updatedAt, child?.turnOutline];
      }));
      return { structural, activity };
    };
    let observed = snapshotRevisions(changes?.getSnapshot());
    let activityWindowOpen = true;
    let dirty = false;
    const stop = changes?.subscribe(() => {
      const next = snapshotRevisions(changes.getSnapshot());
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
  }, [workspaceId, expectedId, controllerTasks, includeChallengeId, tasksVisible, taskReadScope, props.controllerTaskChanges, props.controllerSelection]);
  const selectController = (sessionId) => {
    setInspection({ kind: 'existing', sessionId, archived: false });
    props.controllerSelection.sessionId = sessionId;
    setExpectedId(sessionId);
  };
  const open = async () => {
    setBusy(true); setError('');
    try {
      const result = await openController({ workspaceId, createIfMissing: true });
      if (result.kind !== 'opened') setError(result.reason);
      else { await openControllerChat(result.sessionId); selectController(result.sessionId); }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const selectedWorkspace = workspaces.phase === 'ready' && workspaces.items.find((item) => item.workspaceId === workspaceId);
  const homeController = selectedWorkspace && inspection?.kind === 'existing' && !inspection.archived ? inspection.sessionId : '';
  const showController = () => {
    selectTab('controller');
    if (!homeController && !workspaceId) workspacePicker.current?.focus();
  };
  const showVersion = (event) => {
    setReleaseVisit((visit) => visit + 1);
    openSettings(event);
  };
  const handoffWorkspace = dispatchState?.coordination && dispatchState.workspaceId !== workspaceId ? undefined : selectedWorkspace;
  const selectedController = selectedWorkspace && inspection?.kind === 'existing' && !inspection.archived ? inspection.sessionId : '';
  const canInitialize = selectedWorkspace && (inspection?.kind === 'absent' || inspection?.kind === 'incomplete');
  const needsRecheck = dispatchState?.phase === 'error' && dispatchState.workspaceId === workspaceId &&
    (['controller_changed', 'controller_missing', 'controller_init_required', 'controller_archived', 'workspace_mismatch'].includes(dispatchState.code) ||
      dispatchState.coordination && ['controller_init_failed', 'controller_attach_failed', 'controller_open_failed'].includes(dispatchState.code) ||
      dispatchState.sessionId && inspection && dispatchState.sessionId !== selectedController);
  const recheckHandoff = () => {
    setDispatchState({ phase: 'guide', challenge: dispatchState.challenge, context: dispatchState.context, showDialog: true,
      ...(dispatchState.coordination && { coordination: dispatchState.coordination, workspaceId, showDialog: true }) });
    setRetry(retry + 1);
  };
  const openAfterDispatch = async (state) => {
    try {
      await openControllerChat(state.sessionId);
      selectController(state.sessionId);
      if (state.linked) {
        const value = await controllerChallengeTasks?.({ workspaceId: state.workspaceId, sessionId: state.sessionId, challengeId: state.challenge.id }).catch(() => undefined);
        if (value?.kind !== 'ready' || value.missingLinkedChildren || !value.linkedChildIds?.length || !state.childIds.every((id) => value.linkedChildIds.includes(id))) {
          setDispatchState({ ...state, phase: 'error', code: 'linked_task_unavailable' });
          return;
        }
        setIncludeChallengeId(state.challenge.id);
        setTaskSnapshot({ workspaceId: state.workspaceId, sessionId: state.sessionId, value, updatedAt: Date.now() });
        pane.fromRail = false;
        setTaskDetailsOpen(true);
        setTaskListOpen(false);
        if (!(pane.body?.clientWidth <= 720)) setShowTasks(true);
        setSelectedTask(state.childIds.length === 1 ? state.childIds[0] : '');
        setGroupOpen(new Map());
      }
      const notice = state.coordination?.notice;
      if (notice && state.noticeKey === notice.key) notice.acknowledge();
      setDispatchState(null);
      setView('controller');
    } catch {
      setDispatchState({ ...state, phase: 'accepted' });
    }
  };
  const retryOpenAfterDispatch = async (state) => {
    if (dispatchControls.busy) return;
    dispatchControls.busy = true;
    setDispatchState({ ...state, phase: 'opening' });
    try { await openAfterDispatch(state); }
    finally { dispatchControls.busy = false; }
  };
  const sendChallenge = async (state, target, initialize = false) => {
    if (busy || dispatchControls.busy || !selectedWorkspace || target.workspaceId !== workspaceId) return;
    dispatchControls.busy = true;
    let attempt = { ...state, ...target, requestId: state.requestId || crypto.randomUUID(), phase: initialize && state.coordination ? 'initializing' : 'sending' };
    setDispatchState(attempt);
    try {
      if (initialize) {
        const opened = await openController({ workspaceId: target.workspaceId, createIfMissing: true,
          ...(state.coordination && { expectedSessionId: target.sessionId || null }) });
        if (opened.kind !== 'opened') {
          setDispatchState({ ...attempt, phase: 'error', code: opened.code, message: opened.reason });
          return;
        }
        attempt = { ...attempt, sessionId: opened.sessionId };
        if (state.coordination) {
          try { await openControllerChat(opened.sessionId); }
          catch {
            setExpectedId(''); setInspection(null); setError('无法打开主控对话，请重试。');
            setDispatchState({ ...attempt, phase: 'error', code: 'controller_open_failed', message: '无法打开主控对话，请重试。' });
            return;
          }
          selectController(opened.sessionId);
          setDispatchState({ ...attempt, phase: 'guide' });
          return;
        }
        setInspection({ kind: 'existing', sessionId: opened.sessionId, archived: false });
      }
      const notice = state.coordination?.notice;
      const result = await dispatchChallenge({ workspaceId: attempt.workspaceId, sessionId: attempt.sessionId,
        challengeId: attempt.challenge.id, requestId: attempt.requestId,
        ...(notice && { notice: { scope: notice.scope, key: notice.key } }) });
      if ((result.kind === 'accepted' || result.kind === 'linked') && result.sessionId === attempt.sessionId) {
        await openAfterDispatch({ ...attempt, linked: result.kind === 'linked', childIds: result.childIds, noticeKey: result.noticeKey });
      } else {
        setDispatchState({ ...attempt, phase: 'error', code: result.code, message: result.reason || 'DSH 未确认接收请求，请重试。' });
      }
    } catch (failure) {
      setDispatchState({ ...attempt, phase: 'error', message: failure.message || '无法交给主控，请重试。' });
    } finally {
      dispatchControls.busy = false;
    }
  };
  const startHandoff = (challenge, coordination, context) => {
    if (busy || dispatchControls.busy) return;
    if (coordination) {
      setDispatchState({ phase: 'guide', challenge, context, coordination, workspaceId: '', showDialog: true });
      return;
    }
    if (dispatchState?.phase === 'accepted' && dispatchState.challenge.id === challenge.id && dispatchState.workspaceId === workspaceId) return retryOpenAfterDispatch(dispatchState);
    const retry = dispatchState?.phase === 'error' && dispatchState.challenge.id === challenge.id && dispatchState.workspaceId === workspaceId;
    if (!retry) setDispatchState({ phase: 'guide', challenge, context, showDialog: true });
  };
  const coordinate = (target, notice) => {
    if (target.kind === 'challenge') return startHandoff({ id: target.challengeId, title: target.title }, { notice },
      { competition: msg(notice.titleZh || notice.title, notice.title || notice.titleZh), webBase: notice.scope });
    setCatalogNotice({ ...notice, target, visit: (catalogNotice?.visit ?? 0) + 1 });
    setView('catalog');
  };
  const handoff = { state: dispatchState, start: (challenge, notice, context) => startHandoff(challenge, catalogNotice ? { notice } : undefined, context), catalogNotice };
  const selectHandoffWorkspace = (id) => {
    if (workspaceId !== id || dispatchState.coordination && dispatchState.workspaceId !== id) {
      setDispatchState({ phase: 'guide', challenge: dispatchState.challenge, context: dispatchState.context,
        coordination: dispatchState.coordination, workspaceId: id, showDialog: true });
    }
    selectWorkspace(id);
  };
  const handoffBusy = ['sending', 'initializing', 'opening'].includes(dispatchState?.phase);
  const showHandoffDialog = dispatchState && (dispatchState.phase !== 'sending' || dispatchState.showDialog);
  let handoffMessage;
  let handoffAction;
  if (showHandoffDialog) {
    if (handoffBusy) {
      handoffMessage = dispatchState.phase === 'initializing' ? msg('正在初始化主控对话…', 'Setting up controller chat…')
        : dispatchState.phase === 'sending' ? msg('正在交给主控…', 'Handing off to the controller…') : msg('正在打开主控对话…', 'Opening controller chat…');
    } else if (dispatchState.phase === 'accepted') {
      handoffMessage = dispatchState.linked ? msg('此题已有主控任务，暂时无法打开对话。', 'This challenge already has controller work. Its chat could not be opened.')
        : msg('主控已接收请求，无法打开对话。', 'The controller received the request, but its chat could not be opened.');
      if (dispatchState.workspaceId === workspaceId) handoffAction = { label: msg('打开主控对话', 'Open controller chat'), run: () => retryOpenAfterDispatch(dispatchState) };
    } else if (!handoffWorkspace) {
      handoffMessage = workspaces.state === 'error' ? msg('无法读取 DSH 工作区，请重启 DSH 后重试。', 'Could not load DSH workspaces. Restart DSH and try again.')
        : workspaces.phase !== 'ready' ? msg('正在读取 DSH 工作区…', 'Loading DSH workspaces…')
        : workspaces.items.length ? msg('请选择赛题工作所在的工作区。', 'Choose the workspace for this challenge.') : msg('还没有工作区。请选择一个目录添加为工作区。', 'No workspaces yet. Choose a folder to add one.');
    } else if (inspection?.kind === 'blocked' || inspection?.archived) {
      handoffMessage = controllerMessage(inspection.reason) || msg('主控对话已归档，请先取消归档。', 'The controller chat is archived. Unarchive it to continue.');
      handoffAction = { label: msg('重新核对', 'Check again'), run: () => setRetry(retry + 1) };
    } else if (dispatchState.code === 'platform_changed') {
      handoffMessage = controllerMessage(dispatchState.message);
    } else if (dispatchState.code === 'linked_task_unavailable') {
      handoffMessage = msg('无法打开已关联的子任务，请在主控对话中核对已有工作。', 'The linked child task could not be opened. Check the existing work in the controller chat.');
    } else if (dispatchState.code === 'controller_history_unavailable') {
      handoffMessage = msg('无法核对完整派工历史，请在主控对话中检查已有工作。', 'The full assignment history could not be verified. Check existing work in the controller chat.');
    } else if (needsRecheck) {
      handoffMessage = controllerMessage(dispatchState.message);
      handoffAction = { label: msg('重新核对', 'Check again'), run: recheckHandoff };
    } else if (selectedController || canInitialize) {
      const state = dispatchState.workspaceId && dispatchState.workspaceId !== workspaceId
        ? { challenge: dispatchState.challenge, context: dispatchState.context } : dispatchState;
      const sessionId = state.sessionId || selectedController || (state.coordination && inspection.sessionId);
      const copy = state.coordination ? noticeHandoffCopy(inspection, handoffWorkspace, state.coordination.notice) : {
        label: selectedController ? msg('确认交给主控', 'Confirm handoff') : inspection.kind === 'incomplete' ? msg('初始化并交接', 'Initialize and hand off') : msg('创建主控并交接', 'Create controller and hand off'),
        message: canInitialize ? msg('DSH 会发送一条初始化消息，再把赛题交给主控。', 'DSH will send a setup message before handing the challenge to the controller.')
          : msg(`工作区「${handoffWorkspace.title || workspaceId}」的主控 ${selectedController} 将协调此题。交接后可在主控对话中查看派发进度。`,
            `Controller ${selectedController} in workspace “${handoffWorkspace.title || workspaceId}” will coordinate this challenge. Follow its progress in the controller chat.`),
      };
      handoffMessage = dispatchState.phase === 'error' && state === dispatchState ? controllerMessage(dispatchState.message) : copy.message;
      handoffAction = { label: copy.label, handoff: true, initializes: !selectedController, run: () => sendChallenge({ ...state, showDialog: true }, { workspaceId, sessionId }, !selectedController) };
    } else {
      handoffMessage = error || msg('正在核对工作区的主控对话…', 'Checking the workspace controller chat…');
      if (error) handoffAction = { label: msg('重新核对', 'Check again'), run: () => setRetry(retry + 1) };
    }
  }
  const handoffBase = showHandoffDialog && webRootOf(dispatchState.context?.webBase || configuredBase);
  const handoffChallengeId = showHandoffDialog && handoffWorkspace ? dispatchState.challenge.id : '';
  const [handoffTasks, setHandoffTasks] = React.useState(null);
  React.useEffect(() => {
    setHandoffTasks(null);
    if (!handoffChallengeId || !handoffBase || !selectedController || !controllerChallengeTasks) return;
    const abort = new AbortController();
    void controllerChallengeTasks({ workspaceId, sessionId: selectedController, challengeId: handoffChallengeId, webBase: handoffBase }, abort.signal)
      .then((snapshot) => {
        if (abort.signal.aborted || snapshot?.kind !== 'ready') return;
        setHandoffTasks({ workspaceId, sessionId: selectedController, challengeId: handoffChallengeId, base: handoffBase, retry, count: snapshot.rows.length });
      }).catch(() => {});
    return () => abort.abort();
  }, [workspaceId, selectedController, handoffChallengeId, handoffBase, retry, controllerChallengeTasks]);
  const handoffTaskCount = handoffTasks?.workspaceId === workspaceId && handoffTasks.sessionId === selectedController &&
    handoffTasks.challengeId === handoffChallengeId && handoffTasks.base === handoffBase && handoffTasks.retry === retry
    ? handoffTasks.count : undefined;
  const row = tasks?.rows?.find((item) => item.childId === selectedTask);
  const challengeGroups = new Map();
  const unassociated = [];
  const maintenance = [];
  for (const item of tasks?.rows || []) {
    if (item.category === 'maintenance') { maintenance.push(item); continue; }
    const challenge = item.challenge;
    if (!challenge) { unassociated.push(item); continue; }
    const groupKey = JSON.stringify([challenge.baseUrl, challenge.id]);
    if (!challengeGroups.has(groupKey)) challengeGroups.set(groupKey, { challenge, rows: [] });
    challengeGroups.get(groupKey).rows.push(item);
  }
  const taskCount = (tasks?.rows?.length ?? 0) - maintenance.length;
  const controllerRows = tasks?.kind === 'ready' ? tasks.rows : view !== 'controller' ? cachedTasks?.value.rows : undefined;
  const controllerProjection = sessions.projectionsBySession?.[expectedId];
  const parentValues = controllerProjection?.state === 'ready' ? controllerProjection.values : sessions.byId[expectedId]?.projectionValues;
  const marker = parentValues?.playgroundController;
  const knownLinks = !controllerRows && expectedId && marker?.sessionId === expectedId && marker.workspaceId === workspaceId
    ? Object.entries(marker.taskChallenges ?? {}).map(([childId, challenge]) => ({ childId, challenge, state: 'unknown' })) : undefined;
  // A saved challenge link can identify local work before the first list read. It carries
  // neither a current run status nor the native address needed to open a child chat.
  const progressRows = controllerRows ?? knownLinks;
  const taskRows = controllerRows?.filter(({ category }) => category !== 'maintenance');
  const workflowTasks = controllerWorkflowTasks(taskRows, sessions, workspaces.archivedSessionIds, expectedId);
  const classifiedRows = new Map(cachedTasks?.value.rows.map((row) => [row.childId, row]));
  for (const row of controllerRows ?? []) classifiedRows.set(row.childId, row);
  // Cached rows and current native challenge links keep library navigation available
  // while controller polling is inactive. Task actions still require a ready projection.
  const catalogRows = expectedId && marker?.sessionId === expectedId && marker.workspaceId === workspaceId
    ? parentValues.subagentCatalog?.flatMap(({ id, mode }) => {
      const challenge = marker.taskChallenges?.[id];
      const nativeChild = sessions.byId[id]?.parentId === expectedId && (mode === 'continuable' || mode === 'one-shot');
      return challenge && nativeChild && !classifiedRows.has(id)
        ? [{ childId: id, mode, challenge }] : [];
    }) : undefined;
  const addressRows = [...classifiedRows.values(), ...catalogRows ?? []].filter(({ category }) => category !== 'maintenance');
  const controllerTaskAddresses = controllerNativeAddresses(addressRows, sessions, workspaces.archivedSessionIds, expectedId, workspaceId);
  const controllerTaskLinks = new Map(addressRows.flatMap(({ childId, mode, challenge, label }) =>
    challenge && (mode === 'continuable' || mode === 'one-shot')
      ? [[childId, { address: { parentSessionId: expectedId, childSessionId: childId, mode }, challenge, workspaceId, label }]]
      : []));
  const taskAccount = authStatus === 'authenticated' ? accountId : undefined;
  const validationFlow = useValidationRecords({ validation: props.validation, workspaceId, account: taskAccount,
    platformBase: configuredBase, view, active: workbenchActive && ['controller', 'submissions'].includes(view) });
  const [validationChoice, setValidationChoice] = React.useState(null);
  const openedComposerRequests = React.useRef(new Map());
  const validationReturn = React.useRef(null);
  const validationScoreChoice = React.useRef(null);
  const validationHeading = React.useRef(null);
  const focusValidation = React.useRef(null);
  const validationScope = JSON.stringify([workspaceId, expectedId, taskAccount, configuredBase]);
  const validationVisit = React.useMemo(() => Date.now(), [validationScope]);
  const choiceAt = validationChoice?.scope === validationScope ? validationChoice.at : 0;
  const selectValidation = (id) => {
    validationReturn.current = null;
    setValidationChoice({ scope: validationScope, id, at: Date.now() });
  };
  const selectSubmissionManually = () => {
    validationReturn.current = null;
    validationScoreChoice.current = { scope: validationScope, at: Date.now() };
  };
  const completionScope = useRequestScope([workspaceId, expectedId, taskAccount, configuredBase, props.submission]);
  const frontierChallenges = [...new Map((taskRows ?? cachedTasks?.value.rows ?? knownLinks ?? []).flatMap((task) => task.challenge
    ? [[JSON.stringify([task.challenge.baseUrl, task.challenge.id]), task.challenge]] : [])).values()];
  const frontierChallenge = frontierChoice?.workspaceId === workspaceId
    && frontierChallenges.find((challenge) => challenge.id === frontierChoice.challenge.id && challenge.baseUrl === frontierChoice.challenge.baseUrl)
    || frontierChallenges[0];
  const compareChallenge = (challenge) => {
    setFrontierChoice({ workspaceId, challenge }); setFrontierVisited(true); setStage('frontier');
    setTaskListOpen(false); setSelectedTask(''); setTaskDetailsOpen(false); setView('controller');
  };
  const taskRevision = JSON.stringify([
    Math.floor((taskSnapshot?.updatedAt ?? 0) / 30000),
    taskRows?.map(({ childId, state, challenge, liveEnd }) =>
      [childId, state, challenge?.id, challenge?.baseUrl, liveEnd?.stopReason]),
    workflowTasks.map(({ session, state }) => [session.id, state.attemptIds, state.receipt, state.submission?.status]),
  ]);
  const taskActions = {
    workspaceId, controllerId: expectedId, account: taskAccount, platformBase: configuredBase,
    useSessionAccess: props.useSessionAccess, run: props.run, submission: props.submission,
    submissionChanges: props.submissionChanges,
    refreshProjections: props.refreshProjections, completionScope,
  };
  const workflowById = new Map(workflowTasks.map(({ session, state }) => [session.id, state]));
  const receiptStates = new Map(controllerWorkflowTasks(taskRows, sessions, workspaces.archivedSessionIds, expectedId, true)
    .map(({ session, state }) => [session.id, state]));
  const ownerStates = challengeGroups.size ? knownTaskStates(sessions, workspaces.archivedSessionIds) : new Map();
  for (const [id, state] of workflowById) ownerStates.set(id, state);
  const accountResults = resultsSnapshot?.account === taskAccount && resultsSnapshot?.baseUrl === configuredBase ? resultsSnapshot : null;
  const attemptsByChallenge = new Map();
  for (const item of accountResults?.candidates ?? []) {
    if (!attemptsByChallenge.has(item.challengeId)) attemptsByChallenge.set(item.challengeId, []);
    attemptsByChallenge.get(item.challengeId).push({ ...item, baseUrl: accountResults.baseUrl });
  }
  const navigation = React.useRef(null);
  React.useLayoutEffect(() => { navigation.current = { sessions, controllerTaskAddresses, controllerTaskLinks, view, workspaceId, expectedId,
    archived: workspaces.archivedSessionIds, taskAccount, configuredBase, authStatus, rowsPending: tasks?.kind !== 'ready' }; });
  const showHistory = (item, challenge, attempt, { fromView = 'controller', automatic = false, validationId } = {}) => {
    const latest = navigation.current;
    if (latest.view !== fromView || latest.expectedId !== expectedId || latest.workspaceId !== workspaceId
      || latest.taskAccount !== taskAccount || latest.configuredBase !== configuredBase) return;
    if (latest.authStatus === 'checking' || latest.authStatus === 'unavailable') {
      setTaskActionStatus(msg('正在核对连接身份，请稍后再查看提交记录。', 'Wait for the sign-in check before opening submission history.'));
      return;
    }
    const address = item && { parentSessionId: expectedId, childSessionId: item.childId, mode: item.mode };
    const target = { address, challengeId: challenge.id, baseUrl: challenge.baseUrl, attempt, account: taskAccount, workspaceId,
      ...(validationId && { validationId }) };
    const destination = address && resolveControllerDestination(target, latest.sessions, latest.controllerTaskAddresses,
      latest.controllerTaskLinks, latest.archived, latest.rowsPending);
    if (target.baseUrl !== latest.configuredBase || destination?.kind === 'unavailable') {
      setTaskActionStatus('无法核对参赛任务或父子对话地址，请刷新任务。');
      return;
    }
    if (destination?.kind === 'bound') target.requireBinding = true;
    if (automatic) validationReturn.current = null;
    else selectSubmissionManually();
    setTaskActionStatus('');
    setSubmissionDestination(target);
    setView('submissions', { followValidation: false });
    return true;
  };
  const validations = validationFlow.entries.filter((entry) => entry.controllerId === expectedId);
  const composerValidations = validations.filter(({ composerRequest }) => composerRequest)
    .sort((a, b) => b.composerRequest.seq - a.composerRequest.seq);
  const latestRequest = composerValidations[0];
  const validationEntry = latestRequest?.composerRequest.at > choiceAt ? latestRequest
    : validations.find(({ id }) => choiceAt && id === validationChoice.id) ?? validations.at(0);
  const validationTaskFor = (entry) => entry && taskRows?.find(({ childId, mode, challenge }) =>
    childId === entry.taskId && mode === 'continuable' && challenge?.id === entry.challengeId);
  const validationTask = validationTaskFor(validationEntry);
  const openValidationDestination = (destination, entry = validationEntry, navigationOptions) => {
    const task = validationTaskFor(entry);
    if (!task) return;
    const { attemptId, challengeId } = entry;
    const scoring = destination === 'score';
    const opened = showHistory(task, task.challenge, scoring ? {
      id: attemptId, challengeId, baseUrl: configuredBase, authorId: entry.authorId ?? taskAccount,
    } : undefined, scoring ? navigationOptions : { validationId: entry.id });
    if (opened && scoring && entry.composerRequest) {
      const previous = openedComposerRequests.current.get(entry.controllerId) ?? -1;
      openedComposerRequests.current.set(entry.controllerId, Math.max(previous, entry.composerRequest.seq));
    }
    return opened;
  };
  function openNewValidationScore() {
    const pending = validationReturn.current;
    if (!pending || pending.scope !== validationScope) return false;
    const opened = openedComposerRequests.current.get(expectedId) ?? -1;
    const request = composerValidations.find(({ composerRequest }) => composerRequest.at >= pending.visit && composerRequest.seq > opened);
    if (!request || !openValidationDestination('score', request, { fromView: view, automatic: true })) return false;
    validationReturn.current = null;
    return true;
  }
  React.useEffect(() => {
    if (view === 'submissions') openNewValidationScore();
  }, [view, validationScope, validationFlow.entries, taskRows]);
  React.useLayoutEffect(() => {
    if (view !== 'controller' || !validationEntry || focusValidation.current !== validationEntry.id || !validationHeading.current) return;
    focusValidation.current = null;
    validationHeading.current.focus();
  }, [view, validationEntry?.id, taskListOpen, taskDetailsOpen]);
  const openValidationController = (entry) => {
    if (entry.controllerId !== expectedId) return;
    focusValidation.current = entry.id;
    selectValidation(entry.id);
    setTaskListOpen(false);
    setTaskDetailsOpen(false);
    setSelectedTask('');
    selectTab('controller');
  };
  const detailWorkflow = workflowTasks.find(({ session }) => session.id === row?.childId);
  const projectionReader = (item) => {
    if (!item || !taskActions.useSessionAccess || !taskActions.refreshProjections || item.mode === 'external'
      || item.category === 'maintenance' || workspaces.archivedSessionIds?.includes(item.childId)) return null;
    const { childId } = item;
    const projection = sessions.projectionsBySession?.[childId];
    const state = projection?.state;
    const missingAttempt = state === 'ready' && item.attemptCount > taskAttemptIds(projection.values?.playgroundTask).length;
    if ((state === 'ready' && !missingAttempt) || state === 'migration-required') return null;
    return h(RailProjectionReader, { key: childId, sessionId: childId,
      useSessionAccess: taskActions.useSessionAccess, refreshProjections: taskActions.refreshProjections, taskRetry,
      childRevision: JSON.stringify([item.state, item.activeSince, item.attemptCount, item.liveEnd?.stopReason, item.noticeStopReason,
        item.challenge?.id, item.challenge?.baseUrl]), projectionState: state });
  };
  const failureRows = (taskRows || []).filter((item) => taskTone(item) === 'error').map((item) => ({
    row: item, reason: taskState(item),
  }));
  const failureOpenScope = useRequestScope([workspaceId, expectedId, taskAccount, configuredBase, view]);
  const [failureOpen, setFailureOpen] = React.useState(null);
  const openFailedTask = async (item) => {
    if (!failureOpenScope.isCurrent()) return;
    setFailureOpen(null);
    try { await openTask({ parentSessionId: expectedId, childSessionId: item.childId, mode: item.mode }); }
    catch {
      if (failureOpenScope.isCurrent()) setFailureOpen(failureOpenScope);
    }
  };
  const homeTaskSessions = homeView ? playgroundTaskSessions(sessions).filter(({ id }) => !workspaces.archivedSessionIds?.includes(id)) : undefined;
  const childAddress = expectedId && (row?.mode === 'continuable' || row?.mode === 'one-shot')
    && (!sessions.byId[row.childId]?.parentId || sessions.byId[row.childId].parentId === expectedId)
    && !workspaces.archivedSessionIds?.includes(row.childId)
    ? { parentSessionId: expectedId, childSessionId: row.childId, mode: row.mode } : null;
  const evidenceLabels = {
    host: msg('宿主记录', 'Host record'),
    report: msg('Agent 报告', 'Agent report'),
    none: msg('无运行记录', 'No run record'),
  };
  const evidenceDescriptions = {
    host: msg('DSH 亲眼看到的运行（最可信）', 'Run observed by DSH (highest confidence)'),
    report: msg('子智能体自己说的结果，还没人核对', 'Result reported by the subagent and awaiting verification'),
    none: msg('既没看到运行也没收到结果', 'No run observed and no result received'),
  };
  const stateBadge = (item, compact = false) => {
    const label = taskState(item) || msg('状态未知', 'Status unknown');
    const tone = taskTone(item);
    const showResult = compact && tone === 'result' && currentReply(item);
    return h('span', { className: 'pg-badge', 'data-tone': tone, title: showResult ? label : undefined },
      showResult ? msg('已收到结果', 'Result received') : label);
  };
  const openDetailsRow = (item, fromRail) => {
    pane.fromRail = fromRail;
    pane.focus = 'back';
    setTaskActionStatus('');
    setTaskDetailsOpen(true);
    setSelectedTask(item.childId);
    if (fromRail && pane.body?.clientWidth <= 720) setShowTasks(false);
  };
  const listRow = (item, inRail) => {
    const evidence = taskEvidence(item);
    const time = taskTime(taskRowTime(item, language));
    const provider = taskProvider(item.provider, language);
    const refs = inRail ? pane.railRows : pane.rows;
    return h('button', { type: 'button', key: item.childId, className: 'pg-controller-row',
      ref: (node) => { if (node) refs.set(item.childId, node); else refs.delete(item.childId); },
      onClick: () => openDetailsRow(item, inRail) },
      h('strong', null, item.label || msg('未命名任务', 'Untitled task')),
      h('span', { className: 'pg-controller-row-arrow', 'aria-hidden': true }, '›'),
      h('span', { className: 'pg-controller-row-meta' },
        stateBadge(item, true),
        evidenceMark(evidence, evidenceLabels[evidence], evidenceDescriptions[evidence]),
        provider || time ? h('span', { className: 'pg-controller-row-time' },
          provider, provider && time ? ' · ' : null, time) : null));
  };
  const detailEvidence = row && taskEvidence(row);
  const detailProvider = row && taskProvider(row.provider, language);
  const detailTime = row && taskTime(taskRowTime(row, language));
  const runTime = row && taskRunningTime(row, language);
  const childInfo = row && sessions.byId[row.childId];
  const childProjection = row && sessions.projectionsBySession?.[row.childId];
  const cwd = row && row.mode !== 'external' && (!childInfo?.parentId || childInfo.parentId === expectedId)
    && ((childProjection?.state === 'ready' ? childProjection.values : childInfo?.projectionValues)?.workingDirectory || childInfo?.cwd);
  const output = row && currentReply(row);
  const taskGroup = (key, rows, title, subtitle, initiallyOpen = false, className = 'pg-controller-challenge', challenge, compact = false) => {
    const open = groupOpen.get(key) ?? (initiallyOpen && !challenge);
    const progress = challenge && challengeProgress(challenge, rows, receiptStates, ownerStates,
      challenge.baseUrl === configuredBase ? taskAccount : undefined,
      challenge.baseUrl === configuredBase ? attemptsByChallenge.get(challenge.id) : undefined,
      challenge.baseUrl === configuredBase ? accountResults?.observations : undefined);
    const heading = groupHeading(title, rows, subtitle, initiallyOpen);
    const details = h('details', { key, className, open,
      onToggle: (event) => {
        const expanded = event.currentTarget.open;
        if (expanded !== open) setGroupOpen((groups) => new Map(groups).set(key, expanded));
      } }, heading,
      h('div', { className: 'pg-controller-group-rows' }, rows.map((item) => listRow(item, compact))));
    if (!progress) return details;
    const { milestones, attempt } = progress;
    const current = milestones.at(-1);
    const address = attempt && controllerTaskAddresses.get(progress.row?.childId);
    const historyRow = address && resolveControllerDestination({ address, challengeId: challenge.id, baseUrl: challenge.baseUrl, workspaceId },
      sessions, controllerTaskAddresses, controllerTaskLinks, workspaces.archivedSessionIds).kind === 'bound' ? progress.row : undefined;
    const primary = { scored: msg('查看分数', 'View score'), submitted: msg('查看提交', 'View submission'),
      working: msg('查看结果', 'View result') }[current] ?? msg('查看任务', 'View task');
    return h('article', { key, className: 'pg-challenge-card', 'data-compact': compact || undefined }, details,
      h('div', { className: 'pg-challenge-actions' },
        h('div', { className: 'pg-challenge-progress' }, challengeMilestones(progress)),
        h('button', { type: 'button', className: 'pg-button pg-challenge-primary', onClick: () => {
          if (attempt) showHistory(historyRow, challenge, current === 'scored' || !historyRow ? attempt : undefined);
          else {
            setGroupOpen((groups) => new Map(groups).set(key, true));
            openDetailsRow(progress.row, compact);
          }
        } }, primary),
        h('button', { type: 'button', className: 'pg-button', onClick: () => compareChallenge(challenge) }, msg('冲榜对比 →', 'Compare SOTA →'))),
      h('details', { className: 'pg-challenge-info' },
        h('summary', { 'aria-label': msg('进度依据', 'Progress evidence') }, 'ⓘ'),
        h('p', null, msg('「在做」依据宿主运行记录，「已提交」依据平台提交编号，「已出分」依据平台最终分。Agent 自述和本地测试分数不计入。',
          'In progress requires a Host run record. Submitted requires a platform attempt ID. Scored requires a final platform score. Agent reports and local scores do not count.'))));
  };
  const challengeCards = (compact) => [...challengeGroups].map(([key, { challenge, rows }]) => taskGroup(key, rows,
    msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || challenge.id,
    challengeSubtitle(challenge, configuredBase), true, 'pg-controller-challenge', challenge, compact));
  const workspaceLoadError = msg('无法读取工作区，请重启 DSH 后重试。', 'Could not load workspaces. Restart DSH and try again.');
  const workspaceLoading = msg('正在读取工作区…', 'Loading workspaces…');
  const controllerChecking = msg('正在核对主控对话…', 'Checking controller chat…');
  const archivedController = msg('主控对话已归档，请先取消归档。', 'The controller chat is archived. Unarchive it to continue.');
  const emptyTaskRail = tasks?.kind === 'ready' && !tasks.rows.length || !expectedId && (
    workspaceId ? inspection?.kind === 'absent' : workspaces.phase === 'ready' && workspaces.state !== 'error'
  );
  const showOnboarding = emptyTaskRail || Boolean(controllerRows && !taskCount);
  let taskRailStatus;
  if (!expectedId && !emptyTaskRail) {
    if (!workspaceId) {
      taskRailStatus = workspaces.state === 'error' ? h('p', { role: 'alert' }, workspaceLoadError) : h('p', { role: 'status' }, workspaceLoading);
    } else if (inspection?.kind === 'blocked') {
      taskRailStatus = h('p', { role: 'alert' }, controllerMessage(inspection.reason));
    } else if (inspection?.archived) {
      taskRailStatus = h('p', { role: 'status' }, archivedController);
    } else if (error) {
      taskRailStatus = h('p', { role: 'alert' }, error, h('button', { className: 'pg-button', onClick: () => setRetry(retry + 1) }, msg('重试', 'Retry')));
    } else if (inspection?.kind === 'incomplete') {
      taskRailStatus = h('p', { role: 'status' }, msg('请先初始化此工作区的主控对话。', 'Set up the controller chat for this workspace first.'));
    } else {
      taskRailStatus = h('p', { role: 'status' }, controllerChecking);
    }
  }
  const activeWorkspace = authoringView ? workspaces.items.find((item) => item.workspaceId === authorWorkspaceId) : selectedWorkspace;
  const showTaskDetails = view === 'controller' && (Boolean(selectedTask) || !taskListOpen && taskDetailsOpen);
  const showTaskPane = view === 'controller' && (railVisible || taskListOpen);
  const hasExternalCodexChats = Boolean(workspaceId && expectedId && props.codexChats);
  const showExternalCodexChats = workbenchActive && showTaskPane && !taskListOpen;
  const openTaskList = () => {
    pane.fromRail = false;
    pane.focus = 'list';
    setTaskDetailsOpen(false);
    setSelectedTask('');
    setTaskListOpen(true);
  };
  const backToControllerChat = () => {
    pane.focus = taskListOpen ? 'list-entry' : 'rail-toggle';
    if (taskListOpen) setShowTasks(true);
    setSelectedTask('');
    setTaskDetailsOpen(false);
    setTaskListOpen(false);
  };
  const backToTasks = () => {
    pane.focus = selectedTask;
    setSelectedTask('');
    if (pane.fromRail) {
      setTaskDetailsOpen(false);
      setShowTasks(true);
    }
  };
  const backToTasksButton = () => h('button', { type: 'button', className: 'pg-button pg-controller-back',
    ref: (node) => { pane.back = node; }, onClick: backToTasks },
    taskListOpen ? msg('返回任务列表', 'Back to task list') : msg('返回任务', 'Back to tasks'));
  const unavailableTask = msg('所选子任务已不可见，请刷新任务或选择其他任务。', 'The selected child task is unavailable. Refresh or choose another task.');
  const refreshTaskList = () => setTaskRetry((previous) => previous + 1);
  const taskHeadActions = () => [
    h('button', { key: 'refresh', type: 'button', className: 'pg-button pg-controller-refresh', disabled: !expectedId,
      'aria-label': msg('刷新任务', 'Refresh tasks'), onClick: refreshTaskList }, refreshIcon(14)),
    h('button', { key: 'back', type: 'button', className: 'pg-button', onClick: backToControllerChat }, msg('返回主控对话', 'Back to controller chat')),
  ];
  const taskListContext = tasks?.kind === 'ready' ? h(React.Fragment, null,
    h('p', { className: 'pg-controller-task-intro' }, msg(
      '按赛题查看主控派给 Codex 或 DSH 子智能体的任务与结果。',
      'Browse the tasks assigned to Codex or DSH subagents and their results by challenge.')),
    h('div', { className: 'pg-controller-task-status' },
      h('span', null, msg('状态更新于 ', 'Updated '), taskTime(calendarTime(taskSnapshot.updatedAt, language))),
      h('span', { className: 'pg-controller-rule', 'aria-hidden': true }))) : null;
  const taskListContents = () => tasks?.kind === 'ready' ? h(React.Fragment, null,
    taskListOpen && !tasks.rows.length ? h('p', { role: 'status' }, msg('主控尚未派出任务。', 'The controller has yet to dispatch any tasks.')) : null,
    challengeCards(false),
    taskActionStatus ? h('p', { role: 'status' }, controllerMessage(taskActionStatus)) : null,
    unassociated.length ? taskGroup('unassociated', unassociated, msg('没有对上赛题的任务', 'Tasks without a challenge link'),
      msg('主控派活时没登记是哪道题', 'The controller did not record a challenge for these tasks')) : null,
    maintenance.length ? taskGroup('maintenance', maintenance, msg('后台维护', 'Background maintenance'), null, false, 'pg-controller-maintenance') : null)
    : h('p', { className: 'pg-note', role: 'status' }, tasks?.kind === 'unavailable'
      ? msg('无法读取任务。', 'Could not load tasks.') : msg('正在读取任务…', 'Loading tasks…'));
  const resultsProps = { account: taskAccount, platformBase: configuredBase, query: props.query, refresh: taskRetry, railVisible,
    active: workbenchActive, items: accountResults?.items, taskRevision, submissionChanges: props.submissionChanges,
    onResults: (snapshot) => setResultsSnapshot((previous) => mergeControllerResults(previous, snapshot)) };
  const taskDetails = showTaskDetails ? h('section', { id: 'pg-controller-task-details', className: 'pg-controller-task-details',
    'aria-labelledby': 'pg-controller-task-details-title' },
    h('header', { className: 'pg-controller-task-head' },
       h('h2', { id: 'pg-controller-task-details-title' }, msg('任务详情', 'Task details')),
       ...taskHeadActions()),
     selectedTask && !row && tasks?.kind === 'ready' ? h('div', { className: 'pg-controller-task-content' },
       backToTasksButton(), h('p', { role: 'status' }, unavailableTask))
     : tasks?.kind === 'ready' ? h('div', { className: 'pg-controller-task-content' },
      taskListContext,
      row ? h('div', { className: 'pg-controller-detail' },
         backToTasksButton(),
        h('div', { className: 'pg-controller-detail-title' },
          h('p', { className: 'pg-controller-detail-context' }, row.challenge
            ? [msg(row.challenge.titleZh || row.challenge.title, row.challenge.title || row.challenge.titleZh),
              challengeSubtitle(row.challenge, configuredBase)].filter(Boolean).join(' · ')
            : row.category === 'maintenance' ? msg('后台维护', 'Background maintenance') : msg('没有对上赛题的任务', 'Tasks without a challenge link')),
          h('h3', null, row.label || msg('未命名任务', 'Untitled task')),
          h('div', { className: 'pg-controller-detail-meta' }, stateBadge(row),
            evidenceMark(detailEvidence, evidenceLabels[detailEvidence], evidenceDescriptions[detailEvidence]),
            detailProvider ? h('span', { className: 'pg-controller-detail-provider' }, detailProvider) : null,
            detailTime,
            runTime?.duration ? h('time', { dateTime: runTime.dateTime }, msg('本轮开始于 ', 'Run started '), runTime.title,
              ' · ', msg('本轮用时 ', 'Current run '), runTime.duration) : null)),
        h('p', null, nextStep(row)),
        h('p', { className: 'pg-controller-directory' }, msg('工作目录', 'Working directory'), ' · ',
          h('code', null, cwd || msg('未知', 'Unknown')),
          cwd ? h('button', { type: 'button', className: 'pg-button', onClick: async () => {
            try { await navigator.clipboard.writeText(cwd); setTaskActionStatus('已复制路径'); }
            catch { setTaskActionStatus('无法复制，请选择文本后复制。'); }
          } }, msg('复制路径', 'Copy path')) : null),
        row.challenge ? h('button', { type: 'button', className: 'pg-button', onClick: () => showHistory(row, row.challenge) },
          msg('查看提交记录', 'View submission history')) : null,
        projectionReader(row),
         detailWorkflow && taskActions.useSessionAccess ? h(RailTaskAction, { key: detailWorkflow.session.id, ...taskActions, ...detailWorkflow, selectedTask, t: props.t }) : null,
        childAddress ? h('button', { className: 'pg-button pg-controller-back', onClick: async () => {
          setTaskActionStatus('');
          try { await openTask(childAddress); }
          catch { setTaskActionStatus('无法打开子智能体对话，请重试。'); }
        } }, msg('打开子智能体对话', 'Open subagent chat')) : null,
        row.state === 'ended' && row.liveEnd ? h('p', null, msg(`本次运行结束：${stopReasonLabels()[row.liveEnd.stopReason]?.detail || row.liveEnd.stopReason || '未知'}`, `Current run ended: ${stopReasonLabels()[row.liveEnd.stopReason]?.detail || row.liveEnd.stopReason || 'Unknown'}`)) : null,
        row.state === 'settled' && row.terminalText ? h('p', null, msg(`当前执行状态未知。已收到历史结果通知，不能作为本次运行已结束或比赛测评成功的依据。${typeof row.noticeStopReason === 'string' ? `历史通知的结束原因：${stopReasonLabels()[row.noticeStopReason]?.detail || row.noticeStopReason}` : ''}`, `Current run status is unknown. A previous result notification does not confirm that this run ended or that the challenge evaluation succeeded.${typeof row.noticeStopReason === 'string' ? ` Previous stop reason: ${stopReasonLabels()[row.noticeStopReason]?.detail || row.noticeStopReason}` : ''}`)) : null,
        row.state === 'running' && row.terminalText ? h('p', null, msg('正在运行。已收到的通知属于历史结果，不能作为本次运行已结束的依据。', 'Running. The available notification belongs to an earlier run.')) : null,
        output ? h('section', { className: 'pg-controller-result' },
          h('h4', null, msg('返回结果', 'Result')),
          h('div', { className: 'pg-controller-markdown' }, typeof renderFactorySlot === 'function'
            ? renderFactorySlot('conversation.chat.reasoning.content', { text: output, running: false }, { fallback: h('pre', null, output) })
            : h('pre', null, output)),
          h('button', { className: 'pg-button pg-controller-back', onClick: async () => {
            try { await navigator.clipboard.writeText(output); setTaskActionStatus('已复制结果'); }
            catch { setTaskActionStatus('无法复制，请选择文本后复制。'); }
          } }, msg('复制结果', 'Copy result'))) : null,
        taskActionStatus ? h('p', { role: 'status' }, controllerMessage(taskActionStatus)) : null,
        row.terminalText ? h('details', { className: 'pg-controller-raw' }, h('summary', null, msg('历史原始通知', 'Notification history')), h('pre', null, row.terminalText)) : null,
        taskFaq())
       : h(React.Fragment, null, !railVisible ? taskRows?.map(projectionReader) : null, taskListContents()))
       : h(React.Fragment, null, selectedTask ? backToTasksButton() : null, taskListContents())) : null;
  return h('div', { className: themeClass }, h('style', null, css + controllerPanelCss + codexCss + validationStyles),
     view === 'controller' && (railVisible || taskListOpen || showTaskDetails) ? h(ControllerResultsReader, resultsProps) : null,
    workbenchActive && noticeEnabled ? h(CompetitionNotices, { query: props.query, readNotices, memory: props.noticeMemory, onCoordinate: coordinate }) : null,
    h('header', { className: 'pg-controller-bar', style: view === 'settings' ? { display: 'none' } : undefined }, controllerBrand(() => selectTab('home')),
      h('div', { className: 'pg-controller-workspace' },
        lineIcon('M1.75 4.25c0-.83.67-1.5 1.5-1.5h3l1.5 1.75h5c.83 0 1.5.67 1.5 1.5v6c0 .83-.67 1.5-1.5 1.5h-9.5c-.83 0-1.5-.67-1.5-1.5v-7.75Z'),
        h('span', { className: 'pg-controller-workspace-text' },
          h('span', { 'aria-hidden': true }, activeWorkspace ? activeWorkspace.title || msg('未命名工作区', 'Untitled workspace') : msg('选择工作区', 'Select workspace')),
          activeWorkspace?.path ? h('small', { id: 'pg-controller-workspace-path', title: activeWorkspace.path }, activeWorkspace.path) : null),
        lineIcon('M3 4.5 6 7.5l3-3', 12, '0 0 12 12'),
        h('select', { 'aria-label': msg('工作区', 'Workspace'), 'aria-describedby': activeWorkspace?.path ? 'pg-controller-workspace-path' : undefined,
          ref: workspacePicker, value: authoringView ? authorWorkspaceId : workspaceId, disabled: busy || handoffBusy, onChange: async (event) => {
            if (authoringView) {
              setAuthorWorkspaceId(event.target.value);
              if (props.authoringMemory) props.authoringMemory.workspaceId = event.target.value;
              return;
            }
            if (dispatchControls.busy) return;
            if (event.target.value === '__add_workspace__') { setBusy(true); setError(''); try { const created = await props.addTaskWorkspace(); if (created?.workspaceId) selectWorkspace(created.workspaceId); } catch { setError('无法添加工作区，请重试。'); } finally { setBusy(false); } return; }
            selectWorkspace(event.target.value);
          } }, h('option', { value: '' }, msg('选择工作区', 'Select workspace')), workspaceOptions(workspaces.items),
          authoringView ? null : h('option', { value: '__add_workspace__', disabled: busy }, msg('添加工作区…', 'Add workspace…')))),
      h('nav', { className: 'pg-controller-tabs', role: 'tablist', 'aria-label': msg('Playground 导航', 'Playground navigation'), onKeyDown: (event) => { const ids = PRIMARY_TABS; const index = Math.max(0, ids.indexOf(view)); if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length; selectTab(ids[next]); event.currentTarget.querySelectorAll('[role=tab]')[next]?.focus(); } },
        [['home', msg('首页', 'Home')], ['controller', msg('主控', 'Controller')], ['catalog', msg('赛题', 'Challenges')], ['submissions', msg('提交', 'Submissions')], ['author', msg('出题', 'Author')]].map(([id, title]) => h('button', { key: id, className: 'pg-controller-tab', role: 'tab', tabIndex: view === id ? 0 : -1, 'aria-selected': view === id, onClick: () => selectTab(id) }, title))),
      h('div', { className: 'pg-controller-account' },
        expectedId && ['home', 'catalog', 'submissions'].includes(view) ? h('div', { className: 'pg-controller-workspace-text' },
          h('small', null, controllerRows ? msg('主控任务 · 缓存', 'Controller tasks · saved') : msg('主控任务状态未知', 'Controller task status unknown'))) : null,
        homeView ? h('div', { className: 'pg-preference pg-overview-refresh' },
          h('button', { type: 'button', className: 'pg-controller-icon', 'aria-labelledby': homeRefreshLabelId,
            'aria-disabled': refreshingHome, 'aria-busy': refreshingHome, onClick: refreshHome }, refreshIcon(18)),
          h('span', { id: homeRefreshLabelId, className: 'pg-preference-tip', role: 'tooltip' }, msg('刷新平台概览', 'Refresh overview'))) : null,
        h('button', { type: 'button', className: 'pg-button', 'aria-haspopup': 'dialog',
          onClick: () => setHelpOpen(true) }, msg('帮助', 'Help')),
        h(ReleaseIndicator, { checks: props.releaseChecks, active: view === 'controller', open: showVersion }), h(PreferenceMenu, { kind: 'language' }), h(PreferenceMenu, { kind: 'theme' }),
        h('button', { className: 'pg-controller-connection', ref: connectionButton, title: msg('连接设置', 'Connection settings'), 'data-status': authStatus, onClick: openSettings },
          accountName ? h('span', { className: 'pg-controller-account-mark', title: accountName, 'aria-hidden': true }, Array.from(accountName).slice(0, 2).join('').toLocaleUpperCase()) : null,
          h('span', { className: 'pg-controller-connection-dot', 'aria-hidden': true }),
          { checking: msg('检查中…', 'Checking…'), authenticated: msg('已登录', 'Signed in'), unauthenticated: msg('未登录', 'Signed out'), unavailable: msg('检测失败', 'Check failed') }[authStatus]),
         view === 'controller' && !taskListOpen ? h('button', { className: 'pg-controller-icon', ref: (node) => { pane.toggle = node; }, title: showTasks ? msg('隐藏任务侧栏', 'Hide task sidebar') : msg('显示任务侧栏', 'Show task sidebar'), 'aria-label': showTasks ? msg('隐藏任务侧栏', 'Hide task sidebar') : msg('显示任务侧栏', 'Show task sidebar'), 'aria-expanded': showTasks, 'aria-controls': 'pg-controller-tasks', onClick: toggleTasks },
          h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true }, h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M15 4v16' }))) : null)),
    h('div', { className: 'pg-controller-body', ref: (node) => { pane.body = node; } },
      homeView ? h(HomePanel, { sections: homeSections, renderFactorySlot, query: props.query, authStatus, account: accountId, workspace: selectedWorkspace,
        inspection, controllerId: homeController, taskRows, controllerRows: progressRows, taskSessions: homeTaskSessions, webBase: configuredBase,
        requestTask: props.requestTask,
        handoff: { state: dispatchState, start: (challenge) => startHandoff(challenge, undefined, { webBase: configuredBase }) },
        actions: { browse, controller: showController, submissions: () => selectTab('submissions'),
          settings: openSettings, versions: showVersion, recheck: () => setRetry(retry + 1),
          focusWorkspace: () => workspacePicker.current?.focus() } }) : null,
      taskDetails,
       h('main', { className: 'pg-controller-chat', style: { display: view === 'controller' && !taskListOpen && !showTaskDetails ? 'flex' : 'none' } },
        h('div', { className: 'pg-frontier-toolbar' },
          h('div', { role: 'group', 'aria-label': msg('主控阶段视图', 'Controller stage') },
            [['chat', msg('对话', 'Chat')], ['frontier', msg('冲榜差距', 'SOTA Gap')]].map(([id, label]) =>
              h('button', { key: id, type: 'button', className: 'pg-button', 'aria-pressed': stage === id, onClick: () => { setStage(id); if (id === 'frontier') setFrontierVisited(true); } }, label))),
          frontierChallenges.length ? h('select', { 'aria-label': msg('冲榜赛题', 'Challenge to compare'),
            value: JSON.stringify([frontierChallenge.baseUrl, frontierChallenge.id]), onChange: (event) => {
              const challenge = frontierChallenges.find((item) => JSON.stringify([item.baseUrl, item.id]) === event.target.value);
              if (challenge) setFrontierChoice({ workspaceId, challenge });
            } }, frontierChallenges.map((challenge) => h('option', { key: JSON.stringify([challenge.baseUrl, challenge.id]),
              value: JSON.stringify([challenge.baseUrl, challenge.id]) }, challenge.title || challenge.id))) : null,
          stage === 'chat' && view === 'controller' && frontierChallenge ? h(SotaSummary, { query: props.query, challenge: frontierChallenge, account: taskAccount,
            active: workbenchActive, revision: JSON.stringify([authRevision, taskRevision, taskRetry]) }) : null),
        frontierVisited ? h('div', { style: { display: stage === 'frontier' ? 'flex' : 'none', flex: 1, minHeight: 0 } }, h(SotaFrontier, { key: JSON.stringify([workspaceId, frontierChallenge?.baseUrl, frontierChallenge?.id, taskAccount]),
          query: props.query, challenge: frontierChallenge, account: taskAccount, tasks: taskRows,
          revision: JSON.stringify([authRevision, taskRevision, taskRetry]),
          active: workbenchActive && stage === 'frontier' && view === 'controller' && !taskListOpen && !showTaskDetails })) : null,
        h('div', { style: { display: stage === 'chat' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 } },
        !expectedId ? controllerHeader() : null,
        validationEntry ? h('div', { className: 'pg-controller-validation' },
          validations.length > 1 ? h('label', { className: 'pg-validation-picker' }, msg('参赛验证', 'Submission validations'),
            h('select', { value: validationEntry.id, onChange: (event) => selectValidation(event.target.value) },
              validations.map(({ id, attemptId }) => h('option', { key: id, value: id }, `#${attemptId}`)))) : null,
          h(ValidationPanel, { key: validationEntry.id, variant: 'controller', entry: validationEntry, renderFactorySlot, headingRef: validationHeading,
            ...validationActions(validationFlow, validationEntry),
            openScore: validationTask && (() => openValidationDestination('score')),
            openSubmission: validationTask && (() => openValidationDestination('participation')) })) : null,
        !workspaceId ? h('div', { className: 'pg-controller-placeholder', role: workspaces.state === 'error' ? 'alert' : undefined }, workspaces.state === 'error' ? workspaceLoadError : workspaces.phase !== 'ready' ? workspaceLoading : msg('选择工作区以打开或创建主控对话。', 'Choose a workspace to open or create a controller chat.'), error ? h('p', { className: 'pg-controller-error', role: 'alert' }, error) : null)
          : !expectedId && workspaceId && error && !inspection ? h('div', { className: 'pg-controller-placeholder', role: 'alert' }, error, h('button', { className: 'pg-button', onClick: () => setRetry(retry + 1) }, msg('重试', 'Retry')))
          : !expectedId && workspaceId && !inspection ? h('div', { className: 'pg-controller-placeholder', role: 'status' }, controllerChecking)
          : !expectedId && workspaceId && inspection ? h('div', { className: 'pg-controller-placeholder' },
          h('p', null, inspection.kind === 'blocked' ? controllerMessage(inspection.reason) : inspection.archived ? archivedController : msg('为此工作区打开或创建主控对话。', 'Open or create a controller chat for this workspace.')),
          inspection.kind !== 'blocked' && !inspection.archived ? h('button', { className: 'pg-button pg-primary', disabled: busy, onClick: open }, busy ? msg('正在打开…', 'Opening…') : inspection.kind === 'absent' ? msg('创建主控对话', 'Create controller chat') : msg('打开主控对话', 'Open controller chat')) : null,
          h('p', null, msg('空对话会收到一条初始化消息。', 'An empty chat will receive a setup message.')),
          renderSlot('playground.controller.session', { expectedId: '', busy, onPromote: async (sessionId) => {
            setBusy(true); setError('');
            try {
              const result = await promoteController({ workspaceId, sessionId });
              if (result.kind === 'opened') { await openControllerChat(result.sessionId); selectController(result.sessionId); }
              else setError(result.reason);
            } catch (failure) { setError(failure.message); } finally { setBusy(false); }
          } }),
          error ? h('p', { className: 'pg-controller-error', role: 'alert' }, error) : null)
          : renderSlot('playground.controller.session', { expectedId }))),
      h(SettingsPage, { active: view === 'settings', brand: controllerBrand(closeSettings, msg('返回工作台', 'Back to workbench')), onBack: closeSettings,
        checks: props.releaseChecks, configuredBase, authStatus, authReason, cliUpdate, cliResult, checkCli, releaseAvailable, releaseVisit,
        diagnostics: props.diagnostics, diagnosticRelease },
        h(AuthStatusPanel, { ...props, settings: true, active: view === 'settings', onStatusChange: updateAuthStatus }),
        view === 'settings' ? h(CompetitionNoticeSetting, { memory: props.noticeMemory, enabled: noticeEnabled }) : null,
        view === 'settings' ? h(ReleaseStatusPanel, { query: props.query, checks: props.releaseChecks,
          installRelease: props.installRelease, visit: releaseVisit, onAvailable: setReleaseAvailable,
          diagnostics: props.diagnostics, onDiagnosticRelease: setDiagnosticRelease }) : null),
      ['catalog', 'submissions'].map((section) => visited.has(section) ? h('div', { key: section, style: { display: view === section ? 'flex' : 'none', flex: 1, minWidth: 0, minHeight: 0 } }, renderSlot('playground.library', { libraryOnly: true, section, active: view === section, account: taskAccount, controllerTaskAddresses, ...(section === 'submissions' ? { accountName, authStatus, authRevision, platformBase: configuredBase, controllerTaskLinks,
        controllerRowsPending: tasks?.kind !== 'ready', controllerWorkspaceId: workspaceId, submissionDestination, validationFlow, openValidationController,
        onSelectSubmission: selectSubmissionManually } : { handoff, catalogDestination, controllerRows: progressRows }) })) : null),
      authoringView ? h(AuthoringPanel, { key: JSON.stringify([authorWorkspaceId, activeWorkspace?.path, Boolean(activeWorkspace)]),
        workspaceId: activeWorkspace ? authorWorkspaceId : '', memory: props.authoringMemory,
        authoring: props.authoring, pickAuthorDirectory: props.pickAuthorDirectory }) : null,
       showTaskPane || hasExternalCodexChats ? h(React.Fragment, null,
         showTaskPane && railVisible ? h('div', { className: 'pg-controller-resize', role: 'separator', tabIndex: 0, 'aria-label': msg('调整任务侧栏宽度', 'Resize task sidebar'), 'aria-orientation': 'vertical', 'aria-valuemin': 300, 'aria-valuemax': 520, 'aria-valuenow': taskWidth,
          onKeyDown: (event) => { const next = { ArrowLeft: taskWidth + 10, ArrowRight: taskWidth - 10, Home: 300, End: 520 }[event.key]; if (next !== undefined) { event.preventDefault(); resize(next); } },
          onPointerDown: (event) => { pane.drag = { x: event.clientX, width: taskWidth }; event.currentTarget.setPointerCapture(event.pointerId); },
           onPointerMove: (event) => { if (pane.drag) resize(pane.drag.width + pane.drag.x - event.clientX); }, onPointerUp: () => { pane.drag = null; }, onPointerCancel: () => { pane.drag = null; } }) : null,
         h('aside', taskListOpen ? {
           id: 'pg-controller-task-list', className: 'pg-controller-task-details', role: 'region', 'aria-labelledby': 'pg-controller-task-list-title', hidden: !showTaskPane || showTaskDetails,
         } : {
           id: 'pg-controller-tasks', className: 'pg-controller-tasks', 'aria-label': msg('派出的任务', 'Dispatched tasks'), hidden: !showTaskPane,
           style: showTaskPane ? { width: taskWidth } : { display: 'none' },
           onKeyDown: (event) => { if (event.key === 'Escape' && pane.body?.clientWidth <= 720) { toggleTasks(); pane.toggle?.focus(); } },
         },
           !showTaskPane ? null : taskListOpen ? h('header', { className: 'pg-controller-task-head' },
             h('h2', { id: 'pg-controller-task-list-title', tabIndex: -1, ref: (node) => { pane.listHeading = node; } }, msg('任务列表', 'Task list')),
             ...taskHeadActions())
           : h('header', { className: 'pg-controller-task-head' },
            h('h2', { tabIndex: -1, ref: (node) => { pane.heading = node; } }, msg('派出的任务', 'Dispatched tasks')),
            tasks?.kind === 'ready' && taskCount > 0 ? h('span', { className: 'pg-controller-task-count' },
              msg(`${taskCount} 个 · ${challengeGroups.size} 道赛题`, `${taskCount} tasks · ${challengeGroups.size} challenges`)) : null,
            h('button', { type: 'button', className: 'pg-button pg-controller-refresh', disabled: !expectedId,
              'aria-label': msg('刷新任务', 'Refresh tasks'), onClick: refreshTaskList },
              refreshIcon(14)),
            h('details', { className: 'pg-controller-evidence-info' },
              h('summary', null, h('span', { 'aria-hidden': true }, 'ⓘ'), msg('状态从哪来', 'Status sources')),
              h('ul', null, Object.entries(evidenceLabels).map(([kind, label]) => h('li', { key: kind },
                 evidenceMark(kind, label), h('span', null, evidenceDescriptions[kind]))))),
             expectedId ? h('button', { type: 'button', className: 'pg-button pg-controller-list-entry',
               ref: (node) => { pane.listEntry = node; }, onClick: openTaskList }, msg('查看全部任务', 'View all tasks')) : null),
          h('div', { className: 'pg-controller-task-content' },
            showTaskPane ? h(React.Fragment, null,
              (controllerRows || emptyTaskRail) ? h(ControllerAttention, { ...taskActions, tasks: workflowTasks, failures: failureRows, openConversation: openFailedTask }) : null,
              failureOpen && failureOpen === failureOpenScope ? h('p', { className: 'pg-error', role: 'alert' },
                msg('无法打开子智能体对话，请重试。', 'Could not open the subagent chat. Try again.')) : null,
              taskListOpen ? (!showTaskDetails ? h(React.Fragment, null, taskListContext, taskListContents(), taskRows?.map(projectionReader)) : null)
                : h(React.Fragment, null, showOnboarding ? h('section', { className: 'pg-controller-task-empty' },
                  h('h3', null, msg('从这里开始', 'Start here')),
                  h('ol', null,
                    h('li', null, msg('在「赛题」选一道题，点「交给主控」。', 'Choose a challenge and select “Hand off to controller.”')),
                    h('li', null, msg('让主控把任务派给智能体。', 'Ask the controller to assign the work to an agent.')),
                    h('li', null, msg('回到这里确认提交、查看分数。', 'Return here to confirm submissions and check scores.'))),
                  h('button', { type: 'button', className: 'pg-button pg-primary', onClick: () => browse() }, msg('浏览赛题', 'Browse challenges'))) : null,
                challengeCards(true),
                !showTaskDetails && taskActionStatus ? h('p', { role: 'status' }, controllerMessage(taskActionStatus)) : null,
                controllerRunning(taskRows || [], language),
                h(ControllerRailResults, { snapshot: accountResults, openScore: (item) => {
                  if (workbenchActive) showHistory(undefined, { id: item.challengeId, baseUrl: accountResults.baseUrl },
                    { ...item, baseUrl: accountResults.baseUrl });
                } }),
                h(ControllerRailSchedule, { platformBase: configuredBase, readNotices: workbenchActive && props.query ? readNotices : null, refresh: taskRetry, taskRevision }),
                taskRailStatus ?? (emptyTaskRail || tasks?.kind === 'ready' ? null
                  : !tasks ? h('p', { role: 'status' }, msg('正在读取任务…', 'Loading tasks…'))
                  : h('p', { role: 'alert' }, msg('无法读取任务。', 'Could not load tasks.'), h('button', { className: 'pg-button', onClick: () => setTaskRetry(taskRetry + 1) }, msg('重试', 'Retry')))),
                taskRows?.map((item) => showTaskDetails && item.childId === row?.childId ? null : projectionReader(item)))) : null,
            hasExternalCodexChats ? h('div', { hidden: !showExternalCodexChats }, h(ExternalCodexChats, { key: JSON.stringify([workspaceId, expectedId]),
               workspaceId, sessionId: expectedId, query: props.codexChats, refresh: taskRetry, active: showExternalCodexChats })) : null))) : null),
    helpOpen ? h(HelpDialog, { close: () => setHelpOpen(false) }) : null,
    showHandoffDialog ? h(ControllerHandoffDialog, { state: dispatchState, workspaces, workspace: handoffWorkspace, busy: handoffBusy,
      inspection: handoffWorkspace ? inspection : null, inspectionFailed: Boolean(error), inspectController, query: props.query, checkAttempt: retry, taskCount: handoffTaskCount,
      selectWorkspace: selectHandoffWorkspace, addTaskWorkspace: props.addTaskWorkspace, message: handoffMessage, action: handoffAction,
      close: () => { if (!dispatchControls.busy) setDispatchState(null); } }) : null);

}

export { ControllerPanel, ControllerSession, ControllerSessionContent, TRAJECTORY_VIEW_ID };
