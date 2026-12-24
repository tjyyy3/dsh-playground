import { useState } from 'react';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { authoringStarterCss } from './styles.js';

export function AuthoringStarterDock({ sessionId, session, useProjection, initializeDraft }) {
  usePluginLanguage();
  const marker = useProjection('playgroundAuthoring');
  const controller = useProjection('playgroundController');
  const task = useProjection('playgroundTask');
  const [blocked, setBlocked] = useState(null);
  if (!sessionId || marker?.sessionId !== sessionId || controller || task?.task
    || !session?.blank || session.running || session.promptAttempted) return null;

  const starters = [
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
  return h('div', { className: 'pg-author-starters', role: 'group', 'aria-label': msg('出题起步语句', 'Task authoring starters') },
    h('style', null, authoringStarterCss),
    starters.map(([label, prompt]) => h('button', {
      key: label, type: 'button', 'aria-description': prompt,
      onClick: () => setBlocked(initializeDraft(sessionId, prompt) === 'applied' ? null : sessionId),
    }, label)),
    blocked === sessionId ? h('span', { role: 'status' }, msg('暂时无法预填，请稍后重试。', 'The composer is unavailable. Try again shortly.')) : null);
}
