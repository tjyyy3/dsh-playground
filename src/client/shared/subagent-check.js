import { msg } from './preferences.js';

export function subagentCheck(workspace, inspection) {
  if (!workspace) return { detail: msg('选择工作区后检查', 'Select a workspace to check') };
  if (inspection?.codex === 'registered') return {
    ready: true, detail: msg('已检测到 Codex 提供方', 'Codex provider detected'),
  };
  if (inspection?.codex === 'unavailable') return {
    status: msg('待核实', 'Unverified'),
    detail: msg('未检测到 Codex 提供方。能否改用 DSH 子智能体，取决于主控所用的 DSH 模式。请核对主控是否使用支持子智能体的模式，例如标准模式。',
      'No Codex provider detected. Check whether the controller’s DSH mode supports subagents, for example Standard mode.'),
  };
  return { detail: msg('尚无检查结果，请检查或重试。', 'No result yet. Run the check or retry.') };
}
