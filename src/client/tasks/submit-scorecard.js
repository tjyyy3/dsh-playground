import * as React from 'react';
import { attemptScore, compareAttemptRevisions, formatAttemptScore, parsePlatformTime, platformReceivedBundle, refreshedAttemptFields, scoreDimensions, submissionNeedsAttention } from '../../../lib/task/evidence.js';
import { metricLabel } from '../shared/locale.js';
import { msg } from '../shared/preferences.js';
import { h } from '../shared/react.js';
import { useRequestScope } from '../shared/request-scope.js';
import { webRootOf } from '../shared/web-address.js';
import { evaluationDiagnosticsBlock, quotaBadge, scoringQueueBlock, subtypeBadge } from './attempt-diagnostics.js';
import { compareFinalScores, submissionStatus, submissionTotals } from './submit-evidence.js';
import { ValidationContent, ValidationPanel } from './validation.js';
import { validationActions } from './validation-state.js';
import { HistoryNotice, relatedRow } from './submit-history.js';
import { attemptChallengeTitle, button, compactDimensionScore, compactScore, description, detailReadError, displayTime, historyScore, loadMoreLabel, olderDetail, readerUnavailable, relationLabel, relationText, resultSummary, rowKey, scoreAnalysisPrompt, statusBadge } from './submit-format.js';

function Scorecard({ row, comparison, query, account, active, openTask, onRefresh, onClose, headingRef, validationFlow, openValidationController, onAnalyzeScore, openEarlier, renderFactorySlot, invalidateReader }) {
  const attempt = row.attempt;
  const scope = useRequestScope([rowKey(attempt), row.observation, active, query, row.session?.id, account, validationFlow?.scope]);
  const [detail, setDetail] = React.useState({});
  const [leaderboard, setLeaderboard] = React.useState({});
  const [copyResult, setCopyResult] = React.useState({});
  const copyTimer = React.useRef();
  const [preview, setPreview] = React.useState({});
  const [openedPreview, setOpenedPreview] = React.useState(null);
  const load = async (refresh = false) => {
    if (!query || !active || account == null) return;
    const read = scope.begin('detail');
    if (!read) return;
    setDetail({ scope, busy: true });
    try {
      const value = await query({ action: 'attempt', attemptId: attempt.id, challengeId: attempt.challengeId,
        ...(account != null ? { includeScoringDetails: true, expectedAccountId: String(account) } : {}),
        ...(!refresh && { sync: false }),
        ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}) }, read.signal);
      if (!read.isCurrent()) return;
      if (value?.ok === false) {
        if (readerUnavailable(value.error?.code)) invalidateReader?.(value.error.code);
        setDetail({ scope, error: detailReadError(value.error) });
        return;
      }
      if (Number(value?.id) !== attempt.id || String(value.challengeId) !== attempt.challengeId
        || (attempt.baseUrl && value.baseUrl && value.baseUrl !== attempt.baseUrl)) throw new Error();
      const order = compareAttemptRevisions(attempt, value);
      const { scoreMax } = attemptScore(attempt).scoring;
      const scoringState = value.scoringState;
      const observed = order === 0 && Number.isFinite(scoreMax) && scoreMax > 0
        && scoringState && typeof scoringState === 'object' && scoringState.scoreMax == null
        ? { ...value, scoringState: { ...scoringState, scoreMax } } : value;
      setDetail({ scope, attempt: observed });
      if (refresh && !olderDetail(attempt, observed)) {
        onRefresh({ ...attempt, ...refreshedAttemptFields(attempt, observed, order) });
      }
    } catch (error) {
      if (read.isCurrent()) setDetail({ scope, error: detailReadError(error) });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    void load();
    return () => { scope.abort('detail'); scope.abort('preview'); clearTimeout(copyTimer.current); };
  }, [scope]);
  const current = detail.scope === scope ? detail : {};
  const fresh = current.attempt && !olderDetail(attempt, current.attempt) ? current.attempt : undefined;
  const feedback = current.attempt?.scoringDetails;
  const manual = feedback?.redacted !== true && feedback?.admin_set === true;
  const value = fresh
    ? { ...attempt, ...fresh, ...refreshedAttemptFields(attempt, fresh, compareAttemptRevisions(attempt, fresh)) }
    : attempt;
  const compareAttempts = comparison?.map(({ attempt: candidate }) => rowKey(candidate) === rowKey(attempt) ? value : candidate);
  const delta = compareAttempts && compareFinalScores(...compareAttempts);
  const { finalScore, referenceScore, scoring } = attemptScore(value);
  React.useEffect(() => {
    if (!query || !active || !Number.isFinite(finalScore)) return;
    const read = scope.begin('leaderboard');
    if (!read) return;
    void Promise.resolve().then(() => query({ action: 'challenge_leaderboard', challengeId: attempt.challengeId,
      ...(attempt.baseUrl ? { baseUrl: attempt.baseUrl } : {}) }, read.signal)).then((result) => {
      if (read.isCurrent()) setLeaderboard({ scope, result });
    }).catch(() => {
      // An unavailable public board does not prevent viewing or sharing the final result.
    }).finally(read.finish);
    return () => scope.abort('leaderboard');
  }, [scope, Number.isFinite(finalScore)]);
  const publicBoard = leaderboard.scope === scope ? leaderboard.result : undefined;
  const topScore = publicBoard?.ok && !publicBoard.unavailable && publicBoard.challengeId === attempt.challengeId
    && (!attempt.baseUrl || webRootOf(publicBoard.baseUrl) === webRootOf(attempt.baseUrl))
    && publicBoard.sampleCount > 0 && Number.isFinite(publicBoard.topScore) ? publicBoard.topScore : undefined;
  const scoreMax = value.scoringState?.scoreMax;
  const gapRaw = topScore === undefined || !Number.isFinite(finalScore) || finalScore >= topScore
    ? undefined : Number((topScore - finalScore).toPrecision(12));
  const gap = gapRaw !== undefined ? formatAttemptScore(compactScore(gapRaw, 2)) : undefined;
  const matchedTop = Number.isFinite(finalScore) && topScore !== undefined && finalScore >= topScore;
  const heroScore = Number.isFinite(finalScore) ? finalScore : referenceScore;
  const heroIsFinal = Number.isFinite(finalScore);
  const heroCompact = heroScore !== undefined ? compactScore(heroScore, 2) : undefined;
  const heroDenominator = heroScore !== undefined && Number.isFinite(scoreMax) && scoreMax > 0 && heroScore <= scoreMax ? scoreMax : undefined;
  const heroRawLabel = heroScore !== undefined ? formatAttemptScore(heroScore, heroDenominator) : undefined;
  const sotaScale = heroIsFinal && topScore !== undefined
    ? Math.max(heroDenominator || 0, topScore > 0 ? topScore : 0, finalScore > 0 ? finalScore : 0) : 0;
  const myPct = sotaScale > 0 ? Math.max(0, Math.min(100, (Math.max(0, finalScore) / sotaScale) * 100)) : 0;
  const topPct = sotaScale > 0 ? Math.max(0, Math.min(100, (Math.max(0, topScore) / sotaScale) * 100)) : 0;
  const topCompact = topScore !== undefined ? compactScore(topScore, 2) : undefined;
  const copied = copyResult.scope === scope && copyResult.copied === true;
  const copy = async () => {
    if (!active || !Number.isFinite(finalScore)) return;
    const read = scope.begin('copy');
    if (!read) return;
    clearTimeout(copyTimer.current);
    const summary = resultSummary(value, topScore);
    setCopyResult({});
    try {
      await globalThis.navigator.clipboard.writeText(summary);
      if (read.isCurrent()) {
        setCopyResult({ scope, copied: true });
        copyTimer.current = setTimeout(() => { if (scope.isCurrent()) setCopyResult({}); }, 2500);
      }
    } catch {
      if (read.isCurrent()) setCopyResult({ scope, value: summary });
    } finally { read.finish(); }
  };
  const dimensions = scoreDimensions(fresh);
  const source = submissionStatus(value, row.bundleMissing);
  const missing = value.bundleNotReceived === true;
  const received = platformReceivedBundle(value);
  const status = value.status || value.scoringState ? source.label : '—';
  const scoringPlatformMatches = !attempt.baseUrl || attempt.baseUrl === validationFlow?.platformBase;
  const entry = scoringPlatformMatches
    ? validationFlow?.entries.find((item) => item.attemptId === attempt.id && item.challengeId === attempt.challengeId) : undefined;
  const currentPreview = preview.scope === scope ? preview : undefined;
  const context = currentPreview?.value?.context;
  const previewState = context && (context.score !== finalScore || (scoreMax != null && context.scoreMax !== scoreMax))
    ? { value: { kind: 'blocked', code: 'attempt_result_changed' } } : currentPreview;
  const canInspect = active && validationFlow?.enabled && scoringPlatformMatches && Number.isFinite(finalScore) && !entry?.handoff
    && typeof validationFlow.inspect === 'function';
  const needsAdmission = !entry || entry.retryPlanning;
  const inspectedHere = openedPreview?.scope === validationFlow?.scope && openedPreview?.key === rowKey(attempt);
  const readPreview = async () => {
    if (scope.pending('preview')) return;
    const read = scope.begin('preview');
    if (!read) return;
    setPreview({ scope, loading: true });
    try {
      const response = await validationFlow.inspect(attempt.id, read.signal);
      if (!read.isCurrent()) return;
      const inspected = response?.context;
      const result = response?.kind === 'blocked' || (response?.kind === 'preview' && inspected?.attemptId === attempt.id
        && inspected.challengeId === attempt.challengeId && /^[a-f0-9]{64}$/.test(response.previewDigest))
        ? response : { kind: 'blocked', code: 'validation_unavailable' };
      setPreview({ scope, value: result });
      return result;
    } catch {
      if (read.isCurrent()) setPreview({ scope, value: { kind: 'blocked', code: 'validation_unavailable' } });
    } finally { read.finish(); }
  };
  React.useEffect(() => {
    if (canInspect && (needsAdmission || inspectedHere) && !previewState) void readPreview();
  }, [scope, canInspect, needsAdmission, inspectedHere, previewState]);
  const previewRequest = canInspect ? () => {
    setOpenedPreview({ scope: validationFlow.scope, key: rowKey(attempt) });
    return readPreview();
  } : undefined;
  const start = canInspect && needsAdmission && previewState?.value?.kind === 'preview'
    ? async (constraint) => {
      const result = await validationFlow.update({ action: 'start', attemptId: attempt.id, constraint,
        previewDigest: previewState.value.previewDigest, ...(entry?.retryPlanning && { retryId: entry.id }) });
      if (result?.kind === 'blocked' && scope.isCurrent()) setPreview({ scope, value: result });
      return result;
    } : undefined;
  const unavailableReason = !entry && !start && (!Number.isFinite(finalScore)
    ? msg('只能为已出最终评分的提交拟验证计划。', 'A validation plan requires a published final score.')
    : canInspect ? undefined
      : account == null ? msg('登录 Playground 后可拟验证计划。', 'Sign in to Playground to draft a validation plan.')
      : !scoringPlatformMatches ? msg('请切换到这次提交所属的 Playground 平台。', 'Switch to the Playground platform that owns this submission.')
      : !validationFlow?.enabled ? msg('请选择原任务所在的工作区。', 'Choose the workspace that contains the original task.')
        : msg('请先核实这次提交对应的原任务。', 'Verify the original task for this submission before drafting a plan.'));
  const publishedAt = parsePlatformTime(fresh?.createdAt);
  const verifiedScore = attemptScore(fresh).finalScore;
  const prior = Number.isFinite(verifiedScore) && row.session && scoringPlatformMatches
    ? validationFlow?.entries.filter((item) => item.status === 'completed' && item.result && item.taskId === row.session.id
      && item.challengeId === attempt.challengeId && item.attemptId !== attempt.id
      && parsePlatformTime(item.sourceCreatedAt) < publishedAt && parsePlatformTime(item.completedAt) <= publishedAt)
      .sort((a, b) => parsePlatformTime(b.sourceCreatedAt) - parsePlatformTime(a.sourceCreatedAt))[0]
    : undefined;
  return h('aside', { className: 'pg-submit-scorecard', 'aria-label': msg('评分详情', 'Scorecard') },
    h('header', { className: 'pg-score-heading' },
      h('div', { className: 'pg-score-title' },
        h('h2', { tabIndex: headingRef ? -1 : undefined, ref: headingRef }, attemptChallengeTitle(value) || attemptChallengeTitle(attempt)),
        h('p', null, `#${attempt.id} · ${status}`),
        quotaBadge(value) || subtypeBadge(value)
          ? h('div', { className: 'pg-score-badges' }, quotaBadge(value), subtypeBadge(value))
          : null),
      onClose ? h('button', {
        type: 'button',
        className: 'pg-button pg-score-close',
        'aria-label': msg('关闭评分详情', 'Close scorecard'),
        title: msg('关闭评分详情', 'Close scorecard'),
        onClick: () => { if (active && scope.isCurrent()) onClose(); },
      }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))) : null),
    heroScore !== undefined ? h('div', { className: 'pg-score-hero' },
      h('div', { className: 'pg-score-hero-row' },
        h('span', { className: 'pg-score-hero-label' }, heroIsFinal ? msg('最终分数', 'Final score') : msg('参考分（非最终分）', 'Reference score (not final)')),
        h('div', { className: heroIsFinal ? 'pg-score-total' : 'pg-submit-reference-score' },
          h('strong', { title: heroCompact !== heroScore ? heroRawLabel : undefined },
            ...[
              formatAttemptScore(heroCompact),
              ...(heroDenominator !== undefined ? [h('small', { key: 'max' }, `/ ${heroDenominator}`)] : []),
            ]))),
      fresh && manual ? h('small', { className: 'pg-score-manual' }, msg('主办方手动设定', 'Set manually by the organizer')) : null,
      heroIsFinal && topScore !== undefined ? h(React.Fragment, null,
        sotaScale > 0 ? h('div', {
          className: 'pg-score-sota-track',
          role: 'img',
          'aria-label': matchedTop
            ? msg(`当前得分 ${heroCompact}，已追平或领先公开榜最高 ${topCompact}`, `Score ${heroCompact}, matched or exceeded top public score ${topCompact}`)
            : msg(`当前得分 ${heroCompact}，公开榜最高 ${topCompact}，距榜首差 ${gap}`, `Score ${heroCompact} vs top public score ${topCompact}, ${gap} behind`),
        },
          !matchedTop && topPct > myPct ? h('span', { className: 'pg-score-sota-gap', style: { left: `${myPct}%`, width: `${topPct - myPct}%` } }) : null,
          h('span', { className: 'pg-score-sota-fill', 'data-matched': matchedTop ? 'true' : undefined, style: { width: `${myPct}%` } }),
          h('span', { className: 'pg-score-sota-marker', style: { left: `${topPct}%` }, title: msg(`公开榜最高 ${formatAttemptScore(topScore)}`, `Top public score ${formatAttemptScore(topScore)}`) })) : null,
        h('p', { className: 'pg-submit-benchmark' },
          h('span', { title: topCompact !== topScore ? formatAttemptScore(topScore) : undefined },
            msg(`公开榜最高 ${formatAttemptScore(topCompact)}`, `Top public score ${formatAttemptScore(topCompact)}`)),
          h('span', { className: 'pg-sr-only' }, ' · '),
          h('span', { className: matchedTop ? 'pg-submit-benchmark-matched' : undefined, title: gapRaw !== undefined && String(gapRaw) !== gap ? String(gapRaw) : undefined },
            matchedTop ? msg('已追平/领先公开榜最高分', 'Matched or exceeded the top public score')
              : msg(`距榜首差 ${gap}`, `${gap} behind top`)))) : null) : null,
    compareAttempts ? h('div', { className: 'pg-submit-compared', 'aria-label': msg('对比选中的两次提交', 'Compare the two checked submissions') },
      h('span', null, `# ${compareAttempts[0].id}`), h('span', null, `# ${compareAttempts[1].id}`),
      h('strong', null, msg('总分', 'Total'), ' ', delta === undefined ? '—' : `${delta >= 0 ? '+' : ''}${Number(delta.toFixed(3))}`)) : null,
    dimensions.length ? h('ul', { className: 'pg-submit-dimensions', 'aria-label': msg('分维度评分', 'Score dimensions') },
      dimensions.map(([label, score]) => {
        const display = formatAttemptScore(compactDimensionScore(score));
        const pct = score >= 0 && score <= 1 ? Math.max(0, Math.min(100, score * 100)) : undefined;
        return h('li', { key: label },
          h('span', null, metricLabel(label)),
          h('strong', { title: String(score) }, display),
          pct !== undefined ? h('div', {
            className: 'pg-score-bar-track',
            role: 'progressbar',
            'aria-valuenow': Math.round(pct),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-label': metricLabel(label),
          }, h('span', { className: 'pg-score-bar-fill', style: { width: `${pct}%` } })) : null);
      })) : null,
    scoringQueueBlock(value, { formatTime: displayTime }),
    evaluationDiagnosticsBlock(value),
    current.error ? h('p', { className: 'pg-error', role: 'alert' }, current.error)
      : h('div', { className: 'pg-submit-feedback' },
        feedback?.redacted === true ? h('strong', null, msg('评测细节暂不可见', 'Evaluation details are currently hidden'))
          : feedback?.summary ? h(React.Fragment, null, h('strong', null, msg('平台评分说明', 'Platform scoring explanation')), h('p', null, feedback.summary)) : null,
        feedback?.info ? h('p', null, feedback.info) : null,
        !feedback?.redacted && (feedback?.milestones?.length || feedback?.details?.length)
          ? h('details', { className: 'pg-validation-details' },
            h('summary', null, msg('查看评分细目', 'View rubric details')),
            h('ul', { className: 'pg-validation-list' },
              feedback.milestones?.map(({ id, level, weightPct, reason }, index) => h('li', { key: `milestone-${index}` },
                [id, level, weightPct == null ? null : `${weightPct}%`, reason].filter(Boolean).join(' · '))),
              feedback.details?.map(({ label, value, score, note }, index) => h('li', { key: `rubric-${index}` },
                [label, value, score, note].filter((field) => field != null).join(' · '))))) : null,
        !fresh && manual ? h('p', { className: 'pg-note' }, msg('这份反馈对应主办方手动设定的结果。', 'This feedback refers to a score set manually by the organizer.')) : null,
        !feedback?.redacted && !feedback?.summary && !feedback?.info && !manual ? h('p', { className: 'pg-note' },
          current.attempt ? msg('当前记录暂无可见评分说明', 'No visible scoring explanation for this record.')
            : current.busy ? msg('正在读取评分详情…', 'Loading score details…') : msg('当前仅显示提交摘要。', 'Showing the submission summary.')) : null),
    prior ? h('section', { className: 'pg-validation-official' },
      h('h3', null, msg(`上次验证 · #${prior.attemptId}`, `Previous validation · #${prior.attemptId}`)),
      h('p', null, msg(`验证前分数 ${formatAttemptScore(prior.score)} · 本次分数 ${formatAttemptScore(verifiedScore)}`,
        `Score before validation ${formatAttemptScore(prior.score)} · This score ${formatAttemptScore(verifiedScore)}`)),
      h('p', { className: 'pg-note' }, msg('平台未提供各次评测时的满分，无法核实分数差值。',
        'The platform does not supply the scale at each evaluation. The score difference cannot be verified.')),
      h(ValidationContent, { text: prior.result.summary, renderFactorySlot }),
      prior.result.changes.length ? h('ul', { className: 'pg-validation-list' },
        prior.result.changes.map((text, index) => h('li', { key: index }, h(ValidationContent, { text, renderFactorySlot })))) : null,
      h(ValidationContent, { text: prior.result.outcome, renderFactorySlot }),
      openEarlier ? button(msg(`回看 #${prior.attemptId}`, `View #${prior.attemptId}`), () => openEarlier({
        id: prior.attemptId, challengeId: prior.challengeId, baseUrl: attempt.baseUrl, authorId: prior.authorId ?? account,
      })) : null) : null,
    validationFlow ? h(ValidationPanel, { key: rowKey(attempt), entry, start, previewState, previewRequest, unavailableReason,
      analyzeWithController: Number.isFinite(finalScore) && typeof onAnalyzeScore === 'function'
        ? () => onAnalyzeScore(scoreAnalysisPrompt(value, feedback, topScore)) : undefined,
      renderFactorySlot, ...validationActions(validationFlow, entry, attempt.id),
      openController: entry && openValidationController && (() => openValidationController(entry)),
      openSubmission: entry && row.session?.id === entry.taskId ? (() => openTask(entry.taskId, entry.id)) : undefined }) : null,
    h('details', { className: 'pg-validation-details pg-score-facts' },
      h('summary', null, msg('提交详情', 'Submission details')),
      h('dl', null, ...[
        [msg('评测包', 'Evaluation bundle'), missing ? msg('未收到', 'Missing') : received ? msg('已接收', 'Received') : '—'],
        [msg('提交者', 'Submitter'), value.authorName || relationText(row)],
      ].map(([name, fact]) => h('div', { key: name }, h('dt', null, name), h('dd', null, fact))))),
    h('div', { className: 'pg-actions' },
      Number.isFinite(finalScore) ? button(h('span', null, copied ? msg('✓ 已复制', '✓ Copied') : msg('复制战绩摘要', 'Copy result summary')), copy,
        { className: 'pg-button pg-submit-copy', 'data-copy-label': msg('复制战绩摘要', 'Copy result summary'), 'data-copied': copied ? 'true' : undefined }) : null,
      button(msg('刷新结果', 'Refresh result'), () => load(true), { disabled: current.busy }),
      row.session ? button(msg('打开参赛任务', 'Open participation task'), () => { if (active && scope.isCurrent()) openTask(row.session.id); }) : null),
    h('span', { className: 'pg-sr-only', role: 'status' }, copied ? msg('已复制战绩摘要', 'Result summary copied') : ''),
    copyResult.scope === scope && copyResult.value ? h('label', { className: 'pg-submit-summary' },
      msg('无法访问剪贴板。请选中文本手动复制。', 'Clipboard access failed. Select and copy the text manually.'),
      h('textarea', { className: 'pg-input', rows: 8, readOnly: true, value: copyResult.value,
        'aria-label': msg('战绩摘要', 'Result summary') })) : null);
}

function ScoringPane({ history, account, challenge, status, query, attempts, tasks, owners, openTask, active, picked, setPicked, compare, setCompare, headingRef, validationFlow, openValidationController, onAnalyzeScore, onSelectSubmission, renderFactorySlot }) {
  const scope = useRequestScope([account, query, active, history.accountInvalid]);
  const [updates, setUpdates] = React.useState({});
  const focusScore = React.useRef(null);
  const observedRow = (item) => {
    const row = relatedRow(item, tasks, attempts, owners);
    const update = updates.scope === scope ? updates.items[rowKey(item)] : undefined;
    return update?.observation === row.observation ? { ...row, attempt: update.attempt } : row;
  };
  const loaded = history.items?.map(observedRow);
  const scoringTotals = history.scoringTotals && { ...history.scoringTotals };
  if (scoringTotals && loaded) {
    for (const [index, row] of loaded.entries()) {
      const previous = history.items[index];
      const before = submissionStatus(previous).key;
      const after = submissionStatus(row.attempt, row.bundleMissing).key;
      scoringTotals.final += Number(after === 'final') - Number(before === 'final');
      scoringTotals.attention += Number(submissionNeedsAttention(row.attempt, row.bundleMissing)) -
        Number(submissionNeedsAttention(previous));
    }
  }
  const totals = submissionTotals(loaded, { ...history, scoringTotals });
  const filtered = (loaded || []).filter((row) => (!challenge || row.attempt.challengeId === challenge)
    && (!status || (status === 'attention'
      ? submissionNeedsAttention(row.attempt, row.bundleMissing)
      : submissionStatus(row.attempt, row.bundleMissing).key === status)));
  const available = new Map((loaded || []).map((row) => [rowKey(row.attempt), row]));
  const selectedRows = compare.map((key) => available.get(key)).filter(Boolean);
  const requested = picked && (available.get(rowKey(picked)) || observedRow(picked));
  const [dismissed, setDismissed] = React.useState(null);
  const hideDefault = dismissed?.scope === scope && dismissed.challenge === challenge && dismissed.status === status;
  const focused = history.accountInvalid ? undefined : requested || (hideDefault ? undefined : filtered[0]);
  const comparison = selectedRows.length === 2 ? selectedRows : undefined;
  const focusedKey = focused && rowKey(focused.attempt);
  React.useLayoutEffect(() => {
    if (focusScore.current !== focusedKey || !headingRef?.current) return;
    focusScore.current = null;
    headingRef.current.focus();
  }, [focusedKey, headingRef]);
  const table = useRequestScope([scope, challenge, status, JSON.stringify(filtered.map(({ attempt }) => rowKey(attempt)))]);
  const toggle = (key) => {
    if (!active || !table.isCurrent()) return;
    setCompare((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous.slice(-1), key]);
  };
  const pick = (attempt, moveFocus = false) => {
    if (!active || !table.isCurrent()) return;
    onSelectSubmission?.();
    setDismissed(null);
    if (moveFocus) focusScore.current = rowKey(attempt);
    setPicked(attempt);
  };
  const close = () => {
    if (!active || !table.isCurrent()) return;
    onSelectSubmission?.();
    setPicked(null);
    setDismissed({ scope, challenge, status });
  };
  return h('div', { className: 'pg-submit-scoring' },
    h('dl', { className: 'pg-submit-totals' }, ...[
      [msg('累计提交', 'Total submissions'), totals.total, msg('当前账号 · 所有赛题', 'Current account · All challenges')],
      [msg('今天', 'Today'), totals.today, `${msg('北京时间', 'Beijing time')} ${totals.date ?? '—'}`],
      [msg('已出最终分', 'Final scores'), totals.final, msg('平台已确认的最终结果', 'Final results confirmed by the platform')],
      [msg('需处理', 'Needs attention'), totals.attention, msg('评测包未收到 · 上传未确认', 'Bundle missing · Upload unconfirmed')],
    ].map(([label, value, hint]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value ?? '—'), h('small', null, hint)))),
    h('div', { className: 'pg-submit-scoring-grid', 'data-score-dismissed': !focused },
      h('section', { className: 'pg-submit-table-card', 'aria-label': msg('提交历史', 'Submission history') },
        h('header', null, h('h2', null, msg('提交历史', 'Submission history')), h('small', null, description()),
          loaded ? h('span', { className: 'pg-submit-kicker' },
            history.busy ? msg('正在刷新…', 'Refreshing…') : h(React.Fragment, null, msg(`已加载 ${loaded.length}`, `Loaded ${loaded.length}`), totals.total == null ? '' : ` / ${totals.total}`)) : null),
        h(HistoryNotice, { history }),
        h('div', { className: 'pg-submit-table-scroll', role: 'region', tabIndex: 0,
          'aria-label': msg('提交历史表格', 'Submission history table') }, h('table', null,
          h('thead', null, h('tr', null, ...[msg('对比', 'Compare'), msg('编号', 'ID'), msg('赛题', 'Challenge'), msg('状态', 'Status'),
            msg('关联', 'Link'), msg('时间', 'Time'), msg('分数', 'Score')].map((label) => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, ...filtered.map((row) => {
            const attempt = row.attempt;
            const key = rowKey(attempt);
            const scoring = attemptScore(attempt);
            const selected = focused && rowKey(focused.attempt) === key;
            return h('tr', { key, 'data-selected': selected,
              onClick: (event) => { if (!event.target.closest?.('button,input,a')) pick(attempt); } },
              h('td', null, h('input', { type: 'checkbox', checked: compare.includes(key), onChange: () => toggle(key),
                'aria-label': msg(`对比提交 #${attempt.id}`, `Compare submission #${attempt.id}`) })),
              h('td', null, button(`#${attempt.id}`, () => pick(attempt), { className: 'pg-submit-link', 'aria-pressed': selected })),
              h('td', { className: 'pg-submit-challenge', title: attemptChallengeTitle(attempt) },
                h('span', null, attemptChallengeTitle(attempt))),
              h('td', null, h('div', { className: 'pg-submit-status-stack' },
                statusBadge(row),
                quotaBadge(attempt) || subtypeBadge(attempt)
                  ? h('div', { className: 'pg-submit-status-tags' }, quotaBadge(attempt), subtypeBadge(attempt))
                  : null)),
              h('td', null, relationLabel(row)), h('td', null, h('time', null, displayTime(attempt.createdAt))),
              h('td', { className: scoring.referenceScore !== undefined ? 'pg-submit-reference-score' : undefined },
                historyScore(scoring.finalScore ?? scoring.referenceScore, scoring.scoring.scoreMax)));
          })))),
        loaded?.length && !filtered.length ? h('p', { className: 'pg-note' }, msg('已加载记录中没有匹配的提交。', 'No matching submissions in the loaded history.')) : null,
        history.nextCursor ? h('footer', null, button(loadMoreLabel(history.busy), history.loadMore, { disabled: history.busy })) : null),
      focused ? h(Scorecard, { row: focused, comparison, query, account, active, openTask, headingRef, onClose: close,
        validationFlow, openValidationController, onAnalyzeScore, invalidateReader: history.invalidateReader, openEarlier: (attempt) => pick(attempt, true), renderFactorySlot,
        onRefresh: (value) => {
          if (!scope.isCurrent()) return;
          setUpdates((previous) => ({ scope, items: { ...(previous.scope === scope ? previous.items : {}),
            [rowKey(value)]: { observation: focused.observation, attempt: value } } }));
        } }) : null));
}

export { Scorecard, ScoringPane };
