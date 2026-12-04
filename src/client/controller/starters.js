import { useState } from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';

export function ControllerStarters({ expectedId, initializeDraft }) {
  const [feedback, setFeedback] = useState(null);
  const suggestions = [
    [msg('读懂赛题', 'Explain the challenge'),
      msg('请用通俗的话讲讲赛题［题号］在研究什么、要交什么。', 'In plain language, what is challenge [challenge ID] investigating, and what do I need to submit?')],
    [msg('先审计划', 'Review the plan first'),
      msg('请先为赛题［题号］列出假设、方法和验证计划。等我确认后再派工或改文件。', 'For challenge [challenge ID], outline the assumptions, methods and validation plan. Wait for my confirmation before assigning work or changing files.')],
    [msg('补充专业判断', 'Add domain insight'),
      msg('我想补充一个专业判断：……。它适用于……，可以用……检验。', 'My hypothesis is [hypothesis]. It applies under [conditions] and could be tested using [method].')],
    [msg('复核结果', 'Review results'),
      msg('请复核赛题［题号］目前的结果，列出可疑之处和证据。先把意见给我，等我确认后再改动。', 'Review the current results for challenge [challenge ID] and list any questionable findings with their evidence. Report back and wait for my confirmation before making changes.')],
    [msg('了解进度', 'Check progress'),
      msg('赛题［题号］进行到哪一步了？哪些结论已核实，哪里需要我决定？', 'How far along is challenge [challenge ID]? Which conclusions have been verified, and what decisions do you need from me?')],
  ];
  const selection = feedback?.initializeDraft === initializeDraft ? feedback : null;
  const fallback = selection && selection.result !== 'applied';
  const status = {
    applied: msg('已填入草稿，可编辑后发送。', 'Draft filled. Edit it before sending.'),
    preserved: msg('已保留原草稿。', 'Your existing draft was kept.'),
    stale: msg('主控对话已切换，请手动复制建议。', 'The controller chat changed. Copy the suggestion to use it.'),
    blocked: msg('输入框暂时无法预填，请手动复制建议。', 'The composer is unavailable. Copy the suggestion to use it.'),
  };
  return h('div', { className: 'pg-controller-starters' },
    h('div', { className: 'pg-starter-options', role: 'group', 'aria-label': msg('起步语句', 'Conversation starters') },
      suggestions.map(([label, prompt]) => h('button', { key: label, type: 'button', className: 'pg-button', title: prompt,
        onClick: () => setFeedback({ initializeDraft, prompt, result: initializeDraft(expectedId, prompt) }) }, label))),
    h('span', { role: 'status' }, selection && status[selection.result]),
    fallback && h('div', { className: 'pg-starter-copy' },
      h('span', null, selection.prompt),
      h('button', { type: 'button', className: 'pg-button', onClick: async () => {
        let copied;
        try { await navigator.clipboard.writeText(selection.prompt); copied = true; }
        catch { copied = false; }
        setFeedback((current) => current === selection ? { ...selection, copied } : current);
      } }, msg('复制建议', 'Copy suggestion')),
      h('span', { role: 'status' }, selection.copied === true ? msg('已复制。', 'Copied.')
        : selection.copied === false ? msg('请选中建议文字复制。', 'Select the suggestion text and copy it.') : null)));
}
