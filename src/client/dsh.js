import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
import { PlaygroundIcon } from './shared/brand-icon.js';
import { followHostLocale, msg } from './shared/preferences.js';
import { queryFailure, safeMessage } from './shared/errors.js';
import { createDiagnostics } from './settings/diagnostics.js';
import { createReleaseChecks } from './settings/release-checks.js';
import { locales } from './shared/locale.js';
import { ControllerPanel, ControllerSession, ControllerSessionContent, TRAJECTORY_VIEW_ID } from './controller/index.js';
import { ControllerStarterDock, ControllerStarterPreview } from './controller/starters.js';
import { AuthoringSession, AuthoringSessionContent } from './authoring/session.js';
import { AuthoringStarterDock } from './authoring/starters.js';
import { PlaygroundWorkbench } from './workbench.js';
import { TaskStartOverlay } from './tasks/start.js';
import { PlaygroundToolCard } from './cards/tool.js';
import { ControllerWelcome, PlaygroundCommandCard } from './cards/command.js';

// uiWorkspace.archiveSession throws WorkspaceArchiveError carrying the host rpcError (read from the error, not
// its class: bundles do not share classes). `workspace/session-active` covers any running work in the
// conversation (turns, subagents, background jobs, schedules), not only a visible running turn. Errors without
// an rpcError, such as unarchiveSession's "workspace session unarchive failed: <code>: <message>", get only
// the generic message.
async function changeArchive(uiWorkspace, method, sessionId) {
  const verb = method === 'archiveSession' ? msg('归档', 'archive') : msg('取消归档', 'unarchive');
  if (typeof uiWorkspace?.[method] !== 'function') return { ok: false, message: msg(`当前 DSH 版本不支持${verb}对话。`, `This version of DSH cannot ${verb} conversations.`) };
  try {
    await uiWorkspace[method](sessionId);
    return { ok: true };
  } catch (failure) {
    const rpcError = failure?.rpcError;
    if (rpcError?.code === 'workspace/session-active') return { ok: false, message: msg('对话还有运行中的工作（回复、子代理、后台作业或定时任务），停止后再归档。', 'Stop active replies, subagents, background jobs, and scheduled tasks before archiving this conversation.') };
    const detail = typeof rpcError?.message === 'string' ? safeMessage(rpcError.message) : undefined;
    return { ok: false, message: detail ? msg(`${verb}未完成：${detail}。请重试。`, `Could not ${verb} this conversation: ${detail}. Please try again.`) : msg(`${verb}未完成，请重试。`, `Could not ${verb} this conversation. Please try again.`) };
  }
}

const plugin = {
  inject: ['slots', 'locale', 'remote', 'remote.commands', 'remote.credentials', 'connection', 'uiWorkspace', 'workspaces', 'layout', 'sessions', 'configForms'],
  apply(ctx) {
    ctx.effect(() => followHostLocale(ctx.locale));
    const taskRequest = createSnapshotStore(null);
    const panelInfo = ctx.layout?.panelInfo;
    const controllerTarget = createSnapshotStore(null);
    const controllerTaskChanges = createSnapshotStore(undefined);
    const submissionChanges = createSnapshotStore(new Map());
    const browser = globalThis.window;
    let credentialChanges = browser?.BroadcastChannel && new browser.BroadcastChannel('dsh-playground.credentials');
    ctx.effect(() => () => {
      const channel = credentialChanges;
      credentialChanges = undefined;
      channel?.close();
    });
    const controllerSelection = { workspaceId: '', sessionId: '' };
    const controllerDrafts = new Map();
    const appliedStarters = new WeakMap();
    function activeComposer(binding, sessionId, authoring = false) {
      if (!binding || binding.sessionId !== sessionId || ctx.sessions.binding(sessionId) !== binding) return false;
      const retained = ctx.sessions.list.getSnapshot().byId[sessionId]?.retainedBy;
      return retained?.mainView > 0 || authoring && retained?.playgroundAuthoring > 0;
    }
    ctx.effect(() => () => { for (const release of controllerDrafts.values()) release(); });
    function retainControllerDraft(sessionId) {
      if (!sessionId || controllerDrafts.has(sessionId) || !ctx.sessions?.retain) return;
      const binding = ctx.sessions.binding?.(sessionId);
      if (!binding || !ctx.sessions.list.getSnapshot().byId[sessionId]?.retainedBy.mainView) return;
      const resolver = ctx.get?.('conversation')?.input;
      const input = resolver?.for?.(binding.ctx);
      const hasAttachments = () => input.state.getSnapshot().attachmentIds.length > 0;
      const submissionPending = () => {
        // An attachment-only send clears the rail without changing the visible input phase.
        // An initialization request without a prompt checks admission without editing the draft.
        try { return resolver.requestDraftInitialization?.(binding, { whenDraftExists: 'keep' }) === 'blocked'; }
        catch { return false; }
      };
      if (!input || (!hasAttachments() && !submissionPending())) return;
      const ref = ctx.sessions.retain(sessionId, { source: 'playgroundControllerDraft' });
      let timer;
      const unsubscribe = input.state.subscribe(update);
      function update() {
        clearTimeout(timer);
        if (ctx.sessions.binding(sessionId) !== binding) { release(); return; }
        if (hasAttachments()) return;
        // A successful attachment-only send can settle without another input snapshot.
        if (submissionPending()) timer = setTimeout(update, 250);
        else release();
      }
      function release() {
        if (controllerDrafts.get(sessionId) !== release) return;
        controllerDrafts.delete(sessionId);
        clearTimeout(timer);
        unsubscribe();
        ref.release();
      }
      controllerDrafts.set(sessionId, release);
      void ref.ready.catch(release);
      update();
    }
    const developerTools = ctx.configForms?.developerTools?.enabled;
    const controllerTrajectory = {
      getSnapshot: () => developerTools?.getSnapshot() === true
        && ctx.slots.entries('conversation.view').some(({ options }) => options.id === TRAJECTORY_VIEW_ID),
      subscribe(listener) {
        const disposeDeveloperTools = developerTools?.subscribe(listener);
        const disposeView = ctx.slots.subscribe('conversation.view', listener);
        return () => { disposeDeveloperTools?.(); disposeView(); };
      },
    };
    const requestHost = async (method, input, signal) => {
      const result = await ctx.connection.rpc.call('/api', `playgroundQueries/${method}`, { args: { input } }, signal)
        .catch(() => ({ ok: false, error: { code: 'transport' } }));
      if (result.ok) return result.value;
      throw new Error(queryFailure(result.error));
    };
    const query = (input, signal) => requestHost('query', input, signal);
    const tokenInput = (value) => {
      const token = typeof value === 'string' ? value.trim() : '';
      if (!token) throw new Error(msg('请先粘贴 API 令牌。', 'Paste an API token first.'));
      if (/\s/.test(token)) throw new Error(msg('令牌中不能有空格或换行，请从网站重新复制。', 'Copy the token again without spaces or line breaks.'));
      return token;
    };
    const storeToken = async (name, token) => {
      try { await ctx.remote.credentials.set(name, token); }
      catch { throw new Error(msg('无法把令牌保存到 DSH 凭据存储，请重试。', 'Could not save the token in DSH. Please try again.')); }
    };
    const releaseChecks = createReleaseChecks(query, () => globalThis.window?.localStorage);
    ctx.effect(() => () => releaseChecks.cancel());
    const actions = {
      controllerSelection, controllerTaskChanges, retainControllerDraft, credentialChanges,
      diagnostics: createDiagnostics(),
      authoringMemory: { workspaceId: '', workspaces: new Map() },
      retainAuthoringSession: (sessionId) => ctx.sessions.retain(sessionId, { source: 'playgroundAuthoring' }),
      pickAuthorDirectory: () => ctx.uiWorkspace.pickDirectory(),
      authoring: (input, signal) => requestHost('authoring', input, signal),
      noticeMemory: { state: createSnapshotStore(null) },
      clearControllerTarget: (target) => { if (controllerTarget.getSnapshot() === target) controllerTarget.set(null); },
      requestTask: (request) => taskRequest.set(request),
      closeTaskStart: () => taskRequest.set(null),
      addTaskWorkspace: async () => {
        const path = await ctx.uiWorkspace.pickDirectory();
        return path ? ctx.workspaces.create({ path }) : null;
      },
      openTask: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
      openControllerChat: (sessionId, workspaceId) => {
        if (sessionId !== controllerSelection.sessionId) retainControllerDraft(controllerSelection.sessionId);
        if (workspaceId) {
          controllerSelection.workspaceId = workspaceId;
          controllerSelection.sessionId = sessionId;
        }
        if (workspaceId !== undefined) controllerTarget.set({ workspaceId, sessionId });
        const opened = ctx.uiWorkspace.openSession(sessionId);
        ctx.layout.selectPanel('playground');
        return opened;
      },
      promoteController: (input) => requestHost('promoteController', input),
      codexChats: (input, signal) => requestHost('codexChats', input, signal),
      controllerTasks: (input, signal) => requestHost('controllerTasks', input, signal),
      controllerChallengeTasks: (input, signal) => requestHost('controllerChallengeTasks', input, signal),
      dispatchChallenge: (input, signal) => requestHost('dispatchChallenge', input, signal),
      validation: (input, signal) => requestHost('validation', input, signal),
      solutionPicker: (input, signal) => requestHost('solutionPicker', input, signal),
      inspectController: (input, signal) => requestHost('inspectController', input, signal),
      openController: (input) => requestHost('openController', input),
      // DSH's own archive, the one its sidebar uses. Running work is refused by the host, never stopped
      // from here. Both resolve to { ok } and report failures as a short message instead of throwing.
      archiveTask: (sessionId) => changeArchive(ctx.uiWorkspace, 'archiveSession', sessionId),
      unarchiveTask: (sessionId) => changeArchive(ctx.uiWorkspace, 'unarchiveSession', sessionId),
      openChat: () => ctx.layout.selectPanel(null),
      openWorkbench: async (sessionId) => {
        await ctx.uiWorkspace.openSession(sessionId);
        ctx.layout.selectPanel('playground');
      },
      refreshProjections: (sessionId) => ctx.sessions.refreshProjections(sessionId),
      submissionChanges,
      query, releaseChecks,
      setControllerCodexAccess: (enabled, signal) => requestHost('setControllerCodexAccess', { enabled }, signal),
      setReleaseChannel: (channel, signal) => requestHost('setReleaseChannel', { channel }, signal),
      installRelease: version => requestHost('installRelease', { version }),
      submission: (input) => requestHost('submission', input),
      run: async (sessionId, input) => {
        const result = await requestHost('taskCommand', { sessionId, input });
        if (result.ok === false) throw new Error(result.error.message);
        const text = result.text;
        if (!text?.startsWith('{')) throw new Error(text || msg('Playground 未返回操作结果。', 'Playground returned no result.'));
        return JSON.parse(text);
      },
      // Session-free: the password goes to the DSH credential store, never into the call or a conversation.
      // It is only needed for this one CLI login, so it is removed from the store afterwards, whatever the outcome.
      login: async (email, password) => {
        try {
          await ctx.remote.credentials.set('PLAYGROUND_PASSWORD', password);
          const result = await ctx.connection.rpc.call('/api', 'playgroundQueries/login', { args: { input: { email } } })
            .catch(() => ({ ok: false, error: { code: 'transport' } }));
          if (!result.ok) throw new Error(queryFailure(result.error));
          if (result.value?.ok !== false || result.value.error?.code === 'identity_unavailable') credentialChanges?.postMessage(null);
          if (result.value?.ok === false) throw new Error(safeMessage(result.value.error?.message) || msg('Playground 登录失败，请重试。', 'Playground sign-in failed. Please try again.'));
          return result.value;
        } finally {
          await Promise.resolve().then(() => ctx.remote.credentials.unset?.('PLAYGROUND_PASSWORD')).catch(() => {});
        }
      },
      // The API token goes only to the DSH credential store, never into an RPC, a command or a conversation.
      // The Host reads it from there per operation, for its own requests and for the CLI it starts.
      saveToken: async (value) => {
        await storeToken('PLAYGROUND_TOKEN', tokenInput(value));
        credentialChanges?.postMessage(null);
      },
      previewToken: async (value) => {
        const token = tokenInput(value);
        const ticket = await requestHost('startAccountSwitch', {});
        if (!ticket?.ok || !/^PLAYGROUND_SWITCH_[A-F0-9]{8}_[A-F0-9]{32}$/.test(ticket.credential)
          || !/^[a-f0-9-]{36}$/.test(ticket.proof)) {
          throw new Error(msg('DSH 暂时无法验证新账号。请重新检测后重试。', 'DSH could not start account verification. Select Check again and retry.'));
        }
        await storeToken(ticket.credential, `${ticket.proof}:${token}`);
        const result = await requestHost('verifyAccount', { id: ticket.id });
        if (result?.reason === 'cleanup_failed') {
          throw new Error(msg('DSH 未能清除临时凭据。请重启 DSH 完成清理后重试。', 'DSH could not clear the temporary credential. Restart DSH to finish cleanup and retry.'));
        }
        return result;
      },
      // Clears only the DSH copy; the CLI credentials file is never modified.
      clearToken: async () => {
        try { await ctx.remote.credentials.unset('PLAYGROUND_TOKEN'); }
        catch { throw new Error(msg('无法清除 DSH 凭据存储中的令牌，请重试。', 'Could not remove the token from DSH. Please try again.')); }
        credentialChanges?.postMessage(null);
      },
    };
    ctx.effect(() => {
      const { list } = ctx.sessions;
      const refresh = () => controllerTaskChanges.set(list.getSnapshot());
      const dispose = list.subscribe(refresh);
      refresh();
      return dispose;
    });
    ctx.effect(() => ctx.locale.register('playground', Object.fromEntries(
      Object.entries(locales).map(([language, messages]) => [language, Object.fromEntries(
        Object.entries(messages).flatMap(([key, value]) => typeof value === 'string'
          ? [[key, value]]
          : Object.entries(value).map(([childKey, text]) => [`${key}.${childKey}`, text])),
      )]),
    )));
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: 'playground', locale: 'playground',
      inject: () => ({ ...actions, hooks: { controllerTarget, ...(panelInfo && { panelInfo }) } }),
      children: {
        'playground.controller.session': { kind: 'single', scope: 'session-maybe' },
        'playground.authoring.session': { kind: 'single', scope: 'session-maybe' },
        'playground.library': { kind: 'single', scope: 'root' },
      },
    }, ControllerPanel));
    ctx.slots.inject('playground.library', () => ctx.slots.register({ name: 'playground.library', locale: 'playground', inject: () => actions }, PlaygroundWorkbench));
    ctx.slots.inject('playground.controller.session', () => ctx.slots.register({
      name: 'playground.controller.session', children: { 'playground.controller.content': { kind: 'single', scope: 'session' } },
    }, ControllerSession));
    ctx.slots.inject('playground.authoring.session', () => ctx.slots.register({
      name: 'playground.authoring.session', children: { 'playground.authoring.content': { kind: 'single', scope: 'session' } },
    }, AuthoringSession));
    function conversationStore() {
      // Its owner has registered the shared Session store by the time it declares conversation.view.
      const store = ctx.slots.entries('conversation.session').find((entry) => entry.children?.['conversation.view'])?.store;
      return typeof store === 'object' ? store : undefined;
    }
    ctx.slots.inject('conversation.view', () => ctx.slots.inject('playground.authoring.content', () =>
      ctx.slots.register({ name: 'playground.authoring.content', store: conversationStore() }, AuthoringSessionContent)));
    ctx.slots.inject('conversation.view', () => ctx.slots.inject('playground.controller.content', () => {
      return ctx.slots.register({ name: 'playground.controller.content', store: conversationStore(),
        inject: (sessionId) => {
          const binding = ctx.sessions?.binding?.(sessionId);
          return {
            hooks: { controllerTrajectory },
            initializeDraft(expectedId, prompt) {
              if (expectedId !== sessionId || controllerSelection.sessionId !== sessionId || !activeComposer(binding, sessionId)) return 'stale';
              const input = ctx.get?.('conversation')?.input;
              if (typeof input?.requestDraftInitialization !== 'function') return 'blocked';
              try {
                const composer = input.for?.(binding.ctx);
                const before = composer?.state?.getSnapshot?.();
                const starter = appliedStarters.get(binding);
                const currentStarter = starter && (before?.phase === 'plain' || before?.phase === 'claimed')
                  && before.draft === starter.text && before.draftRev === starter.draftRev ? starter : null;
                const repeated = currentStarter?.prompt === prompt;
                const replaceStarter = before?.phase === 'plain' && currentStarter?.onlyPreset;
                const hasText = before && (before.draft !== '' || before.occurrences.length > 0);
                const whenDraftExists = replaceStarter ? 'replace'
                  : hasText || before?.attachmentIds.length > 0 ? 'append' : 'keep';
                const result = repeated ? 'applied' : input.requestDraftInitialization(binding, { prompt, whenDraftExists });
                if (result !== 'applied') return result;

                const appended = whenDraftExists === 'append' && hasText;
                const after = composer?.state?.getSnapshot?.();
                if (!repeated) {
                  if (after?.phase === 'plain' || after?.phase === 'claimed') {
                    appliedStarters.set(binding, { prompt, text: after.draft, draftRev: after.draftRev,
                      onlyPreset: after.phase === 'plain' && !appended && after.draft === prompt && after.occurrences.length === 0 });
                  } else {
                    appliedStarters.delete(binding);
                  }
                }
                // Focus is best effort after the draft has already been applied.
                try { composer?.focus?.(); } catch {}
                if (repeated) return currentStarter.onlyPreset ? 'unchanged' : 'unchanged-with-copy';
                if (replaceStarter) return 'replaced';
                return appended ? 'appended' : 'applied';
              } catch {
                return 'blocked';
              }
            },
          };
        } }, ControllerSessionContent);
    }));
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock', id: 'playground.controller.starters',
    }, ControllerStarterDock));
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock', id: 'playground.authoring.starters',
      inject: (sessionId) => {
        const binding = ctx.sessions.binding?.(sessionId);
        return {
          initializeDraft(expectedId, prompt) {
            if (expectedId !== sessionId || !activeComposer(binding, sessionId, true)) return 'stale';
            const input = ctx.get?.('conversation')?.input;
            try {
              const result = input?.requestDraftInitialization?.(binding, { prompt, whenDraftExists: 'append' });
              if (result === 'applied') {
                try { input.for?.(binding.ctx)?.focus?.(); } catch { /* The draft was applied. */ }
              }
              return result;
            } catch { return 'blocked'; }
          },
        };
      },
    }, AuthoringStarterDock));
    ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
      name: 'conversation.input.overlay', id: 'playground.controller.starter-preview',
    }, ControllerStarterPreview));
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: 'playground', order: 20, label: () => 'Playground', locale: 'playground',
    }, PlaygroundIcon));
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'playground.task-start', inject: () => ({ ...actions, hooks: { taskRequest } }),
    }, TaskStartOverlay));
    ctx.slots.inject('tool.call.toolview', function* () {
      for (const toolName of Object.keys(locales.en.tools)) {
        yield ctx.slots.register({ name: 'tool.call.toolview', key: toolName, locale: 'playground', inject: () => actions }, PlaygroundToolCard);
      }
    });
    ctx.slots.inject('conversation.chat.commandview', function* () {
      for (const key of ['playground', 'playground-confirm', 'playground-auth-login']) {
        yield ctx.slots.register({ name: 'conversation.chat.commandview', key, inject: () => actions }, PlaygroundCommandCard);
      }
      yield ctx.slots.register({ name: 'conversation.chat.commandview', key: 'playground-controller' }, ControllerWelcome);
    });
  },
};

export { plugin };

