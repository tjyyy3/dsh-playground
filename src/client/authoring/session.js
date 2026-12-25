import * as React from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { StarterScope } from '../shared/starters.js';

export function authoringStarterSuggestions() {
  return [
    [msg('基于一篇论文出题', 'Author from a paper'),
      msg('请先问我几个关键问题，再把这篇论文的方法和实验转化成可验证的标准 Harbor 任务。论文路径或链接是 ',
        'Interview me about the paper, then turn its method and experiments into a verifiable standard Harbor task. You can find the paper at ')],
    [msg('把现有实验/代码改成评测题', 'Turn code or experiment into a task'),
      msg('请和我确认实验的输入、预期输出和评分标准，再把工作区里的代码改成可复现的 Harbor 任务。代码路径是 ',
        'Help me define inputs, expected outputs and grading, then turn this experiment into a reproducible Harbor task. The code is in ')],
    [msg('从想法直接设计新题', 'Design a new task from an idea'),
      msg('请和我一起梳理这个研究想法，设计可验证的目标和评分方法，再搭建标准 Harbor 任务。我的想法是 ',
        'Help me turn my research idea into a measurable goal and grading plan, then scaffold a standard Harbor task. My idea is ')],
  ];
}

export function authoringChats({ sessions, workspace, workspaceId, archivedSessionIds }) {
  if (!workspaceId) return [];
  const members = workspace?.sessionIds && new Set(workspace.sessionIds);
  const archived = new Set(archivedSessionIds);
  return sessions.ids.flatMap((sessionId) => {
    const row = sessions.byId[sessionId];
    if (!row || row.origin === 'subagent' || archived.has(sessionId) || members && !members.has(sessionId)
      || row.workspaceId && row.workspaceId !== workspaceId) return [];
    const values = { ...row.projectionValues, ...sessions.projectionsBySession?.[sessionId]?.values };
    const marker = values.playgroundAuthoring;
    if (marker?.workspaceId !== workspaceId || marker.sessionId !== sessionId || !marker.draftId
      || values.playgroundController || values.playgroundTask?.task) return [];
    return [{ sessionId, draftId: marker.draftId, title: row.title || row.displayTitle,
      running: row.running, blank: row.blank ?? values.sessionListMetadata?.blank }];
  });
}

function loading() {
  return h('p', { className: 'pg-controller-placeholder', role: 'status' },
    msg('正在加载出题对话…', 'Loading authoring chat…'));
}

function unavailable() {
  return h('p', { className: 'pg-controller-placeholder', role: 'alert' },
    msg('无法打开所选出题对话，请重新选择。', 'Could not open this authoring chat. Select it again.'));
}

// Bind the subtree to its own reference. Inheriting the main view would show the controller.
export function useAuthoringConversation({ workspaceId, SessionProvider, renderSlot, retainAuthoringSession }, draft) {
  const sessionId = draft?.authoringSessionId;
  const [target, setTarget] = React.useState(null);
  const failed = target?.sessionId === sessionId && target?.failed === true;
  React.useLayoutEffect(() => {
    if (failed) return;
    if (!sessionId) {
      setTarget(null);
      return;
    }
    let reference;
    try {
      reference = retainAuthoringSession(sessionId);
    } catch {
      setTarget({ sessionId, failed: true });
      return;
    }
    setTarget({ sessionId, reference });
    let active = true;
    void reference.ready.catch(() => {
      if (active) setTarget({ sessionId, failed: true });
    });
    return () => {
      active = false;
      reference.release();
    };
  }, [sessionId, retainAuthoringSession, failed]);

  if (!sessionId) return null;
  if (target?.sessionId !== sessionId) return loading();
  if (failed) return h('div', { className: 'pg-controller-placeholder', role: 'alert' },
    msg('无法加载出题对话。', 'Could not load the authoring chat.'),
    h('button', { type: 'button', className: 'pg-button', onClick: () => setTarget(null) }, msg('重试', 'Retry')));
  if (!SessionProvider) return unavailable();
  return h(SessionProvider, { key: sessionId, session: target.reference },
    renderSlot('playground.authoring.session', { expectedId: sessionId, workspaceId, draftId: draft.id }));
}

export function AuthoringSession({ sessionId, expectedId, workspaceId, draftId, useSession, useConversation, useProjection, renderSlot }) {
  usePluginLanguage();
  const session = useSession((value) => value);
  const conversation = useConversation((value) => value);
  const marker = useProjection('playgroundAuthoring');
  const controller = useProjection('playgroundController');
  const task = useProjection('playgroundTask');
  if (!expectedId || sessionId !== expectedId || !session || !conversation) return loading();
  if (session.openState === 'error' || controller || task?.task) return unavailable();
  if (!marker && session.openState === 'loading') return loading();
  if (marker?.sessionId !== expectedId || marker.workspaceId !== workspaceId || marker.draftId !== draftId) return unavailable();
  const startersEnabled = Boolean(session.blank && !session.running && !session.promptAttempted);
  return renderSlot('playground.authoring.content', { expectedId, startersEnabled });
}

const slots = { views: ({ renderSlot }) => renderSlot('conversation.session', { view: 'chat' }) };

export function AuthoringSessionContent({ sessionId, expectedId, startersEnabled = false, initializeDraft, renderFactorySlot }) {
  const language = usePluginLanguage();
  const suggestions = React.useMemo(() => authoringStarterSuggestions(), [language]);
  if (!expectedId || sessionId !== expectedId) return loading();
  return h(StarterScope, {
    sessionId,
    enabled: Boolean(startersEnabled),
    initializeDraft,
    suggestions,
    groupLabel: msg('出题起步语句', 'Task authoring starters'),
    staleMessage: msg('出题对话已切换。', 'The authoring chat changed.'),
  }, renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, { slots }));
}
