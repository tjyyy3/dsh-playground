import { msg } from '../shared/preferences.js';
import { cleanCaption, currentReply, historicalExcerpt } from './task-evidence.js';

export function taskCaption(row) {
  const captionText = row.caption?.text;
  const isGenericHistorical = row.state === 'settled'
    && (!captionText || captionText === '已收到历史结果' || captionText === 'Received a previous result');
  const historical = isGenericHistorical && row.terminalText ? historicalExcerpt(row.terminalText) : '';
  return cleanCaption(historical || captionText || currentReply(row) || (row.terminalText
    ? msg('保留了历史报告，本轮情况待核实', 'Historical report available; current run unverified')
    : msg('暂无任务摘要', 'No task summary available')));
}
