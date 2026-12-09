import { GFM, parser } from '@lezer/markdown';
import { h } from '../shared/react.js';

const grammar = parser.configure(GFM);
const slot = 'conversation.chat.reasoning.content';

const htmlNodes = new Set(['HTMLBlock', 'HTMLTag', 'CommentBlock', 'Comment', 'ProcessingInstructionBlock', 'ProcessingInstruction']);

function needsIsolation(text) {
  // GFM can linkify decoded entities, and DSH recognizes HTTP(S) inside inline code.
  if (/@|&(?:#|[a-z]\w*;)|https?:|www\.|!\[|\][(:]/i.test(text.replace(/[\\\t\r\n ]/g, ''))) return true;
  if (!/<[a-z!?/]/i.test(text)) return false;

  // A comparison such as x<y starts like a tag but has no HTML node.
  const syntax = grammar.parse(text).cursor();
  do {
    if (htmlNodes.has(syntax.name)) return true;
  } while (syntax.next());
  return false;
}

function literalBlock(value, language = '') {
  const longest = (value.match(/~+/g) || []).reduce((length, run) => Math.max(length, run.length), 2);
  const fence = '~'.repeat(longest + 1);
  return `${fence}${language}\n${value}\n${fence}`;
}

function referenceKey(label) {
  return label.slice(1, -1).trim().replace(/\s+/g, ' ').toLowerCase();
}

// Strip only parsed destinations. A bracketed expression without a definition is still text.
// Keep authored math and code verbatim. If a remaining construct could navigate, display
// that block literally so the other tables, lists and paragraphs can still use the factory.
function blockMarkdown(source, block, definitions) {
  const original = source.slice(block.from, block.to);
  if (block.name === 'LinkReference') return '';
  if (block.name === 'FencedCode' || block.name === 'CodeBlock') {
    const info = block.getChild('CodeInfo');
    const language = info && source.slice(info.from, info.to);
    const code = block.getChildren('CodeText').map(node => source.slice(node.from, node.to)).join('');
    return literalBlock(code, /^[\w+-]+$/.test(language || '') ? language : '');
  }
  if (!needsIsolation(original) && !original.includes(']')) return original;
  let cursor = block.from;
  let output = '';
  const ambiguousInline = /\$|\\[([]/;
  // GFM parses table cells independently, so math in one cell needn't protect the others.
  if (block.name === 'Table' || !ambiguousInline.test(original)) {
    block.cursor().iterate((node) => {
      if (node.name === 'TableCell' && ambiguousInline.test(source.slice(node.from, node.to))) return false;
      if (node.name !== 'Link' && node.name !== 'Image') return;
      const [open, close, destination] = node.node.getChildren('LinkMark');
      if (!open || !close) return;
      const label = source.slice(open.to, close.from);
      const ref = node.node.getChild('LinkLabel');
      const key = ref && source.slice(ref.from, ref.to);
      if (!destination && !definitions.has(referenceKey(key && key !== '[]' ? key : '[' + label + ']'))) return;
      output += source.slice(cursor, node.from) + label;
      cursor = node.to;
      return false;
    });
  }
  output += source.slice(cursor, block.to);
  return needsIsolation(output) ? undefined : output;
}

export function renderStatementBody(content, renderFactorySlot) {
  const plain = (source) => h('pre', { className: 'pg-statement' }, source);
  if (typeof renderFactorySlot !== 'function') return plain(content);
  const render = (markdown, source) => renderFactorySlot(slot, { text: markdown, running: false }, { fallback: plain(source) }) ?? plain(source);
  try {
    if (!needsIsolation(content)) return render(content, content);
    const root = grammar.parse(content).topNode;
    const definitions = new Set(root.getChildren('LinkReference').map((node) => {
      const label = node.getChild('LinkLabel');
      return referenceKey(content.slice(label.from, label.to));
    }));
    const parts = [];
    let offset = 0;
    for (let block = root.firstChild; block; block = block.nextSibling) {
      const end = block.nextSibling ? content.lastIndexOf('\n', block.nextSibling.from - 1) + 1 : content.length;
      // Give each isolated factory its original slice as fallback, including blank lines.
      const markdown = blockMarkdown(content, block, definitions);
      const source = content.slice(offset, end);
      parts.push(h('div', { key: block.from }, markdown === undefined ? plain(source) : render(markdown, source)));
      offset = end;
    }
    return parts.length ? parts : plain(content);
  } catch {
    return plain(content);
  }
}
