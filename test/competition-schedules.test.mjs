import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalog } from '../lib/catalog.js';
import { createCompetitionSchedulesReader } from '../lib/competition-schedules.js';
import { readCompetitionNotices } from '../lib/competition-notices.js';
import { actOnNotices, createNoticeState, enterNotices } from '../src/client/controller/competition-notice-state.js';

const pageUrl = new URL('https://play.example/contests');
const firstEntry = '/assets/index-AbCd1234.js';
const nextEntry = '/assets/weekly-Q7v8X_9z.js';
const page = (entry) => `<!doctype html><head><script crossorigin SRC="${entry}" type=module></script></head>`;
const bohrProduct = 'bohr-product';
const scientificFacilities = 'scientific-facilities';
const pku = 'pku';
const futureIndustries = 'future-industries';
const unavailable = { periods: undefined, stale: true };

test('first visit lists confirmed live contests by deadline, ignoring expired status, invalid dates and unzoned windows', () => {
  const now = Date.parse('2026-11-25T10:00:00+08:00');
  const item = (key, fields) => ({ key, source: 'seasons', ...fields });
  const snapshot = { ok: true, scope: 'example', sources: ['seasons', 'hub'], items: [
    item('no-date', { officialStatus: 'active' }),
    item('active-but-ended', { officialStatus: 'open', endAt: '2026-11-25T02:00:00Z' }),
    item('invalid-calendar', { startAt: '2026-02-30T00:00:00Z', endAt: '2027-01-01T00:00:00Z' }),
    item('need-zone', { startAt: '2026-01-01T00:00:00', endAt: '2027-01-01T00:00:00' }),
    item('closed', { officialStatus: 'closed', startAt: '2026-11-20T12:00:00Z', endAt: '2026-12-20T12:00:00Z' }),
    item('today', { startAt: '2026-11-25T02:00:00Z', endAt: '2026-11-25T21:00:00+08:00' }),
    item('today', { source: 'hub', officialStatus: 'active' }),
    item('future', { startAt: '2026-11-26T10:00:00+08:00', endAt: '2026-11-27T10:00:00+08:00' }),
  ] };
  const fresh = createNoticeState();
  assert.equal(enterNotices(fresh, { ...snapshot, ok: false }, now).state, fresh);
  const first = enterNotices(fresh, snapshot, now);
  assert.equal(first.kind, 'overview');
  assert.deepEqual(first.items.map(({ key }) => key), ['today', 'no-date']);
  const confirmed = actOnNotices(first.state, first, 'acknowledge', now);
  assert.deepEqual(enterNotices(createNoticeState(JSON.parse(JSON.stringify(confirmed))), snapshot, now).items, []);
  const empty = enterNotices(fresh, { ...snapshot, items: [] }, now);
  assert.deepEqual(empty.items, []);
  assert.equal(enterNotices(empty.state, snapshot, now).kind, 'new');
});

test('Beijing midnight snooze retains only unexpired entries and does not hide or acknowledge another batch', () => {
  const time = '2026-11-25T23:58:00+08:00';
  const row = (key, endAt) => ({ key, source: 'seasons', officialStatus: 'open', endAt });
  const snapshot = { ok: true, scope: 'example', sources: ['seasons'], items: [
    row('at-midnight', '2026-11-26T00:00:00+08:00'), row('remaining', '2026-11-27T00:00:00+08:00'),
  ] };
  const overview = enterNotices(createNoticeState(), snapshot, time);
  const snoozed = actOnNotices(overview.state, overview, 'snooze', time);
  snapshot.items.push(row('new-round', '2026-11-28T00:00:00+08:00'));
  const newlyPublished = enterNotices(snoozed, snapshot, '2026-11-25T15:59:59Z');
  assert.deepEqual(newlyPublished.items.map(({ key }) => key), ['new-round']);
  const handled = actOnNotices(newlyPublished.state, newlyPublished, 'acknowledge', time);
  const partial = enterNotices(handled, { ...snapshot, sources: ['hub'], items: [] }, '2026-11-25T16:00:00Z');
  assert.deepEqual(partial.items, []);
  const resumed = enterNotices(partial.state, snapshot, '2026-11-25T16:00:00Z');
  assert.equal(resumed.kind, 'reminder');
  assert.deepEqual(resumed.items.map(({ key }) => key), ['remaining']);
  assert.deepEqual(resumed.state.sites.example.acknowledged, ['new-round']);
});

test('a recovering source can confirm a previously unverified first-use contest alongside a due reminder', () => {
  const row = (source, key, officialStatus) => ({ source, key, officialStatus });
  const firstDay = '2026-11-25T10:00:00+08:00';
  const secondDay = '2026-11-26T10:00:00+08:00';
  const snapshot = { ok: true, scope: 'example', sources: ['hub'], items: [
    row('hub', 'snoozed', 'active'), row('hub', 'unknown'), row('hub', 'finished', 'closed'),
  ] };
  const first = enterNotices(createNoticeState(), snapshot, firstDay);
  assert.deepEqual(first.items.map(item => item.key), ['snoozed']);
  const snoozed = actOnNotices(first.state, first, 'snooze', firstDay);
  snapshot.items[1].officialStatus = 'active';
  const sameSource = enterNotices(snoozed, snapshot, firstDay);
  assert.deepEqual(sameSource.items, []);
  snapshot.sources.push('seasons');
  snapshot.items = [row('seasons', 'unknown', 'active'), row('seasons', 'snoozed', 'active'), row('seasons', 'finished', 'active')];
  const recovered = enterNotices(sameSource.state, snapshot, secondDay);
  assert.deepEqual(recovered.items.map(item => item.key), ['snoozed', 'unknown']);
  assert.equal(recovered.kind, 'reminder');
  const acknowledged = actOnNotices(recovered.state, recovered, 'acknowledge', secondDay);
  snapshot.sources.push('overview');
  snapshot.items.push(row('overview', 'unknown', 'active'));
  assert.deepEqual(enterNotices(acknowledged, snapshot, secondDay).items, []);
});

test('v1 migration preserves discovery and opt-out without treating historical discovery as acknowledgment', () => {
  const site = 'https://play.example';
  const input = { enabled: false, seen: { [site]: { sources: ['seasons'], keys: ['known'] } } };
  const migrated = createNoticeState(input);
  const snapshot = { ok: true, scope: site, sources: ['seasons'], items: [{ key: 'known', source: 'seasons', officialStatus: 'active' }] };
  assert.deepEqual(migrated.sites[site].acknowledged, []);
  const now = Date.now();
  assert.equal(enterNotices(migrated, snapshot, now).status, 'disabled');
  const enabled = actOnNotices(migrated, null, 'enable', now);
  const next = enterNotices(enabled, snapshot, now);
  assert.deepEqual(next.items, []);
  snapshot.items.push({ key: 'next', source: 'seasons', officialStatus: 'active' });
  assert.deepEqual(enterNotices(next.state, snapshot, now).items.map(({ key }) => key), ['next']);
  const enabledUpgrade = enterNotices(createNoticeState({ ...input, enabled: true }), snapshot, now);
  assert.deepEqual(enabledUpgrade.items.map(({ key }) => key), ['next']);
});

function bohrBundle(includeFifth = false) {
  return `
    throw new Error("The reader must not execute the bundle");
    const opening = "2026-10-21T16:00:00+08:00", midnight = "2026-11-03T24:00:00+08:00";
    const tracks = Object.freeze([{key: "skill", challengeId: "slot-z"}, {key: "github", challengeId: "slot-a"},
      {key: "pending", challengeId: null}]);
    const entries = Object.freeze(["mapped-z", "mapped-a"]);
    const mappedSlots = Object.freeze(entries.map((challenge, index) =>
      Object.freeze({key: String(index + 1).padStart(2, "0"), challengeId: challenge})));
    const thirdGroups = Object.freeze([
      Object.freeze({key: "reading", challengeIds: Object.freeze(["read-z", "read-a"])}),
      {key: "writing", challengeIds: Object.freeze(["write-z"])},
    ]);
    const fourthGroups = Object.freeze([{key: "search", challengeIds: Object.freeze(["mapped-a", "search-z"])}]);
    const bonus = "bonus-3";
    const deployedPeriods = Object.freeze([
      {slug: "1", labelZh: "第一期", startAt: opening, endAt: midnight, layout: "tracks", slots: tracks},
      {slug: "2", labelZh: "第二期", startAt: "2026-11-04T16:00:00+08:00", endAt: "2026-11-11T16:00:00+08:00",
        layout: "challenges", slots: mappedSlots},
      {slug: "3", labelZh: "第三期", startAt: "2026-11-11T16:00:00+08:00", endAt: "2026-11-18T16:00:00+08:00",
        layout: "trackGroups", groups: thirdGroups, bonusId: bonus, slots: makeSlots(thirdGroups, bonus)},
      {slug: "4", labelZh: "第四期", startAt: "2026-11-18T21:00:00+08:00", endAt: "2026-11-25T21:00:00+08:00",
        layout: "trackGroups", groups: fourthGroups, bonusId: null, slots: makeSlots(fourthGroups, null)},
      ${includeFifth ? `{slug: "5", labelZh: "第五期", startAt: "2026-11-25T21:00:00+08:00", endAt: "2026-12-02T21:00:00+08:00",
        layout: "trackGroups", groups: Object.freeze([]), slots: []},` : ''}
    ].map(period => Object.freeze({
      ...period, challengeIds: Object.freeze(period.slots.map(slot => slot.challengeId).filter(Boolean)),
    })));
  `;
}

const fourPeriods = [
  { slug: '1', labelZh: '第一期', startAt: '2026-10-21T16:00:00+08:00', endAt: '2026-11-03T24:00:00+08:00',
    challengeIds: ['slot-z', 'slot-a'] },
  { slug: '2', labelZh: '第二期', startAt: '2026-11-04T16:00:00+08:00', endAt: '2026-11-11T16:00:00+08:00',
    challengeIds: ['mapped-z', 'mapped-a'] },
  { slug: '3', labelZh: '第三期', startAt: '2026-11-11T16:00:00+08:00', endAt: '2026-11-18T16:00:00+08:00',
    challengeIds: ['read-z', 'read-a', 'write-z', 'bonus-3'],
    groups: [{ key: 'reading', challengeIds: ['read-z', 'read-a'] }, { key: 'writing', challengeIds: ['write-z'] },
      { key: 'bonus', challengeIds: ['bonus-3'] }] },
  { slug: '4', labelZh: '第四期', startAt: '2026-11-18T21:00:00+08:00', endAt: '2026-11-25T21:00:00+08:00',
    challengeIds: ['mapped-a', 'search-z'], groups: [{ key: 'search', challengeIds: ['mapped-a', 'search-z'] }] },
];
const fifthPeriod = {
  slug: '5', labelZh: '第五期', startAt: '2026-11-25T21:00:00+08:00', endAt: '2026-12-02T21:00:00+08:00',
  challengeIds: [],
};

function facilitiesBundle(published = false) {
  return `
    const aK = "2026-11-13T20:00:00+08:00", cV = ${published ? '"2026-12-10T20:00:00+08:00"' : 'null'};
    const rQ = [
      {key: "p1", name: {zh: "第一期", en: "Period 1"}, openAt: aK, endAt: "2026-11-14T20:00:00+08:00"},
      {key: "p2", name: {zh: "第二期", en: "Period 2"}, openAt: cV, endAt: null},
    ];
    const hR = ${published ? '"facility-new"' : 'null'};
    const xJ = [
      {code: "Q01", period: "p1", direction: "microscopy", challengeId: "facility-z", title: {zh: "样品分析"}, summary: {zh: "样品分析摘要", en: "Sample summary"}, facts: {zh: "要点"}},
      {code: "Q02", period: "p2", direction: "imaging", challengeId: "facility-future", summary: {zh: "成像摘要", en: "Imaging summary"}, facts: {zh: "要点"}},
      {code: "Q03", period: "p1", direction: "imaging", challengeId: "facility-a", summary: {zh: "成像二摘要"}, facts: {zh: "要点"}},
      {code: "Q04", period: "p2", direction: "microscopy", challengeId: hR, summary: {zh: "显微二摘要"}, facts: {zh: "要点"}},
      {code: "Q05", period: "p1", direction: "imaging", challengeId: null, summary: {zh: "待公布"}, facts: {zh: "要点"}},
    ];
    const decoy = [{code: "Q01", period: "p1", challengeId: "unrelated"}];
  `;
}

const facilitiesPeriods = [
  { slug: '1', labelZh: '第一期', startAt: '2026-11-13T20:00:00+08:00', endAt: '2026-11-14T20:00:00+08:00',
    challengeIds: ['facility-z', 'facility-a'] },
  { slug: '2', labelZh: '第二期', challengeIds: ['facility-future'] },
];
const publishedFacilitiesPeriods = [facilitiesPeriods[0], {
  slug: '2', labelZh: '第二期', startAt: '2026-12-10T20:00:00+08:00', challengeIds: ['facility-future', 'facility-new'],
}];

function pkuBundle(extended = false) {
  return `
    const kR = "2026-11-06T20:00:00+08:00", qK = "pku-slides-z";
    const hP = [
      {key: "science", name: {zh: "科学挑战", en: "Science Challenge"}, desc: {zh: "科学", en: "Science"}},
      {key: "efficiency", name: {zh: "${extended ? '学术效率赛道' : '学术效率'}", en: "Research Productivity"},
        desc: {zh: "学术", en: "Productivity"}},
    ];
    const dU = [
      {id: "science-1", track: "science", name: {zh: "第一期", en: "Round 1"}, startAt: kR, endAt: "2026-11-07T20:00:00+08:00",
        challenges: [{id: "pku-science-z", title: {zh: "挑战一", en: "Challenge 1"}},
          {id: "pku-science-a", title: {zh: "挑战二", en: "Challenge 2"}}]},
      {id: "efficiency-1", track: "efficiency", name: {zh: "第一期", en: "Round 1"}, startAt: kR, endAt: "2026-11-13T20:00:00+08:00",
        challenges: [{id: "pku-product", title: {zh: "文献解析", en: "Document parsing"}}]},
      ${extended ? `{id: "efficiency-3", track: "efficiency", name: {zh: "第三期", en: "Round 3"},
        startAt: "2026-11-20T20:00:00+08:00", endAt: "2026-11-27T20:00:00+08:00",
        groups: [{key: "writing", title: {zh: "写作", en: "Writing"}}, {key: "slides", title: {zh: "幻灯片", en: "Slides"}}],
        challenges: [{id: qK, group: "slides", title: {zh: "学术汇报", en: "Academic presentation"}},
          {id: "pku-writing-a", group: "writing", title: {zh: "写作助手", en: "Writing assistant"}}]},` : ''}
    ];
  `;
}

const pkuPeriods = [
  { slug: 'science-1', labelZh: '科学挑战 · 第一期', labelEn: 'Science Challenge · Round 1', startAt: '2026-11-06T20:00:00+08:00', endAt: '2026-11-07T20:00:00+08:00',
    challengeIds: ['pku-science-z', 'pku-science-a'] },
  { slug: 'efficiency-1', labelZh: '学术效率 · 第一期', labelEn: 'Research Productivity · Round 1', startAt: '2026-11-06T20:00:00+08:00', endAt: '2026-11-13T20:00:00+08:00',
    challengeIds: ['pku-product'] },
];
const extendedPkuPeriods = [pkuPeriods[0], { ...pkuPeriods[1], labelZh: '学术效率赛道 · 第一期' }, {
  slug: 'efficiency-3', labelZh: '学术效率赛道 · 第三期', labelEn: 'Research Productivity · Round 3', startAt: '2026-11-20T20:00:00+08:00', endAt: '2026-11-27T20:00:00+08:00',
  challengeIds: ['pku-slides-z', 'pku-writing-a'],
  groups: [{ key: 'writing', labelZh: '写作', labelEn: 'Writing', challengeIds: ['pku-writing-a'] }, { key: 'slides', labelZh: '幻灯片', labelEn: 'Slides', challengeIds: ['pku-slides-z'] }],
}];
const sfPeriodJoin = 'function renderSfPeriods() { return rQ.map((p) => xJ.filter((q) => q.period === p.key)); }\n';

function futureIndustriesBundle(extended = false) {
  return `
    const fOpen = "2026-12-21T20:00+08:00", fClose = "2026-12-28T20:00+08:00";
    const Lm = [
      {key: "p1", name: {zh: "预赛阶段", en: "Preliminary round"}, openAt: fOpen, endAt: fClose},
      ${extended ? '{key: "p2", name: {zh: "决赛阶段", en: "Final round"}, openAt: "2027-01-04T20:00+08:00", endAt: "2027-01-11T20:00+08:00"},' : ''}
    ];
    const $S = [
      {key: "quantum", title: {zh: "量子计算", en: "Quantum computing"}, summary: {zh: "量子方向", en: "Quantum track"}},
      {key: "fusion", title: {zh: "核聚变", en: "Nuclear fusion"}, summary: {zh: "聚变方向", en: "Fusion track"}},
    ];
    const Fb = [
      {code: "F01", period: "p1", direction: "quantum", challengeId: "fi-q1", title: {zh: "量子一", en: "Q1"}, summary: {zh: "简介", en: "Intro"}, resources: "GPU"},
      {code: "F02", period: "p1", direction: "fusion", challengeId: "fi-f1", title: {zh: "聚变一", en: "F1"}, summary: {zh: "简介", en: "Intro"}, resources: "CPU"},
      {code: "F03", period: "p1", direction: "fusion", challengeId: null, title: {zh: "待公布", en: "TBD"}, summary: {zh: "待公布", en: "TBD"}, resources: "CPU"},
      ${extended ? '{code: "F04", period: "p2", direction: "quantum", challengeId: "fi-q2", title: {zh: "决赛一", en: "Final 1"}, summary: {zh: "简介", en: "Intro"}, resources: "GPU"},' : ''}
    ];
    function renderFiPeriods() { return Lm.map((p) => Fb.filter((q) => q.period === p.key)); }
  `;
}

const futureIndustriesBasePeriods = [
  {
    slug: '1', labelZh: '预赛阶段', labelEn: 'Preliminary round',
    startAt: '2026-12-21T20:00+08:00', endAt: '2026-12-28T20:00+08:00',
    challengeIds: ['fi-q1', 'fi-f1'],
    groups: [
      { key: 'quantum', labelZh: '量子计算', labelEn: 'Quantum computing', challengeIds: ['fi-q1'] },
      { key: 'fusion', labelZh: '核聚变', labelEn: 'Nuclear fusion', challengeIds: ['fi-f1'] },
    ],
  },
];
const extendedFutureIndustriesPeriods = [
  ...futureIndustriesBasePeriods,
  {
    slug: '2', labelZh: '决赛阶段', labelEn: 'Final round',
    startAt: '2027-01-04T20:00+08:00', endAt: '2027-01-11T20:00+08:00',
    challengeIds: ['fi-q2'],
    groups: [
      { key: 'quantum', labelZh: '量子计算', labelEn: 'Quantum computing', challengeIds: ['fi-q2'] },
    ],
  },
];
const firstBundle = bohrBundle() + facilitiesBundle() + sfPeriodJoin + pkuBundle() + futureIndustriesBundle();
const nextBundle = bohrBundle(true) + facilitiesBundle(true) + sfPeriodJoin + pkuBundle(true) + futureIndustriesBundle(true);
const firstSchedules = {
  [bohrProduct]: { periods: fourPeriods },
  [scientificFacilities]: { periods: facilitiesPeriods },
  [pku]: { periods: pkuPeriods },
  [futureIndustries]: { periods: futureIndustriesBasePeriods },
};
const nextSchedules = {
  [bohrProduct]: { periods: [...fourPeriods, fifthPeriod] },
  [scientificFacilities]: { periods: publishedFacilitiesPeriods },
  [pku]: { periods: extendedPkuPeriods },
  [futureIndustries]: { periods: extendedFutureIndustriesPeriods },
};
const unavailableSchedules = {
  [bohrProduct]: unavailable,
  [scientificFacilities]: unavailable,
  [pku]: unavailable,
  [futureIndustries]: unavailable,
};

// Most tests change a bundle under the same entry URL, so they retry a failed decode at once.
function fixture({ decodeRetryMs = 0 } = {}) {
  const files = new Map([[pageUrl.pathname, page(firstEntry)], [firstEntry, firstBundle]]);
  const requests = [];
  const reader = createCompetitionSchedulesReader({
    baseUrl: pageUrl.origin,
    decodeRetryMs,
    async readText(url, { signal }) {
      requests.push(url.href);
      signal.throwIfAborted();
      if (!files.has(url.pathname)) throw new Error('Not found');
      return files.get(url.pathname);
    },
  });
  return { reader, files, requests };
}

test('contest alerts keep healthy sources independent and extract the published weekly summary, rewards and resources', async () => {
  const { reader, files } = fixture();
  files.set(firstEntry, firstBundle + `const pageCopy = {zh:{themeTitle:"主题", chatCardCompute:"进群申领算力", periods:{1:{intro:"本期阅读论文"}},rewardPool:"周赛奖励"},
    en:{themeTitle:"Theme",chatCardCompute:"Request compute",periods:{1:{intro:"Read research papers"}},rewardPool:"Weekly prizes"}};`);
  const client = { baseUrl: pageUrl.origin, getCompetitionSchedules: (options) => reader.read(options),
    noticeSeasons: async () => [{ slug: 'new', nameZh: '新比赛', status: 'active', rules: { awards: [{ zh: '优秀奖' }] }, rounds: [{ seq: 1, status: 'closed' }] }],
    noticeHub: async () => [{ slug: 'new', nameZh: '新比赛', hasPage: true, hub: { description: { en: 'A contest' } } },
      { slug: 'hub-only', nameEn: 'Hub only', hasPage: false }] };
  const snapshot = await readCompetitionNotices(client);
  const first = snapshot.items.find((row) => row.source === bohrProduct);
  assert.deepEqual([first.summaryZh, first.summary, first.rewardZh, first.resources], ['本期阅读论文', 'Read research papers', '周赛奖励', 'Request compute']);
  const season = snapshot.items.find((row) => row.source === 'seasons');
  const round = snapshot.items.find((row) => row.parentKey === season.key);
  assert.equal(season.officialStatus, 'active');
  assert.deepEqual(season.target, { kind: 'collection', season: 'new' });
  assert.deepEqual(round.target, season.target);
  assert.equal(round.officialStatus, 'closed');
  assert.equal(round.rewardZh, '全赛奖项：优秀奖');
  assert.equal(round.summary, 'A contest');
  assert.equal(season.key, snapshot.items.find((row) => row.source === 'hub').key);
  assert.equal(season.webUrl, 'https://play.example/competition/new');
  const partial = await readCompetitionNotices({ ...client, noticeSeasons: async () => { throw Error('offline'); },
    getCompetitionSchedules: async () => ({ [bohrProduct]: { periods: fourPeriods, stale: true } }) });
  assert.deepEqual(partial.sources, ['catalog', 'hub']);
  assert.ok(partial.items.some((row) => row.title === 'Hub only'));
  assert.ok(!partial.items.some((row) => row.source === bohrProduct));
});

test('only a published period with one available challenge has a concrete notice target', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-26T08:00:00Z'));
  const client = { baseUrl: pageUrl.origin, noticeSeasons: async () => [], noticeHub: async () => [],
    getCompetitionSchedules: async () => ({
      [bohrProduct]: { periods: [fourPeriods[0], { ...fifthPeriod, challengeIds: ['actual-id'] }] },
      [scientificFacilities]: { periods: [{ ...fifthPeriod, startAt: '2026-12-02T00:00:00Z', challengeIds: ['unreleased-id'] }] },
    }) };
  const { items } = await readCompetitionNotices(client);
  assert.deepEqual(items.filter((item) => item.source === bohrProduct).map((item) => item.target), [
    { kind: 'collection', competition: bohrProduct, period: '1' },
    { kind: 'challenge', challengeId: 'actual-id', title: 'actual-id', competition: bohrProduct, period: '5' },
  ]);
  assert.deepEqual(items.find((item) => item.source === scientificFacilities).target, { kind: 'collection', competition: scientificFacilities, period: '5' });
  assert.ok(!JSON.stringify(items).includes('unreleased-id'));
});

test('a Science Knights scoring round alert names its exact official catalog group', async () => {
  const client = { baseUrl: pageUrl.origin, noticeSeasons: async () => [{ slug: 's4', rounds: [{ seq: 8 }, { seq: 9 }] }],
    noticeHub: async () => [], getCompetitionSchedules: async () => ({}) };
  const { items } = await readCompetitionNotices(client);
  assert.deepEqual(items.filter((item) => item.parentKey).map((item) => item.target), [
    { kind: 'collection', competition: 'knight-s4', group: 'r8' }, { kind: 'collection', competition: 'knight-s4', group: 'r9' },
  ]);
});

const overviewSource = (extraCards = '') => `
  const stations = [];
  const officialContestCards = [
    {id: "bohr-product", track: "product", ...status(), title: "周赛", description: "", enterTarget: "competition/bohr-product"},
    {id: "deploy-main", track: "deploy", title: "模型部署赛", description: "", enterTarget: "competition/llm-deploy"},
    {id: "agent", track: "agent", title: "Agent 赛", description: "", enterTarget: "competition/another-agent-page"},
    {id: "knight-s4", track: "knight", title: "科学骑士大师赛", description: "", enterTarget: "hackathon-s4"},
    ${extraCards}
    ...stations.map(campusContest)
  ];
  const unrelated = [{id: "decoy", title: "Decoy", description: "", enterTarget: "questions/decoy"}];
`;

test('contest alerts read standalone cards from the official overview and skip existing or unsafe entries', async () => {
  const { reader, files, requests } = fixture();
  const client = { baseUrl: pageUrl.origin, getCompetitionSchedules: (options) => reader.read(options),
    noticeSeasons: async () => [], noticeHub: async () => [
      { slug: 'hub-alias', nameEn: 'Hub contest', hasPage: true }, { slug: 'future-masters', nameEn: 'Separate hub contest', hasPage: true },
    ] };
  files.set(firstEntry, firstBundle + overviewSource(`
    {id: "materials-card", track: "research", title: "材料科研专项赛", description: "", enterTarget: "competition/dpa-eval/overview"},
    {id: "industries-card", track: "research", title: "未来产业专项赛", description: "", enterTarget: "competition/FutureIndustries"},
  `));
  const baseline = await readCompetitionNotices(client);
  assert.ok(baseline.sources.includes('overview'));
  assert.deepEqual(baseline.items.filter((item) => item.source === 'overview'), []);

  const later = `
    const slug = "future-masters", route = \`questions/\${slug}\`;
    const begins = "2026-12-01T20:00:00+08:00", deadline = "2026-12-04T20:00:00+08:00";
    ${overviewSource(`
      {id: slug, track: "research", ...status(), title: "未来大师赛", titleEn: "Future Masters",
        description: "未来的独立赛事", descriptionEn: "A future standalone contest",
        date: windowText(Date.parse(begins), Date.parse(deadline)), enterTarget: route},
      {id: "new-lab", track: "research", title: "新实验赛", description: pendingCopy(),
        date: windowText(Date.parse("2026-02-31T00:00:00Z"), Date.parse("2026-02-21T00:00:00")), enterTarget: "competition/new-lab"},
      {id: "duplicate-hub", track: "research", title: "赛事中心条目", description: "", enterTarget: "competition/hub-alias"},
      {id: "foreign", track: "research", title: "Foreign", description: "", enterTarget: "https://foreign.example/competition/foreign"},
      {id: "traversal", track: "research", title: "Traversal", description: "", enterTarget: "questions/../competition/traversal"},
    `)}
  `;
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, nextBundle + later);
  const snapshot = await readCompetitionNotices(client);
  assert.deepEqual(snapshot.items.filter((item) => item.source === 'overview'), [
    { source: 'overview', key: '["future-masters"]', titleZh: '未来大师赛', title: 'Future Masters',
      summaryZh: '未来的独立赛事', summary: 'A future standalone contest', startAt: '2026-12-01T20:00:00+08:00',
      endAt: '2026-12-04T20:00:00+08:00', webUrl: 'https://play.example/questions/future-masters', target: { kind: 'collection' } },
    { source: 'overview', key: '["season","new-lab"]', titleZh: '新实验赛', title: '新实验赛', webUrl: 'https://play.example/competition/new-lab', target: { kind: 'collection' } },
    { source: 'overview', key: '["season","hub-alias"]', titleZh: '赛事中心条目', title: '赛事中心条目', webUrl: 'https://play.example/competition/hub-alias', target: { kind: 'collection' } },
  ]);
  const hubCard = snapshot.items.find((item) => item.webUrl === 'https://play.example/competition/hub-alias');
  assert.equal(hubCard.source, 'hub');
  const withoutHub = await readCompetitionNotices({ ...client, noticeHub: async () => { throw Error('offline'); } });
  const staticCard = withoutHub.items.find((item) => item.webUrl === hubCard.webUrl);
  assert.equal(staticCard.source, 'overview');
  assert.equal(staticCard.key, hubCard.key);
  assert.deepEqual(requests, [firstEntry, nextEntry].flatMap((entry) => [pageUrl.href, new URL(entry, pageUrl).href]).concat(pageUrl.href));
});

test('a malformed or unavailable contest overview does not publish a snapshot and leaves schedule alerts available', async () => {
  const { reader, files } = fixture();
  const client = { baseUrl: pageUrl.origin, getCompetitionSchedules: (options) => reader.read(options),
    noticeSeasons: async () => [], noticeHub: async () => [] };
  const extra = '{id: "new", track: "new", title: "New", description: "", enterTarget: "questions/new"},';
  files.set(firstEntry, firstBundle + overviewSource(extra));
  assert.equal((await readCompetitionNotices(client)).items.find((item) => item.source === 'overview')?.title, 'New');

  files.set(pageUrl.pathname, page(nextEntry));
  for (const source of [
    '',
    overviewSource(extra) + overviewSource().replace('const stations', 'const otherStations').replaceAll('stations.map', 'otherStations.map')
      .replace('officialContestCards', 'anotherContestTable').replace('const unrelated', 'const anotherDecoy'),
    overviewSource(extra + extra),
    overviewSource(extra + '{id: "broken", track: "new", title: "Broken", description: ""},'),
    overviewSource(extra + '{id: computeId(), track: "new", title: "Broken", description: "", enterTarget: "questions/broken"},'),
  ]) {
    files.set(nextEntry, nextBundle + source);
    const snapshot = await readCompetitionNotices(client);
    assert.ok(!snapshot.sources.includes('overview'));
    assert.ok(!snapshot.items.some((item) => item.source === 'overview'));
    assert.ok(snapshot.items.some((item) => item.source === bohrProduct && item.titleZh.endsWith('第五期')));
  }

  files.set(nextEntry, nextBundle + overviewSource(extra));
  assert.ok((await readCompetitionNotices(client)).sources.includes('overview'));
  files.set(pageUrl.pathname, '<p>Unavailable</p>');
  assert.ok(!(await readCompetitionNotices(client)).sources.includes('overview'));
});

test('reads the published schedules in table order from one asset and coalesces concurrent checks', async () => {
  const { reader, requests } = fixture();
  const results = await Promise.all([reader.read({ revalidate: false }), reader.read()]);
  assert.deepEqual(results, [firstSchedules, firstSchedules]);
  assert.deepEqual(await reader.read({ revalidate: false }), firstSchedules);
  assert.deepEqual(await reader.read(), firstSchedules);
  assert.deepEqual(requests, [pageUrl.href, new URL(firstEntry, pageUrl).href, pageUrl.href]);
});

test('picks up new periods and updated track names from a new entry', async () => {
  const { reader, files, requests } = fixture();
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read({ revalidate: false }), firstSchedules);
  assert.deepEqual(await reader.read(), nextSchedules);
  assert.deepEqual(await reader.read({ revalidate: false }), nextSchedules);
  files.set(pageUrl.pathname, page(firstEntry));
  assert.deepEqual(await reader.read(), firstSchedules);
  assert.deepEqual(requests, [firstEntry, nextEntry, firstEntry].flatMap((entry) =>
    [pageUrl.href, new URL(entry, pageUrl).href]));
});

test('rejects missing, foreign or ambiguous module advertisements', async () => {
  const { reader, files, requests } = fixture();
  const invalidPages = [
    `<script src="${firstEntry}"></script><script type=module data-src="${firstEntry}"></script>`,
    `<!--${page(firstEntry)}--><textarea>${page(firstEntry)}</textarea><div title='${page(firstEntry)}'></div>`,
    `<script 'type=module' src="${firstEntry}"></script>`,
    `<script type=module src="${firstEntry}" src="${nextEntry}"></script>`,
    page(`https://other.example${firstEntry}`),
    page(`https://user@play.example${firstEntry}`),
    page('/assets/no-extension'),
    page(firstEntry) + page(nextEntry),
  ];
  for (const html of invalidPages) {
    files.set(pageUrl.pathname, html);
    assert.deepEqual(await reader.read({ revalidate: false }), unavailableSchedules, html);
  }
  assert.deepEqual(requests, invalidPages.map(() => pageUrl.href));
});

test('keeps each last good snapshot through page and bundle failures, then recovers', async () => {
  const { reader, files } = fixture();
  await reader.read();
  const stale = {
    [bohrProduct]: { periods: fourPeriods, stale: true },
    [scientificFacilities]: { periods: facilitiesPeriods, stale: true },
    [pku]: { periods: pkuPeriods, stale: true },
    [futureIndustries]: { periods: futureIndustriesBasePeriods, stale: true },
  };
  files.set(pageUrl.pathname, '<p>Unavailable</p>');
  assert.deepEqual(await reader.read(), stale);
  assert.deepEqual(await reader.read({ revalidate: false }), stale);

  files.set(pageUrl.pathname, page(firstEntry));
  assert.deepEqual(await reader.read(), firstSchedules);
  files.set(pageUrl.pathname, page(nextEntry));
  assert.deepEqual(await reader.read(), stale);
  files.set(nextEntry, 'const broken = [');
  assert.deepEqual(await reader.read(), stale);
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), nextSchedules);
});

test('keeps the whole Bohr schedule stale when its table fails and refreshes the other schedules', async () => {
  const { reader, files } = fixture();
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  const original = bohrBundle();
  const invalidBundles = new Map([
    ['duplicate period', original.replace('slug: "2"', 'slug: "1"')],
    ['leading zero', original.replace('slug: "2"', 'slug: "02"')],
    ['non-ASCII slug', original.replace('slug: "2"', 'slug: "２"')],
    ['slug longer than 40 digits', original.replace('slug: "2"', `slug: "${'2'.repeat(41)}"`)],
    ['missing timezone', original.replace('2026-11-18T21:00:00+08:00', '2026-11-18T21:00:00')],
    ['inverted range', original.replace('2026-11-25T21:00:00+08:00', '2026-11-17T21:00:00+08:00')],
    ['different slot groups', original.replace('slots: makeSlots(fourthGroups, null)', 'slots: makeSlots(thirdGroups, null)')],
    ['invalid date', original.replace('T24:00:00', 'T24:01:00')],
    ['wrong mapped parameter', original.replace('challengeId: challenge', 'challengeId: index')],
    ['non-segment ID', original.replace('"read-a"', '"read/a"')],
    ['empty ID', original.replace('"search-z"', '""')],
    ['unresolved group data', original.replace('groups: fourthGroups', 'groups: missing')],
    ['wrong period projection', original.replace('slot => slot.challengeId', 'slot => slot.key')],
    ['second table', original + original.slice(original.indexOf('const deployedPeriods')).replace('deployedPeriods', 'duplicateTable')],
  ]);
  for (const [reason, source] of invalidBundles) {
    files.set(nextEntry, source + facilitiesBundle(true) + sfPeriodJoin + pkuBundle(true) + futureIndustriesBundle(true));
    assert.deepEqual(await reader.read(), {
      ...nextSchedules,
      [bohrProduct]: { periods: fourPeriods, stale: true },
    }, reason);
  }
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), nextSchedules);
});

test('keeps the whole Scientific Facilities schedule stale when either table fails and refreshes the other schedules', async () => {
  const { reader, files } = fixture();
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  const original = facilitiesBundle(true);
  const invalidBundles = new Map([
    ['absent question table', original.slice(0, original.indexOf('const xJ'))],
    ['absent period table', original.slice(original.indexOf('const hR'))],
    ['duplicate period', original.replace('key: "p2"', 'key: "p1"')],
    ['missing timezone', original.replace('2026-12-10T20:00:00+08:00', '2026-12-10T20:00:00')],
    ['inverted range', original.replace('2026-11-14T20:00:00+08:00', '2026-11-12T20:00:00+08:00')],
    ['invalid future date', original.replace('2026-12-10T20:00:00+08:00', '12')],
    ['missing future date field', original.replace('openAt: cV, ', '')],
    ['unresolved future date', original.replace('openAt: cV', 'openAt: unknown')],
    ['unknown question period', original.replace('period: "p2"', 'period: "p3"')],
    ['missing challenge ID', original.replace('challengeId: hR', 'unrelated: hR')],
    ['invalid challenge ID', original.replace('"facility-new"', '"not/a/segment"')],
    ['second period table', original + 'const another = [{key: "p1", name: {zh: "第一期"}, openAt: null, endAt: null}];'],
  ]);
  for (const [reason, source] of invalidBundles) {
    const join = reason === 'second period table' ? '' : sfPeriodJoin;
    files.set(nextEntry, bohrBundle(true) + source + join + pkuBundle(true) + futureIndustriesBundle(true));
    assert.deepEqual(await reader.read(), {
      ...nextSchedules,
      [scientificFacilities]: { periods: facilitiesPeriods, stale: true },
    }, reason);
  }
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), nextSchedules);
});

test('keeps the whole PKU schedule stale when either table fails and refreshes the other schedules', async () => {
  const { reader, files } = fixture();
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  const original = pkuBundle(true);
  const invalidBundles = new Map([
    ['absent unit table', original.slice(0, original.indexOf('const dU'))],
    ['absent track table', original.replace('const hP = [', 'const hP = ignored([').replace('];\n    const dU', ']);\n    const dU')],
    ['missing unit ID', original.replace('id: "efficiency-3", ', '')],
    ['unsafe unit ID', original.replace('"efficiency-3"', '"../efficiency-3"')],
    ['duplicate unit ID', original.replace('"efficiency-3"', '"efficiency-1"')],
    ['unknown track', original.replace('track: "efficiency"', 'track: "unknown"')],
    ['missing timezone', original.replace('2026-11-27T20:00:00+08:00', '2026-11-27T20:00:00')],
    ['inverted date range', original.replace('2026-11-27T20:00:00+08:00', '2026-11-19T20:00:00+08:00')],
    ['invalid challenge ID', original.replace('"pku-writing-a"', '"not/a/segment"')],
  ]);
  for (const [reason, source] of invalidBundles) {
    files.set(nextEntry, bohrBundle(true) + facilitiesBundle(true) + sfPeriodJoin + source + futureIndustriesBundle(true));
    assert.deepEqual(await reader.read(), {
      ...nextSchedules,
      [pku]: { periods: pkuPeriods, stale: true },
    }, reason);
  }
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), nextSchedules);
});

test('does not download an undecodable entry again until the retry delay passes, but reads a new entry at once', async (t) => {
  let now = Date.parse('2026-11-30T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const { reader, files, requests } = fixture({ decodeRetryMs: 60_000 });
  const bundleUrl = (entry) => new URL(entry, pageUrl).href;
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, bohrBundle(true).replace('slug: "2"', 'slug: "1"') + facilitiesBundle(true) + sfPeriodJoin + pkuBundle(true) + futureIndustriesBundle(true));
  const bohrStale = { ...nextSchedules, [bohrProduct]: { periods: fourPeriods, stale: true } };
  assert.deepEqual(await reader.read(), bohrStale);
  requests.length = 0;
  now += 59_000;
  assert.deepEqual(await reader.read(), bohrStale);
  assert.deepEqual(requests, [pageUrl.href]);

  now += 1_000;
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), nextSchedules);
  assert.deepEqual(requests, [pageUrl.href, pageUrl.href, bundleUrl(nextEntry)]);

  requests.length = 0;
  const thirdEntry = '/assets/index-Third123.js';
  files.set(nextEntry, 'const broken = [');
  files.set(pageUrl.pathname, page(thirdEntry));
  files.set(thirdEntry, 'const broken = [');
  const allStale = Object.fromEntries(Object.entries(nextSchedules).map(([id, value]) => [id, { ...value, stale: true }]));
  assert.deepEqual(await reader.read(), allStale);
  assert.deepEqual(await reader.read(), allStale);
  assert.deepEqual(requests, [pageUrl.href, bundleUrl(thirdEntry), pageUrl.href]);
  files.set(pageUrl.pathname, page(firstEntry));
  assert.deepEqual(await reader.read(), firstSchedules);
});

test('all failed tables in one script retry in one download when the delay expires', async (t) => {
  let now = Date.parse('2026-11-30T12:00:00Z');
  // Time moves while individual tables are decoded and between consecutive readers.
  t.mock.method(Date, 'now', () => now++);
  const { reader, files, requests } = fixture({ decodeRetryMs: 300_000 });
  files.set(firstEntry, 'const unrelated = 1;');
  await reader.read({ includeOverview: true });
  const script = new URL(firstEntry, pageUrl).href;
  assert.equal(requests.filter((url) => url === script).length, 1);
  files.set(firstEntry, firstBundle);
  now = Date.parse('2026-11-30T12:00:00Z') + 300_000;
  for (let i = 0; i < 12; i++) await reader.read({ includeOverview: true });
  assert.equal(requests.filter((url) => url === script).length, 2);
  assert.deepEqual(await reader.read(), firstSchedules);
});

test('backs off each malformed bundle separately and retries missing bundles immediately', async (t) => {
  let now = Date.parse('2026-11-30T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const { reader, files, requests } = fixture({ decodeRetryMs: 60_000 });
  files.set(firstEntry, 'const broken = [');
  assert.deepEqual(await reader.read(), unavailableSchedules);

  now += 30_000;
  files.set(pageUrl.pathname, page(nextEntry));
  assert.deepEqual(await reader.read(), unavailableSchedules);
  files.set(nextEntry, 'const alsoBroken = [');
  assert.deepEqual(await reader.read(), unavailableSchedules);
  assert.deepEqual(requests, [firstEntry, nextEntry, nextEntry].flatMap((entry) =>
    [pageUrl.href, new URL(entry, pageUrl).href]));

  requests.length = 0;
  files.set(pageUrl.pathname, page(firstEntry));
  files.set(firstEntry, firstBundle);
  assert.deepEqual(await reader.read(), unavailableSchedules);
  assert.deepEqual(requests, [pageUrl.href]);

  now += 30_000;
  assert.deepEqual(await reader.read(), firstSchedules);
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await reader.read(), Object.fromEntries(Object.entries(firstSchedules).map(([id, value]) =>
    [id, { ...value, stale: true }])));
  assert.deepEqual(requests, [pageUrl.href, pageUrl.href, new URL(firstEntry, pageUrl).href, pageUrl.href]);

  now += 30_000;
  assert.deepEqual(await reader.read(), nextSchedules);
});

test('reuses an entry’s successful tables when returning during its failed table’s backoff', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00Z'));
  const { reader, files, requests } = fixture({ decodeRetryMs: 60_000 });
  const read = () => reader.read({ includeOverview: true });
  files.set(firstEntry, facilitiesBundle() + sfPeriodJoin + pkuBundle() + futureIndustriesBundle() + overviewSource(
    '{id: "entry-a", track: "lab", title: "Entry A", description: "", enterTarget: "questions/entry-a"},',
  ));
  const { overview: firstOverview, ...first } = await read();
  assert.deepEqual(first, { ...firstSchedules, [bohrProduct]: unavailable });
  assert.equal(firstOverview.at(-1).id, 'entry-a');

  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, facilitiesBundle(true) + sfPeriodJoin + pkuBundle(true) + futureIndustriesBundle(true) + overviewSource());
  const { overview: nextOverview, ...next } = await read();
  assert.deepEqual(next, { ...nextSchedules, [bohrProduct]: unavailable });
  assert.equal(nextOverview.some(({ id }) => id === 'entry-a'), false);

  requests.length = 0;
  files.set(pageUrl.pathname, page(firstEntry));
  files.set(firstEntry, firstBundle + overviewSource());
  assert.deepEqual(await read(), { ...first, overview: firstOverview });
  assert.deepEqual(requests, [pageUrl.href]);
});

test('backs off overview decoding for an earlier entry and retains its schedule snapshots', async (t) => {
  let now = Date.parse('2026-11-30T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const { reader, files, requests } = fixture({ decodeRetryMs: 60_000 });
  const read = () => reader.read({ includeOverview: true });
  assert.deepEqual(await read(), firstSchedules);
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, nextBundle);
  assert.deepEqual(await read(), nextSchedules);

  requests.length = 0;
  files.set(pageUrl.pathname, page(firstEntry));
  files.set(firstEntry, firstBundle + overviewSource());
  assert.deepEqual(await read(), firstSchedules);
  assert.deepEqual(requests, [pageUrl.href]);

  now += 60_000;
  const { overview, ...schedules } = await read();
  assert.deepEqual(schedules, firstSchedules);
  assert.ok(overview.some(({ id }) => id === bohrProduct));
  assert.deepEqual(requests, [pageUrl.href, pageUrl.href, new URL(firstEntry, pageUrl).href]);
});

test('loads on a cold cache-only read and returns the available schedules', async () => {
  const { reader, files, requests } = fixture();
  files.set(firstEntry, facilitiesBundle());
  const expected = { ...unavailableSchedules, [scientificFacilities]: firstSchedules[scientificFacilities] };
  assert.deepEqual(await reader.read({ revalidate: false }), expected);
  assert.deepEqual(await reader.read({ revalidate: false }), expected);
  assert.deepEqual(requests, [pageUrl.href, new URL(firstEntry, pageUrl).href]);

  files.set(firstEntry, firstBundle);
  assert.deepEqual(await reader.read(), firstSchedules);
});

test('passes an abort signal for the read deadline and returns a stale result on timeout', async () => {
  let aborted = false;
  const reader = createCompetitionSchedulesReader({
    baseUrl: pageUrl.origin,
    timeoutMs: 0,
    readText: (url, { signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(page(firstEntry)), 100);
      signal.addEventListener('abort', () => {
        aborted = true;
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    }),
  });
  assert.deepEqual(await reader.read(), unavailableSchedules);
  assert.equal(aborted, true);
});

test('caps non-overview schedule reads at 15s while respecting smaller timeouts and full overview timeout', async (t) => {
  const observedTimeouts = [];
  const originalTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    observedTimeouts.push(ms);
    return originalTimeout.call(AbortSignal, ms);
  });
  const files = new Map([[pageUrl.pathname, page(firstEntry)], [firstEntry, firstBundle]]);
  const makeReader = (timeoutMs) => createCompetitionSchedulesReader({
    baseUrl: pageUrl.origin,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    decodeRetryMs: 0,
    async readText(url, { signal }) {
      signal.throwIfAborted();
      return files.get(url.pathname);
    },
  });
  assert.deepEqual(await makeReader(20_000).read(), firstSchedules);
  assert.deepEqual(await makeReader(20_000).read({ includeOverview: true }), firstSchedules);
  assert.deepEqual(await makeReader(3_000).read(), firstSchedules);
  assert.deepEqual(await makeReader(undefined).read(), firstSchedules);
  assert.deepEqual(observedTimeouts, [15_000, 20_000, 3_000, 15_000]);
});

test('explicit grouped slots control membership when they differ from group metadata, and keep the groups', async () => {
  const { reader, files } = fixture();
  files.set(firstEntry, firstBundle.replace('slots: makeSlots(fourthGroups, null)', 'slots: [{ challengeId: "search-z" }]'));
  const schedules = await reader.read();
  assert.equal(schedules[bohrProduct].stale, undefined);
  assert.deepEqual(schedules[bohrProduct].periods.at(-1),
    { ...fourPeriods[3], challengeIds: ['search-z'], groups: [{ key: 'search', challengeIds: ['search-z'] }] });
});

// The weekly contest's periods 3 and 4 as the website published them on 2026-11-23 (index-BBQAq2fa.js): group
// keys, Chinese and English names and challenge counts are the site's; the ids are made up and count down, so
// a sorted list would not match the official order.
const thirdTracks = [['reading', '文献阅读', 'Scientific Literature Reading', 10], ['writing', '学术写作', 'Academic Writing', 14],
  ['graphics', '科研绘图', 'Scientific Illustration and Visualization', 5], ['slides', '学术 PPT', 'Academic Presentations', 4]];
const fourthTracks = [['search', '文献检索', 'Literature Search', 11], ['reading', '文献阅读', 'Literature Reading', 14],
  ['writing', '学术写作', 'Academic Writing', 17], ['library', '资料管理', 'Research Library', 5],
  ['research', '深度研究与文献综述', 'Deep Research & Literature Review', 5], ['review', '学术审查', 'Academic Review', 5],
  ['analysis', '科研数据分析', 'Research Data Analysis', 6], ['graphics', '科研绘图', 'Scientific Graphics', 5],
  ['slides', '学术 PPT', 'Academic Slides', 4], ['experiment', '实验方案设计', 'Experimental Design', 5]];
const trackIds = (period, key, count) => Array.from({ length: count }, (_, index) => `p${period}-${key}-${String(count - index).padStart(2, '0')}`);
const trackNames = (tracks, language) => Object.fromEntries(tracks.map(([key, zh, en]) => [key, language === 'zh' ? zh : en]));
const weeklyCopy = {
  zh: { p3: { tracks: { ...trackNames(thirdTracks, 'zh'), bonus: '附加题' }, challengesTitle: '第三期赛题' },
    p4: { tracks: trackNames(fourthTracks, 'zh'), challengesTitle: '第四期赛题' } },
  en: { p3: { tracks: { ...trackNames(thirdTracks, 'en'), bonus: 'Bonus challenge' }, challengesTitle: 'Period 3 challenges' },
    p4: { tracks: trackNames(fourthTracks, 'en'), challengesTitle: 'Period 4 challenges' } },
};

function weeklyBundle({ copy = weeklyCopy, fourthGroups = fourthTracks.map(([key, , , count]) => ({ key, challengeIds: trackIds(4, key, count) })) } = {}) {
  const groups = (list) => `Object.freeze([${list.map(({ key, challengeIds }) =>
    `Object.freeze({key:${JSON.stringify(key)},challengeIds:${typeof challengeIds === 'string' ? challengeIds : `Object.freeze(${JSON.stringify(challengeIds)})`}})`).join(',')}])`;
  const third = thirdTracks.map(([key, , , count]) => ({ key, challengeIds: trackIds(3, key, count) }));
  return `
    const JT=${groups(third)},e2="p3-bonus",t2=${groups(fourthGroups)};
    function n2(e,n){return Object.freeze([...e.flatMap(a=>a.challengeIds.map((i,o)=>Object.freeze({key:\`\${a.key}-\${String(o+1).padStart(2,"0")}\`,challengeId:i,track:a.key}))),...n?[Object.freeze({key:"bonus",challengeId:n,track:null})]:[]])}
    const Ss=Object.freeze([{slug:"3",labelZh:"第三期",labelEn:"Period 3",seasonId:"2026-11-11",startAt:"2026-11-11T16:00:00+08:00",endAt:"2026-11-18T16:00:00+08:00",layout:"trackGroups",groups:JT,bonusId:e2,copy:"p3",liveBoard:!0,slots:n2(JT,e2)},{slug:"4",labelZh:"第四期",labelEn:"Period 4",seasonId:"2026-11-18",startAt:"2026-11-18T21:00:00+08:00",endAt:"2026-11-25T21:00:00+08:00",layout:"trackGroups",groups:t2,bonusId:null,copy:"p4",liveBoard:!1,slots:n2(t2,null)}].map(e=>Object.freeze({...e,challengeIds:Object.freeze(e.slots.map(n=>n.challengeId).filter(Boolean))})));
    const Wi=${JSON.stringify(copy)};
  `;
}

const namedGroups = (period, tracks) => tracks.map(([key, labelZh, labelEn, count]) => ({ key, labelZh, labelEn, challengeIds: trackIds(period, key, count) }));
const weeklyPeriods = [
  { slug: '3', labelZh: '第三期', startAt: '2026-11-11T16:00:00+08:00', endAt: '2026-11-18T16:00:00+08:00',
    challengeIds: [...namedGroups(3, thirdTracks).flatMap((group) => group.challengeIds), 'p3-bonus'],
    groups: [...namedGroups(3, thirdTracks), { key: 'bonus', labelZh: '附加题', labelEn: 'Bonus challenge', challengeIds: ['p3-bonus'] }] },
  { slug: '4', labelZh: '第四期', startAt: '2026-11-18T21:00:00+08:00', endAt: '2026-11-25T21:00:00+08:00',
    challengeIds: namedGroups(4, fourthTracks).flatMap((group) => group.challengeIds), groups: namedGroups(4, fourthTracks) },
];
const withoutNames = (periods, ...labels) => periods.map((period) => ({ ...period,
  groups: period.groups.map((group) => Object.fromEntries(Object.entries(group).filter(([key]) => !labels.includes(key)))) }));
const ungrouped = ({ groups, ...period }) => period;
// A fresh reader for each bundle: one reader parses an entry URL only once.
async function readBundle(bundle) {
  const { reader, files } = fixture();
  files.set(firstEntry, bundle);
  return reader.read();
}
// The real catalog over the schedules parsed from `bundle`; `reads` records every challenge detail read.
async function catalogOver(bundle) {
  const schedules = await readBundle(bundle);
  const reads = [];
  const { catalog } = createCatalog({ client: {
    baseUrl: `${pageUrl.origin}/api`, getCompetitionSchedules: async () => schedules, listCompetitions: async () => ({ items: [] }),
    getChallenge: async (id) => { reads.push(id); return { id, title: id }; },
  } });
  return { schedules, reads, query: (args) => catalog(args, { signal: new AbortController().signal }) };
}
const groupCounts = (result, competition, slug) => result.competitionTable.find((item) => item.id === competition)
  .periods.find((period) => period.slug === slug).groups?.map(({ key, count }) => [key, count]);

test('keeps the weekly contest\'s official groups, their order and names, and the shared bonus challenge last', async () => {
  const { periods, stale } = (await readBundle(weeklyBundle()))[bohrProduct];
  assert.equal(stale, undefined);
  assert.deepEqual(periods, weeklyPeriods);
  assert.deepEqual(periods.map((period) => [period.challengeIds.length, period.groups.length]), [[34, 5], [77, 10]]);
  assert.deepEqual(periods[1].groups.find((group) => group.key === 'graphics').challengeIds,
    ['p4-graphics-05', 'p4-graphics-04', 'p4-graphics-03', 'p4-graphics-02', 'p4-graphics-01']);
  assert.ok(periods.every((period) => Object.isFrozen(period.groups) &&
    period.groups.every((group) => Object.isFrozen(group) && Object.isFrozen(group.challengeIds))));
});

test('lists the monthly edition alongside weekly periods and selects its challenges from the official links', async () => {
  const monthlyBundle = (link = pageUrl.origin + '/challenge/month-01/guide') => weeklyBundle()
    .replace('const Ss=', 'const month="2026-12",from="2026-12-02T21:00:00+08:00",until="2027-01-01T00:00:00+08:00";\n' +
      'const rows=Object.freeze([{key:"reading",links:[' + JSON.stringify(pageUrl.origin + '/challenge/month-02') + ',' + JSON.stringify(link) + ']},' +
        '{key:"writing",links:[' + JSON.stringify(pageUrl.origin + '/challenge/month-01') + ']}]);\n' +
      'function fromLink(e){return e.match(/\\/challenge\\/([^/]+)/)[1]}\n' +
      'const monthly=Object.freeze(rows.map(({key:e,links:n})=>Object.freeze({key:e,challengeIds:Object.freeze(n.map(fromLink))})));\n' +
      'const Ss=')
    .replace('slots:n2(t2,null)}]', 'slots:n2(t2,null)},' +
      '{slug:month,labelZh:"12月赛",startAt:from,endAt:until,layout:"trackGroups",groups:monthly,bonusId:null,copy:"p4",slots:n2(monthly,null)}]');
  const { query } = await catalogOver(monthlyBundle());
  const period = { competition: bohrProduct, period: '2026-12' };
  const listed = await query(period);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.challenges.items.map(({ id }) => id), ['month-02', 'month-01']);
  const contest = listed.competitionTable.find(({ id }) => id === bohrProduct);
  assert.equal(contest.periodsStale, undefined);
  assert.deepEqual(contest.periods.map(({ slug }) => slug), ['3', '4', '2026-12']);
  assert.deepEqual(groupCounts(listed, bohrProduct, '2026-12'), [['reading', 2], ['writing', 1]]);
  assert.deepEqual(contest.periods.at(-1).webUrl, pageUrl.origin + '/competition/bohr-product?period=2026-12');
  const writing = await query({ ...period, group: 'writing' });
  assert.deepEqual(writing.challenges.items.map(({ id }) => id), ['month-01']);

  for (const invalid of ['https://elsewhere.test/challenge/month-01', pageUrl.origin + '/challenge/month-01/extra',
    pageUrl.origin + '/challenge/month-01?redirect=elsewhere', pageUrl.origin + '/challenge/month%2F01']) {
    assert.deepEqual((await readBundle(monthlyBundle(invalid)))[bohrProduct], unavailable, invalid);
  }
});

test('leaves weekly groups unnamed when their Chinese names cannot be told apart', async () => {
  const { library, ...withoutLibrary } = weeklyCopy.zh.p4.tracks;
  const cases = new Map([
    ['no page text', [{}, withoutNames(weeklyPeriods, 'labelZh', 'labelEn')]],
    ['only Chinese labels', [{ zh: weeklyCopy.zh }, withoutNames(weeklyPeriods, 'labelEn')]],
    ['only names without Han characters', [{ en: weeklyCopy.en }, withoutNames(weeklyPeriods, 'labelZh')]],
    ['two Chinese tables', [{ ...weeklyCopy, tw: weeklyCopy.zh }, withoutNames(weeklyPeriods, 'labelZh')]],
    ['a name missing', [{ ...weeklyCopy, zh: { ...weeklyCopy.zh, p4: { tracks: withoutLibrary } } }, [weeklyPeriods[0], {
      ...weeklyPeriods[1], groups: weeklyPeriods[1].groups.map(({ labelZh, ...group }) => (group.key === 'library' ? group : { ...group, labelZh })) }]]],
  ]);
  for (const [reason, [copy, expected]] of cases) {
    assert.deepEqual((await readBundle(weeklyBundle({ copy })))[bohrProduct], { periods: expected }, reason);
  }
});

test('leaves only the weekly group unnamed whose own Chinese name cannot be read', async () => {
  const searchUnnamed = [weeklyPeriods[0], { ...weeklyPeriods[1],
    groups: weeklyPeriods[1].groups.map(({ labelZh, ...group }) => (group.key === 'search' ? group : { ...group, labelZh })) }];
  for (const [reason, name] of [['not a literal', 'translate("文献检索")'], ['not a string', '42'], ['empty', '" "']]) {
    const bundle = weeklyBundle().replace('"search":"文献检索"', `"search":${name}`);
    assert.deepEqual((await readBundle(bundle))[bohrProduct], { periods: searchUnnamed }, reason);
  }
});

test('names the groups of every period from its own copy when periods share one', async () => {
  const later = (period, slug, labelZh, startAt, endAt) => ({ ...period, slug, labelZh, startAt, endAt });
  const bundle = weeklyBundle().replace('slots:n2(t2,null)}]', 'slots:n2(t2,null)},' +
    '{slug:"5",labelZh:"第五期",startAt:"2026-11-25T21:00:00+08:00",endAt:"2026-12-02T21:00:00+08:00",layout:"trackGroups",groups:t2,bonusId:null,copy:"p4",slots:n2(t2,null)},' +
    '{slug:"6",labelZh:"第六期",startAt:"2026-12-02T21:00:00+08:00",endAt:"2026-12-09T21:00:00+08:00",layout:"trackGroups",groups:JT,bonusId:e2,copy:"p3",slots:n2(JT,e2)}]');
  assert.deepEqual((await readBundle(bundle))[bohrProduct], { periods: [...weeklyPeriods,
    later(weeklyPeriods[1], '5', '第五期', '2026-11-25T21:00:00+08:00', '2026-12-02T21:00:00+08:00'),
    later(weeklyPeriods[0], '6', '第六期', '2026-12-02T21:00:00+08:00', '2026-12-09T21:00:00+08:00')] });
});

test('written-out weekly slots keep the official groups, limited to the challenges the slots list', async () => {
  const slots = (period, bonus) => JSON.stringify(period.groups.flatMap(({ key, challengeIds }) => (key === 'bonus'
    ? [{ key, challengeId: bonus, track: null }]
    : challengeIds.map((challengeId, index) => ({ key: `${key}-${String(index + 1).padStart(2, '0')}`, challengeId, track: key })))));
  const written = weeklyBundle().replace('slots:n2(JT,e2)', `slots:${slots(weeklyPeriods[0], 'p3-bonus')}`)
    .replace('slots:n2(t2,null)', `slots:${slots(weeklyPeriods[1])}`);
  const { schedules, reads, query } = await catalogOver(written);
  assert.deepEqual(schedules[bohrProduct], { periods: weeklyPeriods });
  const graphics = await query({ competition: bohrProduct, period: '4', group: 'graphics' });
  assert.deepEqual(graphics.challenges.items.map((item) => item.id), trackIds(4, 'graphics', 5));
  assert.deepEqual(reads, trackIds(4, 'graphics', 5));
  assert.deepEqual(groupCounts(graphics, bohrProduct, '4'), fourthTracks.map(([key, , , count]) => [key, count]));

  const withoutGraphics = weeklyBundle().replace('slots:n2(t2,null)',
    `slots:${slots({ groups: weeklyPeriods[1].groups.filter((group) => group.key !== 'graphics') })}`);
  const fourth = (await readBundle(withoutGraphics))[bohrProduct].periods[1];
  assert.equal(fourth.challengeIds.length, 72);
  assert.deepEqual(fourth.groups.map(({ key, challengeIds }) => [key, challengeIds.length]),
    fourthTracks.map(([key, , , count]) => [key, key === 'graphics' ? 0 : count]));

  const unreadableGroups = written.replace('groups:t2,', 'groups:unknownGroups,');
  assert.deepEqual((await readBundle(unreadableGroups))[bohrProduct], { periods: [weeklyPeriods[0], ungrouped(weeklyPeriods[1])] });
});

test('keeps each challenge once in a period and in a group, while one challenge can sit in two groups', async () => {
  const official = weeklyPeriods[1].groups;
  const search = official[0].challengeIds;
  const listedTwice = search[0];
  const fourthGroups = official.map(({ key, challengeIds }) => ({ key,
    challengeIds: { search: [listedTwice, ...challengeIds], reading: [...challengeIds, listedTwice] }[key] ?? challengeIds }));
  const { schedules, reads, query } = await catalogOver(weeklyBundle({ fourthGroups }));
  const fourth = schedules[bohrProduct].periods[1];
  assert.deepEqual(fourth.challengeIds, weeklyPeriods[1].challengeIds);
  assert.deepEqual(fourth.groups.map((group) => group.challengeIds),
    official.map(({ key, challengeIds }) => (key === 'reading' ? [...challengeIds, listedTwice] : challengeIds)));

  const page = await query({ competition: bohrProduct, period: '4', group: 'search', per_page: 2 });
  assert.deepEqual(reads, search, 'each challenge of the group is read once');
  assert.deepEqual(page.challenges.items.map((item) => item.id), search.slice(0, 2));
  assert.equal(page.challenges.total, 11);
  assert.deepEqual(groupCounts(page, bohrProduct, '4').slice(0, 2), [['search', 11], ['reading', 15]]);
  reads.length = 0;
  assert.equal((await query({ competition: bohrProduct, period: '4' })).challenges.total, 77);
  // The group's cards are kept, so the whole period reads only the others.
  assert.equal(reads.length, 77 - search.length);
  assert.ok(search.every((id) => !reads.includes(id)));
});

test('a fresh schedule whose grouping cannot be read answers group_not_available and still lists the whole period', async () => {
  const fourthGroups = weeklyPeriods[1].groups.map((group) => (group.key === 'search' ? { ...group, key: 'reading' } : group));
  const { schedules, reads, query } = await catalogOver(weeklyBundle({ fourthGroups }));
  assert.equal(schedules[bohrProduct].stale, undefined);
  const graphics = await query({ competition: bohrProduct, period: '4', group: 'graphics' });
  assert.deepEqual([graphics.error?.code, graphics.error?.reason], ['invalid_argument', 'group_not_available']);
  assert.deepEqual(reads, []);
  const whole = await query({ competition: bohrProduct, period: '4' });
  assert.equal(whole.challenges.total, 77);
  assert.equal(groupCounts(whole, bohrProduct, '4'), undefined);
});

test('lists a weekly period ungrouped when its group keys cannot be chosen by key', async () => {
  const groups = weeklyPeriods[1].groups;
  for (const [reason, key] of [['duplicate key', 'search'], ['not a group key', '科研 绘图'], ['missing key', undefined]]) {
    const fourthGroups = groups.map((group, index) => (index === 1 ? { ...group, key } : group));
    assert.deepEqual((await readBundle(weeklyBundle({ fourthGroups })))[bohrProduct],
      { periods: [weeklyPeriods[0], ungrouped(weeklyPeriods[1])] }, reason);
  }
});

test('keeps the last good weekly groups when the grouped table stops parsing', async () => {
  const { reader, files } = fixture();
  files.set(firstEntry, weeklyBundle());
  await reader.read();
  files.set(pageUrl.pathname, page(nextEntry));
  const broken = fourthTracks.map(([key, , , count]) => ({ key, challengeIds: key === 'graphics' ? 'unresolvedIds' : trackIds(4, key, count) }));
  files.set(nextEntry, weeklyBundle({ fourthGroups: broken }));
  assert.deepEqual((await reader.read())[bohrProduct], { periods: weeklyPeriods, stale: true });
  files.set(nextEntry, weeklyBundle());
  assert.deepEqual((await reader.read())[bohrProduct], { periods: weeklyPeriods });
});

test('groups Scientific Facilities periods by the website\'s research directions and PKU units by their own groups', async () => {
  const directions = `
    const cg = [
      {key: "imaging", sources: ["imaging"], title: {zh: "成像与结构重建", en: "Imaging"}, summary: {zh: "成像", en: "Imaging"}},
      {key: "unused", sources: ["fib"], title: {zh: "未出题方向", en: "Unused"}, summary: {zh: "无", en: "None"}},
      {key: "microscopy", sources: ["fib"], title: {zh: "显微", en: "Microscopy"}, summary: {zh: "显微", en: "Microscopy"}},
    ];
  `;
  const facilities = facilitiesBundle(true) + directions;
  const schedules = await readBundle(bohrBundle(true) + facilities + pkuBundle(true));
  const grouped = [
    { ...publishedFacilitiesPeriods[0], groups: [{ key: 'imaging', labelZh: '成像与结构重建', labelEn: 'Imaging', challengeIds: ['facility-a'] },
      { key: 'microscopy', labelZh: '显微', labelEn: 'Microscopy', challengeIds: ['facility-z'] }] },
    { ...publishedFacilitiesPeriods[1], groups: [{ key: 'imaging', labelZh: '成像与结构重建', labelEn: 'Imaging', challengeIds: ['facility-future'] },
      { key: 'microscopy', labelZh: '显微', labelEn: 'Microscopy', challengeIds: ['facility-new'] }] },
  ];
  assert.deepEqual(schedules[scientificFacilities], { periods: grouped });
  assert.deepEqual(schedules[pku], nextSchedules[pku]);

  const { query } = await catalogOver(bohrBundle(true) + facilities + pkuBundle(true));
  const page = await query({ competition: scientificFacilities });
  const groups = page.competitionTable.find((item) => item.id === scientificFacilities).periods[0].groups;
  assert.deepEqual(groups.find((group) => group.key === 'microscopy'), { key: 'microscopy', labelZh: '显微', labelEn: 'Microscopy', count: 1 });
  const academicRound = page.competitionTable.find((item) => item.id === pku).periods.find((period) => period.slug === 'efficiency-3');
  assert.equal(academicRound.labelEn, 'Research Productivity · Round 3');
  const chineseOnly = pkuBundle(true).replace(', en: "Research Productivity"', '').replace(', en: "Round 3"', '');
  const fallback = (await readBundle(bohrBundle(true) + facilities + chineseOnly))[pku].periods;
  assert.equal(fallback.find((period) => period.slug === 'efficiency-3').labelEn, undefined);
  assert.equal(fallback.find((period) => period.slug === 'efficiency-1').labelEn, '学术效率赛道 · Round 1');

  for (const [reason, title, labels] of [
    ['title not a record', 'title: "显微"', {}], ['no title', 'heading: {zh: "显微", en: "Microscopy"}', {}],
    ['no Chinese title', 'title: {en: "Microscopy"}', { labelEn: 'Microscopy' }],
    ['no English title', 'title: {zh: "显微"}', { labelZh: '显微' }],
  ]) {
    const source = facilities.replace('title: {zh: "显微", en: "Microscopy"}', title);
    const expected = grouped.map((period) => ({ ...period, groups: period.groups.map((group) =>
      group.key === 'microscopy' ? { key: group.key, challengeIds: group.challengeIds, ...labels } : group) }));
    assert.deepEqual((await readBundle(bohrBundle(true) + source + pkuBundle(true)))[scientificFacilities],
      { periods: expected }, reason);
  }
  // An unreadable grouping leaves the periods listed, ungrouped.
  const twoTables = facilities + directions.replace('const cg', 'const copy');
  assert.deepEqual((await readBundle(bohrBundle(true) + twoTables + pkuBundle(true)))[scientificFacilities],
    { periods: publishedFacilitiesPeriods });
  const unreadableUnit = pkuBundle(true).replace('{key: "writing", title: {zh: "写作", en: "Writing"}}', 'unknownGroup');
  assert.deepEqual((await readBundle(bohrBundle(true) + facilities + unreadableUnit))[pku],
    { periods: [...extendedPkuPeriods.slice(0, 2), ungrouped(extendedPkuPeriods[2])] });
});

test('disambiguates Scientific Facilities periods when another contest shares the same period-table schema', async () => {
  const futureContestPeriods = `
    const fStart = "2026-12-21T20:00+08:00", fEnd = "2026-12-28T20:00+08:00";
    const futurePeriods = [{key: "p1", name: {zh: "预赛阶段", en: "Preliminary round"}, openAt: fStart, endAt: fEnd}];
  `;
  // 1. Disambiguated by a top-level function joining the Scientific Facilities period and question tables.
  const viaFunction = facilitiesBundle(true) + futureContestPeriods +
    'function renderSfEvents() { return [...rQ].reverse().map((p) => xJ.filter((q) => q.period === p.key).length); }';
  assert.deepEqual((await readBundle(viaFunction))[scientificFacilities], { periods: publishedFacilitiesPeriods });

  // 2. Disambiguated by the Scientific Facilities overview card referencing its period table (including with `...status()` spreads after `id`).
  const viaOverview = facilitiesBundle(true) + futureContestPeriods + overviewSource(
    '{id: "scientific-facilities", track: "knight", startAt: aK, endAt: fmt(Math.max(...rQ.map(p => Date.parse(p.endAt ?? "")))), ...status(), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},' +
    '{id: "future-industries", track: "knight", startAt: fStart, endAt: fEnd, ...status(), title: "未来产业专项赛", description: "", enterTarget: "competition/FutureIndustries"},',
  );
  assert.deepEqual((await readBundle(viaOverview))[scientificFacilities], { periods: publishedFacilitiesPeriods });

  // 3. Mere co-reference, dead branches, loose equality, generators, shadowed callback params, class fields,
  // ambiguous joins, duplicate overview cards, and conflicting join vs overview signals all fail closed.
  for (const [reason, bad] of [
    ['co-reference without join', facilitiesBundle(true) + futureContestPeriods +
      'function summary() { return xJ.length + futurePeriods.length; }'],
    ['dead-branch conditional receiver', facilitiesBundle(true) + futureContestPeriods +
      'function deadBranch() { return (false ? futurePeriods : other).map((p) => xJ.filter((q) => q.period === p.key)); }'],
    ['dead-branch logical &&', facilitiesBundle(true) + futureContestPeriods +
      'function deadAnd() { return false && futurePeriods.map((p) => xJ.filter((q) => q.period === p.key)); }'],
    ['dead-branch nullish ??', facilitiesBundle(true) + futureContestPeriods +
      'function deadNullish() { return 0 ?? futurePeriods.map((p) => xJ.filter((q) => q.period === p.key)); }'],
    ['dead-branch predicate &&', facilitiesBundle(true) + futureContestPeriods +
      'function deadPred() { return futurePeriods.map((p) => xJ.filter((q) => false && q.period === p.key)); }'],
    ['generator callback', facilitiesBundle(true) + futureContestPeriods +
      'function genJoin() { return futurePeriods.map(function*(p) { return xJ.filter((q) => q.period === p.key); }); }'],
    ['class shadowing in predicate', facilitiesBundle(true) + futureContestPeriods +
      'function classShadow() { return futurePeriods.map((p) => xJ.filter((q) => { class p {} return q.period === p.key; })); }'],
    ['hoisted var shadowing table', facilitiesBundle(true) + futureContestPeriods +
      'function varShadow() { return futurePeriods.map((p) => { if (cond) { var xJ = []; } return xJ.filter((q) => q.period === p.key); }); }'],
    ['loose equality', facilitiesBundle(true) + futureContestPeriods +
      'function looseEq() { return rQ.map((p) => xJ.filter((q) => q.period == p.key)); }'],
    ['shadowed first param', facilitiesBundle(true) + futureContestPeriods +
      'function notJoined(rQ) { return rQ.map((p) => xJ.filter((q) => q.period === p.key).length); }'],
    ['shadowed second callback param', facilitiesBundle(true) + futureContestPeriods +
      'function shadowSecond() { return futurePeriods.map((p, xJ) => xJ.filter((q) => q.period === p.key)); }'],
    ['class PropertyDefinition decoy on overview card', facilitiesBundle(true) + futureContestPeriods + overviewSource(
      '{id: "scientific-facilities", track: "knight", ...status(), decoy: (() => { class C { futurePeriods = 1; } return C; })(), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},')],
    ['ambiguous joins', facilitiesBundle(true) + futureContestPeriods +
      'function both() { return rQ.map((p) => xJ.filter((q) => q.period === p.key)) + futurePeriods.map((p) => xJ.filter((q) => q.period === p.key)); }'],
    ['conflicting join vs overview card with spread', viaOverview +
      'function wrongJoin() { return futurePeriods.map((p) => xJ.filter((q) => q.period === p.key)); }'],
    ['duplicate SF overview cards with spread', viaFunction + overviewSource(
      '{id: "scientific-facilities", track: "knight", ...status(), endAt: fmt(rQ), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},' +
      '{id: "scientific-facilities", track: "knight", endAt: fmt(futurePeriods), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},')],
  ]) {
    assert.deepEqual((await readBundle(bad))[scientificFacilities], unavailable, reason);
  }

  // 4. Both signals agreeing (join + overview card) succeeds, including parameter defaults with body var and destructuring targets.
  const agreedSignals = viaOverview +
    'function renderSf({ items = rQ } = {}) { var rQ = []; return items.length; }' +
    'function renderReal() { return [...rQ].reverse().map((p) => xJ.filter((q) => q.period === p.key).length); }';
  assert.deepEqual((await readBundle(agreedSignals))[scientificFacilities], { periods: publishedFacilitiesPeriods });
  const paramDefaultCard = facilitiesBundle(true) + futureContestPeriods + overviewSource(
    '{id: "scientific-facilities", track: "knight", ...status(), endAt: ((x = rQ) => { var rQ = []; return x; })(), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},',
  );
  assert.deepEqual((await readBundle(paramDefaultCard))[scientificFacilities], { periods: publishedFacilitiesPeriods });
});

test('decodes Bohr monthly linked groups through a loopback proxy while keeping foreign and non-loopback checks strict', async () => {
  const monthlyWithCanonicalLinks = (link = 'https://play.bohrium.com/challenge/month-01/guide') => weeklyBundle()
    .replace('const Ss=', 'const month="2026-12",from="2026-12-02T21:00:00+08:00",until="2027-01-01T00:00:00+08:00";\n' +
      'const rows=Object.freeze([{key:"reading",links:["https://play.bohrium.com/challenge/month-02/guide",' + JSON.stringify(link) + ']},' +
        '{key:"plugins",links:["https://play.bohrium.com/challenge/plugin-01"]}]);\n' +
      'function fromLink(e){return e.match(/\\/challenge\\/([^/]+)/)[1]}\n' +
      'const monthly=Object.freeze(rows.map(({key:e,links:n})=>Object.freeze({key:e,challengeIds:Object.freeze(n.map(fromLink))})));\n' +
      'const Ss=')
    .replace('slots:n2(t2,null)}]', 'slots:n2(t2,null)},' +
      '{slug:month,labelZh:"12月赛",startAt:from,endAt:until,layout:"trackGroups",groups:monthly,bonusId:null,copy:"p4",slots:n2(monthly,null)}]');

  async function readVia(baseUrl, bundle) {
    const reader = createCompetitionSchedulesReader({
      baseUrl,
      decodeRetryMs: 0,
      async readText(url) {
        return url.pathname === '/contests' ? page(firstEntry) : bundle;
      },
    });
    return (await reader.read())[bohrProduct];
  }

  // Loopback proxy accepts canonical play.bohrium.com links (with or without /guide).
  const proxied = await readVia('http://127.0.0.1:43100/api', monthlyWithCanonicalLinks());
  assert.equal(proxied.stale, undefined);
  assert.deepEqual(proxied.periods.map(({ slug }) => slug), ['3', '4', '2026-12']);
  assert.deepEqual(proxied.periods.at(-1).challengeIds, ['month-02', 'month-01', 'plugin-01']);

  // Loopback proxy still rejects arbitrary foreign origins and malformed challenge links.
  for (const invalid of ['https://elsewhere.test/challenge/month-01', 'https://play.bohrium.com/challenge/month-01/extra',
    'https://play.bohrium.com/challenge/month-01?x=1', 'https://play.bohrium.com/challenge/month%2F01']) {
    assert.deepEqual(await readVia('http://127.0.0.1:43100/api', monthlyWithCanonicalLinks(invalid)), unavailable, invalid);
  }

  // Non-loopback origins stay strictly same-origin and reject play.bohrium.com links.
  assert.deepEqual((await readBundle(monthlyWithCanonicalLinks()))[bohrProduct], unavailable);
});

test('decodes overview cards with nested static copy members and nested template routes', async () => {
  const { reader, files } = fixture();
  const extra = `
    const evalSlug = "dpa-eval";
    const evalBase = \`competition/\${evalSlug}\`;
    const evalRoute = \`\${evalBase}/overview\`;
    const blockedRoute = \`\${evalBase}/admin\`;
    const evalCopy = Object.freeze({
      zh: { landing: { title: "DPA 材料专项赛", intro: "国产 GPU 材料物理挑战" } },
      en: { landing: { title: "DPA Materials Contest", intro: "Materials physics on domestic GPUs" } },
    });
  `;
  const source = extra + overviewSource(`
    {id: "dpa-eval", track: "deploy", title: evalCopy.zh.landing.title, titleEn: evalCopy.en.landing.title,
      description: evalCopy.zh.landing.intro, descriptionEn: evalCopy.en.landing.intro, enterTarget: evalRoute},
    {id: "non-overview-subpath", track: "deploy", title: "Subpath", description: "", enterTarget: blockedRoute},
  `);
  files.set(firstEntry, firstBundle + source);
  const { overview } = await reader.read({ includeOverview: true });
  assert.deepEqual(overview.find((card) => card.id === 'dpa-eval'), {
    id: 'dpa-eval',
    pagePath: 'competition/dpa-eval/overview',
    titleZh: 'DPA 材料专项赛',
    title: 'DPA Materials Contest',
    summaryZh: '国产 GPU 材料物理挑战',
    summary: 'Materials physics on domestic GPUs',
  });
  assert.equal(overview.some((card) => card.id === 'non-overview-subpath'), false);

  // Cyclic bindings, trailing spreads, computed keys, or accessors shadowing a static copy property fail safely.
  for (const bad of [
    'const a = b, b = a;' + overviewSource('{id: "cycle", track: "deploy", title: a, description: "", enterTarget: "competition/cycle"},'),
    'const spreadCopy = { zh: { title: "Shadowed", ...dyn } };' +
      overviewSource('{id: "spread", track: "deploy", title: spreadCopy.zh.title, description: "", enterTarget: "competition/spread"},'),
    'const computedCopy = { zh: { title: "Safe", [dynamicKey]: "Override" } };' +
      overviewSource('{id: "computed", track: "deploy", title: computedCopy.zh.title, description: "", enterTarget: "competition/computed"},'),
    'const dupComputedCopy = { zh: { title: "Safe", ["title"]: "Override" } };' +
      overviewSource('{id: "dup-computed", track: "deploy", title: dupComputedCopy.zh.title, description: "", enterTarget: "competition/dup-computed"},'),
    'const getterCopy = { zh: { get title() { return "Dynamic"; } } };' +
      overviewSource('{id: "getter", track: "deploy", title: getterCopy.zh.title, description: "", enterTarget: "competition/getter"},'),
  ]) {
    const fresh = fixture();
    fresh.files.set(firstEntry, firstBundle + bad);
    const result = await fresh.reader.read({ includeOverview: true });
    assert.equal(result.overview, undefined);
  }
});

test('failed schedule refresh preserves last-known-good overview for catalog while keeping notices fresh-only', async () => {
  const { reader, files } = fixture();
  const extra = '{id: "quantum-keep", track: "research", title: "量子保持赛", titleEn: "Quantum Keep", description: "", enterTarget: "questions/quantum-keep"},';
  files.set(firstEntry, firstBundle + overviewSource(extra));

  const client = {
    baseUrl: pageUrl.origin,
    getCompetitionSchedules: (options) => reader.read(options),
    listCompetitions: async () => ({ items: [] }),
    listChallenges: async () => { throw new Error('must not call listChallenges'); },
    noticeSeasons: async () => [],
    noticeHub: async () => [],
  };
  const { catalog } = createCatalog({ client });

  // Warm in-memory overview snapshot.
  const fresh = await catalog({ competition: 'overview:quantum-keep' }, { signal: new AbortController().signal });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.overviewOnly, true);
  assert.equal(fresh.competition.id, 'overview:quantum-keep');
  assert.equal(fresh.competition.overviewStale, undefined);
  assert.equal((await readCompetitionNotices(client)).sources.includes('overview'), true);

  // Transient page outage: reader keeps last-known-good overview marked overviewStale: true.
  files.set(pageUrl.pathname, '<p>Unavailable</p>');
  const duringOutage = await reader.read({ revalidate: true, includeOverview: true });
  assert.equal(duringOutage.overviewStale, true);
  assert.equal(duringOutage.overview.some((card) => card.id === 'quantum-keep'), true);

  // Catalog keeps the discovered contest instead of vanishing/resetting; notices ignores stale overview.
  const catalogDuringOutage = await catalog({ competition: 'overview:quantum-keep' }, { signal: new AbortController().signal });
  assert.equal(catalogDuringOutage.ok, true);
  assert.equal(catalogDuringOutage.overviewOnly, true);
  assert.equal(catalogDuringOutage.competition.id, 'overview:quantum-keep');
  assert.equal(catalogDuringOutage.competition.overviewStale, true);
  assert.equal(catalogDuringOutage.competitionTable.some((item) => item.id === 'overview:quantum-keep'), true);
  const noticesDuringOutage = await readCompetitionNotices(client);
  assert.equal(noticesDuringOutage.sources.includes('overview'), false);
  assert.equal(noticesDuringOutage.items.some((item) => item.source === 'overview'), false);

  // Malformed replacement bundle also keeps last-known-good overview stale, then recovers cleanly.
  files.set(pageUrl.pathname, page(nextEntry));
  files.set(nextEntry, nextBundle);
  const malformed = await reader.read({ revalidate: true, includeOverview: true });
  assert.equal(malformed.overviewStale, true);
  assert.equal(malformed.overview.some((card) => card.id === 'quantum-keep'), true);

  files.set(nextEntry, nextBundle + overviewSource(extra));
  const recovered = await reader.read({ revalidate: true, includeOverview: true });
  assert.equal(recovered.overviewStale, undefined);
  assert.equal(recovered.overview.some((card) => card.id === 'quantum-keep'), true);
  assert.equal((await readCompetitionNotices(client)).sources.includes('overview'), true);
});

test('decodes live-shaped Future Industries bundle alongside Scientific Facilities via multi-hop overview refs and handles future multi-period & fail-closed cases', async () => {
  const liveFutureIds = [
    ['F01', 'quantum', 'husihan-hsh-qi-0001-66e37f38'],
    ['F02', 'quantum', 'quantum-neutral-atom-array-joint-control-v4-15b2905b'],
    ['F03', 'quantum', 'science-joint-mismatch-transmon-xpi-0297ffc8'],
    ['F04', 'quantum', 'taskfoundry-noise-adapted-qec-robust-frontier-5bae1803'],
    ['F05', 'quantum', 'reduce-t-count-while-preserving-the-exact-phase-fu-8598d4b7'],
    ['F06', 'quantum', 'challenge-041a4b21'],
    ['F07', 'fusion', 'challenge-40bba745'],
    ['F08', 'fusion', 'challenge-fe4f2e99'],
    ['F09', 'fusion', 'challenge-e695018b'],
  ];
  const liveFutureSource = `
    const vc = "2026-12-21T20:00+08:00", vu = "2026-12-28T20:00+08:00";
    const Lm = [{key: "p1", name: {zh: "预赛阶段", en: "Preliminary round"}, openAt: vc, endAt: vu}];
    const $S = [
      {key: "quantum", title: {zh: "量子计算", en: "Quantum computing"}, summary: {zh: "量子方向", en: "Quantum computing track"}},
      {key: "fusion", title: {zh: "核聚变", en: "Nuclear fusion"}, summary: {zh: "核聚变方向", en: "Nuclear fusion track"}},
    ];
    const Fb = [
      ${liveFutureIds.map(([code, direction, id], idx) =>
        `{code: "${code}", direction: "${direction}", challengeId: "${id}", title: {zh: "题${idx + 1}", en: "Q${idx + 1}"}, summary: {zh: "简介", en: "Summary"}${idx === 8 ? '' : ', resources: "GPU"'}}`,
      ).join(',\n      ')},
      {code: "F10", direction: "fusion", challengeId: null, title: {zh: "待公布", en: "TBD"}, summary: {zh: "待公布", en: "TBD"}},
    ];
    function jA() { return Lm[0]; }
    function NA() { return jA(); }
    function IA() { return { status: NA().openAt }; }
  `;
  const combinedOverview = overviewSource(
    '{id: "scientific-facilities", track: "knight", startAt: aK, endAt: fmt(Math.max(...rQ.map(p => Date.parse(p.endAt ?? "")))), ...status(), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},' +
    '{id: "future-industries", track: "knight", startAt: vc, endAt: vu, ...IA(), title: "未来产业专项赛", description: "", enterTarget: "competition/FutureIndustries"},',
  );

  // 1. Live single-period bundle without `period` on questions (and with `summary` + `facts` on SF questions,
  // matching live index-arxMfBuI.js) decodes BOTH scientific-facilities and future-industries cleanly.
  const sfDirections = `
    const cg = [
      {key: "microscopy", sources: [{zh: "装置一"}], title: {zh: "显微", en: "Microscopy"}},
      {key: "imaging", sources: [{zh: "装置二"}], title: {zh: "成像", en: "Imaging"}},
    ];
  `;
  const combined = await readBundle(facilitiesBundle(true) + sfDirections + liveFutureSource + combinedOverview);
  assert.deepEqual(combined[scientificFacilities].periods.map(({ slug, challengeIds }) => ({ slug, challengeIds })),
    publishedFacilitiesPeriods.map(({ slug, challengeIds }) => ({ slug, challengeIds })));
  assert.deepEqual(combined[futureIndustries], {
    periods: [{
      slug: '1',
      labelZh: '预赛阶段',
      labelEn: 'Preliminary round',
      startAt: '2026-12-21T20:00+08:00',
      endAt: '2026-12-28T20:00+08:00',
      challengeIds: liveFutureIds.map(([, , id]) => id),
      groups: [
        { key: 'quantum', labelZh: '量子计算', labelEn: 'Quantum computing', challengeIds: liveFutureIds.slice(0, 6).map(([, , id]) => id) },
        { key: 'fusion', labelZh: '核聚变', labelEn: 'Nuclear fusion', challengeIds: liveFutureIds.slice(6).map(([, , id]) => id) },
      ],
    }],
  });

  // 2. Future multi-period bundle with optional `period` field on questions decodes cleanly alongside Scientific Facilities,
  // including when both question tables share `period` + `summary` without `facts`/`resources`/`dailyLimit` (separated by direction ownership).
  const multiPeriod = await readBundle(facilitiesBundle(true) + sfPeriodJoin + futureIndustriesBundle(true));
  assert.deepEqual(multiPeriod[scientificFacilities], { periods: publishedFacilitiesPeriods });
  assert.deepEqual(multiPeriod[futureIndustries], { periods: extendedFutureIndustriesPeriods });

  const structuralOverlap = `
    const rQ = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-11-13T20:00:00+08:00", endAt: "2026-11-14T20:00:00+08:00"}];
    const cg = [{key: "microscopy", sources: [{zh: "装置"}], title: {zh: "显微", en: "Microscopy"}}];
    const xJ = [{code: "Q01", period: "p1", direction: "microscopy", challengeId: "sf-overlap-1", summary: {zh: "SF摘要"}}];
    function sfJoin() { return rQ.map((p) => xJ.filter((q) => q.period === p.key)); }
    const Lm = [{key: "p1", name: {zh: "预赛阶段", en: "Preliminary round"}, openAt: "2026-12-21T20:00+08:00", endAt: "2026-12-28T20:00+08:00"}];
    const $S = [{key: "quantum", title: {zh: "量子计算", en: "Quantum computing"}, summary: {zh: "量子"}}];
    const Fb = [{code: "F01", period: "p1", direction: "quantum", challengeId: "fi-overlap-1", summary: {zh: "FI摘要"}}];
    function fiJoin() { return Lm.map((p) => Fb.filter((q) => q.period === p.key)); }
  `;
  const overlapped = await readBundle(structuralOverlap);
  assert.deepEqual(overlapped[scientificFacilities].periods[0].challengeIds, ['sf-overlap-1']);
  assert.deepEqual(overlapped[futureIndustries].periods[0].challengeIds, ['fi-overlap-1']);

  // Distinct periods share p1. Only the SF card references the question table.
  const missingSfDirections = `
    const rQ = [{key: "p1", name: {zh: "第一期"}, openAt: "2026-11-13", endAt: "2026-11-14"}];
    const sfQuestions = [{code: "Q1", period: "p1", direction: "fusion", challengeId: "sf-only"}];
    ${liveFutureSource.slice(0, liveFutureSource.indexOf('const Fb'))}
    function IA() { return Lm[0]; }
  `;
  const sfClaim = combinedOverview.replace('fmt(Math.max', 'fmt(sfQuestions, Math.max');
  for (const source of [
    missingSfDirections + combinedOverview,
    missingSfDirections + sfClaim,
    missingSfDirections.replace('code: "Q1"', 'code: "Q1", resources: "CPU"') + sfClaim,
  ]) {
    const result = await readBundle(source);
    assert.deepEqual(result[futureIndustries], unavailable);
  }

  // Overlapping direction keys between SF and FI direction tables fail closed for both.
  const ambiguousDirections = structuralOverlap.replace('key: "quantum"', 'key: "microscopy"').replace('direction: "quantum"', 'direction: "microscopy"');
  const ambiguousDirsResult = await readBundle(ambiguousDirections);
  assert.deepEqual(ambiguousDirsResult[scientificFacilities], unavailable);
  assert.deepEqual(ambiguousDirsResult[futureIndustries], unavailable);

  // Cross-contest period ownership conflict: if SF join and FI overview card claim the exact same period table, BOTH fail closed.
  const crossContestConflict = facilitiesBundle(true) + sfPeriodJoin + liveFutureSource.slice(liveFutureSource.indexOf('const $S')) + overviewSource(
    '{id: "future-industries", track: "knight", startAt: "2026-12-21T20:00+08:00", endAt: fmt(rQ), ...status(), title: "未来产业专项赛", description: "", enterTarget: "competition/FutureIndustries"},',
  );
  const crossConflictResult = await readBundle(crossContestConflict);
  assert.deepEqual(crossConflictResult[scientificFacilities], unavailable);
  assert.deepEqual(crossConflictResult[futureIndustries], unavailable);

  // Sole period table with NO ownership signals fails closed when the other contest is also present in the bundle.
  const soleNoSignalSfPresent = facilitiesBundle(true) + liveFutureSource.slice(liveFutureSource.indexOf('const $S'));
  const soleNoSignalResult = await readBundle(soleNoSignalSfPresent);
  assert.deepEqual(soleNoSignalResult[scientificFacilities], unavailable);
  assert.deepEqual(soleNoSignalResult[futureIndustries], unavailable);

  // Invalid calendar dates (zoned and date-only) fail closed for both Scientific Facilities and Future Industries.
  for (const badDate of ['2027-02-30T20:00+08:00', '2027-02-30']) {
    const badFi = await readBundle(liveFutureSource.replace('2026-12-28T20:00+08:00', badDate));
    assert.deepEqual(badFi[futureIndustries], unavailable, `FI invalid calendar date ${badDate}`);
    const badSf = await readBundle(facilitiesBundle(true).replace('2026-12-10T20:00:00+08:00', badDate));
    assert.deepEqual(badSf[scientificFacilities], unavailable, `SF invalid calendar date ${badDate}`);
  }

  // 3. Fail-closed cases: multi-period without `period` field on questions, ambiguous period tables,
  // conflicting join vs overview signals, sole period table owned by Scientific Facilities, and ambiguous/incomplete directions.
  for (const [reason, bad] of [
    ['multi-period without period field on questions', facilitiesBundle(true) + liveFutureSource.replace(
      'openAt: vc, endAt: vu}]',
      'openAt: vc, endAt: vu}, {key: "p2", name: {zh: "决赛阶段", en: "Final round"}, openAt: "2027-01-04T20:00+08:00", endAt: "2027-01-11T20:00+08:00"}]',
    ) + combinedOverview],
    ['ambiguous period tables with no overview card or join', facilitiesBundle(true) + sfPeriodJoin + liveFutureSource],
    ['conflicting join vs overview card', facilitiesBundle(true) + futureIndustriesBundle(true) + overviewSource(
      '{id: "future-industries", track: "knight", startAt: aK, endAt: fmt(rQ), ...status(), title: "未来产业专项赛", description: "", enterTarget: "competition/FutureIndustries"},',
    )],
    ['sole period table owned by Scientific Facilities via SF join', facilitiesBundle(true) + sfPeriodJoin +
      liveFutureSource.slice(liveFutureSource.indexOf('const $S'))],
    ['sole period table owned by Scientific Facilities via SF overview card', facilitiesBundle(true) +
      liveFutureSource.slice(liveFutureSource.indexOf('const $S')) + overviewSource(
      '{id: "scientific-facilities", track: "knight", endAt: fmt(rQ), title: "大科学装置专项赛", description: "", enterTarget: "competition/ScientificFacilities"},',
    )],
    ['ambiguous direction tables', liveFutureSource + liveFutureSource.slice(liveFutureSource.indexOf('const $S'), liveFutureSource.indexOf('const Fb')).replace('$S', '$S2')],
    ['direction table missing question direction', liveFutureSource.replace('{key: "fusion", title: {zh: "核聚变", en: "Nuclear fusion"}, summary: {zh: "核聚变方向", en: "Nuclear fusion track"}},', '')],
    ['unknown question period key', futureIndustriesBundle(true).replace('period: "p2"', 'period: "p9"')],
  ]) {
    assert.deepEqual((await readBundle(bad))[futureIndustries], unavailable, reason);
  }
});

test('[A9] schedule reader cancels network fetch on sole/all-caller abort, preserves shared flights, and keeps prior cache intact', async () => {
  const files = new Map([[pageUrl.pathname, page(firstEntry)], [firstEntry, firstBundle]]);

  // 1. Sole caller abort cancels readText signal and does not clobber previously cached schedules.
  let bundleGate;
  let bundleSignal;
  let bundleStarted;
  let bundleDownloads = 0;
  let blockBundle = false;
  const reader = createCompetitionSchedulesReader({
    baseUrl: pageUrl.origin,
    decodeRetryMs: 0,
    async readText(url, { signal }) {
      signal.throwIfAborted();
      if (url.pathname === firstEntry) {
        bundleDownloads += 1;
        if (blockBundle) {
          bundleSignal = signal;
          bundleGate = Promise.withResolvers();
          bundleStarted.resolve();
          return new Promise((resolve, reject) => {
            const onAbort = () => reject(signal.reason);
            signal.addEventListener('abort', onAbort, { once: true });
            bundleGate.promise.then((value) => {
              signal.removeEventListener('abort', onAbort);
              resolve(value);
            }, reject);
          });
        }
      }
      return files.get(url.pathname);
    },
  });

  // Prime with a valid initial read.
  assert.deepEqual(await reader.read({ revalidate: true }), firstSchedules);
  assert.equal(bundleDownloads, 1);

  // Switch page to a new entry URL and block its bundle download.
  const secondEntry = '/assets/index-second.js';
  files.set(pageUrl.pathname, page(secondEntry));
  files.set(secondEntry, firstBundle);
  blockBundle = true;
  let secondSignal;
  let secondStarted = Promise.withResolvers();
  let secondGate = Promise.withResolvers();
  let secondCalls = 0;
  const reader2 = createCompetitionSchedulesReader({
    baseUrl: pageUrl.origin,
    decodeRetryMs: 0,
    async readText(url, { signal }) {
      signal.throwIfAborted();
      if (url.pathname.endsWith('.js')) {
        secondCalls += 1;
        secondSignal = signal;
        secondStarted.resolve();
        return new Promise((resolve, reject) => {
          const onAbort = () => reject(signal.reason);
          signal.addEventListener('abort', onAbort, { once: true });
          secondGate.promise.then((value) => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
          }, reject);
        });
      }
      return files.get(url.pathname);
    },
  });

  // Sole caller abort cancels underlying bundle fetch immediately.
  const acSole = new AbortController();
  const solePromise = reader2.read({ revalidate: true, signal: acSole.signal });
  await secondStarted.promise;
  assert.equal(secondSignal.aborted, false);
  acSole.abort(Object.assign(new Error('sole-abort'), { name: 'AbortError' }));
  await assert.rejects(solePromise, /sole-abort/);
  assert.equal(secondSignal.aborted, true, 'sole caller abort must cancel underlying readText signal');
  assert.equal(secondCalls, 1);

  // 2. Two callers share a flight; aborting caller A keeps fetch alive for caller B.
  secondStarted = Promise.withResolvers();
  secondGate = Promise.withResolvers();
  const acA = new AbortController();
  const acB = new AbortController();
  const pA = reader2.read({ revalidate: true, signal: acA.signal });
  const pB = reader2.read({ revalidate: true, signal: acB.signal });
  await secondStarted.promise;
  assert.equal(secondCalls, 2);

  acA.abort(Object.assign(new Error('abort-a'), { name: 'AbortError' }));
  await assert.rejects(pA, /abort-a/);
  assert.equal(secondSignal.aborted, false, 'shared flight must NOT abort while caller B waits');

  secondGate.resolve(firstBundle);
  const resB = await pB;
  assert.deepEqual(resB, firstSchedules);

  // 3. Two callers share a flight; aborting A then B aborts underlying fetch only once both have aborted,
  // and leaves the previously cached schedules intact (not overwritten with stale/empty).
  const thirdEntry = '/assets/index-third.js';
  files.set(pageUrl.pathname, page(thirdEntry));
  secondStarted = Promise.withResolvers();
  secondGate = Promise.withResolvers();
  const acC = new AbortController();
  const acD = new AbortController();
  const pC = reader2.read({ revalidate: true, signal: acC.signal });
  const pD = reader2.read({ revalidate: true, signal: acD.signal });
  await secondStarted.promise;

  acC.abort(Object.assign(new Error('abort-c'), { name: 'AbortError' }));
  await assert.rejects(pC, /abort-c/);
  assert.equal(secondSignal.aborted, false, 'flight stays alive after first of two callers aborts');

  acD.abort(Object.assign(new Error('abort-d'), { name: 'AbortError' }));
  await assert.rejects(pD, /abort-d/);
  assert.equal(secondSignal.aborted, true, 'flight aborts once all callers have aborted');

  // Cached schedules from before the cancelled refresh remain intact.
  assert.deepEqual(await reader2.read({ revalidate: false }), firstSchedules);
});
