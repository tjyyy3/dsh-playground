import { msg } from '../shared/preferences.js';
import { openableWebUrl } from '../shared/display.js';
import { h } from '../shared/react.js';
import { ParticipantHistory, historyCss } from './history.js';

const button = (label, props) => h('button', { type: 'button', className: 'pg-button', ...props }, label);

function accountCard({ current, user, sourceLabel, verifiedTime, refused, refusedBadge, failedCheck,
  checking, statusRef, tokenBusy, loginBusy, check, cancelDraft, removeToken, history }) {
  const name = user.name || user.email;
  const status = checking ? 'checking' : current.authenticated ? 'signed-in' : refused ? 'invalid'
    : failedCheck || current.error ? 'error' : 'signed-out';
  const host = openableWebUrl(current.baseUrl);
  const platform = host ? new URL(host).host : '';
  const time = current.authenticated && verifiedTime !== undefined
    ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(verifiedTime) : '';
  const summary = {
    checking: msg('正在检测…', 'Checking…'),
    'signed-in': msg('已登录 · 这是当前账号', 'Signed in · Current account'),
    'signed-out': msg('未登录', 'Signed out'),
    invalid: refusedBadge,
    error: msg('检测失败', 'Check failed'),
  };
  const actionsBusy = tokenBusy || loginBusy;
  return h('div', { className: 'pg-settings-account-card', 'data-status': status },
    h('span', { className: 'pg-settings-avatar', 'aria-hidden': true }, name ? Array.from(name).slice(0, 2).join('').toLocaleUpperCase() : '—'),
    h('div', { className: 'pg-settings-account-info', role: 'status', tabIndex: -1, ref: (node) => { statusRef.current = node; } },
      h('div', { className: 'pg-settings-account-name' },
        current.authenticated ? h('strong', null, name || msg('Playground 用户', 'Playground user')) : null,
        h('span', { className: 'pg-settings-account-state' }, summary[status])),
      sourceLabel ? h('span', null, msg(`令牌来源：${current.tokenSource === 'dsh' ? 'DSH 凭据中保存的令牌' : sourceLabel}`,
        `Token source: ${current.tokenSource === 'dsh' ? 'Saved in DSH credentials' : sourceLabel}`)) : null,
      time || platform ? h('span', { className: 'pg-settings-verification' },
        time ? msg(`身份核实于 ${time}`, `Verified at ${time}`) : null, time && platform ? ' · ' : null, platform) : null),
    h('div', { className: 'pg-settings-actions' },
      button(checking ? msg('正在检测…', 'Checking…') : msg('重新检测', 'Check again'), {
        disabled: checking || actionsBusy, onClick: () => { cancelDraft(); return check(); },
      }),
      history ? button(msg('参赛履历', 'Participation history'), {
        className: 'pg-button pg-settings-history', 'aria-expanded': history.open, 'aria-controls': history.panelId,
        onClick: history.toggle,
      }) : null,
      current.tokenSource === 'dsh' ? button(msg('清除令牌', 'Clear token'), {
        className: 'pg-button pg-settings-clear', disabled: actionsBusy, onClick: removeToken,
      }) : null));
}

function switchSteps(token, preview, applying) {
  const labels = [
    msg('粘贴目标账号令牌', 'Paste the target account token'),
    msg('验证新账号', 'Verify new account'),
    msg('使用此账号', 'Use this account'),
  ];
  const states = preview ? ['done', 'done', applying ? 'active' : 'confirm']
    : token.trim() ? ['done', 'active', 'waiting'] : ['active', 'waiting', 'waiting'];
  const status = {
    active: msg('进行中', 'In progress'),
    done: msg('完成', 'Done'),
    waiting: msg('待开始', 'Waiting'),
    confirm: msg('待确认', 'Confirm'),
  };
  return h('ol', { className: 'pg-settings-steps' },
    labels.map((label, index) => h('li', { key: index, 'data-state': states[index],
      'aria-current': ['active', 'confirm'].includes(states[index]) ? 'step' : undefined },
    h('small', null, '0' + (index + 1), ' · ', status[states[index]]), h('span', null, label))));
}

function tokenForm({ verifyFirst, preview, previewIsCurrent, token, tokenError, pageUrl, loginBusy, tokenBusy,
  writingToken, changeToken, cancelDraft, submitToken, tokenId }) {
  const title = verifyFirst ? msg('切换账号', 'Switch account') : msg('API 令牌登录', 'Sign in with an API token');
  const disabled = loginBusy || tokenBusy;
  const submit = (label) => button(label, { type: 'submit', className: 'pg-button pg-primary', disabled });
  const cancel = button(msg('取消', 'Cancel'), { disabled: writingToken || loginBusy, onClick: cancelDraft });
  const verifyLabel = tokenBusy ? msg('正在验证…', 'Verifying…') : msg('验证新账号', 'Verify new account');
  return h('form', { className: 'pg-settings-switch', 'aria-label': title, onSubmit: (event) => {
    event.preventDefault();
    if (!disabled) return submitToken();
  } },
  h('div', { className: 'pg-settings-switch-head' }, h('h3', null, title),
    verifyFirst ? h('span', { className: 'pg-settings-switch-note' }, msg('只影响之后的操作，已有任务和提交记录保留原归属',
      'Applies to future operations. Existing tasks and submissions keep their original owners.')) : null),
  verifyFirst ? switchSteps(token, preview, writingToken) : null,
  h('div', { className: 'pg-settings-field' },
    h('label', { htmlFor: tokenId }, verifyFirst ? msg('目标账号的 API 令牌', 'Target account API token') : msg('API 令牌', 'API token')),
    h('div', { className: 'pg-settings-token-row' },
      h('input', { id: tokenId, className: 'pg-input', type: 'password', value: token, autoComplete: 'off', spellCheck: false, disabled, onChange: changeToken }),
      pageUrl ? h('a', { className: 'pg-button', href: pageUrl, target: '_blank', rel: 'noopener noreferrer' },
        msg('去网站生成令牌', 'Generate token on website')) : null)),
  preview ? h('div', { className: 'pg-settings-confirm' },
    h('span', { className: 'pg-settings-switch-note' }, msg('将切换为', 'Switch to')),
    h('strong', null, preview.name || preview.email || msg('账号', 'Account')),
    h('code', null, typeof preview.userType === 'string' && preview.userType.trim().toLowerCase() === 'agent' ? msg('Agent 账号', 'Agent account') : msg('Playground 用户', 'Playground user'),
      preview.id != null ? ' · #' + preview.id : '',
      previewIsCurrent ? msg(' · 当前账号', ' · Current account') : null),
    cancel, submit(writingToken ? msg('正在保存…', 'Saving…') : msg('使用此账号', 'Use this account')))
    : h('div', { className: 'pg-settings-actions' }, token.trim() ? cancel : null,
      submit(verifyFirst ? verifyLabel : writingToken ? msg('正在保存…', 'Saving…') : msg('保存令牌', 'Save token'))),
  h('p', { className: 'pg-settings-switch-note' }, verifyFirst
    ? msg('确认后工作台会再次验证实际生效的身份。当前 DSH 令牌在确认前不会被替换。',
      'The workbench verifies the active identity again after confirmation. Your current DSH token stays active until you confirm.')
    : msg('令牌保存在 DSH 凭据中，保存后会检测登录状态。', 'The workbench saves the token in DSH credentials and then checks sign-in.')),
  tokenError ? h('p', { className: 'pg-error', role: 'alert' }, tokenError) : null);
}

export function accountCheckDetail({ refusedText, failedCheck, current }) {
  return refusedText || (failedCheck
    ? msg('暂时无法确认登录状态。请检查连接后点击“重新检测”。', 'Could not verify sign-in. Check the connection and select Check again.')
    : current.error);
}

function controllerCodexAccess({ codexAccess }) {
  const { state, busy, read, save } = codexAccess;
  const { enabled, editable, reason, saved } = state;
  const label = msg('允许主控读取外部 Codex 对话内容', 'Allow the controller to read external Codex chat content');
  const fixedLayer = reason === 'config_layer_read_only';
  const disabled = fixedLayer ? msg('已关闭', 'Disabled') : msg('已关闭（默认）', 'Disabled (default)');
  const status = enabled === true ? msg('已开启', 'Enabled')
    : enabled === false ? disabled
      : reason ? msg('状态暂不可用', 'Status unavailable') : msg('正在读取…', 'Reading status…');
  const detail = {
    editor_unavailable: msg('当前 DSH 无法从工作台编辑插件配置。', 'This DSH host cannot edit plugin configuration from the workbench.'),
    entry_unavailable: msg('无法唯一确定当前插件的配置条目。', 'The current plugin configuration entry could not be identified uniquely.'),
    editor_path_incompatible: msg('当前 DSH 版本不支持从工作台保存此路径加载的插件。',
      'This DSH version cannot save settings from the workbench for a plugin loaded through this path.'),
    config_layer_read_only: msg('当前配置层无法写入。', 'This configuration layer is read-only.'),
    user_action_required: msg('DSH 无法核实工作台的操作权限。', 'DSH could not verify permission to save from the workbench.'),
    save_failed: msg('无法保存此设置。', 'Could not save this setting.'),
    save_unconfirmed: msg('暂时无法确认保存结果，请刷新状态。', 'Could not confirm the save. Refresh the status.'),
    refresh_after_save: msg('已保存，正在使用的值暂未确认。请刷新状态，或重新加载插件。', 'Saved. Refresh the status or reload the plugin to confirm the active value.'),
    read_failed: msg('无法从 DSH 读取当前设置。', 'Could not read the active setting from DSH.'),
  }[reason];
  const fallback = fixedLayer
    ? msg('请在当前生效的配置层修改 allowControllerCodexChats 后重新加载插件。',
      'Edit allowControllerCodexChats in the active configuration layer and reload the plugin.')
    : enabled === true
    ? msg('要关闭，请在当前生效的插件配置中把 allowControllerCodexChats 设为 false 后重新加载插件。',
      'To disable access, set allowControllerCodexChats to false in the active plugin configuration and reload the plugin.')
    : msg('要开启，请在当前生效的插件配置中把 allowControllerCodexChats 设为 true 后重新加载插件。',
      'To enable access, set allowControllerCodexChats to true in the active plugin configuration and reload the plugin.');
  const canRefresh = ['save_unconfirmed', 'refresh_after_save'].includes(reason) || (editable === undefined && !!reason);
  return h('div', { className: 'pg-settings-preference' },
    h('div', null,
      h('span', null, label),
      h('small', null, msg('开启后，主控可以列出、总结并准备回复本机的外部 Codex 对话。关闭时仍可在右栏手动查看。',
        'When enabled, the controller can list, summarize, and reply to local external Codex chats. You can still view them manually in the right sidebar when access is disabled.')),
      h('small', { 'aria-live': 'polite' }, busy ? msg('正在保存并重新读取状态…', 'Saving and checking the active setting…')
        : saved ? msg('已保存并生效。', 'Saved and active.')
          : detail ? (editable === false ? detail + ' ' + fallback : detail)
            : editable ? msg('保存时 DSH 会重新加载插件，工作台可能短暂重连。', 'DSH reloads the plugin when saving. The workbench may briefly reconnect.')
              : null)),
    h('strong', { 'aria-live': 'polite' }, status),
    editable ? h('button', {
      type: 'button', className: 'pg-switch-pill', role: 'switch', 'aria-label': label, 'aria-checked': enabled, disabled: busy,
      onClick: () => save(!enabled),
    }, h('span', { className: 'pg-sr-only' }, enabled ? msg('关闭', 'Disable') : msg('开启', 'Enable'))) : null,
    canRefresh
      ? button(msg('刷新权限状态', 'Refresh access status'), { onClick: read }) : null);
}

function driftAccountLabel(account, fallback) {
  if (!account || typeof account !== 'object') return fallback;
  const name = typeof account.name === 'string' && account.name.trim() ? account.name.trim() : '';
  const id = account.id != null && String(account.id).trim() ? `#${String(account.id).trim()}` : '';
  if (name && id) return `${name} (${id})`;
  return name || id || fallback;
}

export function credentialDriftBanner(drift) {
  if (!drift || typeof drift !== 'object') return null;
  const safePath = typeof drift.cliFilePath === 'string' && /^~(?:[\\/]|$)/.test(drift.cliFilePath.trim())
    ? drift.cliFilePath.trim() : '';
  const cliFile = safePath
    ? msg(`CLI 凭据文件（${safePath}）`, `the CLI credentials file (${safePath})`)
    : msg('自定义 CLI 凭据文件', 'the custom CLI credentials file');
  if (drift.status === 'account_mismatch') {
    const dshLabel = driftAccountLabel(drift.dshAccount, msg('DSH 账号', 'DSH account'));
    const cliLabel = driftAccountLabel(drift.cliAccount, msg('CLI 账号', 'CLI account'));
    return h('div', { className: 'pg-settings-drift', 'data-tone': 'warning', role: 'status' },
      h('strong', null, msg('DSH 与 CLI 账号不一致', 'DSH and CLI accounts differ')),
      h('p', null, msg(
        `DSH 工作台当前登录 ${dshLabel}，但${cliFile}登录的是 ${cliLabel}。双账号仍可正常使用；使用 CLI 提交时会记入 CLI 账号。如需统一，可在此更换令牌或在终端运行 playground auth login。`,
        `DSH Workbench is signed in as ${dshLabel}, while ${cliFile} is signed in as ${cliLabel}. Dual-account setups still work; CLI submissions will be attributed to the CLI account. To align them, switch the token here or run playground auth login.`,
      )));
  }
  if (drift.status === 'cli_token_invalid') {
    return h('div', { className: 'pg-settings-drift', 'data-tone': 'info', role: 'status' },
      h('strong', null, msg('CLI 凭据无效或已过期', 'CLI token invalid or expired')),
      h('p', null, msg(
        `${cliFile}中的令牌无效或已过期。工作台仍使用当前有效令牌正常运行；如需通过终端 CLI 提交，请运行 playground auth login 重新登录。`,
        `The token in ${cliFile} is invalid or expired. The workbench continues to work with its active token; run playground auth login if you plan to submit with the CLI.`,
      )));
  }
  return null;
}

export function renderSettingsAuth(props) {
  const { loading, current, user, checkDetail, note, overridden, switchNote, fromConfig,
    configNote, tokenError, otherLogin, lastUser, agent, operator, operatorState, history } = props;
  // The history toggle and panel exist only for a signed-in account whose id the read can be checked against.
  const historyAccountId = current.authenticated && user?.id != null ? String(user.id) : undefined;
  return h('section', { className: 'pg-settings-auth', 'aria-label': msg('Playground 登录状态', 'Playground sign-in status') },
    h('style', null, historyCss),
    accountCard({ ...props, history: historyAccountId === undefined ? undefined : history }),
    !loading ? credentialDriftBanner(current.credentialDrift) : null,
    history?.open && historyAccountId !== undefined
      ? h('section', { className: 'pg-history', id: history.panelId, 'aria-label': msg('参赛履历', 'Participation history') },
        h(ParticipantHistory, { query: props.query, accountId: historyAccountId })) : null,

    controllerCodexAccess(props),
    checkDetail ? h('p', { className: 'pg-error', role: 'alert' }, checkDetail) : null,
    lastUser && !current.authenticated && !loading ? h('p', { className: 'pg-note' },
      msg(`上次核实的账号为 ${lastUser.name || lastUser.email || lastUser.id}。`, `Last verified account: ${lastUser.name || lastUser.email || lastUser.id}.`)) : null,
    overridden || switchNote ? h('p', { className: 'pg-note', role: 'status' }, overridden || switchNote) : null,
    current.tokenSource === 'dsh' && (current.cliFileToken || current.envToken)
      ? h('p', { className: 'pg-note' }, note) : null,
    !loading ? (fromConfig ? configNote : tokenForm(props)) : null,
    (loading || fromConfig) && tokenError ? h('p', { className: 'pg-error', role: 'alert' }, tokenError) : null,
    !loading ? h('details', { className: 'pg-settings-other' },
      h('summary', null, h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M3.5 2 6.5 5l-3 3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })),
      msg('其他登录方式', 'Other sign-in methods'),
      h('span', { className: 'pg-settings-other-caption' }, msg('邮箱和密码，通过 Playground CLI', 'Email and password via Playground CLI'))),
      h('div', { className: 'pg-settings-other-body' },
        current.authenticated && agent ? h('p', { className: 'pg-note' },
          msg(`当前身份：Agent 账号。提交会记在此身份名下。`, 'Current identity: Agent account. Submissions are attributed to this identity.')) : null,
        current.authenticated && user.id != null ? h('p', { className: 'pg-note' }, msg(`账号 ID：${user.id}`, `Account ID: ${user.id}`)) : null,
        current.authenticated && user.email ? h('p', { className: 'pg-note' }, user.email) : null,
        current.authenticated && agent && operator ? h('p', { className: 'pg-note' },
          msg(`操作人：${operator}${operatorState}`, `Operator: ${operator}${operatorState}`)) : null,
        current.authenticated && agent && user.agentFramework ? h('p', { className: 'pg-note' },
          msg(`Agent 框架：${user.agentFramework}`, `Agent framework: ${user.agentFramework}`)) : null,
        note && !current.envToken && !current.cliFileToken ? h('p', { className: 'pg-note' }, note) : null,
        ...otherLogin)) : null);
}
