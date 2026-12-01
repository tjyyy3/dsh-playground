import * as React from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { msg, useThemeClass } from './preferences.js';
import { h } from './react.js';
import { taskModalCss } from './styles.js';

const repository = 'https://github.com/tjyyy3/dsh-playground';
const feedback = repository + '/issues';

export function usageSteps() {
  return h('ol', null,
    h('li', null, msg('在「赛题」浏览比赛，读完题面后点「交给主控」。', 'Browse Challenges, read a challenge statement, and select “Hand off to controller”.')),
    h('li', null, msg('首次交接时选择工作区并确认，主控会在该工作区协调赛题工作。', 'On the first handoff, choose and confirm a workspace. The controller coordinates work there.')),
    h('li', null, msg('检查方案后，在该题的任务详情点击「提交」。该任务的 Agent 会按官方要求执行并记录提交编号。', 'After checking your solution, select “Submit” in that challenge’s task details. Its agent follows the official requirements and records the submission ID.')),
    h('li', null, msg('在「提交」的「提交记录与评分」查看结果和指标。排队中的提交仍在等待评分。', 'Open Submissions and select “Submissions and scores” for results and metrics. Queued submissions are waiting for a score.')));
}

export function taskFaq() {
  return h('details', null, h('summary', null, msg('常见问题', 'Common questions')),
    h('dl', null,
      h('dt', null, msg('卡住了', 'What if the task is stuck?')),
      h('dd', null, msg('有子会话入口时打开它查看；没有入口时回主控对话核对。', 'Open the subagent chat if available. Otherwise, check with the controller.')),
      h('dt', null, msg('跑偏了', 'What if the work goes off track?')),
      h('dd', null, msg('在可续聊的子会话里纠正，或在主控对话里重新安排。', 'Correct the subagent in its chat if you can continue there, or revise the assignment in the controller chat.')),
      h('dt', null, msg('想停下', 'How do I stop the work?')),
      h('dd', null, msg('目标对话仍在运行且提供停止按钮时，在那里停止。已经发生的服务器写入不能撤回。', 'If the target chat is running and has a stop button, stop it there. Server writes that already happened cannot be undone.'))));
}

export function HelpDialog({ close, showDiagnostics }) {
  const themeClass = useThemeClass('pg-task-modal');
  const [copied, setCopied] = React.useState(null);
  const title = msg('帮助', 'Help');
  const link = (href, label) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
  return h(Modal, { open: true, headless: true, backdropBlur: true, className: themeClass, title, onClose: close },
    h('style', null, taskModalCss),
    h('header', { className: 'pg-task-header' },
      h('h2', { tabIndex: -1, 'data-modal-autofocus': true }, title),
      h('button', { type: 'button', className: 'pg-task-close', onClick: close, 'aria-label': msg('关闭帮助', 'Close help') }, '×')),
    h('div', { className: 'pg-task-body' },
      h('h3', null, msg('如何使用', 'How to use the workbench')), usageSteps(), taskFaq(),
      h('p', null, link(repository + '/blob/main/README.md#让主控处理一道题', msg('README 使用指南', 'README usage guide')),
        ' · ', link(repository + '/blob/main/guide/material-access.md', msg('材料访问说明', 'Material access guide'))),
      h('h3', null, msg('反馈', 'Feedback')),
      link(feedback, 'GitHub Issues'),
      h('input', { className: 'pg-input', readOnly: true, value: feedback, 'aria-label': msg('反馈地址', 'Feedback address') }),
      h('button', { type: 'button', className: 'pg-task-button', onClick: async () => {
        try { await navigator.clipboard.writeText(feedback); setCopied(true); }
        catch { setCopied(false); }
      } }, msg('复制反馈地址', 'Copy feedback address')),
      copied !== null && h('p', { role: 'status' }, copied ? msg('已复制反馈地址', 'Feedback address copied')
        : msg('请选择上方地址手动复制。', 'Select the address above and copy it manually.'))),
    h('footer', { className: 'pg-task-footer' }, h('button', { type: 'button', className: 'pg-task-button', onClick: showDiagnostics },
      msg('查看诊断信息', 'View diagnostics'))));
}
