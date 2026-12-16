import { msg } from '../shared/preferences.js';
import { cleanCaption, currentReply, historicalExcerpt } from './task-evidence.js';

const HOST_FAILURE_CAPTIONS = new Map([
  ['已中止', 'Aborted'],
  ['达到输出上限', 'Output limit reached'],
  ['拒绝执行', 'Task refused'],
  ['运行出错', 'Run failed'],
]);

const HOST_PHASE_CAPTIONS = new Map([
  ['运行中', 'Running'],
  ['暂时空闲', 'Idle'],
  ['正在调用工具', 'Calling tool'],
  ['工具已返回', 'Tool returned'],
]);

const HOST_STATE_CAPTIONS = new Map([
  ...HOST_FAILURE_CAPTIONS,
  ...HOST_PHASE_CAPTIONS,
  ['运行已结束', 'Run ended'],
  ['已收到历史结果', 'Received a previous result'],
  ['状态待确认', 'Status unconfirmed'],
  ['主控直做', 'Handled directly by controller'],
  ['独立参赛任务', 'Standalone challenge task'],
  ['自动识别的独立对话', 'Auto-recognized standalone chat'],
]);

export function localizeCaption(caption) {
  const text = caption?.text;
  if (typeof text !== 'string' || !text) return '';
  if (caption.source !== 'host') return text;
  if (text.startsWith('上次运行：')) {
    const rest = text.slice('上次运行：'.length);
    const english = HOST_FAILURE_CAPTIONS.get(rest);
    if (english) return msg(text, `Previous run: ${english}`);
  }
  const separator = text.indexOf(' · ');
  if (separator > 0) {
    const base = text.slice(0, separator);
    const detail = text.slice(separator + 3);
    const english = HOST_PHASE_CAPTIONS.get(base);
    if (english) return msg(text, `${english} · ${detail}`);
  }
  const english = HOST_STATE_CAPTIONS.get(text);
  return english ? msg(text, english) : text;
}

export function taskCaption(row) {
  const captionText = localizeCaption(row.caption);
  const isGenericHistorical = row.state === 'settled'
    && (!captionText || captionText === '已收到历史结果' || captionText === 'Received a previous result');
  const historical = isGenericHistorical && row.terminalText ? historicalExcerpt(row.terminalText) : '';
  return cleanCaption(historical || captionText || currentReply(row) || (row.terminalText
    ? msg('保留了历史报告，本轮情况待核实', 'Historical report available; current run unverified')
    : msg('暂无任务摘要', 'No task summary available')));
}
