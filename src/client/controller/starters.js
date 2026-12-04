import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';

const StarterScope = createContext(null);

function starterSuggestions() {
  return [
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
}

export function ControllerStarterScope({ sessionId, enabled, initializeDraft, children }) {
  const identity = useMemo(() => ({}), [sessionId, enabled, initializeDraft]);
  const [previews, setPreviews] = useState([]);
  const preview = previews.findLast((item) => item.identity === identity);
  const value = enabled ? { sessionId, identity, initializeDraft, preview, setPreviews } : null;
  return h(StarterScope.Provider, { value }, children);
}

export function ControllerStarterPreview({ sessionId }) {
  const scope = useContext(StarterScope);
  const active = Boolean(scope && scope.sessionId === sessionId);
  const preview = active && scope.preview;
  const ref = useRef(null);
  useLayoutEffect(() => {
    const overlay = ref.current;
    const card = overlay?.closest('[data-composer-card]');
    const anchor = overlay?.closest('[data-composer-overlay]');
    const editor = card?.querySelector('[data-composer-input]');
    const viewport = editor?.closest('[data-input-scroll]');
    if (!anchor || !viewport) return;
    const browser = overlay.ownerDocument.defaultView;
    const place = () => {
      const origin = anchor.getBoundingClientRect();
      const bounds = editor.getBoundingClientRect();
      const style = browser.getComputedStyle(editor);
      const left = Number.parseFloat(style.paddingLeft) || 0;
      const right = Number.parseFloat(style.paddingRight) || 0;
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      overlay.style.left = (bounds.left - origin.left + left) + 'px';
      overlay.style.width = Math.max(0, bounds.width - left - right) + 'px';
      overlay.style.fontSize = style.fontSize;
      overlay.style.lineHeight = style.lineHeight;
      overlay.style.top = (viewport.getBoundingClientRect().top + paddingTop - origin.top) + 'px';
      // Reserve enough space for any starter before hover, so the dock and toolbar stay put.
      card.style.setProperty('--pg-starter-preview-space', (overlay.offsetHeight + paddingTop) + 'px');
      overlay.dataset.positioned = '';
    };
    place();
    const observer = new browser.ResizeObserver(place);
    observer.observe(card);
    observer.observe(editor);
    observer.observe(viewport);
    observer.observe(overlay);
    return () => {
      observer.disconnect();
      delete overlay.dataset.positioned;
      card.style.removeProperty('--pg-starter-preview-space');
    };
  }, [active]);
  return active ? h('span', { ref, className: 'pg-starter-preview',
    'data-previewing': Boolean(preview), 'aria-hidden': true },
    starterSuggestions().map(([label, prompt]) => h('span', { key: label, 'data-visible': preview?.label === label }, prompt))) : null;
}

export function ControllerStarterDock({ sessionId, input }) {
  const scope = useContext(StarterScope);
  const requestScope = useRequestScope([scope?.identity, sessionId]);
  const [feedback, setFeedback] = useState(null);
  const dock = useRef(null);
  const matchesSession = Boolean(scope && scope.sessionId === sessionId);
  const previewing = matchesSession && Boolean(scope.preview);
  useLayoutEffect(() => {
    const seat = dock.current?.closest('[data-composer-seat]');
    if (!previewing || !seat) return;
    const onKeyDown = (event) => {
      const editor = event.target?.closest?.('[data-composer-input]');
      const plainKey = !event.isComposing && event.keyCode !== 229
        && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
      if (event.key !== 'Escape') {
        if (!editor || ['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)) return;
        scope.setPreviews([]);
        if (event.key === 'Enter' && plainKey) {
          // Reveal the draft before an Enter gesture can send its previously hidden text.
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (!plainKey || event.repeat || (!editor && !event.target?.closest?.('.pg-starter-options'))) return;
      // DSH's window shortcut ignores a consumed Escape, so dismissal cannot arm Stop.
      event.preventDefault();
      scope.setPreviews([]);
    };
    const revealDraft = (event) => {
      if (event.target?.closest?.('[data-composer-input]')) scope.setPreviews([]);
    };
    seat.addEventListener('keydown', onKeyDown, true);
    seat.addEventListener('beforeinput', revealDraft, true);
    return () => {
      seat.removeEventListener('keydown', onKeyDown, true);
      seat.removeEventListener('beforeinput', revealDraft, true);
    };
  }, [scope?.identity, previewing]);
  if (!matchesSession) return null;
  const selection = feedback?.identity === scope.identity ? feedback : null;
  const fallback = selection && !['applied', 'appended', 'replaced', 'unchanged', 'unchanged-with-copy'].includes(selection.result);
  const offerCopy = fallback || selection?.copyAvailable;
  const filled = msg('已填入草稿，可编辑后发送。', 'Draft filled. Edit it before sending.');
  const unchanged = msg('已保留当前草稿。', 'Current draft kept.');
  const status = {
    applied: filled,
    replaced: filled,
    unchanged,
    'unchanged-with-copy': unchanged,
    appended: msg('已在原草稿末尾追加建议。', 'Suggestion appended to your draft.'),
    preserved: msg('已保留原草稿。', 'Your existing draft was kept.'),
    stale: msg('主控对话已切换。', 'The controller chat changed.'),
    blocked: msg('输入框暂时无法预填。', 'The composer is temporarily unavailable.'),
  };
  const showPreview = (label, source) => scope.setPreviews((current) => [
    ...current.filter((item) => item.source !== source), { identity: scope.identity, label, source },
  ]);
  const hidePreview = (label, source) => scope.setPreviews((current) =>
    current.filter((item) => item.source !== source || item.identity !== scope.identity || item.label !== label));
  const copySuggestion = async () => {
    const request = requestScope.begin('copy');
    if (!request) return;
    try {
      await navigator.clipboard.writeText(selection.prompt);
      if (request.isCurrent()) setFeedback((current) => current === selection ? { ...selection, copied: true } : current);
    } catch {
      if (request.isCurrent()) setFeedback((current) => current === selection ? { ...selection, copied: false } : current);
    } finally {
      request.finish();
    }
  };
  return h('div', { className: 'pg-starter-seat' }, h('div', { ref: dock, className: 'pg-controller-starters' },
    h('div', { className: 'pg-starter-options', role: 'group', 'aria-label': msg('起步语句', 'Conversation starters') },
      starterSuggestions().map(([label, prompt]) => h('button', { key: label, type: 'button', className: 'pg-starter-button', 'aria-description': prompt,
        onPointerEnter: (event) => { if (event.pointerType !== 'touch') showPreview(label, 'pointer'); },
        onPointerLeave: () => hidePreview(label, 'pointer'),
        onFocus: (event) => { if (event.currentTarget.matches(':focus-visible')) showPreview(label, 'keyboard'); },
        onBlur: () => hidePreview(label, 'keyboard'),
        onClick: () => {
          requestScope.abort('copy');
          scope.setPreviews([]);
          const result = scope.initializeDraft(sessionId, prompt);
          const copyAvailable = Boolean(input?.attachmentIds?.length) || result === 'appended' || result === 'unchanged-with-copy';
          setFeedback({ identity: scope.identity, prompt, result, copyAvailable });
        } }, label))),
    h('span', { className: fallback ? undefined : 'pg-sr-only', role: 'status' }, selection && status[selection.result]),
    offerCopy && h('div', { className: 'pg-starter-copy' },
      h('button', { type: 'button', className: 'pg-starter-button pg-starter-copy-button', onClick: copySuggestion }, msg('复制建议', 'Copy suggestion')),
      h('span', { role: 'status' }, selection.copied === true ? msg('已复制。', 'Copied.')
        : selection.copied === false ? msg('请选中建议文字复制。', 'Select the suggestion text and copy it.') : null),
      selection.copied === false ? h('span', { className: 'pg-starter-copy-text' }, selection.prompt) : null)));
}
