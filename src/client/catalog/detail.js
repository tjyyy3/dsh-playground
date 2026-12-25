import { SotaSummary } from '../controller/sota-frontier.js';
import { currentLanguage, msg } from '../shared/preferences.js';
import * as React from 'react';
import { useDrawerFocus } from '../shared/drawer.js';
import { locales } from '../shared/locale.js';
import { h } from '../shared/react.js';
import { BookmarkButton } from '../shared/bookmarks.js';
import { openWebButton, statusTone } from '../shared/display.js';
import { challengeDetailCss } from './styles.js';
import { challengeLifecycleNotice } from './lifecycle.js';
import { revisitFromProgress } from './progress.js';
import { publicDiscussUrl } from '../../../lib/links.js';
import { detectStatementLimit } from '../../../lib/submission/policy.js';

const TABBABLE_SELECTOR = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

function focusNextDrawerControl(dialog, moreEl, triggerEl) {
  if (!dialog?.querySelectorAll || !triggerEl) return false;
  const items = [...dialog.querySelectorAll(TABBABLE_SELECTOR)].filter((node) => {
    if (node.tabIndex === -1) return false;
    if (typeof node.getClientRects === 'function' && !node.getClientRects().length) return false;
    if (node !== triggerEl && moreEl?.contains?.(node)) return false;
    return true;
  });
  const index = items.indexOf(triggerEl);
  if (index === -1 || items.length <= 1) return false;
  items[(index + 1) % items.length]?.focus?.();
  return true;
}

// Right-side drawer for one catalog challenge. It reads the detail once when it opens, through the
// session-free query service, so opening it writes nothing into any conversation. Closing aborts the read.
function directControllerSuffix(direct) {
  return direct?.controllerCount >= 2 && Number.isInteger(direct.controllerIndex) ? ` #${direct.controllerIndex}` : '';
}

function DispatchChallengeButton({ challenge, handoff, beforeDispatch, primary = false, allowDirect = false, contentGated = false }) {
  const busy = ['sending', 'initializing', 'opening'].includes(handoff.state?.phase);
  const gated = contentGated || handoff.gatedIds?.has(String(challenge.id)) === true;
  const direct = !gated && allowDirect && handoff.direct ? handoff.direct : null;
  const suffix = directControllerSuffix(direct);
  const { revisit } = challenge;
  const label = gated
    ? msg('题面需要权限', 'Statement access required')
    : busy && handoff.state.challenge?.id === String(challenge.id)
      ? msg('正在交接…', 'Handing off…')
      : revisit ? msg('继续交给主控（预填）', 'Continue in controller (prefill)')
      : direct ? msg(`交给 ${direct.workspaceName} 主控${suffix}`, `Hand off to ${direct.workspaceName} controller${suffix}`)
      : msg('交给主控', 'Hand off to controller');
  const title = [
    !gated && revisit && msg('仅预填主控输入框，不会自动发送。', 'Prefill the controller composer without sending.'),
    direct && (revisit
      ? msg(`工作区「${direct.workspaceName}」主控${suffix}`, `Workspace “${direct.workspaceName}” controller${suffix}`)
      : msg(`直接交给工作区「${direct.workspaceName}」主控${suffix}`, `Hand off directly to workspace “${direct.workspaceName}” controller${suffix}`)),
    direct?.workspacePath,
    direct?.sessionId,
  ].filter(Boolean).join('\n') || undefined;
  return h('button', {
    type: 'button',
    className: primary ? 'pg-button pg-primary pg-detail-dispatch' : 'pg-button pg-list-action',
    disabled: gated,
    title,
    'aria-haspopup': direct ? undefined : 'dialog',
    'aria-disabled': busy || gated || undefined,
    onClick: (event) => {
      if (busy || gated || handoff.gatedIds?.has(String(challenge.id))) return;
      event?.currentTarget?.focus();
      beforeDispatch?.();
      const payload = { id: String(challenge.id), title: msg(challenge.titleZh || challenge.title, challenge.title || challenge.titleZh) || String(challenge.id),
        ...(revisit && { revisit }) };
      return direct ? handoff.start(payload, { direct: true }) : handoff.start(payload);
    },
  }, primary ? h('span', { className: 'pg-detail-dispatch-label' }, label) : label);
}

function overviewSection(title, children) {
  return h('section', { className: 'pg-detail-section', 'aria-label': title },
    h('h4', { className: 'pg-detail-rule' }, title), children);
}

function missingDetail(text) {
  return h('p', { className: 'pg-detail-note' }, h('span', { 'aria-hidden': true }, 'ⓘ'), text);
}

const roundClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function renderMarkdown(text, fallback, renderFactorySlot) {
  if (typeof renderFactorySlot === 'function') {
    try {
      return renderFactorySlot('conversation.chat.reasoning.content', { text, running: false }, { fallback }) || fallback;
    } catch { /* Keep text readable when the host content factory is unavailable. */ }
  }
  return fallback;
}

function challengeOverview(detail, progress, renderFactorySlot) {
  const content = !detail.contentGated && typeof detail.content === 'string' ? detail.content : '';
  const firstParagraph = content.trim().split(/\r?\n\s*\r?\n/, 1)[0] || '';
  const excerpt = Array.from(firstParagraph);
  const summary = !detail.contentGated && !/^#{1,6}\s+/.test(firstParagraph) && excerpt.length
    ? (excerpt.length > 240 ? `${excerpt.slice(0, 240).join('')}…` : firstParagraph)
    : '';
  const { workspace, submissions, partial } = progress || {};
  const { controllers, running, unknown, participation } = workspace || {};
  const controllerLabel = running ? msg(`主控任务 · ${running} 个运行中`, `Controller tasks · ${running} running`)
    : unknown ? msg('主控任务 · 状态未知', 'Controller tasks · Status unknown') : msg('主控任务', 'Controller tasks');
  let deadline;
  if (detail.roundEndAt) {
    const parts = Object.fromEntries(roundClock.formatToParts(new Date(detail.roundEndAt)).map(({ type, value }) => [type, value]));
    deadline = msg(`本轮截止：${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute}（北京时间）`,
      `Round deadline: ${parts.month}/${parts.day} ${parts.hour}:${parts.minute} (Beijing time)`);
  }
  const limit = detectStatementLimit(content);
  const scope = limit?.period === 'day' ? msg('每天', ' per day') : limit?.period === 'total' ? msg('累计', ' in total') : '';
  const submissionCount = partial && submissions !== undefined ? `≥ ${submissions}` : submissions ?? '—';
  const metric = (label, value) => h('div', null, h('dt', null, label), h('dd', null, value));
  return [
    summary ? h('div', { key: 'summary', className: 'pg-detail-summary pg-statement-body', 'aria-label': msg('摘要', 'Summary') },
      renderMarkdown(summary, h('p', { className: 'pg-detail-summary' }, summary), renderFactorySlot)) : null,
    detail.contentGated === true ? h('div', { key: 'rules' }, overviewSection(msg('评分和交付', 'Scoring and deliverables'),
      h('p', { className: 'pg-note' }, msg('题面需要权限，请在网页中查看', 'Access is required. Open the statement on the web.')))) : null,
    deadline && h('p', { key: 'deadline' }, h('time', { dateTime: detail.roundEndAt }, deadline)),
    h('div', { key: 'quota', 'aria-label': msg('提交次数上限', 'Submission limit') }, missingDetail(limit
      ? msg(`题面写明${scope}最多提交 ${limit.limit} 次。`, `The statement specifies a limit of ${limit.limit} submissions${scope}.`)
      : msg('未查到提交次数上限。题面写明或平台返回上限后，这里会标出来源。', 'No submission limit was found. Its source will be shown once available in the statement or from the platform.'))),
    progress && h('div', { key: 'progress', className: 'pg-detail-progress-grid' },
      overviewSection(msg('我的进度 · 当前账号', 'My progress · Current account'),
        h('dl', { className: 'pg-detail-progress' }, metric(msg('累计提交', 'Lifetime submissions'), submissionCount))),
      overviewSection(msg('本地任务', 'Local tasks'), h('dl', { className: 'pg-detail-progress' },
        metric(controllerLabel, controllers || '—'), metric(msg('参赛任务', 'Participation tasks'), participation || '—')))),
  ];
}

function ChallengeDetailDrawer({ challenge, query, renderFactorySlot, handoff, requestTask, onRequestSubmit, requestSubmitDisabled, onReturnToChat, competition, group, contestStatus, contestEndAt, progress, account, baseUrl, close, focusFallback, initialTab = 'overview' }) {
  const [detail, setDetail] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const initialSection = ['statement', 'resources'].includes(initialTab) ? initialTab : 'overview';
  const [activeSection, setActiveSection] = React.useState(initialSection);
  const bodyRef = React.useRef(null);
  const moreRef = React.useRef(null);
  const moreTriggerRef = React.useRef(null);
  const moreMenuRef = React.useRef(null);
  const menuItemRefs = React.useRef([]);
  const menuInitialFocusRef = React.useRef('first');
  const sectionRefs = React.useRef({ overview: null, statement: null, resources: null });
  const initialJump = React.useRef(null);
  const pendingJump = React.useRef(initialSection !== 'overview' ? initialSection : null);
  const loadedChallenge = React.useRef(null);
  const [copyStatus, setCopyStatus] = React.useState('');
  const copyRequest = React.useRef(null);
  const sectionId = React.useId();
  const [status, setStatus] = React.useState(null);
  // Mutable holder (not render state): only the newest read may update the drawer, and none after closing.
  const [latest] = React.useState(() => ({ controller: null, closed: false }));
  const challengeId = String(challenge.id);
  const contentGated = detail?.contentGated === true;
  const taskStartDisabled = contentGated || handoff?.gatedIds?.has(challengeId) === true;
  const handoffBusy = ['sending', 'initializing', 'opening'].includes(handoff?.state?.phase);
  const directHandoff = handoff?.direct || null;
  const hasMoreMenu = Boolean(handoff && (requestTask || directHandoff));
  const moreTriggerDisabled = taskStartDisabled || (!requestTask && handoffBusy);
  const showMoreMenu = menuOpen && hasMoreMenu && !moreTriggerDisabled;
  const moreMenuId = `${sectionId}-more-menu`;
  const activeMenuItems = () => {
    const queried = moreMenuRef.current?.querySelectorAll?.('[role="menuitem"]:not([disabled])');
    if (queried?.length) return [...queried];
    return menuItemRefs.current.filter((node) => node && !node.disabled);
  };
  const load = async () => {
    latest.controller?.abort();
    if (latest.closed) return;
    const controller = new AbortController();
    latest.controller = controller;
    setBusy(true); setFailed(false); setStatus(['正在读取赛题详情…', 'Loading challenge details…']);
    try {
      const result = await query({ action: 'challenge', challengeId }, controller.signal);
      if (latest.controller !== controller) return;
      if (!result || typeof result !== 'object' || result.ok === false) throw new Error('challenge detail unavailable');
      if (handoff?.gatedIds) {
        if (result.contentGated === true) handoff.gatedIds.add(challengeId);
        else if (result.contentGated === false && String(result.id) === challengeId) handoff.gatedIds.delete(challengeId);
      }
      loadedChallenge.current = challengeId;
      setDetail(result); setStatus(['赛题详情已读取。', 'Challenge details loaded.']);
    } catch {
      if (latest.controller !== controller) return;
      // Fixed text: the thrown message may come from the platform and is never shown here.
      setFailed(true); setStatus(['赛题详情读取失败。', 'Could not load challenge details.']);
    } finally {
      if (latest.controller === controller) { latest.controller = null; setBusy(false); }
    }
  };
  const closeMenu = ({ restoreFocus = false } = {}) => {
    setMenuOpen(false);
    if (restoreFocus) moreTriggerRef.current?.focus?.();
  };
  const focus = useDrawerFocus(focusFallback);
  const dismiss = () => {
    setMenuOpen(false);
    latest.closed = true;
    latest.controller?.abort();
    latest.controller = null;
    focus.restore();
    close();
  };
  // The Escape listener calls through the holder, so it subscribes once even though `close` changes per render.
  focus.dismiss = () => {
    if (showMoreMenu) {
      closeMenu({ restoreFocus: true });
      return;
    }
    dismiss();
  };
  React.useEffect(() => {
    latest.closed = false;
    loadedChallenge.current = null;
    setDetail(null);
    setMenuOpen(false);
    setActiveSection(initialSection);
    initialJump.current = null;
    pendingJump.current = initialSection !== 'overview' ? initialSection : null;
    load();
    return () => { latest.closed = true; latest.controller?.abort(); latest.controller = null; };
  }, [query, challengeId, account, baseUrl]);
  React.useEffect(() => {
    if (menuOpen && (!hasMoreMenu || moreTriggerDisabled)) {
      setMenuOpen(false);
      const active = typeof document === 'undefined' ? null : document.activeElement;
      const inMore = Boolean(active && moreRef.current?.contains?.(active));
      if (!active || active === document.body || inMore) focus.title?.focus?.();
      return;
    }
    if (!showMoreMenu) return;
    const items = activeMenuItems();
    const target = menuInitialFocusRef.current === 'last' ? items.at(-1) : items[0];
    menuInitialFocusRef.current = 'first';
    target?.focus?.();
    if (typeof document === 'undefined') return;
    const onOutsideMouseDown = (event) => {
      if (typeof event?.key === 'string') return;
      if (moreRef.current?.contains?.(event?.target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutsideMouseDown, true);
    return () => document.removeEventListener('mousedown', onOutsideMouseDown, true);
  }, [menuOpen, showMoreMenu, hasMoreMenu, moreTriggerDisabled]);
  const jumpTo = (id) => {
    setActiveSection(id);
    const body = bodyRef.current;
    const target = sectionRefs.current[id];
    if (!body || !target) {
      pendingJump.current = id;
      return;
    }
    pendingJump.current = null;
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior = reducedMotion ? 'auto' : 'smooth';
    // The positioned body is the offset parent of each direct section. Scroll only this reader.
    if (typeof body.scrollTo === 'function') body.scrollTo({ top: target.offsetTop, behavior });
    else target.scrollIntoView?.({ behavior, block: 'start' });
  };
  React.useEffect(() => {
    if (!detail || loadedChallenge.current !== challengeId || initialJump.current === challengeId) return;
    initialJump.current = challengeId;
    if (pendingJump.current) jumpTo(pendingJump.current);
  }, [detail, challengeId, initialSection]);
  const onScroll = () => {
    const body = bodyRef.current;
    if (!body || !detail) return;
    let current = 'overview';
    for (const id of ['overview', 'statement', 'resources']) {
      const target = sectionRefs.current[id];
      if (target && target.offsetTop <= body.scrollTop + 1) current = id;
    }
    if (body.scrollHeight > body.clientHeight && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) current = 'resources';
    if (current !== activeSection) setActiveSection(current);
  };
  const shown = detail || challenge;
  const title = msg(shown.titleZh || shown.title, shown.title || shown.titleZh) || challengeId;
  const derivedRevisit = revisitFromProgress(progress);
  const revisit = challenge.revisit || derivedRevisit ? {
    ...derivedRevisit,
    ...challenge.revisit,
    ...(derivedRevisit?.submissionCount != null ? { submissionCount: Math.max(derivedRevisit.submissionCount, challenge.revisit?.submissionCount ?? 0) } : {}),
    ...(derivedRevisit?.latestAttemptId != null && !challenge.revisit?.latestAttemptId ? { latestAttemptId: derivedRevisit.latestAttemptId } : {}),
  } : undefined;
  const target = { id: challengeId, title, ...(revisit && { revisit }) };
  const dispatchButton = handoff && h(DispatchChallengeButton, { challenge: target, handoff, contentGated, beforeDispatch: dismiss, primary: true, allowDirect: true });
  const lifecycle = challengeLifecycleNotice(shown, { contestStatus, contestEndAt });
  const statusLabel = lifecycle && !lifecycle.keepOriginalBadge ? lifecycle.pillLabel : (shown.status && (locales[currentLanguage()].states[shown.status] || shown.status));
  const badgeTone = lifecycle && !lifecycle.keepOriginalBadge ? lifecycle.tone : statusTone(shown.status);
  const source = { benchmark: msg('基准', 'Benchmark'), community: msg('社区', 'Community'),
    hackathon: msg('黑客松', 'Hackathon'), arena: msg('竞技场', 'Arena') };
  const facts = [competition, group || shown.discipline, shown.origin && msg(`来源 · ${Object.hasOwn(source, shown.origin) ? source[shown.origin] : shown.origin}`,
    `Source · ${Object.hasOwn(source, shown.origin) ? source[shown.origin] : shown.origin}`),
    Number.isFinite(shown.difficulty) && msg(`难度 ${shown.difficulty} / 5`, `Difficulty ${shown.difficulty} / 5`),
    Number.isFinite(shown.attempts) && msg(`提交 ${shown.attempts}`, `Submissions ${shown.attempts}`)].filter(Boolean);
  const tags = Array.isArray(shown.tags) ? [...new Set(shown.tags.filter((tag) => typeof tag === 'string' && tag))] : [];
  const resources = Array.isArray(detail?.resources) ? detail.resources.filter((item) => item && typeof item === 'object') : [];
  const content = typeof detail?.content === 'string' ? detail.content : '';
  const sections = [['overview', msg('概览', 'Overview')], ['statement', msg('题面全文', 'Full statement')],
    ['resources', detail ? msg(`资源 · ${resources.length}`, `Resources · ${resources.length}`) : msg('资源', 'Resources')]];
  const useNavKeys = (event, index) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1
      : (index + (event.key === 'ArrowLeft' ? -1 : 1) + sections.length) % sections.length;
    event.preventDefault();
    jumpTo(sections[next][0]);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  };
  (React.useLayoutEffect ?? React.useEffect)(() => {
    setCopyStatus('');
    return () => {
      clearTimeout(copyRequest.current?.timer);
      copyRequest.current = null;
    };
  }, [challengeId]);
  const copyText = async (value, success) => {
    clearTimeout(copyRequest.current?.timer);
    const request = {};
    copyRequest.current = request;
    let feedback = success;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      feedback = msg('复制失败，请选中文本后复制。', 'Copy failed. Select the text to copy it.');
    }
    if (latest.closed || copyRequest.current !== request) return;
    setCopyStatus(feedback);
    request.timer = setTimeout(() => setCopyStatus(''), 2000);
  };
  const renderStatement = () => {
    if (detail.contentGated) return h('p', { className: 'pg-note' }, msg('题面需要权限，请在网页中查看', 'Access is required. Open the statement on the web.'));
    if (!content.trim()) return h('p', { className: 'pg-note' }, msg('暂无可读题面，请在网页中查看。', 'No statement text is available. Open the challenge on the web.'));
    const fallback = h('pre', { className: 'pg-statement' }, content);
    const body = renderMarkdown(content, fallback, renderFactorySlot);
    return [h('div', { key: 'statement', className: 'pg-statement-body' }, body),
    detail.truncated ? h('p', { key: 'truncated', className: 'pg-detail-note' }, Number.isSafeInteger(detail.contentLimit) && detail.contentLimit > 0
      ? msg(`题面超过 ${detail.contentLimit} 字，这里只显示前 ${detail.contentLimit} 字；完整题面请在网页中查看。`, `Showing the first ${detail.contentLimit} characters. Open the challenge on the web to read the full statement.`)
      : msg('题面过长，这里只显示前一部分；完整题面请在网页中查看。', 'Only the beginning of the statement is shown. Open the challenge on the web to read the rest.')) : null];
  };
  const renderResources = () => resources.length
    ? h('ul', { className: 'pg-detail-resources' }, resources.map((item, index) => h('li', { key: `${index}:${item.name || ''}` },
      h('strong', null, item.name || msg('未命名资源', 'Unnamed resource')),
      [item.kind, item.role].filter(Boolean).length ? h('span', { className: 'pg-note' }, ` · ${[item.kind, item.role].filter(Boolean).join(' · ')}`) : null,
      item.description ? h('p', { className: 'pg-note' }, item.description) : null,
      item.source ? h('div', null,
        h('p', { className: 'pg-note pg-path' }, msg(`来源：${item.source}`, `Source: ${item.source}`)),
        h('button', { type: 'button', className: 'pg-button',
          'aria-label': msg(`复制来源：${item.name || '未命名资源'}`, `Copy source: ${item.name || 'Unnamed resource'}`),
          onClick: () => copyText(item.source, msg('已复制资源来源', 'Resource source copied')) }, msg('复制来源', 'Copy source'))) : null)))
    : h('p', { className: 'pg-note' }, msg('这道题没有列出资源。', 'No resources are listed for this challenge.'));
  return h('div', { className: 'pg-drawer-backdrop', 'data-drawer': 'challenge', onMouseDown: dismiss },
    h('aside', {
      className: 'pg-drawer pg-challenge-drawer', role: 'dialog', 'aria-modal': true,
      'aria-label': msg(`${title} 赛题详情`, `Challenge details: ${title}`), 'aria-busy': busy,
      onMouseDown: (event) => {
        event?.stopPropagation?.();
        if (showMoreMenu && (!moreRef.current || !moreRef.current.contains?.(event?.target))) setMenuOpen(false);
      },
      ref: (node) => { focus.dialog = node; },
    },
      h('style', null, challengeDetailCss),
      h('p', { className: 'pg-sr-only', role: 'status', 'aria-live': 'polite' }, status && msg(...status)),
      h('div', { className: 'pg-detail-top' },
        h('span', { className: 'pg-detail-id', 'aria-label': msg(`题目编号：${challengeId}`, `Challenge ID: ${challengeId}`) }, challengeId),
        h('button', { className: 'pg-button pg-detail-copy', type: 'button', 'aria-label': msg('复制题目编号', 'Copy challenge ID'),
          onClick: () => copyText(challengeId, msg('已复制题目编号', 'Challenge ID copied')) },
          h('span', { className: 'pg-detail-copy-icon', 'aria-hidden': true })),
        h('span', { className: 'pg-detail-copy-status', role: 'status' }, copyStatus),
        h(BookmarkButton, { challenge: shown }),
        h('button', { type: 'button', className: 'pg-button pg-drawer-close', onClick: dismiss, 'aria-label': msg('关闭赛题详情', 'Close challenge details') },
          h('span', { 'aria-hidden': true }, '× '), msg('关闭', 'Close'))),
      h('div', { className: 'pg-detail-heading' },
        h('h2', { className: 'pg-drawer-title', tabIndex: -1, ref: (node) => { focus.title = node; } }, title),
        h('div', { className: 'pg-detail-facts' },
          statusLabel ? h('span', { className: 'pg-badge', 'data-tone': badgeTone }, statusLabel) : null,
          facts.map((fact, index) => h('span', { key: index, className: 'pg-badge' }, fact))),
        lifecycle ? h('div', { className: 'pg-detail-lifecycle-notice', 'data-lifecycle': lifecycle.state, role: 'note' },
          h('span', { 'aria-hidden': true }, lifecycle.state === 'unstarted' ? '◷' : 'ⓘ'),
          h('span', null, lifecycle.drawerNotice)) : null,
        detail && !detail.contentGated && baseUrl ? h(SotaSummary, { key: 'sota', query, challenge: { id: challengeId, baseUrl }, account }) : null),
      h('nav', { className: 'pg-detail-nav', 'aria-label': msg('赛题详情分区', 'Challenge detail sections') },
        sections.map(([id, label], index) => h('button', { type: 'button', className: 'pg-button', key: id, id: `${sectionId}-nav-${id}`,
          'aria-current': activeSection === id ? 'location' : undefined, 'aria-controls': `${sectionId}-${id}`,
          onClick: () => jumpTo(id), onKeyDown: (event) => useNavKeys(event, index) }, label))),
      h('div', { className: 'pg-detail-body', role: 'region', 'aria-label': msg('赛题详情正文', 'Challenge detail content'), tabIndex: 0, ref: bodyRef, onScroll },
        failed ? h('div', { className: 'pg-detail-section' },
          h('p', { className: 'pg-error', role: 'alert' }, msg('赛题详情读取失败，请稍后重试，或在网页中查看。', 'Could not load challenge details. Try again later or open the challenge on the web.')),
          h('button', { type: 'button', className: 'pg-button', disabled: busy, onClick: load }, busy ? msg('正在读取…', 'Loading…') : msg('重试', 'Retry'))) : null,
        busy && !detail && !failed ? h('p', { className: 'pg-note' }, msg('正在读取赛题详情…', 'Loading challenge details…')) : null,
        detail ? sections.map(([id, label]) => h('section', { key: id, id: `${sectionId}-${id}`, 'data-section': id,
          'aria-labelledby': `${sectionId}-head-${id}`, ref: (node) => { sectionRefs.current[id] = node; } },
          h('h3', { className: 'pg-detail-section-head', id: `${sectionId}-head-${id}` },
            id === 'resources' && !resources.length ? msg('资源', 'Resources') : label),
          id === 'overview' ? [
            ...challengeOverview(detail, progress, renderFactorySlot),
            tags.length ? h('ul', { key: 'tags', className: 'pg-detail-tags', 'aria-label': msg('标签', 'Tags') },
              tags.map((tag) => h('li', { key: tag, className: 'pg-badge' }, tag))) : null,
          ] : id === 'statement' ? renderStatement() : renderResources())) : null),
      h('footer', { className: 'pg-detail-footer' },
        onRequestSubmit ? h('button', { type: 'button', className: 'pg-button pg-primary', disabled: requestSubmitDisabled || detail?.contentGated === true,
          onClick: () => { dismiss(); onRequestSubmit(); } }, msg('请求提交', 'Request submission')) : null,
        onReturnToChat ? h('button', { type: 'button', className: 'pg-button',
          onClick: () => { dismiss(); onReturnToChat(); } }, msg('回到主控对话', 'Back to controller chat')) : null,
        hasMoreMenu ? h('div', { className: 'pg-detail-primary-group' },
          dispatchButton,
          (() => {
            const menuEntries = [
              ...(directHandoff ? [{
                key: 'other-workspace',
                title: revisit ? msg('在其他工作区预填…', 'Prefill in another workspace…') : msg('交给其他工作区主控…', 'Hand off to another workspace…'),
                desc: revisit ? msg('选择主控并预填，不会自动发送', 'Choose a controller and prefill without sending') : msg('选择或新增其他工作区的主控', 'Choose or add another workspace controller'),
                disabled: taskStartDisabled || handoffBusy,
                onSelect: () => {
                  if (taskStartDisabled || handoffBusy) return;
                  setMenuOpen(false);
                  dismiss();
                  handoff.start(target, { openDialog: true });
                },
              }] : []),
              ...(requestTask ? [{
                key: 'standalone',
                title: msg('新建独立对话', 'New standalone chat'),
                desc: msg('不经主控，新建单独解题会话', 'Open an isolated chat without the controller'),
                disabled: taskStartDisabled,
                onSelect: () => {
                  if (taskStartDisabled) return;
                  setMenuOpen(false);
                  dismiss();
                  requestTask({ id: challengeId, title, mode: 'participate' });
                },
              }] : []),
            ];
            menuItemRefs.current.length = menuEntries.length;
            return h('div', {
              className: 'pg-detail-more',
              ref: moreRef,
              onMouseDown: (event) => event?.stopPropagation?.(),
              onKeyDown: (event) => {
                if (showMoreMenu && event?.key === 'Escape') {
                  event.preventDefault?.();
                  event.stopPropagation?.();
                  closeMenu({ restoreFocus: true });
                }
              },
              onBlur: (event) => {
                if (showMoreMenu && event?.relatedTarget && moreRef.current && !moreRef.current.contains?.(event.relatedTarget)) {
                  setMenuOpen(false);
                }
              },
            },
              h('button', {
                type: 'button',
                className: 'pg-button pg-detail-more-trigger',
                ref: moreTriggerRef,
                disabled: moreTriggerDisabled || undefined,
                'aria-label': msg('更多开题方式', 'More start options'),
                title: msg('更多开题方式', 'More start options'),
                'aria-haspopup': 'menu',
                'aria-expanded': showMoreMenu,
                'aria-controls': showMoreMenu ? moreMenuId : undefined,
                onClick: () => {
                  if (moreTriggerDisabled) return;
                  menuInitialFocusRef.current = 'first';
                  setMenuOpen((open) => !open);
                },
                onKeyDown: (event) => {
                  if (moreTriggerDisabled || (event?.key !== 'ArrowDown' && event?.key !== 'ArrowUp')) return;
                  event.preventDefault?.();
                  if (showMoreMenu) {
                    const items = activeMenuItems();
                    (event.key === 'ArrowUp' ? items.at(-1) : items[0])?.focus?.();
                  } else {
                    menuInitialFocusRef.current = event.key === 'ArrowUp' ? 'last' : 'first';
                    setMenuOpen(true);
                  }
                },
              }, h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': true, focusable: 'false' },
                h('circle', { cx: 4.5, cy: 10, r: 1.5 }),
                h('circle', { cx: 10, cy: 10, r: 1.5 }),
                h('circle', { cx: 15.5, cy: 10, r: 1.5 }))),
              showMoreMenu ? h('div', {
                id: moreMenuId,
                role: 'menu',
                ref: moreMenuRef,
                className: 'pg-detail-more-menu',
                'aria-label': msg('更多开题方式', 'More start options'),
                onKeyDown: (event) => {
                  if (event?.key === 'Tab') {
                    setMenuOpen(false);
                    if (event.shiftKey) {
                      event.preventDefault?.();
                      moreTriggerRef.current?.focus?.();
                    } else if (focusNextDrawerControl(focus.dialog, moreRef.current, moreTriggerRef.current)) {
                      event.preventDefault?.();
                    }
                    return;
                  }
                  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event?.key)) return;
                  const items = activeMenuItems();
                  if (!items.length) return;
                  event.preventDefault?.();
                  const doc = moreRef.current?.ownerDocument ?? (typeof document === 'undefined' ? undefined : document);
                  const currentIndex = items.indexOf(doc?.activeElement);
                  if (event.key === 'Home') items[0]?.focus?.();
                  else if (event.key === 'End') items.at(-1)?.focus?.();
                  else if (event.key === 'ArrowDown') items[(currentIndex + 1 + items.length) % items.length]?.focus?.();
                  else items[(currentIndex <= 0 ? items.length - 1 : currentIndex - 1)]?.focus?.();
                },
              },
                menuEntries.flatMap((entry, index) => [
                  ...(index > 0 ? [h('div', { key: `${entry.key}-sep`, role: 'separator', className: 'pg-detail-more-sep' })] : []),
                  h('button', {
                    key: entry.key,
                    type: 'button',
                    role: 'menuitem',
                    className: 'pg-detail-more-item',
                    ref: (node) => { menuItemRefs.current[index] = node; },
                    disabled: entry.disabled || undefined,
                    onClick: entry.onSelect,
                  },
                    h('span', { className: 'pg-detail-more-item-title' }, entry.title),
                    h('span', { className: 'pg-detail-more-item-desc' }, entry.desc)),
                ])) : null);
          })())
          : handoff ? dispatchButton
          : requestTask ? h('button', {
            type: 'button',
            className: 'pg-button pg-primary',
            disabled: taskStartDisabled || undefined,
            onClick: () => { dismiss(); requestTask({ id: challengeId, title, mode: 'participate' }); },
          }, msg('新建独立对话', 'New standalone chat')) : null,
        openWebButton(publicDiscussUrl(baseUrl), undefined, { label: msg('讨论区', 'Discuss'), className: 'pg-detail-discuss' }),
        openWebButton(detail?.webUrl || challenge.webUrl, title, { label: msg('在网页中查看', 'View on the web'), className: 'pg-detail-web' }))));
}

export { ChallengeDetailDrawer, DispatchChallengeButton };
