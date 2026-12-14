import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { attemptScore, parsePlatformTime, taskAttemptIds } from '../../../lib/task/evidence.js';
import { h } from '../shared/react.js';
import { msg, usePluginLanguage } from '../shared/preferences.js';
import { useRequestScope } from '../shared/request-scope.js';
import { webRootOf } from '../shared/web-address.js';

const StarterScope = createContext(null);

export function resolveControllerStarterContext({ taskRows = [], workflowTasks = [], attemptsByChallenge = new Map(), knownLinks = [], archivedSessionIds = [], focusedChallenge, validations = [] } = {}) {
  const archived = new Set(archivedSessionIds ?? []);
  const rows = [...taskRows, ...knownLinks].filter((row) => row && row.category !== 'maintenance' && !archived.has(row.childId));
  const workflows = workflowTasks.filter(({ session }) => !archived.has(session?.id)).map(({ state }) => ({ state, challenge: {
    id: state.task.challengeId, title: state.task.title, baseUrl: state.task.baseUrl,
  } }));
  const challenges = new Map();
  for (const challenge of [...rows.map(({ challenge }) => challenge), ...workflows.map(({ challenge }) => challenge)]) {
    if (!challenge?.id) continue;
    const key = JSON.stringify([webRootOf(challenge.baseUrl), challenge.id]);
    const previous = challenges.get(key);
    challenges.set(key, { ...challenge, ...previous, title: previous?.title || challenge.title, titleZh: previous?.titleZh || challenge.titleZh });
  }
  const matches = (challenge, target) => challenge?.id === target.id
    && (!challenge.baseUrl || !target.baseUrl || webRootOf(challenge.baseUrl) === webRootOf(target.baseUrl));
  const challenge = focusedChallenge?.id
    ? { ...[...challenges.values()].find((item) => matches(item, focusedChallenge)), ...focusedChallenge }
    : challenges.size === 1 ? [...challenges.values()][0] : undefined;
  const linked = challenge ? [challenge] : [...challenges.values()];
  const relevantRows = challenge ? rows.filter((row) => matches(row.challenge, challenge)) : rows;
  const relevantWorkflows = challenge ? workflows.filter((item) => matches(item.challenge, challenge)) : workflows;
  const attempts = linked.flatMap((item) => (attemptsByChallenge.get(item.id) ?? [])
    .filter((attempt) => !item.baseUrl || webRootOf(attempt.baseUrl) === webRootOf(item.baseUrl)));
  const scoredAttempts = attempts.flatMap((attempt) => {
    const score = attemptScore(attempt).finalScore;
    return Number.isFinite(score) ? [{ attempt, score }] : [];
  });
  const locallyScoredAttempt = attempts.some((attempt) => Number.isFinite(attemptScore(attempt).finalScore)
    && relevantWorkflows.some(({ state, challenge }) => matches(challenge, { id: attempt.challengeId, baseUrl: attempt.baseUrl ?? challenge.baseUrl })
      && taskAttemptIds(state).includes(attempt.id)));
  const locallyScored = relevantWorkflows.some(({ state }) => Number.isFinite(attemptScore(state.receipt).finalScore))
    || locallyScoredAttempt
    || validations.some((entry) => !archived.has(entry.taskId) && Number.isFinite(entry.score)
      && linked.some((item) => item.id === entry.challengeId));
  const accountAttempt = challenge ? scoredAttempts.sort((a, b) => b.score - a.score
    || (parsePlatformTime(b.attempt.updatedAt ?? b.attempt.createdAt) || 0)
      - (parsePlatformTime(a.attempt.updatedAt ?? a.attempt.createdAt) || 0)
    || (b.attempt.id ?? 0) - (a.attempt.id ?? 0))[0] : undefined;
  const planningRoles = ['plan', 'planner', 'decompose'];
  const hasLocalOutput = relevantWorkflows.length > 0
    || relevantRows.some((row) => row.attemptCount > 0 || !planningRoles.includes(row.collaboration?.role ?? row.role));
  const stage = locallyScored ? 'scored' : accountAttempt ? 'account_scored' : hasLocalOutput ? 'output' : 'idle';
  return { stage, challengeId: challenge?.id, challengeTitle: challenge?.title, challengeTitleZh: challenge?.titleZh,
    hasLocalOutput, ...(challenges.size > 1 && !challenge ? { multiChallenge: true } : {}),
    ...(stage === 'account_scored' && { accountAttempt: {
      id: accountAttempt.attempt.id, score: accountAttempt.score,
    } }) };
}

export function starterSuggestions(context = {}) {
  const id = context.challengeId?.trim();
  const title = msg(context.challengeTitleZh || context.challengeTitle, context.challengeTitle || context.challengeTitleZh)?.replace(/\s+/g, ' ').trim();
  const reference = id ? title ? msg(`「${title}」（${id}）`, `"${title}" (${id})`) : id
    : context.multiChallenge ? msg('当前目标赛题', 'the target challenge') : msg('［题号］', '[challenge ID]');
  const note = msg('（我的补充判断：……）', '(my domain note: ...)');
  const accountId = context.accountAttempt?.id;
  const accountScore = context.accountAttempt?.score;
  const scoreText = Number.isFinite(accountScore) ? accountScore.toFixed(2).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1') : '';
  const accountPrompt = accountId == null ? msg(
    `赛题${reference}已有账号历史提交（${scoreText} 分）。请先查当前工作区是否已有对应代码；没有就按历史评分细项拟优化计划，等我确认再动手。${note}`,
    `Challenge ${reference} has an account score (${scoreText}). Check this workspace for matching code first; otherwise plan improvements from its scorecard and wait for my confirmation. ${note}`,
  ) : msg(
    `赛题${reference}已有账号历史提交 #${accountId}（${scoreText} 分）。请先查当前工作区是否已有对应代码；没有就按 #${accountId} 评分细项拟优化计划，等我确认再动手。${note}`,
    `Challenge ${reference} has account attempt #${accountId} (${scoreText}). Check this workspace for matching code first; otherwise plan improvements from #${accountId}'s scorecard and wait for my confirmation. ${note}`,
  );
  const suggestions = {
    idle: [
      [msg('读懂赛题并列验证计划', 'Explain & plan validation'),
        msg(`请讲清赛题${reference}的目标与交付要求，并给出一份验证计划，等我确认再动手。${note}`,
          `Explain the goals and deliverables for ${reference}, then propose a validation plan. Wait for my confirmation. ${note}`)],
      [msg('派给 Agent 跑一版基线', 'Assign baseline run'),
        msg(`请派 Agent 在当前工作区为赛题${reference}跑一版基线，记录方法、产物路径与验证结果。${note}`,
          `Assign an Agent a baseline run for ${reference} in the registered workspace, recording the method, artifact paths and verification evidence. ${note}`)],
    ],
    output: [
      [msg('建本地代理评测并跑边界自检', 'Build local proxy eval & checks'),
        msg(`请为赛题${reference}建本地代理评测并跑边界自检，区分代理指标与官方得分。${note}`,
          `Build a local proxy evaluation and boundary checks for ${reference}, keeping proxy metrics separate from official scores. ${note}`)],
      [msg('复核产物并准备提交', 'Review artifacts for submission'),
        msg(`请复核赛题${reference}的产物与缺口清单，等我明确要求再提交评测。${note}`,
          `Review the artifacts and gaps for ${reference}, and wait for my explicit request before submitting. ${note}`)],
    ],
    scored: [
      [msg('基于本次得分规划下一轮优化', 'Plan next iteration from score'),
        msg(`请结合赛题${reference}本次官方得分分析失分原因，给下一轮优化计划，等我确认再改动。${note}`,
          `Analyze weaknesses from the official score for ${reference}, propose the next iteration plan, and wait for my confirmation. ${note}`)],
      [msg('对比上次提交改动', 'Compare with last submission'),
        msg(`请对比赛题${reference}本次与上次提交的方法、产物和得分变化，标出已验证原因与推测。${note}`,
          `Compare the method, artifacts and score between the latest and previous submissions for ${reference}, separating verified causes from guesses. ${note}`)],
    ],
  };
  suggestions.account_scored = [
    (context.hasLocalOutput ? suggestions.output : suggestions.idle)[context.hasLocalOutput ? 0 : 1],
    [msg(`基于账号历史分 ${scoreText} 规划优化`, `Plan from account score ${scoreText}`), accountPrompt],
  ];
  return suggestions[context.stage] ?? suggestions.idle;
}

export function ControllerStarterScope({ sessionId, enabled, initializeDraft, starterContext, children }) {
  const language = usePluginLanguage();
  const suggestions = useMemo(() => starterSuggestions(starterContext),
    [starterContext?.stage, starterContext?.challengeId, starterContext?.challengeTitle, starterContext?.challengeTitleZh,
      starterContext?.hasLocalOutput, starterContext?.multiChallenge, starterContext?.accountAttempt?.id, starterContext?.accountAttempt?.score, language]);
  const identity = useMemo(() => ({}), [sessionId, enabled, initializeDraft, suggestions]);
  const [previews, setPreviews] = useState([]);
  const preview = previews.findLast((item) => item.identity === identity && suggestions.some(([label]) => label === item.label));
  const value = enabled ? { sessionId, identity, initializeDraft, suggestions, preview, setPreviews } : null;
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
  }, [active, scope?.suggestions]);
  return active ? h('span', { ref, className: 'pg-starter-preview',
    'data-previewing': Boolean(preview), 'aria-hidden': true },
    scope.suggestions.map(([label, prompt]) => h('span', { key: label, 'data-visible': preview?.label === label }, prompt))) : null;
}

export function ControllerStarterDock({ sessionId, input }) {
  usePluginLanguage();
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
      scope.suggestions.map(([label, prompt]) => h('button', { key: label, type: 'button', className: 'pg-starter-button', 'aria-description': prompt,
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
