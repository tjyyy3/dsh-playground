export function taskEvidence({ state, liveEnd, terminalText, source }) {
  if (state === 'running' || liveEnd || source === 'controller-direct' || source === 'standalone') return 'host';
  return terminalText ? 'report' : 'none';
}

export function currentReply(row) {
  if (row.state !== 'ended') return '';
  return (row.liveEnd?.lastAssistantMessage ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string' && part.text.trim())
    .map((part) => part.text).join('\n');
}

export function cleanCaption(text) {
  let out = String(text ?? '')
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '');
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(/!?\[([^\]]+)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, '$1')
      .replace(/(\*\*|__)(.*?)\1/gs, '$2')
      .replace(/`+([^`]*?)`+/g, '$1');
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function historicalExcerpt(text) {
  const lines = String(text ?? '').trim().split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/);
  const hasClosingMessage = lines[1]?.trim() === 'Its closing message:';
  if ((hasClosingMessage && /^Background subagent \S+ finished\.$/.test(lines[0]))
    || /^Background subagent \S+ (?:finished(?: and will do no further work unless you send it more\.|\. It cannot receive follow-up messages\.)|(?:was stopped|ran out of room|failed|ended abnormally \([^)]+\)) before it finished\.|declined the task\.)$/.test(lines[0])) {
    if (!hasClosingMessage) return '';
    lines.splice(0, 2);
  }
  for (const line of lines) {
    const plain = cleanCaption(line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s*)/, '')).trim();
    if (!plain || /^(?:`{3,}|~{3,})/.test(plain) || /^[\s#*>_`~+\-]+$/.test(plain) || /^\d+[.)]$/.test(plain)) continue;
    const chars = Array.from(plain);
    return chars.length > 140 ? `${chars.slice(0, 139).join('')}…` : chars.join('');
  }
  return '';
}
