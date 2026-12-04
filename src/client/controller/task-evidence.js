export function taskEvidence({ state, liveEnd, terminalText }) {
  if (state === 'running' || liveEnd) return 'host';
  return terminalText ? 'report' : 'none';
}

export function currentReply(row) {
  if (row.state !== 'ended') return '';
  return (row.liveEnd?.lastAssistantMessage ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string' && part.text.trim())
    .map((part) => part.text).join('\n');
}
