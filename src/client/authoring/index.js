import * as React from 'react';
import { preflightFixPayload, validPreflightMetadata } from '../../../lib/authoring-metadata.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';
import { useChatSwitcher } from '../controller/switcher.js';
import { authoringChats, useAuthoringConversation } from './session.js';
import { UploadPanel } from './upload.js';
import { authoringCss } from './styles.js';

const RAIL_WIDTH_STORAGE_KEY = 'playground.authoring.railWidth.v1';
const RAIL_WIDTH_DEFAULT = 380;
const RAIL_WIDTH_MIN = 300;
const RAIL_WIDTH_MAX = 580;

const emptyDrafts = () => ({ items: [], selected: null });
const labels = () => [msg('元数据', 'Metadata'), msg('文件预检', 'File preflight'), msg('打包预览', 'Package preview')];
const workflowSteps = () => [
  msg('选目录并预检', 'Pick & preflight'),
  msg('核对元数据与修复', 'Review & fix'),
  msg('打包预览与上传', 'Package & upload'),
];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readRailWidth() {
  try {
    const raw = globalThis.window?.localStorage?.getItem(RAIL_WIDTH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const saved = parsed != null && parsed !== '' ? Number(parsed) : NaN;
    return Number.isFinite(saved) ? clamp(saved, RAIL_WIDTH_MIN, RAIL_WIDTH_MAX) : RAIL_WIDTH_DEFAULT;
  } catch {
    return RAIL_WIDTH_DEFAULT;
  }
}

function writeRailWidth(value) {
  try {
    globalThis.window?.localStorage?.setItem(RAIL_WIDTH_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore restricted storage or quota errors.
  }
}

function dirBasename(directory) {
  if (!directory || typeof directory !== 'string') return '';
  const trimmed = directory.replace(/[\\/]+$/, '');
  if (!trimmed) return directory;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || trimmed;
}

function message(error) {
  return {
    workspace_missing: msg('所选工作区已移除，请重新选择。', 'Choose a registered workspace.'),
    directory_outside_workspace: msg('请选择所选工作区内的题目目录。', 'Choose a task directory inside the selected workspace.'),
    directory_missing: msg('无法打开题目目录，请重新选择。', 'Choose an accessible task directory.'),
    unsafe_source: msg('题目目录包含符号链接、特殊文件或非法路径。', 'The task directory contains a symlink, special file or invalid path.'),
    unsafe_storage: msg('Host 私有准备目录不可用。', 'The Host’s private preparation directory is unavailable.'),
    source_changed: msg('复制期间源目录有变化，请重试。', 'The source directory changed during copying. Try again.'),
    cli_not_found: msg('找不到 Playground CLI，请安装或检查工作台中的 CLI 路径。', 'Playground CLI was not found. Install it or check the workbench CLI path.'),
    cli_launch_failed: msg('无法启动 Playground CLI，请检查工作台中的 CLI 路径和权限。', 'Could not start Playground CLI. Check the workbench CLI path and permissions.'),
    cli_response: msg('预检响应格式无效。请检查 Playground CLI 版本后重试。', 'The preflight response is invalid. Check your Playground CLI version and try again.'),
    package_mismatch: msg('打包产物与封存快照不一致，请重新准备。', 'The package differs from the sealed snapshot. Prepare it again.'),
    prepare_again: msg('打包预览已失效，请重新准备。', 'The package preview expired. Prepare it again.'),
    user_action_required: msg('请在 DSH 工作台内重试。', 'Try again in the DSH workbench.'),
    superseded: msg('此准备已被更新的操作替代。', 'A newer preparation replaced this request.'),
    picker_failed: msg('无法打开目录选择器，请重试。', 'Could not open the directory picker. Try again.'),
    invalid_target: msg('请在工作区内选择路径简短且不含敏感信息的题目目录。', 'Choose a short task path in the workspace without sensitive information.'),
    chat_create_failed: msg('无法创建出题对话，请重试。', 'Could not create the authoring chat. Try again.'),
    chat_attach_failed: msg('出题对话未能关联到所选工作区。', 'Could not attach the authoring chat to this workspace.'),
    chat_init_failed: msg('DSH 无法保存出题对话标记，请检查 DSH 版本。', 'DSH could not save the authoring chat marker. Check your DSH version.'),
    chat_mismatch: msg('无法核实此草稿的出题对话，未发送修复请求。', 'Could not verify this draft’s authoring chat. No fix request was sent.'),
    prompt_unconfirmed: msg('无法确认修复请求是否送达，请先查看出题对话再重试。', 'Delivery is uncertain. Check the authoring chat before retrying.'),
  }[error] || msg('准备未完成。请确认已安装支持本地出题的 Playground CLI，再试一次。',
    'Preparation failed. Check that your Playground CLI supports local task authoring and try again.');
}

function button(label, onClick, disabled, extra = {}) {
  return h('button', { type: 'button', className: 'pg-button', onClick, disabled, ...extra }, label);
}

function Preflight({ report, state, prepare, enabled, fix, fixing }) {
  const { summary, findings } = report || {};
  return h('section', { className: 'pg-author-card', 'aria-label': labels()[1] },
    h('header', null, h('h2', null, labels()[1]),
      summary ? h('span', { className: 'pg-author-mono' },
        msg(`${summary.errors} 错误 · ${summary.warnings} 警告`, `${summary.errors} errors · ${summary.warnings} warnings`)) : null,
      report || state === 'busy' ? button(msg('重新预检', 'Run preflight again'), prepare, !enabled) : null,
      findings?.length ? button(fixing ? msg('正在请求修复…', 'Requesting fixes…') : msg('让 AI 修复预检问题', 'Ask AI to fix findings'),
        fix, !enabled || Boolean(state), { className: 'pg-button pg-primary' }) : null),
    state === 'busy' ? h('p', { className: 'pg-author-note', role: 'status' }, msg('正在创建快照并预检…', 'Capturing the snapshot and running preflight…'))
      : !report ? h('p', { className: 'pg-author-note' }, msg('选择题目目录后运行预检。', 'Choose a task directory and run preflight.'))
      : findings.length === 0 ? h('p', { className: 'pg-author-note' }, msg('预检通过。', 'Preflight passed.'))
      : h('ul', { className: 'pg-author-findings' }, findings.map((finding, index) =>
        h('li', { key: `${finding.code}:${finding.path}:${index}` },
          h('span', { className: 'pg-author-severity', 'data-severity': finding.severity },
            finding.severity === 'error' ? msg('错误', 'Error') : msg('警告', 'Warning')),
          h('div', { className: 'pg-author-finding-copy' }, h('span', null, finding.message),
            h('small', null, finding.fix)),
          h('code', { title: finding.code }, finding.path || finding.code)))));
}

function Preview({ result, prepare, enabled }) {
  const archive = result?.archive;
  return h('section', { className: 'pg-author-card pg-author-preview', 'aria-label': labels()[2] },
    h('header', null, h('h2', null, labels()[2]),
      archive ? h('span', { className: 'pg-author-mono' }, `ZIP · ${archive.sizeBytes.toLocaleString()} B`) : null,
      archive ? button(msg('重新打包', 'Package again'), prepare, !enabled) : null),
    archive ? h(React.Fragment, null,
      h('dl', { className: 'pg-author-counts' }, [
        [msg('Agent 可见', 'Agent-visible'), archive.counts.agent],
        [msg('运行时', 'Runtime'), archive.counts.runtime],
        [msg('隐藏评测', 'Hidden grading'), archive.counts.hidden],
        ...(archive.counts.unknown ? [[msg('未分类', 'Unclassified'), archive.counts.unknown]] : []),
      ].map(([label, count]) => h('div', { key: label }, h('dt', null, label), h('dd', null, count)))),
      h('details', { className: 'pg-author-tech-details' },
        h('summary', null, msg('技术详情（快照与校验和）', 'Technical details (snapshot & checksum)')),
        h('dl', { className: 'pg-author-facts' },
          h('dt', null, msg('快照来源', 'Snapshot source')), h('dd', null, h('code', null, result.source)),
          h('dt', null, msg('快照时间', 'Snapshot time')), h('dd', null, h('time', { dateTime: result.snapshotAt }, new Date(result.snapshotAt).toLocaleString())),
          h('dt', null, 'SHA-256'), h('dd', null, h('code', { title: archive.sha256 }, `${archive.sha256.slice(0, 12)}…${archive.sha256.slice(-4)}`)))))
      : h('p', { className: 'pg-author-note' }, msg('预检通过后生成打包预览。', 'A package preview appears after preflight passes.')));
}

function AuthoringSwitcher({ chats, activeId, busy, onSelect, onCreate }) {
  usePluginLanguage();
  const items = chats.filter((item) => !item.blank || item.sessionId === activeId).map((item, index) => ({
    ...item,
    label: item.blank ? msg('未命名出题对话', 'Untitled authoring chat')
      : item.title || msg(`出题对话 #${index + 1}`, `Authoring chat #${index + 1}`),
  }));
  const active = items.find((item) => item.sessionId === activeId);
  const triggerText = active?.label || msg('出题对话', 'Authoring chats');
  return useChatSwitcher({
    items, activeId, activeIsDraft: active?.blank, activeRunning: active?.running, triggerText, busy, onSelect, onCreate,
    triggerLabel: msg(`切换或新建出题对话（当前：${triggerText}）`, `Switch or create authoring chat (active: ${triggerText})`),
    menuLabel: msg('工作区出题对话列表', 'Workspace authoring chats'),
    groupLabel: msg('已有出题对话', 'Existing authoring chats'),
    createLabel: msg('新建出题对话', 'New authoring chat'),
  });
}

export function AuthoringPanel(props) {
  usePluginLanguage();
  const { workspaceId, memory, authoring, pickAuthorDirectory, accountVerified, uploadAccount, accountIdentityMissing, authStatus } = props;
  const lastVerifiedAccountRef = React.useRef(null);
  if (accountVerified && uploadAccount) {
    lastVerifiedAccountRef.current = uploadAccount;
  } else if (authStatus === 'unauthenticated' || accountIdentityMissing
    || (authStatus !== 'checking' && authStatus !== 'unavailable' && !uploadAccount)) {
    lastVerifiedAccountRef.current = null;
  }
  const transientAuth = authStatus === 'checking' || authStatus === 'unavailable';
  const effectiveUploadAccount = uploadAccount ?? (transientAuth ? lastVerifiedAccountRef.current : undefined);
  const scope = useRequestScope([workspaceId]);
  const panel = React.useRef(null);
  const railId = React.useId();
  const [narrow, setNarrow] = React.useState(() => window.matchMedia?.('(max-width: 800px)').matches ?? false);
  const [inspector, setInspector] = React.useState(null);
  const showInspector = inspector ?? !narrow;
  const [railWidth, setRailWidth] = React.useState(readRailWidth);
  const railWidthRef = React.useRef(railWidth);
  railWidthRef.current = railWidth;
  const [resizingRail, setResizingRail] = React.useState(false);
  const resizeRailRef = React.useRef({ dragging: false, startX: 0, startW: RAIL_WIDTH_DEFAULT });

  const maxRailWidth = React.useCallback(() => {
    const hostW = panel.current?.getBoundingClientRect?.().width;
    if (!hostW) return RAIL_WIDTH_MAX;
    return clamp(Math.floor(hostW * 0.56), RAIL_WIDTH_MIN, RAIL_WIDTH_MAX);
  }, []);

  const commitRailWidth = React.useCallback((nextWidth) => {
    const clamped = Math.round(clamp(nextWidth, RAIL_WIDTH_MIN, maxRailWidth()));
    railWidthRef.current = clamped;
    setRailWidth(clamped);
    writeRailWidth(clamped);
  }, [maxRailWidth]);

  React.useLayoutEffect(() => {
    if (!panel.current || !globalThis.ResizeObserver) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 800));
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const resetRailDrag = () => {
      resizeRailRef.current.dragging = false;
      setResizingRail(false);
    };
    const host = panel.current;
    const win = host?.ownerDocument?.defaultView ?? globalThis.window;
    if (typeof win?.addEventListener !== 'function') {
      resetRailDrag();
      return undefined;
    }
    const onMove = (event) => {
      if (!resizeRailRef.current.dragging) return;
      const delta = resizeRailRef.current.startX - event.clientX;
      const next = Math.round(clamp(resizeRailRef.current.startW + delta, RAIL_WIDTH_MIN, maxRailWidth()));
      railWidthRef.current = next;
      setRailWidth(next);
    };
    const onUp = () => {
      if (!resizeRailRef.current.dragging) return;
      resizeRailRef.current.dragging = false;
      setResizingRail(false);
      writeRailWidth(railWidthRef.current);
    };
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
    win.addEventListener('blur', onUp);
    host?.addEventListener?.('lostpointercapture', onUp);
    return () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
      win.removeEventListener('blur', onUp);
      host?.removeEventListener?.('lostpointercapture', onUp);
      resetRailDrag();
    };
  }, [maxRailWidth]);

  const [session] = React.useState(() => {
    const drafts = memory?.workspaces;
    if (!workspaceId || !drafts) return emptyDrafts();
    const saved = drafts.get(workspaceId) || emptyDrafts();
    drafts.set(workspaceId, saved);
    return saved;
  });
  const [draft, setDraft] = React.useState(session.selected);
  const [result, setResult] = React.useState(null);
  const [state, setState] = React.useState('');
  const [picking, setPicking] = React.useState(false);
  const [error, setError] = React.useState('');
  const [, redraw] = React.useState(0);
  const projected = React.useMemo(() => authoringChats(props),
    [workspaceId, props.sessions, props.workspace, props.archivedSessionIds]);
  const activeId = draft?.authoringSessionId;
  const current = projected.find((chat) => chat.sessionId === activeId && chat.draftId === draft?.id);
  // The Host response can arrive before the new session's list projection.
  const chats = activeId && !current && !draft.projected
    ? [{ sessionId: activeId, draftId: draft.id, blank: true }, ...projected] : projected;
  const removed = draft?.projected && !current;
  const conversation = useAuthoringConversation(props, removed ? null : draft);

  function select(next) {
    scope.abort('draft');
    scope.abort('picker');
    setPicking(false);
    session.selected = next;
    setDraft(next);
    setResult(null);
    setState('');
    setError('');
  }

  function newDraft(id = globalThis.crypto.randomUUID(), authoringSessionId) {
    const next = { id, directory: '', hasPreview: false, authoringSessionId };
    session.items.push(next);
    select(next);
    return next;
  }

  function switchChat(sessionId) {
    const chat = projected.find((item) => item.sessionId === sessionId);
    if (!chat) return;
    const saved = session.items.find((item) => item.id === chat.draftId && item.authoringSessionId === sessionId);
    if (saved) select(saved);
    else newDraft(chat.draftId, sessionId);
    if (narrow) setInspector(null);
  }

  React.useLayoutEffect(() => {
    if (current) draft.projected = true;
    if (draft && !removed) return;
    const first = projected.find((item) => !item.blank);
    if (first) switchChat(first.sessionId);
    else if (removed) select(null);
  }, [projected, draft, activeId]);

  async function request(action) {
    if (!draft?.directory || !workspaceId || !authoring) return;
    const operation = scope.begin('draft');
    if (!operation) return;
    setResult(null);
    setError('');
    setState(action === 'prepare' ? 'busy' : 'verifying');
    if (action === 'prepare') {
      draft.hasPreview = false;
      draft.preflight = null;
    }
    try {
      const value = await authoring({ action, workspaceId, draftId: draft.id, taskDir: draft.directory }, operation.signal);
      if (!operation.isCurrent()) return;
      if (!validPreflightMetadata(value.preflight?.metadata)) {
        draft.hasPreview = false;
        setError('cli_response');
        return;
      }
      draft.hasPreview = value.status === 'ready';
      if (value.preflight) draft.preflight = value.preflight;
      setResult(draft.hasPreview ? value : null);
      setError(value.error || '');
    } catch {
      if (operation.isCurrent()) setError('prepare_failed');
    } finally {
      if (operation.isCurrent()) setState('');
      operation.finish();
    }
  }

  React.useEffect(() => {
    if (draft?.hasPreview) void request('preview');
  }, [draft]);

  const chooseDirectory = async () => {
    if (!workspaceId || !pickAuthorDirectory || draft?.chatPending) return;
    const operation = scope.begin('picker');
    if (!operation) return;
    setPicking(true);
    try {
      const directory = await pickAuthorDirectory();
      if (!operation.isCurrent() || !directory || directory === draft?.directory) return;
      scope.abort('draft');
      // Keep an existing chat with the directory it was fixing or uploading,
      // and isolate standalone directory switches into a fresh draft.
      const target = !draft || draft.hasFixRequest || draft.hasUpload || (!draft.authoringSessionId && draft.directory) ? newDraft() : draft;
      target.directory = directory;
      target.hasPreview = false;
      target.preflight = null;
      setResult(null);
      setState('');
      setError('');
      redraw((version) => version + 1);
    } catch {
      if (operation.isCurrent()) setError('picker_failed');
    } finally {
      if (operation.isCurrent()) setPicking(false);
      operation.finish();
    }
  };
  const canPrepare = Boolean(draft?.directory && workspaceId && authoring) && !picking && !draft.chatPending;
  const prepare = () => request('prepare');
  const report = draft?.preflight;

  async function chat(action) {
    const fix = action === 'fixPreflight';
    if (!workspaceId || !authoring || !scope.isCurrent() || scope.pending('picker') || draft?.chatPending === 'start'
      || draft !== session.selected) return;
    if (fix && (!canPrepare || draft.chatPending || !report?.findings?.length || draft.preflight !== report || scope.pending('draft'))) return;
    const target = !draft || !fix && (activeId || draft.chatPending) ? newDraft() : draft;
    const active = () => scope.isCurrent() && session.selected === target;
    target.chatPending = action;
    setError('');
    redraw((version) => version + 1);
    try {
      const value = await authoring({ action, workspaceId, draftId: target.id,
        ...(fix && { taskDir: target.directory, ...(activeId && { sessionId: activeId }),
          ...preflightFixPayload(report.findings) }) });
      // A delayed reply still belongs to its original draft. Never navigate or switch the current selection.
      if (value.sessionId) {
        if (target.authoringSessionId !== value.sessionId) target.projected = false;
        target.authoringSessionId = value.sessionId;
        if (fix) target.hasFixRequest = true;
        if (active() && narrow) setInspector(null);
      }
      if (active() && (value.status !== 'started' || !value.sessionId)) {
        setError(value.error || (fix ? 'prompt_unconfirmed' : 'chat_create_failed'));
      }
    } catch {
      if (active()) setError(fix ? 'prompt_unconfirmed' : 'chat_create_failed');
    } finally {
      target.chatPending = null;
      if (active()) redraw((version) => version + 1);
    }
  }

  const step = result?.archive ? 2 : report ? 1 : 0;
  const metadata = report?.metadata;
  const facts = metadata ? [
    [msg('题目标题', 'Task title'), metadata.title],
    [msg('预检规范', 'Preflight profile'), metadata.profile],
    [msg('工作流步骤', 'Workflow steps'), metadata.workflowSteps],
    [msg('输出文件', 'Output files'), metadata.outputs?.map(({ file }) => file).join(', ')],
    [msg('评测检查', 'Grading checks'), metadata.checks],
    [msg('评测主张', 'Grading claims'), metadata.claims],
  ].filter(([, value]) => value != null && value !== '') : [];
  const work = labels();
  const steps = workflowSteps();
  const starting = draft?.chatPending === 'start';
  const cannotStart = !workspaceId || !authoring || picking || starting;
  const cannotPick = !workspaceId || !pickAuthorDirectory || picking || Boolean(draft?.chatPending);
  const inspectLabel = msg('题目检查器', 'Task inspector');
  const toggleTitle = showInspector ? msg('收起题目检查器', 'Hide task inspector') : msg('展开题目检查器', 'Open task inspector');
  const errorCount = report?.summary?.errors ?? 0;
  const warningCount = report?.summary?.warnings ?? 0;
  const issueCount = report?.findings?.length ?? (errorCount + warningCount);
  const dirName = dirBasename(draft?.directory);
  const stageLabel = result?.archive
    ? msg('已打包待上传', 'Packaged · ready to upload')
    : state === 'busy'
      ? msg('预检中…', 'Checking…')
      : report
        ? issueCount > 0
          ? msg(`预检有 ${issueCount} 项待修`, issueCount === 1 ? '1 issue to fix' : `${issueCount} issues to fix`)
          : msg('预检通过', 'Preflight passed')
        : msg('未预检', 'Not checked');
  const indicatorTone = errorCount > 0 ? 'error'
    : (warningCount > 0 || issueCount > 0) ? 'warning'
      : result?.archive ? 'ready' : '';

  return h('main', {
    ref: panel,
    className: 'pg-author',
    'data-resizing-rail': resizingRail ? 'true' : undefined,
    'aria-label': msg('出题工坊', 'Authoring Studio'),
  },
    h('style', null, authoringCss),
    h('header', { className: 'pg-controller-chat-head pg-author-header' },
      h(AuthoringSwitcher, { chats, activeId, busy: cannotStart, onSelect: switchChat, onCreate: () => chat('start') }),
      !workspaceId
        ? h('span', { className: 'pg-author-notice', role: 'status' },
          msg('请先在顶栏选择已注册的工作区。', 'Choose a registered workspace in the top bar.'))
        : draft?.directory
          ? h('button', {
            type: 'button',
            className: 'pg-author-status-pill',
            'data-tone': indicatorTone || undefined,
            title: draft.directory,
            onClick: () => setInspector(true),
          },
            h('span', { className: 'pg-author-status-dir' }, dirName),
            h('span', { className: 'pg-author-status-sep', 'aria-hidden': true }, '·'),
            h('span', { className: 'pg-author-status-stage' }, stageLabel))
          : null,
      h('button', {
        type: 'button',
        className: 'pg-button pg-author-toggle',
        title: toggleTitle,
        'aria-expanded': showInspector,
        'aria-controls': railId,
        onClick: () => setInspector(!showInspector),
      },
        h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
          strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('rect', { x: 2, y: 2.5, width: 12, height: 11, rx: 1.8 }),
          h('line', { x1: 10, y1: 2.5, x2: 10, y2: 13.5 })),
        indicatorTone ? h('span', { className: 'pg-author-toggle-dot', 'data-tone': indicatorTone, 'aria-hidden': true }) : null,
        inspectLabel)),
    error ? h('p', { className: 'pg-author-error', role: 'alert' }, message(error)) : null,
    h('div', { className: 'pg-author-body' },
      h('section', { className: 'pg-controller-chat pg-author-chat', 'aria-label': msg('出题对话', 'Authoring chat'),
        hidden: narrow && showInspector },
        conversation || h('div', { className: 'pg-author-empty' },
          h('h1', null, msg('出题工坊', 'Authoring Studio')),
          h('p', null, msg('从论文、代码或想法开始，和 AI 一起设计可验证的 Harbor 题目。',
            'Start with a paper, code or an idea and design a verifiable Harbor task with AI.')),
          button(starting ? msg('正在创建对话…', 'Creating chat…') : msg('✦ 开启出题对话', '✦ Start authoring chat'),
            () => chat('start'), cannotStart || Boolean(draft?.chatPending), { className: 'pg-button pg-primary' }),
          button(msg('核验已有的 Harbor 目录', 'Inspect an existing Harbor directory'), () => {
            setInspector(true);
            if (!draft?.directory) return chooseDirectory();
          }, cannotPick, { className: 'pg-button pg-author-local' }))),
      showInspector && !narrow ? h('div', {
        className: 'pg-author-splitter',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': msg('调节对话区与核验栏宽度', 'Resize chat and inspector width'),
        'aria-valuemin': RAIL_WIDTH_MIN,
        'aria-valuemax': RAIL_WIDTH_MAX,
        'aria-valuenow': railWidth,
        'data-dragging': resizingRail ? 'true' : undefined,
        tabIndex: 0,
        title: msg('左右拖动调节宽度，双击复位', 'Drag to resize, double-click to reset'),
        onPointerDown: (event) => {
          if (event.button && event.button !== 0) return;
          event.preventDefault();
          try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch {}
          resizeRailRef.current = { dragging: true, startX: event.clientX, startW: railWidthRef.current };
          setResizingRail(true);
        },
        onLostPointerCapture: () => {
          if (!resizeRailRef.current.dragging) return;
          resizeRailRef.current.dragging = false;
          setResizingRail(false);
          writeRailWidth(railWidthRef.current);
        },
        onDoubleClick: () => commitRailWidth(RAIL_WIDTH_DEFAULT),
        onKeyDown: (event) => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); commitRailWidth(railWidthRef.current + 24); }
          else if (event.key === 'ArrowRight') { event.preventDefault(); commitRailWidth(railWidthRef.current - 24); }
          else if (event.key === 'Home') { event.preventDefault(); commitRailWidth(RAIL_WIDTH_MIN); }
          else if (event.key === 'End') { event.preventDefault(); commitRailWidth(maxRailWidth()); }
        },
      }) : null,
      h('aside', {
        id: railId,
        className: 'pg-author-rail',
        style: narrow ? undefined : { width: `${railWidth}px` },
        'aria-label': inspectLabel,
        hidden: !showInspector,
      },
        h('p', { className: 'pg-author-intro' },
          msg('左侧与 AI 对话生成 Harbor 题目文件，右侧选目录做本地预检与确认上传。',
            'Chat with AI on the left to build Harbor task files; pick the folder here to run local preflight and confirm upload.')),
        h('ol', { className: 'pg-author-steps', 'aria-label': msg('出题流程', 'Authoring workflow') },
          steps.map((label, index) => h('li', {
            key: index,
            'aria-current': index === step ? 'step' : undefined,
            'data-done': index < step ? 'true' : undefined,
          }, h('span', { 'aria-hidden': true }, `0${index + 1}`), label))),
        h('div', { className: 'pg-author-directory' },
          h('div', { className: 'pg-author-actions' },
            button(draft?.directory ? msg('更换题目目录', 'Change task directory') : msg('选择题目目录', 'Choose task directory'),
              chooseDirectory, cannotPick),
            !report && state !== 'busy' ? button(msg('开始预检', 'Run preflight'), prepare, !canPrepare,
              { className: 'pg-button pg-primary' }) : null),
          draft?.directory ? h('code', { className: 'pg-author-mono' }, draft.directory) : null,
          h('details', null, h('summary', null, msg('作者指南', 'Author guide')),
            h('p', null, msg('在工作区中选择单题 Harbor 目录。请检查 instruction.md、task.toml、environment/ 和 tests/test.sh。',
              'Choose a single Harbor task directory in this workspace. Check for instruction.md, task.toml, environment/, and tests/test.sh.')),
            h('code', null, 'playground task guide')),
          h('p', null, msg('本地预检和打包预览不会写入平台。', 'Local preflight and package previews do not write to the platform.'))),
        state === 'verifying' ? h('p', { className: 'pg-author-mono', role: 'status' }, msg('正在核验打包预览…', 'Verifying the package preview…')) : null,
        h(Preflight, { report, state, prepare, enabled: canPrepare, fix: () => chat('fixPreflight'), fixing: draft?.chatPending === 'fixPreflight' }),
        h('section', { className: 'pg-author-card', 'aria-label': work[0] },
          h('header', null, h('h2', null, work[0])),
          facts.length ? h('dl', { className: 'pg-author-facts' }, facts.map(([name, value]) =>
            h(React.Fragment, { key: name }, h('dt', null, name), h('dd', null, value))))
            : h('p', { className: 'pg-author-note' }, report ? msg('预检未返回题目信息。', 'Preflight returned no task details.')
              : msg('运行预检后显示题目信息。', 'Run preflight to see task details.'))),
        h(Preview, { result, prepare, enabled: canPrepare }),
        h(UploadPanel, {
          key: JSON.stringify([draft?.id, draft?.directory, effectiveUploadAccount ?? null]),
          authoring, workspaceId, draft, ready: Boolean(result?.archive), snapshotAt: result?.snapshotAt,
          archiveSha256: result?.archive?.sha256,
          uploadAvailable: result?.uploadAvailable === true, accountVerified, uploadAccount: effectiveUploadAccount,
          accountIdentityMissing, authStatus,
          warnings: report?.summary.warnings,
          onHasHistory: () => { if (draft) draft.hasUpload = true; },
          expirePreview: () => {
            if (draft) draft.hasPreview = false;
            setResult(null);
            setError('prepare_again');
          },
        }))));
}
