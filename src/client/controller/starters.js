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
    hasLocalOutput, ...(stage === 'account_scored' && { accountAttempt: {
      id: accountAttempt.attempt.id, score: accountAttempt.score,
    } }) };
}

export function starterSuggestions(context = {}) {
  const id = context.challengeId?.trim();
  const title = msg(context.challengeTitleZh || context.challengeTitle, context.challengeTitle || context.challengeTitleZh)?.replace(/\s+/g, ' ').trim();
  const reference = id ? title ? msg(`「${title}」（${id}）`, `"${title}" (${id})`) : id : msg('［题号］', '[challenge ID]');
  const note = msg('（我的补充判断：……）', '(my domain note: ...)');
  const accountId = context.accountAttempt?.id;
  const accountScore = context.accountAttempt?.score;
  const scoreText = Number.isFinite(accountScore) ? accountScore.toFixed(2).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1') : '';
  const accountPrompt = accountId == null ? msg(
    `我的账号在赛题${reference}已有历史提交（账号历史分 ${scoreText}）。请先自动检查当前工作区是否已有对应的代码或产物目录：如找到，先列出路径与我确认是否在此基础上修改；如未找到（或旧提交来自其他目录/已清理），请直接结合该历史提交的评分细项制定新的优化与验证计划。等我确认后再派工或改文件。${note}`,
    `My account already has a historical submission (account score ${scoreText}) for challenge ${reference}. First check whether matching code or artifacts already exist in this workspace: if found, list the paths and confirm whether to build on them; if not found (for example, submitted elsewhere or cleaned up), use the historical submission's scorecard feedback to plan a fresh optimization and validation approach. Wait for my confirmation before assigning work or changing files. ${note}`,
  ) : msg(
    `我的账号在赛题${reference}已有历史提交 #${accountId}（官方得分 ${scoreText}）。请先自动检查当前工作区是否已有对应的代码或产物目录：如找到，先列出路径与我确认是否在此基础上修改；如未找到（或旧提交来自其他目录/已清理），请直接结合 #${accountId} 的评分细项制定新的优化与验证计划。等我确认后再派工或改文件。${note}`,
    `My account already has a historical submission #${accountId} (official score ${scoreText}) for challenge ${reference}. First check whether matching code or artifacts already exist in this workspace: if found, list the paths and confirm whether to build on them; if not found (for example, submitted elsewhere or cleaned up), use #${accountId}'s scorecard feedback to plan a fresh optimization and validation approach. Wait for my confirmation before assigning work or changing files. ${note}`,
  );
  const suggestions = {
    idle: [
      [msg('读懂赛题并列验证计划', 'Explain & plan validation'),
        msg(`请用通俗的话讲清赛题${reference}的目标和交付要求，列出假设、方法和验证计划。等我确认后再派工或改文件。${note}`,
          `Explain the goals and deliverables for challenge ${reference} in plain language, then outline assumptions, methods and a validation plan. Wait for my confirmation before assigning work or changing files. ${note}`)],
      [msg('派给 Agent 跑一版基线', 'Assign baseline run'),
        msg(`请为赛题${reference}派给 Agent 跑一版基线，在当前已登记工作区记录方法、产物路径和验证证据，标明尚未验证的假设。${note}`,
          `Assign an Agent a baseline run for challenge ${reference}. Record the method, artifact paths and validation evidence in the current registered workspace, and flag unverified assumptions. ${note}`)],
    ],
    output: [
      [msg('建本地代理评测并跑边界自检', 'Build local proxy eval & checks'),
        msg(`请为赛题${reference}建立本地代理评测并运行边界自检，检查失败案例、适用条件和证据缺口。盲评或长评测尚未出分时，明确代理指标与官方得分的区别。${note}`,
          `Build a local proxy evaluation and run boundary checks for challenge ${reference}. Examine failure cases, assumptions and evidence gaps. For blind scoring or long evaluations, distinguish proxy metrics from official scores. ${note}`)],
      [msg('复核产物并准备提交', 'Review artifacts for submission'),
        msg(`请复核赛题${reference}的产物与交付要求，列出可疑之处、证据和提交准备清单。先报告缺口，等我明确要求后再提交评测。${note}`,
          `Review the artifacts for challenge ${reference} against its requirements. List questionable findings, evidence and a submission preparation checklist. Report gaps and wait for my explicit request before submitting for evaluation. ${note}`)],
    ],
    scored: [
      [msg('基于本次得分规划下一轮优化', 'Plan next iteration from score'),
        msg(`请基于赛题${reference}本次官方得分和已有证据，分析失分原因，规划下一轮优化与验证，标明不确定之处和需要我判断的取舍。先给计划，等我确认后再改动。${note}`,
          `Use the official score and existing evidence for challenge ${reference} to analyze weaknesses and plan the next iteration and validation. Flag uncertainties and tradeoffs needing my judgment. Wait for my confirmation before making changes. ${note}`)],
      [msg('对比上次提交改动', 'Compare with last submission'),
        msg(`请对比赛题${reference}本次与上次提交的方法、产物和得分变化，区分已验证的原因和推测。若没有上次提交，说明还缺哪些对比证据。${note}`,
          `Compare the method, artifacts and score of the current and previous submissions for challenge ${reference}. Separate verified causes from hypotheses. If no earlier submission exists, list the comparison evidence still needed. ${note}`)],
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
      starterContext?.hasLocalOutput, starterContext?.accountAttempt?.id, starterContext?.accountAttempt?.score, language]);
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
