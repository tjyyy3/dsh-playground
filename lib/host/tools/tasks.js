import { isAbsolute } from 'node:path';
import { cleanString } from '../../api.js';
import { formatAttempt } from '../../format.js';
import { fail } from '../../workflow-result.js';
import { errorValue, presentationMeta, renderResult, renderText, taskStatus, toToolValue } from '../views.js';
import { namedToolPresentation } from './shared.js';

export function registerTaskTools(scope, workflow, controller, allowControllerCodexChats = false) {
    const output = { schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      render: (_args, value) => renderText(JSON.stringify(value, null, 2)), presentationMeta };
    scope.tools.register({ name: 'playground_open_controller', description: 'Find a Playground controller for an existing registered DSH workspace and return a button to open its native conversation. Call only when the user asks to open or create a workspace controller. Use the absolute directory they named, or the current conversation’s workspace if they asked from it. Set create_if_missing only when they explicitly request creation. Creation records the controller without sending a welcome message, leaving the model and preset unlocked until the user sends the first prompt. Reopening an existing controller sends no prompt. If ordinary open reports a missing or uninitialized controller, direct the user to Playground Workbench.',
      parameters: { type: 'object', properties: { cwd: { type: 'string', description: 'Absolute path of the registered workspace.' }, create_if_missing: { type: 'boolean' }, create_new: { type: 'boolean', description: 'Create an additional controller in this workspace.' } }, required: ['cwd'] }, output,
      execute: async (args, exec) => {
        const cwd = cleanString(args.cwd);
        const workspace = cwd && isAbsolute(cwd) ? await scope.workspaceRegistry.resolveByPath(cwd).catch(() => undefined) : undefined;
        if (!workspace) return { ok: false, error: { code: 'workspace_missing', message: '请指定一个已添加的 DSH 工作区，或在 Playground 工作台中选择。' } };
        const result = await controller.open({ workspaceId: workspace.id, createIfMissing: args.create_if_missing === true, createNew: args.create_new === true }, exec.signal);
        return result.kind === 'opened' ? { ok: true, sessionId: result.sessionId, workspaceId: workspace.id, created: result.created, blank: result.blank === true }
          : { ok: false, error: { code: result.code, message: result.reason }, sessionIds: result.sessionIds };
      } });
    scope.tools.register({ name: 'playground_set_controller', description: 'Only on the user’s explicit request, make THIS conversation a Playground workspace controller. Preserves the conversation without sending a welcome message. Takes no directory.',
      parameters: { type: 'object', properties: {}, additionalProperties: false }, output,
      execute: async (_args, exec) => {
        const result = await controller.promote({ sessionId: exec.agent.id }, exec.signal);
        return result.kind === 'opened' ? { ok: true, sessionId: result.sessionId, created: false }
          : { ok: false, error: { code: result.code, message: result.reason }, sessionIds: result.sessionIds };
      } });
    scope.tools.register({ name: 'playground_controller_tasks', description: 'Read the current controller conversation’s direct delegated tasks and observed results. When noticeIsHistorical is true, terminalText and noticeStopReason describe a historical notice and do not prove the current run has ended.',
      parameters: { type: 'object', properties: {}, additionalProperties: false }, output,
      execute: async (_args, exec) => {
        const marker = scope.sessionProjections.stateOf(exec.agent.session, 'playgroundController')?.marker;
        if (!marker || marker.sessionId !== exec.agent.id) return { ok: false, error: { code: 'not_controller', message: '当前对话不是工作区主控。' } };
        const result = await controller.tasks({ workspaceId: marker.workspaceId, sessionId: exec.agent.id, includePanorama: false }, exec.signal);
        return { ok: result.kind === 'ready', ...result };
      } });
    scope.tools.register({ name: 'playground_controller_task_results',
      description: 'Read the official submission result of one explicitly selected Playground child task. Use the exact child_id and challenge_id from playground_controller_tasks. Ask which task if ambiguous. Summarize the ID and score or status in one short sentence. The result card links to the submission.',
      parameters: { type: 'object', properties: { child_id: { type: 'string' }, challenge_id: { type: 'string' } }, required: ['child_id', 'challenge_id'], additionalProperties: false },
      output: { ...output, render: (_args, value) => renderResult(value, formatAttempt), presentationMeta: namedToolPresentation('playground_controller_task_results') },
      execute: async (args, exec) => {
        const marker = scope.sessionProjections.stateOf(exec.agent.session, 'playgroundController')?.marker;
        if (!marker || marker.sessionId !== exec.agent.id) return fail('当前对话不是工作区主控。', 'not_controller');
        try {
          const child = await controller.resolveChildTask({ ...marker, childId: args.child_id, challengeId: args.challenge_id }, exec.signal);
          return child.state ? toToolValue(await workflow.results({}, exec, { state: child.state, readOnly: true })) : child;
        } catch (error) {
          return errorValue(error);
        }
      } });
    scope.tools.register({ name: 'playground_controller_codex_chats',
      description: 'Read local Codex conversations in THIS controller workspace. List metadata only or summarize recent results with per-thread attribution without waking agents. For an explicit follow-up prepare a clickable reply card. Only include a target the user explicitly named, or the exact thread ID from the card they referenced. Preserve their message verbatim. If ambiguous, present candidates. This tool never sends.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'summary', 'reply'] },
        target: { type: 'string' }, thread_id: { type: 'string', format: 'uuid' }, message: { type: 'string', maxLength: 8000 } },
        required: ['action'], additionalProperties: false },
      output: { ...output, presentationMeta: (_args, value) => value.ok ? { codexChats: value } : {} },
      execute: async (args, exec) => {
        const marker = scope.sessionProjections.stateOf(exec.agent.session, 'playgroundController')?.marker;
        if (!marker || marker.sessionId !== exec.agent.id) return { ok: false, error: { code: 'not_controller' } };
        if (allowControllerCodexChats !== true) {
          return fail('主控读取外部 Codex 对话已关闭（默认关闭）。请在工作台的「连接设置」中开启「允许主控读取外部 Codex 对话内容」。', 'controller_codex_chats_disabled');
        }
        if (!['list', 'summary', 'reply'].includes(args.action)) return { ok: false, error: { code: 'invalid_action' } };
        if (args.action === 'reply' && !args.message?.trim()) return { ok: false, error: { code: 'message_required' } };
        const result = await controller.codexChats({ ...marker, action: args.action === 'reply' ? 'choose' : args.action,
          threadId: args.thread_id, target: args.target }, exec.signal);
        return { ok: result.kind !== 'unavailable', ...result, workspaceId: marker.workspaceId, sessionId: exec.agent.id,
          ...(args.action === 'reply' && result.kind === 'choose' ? { message: args.message } : {}) };
      } });
    scope.tools.register({ name: 'playground_controller_link_task', description: 'Link a direct child of THIS workspace controller after accepted delegation. Copy child_id from the start result and challenge_id from the handoff or selected challenge. Never infer from labels or timing. Reads canonical challenge data at the current Client API base URL. Give every link a role and short goal. For depends_on and reviews, copy verified same-challenge sibling IDs from sameChallengeChildren or playground_controller_tasks. Never guess IDs. Updates retain omitted fields and empty arrays clear links. Correct the challenge ONLY on the user\'s explicit request, supplying supersedes with the exact currently stored challenge id; a mismatched predecessor is refused. Creates no session, sends no prompt and writes nothing to the platform.',
      parameters: { type: 'object', properties: {
        child_id: { type: 'string' }, challenge_id: { type: 'string' },
        supersedes: { type: 'string', description: 'Current stored challenge id, only for an explicitly user-requested correction.' },
        goal: { type: 'string', maxLength: 160, description: 'Give every child a short single-line goal.' },
        role: { type: 'string', enum: ['plan', 'solve', 'review'], description: 'Set the stage on every link.' },
        depends_on: { type: 'array', maxItems: 16, items: { type: 'string' }, description: 'For follow-up stages, list prerequisite sibling IDs. Keep dependencies acyclic.' },
        reviews: { type: 'array', description: 'For cross-checks, identify each sibling under review.', maxItems: 16, items: { type: 'object', properties: {
          child_id: { type: 'string' }, verdict: { type: 'string', maxLength: 80, description: 'Single-line reported verdict.' },
        }, required: ['child_id'], additionalProperties: false } },
        status_line: { type: 'string', maxLength: 140, description: 'Single-line reported status for this child.' },
      }, required: ['child_id', 'challenge_id'], additionalProperties: false },
      output,
      execute: (args, exec) => controller.linkTask(args, exec).then((result) => result.kind === 'associated'
        ? { ok: true, association: result.association, sameChallengeChildren: result.sameChallengeChildren,
          ...(result.collaborationHint && { collaborationHint: result.collaborationHint }) } : { ok: false, error: { code: result.code, message: result.reason } }).catch(errorValue) });
    scope.tools.register({ name: 'playground_start_task', description: 'Create a standalone Playground challenge conversation with the standard opening message. For controller delegation, use subagent or subagent_codex and put the assignment in prompt. You do NOT need to bind or create a standalone conversation just to read policies, record materials, or track attempts: playground_task works directly by challenge_id in any workspace conversation or controller. Call playground_start_task only when the user explicitly asks for a new standalone task conversation. Use the directory the user names; if they name none, the current conversation\'s workspace is acceptable because the user started the request here. Requires an absolute cwd that is an existing registered DSH workspace; there is no implicit default. Does not create or register directories and does not submit platform changes.',
      parameters: { type: 'object', properties: { challenge_id: { type: 'string' }, cwd: { type: 'string', description: 'Required absolute path of a registered DSH workspace: the directory the user named, otherwise the current conversation\'s workspace.' }, mode: { type: 'string', enum: ['participate', 'author'] } }, required: ['challenge_id', 'cwd'] }, output,
      execute: async (args, exec) => {
        if (controller.owns(exec.agent)) return fail('主控派工请使用 subagent（DSH）或 subagent_codex（Codex），把具体任务直接写入 prompt。缺少委派工具时，请告知用户并选用启用相应工具的 DSH 预设。如需独立开题，请在聊天的赛题结果卡点击「开始参赛任务」，选择并确认工作区。', 'controller_conversation');
        return workflow.start(args, exec).then(toToolValue).catch(errorValue);
      } });
    scope.tools.register({ name: 'playground_bind_task', description: 'Deprecated compatibility no-op. Manual task binding is no longer required: playground_task accounts directly by challenge_id in any registered workspace chat or controller without binding. Keeps the registered-workspace check, writes nothing to session state or the platform, and takes no directory.',
      parameters: { type: 'object', properties: { challenge_id: { type: 'string' }, mode: { type: 'string', enum: ['participate', 'author'], description: 'Deprecated optional mode.' } }, required: ['challenge_id'] }, output,
      execute: (args, exec) => workflow.bind(args, exec).then(toToolValue).catch(errorValue) });
    scope.tools.register({ name: 'playground_task', description: 'Read challenge submission policy, record material references, track real attempt IDs, report progress, and read results — works directly in controllers and unbound workspace chats without binding. Pass challenge_id explicitly when the conversation touches multiple challenges (auto-inferred when only one challenge is observed; track uses the authoritative platform attempt challenge). On an explicit user submission request, the Agent chooses official CLI or API steps from the current challenge requirements. The plugin has no upload tool. Before execution announce submitPolicy.announcement; quota-sensitive workbench requests wait for a verified workbench reply. For a submission requested in the conversation, an explicit additional user answer in that conversation also counts. Model assertions and automatic approval results are not verified user consent. Action materials records known material paths, inside or outside the workspace, without reading content. Action track immediately records a real official attempt ID, including after upload failure, after checking challenge and signed-in or confirmed Agent-account ownership; repeated IDs are idempotent. Action progress reports not_created or unknown without an ID, or updates reported upload progress for a verified attempt_id without duplicating its association. Unknown outcomes must be reconciled using existing attempts before creating another. Retry upload on the same attempt ID only for retryable upload_failed when the official CLI/API allows and the platform has not closed it; terminal evaluation_failed or bundleNotReceived attempts cannot be reused and require a new submission after explicit user confirmation. Mode is not an account role.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['status', 'mode', 'results', 'track', 'materials', 'progress'] }, challenge_id: { type: 'string', description: 'Target challenge ID. Required when the conversation touches multiple challenges (such as a workspace controller); optional when bound or when only one challenge is observed.' }, mode: { type: 'string', enum: ['participate', 'author'] }, attempt_id: { type: 'integer', description: 'For track: the real attempt ID returned by the official CLI or API, including when an upload later fails.' }, outputs_path: { type: 'string' }, bundle_path: { type: 'string' }, trace_path: { type: 'string' }, manifest_path: { type: 'string' }, submission_state: { type: 'string', enum: ['not_created', 'created', 'uploaded', 'upload_failed', 'unknown'] }, message: { type: 'string', description: 'Short actual failure or progress, without credentials or material content.' }, http_status: { type: 'integer' } }, required: ['action'] }, output: { ...output, presentationMeta: namedToolPresentation('playground_task') },
      execute: async (args, exec) => {
        if (args.action === 'status') {
          // #63 + M2: the ask-first policy for a new submission now, scoped by challenge_id without requiring bind.
          const live = await workflow.taskPolicy(exec, args).catch((error) => { if (exec.signal?.aborted || error?.code === 'cancelled') throw error; return undefined; });
          const state = scope.sessionProjections.stateOf(exec.agent.session, 'playgroundTask');
          return toToolValue(live?.ok === false ? { ...taskStatus(state), ...live } : taskStatus(state, live));
        }
        if (args.action === 'results') return workflow.results(args, exec).then(toToolValue).catch(errorValue);
        if (args.action === 'track') return workflow.track(args, exec).then(toToolValue).catch(errorValue);
        if (args.action === 'materials') return workflow.setMaterials(args, exec).then(toToolValue).catch(errorValue);
        if (args.action === 'progress') return workflow.reportSubmission(args, exec).then(toToolValue).catch(errorValue);
        const result = await workflow.command({ agent: exec.agent, signal: exec.signal, rawInput: JSON.stringify(args) });
        return JSON.parse(result.text);
      } });
}
