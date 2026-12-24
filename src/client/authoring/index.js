import * as React from 'react';
import { preflightFixPayload, validPreflightMetadata } from '../../../lib/authoring-metadata.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';
import { UploadPanel } from './upload.js';
import { authoringCss } from './styles.js';

const emptyDrafts = () => ({ items: [], selected: '' });
const draftName = (draft) => draft?.name || msg('未命名出题任务', 'Untitled authoring task');
const labels = () => [msg('元数据', 'Metadata'), msg('文件预检', 'File preflight'), msg('打包预览', 'Package preview')];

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
    chat_open_failed: msg('无法打开出题对话，请在 DSH 中查看该对话。', 'Could not open the authoring chat. Check the conversation in DSH.'),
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
      h('dl', { className: 'pg-author-facts' },
        h('dt', null, msg('快照来源', 'Snapshot source')), h('dd', null, h('code', null, result.source)),
        h('dt', null, msg('快照时间', 'Snapshot time')), h('dd', null, h('time', { dateTime: result.snapshotAt }, new Date(result.snapshotAt).toLocaleString())),
        h('dt', null, 'SHA-256'), h('dd', null, h('code', { title: archive.sha256 }, `${archive.sha256.slice(0, 12)}…${archive.sha256.slice(-4)}`))),
      h('dl', { className: 'pg-author-counts' }, [
        [msg('Agent 可见', 'Agent-visible'), archive.counts.agent],
        [msg('运行时', 'Runtime'), archive.counts.runtime],
        [msg('隐藏评测', 'Hidden grading'), archive.counts.hidden],
        ...(archive.counts.unknown ? [[msg('未分类', 'Unclassified'), archive.counts.unknown]] : []),
      ].map(([label, count]) => h('div', { key: label }, h('dt', null, label), h('dd', null, count)))))
      : h('p', { className: 'pg-author-note' }, msg('预检通过后生成打包预览。', 'A package preview appears after preflight passes.')));
}

export function AuthoringPanel({ workspaceId, memory, authoring, pickAuthorDirectory, openTask, accountVerified, uploadAccount, accountIdentityMissing }) {
  usePluginLanguage();
  const scope = useRequestScope([workspaceId]);
  const [session] = React.useState(() => {
    const drafts = memory?.workspaces;
    if (!workspaceId || !drafts) return emptyDrafts();
    const saved = drafts.get(workspaceId) || emptyDrafts();
    drafts.set(workspaceId, saved);
    return saved;
  });
  const [selected, setSelected] = React.useState(session.selected);
  const [result, setResult] = React.useState(null);
  const [state, setState] = React.useState('');
  const [picking, setPicking] = React.useState(false);
  const [error, setError] = React.useState('');
  const [, redraw] = React.useState(0);
  const draft = session.items.find(({ id }) => id === selected);

  function select(next) {
    scope.abort('draft');
    scope.abort('picker');
    setPicking(false);
    session.selected = next.id;
    setSelected(next.id);
    setResult(null);
    setState('');
    setError('');
  }

  function newDraft() {
    const next = { id: globalThis.crypto.randomUUID(), name: '', directory: '', hasPreview: false };
    session.items.push(next);
    select(next);
    return next;
  }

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
  }, [selected]);

  const chooseDirectory = async () => {
    if (!workspaceId || !pickAuthorDirectory || draft?.chatPending) return;
    const operation = scope.begin('picker');
    if (!operation) return;
    setPicking(true);
    try {
      const directory = await pickAuthorDirectory();
      if (!operation.isCurrent() || !directory || directory === draft?.directory) return;
      scope.abort('draft');
      // Keep an existing chat with the directory it was fixing.
      const target = !draft || draft.hasFixRequest ? newDraft() : draft;
      target.directory = directory;
      target.hasPreview = false;
      target.preflight = null;
      if (!target.name) target.name = directory.split(/[\\/]/).filter(Boolean).at(-1) || '';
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
    if (!workspaceId || !openTask || !scope.isCurrent() || scope.pending('picker') || draft?.chatPending
      || (draft?.id ?? '') !== session.selected) return;
    const fix = action === 'fixPreflight';
    if (fix && (!canPrepare || !report?.findings?.length || draft.preflight !== report || scope.pending('draft'))) return;
    const target = draft || newDraft();
    const active = () => scope.isCurrent() && session.selected === target.id;
    target.chatPending = action;
    setError('');
    redraw((version) => version + 1);
    let opening = action === 'open';
    try {
      if (!opening) {
        const value = await authoring({ action, workspaceId, draftId: target.id,
          ...(fix && { taskDir: target.directory, ...(target.authoringSessionId && { sessionId: target.authoringSessionId }),
            ...preflightFixPayload(report.findings) }) });
        // Keep the binding even when the user has navigated away. Never steal focus back.
        if (value.sessionId) {
          target.authoringSessionId = value.sessionId;
          if (fix) target.hasFixRequest = true;
        }
        if (value.status !== 'started' || !value.sessionId) {
          if (active()) setError(value.error || (fix ? 'prompt_unconfirmed' : 'chat_create_failed'));
          return;
        }
        opening = true;
      }
      if (active()) await openTask(target.authoringSessionId);
    } catch {
      if (active()) setError(opening ? 'chat_open_failed' : fix ? 'prompt_unconfirmed' : 'chat_create_failed');
    } finally {
      target.chatPending = null;
      if (active()) redraw((version) => version + 1);
    }
  }

  const step = result?.archive ? 2 : state === 'busy' || report ? 1 : 0;
  const metadata = report?.metadata;
  const work = labels();

  return h('main', { className: 'pg-author', 'aria-label': msg('出题工作台', 'Task authoring workbench') },
    h('style', null, authoringCss),
    h('nav', { className: 'pg-author-rail', 'aria-label': msg('出题任务', 'Authoring tasks') },
      button(msg('新建出题任务', 'New authoring task'), newDraft, !workspaceId, { className: 'pg-button pg-author-new' }),
      h('h2', null, msg('草稿', 'Drafts'), ` · ${session.items.length}`),
      session.items.map((item) => button(draftName(item), () => { if (item !== draft) select(item); }, false,
        { className: 'pg-author-draft', key: item.id, 'aria-current': item === draft ? 'true' : undefined })),
      h('details', null, h('summary', null, msg('作者指南', 'Author guide')),
        h('p', null, msg('选择已注册工作区中的单题 Harbor 目录。确认包含 instruction.md、task.toml、environment/ 和 tests/test.sh，再运行本地预检。',
          'Choose a single Harbor task directory inside a registered workspace. Check for instruction.md, task.toml, environment/, and tests/test.sh before running preflight.')),
        h('code', null, 'playground task guide'))),
    h('div', { className: 'pg-author-core' },
      h('p', { className: 'pg-author-banner' }, msg('上传与发布只接入官方 CLI/API 已支持的操作；本地预检和打包预览不会写入平台',
        'Upload and publishing use operations supported by the official CLI/API. Local preflight and package previews do not write to the platform.')),
      h('div', { className: 'pg-author-heading' },
        draft?.directory ? h('small', { className: 'pg-author-mono' }, draft.directory) : null,
        h('h1', null, draft ? draftName(draft) : msg('出题工作台', 'Task authoring workbench')),
        !draft ? h('p', null, workspaceId ? msg('从论文、代码或想法开始，也可以选择已有的 Harbor 题目目录。', 'Start with a paper, code or an idea, or choose an existing Harbor task directory.')
          : msg('请先在顶栏选择已注册的工作区。', 'Choose a registered workspace in the top bar.')) : null),
      h('div', { className: 'pg-author-actions' },
        draft?.authoringSessionId
          ? button(msg('打开出题对话', 'Open authoring chat'), () => chat('open'), picking || Boolean(draft.chatPending) || !openTask)
          : button(draft?.chatPending === 'start' ? msg('正在创建对话…', 'Creating chat…') : msg('AI 辅助出题', 'AI Author Task'),
            () => chat('start'), !workspaceId || !authoring || !openTask || picking || Boolean(draft?.chatPending),
            { className: 'pg-button pg-primary' }),
        button(draft?.hasFixRequest ? msg('为新草稿选择目录', 'Choose directory for a new draft')
          : draft?.directory ? msg('更换题目目录', 'Change task directory') : msg('选择题目目录', 'Choose task directory'),
          chooseDirectory, !workspaceId || picking || Boolean(draft?.chatPending)),
        draft && !report && state !== 'busy'
          ? button(msg('开始预检', 'Run preflight'), prepare, !canPrepare, { className: 'pg-button pg-primary' }) : null),
      h('ol', { className: 'pg-author-steps', 'aria-label': msg('出题流程', 'Authoring workflow') },
        work.map((label, index) => h('li', { key: index, 'aria-current': index === step ? 'step' : undefined },
          h('span', { 'aria-hidden': true }, index < step ? '✓' : `0${index + 1}`), label))),
      error ? h('p', { className: 'pg-author-error', role: 'alert' }, message(error)) : null,
      state === 'verifying' ? h('p', { className: 'pg-author-mono', role: 'status' }, msg('正在核验打包预览…', 'Verifying the package preview…')) : null,
      h(Preflight, { report, state, prepare, enabled: canPrepare, fix: () => chat('fixPreflight'), fixing: draft?.chatPending === 'fixPreflight' }),
      h(Preview, { result, prepare, enabled: canPrepare })),
    h('aside', { className: 'pg-author-meta', 'aria-label': work[0] }, h('h2', null, work[0]),
      draft ? h('label', null, msg('草稿名称', 'Draft name'), h('input', { value: draft.name, maxLength: 200, onChange: (event) => {
        draft.name = event.target.value;
        redraw((version) => version + 1);
      } })) : null,
      metadata ? h('dl', null, [
        [msg('题目标题', 'Task title'), metadata.title],
        [msg('预检规范', 'Preflight profile'), metadata.profile],
        [msg('工作流步骤', 'Workflow steps'), metadata.workflowSteps || undefined],
        [msg('输出文件', 'Output files'), metadata.outputs?.map(({ file }) => file).join(', ') || undefined],
        [msg('评测检查', 'Grading checks'), metadata.checks || undefined],
        [msg('评测主张', 'Grading claims'), metadata.claims || undefined],
      ].filter(([, value]) => value !== undefined).map(([name, value]) =>
        h('div', { key: name }, h('dt', null, name), h('dd', null, value)))) : null,
      h(UploadPanel, {
        key: JSON.stringify([draft?.id, draft?.directory, draft?.name, result?.snapshotAt, accountVerified, uploadAccount]),
        authoring, workspaceId, draft, ready: Boolean(result?.archive), archiveSha256: result?.archive?.sha256,
        uploadAvailable: result?.uploadAvailable === true, accountVerified, accountIdentityMissing, warnings: report?.summary.warnings,
        expirePreview: () => {
          if (draft) draft.hasPreview = false;
          setResult(null);
          setError('prepare_again');
        },
      })));
}
