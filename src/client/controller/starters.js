import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { h } from '../shared/react.js';
import { msg } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';

const StarterScope = createContext(null);

export function ControllerStarterScope({ sessionId, enabled, initializeDraft, children }) {
  const identity = useMemo(() => ({}), [sessionId, enabled, initializeDraft]);
  const [preview, setPreview] = useState(null);
  const value = enabled ? { sessionId, identity, initializeDraft, preview, setPreview } : null;
  return h(StarterScope.Provider, { value }, children);
}

export function ControllerStarterPreview({ sessionId }) {
  const scope = useContext(StarterScope);
  const preview = scope && scope.sessionId === sessionId && scope.preview?.identity === scope.identity ? scope.preview : null;
  const ref = useRef(null);
  useLayoutEffect(() => {
    const overlay = ref.current;
    const card = overlay?.closest('[data-composer-card]');
    const anchor = overlay?.closest('[data-composer-overlay]');
    const editor = card?.querySelector('[data-composer-input]');
    const dock = card?.closest('[data-composer-seat]')?.querySelector('.pg-controller-starters');
    if (!anchor || !editor?.isContentEditable || !dock) return;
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
      overlay.dataset.positioned = 'inline';
      if (preview.hasDraft || overlay.offsetHeight > editor.clientHeight - paddingTop) {
        // A preview that doesn't fit the editor floats above the starters without moving the dock.
        overlay.dataset.positioned = 'above';
        overlay.style.top = (dock.getBoundingClientRect().top - origin.top - overlay.offsetHeight - 6) + 'px';
      } else {
        overlay.style.top = (bounds.top - origin.top + paddingTop) + 'px';
      }
    };
    place();
    const observer = new browser.ResizeObserver(place);
    observer.observe(card);
    observer.observe(editor);
    observer.observe(dock);
    return () => { observer.disconnect(); delete overlay.dataset.positioned; };
  }, [preview]);
  return preview ? h('span', { ref, className: 'pg-starter-preview', 'aria-hidden': true }, preview.prompt) : null;
}

export function ControllerStarterDock({ sessionId, input }) {
  const scope = useContext(StarterScope);
  const requestScope = useRequestScope([scope?.identity, sessionId]);
  const [feedback, setFeedback] = useState(null);
  const hasDraft = Boolean(input?.draft || input?.occurrences?.length);
  useLayoutEffect(() => {
    if (!scope || scope.sessionId !== sessionId) return;
    scope.setPreview((current) => current?.identity === scope.identity && current.hasDraft !== hasDraft
      ? { ...current, hasDraft } : current);
  }, [scope?.identity, sessionId, hasDraft]);
  if (!scope || scope.sessionId !== sessionId) return null;
  const suggestions = [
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
  const selection = feedback?.identity === scope.identity ? feedback : null;
  const fallback = selection && !['applied', 'appended'].includes(selection.result);
  const offerCopy = fallback || selection?.copyAvailable;
  const status = {
    applied: msg('已填入草稿，可编辑后发送。', 'Draft filled. Edit it before sending.'),
    appended: msg('已在原草稿末尾追加建议。', 'Suggestion appended to your draft.'),
    preserved: msg('已保留原草稿。', 'Your existing draft was kept.'),
    stale: msg('主控对话已切换。', 'The controller chat changed.'),
    blocked: msg('输入框暂时无法预填。', 'The composer is temporarily unavailable.'),
  };
  const showPreview = (label, prompt, source) => scope.setPreview({
    identity: scope.identity, label, prompt, source, hasDraft,
  });
  const hidePreview = (label, source) => scope.setPreview((current) =>
    current?.identity === scope.identity && current.label === label && current.source === source ? null : current);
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
  return h('div', { className: 'pg-controller-starters' },
    h('div', { className: 'pg-starter-options', role: 'group', 'aria-label': msg('起步语句', 'Conversation starters') },
      suggestions.map(([label, prompt]) => h('button', { key: label, type: 'button', className: 'pg-starter-button', 'aria-description': prompt,
        onPointerEnter: (event) => { if (event.pointerType !== 'touch') showPreview(label, prompt, 'pointer'); },
        onPointerLeave: () => hidePreview(label, 'pointer'),
        onFocus: (event) => { if (event.currentTarget.matches(':focus-visible')) showPreview(label, prompt, 'keyboard'); },
        onBlur: () => hidePreview(label, 'keyboard'),
        onKeyDown: (event) => { if (event.key === 'Escape') scope.setPreview(null); },
        onClick: () => {
          requestScope.abort('copy');
          scope.setPreview(null);
          const result = scope.initializeDraft(sessionId, prompt);
          const copyAvailable = hasDraft || Boolean(input?.attachmentIds?.length) || result === 'appended';
          setFeedback({ identity: scope.identity, prompt, result, copyAvailable });
        } }, label))),
    h('span', { className: fallback ? undefined : 'pg-starter-announcement', role: 'status' }, selection && status[selection.result]),
    offerCopy && h('div', { className: 'pg-starter-copy' },
      h('button', { type: 'button', className: 'pg-starter-button pg-starter-copy-button', onClick: copySuggestion }, msg('复制建议', 'Copy suggestion')),
      h('span', { role: 'status' }, selection.copied === true ? msg('已复制。', 'Copied.')
        : selection.copied === false ? msg('请选中建议文字复制。', 'Select the suggestion text and copy it.') : null),
      selection.copied === false ? h('span', { className: 'pg-starter-copy-text' }, selection.prompt) : null));
}
