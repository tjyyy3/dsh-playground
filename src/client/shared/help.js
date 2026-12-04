import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { repository, useFeedbackLink } from './feedback.js';
import { msg, useThemeClass } from './preferences.js';
import { h } from './react.js';
import { taskModalCss } from './styles.js';

const helpCss = `
  .pg-help-dialog .pg-task-header{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding-inline-end:64px}
  .pg-help-dialog .pg-task-header h2{padding:0}
  .pg-help-dialog .pg-task-body{display:block;padding-block:16px 20px;font-size:13px;line-height:1.55}
  .pg-help-dialog a{color:var(--pg-accent-strong);text-underline-offset:.18em}
  .pg-help-dialog :is(a,summary,input):focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-help-dialog .pg-help-workflow{margin:0 0 10px}
  .pg-help-dialog .pg-help-steps{margin:0 0 12px;padding-inline-start:22px}
  .pg-help-dialog .pg-help-steps li+li{margin-block-start:6px}
  .pg-help-dialog .pg-help-steps li::marker{color:var(--pg-muted)}
  .pg-help-dialog summary{width:fit-content;cursor:pointer;font-weight:600}
  .pg-help-dialog dl{margin:6px 0 0;padding-inline-start:18px}
  .pg-help-dialog dt{font-weight:600}
  .pg-help-dialog dd{margin:0 0 6px;color:var(--pg-muted)}
  .pg-help-dialog .pg-help-docs{display:flex;flex-wrap:wrap;gap:4px 16px;margin:12px 0 0;padding-top:10px;border-top:1px solid var(--pg-line)}
  .pg-help-dialog .pg-feedback-status{color:var(--pg-muted)}
  .pg-help-dialog .pg-feedback-status:not(:empty){margin-bottom:8px}
  .pg-help-dialog .pg-feedback-address{width:100%;margin-bottom:12px;user-select:text}
`;

export function usageSteps() {
  return h('ol', { className: 'pg-help-steps' },
    h('li', null, h('strong', null, msg('选赛题', 'Choose a challenge')), ' ',
      msg('在「赛题」浏览比赛，读完题面后点「交给主控」。', 'Browse Challenges, read a challenge statement, and select “Hand off to controller”.')),
    h('li', null, h('strong', null, msg('选工作区', 'Choose a workspace')), ' ',
      msg('首次交接时选择工作区并确认，主控会在该工作区协调赛题工作。', 'On the first handoff, choose and confirm a workspace. The controller coordinates work there.')),
    h('li', null, h('strong', null, msg('提交方案', 'Submit your solution')), ' ',
      msg('检查方案后，在该题的任务详情点击「提交」。该任务的 Agent 会按官方要求执行并记录提交编号。', 'After checking your solution, select “Submit” in that challenge’s task details. Its agent follows the official requirements and records the submission ID.')),
    h('li', null, h('strong', null, msg('查评分', 'Check your score')), ' ',
      msg('在「提交」的「提交记录与评分」查看结果和指标。排队中的提交仍在等待评分。', 'Open Submissions and select “Submissions and scores” for results and metrics. Queued submissions are waiting for a score.')));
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

export function HelpDialog({ close }) {
  const themeClass = useThemeClass('pg-task-modal pg-help-dialog');
  const feedback = useFeedbackLink();
  const title = msg('帮助', 'Help');
  const externalLink = { target: '_blank', rel: 'noopener noreferrer' };
  return h(Modal, { open: true, headless: true, backdropBlur: true, className: themeClass, title, onClose: close },
    h('style', null, taskModalCss + helpCss),
    h('header', { className: 'pg-task-header' },
      h('h2', { tabIndex: -1, 'data-modal-autofocus': true }, title),
      feedback.link,
      h('button', { type: 'button', className: 'pg-task-close', onClick: close, 'aria-label': msg('关闭帮助', 'Close help') }, '×')),
    h('div', { className: 'pg-task-body' },
      feedback.fallback,
      h('p', { className: 'pg-help-workflow' }, msg(
        '你选题、补充假设和验证标准，并检查结果。主控负责读题和分派，子智能体在所选工作区执行。需要评测时，由你向该题任务明确提出提交。',
        'You choose the challenge, supply hypotheses and validation criteria, and check the results. The controller reads the challenge and assigns work. Subagents work in the selected workspace. When you want an evaluation, ask that challenge’s task to submit.')),
      usageSteps(), taskFaq(),
      h('p', { className: 'pg-help-docs' },
        h('a', { ...externalLink, href: repository + '/blob/main/README.md#让主控处理一道题' }, msg('README 使用指南', 'README usage guide')),
        h('a', { ...externalLink, href: repository + '/blob/main/guide/material-access.md' }, msg('材料访问说明', 'Material access guide')))));
}
