import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOptimizationPayload,
  buildOptimizationPrompt,
  extractScoreDiagnosis,
} from '../../lib/score-optimization.js';
import {
  clientFixture,
  controllerHandoffHarness,
  findAll,
  renderWithEffects,
  settle,
  submitFinal,
  submitFixture,
  text,
} from './harness.mjs';

test('[score-optimization] computes exact SOTA gap, percentage, and matched/exceeded states', () => {
  const behind = extractScoreDiagnosis({
    attemptId: 42,
    challengeId: 'optics-1',
    challengeTitle: 'Synthetic Optics',
    score: 71.5,
    scoreMax: 100,
    sotaScore: 85,
    language: 'zh',
  });
  assert.equal(behind.matchedSota, false);
  assert.equal(behind.sotaGap, 13.5);
  assert.equal(behind.sotaPct, 84.1);

  const tinyGap = extractScoreDiagnosis({
    attemptId: 43,
    challengeId: 'optics-1',
    score: 0.945,
    sotaScore: 0.95,
    language: 'en',
  });
  assert.equal(tinyGap.matchedSota, false);
  assert.equal(tinyGap.sotaGap, 0.005);
  assert.equal(tinyGap.sotaPct, 99.5);

  for (const [score, sotaScore] of [[85, 85], [92.5, 85], [0, 0]]) {
    const matched = extractScoreDiagnosis({ attemptId: 44, challengeId: 'optics-1', score, sotaScore, language: 'zh' });
    assert.equal(matched.matchedSota, true);
    assert.equal(matched.sotaGap, 0);
    assert.match(buildOptimizationPrompt(matched, { language: 'zh' }), /已达\/超越当前公开 SOTA/);
    assert.match(buildOptimizationPrompt(matched, { language: 'en' }), /Matched or exceeded current public SOTA/);
  }

  const noSota = extractScoreDiagnosis({ attemptId: 45, challengeId: 'optics-1', score: 60, language: 'en' });
  assert.equal(noSota.sotaScore, undefined);
  assert.equal(noSota.sotaGap, undefined);
  assert.equal(noSota.sotaPct, undefined);
  assert.doesNotMatch(buildOptimizationPrompt(noSota, { language: 'en' }), /NaN|undefined/);
});

test('[score-optimization] ranks top 3 weakest dimensions by largest loss or lowest percentage/score', () => {
  // Explicit max: tie-breaks equal loss (25) by lower percentage (tests 16.7% before logic 37.5%), excludes full marks.
  const explicitMax = extractScoreDiagnosis({
    attemptId: 10,
    challengeId: 'bench-1',
    score: 60,
    dimensions: [
      { label: 'logic', score: 15, max: 40 },
      { label: 'perfect', score: 20, max: 20 },
      { label: 'style', score: 2, max: 10 },
      { label: 'tests', score: 5, max: 30 },
      { label: 'docs', score: 18, max: 20 },
    ],
    formatDimensionLabel: (label) => label,
    language: 'en',
  });
  assert.deepEqual(
    explicitMax.weakDimensions.map(({ label, loss }) => [label, loss]),
    [['tests', 25], ['logic', 25], ['style', 8]],
  );

  // Normalized 0..1 scorecard JSON: infers max = 1 and excludes 1.0.
  const normalized = extractScoreDiagnosis({
    attempt: {
      id: 11,
      challengeId: 'bench-2',
      score: 0.65,
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0.65 },
      scorecard: JSON.stringify({
        dimensions: { accuracy: 0.45, packaging: 1.0, citation: 0.6, fidelity: 0.85, format: 0.2 },
      }),
    },
    formatDimensionLabel: (label) => label,
    language: 'en',
  });
  assert.deepEqual(
    normalized.weakDimensions.map(({ label, max, loss }) => [label, max, loss]),
    [['format', 1, 0.8], ['accuracy', 1, 0.55], ['citation', 1, 0.4]],
  );

  // Missing max with explicit percentage: ranks by lowest percentage.
  const byPct = extractScoreDiagnosis({
    attemptId: 12,
    challengeId: 'bench-3',
    score: 50,
    dimensions: [
      { label: 'alpha', score: 50, pct: 50 },
      { label: 'beta', score: 10, pct: 90 },
      { label: 'gamma', score: 20, pct: 25 },
      { label: 'delta', score: 40, pct: 40 },
    ],
    formatDimensionLabel: (label) => label,
    language: 'en',
  });
  assert.deepEqual(byPct.weakDimensions.map((d) => d.label), ['gamma', 'delta', 'alpha']);
  assert.equal(byPct.weakDimensions[0].max, undefined);

  // Missing max and pct with scores > 1: ranks by lowest numeric score without inventing max.
  const rawMissingMax = extractScoreDiagnosis({
    attemptId: 13,
    challengeId: 'bench-4',
    score: 50,
    dimensions: [
      { label: 'd1', score: 40 },
      { label: 'd2', score: 85 },
      { label: 'd3', score: 15 },
      { label: 'd4', score: 60 },
    ],
    formatDimensionLabel: (label) => label,
    language: 'en',
  });
  assert.deepEqual(rawMissingMax.weakDimensions.map((d) => d.label), ['d3', 'd1', 'd4']);
  assert.equal(rawMissingMax.weakDimensions[0].max, undefined);
});

test('[score-optimization] extracts unachieved milestones, zeroReason, rubric highlights, and respects redacted feedback', () => {
  const diag = extractScoreDiagnosis({
    attemptId: 21,
    challengeId: 'chem-9',
    score: 0,
    zeroReason: 'Verifier timed out on case 4',
    nonScoredSubtype: 'timeout',
    feedback: {
      summary: 'Edge cases failed due to unbounded solver loop',
      info: 'Check convergence tolerance',
      milestones: [
        { id: 'M1', status: 'passed', reason: 'Parser succeeded' },
        { id: 'M2', level: 'partial', weightPct: 30, reason: 'Boundary clamp missing' },
        { id: 'M3', achieved: false, weightPct: 40, reason: 'Solver diverged' },
        { id: 'M4', achieved: true, reason: 'Schema valid' },
      ],
      details: [{ label: 'Boundary', score: 0, note: 'NaN on zero input' }],
    },
    language: 'en',
  });
  assert.equal(diag.zeroReason, 'Verifier timed out on case 4');
  assert.equal(diag.nonScoredSubtype, 'timeout');
  assert.deepEqual(diag.unachievedMilestones, [
    'M2 · partial · 30% · Boundary clamp missing',
    'M3 · 40% · Solver diverged',
  ]);
  assert.ok(diag.rubricHighlights.includes('Edge cases failed due to unbounded solver loop'));
  assert.ok(diag.rubricHighlights.includes('Check convergence tolerance'));
  assert.ok(diag.rubricHighlights.some((item) => item.includes('NaN on zero input')));

  // Redacted feedback must NEVER leak any field.
  const redacted = extractScoreDiagnosis({
    attemptId: 22,
    challengeId: 'chem-9',
    score: 50,
    feedback: {
      redacted: true,
      summary: 'TOP_SECRET_RUBRIC',
      milestones: [{ id: 'M_SECRET', achieved: false, reason: 'HIDDEN_REASON' }],
      dimensions: { hidden_dim: 0.1 },
    },
    language: 'en',
  });
  assert.equal(redacted.feedbackRedacted, true);
  assert.deepEqual(redacted.weakDimensions, []);
  assert.deepEqual(redacted.unachievedMilestones, []);
  assert.deepEqual(redacted.rubricHighlights, []);
  const prompt = buildOptimizationPrompt(redacted, { language: 'en' });
  assert.doesNotMatch(prompt, /TOP_SECRET_RUBRIC|M_SECRET|HIDDEN_REASON|hidden_dim/);
});

test('[score-optimization] strictly redacts local absolute paths, secrets, emails, and query tokens in both zh and en', () => {
  const dirtyInput = {
    attemptId: 99,
    challengeId: 'sec-1',
    challengeTitle: 'Title with C:\\Users\\alice\\secret\\repo\\run.py and sk-abcdef12345678901234',
    score: 40,
    sotaScore: 90,
    zeroReason: 'Failed at /Users/bob/private/eval.py with Bearer secret_token_xyz and alice@corp.test',
    feedback: {
      summary: 'See ~/secrets/key.json and https://host.test/api?api_key=supersecret123 and ghp_0123456789abcdefghij012345',
    },
    constraint: 'Keep \\\\fileserver\\team\\model.bin and api_key=my_secret_value_999',
  };

  for (const language of ['zh', 'en']) {
    const diag = extractScoreDiagnosis({ ...dirtyInput, language });
    const prompt = buildOptimizationPrompt(diag, { language });
    for (const forbidden of [
      'C:\\Users\\alice',
      '/Users/bob/private',
      '~/secrets/key.json',
      '\\\\fileserver\\team',
      'sk-abcdef12345678901234',
      'secret_token_xyz',
      'alice@corp.test',
      'supersecret123',
      'ghp_0123456789abcdefghij012345',
      'my_secret_value_999',
    ]) {
      assert.ok(!prompt.includes(forbidden), `must redact ${forbidden} (${language})`);
    }
    if (language === 'en') {
      assert.doesNotMatch(prompt, /[\u4e00-\u9fff]/, 'English prompt must contain zero CJK characters');
    }
  }
});

test('[score-optimization] buildOptimizationPrompt includes challenge_id, attempt_id, parallel subagent plan/solve/review + depends_on/reviews, constraint, and no-submit guardrail', () => {
  const input = {
    attemptId: 21,
    challengeId: 'fixture-42',
    challengeTitle: 'Boundary Study',
    score: 71.5,
    scoreMax: 100,
    sotaScore: 85,
    dimensions: [
      { label: 'accuracy', score: 0.45, max: 1 },
      { label: 'citation', score: 0.6, max: 1 },
    ],
    zeroReason: 'edge-case timeout',
    constraint: 'Do not change solver framework',
    formatDimensionLabel: (label) => label,
  };
  for (const language of ['zh', 'en']) {
    const prompt = buildOptimizationPrompt(input, { language });
    assert.match(prompt, /fixture-42/);
    assert.match(prompt, /#21/);
    assert.match(prompt, /"challenge_id":"fixture-42"/);
    assert.match(prompt, /"attempt_id":21/);
    assert.match(prompt, /plan \/ solve \/ review/);
    assert.match(prompt, /depends_on/);
    assert.match(prompt, /reviews/);
    assert.match(prompt, /Do not change solver framework/);
    assert.match(prompt, /edge-case timeout/);
    if (language === 'zh') {
      assert.match(prompt, /严禁未经我明确请求提交评测或执行任何平台写入操作/);
    } else {
      assert.match(prompt, /NEVER submit an evaluation or execute any platform write without an explicit user request/);
    }
  }
  const payload = buildOptimizationPayload(input, { language: 'en' });
  assert.equal(payload.attemptId, 21);
  assert.equal(payload.score, 71.5);
  assert.equal(payload.sotaScore, 85);
  assert.equal(payload.constraint, 'Do not change solver framework');
  assert.equal(payload.weakDimensions.length, 2);
});

test('[score-optimization] Scorecard gap summary stays compact (<= 3 lines) and prioritizes score, weak dimensions, and zeroReason', async (t) => {
  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, baseUrl: 'https://example.test', sampleCount: 3, topScore: 88 };
      if (input.action === 'attempt') {
        return {
          ...submitFinal,
          score: 40,
          scoringState: { state: 'final', scoreIsFinal: true, displayScore: 40, scoreMax: 100 },
          zeroReason: 'timeout',
          scorecard: JSON.stringify({ dimensions: { accuracy: 0.3, packaging: 1 } }),
          scoringDetails: {
            summary: 'Rubric note',
            milestones: [{ id: 'M1', achieved: false, reason: 'missed' }],
          },
        };
      }
      return { ok: true, items: [submitFinal] };
    },
  });
  const scoreEl = f.component(f.renderElement(f.openScores(), { history: { items: [submitFinal] } }), 'Scorecard');
  const scoreView = renderWithEffects(f, scoreEl);
  t.after(() => scoreView.unmount());
  scoreView.update();
  await settle();
  const optTree = f.renderElement(f.component(scoreView.update(), 'ScoreOptimizationCard'));
  const summaryList = f.find(optTree, (node) => node.type === 'ul' && node.props?.className === 'pg-opt-summary');
  assert.ok(summaryList);
  const items = findAll(summaryList, (node) => node.type === 'li');
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((item) => item.props['data-kind']), ['score', 'dimensions', 'zero']);
});

test('[score-optimization] Scorecard UI passes user constraint into dispatch and prefill, falls back to copy when controller is unavailable, and omits card for unscored attempts', async (t) => {
  const clipboardWrites = [];
  let failClipboard = false;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (value) => {
          if (failClipboard) throw new Error('denied');
          clipboardWrites.push(value);
        },
      },
    },
  });
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  });

  const f = await submitFixture(t, {
    query: async (input) => {
      if (input.action === 'challenge_leaderboard') return { ok: true, challengeId: input.challengeId, baseUrl: 'https://example.test', sampleCount: 3, topScore: 90 };
      if (input.action === 'attempt') {
        return {
          ...submitFinal,
          scorecard: JSON.stringify({ dimensions: { accuracy: 0.4, citation: 0.55, packaging: 1.0 } }),
          scoringDetails: { summary: 'Fix boundary normalization' },
        };
      }
      return { ok: true, items: [submitFinal] };
    },
  });

  // 1. Unscored attempt does not render ScoreOptimizationCard.
  const queuedAttempt = { ...submitFinal, id: 22, status: 'submitted', score: 0, scoringState: { state: 'queued', scoreIsFinal: false } };
  const queuedCard = f.renderElement(f.component(f.renderElement(f.openScores(), { history: { items: [queuedAttempt] } }), 'Scorecard'));
  assert.equal(f.component(queuedCard, 'ScoreOptimizationCard'), undefined);

  // 2. Scored attempt with controller handoff + user constraint.
  const dispatches = [];
  const prefills = [];
  const handoff = {
    direct: { workspaceId: 'ws-1', workspaceName: 'Lab WS', sessionId: 'ctrl-1', controllerCount: 1 },
    start: (payload, options) => dispatches.push({ payload, options }),
  };
  const scoreEl = f.component(f.renderElement(f.openScores(), {
    history: { items: [submitFinal] },
    handoff,
    onAnalyzeScore: (prompt, kind) => prefills.push({ prompt, kind }),
  }), 'Scorecard');
  const scoreView = renderWithEffects(f, scoreEl);
  t.after(() => scoreView.unmount());
  scoreView.update();
  await settle();
  const cardEl = f.component(scoreView.update(), 'ScoreOptimizationCard');
  const cardView = renderWithEffects(f, cardEl);
  t.after(() => cardView.unmount());
  let optTree = cardView.update();
  assert.match(text(optTree), /Lab WS/);
  const input = f.find(optTree, (node) => node.type === 'input' && node.props?.className?.includes('pg-opt-constraint'));
  assert.ok(input);
  input.props.onChange({ target: { value: '不改框架，优先修边界校验' } });
  optTree = cardView.update();

  f.btn(optTree, '一键派发主控提分').props.onClick();
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0].payload.optimization.constraint, '不改框架，优先修边界校验');
  assert.equal(dispatches[0].payload.optimization.sotaScore, 90);
  assert.equal(dispatches[0].payload.optimization.weakDimensions[0].score, 0.4);

  f.btn(optTree, '仅预填草稿').props.onClick();
  assert.equal(prefills.length, 1);
  assert.match(prefills[0].prompt, /不改框架，优先修边界校验/);

  // 3. When no direct controller is ready, Prefill draft opens handoff picker with revisit.prompt.
  const pickerCalls = [];
  const noDirectCard = f.renderElement(cardEl, {
    handoff: { direct: undefined, start: (payload, options) => pickerCalls.push({ payload, options }) },
    onAnalyzeScore: () => assert.fail('should route through picker when no active controller is ready'),
  });
  f.btn(noDirectCard, '仅预填草稿').props.onClick();
  assert.equal(pickerCalls.length, 1);
  assert.equal(pickerCalls[0].payload.revisit.kind, 'optimization');
  assert.match(pickerCalls[0].payload.revisit.prompt, /#21/);

  // 4. Copy fallback when neither handoff nor onAnalyzeScore is available (including clipboard failure -> textarea).
  const copyCard = renderWithEffects(f, { type: cardEl.type, props: { ...cardEl.props, handoff: undefined, onAnalyzeScore: undefined } });
  t.after(() => copyCard.unmount());
  let copyTree = copyCard.update();
  assert.equal(f.btn(copyTree, '一键派发主控提分'), undefined);
  await f.btn(copyTree, '复制提分提示词').props.onClick();
  assert.equal(clipboardWrites.length, 1);
  assert.match(clipboardWrites[0], /#21/);
  assert.ok(f.btn(copyCard.update(), '✓ 已复制提示词'));

  failClipboard = true;
  await f.btn(copyCard.update(), '✓ 已复制提示词').props.onClick();
  const manualTree = copyCard.update();
  const textarea = f.find(manualTree, (node) => node.type === 'textarea');
  assert.ok(textarea, 'shows manual selectable textarea when clipboard fails');
  assert.match(textarea.props.value, /#21/);
});

test('[score-optimization] ControllerPanel opens workspace picker for optimization when no controller is initialized and dispatches structured payload on confirm', async (t) => {
  const h = await controllerHandoffHarness(t, {
    workspaceItems: [{ workspaceId: 'one', title: 'Lab Workspace' }],
    inspections: { one: { kind: 'absent' } },
    dispatch: async (input) => ({ kind: 'accepted', sessionId: input.sessionId }),
  });
  const main = h.f.registrations.get('main');
  const tree = h.view();
  // Switch to Submissions tab and grab the handoff prop passed into playground.library.
  h.f.find(tree, (node) => node.props?.role === 'tab' && text(node) === '提交').props.onClick();
  const slot = findAll(h.view(), (node) => node.props?.name === 'playground.library').find((node) => node.props.data.section === 'submissions');
  assert.ok(slot);
  const { handoff } = slot.props.data;
  handoff.start({
    id: 'fixture',
    title: 'Fixture Challenge',
    optimization: {
      attemptId: 21,
      score: 71.5,
      sotaScore: 85,
      weakDimensions: [{ label: 'accuracy', score: 0.4, max: 1 }],
      constraint: 'Keep existing baseline',
      language: 'zh',
    },
  }, { direct: true });
  await h.checkStatement();
  assert.match(text(h.modal()), /派发主控提分/);
  const confirmBtn = h.modalButton('创建主控并派发提分');
  assert.ok(confirmBtn);
  await confirmBtn.props.onClick();
  const dispatched = h.dispatchCalls();
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].challengeId, 'fixture');
  assert.equal(dispatched[0].optimization.attemptId, 21);
  assert.equal(dispatched[0].optimization.constraint, 'Keep existing baseline');
  assert.equal(h.f.find(h.view(), (node) => node.props?.role === 'tab' && node.props['aria-selected'] === true && text(node) === '主控')?.type, 'button');
});
