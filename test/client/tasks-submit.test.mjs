import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deferred,
  findAll,
  raceMaterial,
  racePermissions,
  raceTicket,
  renderWithEffects,
  settle,
  submitFinal,
  submitFixture,
  submitOlder,
  submitTaskState,
  text,
} from './harness.mjs';

const submitRisk = { expectedAccount: { id: 'submit-account' }, requestId: 'quota-test', status: 'awaiting_user', latestAttemptId: 21, policy: { askFirst: true, reasons: ['quota_used_today'] } };

test('[submit-page] lifecycle uses evidence for the current request and excludes an older receipt', async (t) => {
  const f = await submitFixture(t, { state: { ...submitTaskState, submission: submitRisk, receipt: { ...submitFinal, attemptId: 21 } } });
  const pane = f.renderElement(f.renderElement(f.workflow()));
  const lifecycle = f.component(pane, 'Lifecycle');
  const steps = findAll(f.renderElement(lifecycle), (node) => node.type === 'li');
  assert.deepEqual(steps.map((step) => step.props['data-stage']), ['done', 'pending', 'current', 'pending', 'pending', 'pending']);
  assert.match(text(steps[3]), /取得编号.*尚未创建/);
  assert.match(text(steps[5]), /最终结果.*—/);
});

test('[submit-page] quota risk follows the persisted user-decision state', async (t) => {
  const f = await submitFixture(t, { account: submitRisk.expectedAccount.id });
  const workflow = f.workflow();
  const controls = (submissionState) => f.renderElement(workflow, { state: { ...submitTaskState, submission: submissionState } }).props.controls;
  assert.doesNotMatch(text(controls(undefined)), /本次提交有配额风险/);
  f.unmount(workflow.type);
  assert.doesNotMatch(text(controls({ ...submitRisk, status: 'dispatched' })), /本次提交有配额风险/);
  f.unmount(workflow.type);
  assert.match(text(controls(submitRisk)), /本次提交有配额风险/);
});

test('[submit-page] confirmation and cancellation call the existing handoff with the exact request ID', async (t) => {
  const calls = [];
  const f = await submitFixture(t, { state: { ...submitTaskState, submission: submitRisk }, submission: async (value) => { calls.push(value); return { ok: true }; } });
  const workflow = f.workflow();
  await f.btn(f.renderElement(workflow).props.controls, '知悉配额风险，继续本次提交').props.onClick();
  await f.btn(f.renderElement(workflow).props.controls, '取消本次请求').props.onClick();
  assert.deepEqual(calls, ['confirm_quota', 'cancel'].map((action) => ({ action, requestId: submitRisk.requestId, sessionId: f.session.id })));
});

test('[submit-page] material authorization resumes with the host ticket and keeps the one-operation default', async (t) => {
  const calls = [];
  const request = { requestId: 'material-test', operation: 'submit', scopes: [{ path: '/materials/bundle.zip', kind: 'file' }] };
  const f = await submitFixture(t, {
    materials: async (input) => {
      calls.push(input);
      return input.action === 'status' ? { ok: true, requests: [request], grants: [] }
        : { ok: true, input: { action: 'request', material_request_id: request.requestId, bundle_path: request.scopes[0].path } };
    },
    submission: async (input) => { calls.push(input); return { ok: true }; },
  });
  const permission = f.renderElement(f.workflow()).props.permissions;
  const sidebar = await f.mount(permission);
  assert.match(text(sidebar), /结果未知时/);
  assert.match(text(sidebar), /拒绝本次请求/);
  await f.btn(sidebar, '允许引用并继续交接').props.onClick();
  assert.deepEqual(calls.slice(1, 3), [
    { action: 'authorize', requestId: request.requestId, scope: 'operation', recursive: false, sessionId: f.session.id },
    { action: 'request', material_request_id: request.requestId, bundle_path: '/materials/bundle.zip', sessionId: f.session.id },
  ]);
});

for (const oldRead of ['resolves', 'rejects']) {
  test(`[submit-page] keeps the newest material request actionable when an older status read ${oldRead}`, async (t) => {
    const materialRequest = (requestId) => ({ requestId, operation: 'submit', scopes: [{ path: `/materials/${requestId}`, kind: 'file' }] });
    const snapshot = (request) => ({ ok: true, requests: [request], grants: [] });
    const oldRequest = materialRequest('old');
    const newRequest = materialRequest('new');
    const older = deferred();
    const newer = deferred();
    const statusReads = [
      older.promise.then((value) => {
        if (oldRead === 'rejects') throw new Error('Old permissions read failed');
        return value;
      }),
      newer.promise,
    ];
    const authorizations = [];
    const f = await submitFixture(t, {
      state: { ...submitTaskState, materialAccess: oldRequest },
      materials: async (input) => {
        if (input.action === 'status') return statusReads.shift() ?? snapshot(newRequest);
        authorizations.push(input);
        return { ok: true, input: { action: 'request', material_request_id: input.requestId } };
      },
      submission: async () => ({ ok: true }),
    });
    const permission = f.renderElement(f.workflow()).props.permissions;
    let cleanup;
    const changeRequest = (request) => {
      cleanup?.();
      f.effects.length = 0;
      f.renderElement(permission, { request });
      const [effect] = f.effects.splice(0);
      cleanup = effect();
    };
    changeRequest(oldRequest);
    changeRequest(newRequest);
    newer.resolve(snapshot(newRequest));
    await settle();
    assert.match(text(f.renderElement(permission, { request: newRequest })), /\/materials\/new/);

    older.resolve(snapshot(oldRequest));
    await settle();
    const sidebar = f.renderElement(permission, { request: newRequest });
    assert.match(text(sidebar), /\/materials\/new/);
    assert.doesNotMatch(text(sidebar), /\/materials\/old|Old permissions read failed/);
    await f.btn(sidebar, '允许引用并继续交接').props.onClick();
    assert.deepEqual(authorizations, [
      { action: 'authorize', requestId: 'new', scope: 'operation', recursive: false, sessionId: f.session.id },
    ]);
    cleanup?.();
  });
}

test('[submit-page] clears a previous permission card while reading the next request', async (t) => {
  const oldRequest = { requestId: 'old', operation: 'submit', scopes: [{ path: '/materials/old', kind: 'file' }] };
  const newRequest = { requestId: 'new', operation: 'submit', scopes: [{ path: '/materials/new', kind: 'file' }] };
  const newer = deferred();
  let reads = 0;
  const f = await submitFixture(t, {
    state: { ...submitTaskState, materialAccess: oldRequest },
    materials: async () => ++reads === 1 ? { ok: true, requests: [oldRequest], grants: [] } : newer.promise,
  });
  const permission = f.renderElement(f.workflow()).props.permissions;
  const oldSidebar = await f.mount(permission);
  assert.ok(f.btn(oldSidebar, '允许引用并继续交接'));
  f.effects.length = 0;
  const next = f.renderElement(permission, { request: newRequest });
  const [effect] = f.effects.splice(0);
  effect();
  assert.doesNotMatch(text(next), /\/materials\/old/);
  assert.equal(f.btn(f.renderElement(permission, { request: newRequest }), '允许引用并继续交接'), undefined);
  newer.resolve({ ok: true, requests: [newRequest], grants: [] });
  await settle();
  assert.match(text(f.renderElement(permission, { request: newRequest })), /\/materials\/new/);
});

test('[submit-page] shows the current grants and revokes them together when no requests are pending', async (t) => {
  const calls = [];
  let grants = [{ path: '/materials/bundle.zip', kind: 'file' }];
  const f = await submitFixture(t, {
    materials: async (input) => {
      calls.push(input);
      if (input.action === 'revoke') grants = [];
      return { ok: true, requests: [], grants };
    },
  });
  const permission = f.renderElement(f.workflow()).props.permissions;
  const sidebar = await f.mount(permission);
  assert.match(text(sidebar), /本次任务已允许的范围.*\/materials\/bundle\.zip/);
  assert.doesNotMatch(text(sidebar), /结果未知时|允许引用并继续交接/);
  assert.deepEqual(findAll(sidebar, (node) => node.type === 'button').map(text), ['撤销本任务全部材料授权']);
  await f.btn(sidebar, '撤销本任务全部材料授权').props.onClick();
  assert.deepEqual(calls, ['status', 'revoke', 'status'].map((action) => ({ action, sessionId: f.session.id })));
  const empty = f.renderElement(permission);
  assert.match(text(empty), /没有待授权的外部材料或任务级授权/);
  assert.equal(findAll(empty, (node) => node.type === 'button').length, 0);
});

test('[submit-page] status labels and symbols preserve the five evidenced outcomes', async (t) => {
  const f = await submitFixture(t);
  const cases = [
    [submitFinal, '评分完成', 'scored', 'square'],
    [{ status: 'evaluating', scoringState: { state: 'evaluating' } }, '评测中', 'evaluating', 'dot'],
    [{ status: 'failed', bundleNotReceived: true }, '未收到评测包，需重新提交', 'warning', 'dot'],
    [{ status: 'rejected' }, '未通过', 'error', 'ring'],
    [{ status: 'draft', submissionState: 'created' }, '已创建，上传未确认', 'warning', 'striped'],
  ];
  const items = cases.map(([item], index) => ({ challengeId: 'fixture', id: 21 + index, ...item }));
  const view = f.renderElement(f.openScores(), { history: { items } });
  const badges = findAll(view, (node) => node.props?.className === 'pg-badge pg-submit-status');
  assert.deepEqual(badges.map((badge) => [text(badge), badge.props['data-tone'], badge.props['data-shape']]), cases.map(([, ...expected]) => expected));
});

test('[review-138] the attention filter includes a failed submission without changing its status', async (t) => {
  const { createSubmissionOverview } = await import('../../lib/submission/overview.js');
  const account = 'fixture-account';
  const overview = createSubmissionOverview({
    baseUrl: 'https://play.example.test',
    getCurrentUser: async () => ({ authenticated: true, user: { id: account } }),
    getUserSubmissions: async () => [{
      attemptId: 21, challengeId: 'fixture', authorId: account, status: 'failed',
      time: '2026-11-26T16:00:00Z', scoringState: { state: 'failed', actionNeeded: true },
    }],
  });
  const history = await overview.history({ allChallenges: true, limit: 6 }, {});
  assert.equal(history.scoringTotals.attention, 1);

  const f = await submitFixture(t);
  const view = f.renderElement(f.openScores(), { history, status: 'attention' });
  const totals = f.find(view, (node) => node.props?.className === 'pg-submit-totals');
  assert.equal(text(findAll(totals, (node) => node.type === 'dd').at(-1)), '1');
  const badges = findAll(view, (node) => node.props?.className === 'pg-badge pg-submit-status');
  assert.deepEqual(badges.map(text), ['未通过']);
});

test('[submit-page] computes four totals on the Beijing day boundary and leaves unread counts blank', async (t) => {
  const date = new Date('2026-11-27T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const f = await submitFixture(t);
  const pane = f.openScores();
  const totals = (history) => findAll(f.renderElement(pane, { history }), (node) => node.type === 'dd').map(text);
  assert.deepEqual(totals({}), ['—', '—', '—', '—']);
  assert.deepEqual(totals({ items: [submitFinal, submitOlder, { ...submitOlder, id: 19, scoringState: undefined, status: 'failed', bundleNotReceived: true }] }), ['3', '1', '2', '1']);
});

test('[submit-page] compares two explicit final scores and omits dimensions without a scorecard', async (t) => {
  const f = await submitFixture(t);
  const pane = f.renderElement(f.openScores(), { history: { items: [submitFinal, submitOlder] },
    compare: [JSON.stringify(['fixture', 21, null]), JSON.stringify(['fixture', 20, null])] });
  const scorecard = f.renderElement(f.component(pane, 'Scorecard'));
  assert.match(text(scorecard), /总分\s+\+8\.5/);
  assert.equal(findAll(scorecard, (node) => node.props?.className === 'pg-submit-dimensions').length, 0);
});

for (const switchPlatform of [false, true]) {
  test(`[submit-page] shows the new summary during a detail read after changing ${switchPlatform ? 'platform' : 'submission'}`, async (t) => {
    const first = { ...submitFinal, baseUrl: 'https://first.example' };
    const next = { ...submitOlder, challengeTitle: 'New summary', ...(switchPlatform
      ? { id: first.id, baseUrl: 'https://second.example' } : { baseUrl: first.baseUrl }) };
    const earlier = deferred();
    const later = deferred();
    const inputs = [];
    const query = (input) => {
      inputs.push(input);
      return inputs.length === 1 ? earlier.promise : later.promise;
    };
    const f = await submitFixture(t);
    const pane = f.openScores();
    const scorecardFrom = (attempt) => f.component(f.renderElement(pane, { history: { items: [attempt] }, active: true, query }), 'Scorecard');
    let previousEffect;
    let cleanup;
    const renderScore = (attempt) => {
      const element = scorecardFrom(attempt);
      f.effects.length = 0;
      const card = f.renderElement(element);
      const [effect] = f.effects.splice(0);
      if (!previousEffect || effect.deps.some((dep, index) => dep !== previousEffect.deps[index])) {
        cleanup?.();
        cleanup = effect();
        previousEffect = effect;
      }
      return card;
    };
    renderScore(first);
    earlier.resolve({ ...first, challengeTitle: 'Old detail', authorName: 'Old submitter',
      scorecard: '{"dimensions":{"oldAccuracy":0.9}}', scoringState: { ...first.scoringState, displayScore: 99 } });
    await settle();
    assert.match(text(renderScore(first)), /Old detail.*99\.0.*oldAccuracy.*Old submitter/);

    renderScore(next);
    await settle();
    const pending = text(renderScore(next));
    assert.match(pending, /New summary.*63\.0/);
    assert.doesNotMatch(pending, /Old detail|99\.0|oldAccuracy|Old submitter/);
    assert.deepEqual(inputs.map(({ attemptId, baseUrl }) => [attemptId, baseUrl]), [[first.id, first.baseUrl], [next.id, next.baseUrl]]);

    later.resolve({ ...next, challengeTitle: 'New detail' });
    await settle();
    assert.match(text(renderScore(next)), /New detail.*63\.0/);
    cleanup?.();
  });
}

test('[submit-page] shows explicitly supplied numeric dimensions and ignores narrative fields', async (t) => {
  const f = await submitFixture(t);
  const view = f.renderElement(f.openScores(), { history: { items: [{ ...submitFinal, scorecard: '{"dimensions":{"accuracy":0,"trace":0.8,"note":"text"}}' }] } });
  const card = f.renderElement(f.component(view, 'Scorecard'));
  const dimensions = f.find(card, (node) => node.props?.className === 'pg-submit-dimensions');
  assert.match(text(dimensions), /accuracy.*0.*trace.*0.8/);
  assert.equal(findAll(dimensions, (node) => node.type === 'meter').length, 2);
  assert.doesNotMatch(text(dimensions), /note/);
});

test('[review-138] an authorization confirmed before leaving Submit resumes the original handoff once', async (t) => {
  const request = raceMaterial('original-material-request');
  const authorization = deferred();
  const calls = [];
  const f = await submitFixture(t, {
    state: { ...submitTaskState, materialAccess: request },
    materials: (input) => {
      calls.push(input);
      return input.action === 'status' ? Promise.resolve(racePermissions(request)) : authorization.promise;
    },
    submission: async (input) => { calls.push(input); return { ok: true }; },
  });
  const workflow = f.workflow();
  const permission = f.renderElement(workflow).props.permissions;
  const view = renderWithEffects(f, permission);
  view.update({});
  await settle();
  const authorize = f.btn(view.update({}), '允许引用并继续交接').props.onClick;
  const action = authorize();
  await authorize();
  assert.deepEqual(calls.filter(({ action }) => action === 'authorize').map(({ sessionId, requestId }) =>
    [sessionId, requestId]), [[f.session.id, request.requestId]]);

  assert.ok(f.openScores());
  view.unmount();
  f.unmount(workflow.type);
  const writes = f.stateWrites.length;
  authorization.resolve(raceTicket(request));
  await action;
  assert.deepEqual(calls.filter(({ action }) => action === 'request'), [{
    action: 'request', sessionId: f.session.id, material_request_id: request.requestId,
  }]);
  assert.equal(f.stateWrites.length, writes);
});

for (const [identity, change] of [
  ['account', { account: 'account-b' }],
  ['platform', { platformBase: 'https://other.example.test' }],
  ['task', { selected: undefined }],
]) {
  test(`[review-138] a pending material authorization cannot resume after changing the ${identity}`, async (t) => {
    const request = raceMaterial('original-material-request');
    const authorization = deferred();
    const submissions = [];
    const f = await submitFixture(t, {
      account: 'account-a', platformBase: 'https://play.example.test',
      state: { ...submitTaskState, materialAccess: request },
      materials: (input) => input.action === 'status' ? Promise.resolve(racePermissions(request)) : authorization.promise,
      submission: async (input) => { submissions.push(input); return { ok: true }; },
    });
    const workflow = f.workflow();
    const view = renderWithEffects(f, f.renderElement(workflow).props.permissions);
    view.update({});
    await settle();
    const action = f.btn(view.update({}), '允许引用并继续交接').props.onClick();
    assert.ok(f.openScores());
    view.unmount();
    f.unmount(workflow.type);
    f.renderElement(f.page, change);

    const writes = f.stateWrites.length;
    authorization.resolve(raceTicket(request));
    await action;
    assert.deepEqual(submissions, []);
    assert.equal(f.stateWrites.length, writes);
  });
}

test('[review-138] a pending authorization cannot resume a replaced material request', async (t) => {
  const request = raceMaterial('original-material-request');
  const replacement = raceMaterial('replacement-material-request');
  const authorization = deferred();
  const submissions = [];
  const f = await submitFixture(t, {
    state: { ...submitTaskState, materialAccess: request },
    materials: (input) => input.action === 'status' ? Promise.resolve(racePermissions(request)) : authorization.promise,
    submission: async (input) => { submissions.push(input); return { ok: true }; },
  });
  const workflow = f.workflow();
  const view = renderWithEffects(f, f.renderElement(workflow).props.permissions);
  view.update({});
  await settle();
  const action = f.btn(view.update({}), '允许引用并继续交接').props.onClick();
  const next = f.renderElement(workflow, { state: { ...submitTaskState, materialAccess: replacement } }).props.permissions;
  view.update(next.props);

  authorization.resolve(raceTicket(request));
  await action;
  assert.deepEqual(submissions, []);
  view.unmount();
});

for (const unmount of [false, true]) {
  test('[submit-race] rejects a mismatched authorization after ' + (unmount ? 'unmount' : 'switching material requests'), async (t) => {
    const a = raceMaterial('request-a'), b = raceMaterial('request-b');
    const authorization = deferred();
    const calls = [];
    let projected = a;
    const f = await submitFixture(t, {
      state: { ...submitTaskState, materialAccess: a },
      materials: (input) => {
        calls.push(input);
        return input.action === 'status' ? Promise.resolve(racePermissions(projected)) : authorization.promise;
      },
      submission: async (input) => { calls.push(input); return { ok: true }; },
    });
    const permission = f.renderElement(f.workflow()).props.permissions;
    const view = renderWithEffects(f, permission);
    view.update({ request: a });
    await settle();
    const authorize = f.btn(view.update({ request: a }), '允许引用并继续交接').props.onClick;
    const oldAction = authorize();
    assert.equal(calls.at(-1).requestId, a.requestId);
    if (unmount) {
      view.unmount();
    } else {
      projected = b;
      view.update({ request: b });
      await settle();
      assert.match(text(view.update({ request: b })), /\/materials\/request-b/);
    }
    const reads = calls.length;
    const writes = f.stateWrites.length;
    authorization.resolve(raceTicket(b));
    await oldAction;
    assert.equal(calls.length, reads, 'mismatched authorization cannot resume or refresh');
    assert.equal(f.stateWrites.length, writes, 'the expired action cannot write state');
    assert.ok(calls.every((input) => input.material_request_id !== a.requestId));
    if (!unmount) {
      await authorize();
      assert.equal(calls.length, reads, 'the previous authorization button can no longer send an RPC');
      view.unmount();
    }
  });
}

for (const failure of [false, true]) {
  test('[submit-race] keeps current permissions when the previous status read ' + (failure ? 'fails' : 'succeeds') + ' late', async (t) => {
    const a = raceMaterial('request-a'), b = raceMaterial('request-b');
    const old = deferred(), latest = deferred();
    const reads = [old, latest];
    const authorizations = [];
    const f = await submitFixture(t, {
      state: { ...submitTaskState, materialAccess: a },
      materials: async (input) => {
        if (input.action === 'status') return reads.shift()?.promise ?? racePermissions(b);
        authorizations.push(input);
        return raceTicket(b);
      },
      submission: async () => ({ ok: true }),
    });
    const permission = f.renderElement(f.workflow()).props.permissions;
    const view = renderWithEffects(f, permission);
    view.update({ request: a });
    view.update({ request: b });
    latest.resolve(racePermissions(b));
    await settle();
    const writes = f.stateWrites.length;
    if (failure) old.reject(new Error('expired status read'));
    else old.resolve(racePermissions(a));
    await settle();
    const sidebar = view.update({ request: b });
    assert.match(text(sidebar), /\/materials\/request-b/);
    assert.doesNotMatch(text(sidebar), /\/materials\/request-a|expired status read/);
    assert.equal(f.stateWrites.length, writes);
    await f.btn(sidebar, '允许引用并继续交接').props.onClick();
    assert.deepEqual(authorizations.map(({ requestId }) => requestId), [b.requestId]);
    view.unmount();
  });
}

test('[submit-race] refreshes score details when the same attempt gains a final summary', async (t) => {
  const evaluating = { ...submitFinal, status: 'evaluating', updatedAt: '2026-11-27T00:00:00Z', scoringState: { state: 'evaluating' } };
  const scored = { ...submitFinal, updatedAt: '2026-11-27T00:02:00Z' };
  const initial = deferred(), refresh = deferred(), afterFinal = deferred();
  const replies = [initial, refresh, afterFinal];
  const inputs = [];
  const query = (input) => { inputs.push(input); return replies.shift().promise; };
  const f = await submitFixture(t);
  const pane = f.openScores();
  const card = (attempt) => f.component(f.renderElement(pane, { history: { items: [attempt] }, query }), 'Scorecard');
  const view = renderWithEffects(f, card(evaluating));
  view.update(card(evaluating).props);
  const old = { ...evaluating, authorName: 'Earlier submitter label', scorecard: '{"dimensions":{"oldMetric":0.2}}' };
  initial.resolve(old);
  await settle();
  assert.match(text(view.update(card(evaluating).props)), /oldMetric/);
  const manual = f.btn(view.update(card(evaluating).props), '刷新结果').props.onClick();
  assert.equal(inputs.length, 2);
  const immediate = text(view.update(card(scored).props));
  assert.match(immediate, /71\.5.*评分完成/);
  assert.doesNotMatch(immediate, /oldMetric|Earlier submitter label/);
  assert.equal(inputs.length, 3, 'a newer observation of the same attempt triggers a detail read');

  // Even the latest read can hit a stale platform replica.
  afterFinal.resolve(old);
  refresh.resolve(old);
  await manual;
  await settle();
  const settled = text(view.update(card(scored).props));
  assert.match(settled, /71\.5.*评分完成/);
  assert.doesNotMatch(settled, /oldMetric|Earlier submitter label/);
  view.unmount();
});

test('[submit-race] ignores detail for A arriving after the user selects B', async (t) => {
  const a = { ...submitFinal, challengeTitle: 'Submission A' };
  const b = { ...submitOlder, challengeTitle: 'Submission B' };
  const old = deferred(), latest = deferred();
  const query = ({ attemptId }) => attemptId === a.id ? old.promise : latest.promise;
  const f = await submitFixture(t);
  const pane = f.openScores();
  const card = (picked) => f.component(f.renderElement(pane, { history: { items: [a, b] }, query, picked }), 'Scorecard');
  const view = renderWithEffects(f, card(a));
  view.update(card(a).props);
  view.update(card(b).props);
  latest.resolve({ ...b, authorName: 'Submitter B' });
  await settle();
  const writes = f.stateWrites.length;
  old.resolve({ ...a, authorName: 'Submitter A' });
  await settle();
  const result = text(view.update(card(b).props));
  assert.match(result, /Submission B.*63\.0.*Submitter B/);
  assert.doesNotMatch(result, /Submission A|Submitter A|71\.5/);
  assert.equal(f.stateWrites.length, writes);
  view.unmount();
});

test('[submit-race] discards a stale confirmation reply and rejects the earlier button callback', async (t) => {
  const older = deferred();
  const calls = [];
  const f = await submitFixture(t, {
    state: { ...submitTaskState, submission: submitRisk },
    submission: (input) => { calls.push(input); return older.promise; },
  });
  const workflow = f.workflow();
  const view = renderWithEffects(f, workflow);
  const a = view.update().props.controls;
  const confirm = f.btn(a, '知悉配额风险，继续本次提交').props.onClick;
  const inFlight = confirm();
  const b = { ...submitTaskState, submission: { ...submitRisk, requestId: 'second-quota' } };
  view.update({ state: b });
  const writes = f.stateWrites.length;
  older.resolve({ ok: false, error: { message: 'old confirmation failed' }, submission: { ...submitRisk, status: 'dispatched' } });
  await inFlight;
  assert.equal(f.stateWrites.length, writes);
  const current = view.update({ state: b });
  assert.equal(current.props.request.requestId, b.submission.requestId);
  assert.doesNotMatch(text(current.props.error), /old confirmation failed/);
  await confirm();
  assert.deepEqual(calls.map(({ requestId }) => requestId), [submitRisk.requestId]);
  view.unmount();
});

test('[submit-race] ignores an earlier projection read failing after a fresh session is shown', async (t) => {
  const previous = deferred(), current = deferred();
  const f = await submitFixture(t);
  const task = f.task();
  const view = renderWithEffects(f, task);
  const refresh = (id) => id === f.session.id ? previous.promise : current.promise;
  view.update({ refreshProjections: refresh });
  const next = { ...f.session, id: 'other-task' };
  view.update({ session: next, refreshProjections: refresh });
  current.resolve();
  await settle();
  const writes = f.stateWrites.length;
  previous.reject(new Error('previous projection failed'));
  await settle();
  assert.equal(view.update({ session: next, refreshProjections: refresh }).type.name, 'TaskWorkflow');
  assert.equal(f.stateWrites.length, writes);
  view.unmount();
});
