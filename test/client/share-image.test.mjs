import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Provide lightweight stubs for the DSH loader externals when importing client modules directly in Node tests.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-client-store' || specifier === 'react') {
      return { url: `data:text/javascript,stub-${encodeURIComponent(specifier)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('data:text/javascript,stub-')) {
      const name = decodeURIComponent(url.slice('data:text/javascript,stub-'.length));
      if (name === '@deepseek-ai/dsh-client-store') {
        return {
          format: 'module',
          shortCircuit: true,
          source: `
            export function createSnapshotStore(initial) {
              let value = initial;
              const listeners = new Set();
              return {
                getSnapshot: () => value,
                subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
                set(next) { if (Object.is(value, next)) return; value = next; for (const l of listeners) l(); },
                update(change) { value = change(value); for (const l of listeners) l(); },
              };
            }
          `,
        };
      }
      if (name === 'react') {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export const useSyncExternalStore = (_sub, snap) => snap();',
        };
      }
    }
    return nextLoad(url, context);
  },
});

// Lightweight DOM & Canvas 2D mock for headless Node unit tests.
function createMockCanvasEnv({
  blobBytes = 'png-bytes',
  allowBlob = true,
  asyncBlob = false,
  dataUrl = 'data:image/png;base64,AAAA',
  themeAttr,
  themeClass,
  bodyDsDark = false,
  rootDsDark = false,
  prefersDark = false,
} = {}) {
  const canvases = [];
  const anchors = [];
  const pendingBlobs = [];

  const createCtx = () => {
    const ops = [];
    const texts = [];
    const fills = [];
    const ctx = {
      font: '12px sans-serif',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      textAlign: 'left',
      textBaseline: 'top',
      ops,
      texts,
      fills,
      save() { ops.push({ op: 'save' }); },
      restore() { ops.push({ op: 'restore' }); },
      translate(x, y) { ops.push({ op: 'translate', x, y }); },
      setTransform(...args) { ops.push({ op: 'setTransform', args }); },
      scale(x, y) { ops.push({ op: 'scale', x, y }); },
      clip() { ops.push({ op: 'clip' }); },
      setLineDash(dash) { ops.push({ op: 'setLineDash', dash }); },
      createRadialGradient(...args) {
        const stops = [];
        return { addColorStop(o, c) { stops.push([o, c]); }, stops };
      },
      createLinearGradient(...args) {
        const stops = [];
        return { addColorStop(o, c) { stops.push([o, c]); }, stops };
      },
      beginPath() { ops.push({ op: 'beginPath' }); },
      closePath() { ops.push({ op: 'closePath' }); },
      moveTo(x, y) { ops.push({ op: 'moveTo', x, y }); },
      lineTo(x, y) { ops.push({ op: 'lineTo', x, y }); },
      arc(x, y, r, s, e) { ops.push({ op: 'arc', x, y, r, s, e }); },
      bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y) { ops.push({ op: 'bezierCurveTo', cp1x, cp1y, cp2x, cp2y, x, y }); },
      quadraticCurveTo(cpx, cpy, x, y) { ops.push({ op: 'quadraticCurveTo', cpx, cpy, x, y }); },
      strokeRect(x, y, w, h) { ops.push({ op: 'strokeRect', x, y, w, h, strokeStyle: ctx.strokeStyle }); },
      fillRect(x, y, w, h) {
        fills.push(ctx.fillStyle);
        ops.push({ op: 'fillRect', x, y, w, h, fillStyle: ctx.fillStyle });
      },
      fill() {
        fills.push(ctx.fillStyle);
        ops.push({ op: 'fill', fillStyle: ctx.fillStyle });
      },
      stroke() { ops.push({ op: 'stroke', strokeStyle: ctx.strokeStyle }); },
      fillText(text, x, y) {
        texts.push({ text: String(text), x, y, fillStyle: ctx.fillStyle, font: ctx.font });
        ops.push({ op: 'fillText', text: String(text), x, y, fillStyle: ctx.fillStyle, font: ctx.font });
      },
      measureText(text) {
        const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(ctx.font || '');
        const px = sizeMatch ? Number(sizeMatch[1]) : 12;
        let width = 0;
        for (const ch of Array.from(String(text))) {
          width += /[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/.test(ch) ? px * 1.0 : px * 0.58;
        }
        return { width };
      },
    };
    return ctx;
  };

  const documentRef = {
    documentElement: {
      lang: 'zh-CN',
      className: themeClass || '',
      hasAttribute: (name) => (name === 'data-ds-dark-theme' ? rootDsDark : name === 'data-theme' ? themeAttr != null : false),
      getAttribute: (name) => (name === 'data-theme' ? themeAttr ?? null : name === 'data-ds-dark-theme' && rootDsDark ? '' : null),
      style: {},
    },
    body: {
      appended: [],
      hasAttribute: (name) => (name === 'data-ds-dark-theme' ? bodyDsDark : false),
      getAttribute: (name) => (name === 'data-ds-dark-theme' && bodyDsDark ? '' : null),
      appendChild(node) { this.appended.push(node); },
      removeChild(node) {
        const idx = this.appended.indexOf(node);
        if (idx >= 0) this.appended.splice(idx, 1);
      },
    },
    createElement(tag) {
      if (tag === 'canvas') {
        const ctx = createCtx();
        const canvas = {
          width: 0,
          height: 0,
          style: {},
          ctx,
          getContext(kind) { return kind === '2d' ? ctx : null; },
          toBlob: allowBlob
            ? (cb, type) => {
              const finish = () => cb(blobBytes == null ? null : new Blob([blobBytes], { type: type || 'image/png' }));
              if (asyncBlob) pendingBlobs.push(finish);
              else finish();
            }
            : undefined,
          toDataURL: dataUrl ? () => dataUrl : undefined,
        };
        canvases.push(canvas);
        return canvas;
      }
      if (tag === 'a') {
        const anchor = {
          href: '',
          download: '',
          rel: '',
          style: {},
          clicked: 0,
          removed: 0,
          click() { this.clicked += 1; },
          remove() { this.removed += 1; },
        };
        anchors.push(anchor);
        return anchor;
      }
      throw new Error(`Unexpected element tag: ${tag}`);
    },
  };

  const windowRef = {
    matchMedia: (query) => ({ matches: query.includes('dark') ? prefersDark : !prefersDark }),
  };

  return { documentRef, windowRef, canvases, anchors, pendingBlobs };
}

async function loadShareModules(t, language = 'zh') {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const store = new Map([['dsh-playground.ui-language', language]]);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, val) => store.set(key, val),
        removeItem: (key) => store.delete(key),
      },
    },
  });
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete globalThis.window;
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });

  // Load via dynamic import; preferences store reads localStorage on first import,
  // so also setPreference directly to switch language cleanly per test.
  const prefs = await import('../../src/client/shared/preferences.js');
  const share = await import('../../src/client/shared/share-image.js');
  const scorecard = await import('../../src/client/tasks/scorecard-share.js');
  prefs.setPreference('language', language);
  prefs.setPreference('theme', null);
  t.after(() => {
    prefs.setPreference('language', null);
    prefs.setPreference('theme', null);
  });
  return { prefs, share, scorecard };
}

test('sanitizeShareText strips Windows/POSIX paths, spaced paths, UNC/device paths, multi-word secrets, scheme-less queries, and control chars', async (t) => {
  const { share } = await loadShareModules(t);
  const dirty = [
    'Benchmark',
    'C:\\Users\\alice\\Desktop\\secret_run.py',
    'C:\\Users\\alice\\My Projects\\private\\final.py',
    '"D:\\My Project\\bundle.zip"',
    '\\\\.\\C:\\Users\\alice\\secret.txt',
    '\\\\?\\C:\\Users\\alice\\My Docs\\secret.txt',
    '\\\\?\\UNC\\fileserver\\vault\\key.pem',
    '//server/share/private/secret.py',
    '/Users/alice/My Projects/private/final.py',
    '/home/a user/.config/private.env',
    '/Users/bob/workspace/private.py',
    '/home/carol/data/raw.csv',
    '~/secrets/token.env',
    './local/helper.sh',
    'alice.dev@company.example.com',
    'asp_live_synthetic_999',
    'sk-1234567890abcdef123456',
    'Bearer syntheticBearerSecret9876',
    'https://user:pass@play.bohrium.com/challenge/demo?token=secret123&x=1#private',
    'example.com/reset?code=private&sid=abc',
    'score\u001b[31m\u0000\u202e0.003 / 0.00425',
  ].join(' ');

  const cleaned = share.sanitizeShareText(dirty, { maxChars: 240 });
  assert.doesNotMatch(
    cleaned,
    /C:\\|D:\\|Users|home|alice|bob|carol|Projects|Docs|fileserver|vault|server|share|secret_run|bundle\.zip|private\.py|final\.py|raw\.csv|token\.env|private\.env|secret\.txt|secret\.py|key\.pem|helper\.sh/i,
  );
  assert.doesNotMatch(cleaned, /@|asp_|sk-|Bearer|synthetic|token=|pass|code=private|sid=abc|#private|\u001b|\u0000|\u202e/);
  assert.match(cleaned, /Benchmark/);
  assert.match(cleaned, /https:\/\/play\.bohrium\.com\/challenge\/demo/);
  assert.match(cleaned, /example\.com\/reset(?![?#])/);
  assert.match(cleaned, /0\.003 \/ 0\.00425/);

  // Explicit per-vector assertions for every previously bypassing path and secret shape.
  for (const [input, forbidden] of [
    ['/Users/alice/My Projects/private/final.py', /Users|alice|Projects|private|final\.py/i],
    ['/home/a user/.config/private.env', /home|user|config|private\.env/i],
    ['//server/share/private/secret.py', /server|share|private|secret\.py/i],
    ['\\\\.\\C:\\Users\\alice\\secret.txt', /Users|alice|secret\.txt|:\\/i],
    ['\\\\?\\C:\\Users\\alice\\My Docs\\secret.txt', /Users|alice|Docs|secret\.txt|:\\/i],
    ['pwd=correct horse battery staple', /pwd|correct|horse|battery|staple/i],
    ['client_secret=correct horse', /client_secret|correct|horse/i],
    ['pass=hunter2', /pass|hunter2/i],
    ['db_pass=my secret phrase', /db_pass|secret|phrase/i],
    ['secret=alpha beta gamma', /secret|alpha|beta|gamma/i],
    ['token=tok one two', /token|tok|one|two/i],
    ['api_key=k1 k2 k3', /api_key|k1|k2|k3/i],
    ['password=top secret words', /password|top|secret|words/i],
    ['example.com/reset?code=private&sid=abc', /code=|private|sid=|abc|\?/i],
  ]) {
    const out = share.sanitizeShareText(input);
    assert.doesNotMatch(out, forbidden, `failed to redact "${input}", got "${out}"`);
  }

  // Delimiters terminate multi-word secrets cleanly without swallowing subsequent benign text.
  const delimited = share.sanitizeShareText('pwd=correct horse battery staple; Benchmark\nclient_secret=correct horse, score 95 & db_pass=my secret pass');
  assert.doesNotMatch(delimited, /pwd|correct|horse|battery|staple|client_secret|db_pass|secret|pass/i);
  assert.match(delimited, /Benchmark/);
  assert.match(delimited, /score 95/);
  assert.equal(share.sanitizeShareText('example.com/reset?code=private&sid=abc'), 'example.com/reset');
});

test('resolveShareTheme and SHARE_PALETTES honor explicit, preference, DSH data-ds-dark-theme, DOM, and media theme hints', async (t) => {
  const { share } = await loadShareModules(t);
  // V3 Option 1 Archival Ivory (light) palette
  assert.equal(share.SHARE_PALETTES.light.bg, '#f5f1e8');
  assert.equal(share.SHARE_PALETTES.light.ink, '#151722');
  assert.equal(share.SHARE_PALETTES.light.gold, '#a6790b');
  assert.equal(share.SHARE_PALETTES.light.emerald, '#0c7c66');

  // V3 Option 1 Observatory Obsidian (dark) palette
  assert.equal(share.SHARE_PALETTES.dark.bg, '#0b0d13');
  assert.equal(share.SHARE_PALETTES.dark.ink, '#f4f1ea');
  assert.equal(share.SHARE_PALETTES.dark.gold, '#e8c547');
  assert.equal(share.SHARE_PALETTES.dark.emerald, '#38d9a9');

  const darkDom = createMockCanvasEnv({ themeClass: 'pg-theme-dark' });
  assert.equal(share.resolveShareTheme(undefined, darkDom), 'dark');

  // Automatic DSH dark theme via body[data-ds-dark-theme] with no plugin preference and light OS preference.
  const dshBodyDark = createMockCanvasEnv({ bodyDsDark: true, prefersDark: false });
  assert.equal(share.resolveShareTheme(undefined, dshBodyDark), 'dark');
  assert.equal(share.resolveShareTheme('light', dshBodyDark), 'light');

  const dshRootDark = createMockCanvasEnv({ rootDsDark: true, prefersDark: false });
  assert.equal(share.resolveShareTheme(undefined, dshRootDark), 'dark');

  const lightAttr = createMockCanvasEnv({ themeAttr: 'light', prefersDark: true });
  assert.equal(share.resolveShareTheme(undefined, lightAttr), 'light');

  const mediaDark = createMockCanvasEnv({ prefersDark: true });
  assert.equal(share.resolveShareTheme(undefined, mediaDark), 'dark');

  const storedDark = {
    ...lightAttr,
    windowRef: {
      ...lightAttr.windowRef,
      localStorage: { getItem: (key) => (key === 'dsh-playground.ui-theme' ? 'dark' : null) },
    },
  };
  assert.equal(share.resolveShareTheme(undefined, storedDark), 'dark');
  assert.equal(share.resolveShareTheme('light', darkDom), 'light');
});

test('wrapLines wraps mixed CJK and Latin cleanly and truncates with ellipsis at maxLines', async (t) => {
  const { share } = await loadShareModules(t);
  const env = createMockCanvasEnv();
  const { ctx } = share.createHiDpiCanvas(300, 100, 2, env.documentRef);
  ctx.font = '700 20px sans-serif';

  const lines = share.wrapLines(
    ctx,
    '蛋白质结构预测挑战赛 Protein Folding Multi-Modal Benchmark 2026 Extended Title',
    220,
    { maxLines: 2 },
  );
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
  for (const line of lines) {
    assert.ok(ctx.measureText(line).width <= 221, `line exceeded width: ${line}`);
  }

  const unbroken = share.wrapLines(ctx, 'super_long_identifier_without_spaces_1234567890', 140, { maxLines: 1 });
  assert.equal(unbroken.length, 1);
  assert.ok(unbroken[0].endsWith('…'));
  assert.ok(ctx.measureText(unbroken[0]).width <= 141);
});

test('copyCanvasAsPng constructs Promise-valued ClipboardItem synchronously in gesture, falls back to Blob, and classifies errors', async (t) => {
  const { share } = await loadShareModules(t);
  const asyncEnv = createMockCanvasEnv({ asyncBlob: true });
  const { canvas: asyncCanvas } = share.createHiDpiCanvas(120, 80, 2, asyncEnv.documentRef);

  const events = [];
  const written = [];
  class FakeClipboardItem {
    constructor(items) {
      events.push('construct');
      this.items = items;
    }
  }
  const pendingCopy = share.copyCanvasAsPng(asyncCanvas, {
    navigatorRef: {
      clipboard: {
        write: async (items) => {
          events.push('write');
          written.push(...items);
          await items[0].items['image/png'];
        },
      },
    },
    ClipboardItemCtor: FakeClipboardItem,
  });

  // ClipboardItem construction and clipboard.write must begin synchronously before toBlob finishes.
  assert.deepEqual(events, ['construct', 'write']);
  assert.equal(asyncEnv.pendingBlobs.length, 1);
  assert.equal(typeof written[0].items['image/png']?.then, 'function');

  asyncEnv.pendingBlobs.shift()();
  const okRes = await pendingCopy;
  assert.deepEqual(okRes, { ok: true });
  assert.ok((await written[0].items['image/png']) instanceof Blob);

  // Graceful fallback if ClipboardItem rejects Promise-valued entries and only accepts concrete Blob.
  const syncEnv = createMockCanvasEnv();
  const { canvas } = share.createHiDpiCanvas(120, 80, 2, syncEnv.documentRef);
  const fallbackWritten = [];
  class StrictBlobClipboardItem {
    constructor(items) {
      if (!(items['image/png'] instanceof Blob)) throw new TypeError('Promise values unsupported');
      this.items = items;
    }
  }
  const fallbackRes = await share.copyCanvasAsPng(canvas, {
    navigatorRef: { clipboard: { write: async (items) => fallbackWritten.push(...items) } },
    ClipboardItemCtor: StrictBlobClipboardItem,
  });
  assert.deepEqual(fallbackRes, { ok: true });
  assert.equal(fallbackWritten.length, 1);
  assert.ok(fallbackWritten[0].items['image/png'] instanceof Blob);

  const unsupported = await share.copyCanvasAsPng(canvas, { navigatorRef: {}, ClipboardItemCtor: undefined });
  assert.deepEqual(unsupported, { ok: false, reason: 'clipboard_unsupported' });

  const deniedErr = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  const denied = await share.copyCanvasAsPng(canvas, {
    navigatorRef: { clipboard: { write: async () => { throw deniedErr; } } },
    ClipboardItemCtor: FakeClipboardItem,
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'clipboard_denied');

  const noBlobEnv = createMockCanvasEnv({ allowBlob: false });
  const noBlobCanvas = share.createHiDpiCanvas(120, 80, 2, noBlobEnv.documentRef).canvas;
  const encodeFailed = await share.copyCanvasAsPng(noBlobCanvas, {
    navigatorRef: { clipboard: { write: async () => {} } },
    ClipboardItemCtor: FakeClipboardItem,
  });
  assert.deepEqual(encodeFailed, { ok: false, reason: 'encode_failed' });

  const nullBlobEnv = createMockCanvasEnv({ blobBytes: null });
  const nullBlobCanvas = share.createHiDpiCanvas(120, 80, 2, nullBlobEnv.documentRef).canvas;
  const nullEncode = await share.copyCanvasAsPng(nullBlobCanvas, {
    navigatorRef: { clipboard: { write: async () => {} } },
    ClipboardItemCtor: FakeClipboardItem,
  });
  assert.equal(nullEncode.ok, false);
  assert.equal(nullEncode.reason, 'encode_failed');
});

test('downloadCanvasAsPng stays direct-gesture synchronous, defers ObjectURL revocation via macrotask, and supports dataURL fallback', async (t) => {
  const { share } = await loadShareModules(t);
  const env = createMockCanvasEnv();
  const { canvas } = share.createHiDpiCanvas(120, 80, 2, env.documentRef);

  const revoked = [];
  const scheduled = [];
  const fakeSetTimeout = (fn, delay) => {
    const handle = { fn, delay, unrefCalled: false, unref() { this.unrefCalled = true; } };
    scheduled.push(handle);
    return handle;
  };
  const promise = share.downloadCanvasAsPng(canvas, 'playground/scorecard #21.png', {
    documentRef: env.documentRef,
    urlRef: {
      createObjectURL: () => 'blob:mock-scorecard-1',
      revokeObjectURL: (url) => revoked.push(url),
    },
    setTimeoutFn: fakeSetTimeout,
  });
  // Direct gesture friendliness: anchor click happened synchronously before awaiting.
  assert.equal(env.anchors.length, 1);
  assert.equal(env.anchors[0].clicked, 1);

  const res = await promise;
  assert.equal(res.ok, true);
  assert.equal(res.method, 'blob');
  assert.equal(res.filename, 'playground-scorecard-21.png');
  assert.equal(env.anchors[0].href, 'blob:mock-scorecard-1');
  assert.equal(env.anchors[0].download, 'playground-scorecard-21.png');
  assert.equal(env.anchors[0].removed, 1);

  // Revocation is deferred to a 1000ms macrotask with .unref?.(), not immediate.
  assert.deepEqual(revoked, []);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay, 1000);
  assert.equal(scheduled[0].unrefCalled, true);
  scheduled[0].fn();
  assert.deepEqual(revoked, ['blob:mock-scorecard-1']);

  const fallbackEnv = createMockCanvasEnv({ allowBlob: false });
  const fallbackCanvas = share.createHiDpiCanvas(120, 80, 2, fallbackEnv.documentRef).canvas;
  const fallbackRes = await share.downloadCanvasAsPng(fallbackCanvas, 'fallback.png', {
    documentRef: fallbackEnv.documentRef,
    urlRef: {},
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.method, 'dataurl');
  assert.equal(fallbackEnv.anchors[0].href, 'data:image/png;base64,AAAA');
  assert.equal(fallbackEnv.anchors[0].clicked, 1);
});

test('renderScorecardShareCanvas renders V3 Option 1 Frontier Journal with multi-point climb curve, exact 4:3 (1600x1200 @2x), no /100 when SOTA exists, no raw harbor_* keys, and no canvas disclaimer', async (t) => {
  const { scorecard } = await loadShareModules(t, 'zh');

  for (const theme of ['light', 'dark']) {
    const env = createMockCanvasEnv();
    const attempt = {
      id: 185540,
      challengeId: 'husihan-hsh-qi-0001-66e37f38',
      challengeTitleZh: '为量子运算备齐原子，在带噪观测下提高完整阵列交付率 C:\\Users\\alice\\secret.py alice@example.com asp_tok123 Bearer mySecret999',
      createdAt: '2026-12-28T04:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 },
    };
    const scoreHistory = [
      { id: 185501, label: 'R1', score: 56.76, date: '12.26' },
      { id: 185520, label: 'R2', score: 59.10, date: '12.27' },
      { id: 185540, label: 'R3', score: 60.67, date: '12.27' },
      { id: 185548, label: 'R4', score: 60.46, date: '12.28' },
    ];

    const rendered = scorecard.renderScorecardShareCanvas(
      {
        attempt,
        topScore: 66.43,
        // Even if raw internal dimensions are passed, they must never leak onto the V3 poster.
        dimensions: [['harbor_replay_executed', 1], ['harbor_reward', 0.6067], ['harbor_score', 60.67]],
        scoreHistory,
        historyComplete: true,
      },
      { theme, dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );

    // Exact 4:3 poster ratio (800x600 logical -> 1600x1200 Retina 2x).
    assert.equal(rendered.width, 800);
    assert.equal(rendered.height, 600);
    assert.equal(rendered.width * 3, rendered.height * 4);
    assert.equal(rendered.canvas.width, 1600);
    assert.equal(rendered.canvas.height, 1200);
    assert.equal(rendered.canvas.width * 3, rendered.canvas.height * 4);
    assert.equal(rendered.model.visualMode, 'climb');

    // Every drawn text stays inside poster bounds.
    for (const item of rendered.canvas.ctx.texts) {
      assert.ok(item.y >= 0 && item.y <= rendered.height, `drawn text overflowed bounds: ${item.text} at y=${item.y}`);
    }

    // Bezier climb curve and archival frame are drawn.
    assert.ok(rendered.canvas.ctx.ops.some((op) => op.op === 'bezierCurveTo'), 'draws smooth Bezier climb curve');
    assert.ok(rendered.canvas.ctx.ops.some((op) => op.op === 'strokeRect'), 'draws archival inset border frame');

    const drawnTexts = rendered.canvas.ctx.texts.map((item) => item.text);
    const joined = drawnTexts.join('\n');

    // Masthead & colophon
    assert.ok(drawnTexts.includes('BOHRIUM PLAYGROUND'));
    assert.match(joined, /未来产业专项赛/);
    assert.match(joined, /RECORD #185540\s+·\s+2026\.12\.28/);
    assert.match(joined, /碳基硅基各显本领\s+·\s+Open Agentic Science/);
    assert.ok(drawnTexts.includes('play.bohrium.com'));

    // Smart hero score framing: monumental 60.67 with NO "/ 100" when SOTA exists!
    assert.ok(drawnTexts.includes('60.67'));
    assert.doesNotMatch(joined, /\/\s*100\b/, 'must not show humiliating / 100 when SOTA is present');
    assert.match(joined, /逼近公开榜首 · 达成 SOTA 91\.3%/);
    assert.match(joined, /公开 SOTA/);
    assert.match(joined, /66\.43/);
    assert.match(joined, /距榜首仅差/);
    assert.match(joined, /5\.76/);
    assert.match(joined, /冲榜历程/);
    assert.match(joined, /4 轮迭代 · \+3\.91/);
    assert.match(joined, /历史最佳验证分/);
    assert.match(joined, /迭代提分轨迹 · 对标公开 SOTA/);
    assert.match(joined, /SOTA 66\.43/);

    // Official Playground Ag logo tile colors (#1a1a2e tile, #30314a accent bar, #e8c547 gold Ag path)
    assert.ok(rendered.canvas.ctx.fills.includes('#1a1a2e'), 'draws official Ag tile background');
    assert.ok(rendered.canvas.ctx.fills.includes('#30314a'), 'draws official Ag right accent bar');
    assert.ok(rendered.canvas.ctx.fills.includes('#e8c547'), 'draws official gold Ag vector path');
    assert.ok(!drawnTexts.includes('P'), 'replaces placeholder P text with official Ag vector logo');

    // No raw internal backend keys, no privacy disclaimer on artwork, and zero leaked secrets!
    assert.doesNotMatch(joined, /harbor_replay_executed|harbor_reward|harbor_score/i);
    assert.doesNotMatch(joined, /仅含公开得分|脱敏|本地路径|私密日志|Redacted automatically/i);
    assert.doesNotMatch(joined, /C:\\|Users|alice|secret\.py|@|asp_|Bearer|mySecret999/i);
  }
});

test('renderScorecardShareCanvas renders V3 NEW SOTA gold state, single-point SOTA dial, no-SOTA /max fallback, and English colophon with zero CJK leaks', async (t) => {
  const { scorecard, prefs } = await loadShareModules(t, 'zh');

  // 1. NEW SOTA record state (score > sota) -> gold badge & lead delta, no / 100
  const sotaEnv = createMockCanvasEnv();
  const sotaRendered = scorecard.renderScorecardShareCanvas(
    {
      attempt: {
        id: 186104,
        challengeId: 'challenge-40bba745',
        challengeTitleZh: '驾驭燃烧的等离子体，在运行边界内把聚变增益推到最高',
        createdAt: '2026-12-28T06:00:00Z',
        scoringState: { state: 'final', scoreIsFinal: true, displayScore: 74.82, scoreMax: 100 },
      },
      topScore: 72.15,
      scoreHistory: [
        { id: 186001, score: 63.42, date: '12.24' },
        { id: 186104, score: 74.82, date: '12.28' },
      ],
    },
    { theme: 'dark', dpr: 2, documentRef: sotaEnv.documentRef, windowRef: sotaEnv.windowRef },
  );
  const sotaJoined = sotaRendered.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.equal(sotaRendered.model.isNewSota, true);
  assert.match(sotaJoined, /★ 刷新公开 SOTA · 超越原榜首 \+2\.67/);
  assert.match(sotaJoined, /新标杆验证分/);
  assert.match(sotaJoined, /领先优势/);
  assert.match(sotaJoined, /\+2\.67/);
  assert.doesNotMatch(sotaJoined, /\/\s*100\b/);

  // 2. Single-point submission with SOTA -> semi-circular SOTA Frontier Dial (no climb curve)
  const dialEnv = createMockCanvasEnv();
  const dialRendered = scorecard.renderScorecardShareCanvas(
    {
      attempt: {
        id: 185214,
        challengeId: 'reduce-t-count-while-preserving-the-exact-phase-fu-8598d4b7',
        challengeTitleZh: '减少容错量子计算的门开销',
        createdAt: '2026-12-28T06:00:00Z',
        scoringState: { state: 'final', scoreIsFinal: true, displayScore: 68.48, scoreMax: 100 },
      },
      topScore: 74.10,
      scoreHistory: [{ id: 185214, score: 68.48, date: '12.28' }],
      historyComplete: true,
    },
    { theme: 'light', dpr: 2, documentRef: dialEnv.documentRef, windowRef: dialEnv.windowRef },
  );
  assert.equal(dialRendered.model.visualMode, 'gauge');
  assert.equal(dialRendered.width * 3, dialRendered.height * 4);
  assert.ok(dialRendered.canvas.ctx.ops.some((op) => op.op === 'arc'), 'draws semi-circular SOTA dial arcs');
  assert.ok(!dialRendered.canvas.ctx.ops.some((op) => op.op === 'bezierCurveTo'), 'single point does not draw climb curve');
  const dialJoined = dialRendered.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.match(dialJoined, /SOTA 差距仪表盘/);
  assert.match(dialJoined, /92\.4%/);
  assert.match(dialJoined, /公开 SOTA 达成率/);
  assert.match(dialJoined, /▲ SOTA 74\.1/);
  assert.match(dialJoined, /首轮验证出分/);
  assert.doesNotMatch(dialJoined, /\/\s*100\b/);

  // 3. No SOTA present -> shows subtle / scoreMax and preserves tiny fractional precision (0.003 / 0.00425)
  const noSotaEnv = createMockCanvasEnv();
  const noSotaRendered = scorecard.renderScorecardShareCanvas(
    {
      attempt: {
        id: 4096,
        challengeId: 'nano-catalyst',
        challengeTitleZh: '分子筛催化',
        createdAt: '2026-12-26T04:00:00Z',
        scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0.003, scoreMax: 0.00425 },
      },
    },
    { theme: 'dark', dpr: 2, documentRef: noSotaEnv.documentRef, windowRef: noSotaEnv.windowRef },
  );
  const noSotaTexts = noSotaRendered.canvas.ctx.texts.map((item) => item.text);
  assert.ok(noSotaTexts.includes('0.003'), 'preserves tiny fractional score');
  assert.ok(noSotaTexts.includes('/ 0.00425'), 'shows subtle / scoreMax only when SOTA is absent');
  assert.match(noSotaTexts.join('\n'), /已确认最终评测得分/);

  // 4. English locale -> English colophon, zero CJK characters anywhere on canvas
  prefs.setPreference('language', 'en');
  const enEnv = createMockCanvasEnv();
  const enRendered = scorecard.renderScorecardShareCanvas(
    {
      attempt: {
        id: 88,
        challengeId: 'protein-bench',
        challengeTitle: 'Protein Folding Benchmark',
        createdAt: '2026-12-26T08:00:00Z',
        scoringState: { state: 'final', scoreIsFinal: true, displayScore: 98.5, scoreMax: 100 },
      },
      topScore: 98.5,
    },
    { theme: 'dark', dpr: 2, documentRef: enEnv.documentRef, windowRef: enEnv.windowRef },
  );
  assert.equal(enRendered.width, 800);
  assert.equal(enRendered.height, 600);
  const enJoined = enRendered.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.match(enJoined, /★ NEW SOTA RECORD/);
  assert.match(enJoined, /Open Agentic Science\s+·\s+Carbon & Silicon Together/);
  assert.ok(enJoined.includes('play.bohrium.com'));
  assert.doesNotMatch(enJoined, /[\u4e00-\u9fff]/, 'English poster must not leak CJK characters');
});

test('resolveScorecardCompetitionName resolves official competition badges via resolveChallengeSeries when attempt.competitionName is missing', async (t) => {
  const { scorecard, prefs } = await loadShareModules(t, 'zh');
  const env = createMockCanvasEnv();

  // Official Future Industries challenge ID without competitionName on /api/user-submissions
  const futureAttempt = {
    id: 9001,
    challengeId: 'husihan-hsh-qi-0001-66e37f38',
    challengeTitleZh: '量子信息优化测试',
    challengeTitle: 'Quantum Info Optimization',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 88, scoreMax: 100 },
  };
  assert.equal(scorecard.resolveScorecardCompetitionName(futureAttempt), '未来产业专项赛');

  const renderedZh = scorecard.renderScorecardShareCanvas(
    { attempt: futureAttempt },
    { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
  );
  assert.equal(renderedZh.model.competition, '未来产业专项赛');
  assert.ok(renderedZh.canvas.ctx.texts.some((item) => item.text === '未来产业专项赛'));

  // English locale resolves English competition name without CJK leak
  prefs.setPreference('language', 'en');
  assert.equal(scorecard.resolveScorecardCompetitionName(futureAttempt), 'Future Industries Challenge');

  // Live schedule memberships resolve newer challenges not yet in static table
  const liveAttempt = { id: 9002, challengeId: 'brand-new-p6-id', scoringState: { scoreIsFinal: true, displayScore: 70 } };
  const liveMemberships = {
    'future-industries': { periods: [{ slug: '1', challengeIds: ['brand-new-p6-id'] }] },
  };
  assert.equal(scorecard.resolveScorecardCompetitionName(liveAttempt, { liveMemberships }), 'Future Industries Challenge');

  // Unknown challenges do not show a synthetic "Other challenges" badge
  assert.equal(scorecard.resolveScorecardCompetitionName({ id: 9003, challengeId: 'unlisted-custom-id' }), '');
});

test('[B01] buildResultSummaryText strips embedded relative paths and secrets consistently with share images', async (t) => {
  const { scorecard } = await loadShareModules(t, 'en');
  const summary = scorecard.buildResultSummaryText({
    id: 4242,
    challengeId: 'quantum-test',
    challengeTitle: 'Control ../secret/model.py alice@example.com',
    modelTag: 'gpt-test ./local/weights.bin',
    harness: 'runner ../private/run.json',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 81.25, scoreMax: 100 },
  }, 90);
  assert.match(summary, /Model \/ Harness: gpt-test · runner/);
  assert.doesNotMatch(summary, /\.\.\/|\.\/|private|secret|weights\.bin|run\.json|alice@|已隐藏|路径|邮箱/i);
});

test('[B05][R05] renderScorecardShareCanvas reconciles refreshed higher headline score into stale scoreHistory curve and delta', async (t) => {
  const { scorecard } = await loadShareModules(t, 'zh');
  const env = createMockCanvasEnv();

  const refreshedAttempt = {
    id: 185540,
    challengeId: 'husihan-hsh-qi-0001-66e37f38',
    challengeTitleZh: '为量子运算备齐原子',
    createdAt: '2026-12-28T04:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 84.5, scoreMax: 100 },
  };
  // Stale snapshot still holds the pre-refresh score (60.67) for #185540.
  const staleScoreHistory = [
    { id: 185501, label: 'R1', score: 56.5, date: '12.26' },
    { id: 185540, label: 'R2', score: 60.67, date: '12.28' },
  ];

  const rendered = scorecard.renderScorecardShareCanvas(
    {
      attempt: refreshedAttempt,
      topScore: 90,
      scoreHistory: staleScoreHistory,
      historyComplete: true,
    },
    { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
  );

  assert.equal(rendered.model.score, 84.5);
  assert.deepEqual(rendered.model.scoreHistory.map((pt) => [pt.id, pt.score, pt.best]), [
    [185501, 56.5, false],
    [185540, 84.5, true],
  ]);
  assert.equal(rendered.model.improvement, 28);

  const joined = rendered.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.match(joined, /84\.5/);
  assert.match(joined, /2 轮迭代 · \+28/);
  assert.doesNotMatch(joined, /60\.67/, 'stale pre-refresh score must not remain on curve');
});

test('[B06][B07] share poster distinguishes complete, partial, and unknown history completeness in zh and en without false First verified claims', async (t) => {
  const { scorecard, prefs } = await loadShareModules(t, 'zh');
  const singleAttempt = {
    id: 185214,
    challengeId: 'reduce-t-count-while-preserving-the-exact-phase-fu-8598d4b7',
    challengeTitle: 'Fault-Tolerant Gate Reduction',
    challengeTitleZh: '减少容错量子计算的门开销',
    createdAt: '2026-12-28T06:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 68.48, scoreMax: 100 },
  };
  const multiHistory = [
    { id: 185200, label: 'R1', score: 58.48, date: '12.26' },
    { id: 185214, label: 'R2', score: 68.48, date: '12.28' },
  ];

  // 1. Unknown completeness (default when omitted) must NOT falsely claim "首轮验证出分" / "First verified score"
  // or absolute round indices (R1 / rounds).
  for (const [lang, expectedSingle, forbiddenSingle, expectedMulti, forbiddenMulti] of [
    ['zh', /已验证得分/, /首轮验证出分/, /已加载 2 轮迭代 · \+10/, /\bR1\b/],
    ['en', /Verified score/, /First verified score/, /2 loaded · \+10/, /\b(?:R1|rounds)\b/],
  ]) {
    prefs.setPreference('language', lang);
    const env = createMockCanvasEnv();
    const out = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: [{ id: 185214, score: 68.48, date: '12.28' }] },
      { theme: 'light', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );
    const joined = out.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.equal(out.model.historyComplete, false);
    assert.equal(out.model.scoreHistoryPartial, true);
    assert.match(joined, expectedSingle);
    assert.doesNotMatch(joined, forbiddenSingle);
    if (lang === 'en') assert.doesNotMatch(joined, /[\u4e00-\u9fff]/, 'English unknown-history single poster has zero CJK leaks');

    const unknownMultiEnv = createMockCanvasEnv();
    const unknownMultiOut = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: multiHistory },
      { theme: 'dark', dpr: 2, documentRef: unknownMultiEnv.documentRef, windowRef: unknownMultiEnv.windowRef },
    );
    const unknownMultiJoined = unknownMultiOut.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.match(unknownMultiJoined, expectedMulti);
    assert.doesNotMatch(unknownMultiJoined, forbiddenMulti, 'unknown multi-point history must not claim absolute R1 or total rounds');
    if (lang === 'en') assert.doesNotMatch(unknownMultiJoined, /[\u4e00-\u9fff]/, 'English unknown-history multi poster has zero CJK leaks');
  }

  // 2. Explicit partial history (scoreHistoryPartial: true or historyComplete: false) uses accurate wording for single & multi-point.
  for (const [lang, singleExpected, multiExpected, forbidden] of [
    ['zh', /已加载最早得分/, /已加载 2 轮迭代 · \+10/, /首轮验证出分/],
    ['en', /Earliest loaded score/, /2 loaded · \+10/, /First verified score/],
  ]) {
    prefs.setPreference('language', lang);
    const singleEnv = createMockCanvasEnv();
    const singleModalProps = scorecard.buildScorecardShareModalProps({
      attempt: singleAttempt,
      topScore: 74.1,
      scoreHistory: [{ id: 185214, score: 68.48, date: '12.28' }],
      scoreHistoryPartial: true,
    });
    const singleOut = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: [{ id: 185214, score: 68.48, date: '12.28' }], scoreHistoryPartial: true },
      { theme: 'dark', dpr: 2, documentRef: singleEnv.documentRef, windowRef: singleEnv.windowRef },
    );
    const singleJoined = singleOut.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.equal(typeof singleModalProps.renderCanvas, 'function');
    assert.match(singleJoined, singleExpected);
    assert.doesNotMatch(singleJoined, forbidden);
    if (lang === 'en') assert.doesNotMatch(singleJoined, /[\u4e00-\u9fff]/, 'English partial single-point poster has zero CJK leaks');

    const multiEnv = createMockCanvasEnv();
    const multiOut = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: multiHistory, historyComplete: false },
      { theme: 'dark', dpr: 2, documentRef: multiEnv.documentRef, windowRef: multiEnv.windowRef },
    );
    const multiJoined = multiOut.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.match(multiJoined, multiExpected);
    assert.doesNotMatch(multiJoined, /\bR1\b/, 'partial multi-point curve must not fabricate R1 round label');
    assert.match(multiJoined, /12\.26/, 'partial multi-point curve preserves date tick');
    if (lang === 'en') {
      assert.doesNotMatch(multiJoined, /\brounds\b/, 'English partial multi-point poster avoids absolute rounds wording');
      assert.doesNotMatch(multiJoined, /[\u4e00-\u9fff]/, 'English partial multi-point poster has zero CJK leaks');
    }
  }

  // 3. Explicit complete history (scoreHistoryPartial: false / historyComplete: true) retains "首轮验证出分" / "First verified score" and R1..Rn.
  for (const [lang, expectedSingle, expectedMulti] of [
    ['zh', /首轮验证出分/, /2 轮迭代 · \+10/],
    ['en', /First verified score/, /2 rounds · \+10/],
  ]) {
    prefs.setPreference('language', lang);
    const env = createMockCanvasEnv();
    const out = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: [{ id: 185214, score: 68.48, date: '12.28' }], scoreHistoryPartial: false },
      { theme: 'light', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );
    const joined = out.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.equal(out.model.historyComplete, true);
    assert.equal(out.model.scoreHistoryPartial, false);
    assert.match(joined, expectedSingle);
    if (lang === 'en') assert.doesNotMatch(joined, /[\u4e00-\u9fff]/, 'English complete poster has zero CJK leaks');

    const completeMultiEnv = createMockCanvasEnv();
    const completeMultiOut = scorecard.renderScorecardShareCanvas(
      { attempt: singleAttempt, topScore: 74.1, scoreHistory: multiHistory, historyComplete: true },
      { theme: 'dark', dpr: 2, documentRef: completeMultiEnv.documentRef, windowRef: completeMultiEnv.windowRef },
    );
    const completeMultiJoined = completeMultiOut.canvas.ctx.texts.map((item) => item.text).join('\n');
    assert.match(completeMultiJoined, expectedMulti);
    assert.match(completeMultiJoined, /R1 · 12\.26/);
    if (lang === 'en') assert.doesNotMatch(completeMultiJoined, /[\u4e00-\u9fff]/, 'English complete multi poster has zero CJK leaks');
  }
});

test('[dual-share] Round-1 per-submission share truncates future rounds, distinguishes VERIFIED vs BEST VERIFIED eyebrows, and localizes zh eyebrows while keeping en chrome', async (t) => {
  const { scorecard, prefs } = await loadShareModules(t, 'zh');
  const rounds = [
    { id: 183249, challengeId: 'husihan-hsh-qi-0001-66e37f38', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-26T04:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 56.76, scoreMax: 100 } },
    { id: 185520, challengeId: 'husihan-hsh-qi-0001-66e37f38', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-27T04:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 } },
    { id: 185535, challengeId: 'husihan-hsh-qi-0001-66e37f38', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-27T12:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 59.84, scoreMax: 100 } },
    { id: 185540, challengeId: 'husihan-hsh-qi-0001-66e37f38', challengeTitle: 'Quantum Array Delivery', challengeTitleZh: '为量子运算备齐原子', createdAt: '2026-12-28T04:00:00Z', scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.46, scoreMax: 100 } },
  ];

  // 1. Round-1 per-submission share (upToCurrent: true, isChallengeBest: false) -> single-point SOTA gauge,
  //    zero future rounds (no 60.67 / +3.91), and honest non-best eyebrow in both zh and en.
  const r1History = scorecard.buildScoreHistoryFromAttempts(rounds, rounds[0], { partial: false, upToCurrent: true });
  assert.deepEqual(r1History.map((pt) => [pt.id, pt.score]), [[183249, 56.76]]);

  for (const [lang, expectedScoreEyebrow, forbiddenScoreEyebrow, expectedRightEyebrow, expectedTraj] of [
    ['zh', '本次验证得分', '历史最佳验证分', 'SOTA 差距仪表盘', '首轮验证出分'],
    ['en', 'VERIFIED SCORE', 'BEST VERIFIED SCORE', 'SOTA FRONTIER GAUGE', 'First verified score'],
  ]) {
    prefs.setPreference('language', lang);
    const env = createMockCanvasEnv();
    const out = scorecard.renderScorecardShareCanvas(
      {
        attempt: rounds[0],
        topScore: 66.43,
        scoreHistory: r1History,
        scoreHistoryPartial: false,
        isChallengeBest: false,
      },
      { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );
    assert.equal(out.model.visualMode, 'gauge');
    assert.equal(out.model.isChallengeBest, false);
    assert.equal(out.model.improvement, null);
    const texts = out.canvas.ctx.texts.map((item) => item.text);
    const joined = texts.join('\n');
    assert.ok(texts.includes('BOHRIUM PLAYGROUND'), 'keeps brand masthead in English');
    assert.match(joined, /RECORD #183249/);
    assert.ok(texts.includes(expectedScoreEyebrow), `${lang}: renders ${expectedScoreEyebrow}`);
    assert.ok(!texts.includes(forbiddenScoreEyebrow), `${lang}: does not falsely render ${forbiddenScoreEyebrow}`);
    assert.ok(texts.includes(expectedRightEyebrow), `${lang}: renders ${expectedRightEyebrow}`);
    assert.match(joined, new RegExp(expectedTraj));
    assert.doesNotMatch(joined, /60\.67|\+3\.9/, `${lang}: excludes future rounds and future delta`);
    if (lang === 'en') assert.doesNotMatch(joined, /[\u4e00-\u9fff]/, 'en Round-1 poster has zero CJK leaks');
  }

  // 2. Challenge-level best share (rounds[1] = 60.67, full trajectory) -> BEST VERIFIED SCORE / 历史最佳验证分 + 4 rounds.
  const fullHistory = scorecard.buildScoreHistoryFromAttempts(rounds, rounds[1], { partial: false, upToCurrent: false });
  assert.deepEqual(fullHistory.map((pt) => [pt.id, pt.score]), [
    [183249, 56.76],
    [185520, 60.67],
    [185535, 59.84],
    [185540, 60.46],
  ]);
  for (const [lang, expectedScoreEyebrow, expectedRightEyebrow, expectedTraj] of [
    ['zh', '历史最佳验证分', '迭代提分轨迹 · 对标公开 SOTA', '4 轮迭代 · +3.91'],
    ['en', 'BEST VERIFIED SCORE', 'ITERATION TRAJECTORY VS SOTA HORIZON', '4 rounds · +3.91'],
  ]) {
    prefs.setPreference('language', lang);
    const env = createMockCanvasEnv();
    const out = scorecard.renderScorecardShareCanvas(
      {
        attempt: rounds[1],
        topScore: 66.43,
        scoreHistory: fullHistory,
        scoreHistoryPartial: false,
        isChallengeBest: true,
      },
      { theme: 'light', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );
    assert.equal(out.model.visualMode, 'climb');
    assert.equal(out.model.isChallengeBest, true);
    const texts = out.canvas.ctx.texts.map((item) => item.text);
    const joined = texts.join('\n');
    assert.ok(texts.includes(expectedScoreEyebrow), `${lang}: renders ${expectedScoreEyebrow}`);
    assert.ok(texts.includes(expectedRightEyebrow), `${lang}: renders ${expectedRightEyebrow}`);
    assert.ok(joined.includes(expectedTraj), `${lang}: renders ${expectedTraj}`);
    assert.doesNotMatch(joined, /loaded|已加载/, `${lang}: complete history avoids loaded qualifier`);
    if (lang === 'en') assert.doesNotMatch(joined, /[\u4e00-\u9fff]/, 'en challenge-best poster has zero CJK leaks');
  }

  // 3. Verify remaining eyebrow variants (provisional, no-SOTA climb, no-SOTA gauge, specimen) in zh and en.
  const variants = [
    [
      'provisional-specimen',
      { attempt: { id: 1, challengeId: 'c1', challengeTitle: 'Bench', challengeTitleZh: '基准', status: 'evaluating', scoringState: { state: 'provisional', provisionalScore: 42, scoreIsFinal: false } }, scoreHistory: [] },
      ['暂定得分', 'PROVISIONAL SCORE'],
      ['已验证评测快照', 'VERIFIED EVALUATION SPECIMEN'],
    ],
    [
      'no-sota-climb',
      { attempt: rounds[1], scoreHistory: fullHistory, scoreHistoryPartial: false, isChallengeBest: true },
      ['历史最佳验证分', 'BEST VERIFIED SCORE'],
      ['迭代提分轨迹', 'ITERATION SCORE TRAJECTORY'],
    ],
    [
      'no-sota-gauge',
      { attempt: rounds[0], scoreHistory: r1History, scoreHistoryPartial: false, isChallengeBest: false },
      ['本次验证得分', 'VERIFIED SCORE'],
      ['得分基准仪表盘', 'SCORE BENCHMARK GAUGE'],
    ],
  ];
  for (const [name, payload, [zhScore, enScore], [zhRight, enRight]] of variants) {
    for (const [lang, scoreLbl, rightLbl] of [['zh', zhScore, zhRight], ['en', enScore, enRight]]) {
      prefs.setPreference('language', lang);
      const env = createMockCanvasEnv();
      const out = scorecard.renderScorecardShareCanvas(payload, { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef });
      const texts = out.canvas.ctx.texts.map((item) => item.text);
      assert.ok(texts.includes(scoreLbl), `${name} (${lang}): renders ${scoreLbl}`);
      assert.ok(texts.includes(rightLbl), `${name} (${lang}): renders ${rightLbl}`);
      if (lang === 'en') assert.doesNotMatch(texts.join('\n'), /[\u4e00-\u9fff]/, `${name} (en) has zero CJK leaks`);
    }
  }
});

test('[share-lang] resolveScorecardCompetitionName translates stored Chinese competition names in en mode and buildScorecardShareModalProps updates renderKey, summaryText, and canvas on zh->en->zh switch', async (t) => {
  const { scorecard, prefs } = await loadShareModules(t, 'zh');

  // Stored Chinese competition names (e.g. persisted on a task created in zh mode or copied from zh Starfield)
  // must localize dynamically when switching to English, while custom unknown names stay intact.
  const zhStoredAttempt = {
    id: 184203,
    challengeId: 'quantum-neutral-atom-array-joint-control-v4-15b2905b',
    challengeTitle: 'Quantum Array Control',
    challengeTitleZh: '为量子运算备齐原子',
    competitionName: '未来产业专项赛',
    createdAt: '2026-12-27T09:45:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 60.67, scoreMax: 100 },
  };
  assert.equal(scorecard.resolveScorecardCompetitionName(zhStoredAttempt), '未来产业专项赛');
  assert.equal(scorecard.resolveScorecardCompetitionName({ id: 1 }, { competitionName: '科学骑士大师赛 · 北大专区' }), '科学骑士大师赛 · 北大专区');

  prefs.setPreference('language', 'en');
  assert.equal(scorecard.resolveScorecardCompetitionName(zhStoredAttempt), 'Future Industries Challenge');
  assert.equal(scorecard.resolveScorecardCompetitionName(zhStoredAttempt, { competitionName: '未来产业专项赛' }), 'Future Industries Challenge');
  assert.equal(scorecard.resolveScorecardCompetitionName({ id: 1 }, { competitionName: '科学骑士大师赛 · 北大专区' }), 'Science Knights Masters · PKU Zone');
  assert.equal(
    scorecard.resolveScorecardCompetitionName({ id: 2 }, { competitionName: '玻尔AI产品周赛 · 未来产业专项赛' }),
    'Bohrium AI Product Weekly Contest · Future Industries Challenge',
  );
  assert.equal(scorecard.resolveScorecardCompetitionName({ id: 3 }, { competitionName: 'Custom Lab Challenge' }), 'Custom Lab Challenge');

  // buildScorecardShareModalProps folds active language into renderKey and keeps summaryText + getSummaryText + canvas reactive.
  prefs.setPreference('language', 'zh');
  const zhProps = scorecard.buildScorecardShareModalProps({
    attempt: zhStoredAttempt,
    topScore: 66.43,
    competitionName: '未来产业专项赛',
    scoreHistory: [
      { id: 183249, score: 56.76, date: '12.26' },
      { id: 184203, score: 60.67, date: '12.27' },
    ],
    scoreHistoryPartial: false,
    isChallengeBest: true,
    renderKey: 'base-key',
  });
  assert.match(zhProps.renderKey, /\|lang:zh$/);
  assert.match(zhProps.summaryText, /【Bohrium Playground 战绩】/);
  assert.match(zhProps.getSummaryText(), /【Bohrium Playground 战绩】/);

  // Switch live preference to English -> even calling existing props' renderCanvas/getSummaryText reflects English immediately,
  // and newly built props produce a distinct renderKey ending in |lang:en with zero CJK leaks.
  prefs.setPreference('language', 'en');
  assert.match(zhProps.getSummaryText(), /Bohrium Playground result/);
  assert.doesNotMatch(zhProps.getSummaryText(), /[\u4e00-\u9fff]/);

  const enProps = scorecard.buildScorecardShareModalProps({
    attempt: zhStoredAttempt,
    topScore: 66.43,
    competitionName: '未来产业专项赛',
    scoreHistory: [
      { id: 183249, score: 56.76, date: '12.26' },
      { id: 184203, score: 60.67, date: '12.27' },
    ],
    scoreHistoryPartial: false,
    isChallengeBest: true,
    renderKey: 'base-key',
  });
  assert.notEqual(enProps.renderKey, zhProps.renderKey, 'renderKey changes when switching zh -> en');
  assert.match(enProps.renderKey, /\|lang:en$/);
  assert.match(enProps.summaryText, /Bohrium Playground result/);
  assert.doesNotMatch(enProps.summaryText, /[\u4e00-\u9fff]/);

  const enEnv = createMockCanvasEnv();
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: enEnv.documentRef });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: enEnv.windowRef });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else delete globalThis.window;
  });
  const enCanvas = enProps.renderCanvas({ theme: 'light' });
  const enDrawn = enCanvas.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.match(enDrawn, /Future Industries Challenge/);
  assert.match(enDrawn, /BEST VERIFIED SCORE/);
  assert.match(enDrawn, /ITERATION TRAJECTORY VS SOTA HORIZON/);
  assert.doesNotMatch(enDrawn, /[\u4e00-\u9fff]/, 'switched en canvas has zero CJK UI strings even when stored competitionName was Chinese');
});
