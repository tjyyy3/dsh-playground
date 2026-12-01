import { msg } from '../shared/preferences.js';

export function taskHelp() {
  return [
    msg('卡住了？有子会话入口时打开查看，否则回主控对话核对。', 'Stuck? Open the child chat if available, or check with the controller.'),
    msg('跑偏了？在可续聊的子会话里纠正，或在主控对话里重新安排。', 'Off track? Correct the work in a continuable child chat or revise the plan with the controller.'),
    msg('想停下？目标对话仍在运行且提供停止按钮时，在那里停止。已经发生的服务器写入不能撤回。', 'Want to stop? Use Stop in the running chat if available. Completed server writes cannot be undone.'),
  ];
}
