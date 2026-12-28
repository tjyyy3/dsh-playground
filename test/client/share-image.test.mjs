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
      beginPath() { ops.push({ op: 'beginPath' }); },
      closePath() { ops.push({ op: 'closePath' }); },
      moveTo(x, y) { ops.push({ op: 'moveTo', x, y }); },
      lineTo(x, y) { ops.push({ op: 'lineTo', x, y }); },
      quadraticCurveTo(cpx, cpy, x, y) { ops.push({ op: 'quadraticCurveTo', cpx, cpy, x, y }); },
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
  assert.equal(share.SHARE_PALETTES.light.bg, '#f7f5f0');
  assert.equal(share.SHARE_PALETTES.light.surface, '#ffffff');
  assert.equal(share.SHARE_PALETTES.light.accent, '#5034dc');
  assert.equal(share.SHARE_PALETTES.light.green, '#15803d');
  assert.equal(share.SHARE_PALETTES.light.amber, '#b45309');

  assert.equal(share.SHARE_PALETTES.dark.bg, '#0c0f18');
  assert.equal(share.SHARE_PALETTES.dark.surface, '#161c2c');
  assert.equal(share.SHARE_PALETTES.dark.accent, '#c6f24e');
  assert.equal(share.SHARE_PALETTES.dark.green, '#4ade80');
  assert.equal(share.SHARE_PALETTES.dark.amber, '#fbbf24');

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

test('renderScorecardShareCanvas enforces exact 4:3 aspect ratio with 2-line title and 6 dimensions, preserves precision, and redacts secrets', async (t) => {
  const { scorecard, share } = await loadShareModules(t, 'zh');

  for (const theme of ['light', 'dark']) {
    const env = createMockCanvasEnv();
    const attempt = {
      id: 4096,
      challengeId: 'nano-catalyst',
      challengeTitleZh: '分子筛催化反应路径多尺度高通量计算与实验验证综合挑战赛 2026 年度总决赛 C:\\Users\\alice\\secret.py alice@example.com asp_tok123 Bearer mySecret999',
      createdAt: '2026-12-26T04:00:00Z',
      scoringState: { state: 'final', scoreIsFinal: true, displayScore: 0.003, scoreMax: 0.00425 },
    };
    const dimensions = [
      ['accuracy', 0.92],
      ['packaging', 0.50], // <65% -> amber
      ['executability', 0.80],
      ['output_coverage', 0.40], // <65% -> amber
      ['result_fidelity', 0.72],
      ['trace_quality', 0.88],
      ['extra_hidden_dim', 0.99], // 7th dimension truncated to top 6
    ];

    const rendered = scorecard.renderScorecardShareCanvas(
      {
        attempt,
        topScore: 0.00425,
        dimensions,
        competitionName: '科学智能大赛 /Users/bob/private',
      },
      { theme, dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );

    // Exact 4:3 poster ratio in both logical and HiDPI canvas pixels.
    assert.equal(rendered.width, 760);
    assert.equal(rendered.height, 570);
    assert.equal(rendered.width * 3, rendered.height * 4);
    assert.equal(rendered.canvas.width, 1520);
    assert.equal(rendered.canvas.height, 1140);
    assert.equal(rendered.canvas.width * 3, rendered.canvas.height * 4);

    // Every drawn text stays inside the poster canvas bounds (no vertical clipping/overflow).
    for (const item of rendered.canvas.ctx.texts) {
      assert.ok(item.y >= 0 && item.y <= rendered.height, `drawn text overflowed bounds: ${item.text} at y=${item.y}`);
    }

    // 4-6 dimensions render in a crisp 2-column grid (2 distinct left x-coordinates for dimension labels).
    const dimScoreYs = rendered.canvas.ctx.texts.filter((item) => ['0.92', '0.5', '0.8', '0.4', '0.72', '0.88'].includes(item.text));
    assert.equal(dimScoreYs.length, 6);
    assert.equal(new Set(dimScoreYs.map((item) => item.x)).size, 2, 'uses 2-column grid for 4-6 dimensions');
    for (const item of dimScoreYs) {
      assert.ok(item.y < rendered.height - 44, `dimension row intruded into footer: ${item.text} at y=${item.y}`);
    }

    const drawnTexts = rendered.canvas.ctx.texts.map((item) => item.text);
    const joined = drawnTexts.join('\n');

    // Tiny fractional score precision preserved
    assert.ok(drawnTexts.includes('0.003'), 'preserves 0.003 without rounding to 0');
    assert.ok(drawnTexts.includes('/ 0.00425'), 'preserves / 0.00425');
    assert.match(joined, /公开榜首 SOTA 0\.00425（达 71%）/);
    assert.match(joined, /#4096 · 最终分/);
    assert.match(joined, /展示前 6 \/ 7 项/);
    assert.ok(drawnTexts.includes(share.BRAND_FOOTER_TEXT), 'draws restrained brand footer');
    assert.match(joined, /2026-12-26 · 仅含公开得分与脱敏维度/);

    // Official Playground Ag logo tile colors (#1a1a2e tile, #30314a accent bar, #e8c547 gold Ag path)
    assert.ok(rendered.canvas.ctx.fills.includes('#1a1a2e'), 'draws official Ag tile background');
    assert.ok(rendered.canvas.ctx.fills.includes('#30314a'), 'draws official Ag right accent bar');
    assert.ok(rendered.canvas.ctx.fills.includes('#e8c547'), 'draws official gold Ag vector path');
    assert.ok(!drawnTexts.includes('P'), 'replaces placeholder P text with official Ag vector logo');

    // Palette check: background, surface, accent, and amber low-dimension highlight all used
    const palette = share.SHARE_PALETTES[theme];
    assert.ok(rendered.canvas.ctx.fills.includes(palette.bg));
    assert.ok(rendered.canvas.ctx.fills.includes(palette.surface));
    assert.ok(rendered.canvas.ctx.fills.includes(palette.accent));
    assert.ok(rendered.canvas.ctx.fills.includes(palette.amber), 'highlights low (<65%) dimension bars in amber');

    // Privacy check: zero leaked paths, emails, tokens
    assert.doesNotMatch(joined, /C:\\|Users|alice|bob|secret\.py|@|asp_|Bearer|mySecret999|extra_hidden_dim/i);
  }
});

test('renderScorecardShareCanvas handles matched SOTA, 0-3 dimensions, exact 4:3 ratio, and English locale without CJK leaks', async (t) => {
  const { scorecard, share } = await loadShareModules(t, 'en');
  const env = createMockCanvasEnv();
  const attempt = {
    id: 88,
    challengeId: 'protein-bench',
    challengeTitle: 'Protein Folding Benchmark',
    createdAt: '2026-12-26T08:00:00Z',
    scoringState: { state: 'final', scoreIsFinal: true, displayScore: 98.5, scoreMax: 100 },
  };

  for (const count of [0, 1, 3, 4]) {
    const dims = Array.from({ length: count }, (_, idx) => [`dim_${idx + 1}`, 0.8]);
    const r = scorecard.renderScorecardShareCanvas(
      { attempt, topScore: 98.5, dimensions: dims },
      { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
    );
    assert.equal(r.width * 3, r.height * 4, `ratio violated for ${count} dimensions`);
    assert.equal(r.canvas.width * 3, r.canvas.height * 4);
  }

  const rendered = scorecard.renderScorecardShareCanvas(
    { attempt, topScore: 98.5, dimensions: [] },
    { theme: 'dark', dpr: 2, documentRef: env.documentRef, windowRef: env.windowRef },
  );

  assert.equal(rendered.width, 760);
  assert.equal(rendered.height, 570);
  assert.equal(rendered.width * 3, rendered.height * 4);
  const joined = rendered.canvas.ctx.texts.map((item) => item.text).join('\n');
  assert.match(joined, /Matched public SOTA/);
  assert.match(joined, /#88 · Final/);
  assert.match(joined, /Public score & redacted metrics/);
  assert.match(joined, /No public dimension breakdown was returned/);
  assert.ok(joined.includes(share.BRAND_FOOTER_TEXT));
  assert.ok(rendered.canvas.ctx.fills.includes(share.SHARE_PALETTES.dark.green), 'uses green accent for matched SOTA');
  assert.doesNotMatch(joined, /[\u4e00-\u9fff]/, 'English poster must not leak CJK characters');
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
