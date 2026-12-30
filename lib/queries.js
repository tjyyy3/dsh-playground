import { z } from 'zod';
import { CHALLENGE_ORIGINS, CHALLENGE_SORTS } from './api.js';
import { BOHR_PERIOD_SLUG, BOHR_PRODUCT_ID, COMPETITION_IDS, findCompetition, FUTURE_INDUSTRIES_ID, GROUP_KEY, GROUPED_COMPETITION_IDS,
  isOverviewCompetitionId, NUMBERED_PERIOD_SLUG, OVERVIEW_COMPETITION_ID, PKU_ID, PKU_UNIT_SLUG, SCIENTIFIC_FACILITIES_ID } from './competitions.js';
import { queryReleases } from './releases.js';
import { createHomeReader, HOME_SECTIONS } from './home.js';
import { validationInput } from './validation.js';
import { challengeIdSchema } from './controller/projection.js';
import { createTaskAgents } from './task-agent.js';
import { createSolutionPicker } from './solution-picker.js';
import { challengeWebBase } from './links.js';
import { cliDiagnosticVersion } from './cli.js';
import { readHostMinimum, sanitizeHostVersion } from './host/diagnostics.js';
import { isBrowserInvocation } from './host/peer.js';
import { safePackagePath } from './authoring-archive.js';
import { fixLimits } from './authoring-metadata.js';
import { fullyQualified } from './material-access.js';

const periodSlugs = {
  [BOHR_PRODUCT_ID]: BOHR_PERIOD_SLUG,
  [PKU_ID]: PKU_UNIT_SLUG,
  [SCIENTIFIC_FACILITIES_ID]: NUMBERED_PERIOD_SLUG,
  [FUTURE_INDUSTRIES_ID]: NUMBERED_PERIOD_SLUG,
};

const inputSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('auth') }),
  z.strictObject({ action: z.literal('cli_version') }),
  z.strictObject({ action: z.literal('diagnostics') }),
  z.strictObject({ action: z.literal('controller_codex_access') }),
  z.strictObject({ action: z.literal('home') }),
  z.strictObject({ action: z.literal('home_cache') }),
  z.strictObject({ action: z.literal('home_section'), section: z.enum(HOME_SECTIONS) }),
  z.strictObject({ action: z.literal('competition_notices') }),
  z.strictObject({ action: z.literal('atlas_schedules') }),
  z.strictObject({ action: z.literal('catalog'), search: z.string().max(500).optional(),
    // `competition` is one id of the built-in table (lib/competitions.js) or an auto-discovered
    // `overview:<id>` contest, and wins over `season`, which stays for the seasons the API lists but
    // the table does not hold. Any other id is rejected.
    competition: z.union([z.enum(COMPETITION_IDS), z.string().regex(OVERVIEW_COMPETITION_ID)]).optional(),
    // The catalog checks membership against the same period snapshot it uses to select challenges.
    period: z.string().min(1).max(40).optional(),
    // One official group key of the chosen period, checked like `period`, or of a competition the website
    // groups without periods.
    group: z.string().regex(GROUP_KEY).optional(),
    page_signature: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    refresh: z.boolean().optional(),
    season: z.string().max(200).optional(), per_page: z.number().int().min(1).max(100).optional(),
    // Catalog paging and filters, mapped to the list API's page, origin, disc and sort. `discipline` is one
    // exact discipline key. There is no status filter: the API ignores `status`, so 只看开放 filters loaded
    // cards in the Client.
    page: z.number().int().min(1).max(100000).optional(),
    origin: z.enum(CHALLENGE_ORIGINS).optional(),
    discipline: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(CHALLENGE_SORTS).optional(),
    includeMembership: z.literal(true).optional(),
    atlasPreview: z.literal(true).optional() }).superRefine((input, issues) => {
    if (input.includeMembership && input.competition === undefined) {
      issues.addIssue({ code: 'custom', path: ['includeMembership'], message: 'includeMembership needs a competition' });
    }
    if (input.atlasPreview && input.competition === undefined) {
      issues.addIssue({ code: 'custom', path: ['atlasPreview'], message: 'atlasPreview needs a competition' });
    }
    if (input.atlasPreview && (input.period !== undefined || input.group !== undefined)) {
      if (input.period !== undefined) {
        issues.addIssue({ code: 'custom', path: ['period'], message: 'atlasPreview_does_not_accept_period' });
      }
      if (input.group !== undefined) {
        issues.addIssue({ code: 'custom', path: ['group'], message: 'atlasPreview_does_not_accept_group' });
      }
      return;
    }
    if (input.group !== undefined && input.period === undefined && !GROUPED_COMPETITION_IDS.includes(input.competition)) {
      issues.addIssue({
        code: 'custom',
        path: ['group'],
        message: isOverviewCompetitionId(input.competition) ? 'competition_has_no_groups' : 'group needs a period',
      });
    }
    if (input.period === undefined) return;
    const competition = findCompetition(input.competition);
    if (!competition?.periods) {
      issues.addIssue({
        code: 'custom',
        path: ['period'],
        message: input.competition === undefined ? 'period needs a competition'
          : isOverviewCompetitionId(input.competition) ? 'competition_has_no_periods'
            : 'the chosen competition has no periods',
      });
    } else if (!periodSlugs[competition.id]?.test(input.period)) {
      issues.addIssue({ code: 'custom', path: ['period'], message: 'invalid competition period slug' });
    }
  }),
  // Read one submission by id; the workbench refreshes unscored submissions with it.
  z.strictObject({ action: z.literal('attempt'), attemptId: z.number().int().positive(),
    includeScoringDetails: z.literal(true).optional(), expectedAccountId: z.string().trim().min(1).optional(), sync: z.literal(false).optional(),
    baseUrl: z.string().min(1).optional(), challengeId: z.string().trim().min(1).max(200).optional() })
    .refine((value) => value.expectedAccountId === undefined || value.includeScoringDetails === true, {
      path: ['expectedAccountId'], message: 'expectedAccountId requires includeScoringDetails',
    }),
  // The current account's submissions, optionally scoped to one challenge.
  z.strictObject({ action: z.literal('my_attempts'), challengeId: z.string().trim().min(1).max(200).optional(),
    allChallenges: z.literal(true).optional(), expectedAccountId: z.string().min(1).optional(), baseUrl: z.string().min(1).optional(),
    includeAttemptEvidence: z.literal(true).optional(),
    limit: z.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(1000).optional() })
    .refine((value) => value.includeAttemptEvidence
      ? value.expectedAccountId && !value.cursor && (value.allChallenges ? !value.challengeId && value.baseUrl : Boolean(value.challengeId))
      : value.allChallenges ? !value.challengeId && !value.baseUrl : Boolean(value.challengeId)),
  // One account-history read for the catalog, with a count and latest record per challenge.
  z.strictObject({ action: z.literal('my_attempts_summary') }),
  z.strictObject({ action: z.literal('challenge_leaderboard'), challengeId: z.string().trim().min(1).max(200),
    baseUrl: z.string().min(1).optional(), refresh: z.boolean().optional() }),
  // One challenge's statement, resources and facts; the catalog's challenge detail drawer reads it.
  z.strictObject({ action: z.literal('challenge'), challengeId: z.string().trim().min(1).max(200),
    baseUrl: z.url().max(2048).optional() }),
  z.strictObject({ action: z.literal('releases'), check: z.boolean(), verifyPackage: z.literal(true).optional() }),
]);
// The password never crosses this call: the Client stores it in the DSH credential channel first.
const loginSchema = z.strictObject({ email: z.string().trim().min(1).max(320) });
const workspaceId = z.string().min(1).max(200);
const inspectControllerSchema = z.strictObject({ workspaceId, preferredSessionId: workspaceId.optional() });
const promoteControllerSchema = z.strictObject({ sessionId: workspaceId, workspaceId });
const controllerTasksSchema = z.strictObject({ sessionId: workspaceId, workspaceId, includeChallengeId: challengeIdSchema.optional() });
const controllerChallengeTasksSchema = z.strictObject({ sessionId: workspaceId, workspaceId, challengeId: challengeIdSchema,
  webBase: z.string().min(1).max(2000).optional() });
const codexChatInput = z.discriminatedUnion('action', [
  z.strictObject({ workspaceId, sessionId: workspaceId, action: z.literal('detect') }),
  z.strictObject({ workspaceId, sessionId: workspaceId, action: z.literal('list') }),
  z.strictObject({ workspaceId, sessionId: workspaceId, action: z.literal('summary'), threadId: z.uuid().optional() }),
  z.strictObject({ workspaceId, sessionId: workspaceId, action: z.literal('send'), message: z.string().max(8000).refine((text) => text.trim().length > 0),
    threadId: z.uuid().optional(), target: z.string().trim().min(1).optional(), expectedThreadId: z.uuid().optional() })
    .refine((value) => !(value.target && value.threadId) && (!value.expectedThreadId || value.target)),
]);
const openControllerSchema = z.strictObject({ workspaceId, createIfMissing: z.boolean(), createNew: z.boolean().optional(),
  expectedSessionId: workspaceId.nullable().optional(), preferredSessionId: workspaceId.optional(),
  deferWelcome: z.boolean().optional() });
const optimizationDimensionSchema = z.strictObject({
  label: z.string().trim().min(1).max(120),
  score: z.number().finite(),
  max: z.number().finite().positive().optional(),
});
const dispatchOptimizationSchema = z.strictObject({
  attemptId: z.number().int().positive(),
  score: z.number().finite(),
  scoreMax: z.number().finite().positive().optional(),
  sotaScore: z.number().finite().optional(),
  challengeTitle: z.string().trim().min(1).max(160).optional(),
  weakDimensions: z.array(optimizationDimensionSchema).max(3).optional(),
  zeroReason: z.string().trim().min(1).max(240).optional(),
  nonScoredSubtype: z.string().trim().min(1).max(120).optional(),
  unachievedMilestones: z.array(z.string().trim().min(1).max(180)).max(5).optional(),
  rubricHighlights: z.array(z.string().trim().min(1).max(240)).max(4).optional(),
  constraint: z.string().trim().min(1).max(400).optional(),
  language: z.enum(['zh', 'en']).optional(),
});
const dispatchChallengeSchema = z.strictObject({ workspaceId, sessionId: workspaceId,
  challengeId: z.string().trim().min(1).max(200), requestId: z.uuid(),
  initialize: z.boolean().optional(),
  notice: z.strictObject({ scope: z.string().min(1), key: z.string().min(1) }).optional(),
  optimization: dispatchOptimizationSchema.optional() });
const submissionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('request'), sessionId: workspaceId, challengeId: challengeIdSchema.optional(),
    outputs_path: z.string().optional(), bundle_path: z.string().optional(), trace_path: z.string().optional(),
    manifest_path: z.string().optional(), exactMaterials: z.literal(true).optional(),
    previewId: z.uuid().optional() }),
  z.strictObject({ action: z.literal('confirm_quota'), sessionId: workspaceId, challengeId: challengeIdSchema.optional(), requestId: z.uuid(),
    expectedMaterials: z.strictObject({
      outputs_path: z.string().min(1).max(32768).optional(), bundle_path: z.string().min(1).max(32768).optional(),
      trace_path: z.string().min(1).max(32768).optional(), manifest_path: z.string().min(1).max(32768).optional(),
    }).optional() }),
  z.strictObject({ action: z.literal('cancel'), sessionId: workspaceId, challengeId: challengeIdSchema.optional(), requestId: z.uuid() }),
  z.strictObject({ action: z.literal('status'), sessionId: workspaceId, challengeId: challengeIdSchema.optional() }),
  z.strictObject({ action: z.literal('preview'), sessionId: workspaceId, challengeId: challengeIdSchema.optional() }),
]);
const solutionScope = { workspaceId, baseUrl: z.string().trim().min(1).max(2000), challengeId: challengeIdSchema, preferredControllerId: workspaceId.optional() };
const solutionPickerSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...solutionScope, action: z.literal('list') }),
  z.strictObject({ ...solutionScope, action: z.literal('preflight'), sessionId: workspaceId, requestId: z.uuid() }),
  z.strictObject({ ...solutionScope, action: z.literal('submission'), sessionId: workspaceId,
    submission: z.discriminatedUnion('action', submissionSchema.options.map((schema) =>
      schema.extend({ sessionId: workspaceId.optional() }))) })
    .refine((input) => input.submission.sessionId === undefined || input.submission.sessionId === input.sessionId,
      { path: ['submission', 'sessionId'], message: 'submission must address the selected task' }),
]);
// Workbench task actions. The Host runs them because DSH refuses remote commands for subagent sessions.
const taskCommandSchema = z.strictObject({ sessionId: workspaceId,
  input: z.looseObject({ action: z.enum(['start', 'mode', 'results']) }) });

const authoringActions = new Set(['start', 'fixPreflight', 'prepare', 'preview', 'plan', 'confirm', 'cancelUpload', 'stopUpload', 'refreshDetails', 'uploadStatus']);
const authoringDraft = { workspaceId, draftId: z.uuid(), taskDir: z.string().max(32768) };
const chatField = z.string().regex(/\S/).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u);
const chatDraft = { workspaceId: chatField.max(200), draftId: authoringDraft.draftId };
const fixFinding = z.strictObject({
  severity: z.enum(['error', 'warning']), code: chatField.max(fixLimits.code),
  path: chatField.max(fixLimits.path).refine(safePackagePath).optional(),
  message: chatField.max(fixLimits.message), fix: chatField.max(fixLimits.fix),
});
const authoringSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), ...chatDraft }),
  z.strictObject({ action: z.literal('fixPreflight'), ...chatDraft,
    taskDir: chatField.max(32768).refine(fullyQualified), sessionId: chatField.max(200).optional(),
    findings: z.array(fixFinding).min(1).max(fixLimits.count), truncated: z.boolean().optional() }),
  z.strictObject({ action: z.enum(['prepare', 'preview']), ...authoringDraft, taskDir: authoringDraft.taskDir.min(1) }),
  z.strictObject({ action: z.literal('plan'), ...authoringDraft, visibility: z.literal('private'),
    operationId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    retryOperationId: z.string().regex(/^[a-f0-9]{64}$/).optional() })
    .refine((value) => !(value.operationId && value.retryOperationId), {
      path: ['retryOperationId'], message: 'operationId and retryOperationId are mutually exclusive',
    }),
  z.strictObject({ action: z.enum(['confirm', 'cancelUpload', 'stopUpload']), ...authoringDraft, confirmationId: z.uuid() }),
  z.strictObject({ action: z.literal('refreshDetails'), workspaceId, operationId: z.string().regex(/^[a-f0-9]{64}$/),
    attempt: z.number().int().positive() }),
  z.strictObject({ action: z.literal('uploadStatus'), workspaceId, draftId: z.uuid().optional() }),
]);

// Verify the RPC came from a live, interactive owner UI peer on both DSH 0.2.x
// (shared `connection.browserPeer`) and DSH 0.3.x (per-login owner `Peer` from `connection.createPeer`).
function browserInvocation(ctx) {
  return isBrowserInvocation(ctx);
}

// API normalizers use undefined for absent optional fields; the wire is JSON-only.
const wire = (value) => JSON.parse(JSON.stringify(value));

function invocation(method, typeSymbol, schema, description) {
  return {
    id: `dsh-playground#playgroundQueries/${method}`, service: 'playgroundQueries',
    namespace: 'playgroundQueries', method, invocation: { kind: 'direct' },
    parameters: [{ name: 'input', wire: 'input', source: 'json',
      codec: { mode: 'strict', typeSymbol: `dsh-playground#${typeSymbol}`, create: () => schema } }],
    cancellation: { parameter: 'signal' },
    result: { mode: 'strict', typeSymbol: `dsh-playground#${typeSymbol}Result`, create: () => z.json() },
    description,
  };
}

const codexAccessKey = 'allowControllerCodexChats';
const ordinaryPluginPath = /^(?:\/|\.{1,2}(?:[\\/]|$)|[A-Za-z]:[\\/])/;
// The child task hears only about a submission it already received. Other woken rounds get a notice that asks for no action.
function submissionNotice(input, result) {
  if (result.status === 'dispatched') {
    return `用户在 Playground 工作台${input.action === 'confirm_quota' ? '确认了提交' : '请求了提交'}，交接内容随后送达。`;
  }
  if (input.action !== 'cancel' || !result.handedOff) return undefined;
  return `用户在 Playground 工作台取消了交给你的这次提交请求。停止处理这次请求，不要再为它新建提交。已经取得的提交编号仍用 playground_task track 记录，结果不明时报告 unknown。${result.submission.message ?? ''}`;
}

/** Workbench calls that do not require a current conversation. */
export function registerWorkbenchQueries(ctx, workflow, controller, releaseQuery = queryReleases, installRelease, client,
  { authoring, cli, validation, allowControllerCodexChats = false, readCache = client?.readCache,
    resolveHostInfo,
    resolveControllerCodexConfig, resolvePluginConfig = resolveControllerCodexConfig ?? (() => ({ reason: 'editor_unavailable' })) } = {}) {
  const defaultHostMinimum = readHostMinimum();
  const readHome = createHomeReader(client, { readCache });
  const taskAgents = createTaskAgents(ctx);
  const solutionPicker = createSolutionPicker({ ctx, client, controller, workflow, taskAgents, submissionNotice });
  let blockedCodexAccess;

  function codexAccessTarget() {
    const target = resolvePluginConfig();
    if (target.reason) return target;
    const { editor, entry } = target;
    if (blockedCodexAccess?.entry === entry && blockedCodexAccess?.editor === editor) {
      return { reason: blockedCodexAccess.reason };
    }
    return target;
  }

  async function editPluginConfig(target, update, result) {
    const { editor, entry, reason } = target;
    if (reason) return { ok: false, reason };
    try {
      await editor.edit(entry, update);
      return { ok: true, ...result };
    } catch (error) {
      // System errors such as EPERM can clear before the next attempt.
      if (!error?.code && ordinaryPluginPath.test(entry.options?.name)) {
        return { ok: false, reason: 'editor_path_incompatible' };
      }
      return { ok: false, reason: 'save_failed' };
    }
  }

  const service = {
    [Symbol.for('cordis.tracker')]: { associate: 'playgroundQueries', property: 'ctx' },
    ctx,
    async query(input, signal) {
      if (input.action === 'home') return wire(await readHome.snapshot(signal));
      if (input.action === 'home_cache') return wire(await readHome.cached(signal));
      if (input.action === 'home_section') return wire(await readHome.section(input.section, signal));
      if (input.action === 'auth') return wire(await workflow.auth({ signal }));
      if (input.action === 'cli_version') {
        if (!browserInvocation(this.ctx)) return { status: 'failed' };
        return cli.checkVersion(signal, { includeObservation: true });
      }
      if (input.action === 'diagnostics') {
        if (!browserInvocation(this.ctx)) return { ok: false, error: 'user_action_required' };
        const [cliResult, authResult, hostResult] = await Promise.all([
          typeof cli?.checkVersion === 'function'
            ? cli.checkVersion(signal, { includeObservation: true }).catch((error) => {
              if (signal?.aborted) throw error;
              return { status: 'failed' };
            })
            : Promise.resolve({ status: 'not_found' }),
          typeof workflow?.auth === 'function'
            ? workflow.auth({ signal }).catch((error) => {
              if (signal?.aborted || error?.code === 'cancelled') throw error;
              return { authenticated: false, reason: 'unavailable' };
            })
            : Promise.resolve(undefined),
          Promise.resolve().then(() => resolveHostInfo?.()).catch(() => undefined),
        ]);
        const cliVersion = cliDiagnosticVersion(cliResult);
        const hostVersion = sanitizeHostVersion(hostResult?.hostVersion);
        const hostCompatible = typeof hostResult?.hostCompatible === 'boolean' ? hostResult.hostCompatible : null;
        const hostMinimum = typeof hostResult?.hostMinimum === 'string' && hostResult.hostMinimum.trim()
          ? hostResult.hostMinimum.trim() : defaultHostMinimum;
        return wire({
          ok: true,
          cliVersion,
          cliStatus: cliResult.status,
          hostVersion,
          hostCompatible,
          hostMinimum,
          ...(cliResult.observedAt !== undefined ? { cliObservedAt: cliResult.observedAt } : {}),
          ...(authResult?.credentialDrift ? { credentialDrift: authResult.credentialDrift } : {}),
          ...(authResult ? {
            auth: {
              authenticated: Boolean(authResult.authenticated),
              ...(authResult.reason ? { reason: authResult.reason } : {}),
              ...(authResult.tokenSource ? { tokenSource: authResult.tokenSource } : {}),
              ...(authResult.cliFileToken ? { cliFileToken: true,
                ...(/^~(?:[\\/]|$)/.test(String(authResult.cliFilePath || '').trim()) ? { cliFilePath: authResult.cliFilePath.trim() } : {}) } : {}),
              ...(authResult.envToken ? { envToken: true } : {}),
            },
          } : {}),
        });
      }
      if (input.action === 'controller_codex_access') {
        const { reason } = codexAccessTarget();
        return { enabled: allowControllerCodexChats, editable: !reason, ...(reason ? { reason } : {}) };
      }
      if (input.action === 'competition_notices') return wire(await workflow.competitionNotices({ signal }));
      if (input.action === 'atlas_schedules') return wire(await workflow.atlasSchedules({ signal }));
      if (input.action === 'attempt') return wire(await workflow.attempt(input.attemptId, { signal }, input));
      if (input.action === 'my_attempts') return wire(await workflow.myAttempts(input, { signal }));
      if (input.action === 'my_attempts_summary') return wire(await workflow.myAttemptsSummary({ signal }));
      if (input.action === 'challenge_leaderboard') return wire(await workflow.challengeLeaderboard(input, { signal }));
      if (input.action === 'challenge') {
        const base = client?.baseUrl;
        const changed = () => input.baseUrl !== undefined && (!base || client.baseUrl !== base
          || challengeWebBase(input.baseUrl) !== challengeWebBase(base));
        const unavailable = { ok: false, error: { code: 'scope_changed', message: '赛题平台已变化，请重新选择赛题。' } };
        if (changed()) return unavailable;
        const detail = await workflow.challenge(input.challengeId, { signal });
        return changed() ? unavailable : wire(detail);
      }
      if (input.action === 'releases') {
        if (input.check && !browserInvocation(this.ctx)) return { status: 'unavailable', error: 'user_action_required' };
        return wire(await releaseQuery(input, { signal }));
      }
      return wire(await workflow.catalog(input, { signal }));
    },
    async setControllerCodexAccess({ enabled }) {
      if (!browserInvocation(this.ctx)) return { ok: false, reason: 'user_action_required' };
      const target = codexAccessTarget();
      const result = await editPluginConfig(target, (current) => ({ ...current, [codexAccessKey]: enabled }), {});
      if (result.reason === 'editor_path_incompatible') {
        blockedCodexAccess = { editor: target.editor, entry: target.entry, reason: result.reason };
      }
      return result;
    },
    async setReleaseChannel({ channel }) {
      if (!browserInvocation(this.ctx)) return { ok: false, reason: 'user_action_required' };
      return editPluginConfig(resolvePluginConfig(), (current) => ({ ...current, releaseChannel: channel }), { channel });
    },
    async installRelease(input, signal) {
      if (!browserInvocation(this.ctx) || !installRelease) return { status: 'unavailable' };
      return installRelease(input, { signal });
    },
    async login(input, signal) {
      const result = await workflow.login(input.email, { signal });
      if (result.ok) authoring?.invalidateUploadConfirmations?.();
      return wire(result);
    },
    startAccountSwitch() {
      return browserInvocation(this.ctx) ? workflow.startAccountSwitch() : { ok: false };
    },
    async verifyAccount(input) {
      if (!browserInvocation(this.ctx)) return { authenticated: false, reason: 'unavailable' };
      const result = await workflow.verifyAccount(input.id);
      if (result.authenticated) authoring?.invalidateUploadConfirmations?.();
      return wire(result);
    },
    inspectController: (input, signal) => controller.inspect(input, signal),
    openController: (input, signal) => controller.open(input, signal),
    promoteController: (input, signal) => controller.promote(input, signal),
    controllerTasks: (input, signal) => controller.tasks(input, signal),
    controllerChallengeTasks: (input, signal) => controller.challengeTasks(input, signal),
    async codexChats(input, signal) {
      if (!browserInvocation(this.ctx)) return { kind: 'unavailable', code: 'user_action_required' };
      return wire(await controller.codexChats(input, signal));
    },
    dispatchChallenge: (input, signal) => controller.dispatch(input, signal),
    async solutionPicker(input, signal) {
      if (!browserInvocation(this.ctx)) return { ok: false, error: { code: 'user_action_required',
        message: '无法核实工作台用户操作，请在 DSH 工作台操作。' } };
      return wire(await solutionPicker.query(input, { peer: this.ctx.invocation.peer, signal, scope: this.ctx }));
    },
    async validation(input, signal) {
      if (!validation || !browserInvocation(this.ctx)) return { kind: 'blocked', code: 'user_action_required' };
      return wire(await validation.query(input, { peer: this.ctx.invocation.peer, signal }));
    },
    async submission(input, signal) {
      if (!browserInvocation(this.ctx)) return { ok: false, error: { code: 'user_action_required',
        message: '无法核实工作台用户操作，提交请求保持待处理。请在支持此功能的 DSH 工作台操作。' } };
      const done = await taskAgents.act(this.ctx, input.sessionId, signal, (agent) => workflow.requestSubmission(input, { agent, signal }),
        ['status', 'preview'].includes(input.action) ? undefined : (result) => submissionNotice(input, result),
        { wake: input.action !== 'preview' });
      if (!done) return { ok: false, error: { code: 'session_unavailable', message: '无法加载已有任务对话，未派发提交请求。' } };
      return wire(done.result);
    },
    async authoring(input, signal) {
      if (!browserInvocation(this.ctx) || !authoring || !this.ctx.invocation.peer.signal?.addEventListener) {
        return { status: 'unavailable', error: 'user_action_required' };
      }
      const operation = authoringActions.has(input.action) && authoring[input.action];
      if (typeof operation !== 'function') return { status: 'unavailable', error: 'user_action_required' };
      return wire(await operation(input, signal, this.ctx.invocation.peer.signal));
    },
    async taskCommand(input, signal) {
      if (!browserInvocation(this.ctx)) return { ok: false, error: { code: 'user_action_required', message: '无法确认工作台用户操作，未执行任务操作。请在 DSH Playground 工作台中重试。' } };
      const execute = async (agent) => (await this.ctx.commands.execute(agent, `/playground ${JSON.stringify(input.input)}`, [], signal))?.result?.text;
      const done = await taskAgents.act(this.ctx, input.sessionId, signal, execute);
      if (!done) return { ok: false, error: { code: 'session_unavailable', message: '无法加载已有任务对话，未执行任务操作。' } };
      return { ok: true, text: done.result };
    },
  };
  service.typertRemote = Object.freeze({ service, serviceKey: 'playgroundQueries', namespace: 'playgroundQueries' });
  ctx.provide('playgroundQueries', service);
  ctx.typert.register({
    package: 'dsh-playground', face: 'host', schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: [
      invocation('query', 'QueryInput', inputSchema, 'Read workbench information. Only the verified browser can check releases for its configured channel.'),
      invocation('setControllerCodexAccess', 'ControllerCodexAccessInput', z.strictObject({ enabled: z.boolean() }),
        'Save the controller’s access to external Codex chats from the authenticated browser workbench.'),
      invocation('setReleaseChannel', 'ReleaseChannelInput', z.strictObject({ channel: z.enum(['stable', 'beta']) }),
        'Save the update channel from the authenticated browser workbench. DSH reloads the plugin configuration.'),
      invocation('installRelease', 'InstallReleaseInput', z.strictObject({ version: z.string().max(256) }), 'Request a DSH-managed upgrade of Playground after the user clicks Update now. The host verifies the exact target.'),
      invocation('login', 'LoginInput', loginSchema, 'Log in through the installed Playground CLI with the password from the DSH credential store.'),
      invocation('startAccountSwitch', 'StartAccountSwitchInput', z.strictObject({}), 'Reserve a one-time DSH credential for a browser account check.'),
      invocation('verifyAccount', 'VerifyAccountInput', z.strictObject({ id: z.uuid() }), 'Collect the verified identity for a browser account check once.'),
      invocation('inspectController', 'InspectControllerInput', inspectControllerSchema, 'Find the registered workspace’s Playground controller conversation.'),
      invocation('promoteController', 'PromoteControllerInput', promoteControllerSchema, 'Promote the current conversation after explicit user action.'),
      invocation('controllerTasks', 'ControllerTasksInput', controllerTasksSchema, 'Read verified controller child tasks.'),
      invocation('controllerChallengeTasks', 'ControllerChallengeTasksInput', controllerChallengeTasksSchema, 'Read verified controller child tasks linked to one challenge.'),
      invocation('codexChats', 'CodexChatInput', codexChatInput, 'Discover local Codex conversations in this controller workspace. A verified browser action can send a follow-up to one exact thread.'),
      invocation('openController', 'OpenControllerInput', openControllerSchema, 'Open the workspace’s controller. Create or initialize it after an explicit confirmation.'),
      invocation('dispatchChallenge', 'DispatchChallengeInput', dispatchChallengeSchema, 'Hand one challenge to the selected workspace controller, completing confirmed initialization with the challenge prompt.'),
      invocation('solutionPicker', 'SolutionPickerInput', solutionPickerSchema,
        'List verified task solutions in one workspace, platform and challenge. An explicit browser action can request official validation or delegate the existing submission workflow for the selected task.'),
      invocation('validation', 'ValidationInput', validationInput, 'Read or update a score validation in the verified workbench. Confirming authorizes local validation, never submission.'),
      invocation('authoring', 'AuthoringInput', authoringSchema, 'Open a local authoring chat, request preflight fixes, prepare a Harbor package, or review and confirm an upload from the authenticated browser workbench.'),
      invocation('submission', 'SubmissionInput', submissionSchema, 'Dispatch one submission request to the existing task Agent. Quota confirmation requires the authenticated browser peer.'),
      invocation('taskCommand', 'TaskCommandInput', taskCommandSchema, 'Run one Playground task action in an existing task conversation from the authenticated browser workbench.'),
    ],
  });
}
