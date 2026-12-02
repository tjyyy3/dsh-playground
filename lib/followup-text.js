export const explanationRequestPrefix = 'playground-explain:';

export function followupText({ operation, challengeId, attemptId }) {
  if (operation === 'explain') return `请读取赛题 ${challengeId}，用非专业也能听懂的话讲讲：它在科学上问什么、要交什么、怎么评分、需要哪些准备。区分题面要求和你的建议，没有依据的写"未知"。只讲解，不派工，不改文件，不提交。`;
  if (operation === 'check') return '请按本题当前题面列出要交什么。逐项写出已有的文件、能确认的缺项和暂时无法核实的部分。只在已允许的范围内核对，并在本对话里回复。不要改文件、打包、创建提交或上传。';
  if (operation === 'analyze') return `请读取本任务提交 #${attemptId} 的可见评测结果，先用通俗的话解释分数和原因，指出证据不足之处，再提出可验证的修改计划。只在本对话里回复，等我确认后再改。不要提交、重评、重传或 fork。`;
}
