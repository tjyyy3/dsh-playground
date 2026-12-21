import { msg, usePluginLanguage } from '../shared/preferences.js';
import * as React from 'react';
import { PlaygroundIcon } from '../shared/brand-icon.js';
import { h } from '../shared/react.js';
import { ControllerStarterScope } from './starters.js';
import { CollaborationTelemetry } from './collaboration-map.js';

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

function controllerHeader(sessionId, viewSwitch, telemetry, switcher) {
  return h('div', { className: 'pg-controller-chat-head' },
    h('h2', { title: sessionId, className: switcher ? 'pg-sr-only' : undefined }, msg('工作区主控', 'Workspace controller')),
    switcher || null,
    telemetry, viewSwitch);
}

const TRAJECTORY_VIEW_ID = 'trajectory';
const controllerViews = [['chat', () => msg('对话', 'Chat')], [TRAJECTORY_VIEW_ID, () => msg('轨迹', 'Trajectory')]].map(([id, label]) => ({
  id, label, slots: { views: ({ renderSlot }) => renderSlot('conversation.session', { view: id }) },
}));
const [chatView, trajectoryView] = controllerViews;

function ControllerSession({ sessionId, useSession, useConversation, useSessions, renderSlot, expectedId, onPromote, busy, stage, onStageChange, map, telemetry, switcher, delegationNotice, starterContext, pendingDraft, onPendingDraftResult, onDismissPendingDraft }) {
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
  return renderSlot('playground.controller.content', { expectedId, stage, onStageChange, map, delegationNotice, starterContext,
    ...(switcher ? { switcher } : {}),
    ...(pendingDraft ? { pendingDraft, onPendingDraftResult, onDismissPendingDraft } : {}),
    telemetry: telemetry && h(CollaborationTelemetry, { ...telemetry.props,
      controllerRunning: telemetry.props.controllerRunning || session.running === true }),
    phase: settling ? 'settling' : hero ? 'hero' : 'active', hero,
    canSwitchView: shellPhase === 'active' && !settling });
}

function ControllerSessionContent({ sessionId, expectedId, initializeDraft, phase, hero, useControllerTrajectory, useStore, renderFactorySlot, stage, onStageChange, map, telemetry, switcher, delegationNotice, starterContext, pendingDraft, onPendingDraftResult, onDismissPendingDraft }) {
  usePluginLanguage();
  const trajectoryAvailable = useControllerTrajectory?.((value) => value) ?? false;
  const viewRequest = useStore?.((value) => value.viewRequest);
  const [localStage, setLocalStage] = React.useState(null);
  const [copiedPending, setCopiedPending] = React.useState(null);
  const requested = stage ?? (localStage?.sessionId === sessionId ? localStage.view : 'chat');
  const setStage = onStageChange ?? ((view) => setLocalStage({ sessionId, view }));
  const showTrajectory = trajectoryAvailable;
  const displayed = requested === 'map' || requested === 'trajectory' && showTrajectory ? requested : 'chat';
  React.useEffect(() => {
    if (showTrajectory && viewRequest?.view === TRAJECTORY_VIEW_ID) setStage('trajectory');
  }, [sessionId, showTrajectory, viewRequest]);
  React.useEffect(() => {
    if (!pendingDraft || pendingDraft.fallback || displayed !== 'chat' || phase === 'settling' || sessionId !== expectedId) return;
    if (typeof initializeDraft !== 'function') {
      onPendingDraftResult?.(pendingDraft.id, 'blocked');
      return;
    }
    const result = initializeDraft(sessionId, pendingDraft.prompt);
    onPendingDraftResult?.(pendingDraft.id, result);
  }, [pendingDraft?.id, pendingDraft?.fallback, displayed, phase, sessionId, expectedId, initializeDraft]);
  const revealedPending = Boolean(pendingDraft?.fallback && copiedPending?.id === pendingDraft.id && copiedPending.status === 'failed');
  const pendingDraftFallback = pendingDraft?.fallback ? h('div', {
    className: 'pg-controller-delegation-notice',
    role: 'status',
    'data-revealed': revealedPending ? 'true' : undefined,
  },
    h('strong', null, msg('分析指令已就绪', 'Analysis prompt ready')),
    h('span', { title: pendingDraft.prompt }, revealedPending
      ? pendingDraft.prompt
      : msg('输入框暂不可自动预填，可复制后粘贴发送给主控。', 'Could not prefill the composer. Copy and paste the prompt to the controller.')),
    h('button', { type: 'button', className: 'pg-button', onClick: async () => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(pendingDraft.prompt);
        setCopiedPending({ id: pendingDraft.id, status: 'copied' });
      } catch {
        setCopiedPending({ id: pendingDraft.id, status: 'failed' });
      }
    } }, copiedPending?.id === pendingDraft.id && copiedPending.status === 'copied'
      ? msg('✓ 已复制', '✓ Copied')
      : revealedPending
        ? msg('请选中复制', 'Select to copy')
        : msg('复制提示词', 'Copy prompt')),
    h('button', { type: 'button', className: 'pg-controller-icon', 'aria-label': msg('关闭提示', 'Dismiss notice'),
      onClick: () => onDismissPendingDraft?.() }, lineIcon('M4 4l8 8M12 4l-8 8'))) : null;
  const view = displayed === 'trajectory' ? trajectoryView : chatView;
  const choices = [['chat', msg('对话', 'Chat')], ['map', msg('协同图谱', 'Collaboration map')],
    ...(showTrajectory ? [['trajectory', msg('轨迹', 'Trajectory')]] : [])];
  return h(React.Fragment, null,
    controllerHeader(sessionId, h('div', { className: 'pg-controller-view-switch', role: 'group', 'aria-label': msg('主控视图', 'Controller view') },
      choices.map(([id, label]) => h('button', { key: id, className: 'pg-button', type: 'button', 'aria-pressed': displayed === id,
        'aria-label': label, onClick: () => setStage(id) },
        h('span', { className: 'pg-controller-view-label' }, label),
        h('span', { className: 'pg-controller-view-short', 'aria-hidden': true },
          id === 'map' ? msg('协同图谱', 'Map') : id === 'trajectory' ? msg('轨迹', 'Trace') : label)))), telemetry, switcher),
    delegationNotice,
    pendingDraftFallback,
    h('div', { className: 'pg-controller-native-stage', style: { display: displayed === 'map' ? 'none' : 'flex' } },
    h(ControllerStarterScope, { sessionId, initializeDraft, starterContext,
      enabled: displayed === 'chat' && phase !== 'settling' && sessionId === expectedId },
    renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, { slots: view.slots }))),
    h('div', { className: 'pg-controller-map-stage', hidden: displayed !== 'map' }, map));
}

export { ControllerSession, ControllerSessionContent, TRAJECTORY_VIEW_ID, controllerBrand, controllerHeader, refreshIcon, lineIcon };
