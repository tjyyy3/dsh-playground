import { cleanDetail } from '../../../lib/redaction.js';

const THEME_STORAGE_KEY = 'dsh-playground.ui-theme';

export const SHARE_FONT_SANS = '"Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
export const SHARE_FONT_TITLE = '"Space Grotesk", "Noto Sans SC", system-ui, -apple-system, sans-serif';
export const SHARE_FONT_MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, "SF Mono", ui-monospace, monospace';

export const SHARE_PALETTES = Object.freeze({
  light: Object.freeze({
    mode: 'light',
    bg: '#f7f5f0',
    surface: '#ffffff',
    surfaceSubtle: '#f0ede5',
    border: '#e4ded2',
    borderStrong: '#d2c9b8',
    text: '#171c26',
    muted: '#4d586b',
    label: '#6a7487',
    accent: '#5034dc',
    accentSoft: 'rgba(80, 52, 220, 0.10)',
    accentBorder: 'rgba(80, 52, 220, 0.24)',
    accentText: '#ffffff',
    green: '#15803d',
    greenSoft: 'rgba(21, 128, 61, 0.10)',
    greenBorder: 'rgba(21, 128, 61, 0.28)',
    amber: '#b45309',
    amberSoft: 'rgba(180, 83, 9, 0.11)',
    amberBorder: 'rgba(180, 83, 9, 0.28)',
    marker: '#171c26',
    gridDot: 'rgba(23, 28, 38, 0.055)',
  }),
  dark: Object.freeze({
    mode: 'dark',
    bg: '#0c0f18',
    surface: '#161c2c',
    surfaceSubtle: '#1f273c',
    border: '#28324c',
    borderStrong: '#39476b',
    text: '#eef2f8',
    muted: '#a4b0c7',
    label: '#7f8ca8',
    accent: '#c6f24e',
    accentSoft: 'rgba(198, 242, 78, 0.13)',
    accentBorder: 'rgba(198, 242, 78, 0.30)',
    accentText: '#0c0f18',
    green: '#4ade80',
    greenSoft: 'rgba(74, 222, 128, 0.13)',
    greenBorder: 'rgba(74, 222, 128, 0.30)',
    amber: '#fbbf24',
    amberSoft: 'rgba(251, 191, 36, 0.14)',
    amberBorder: 'rgba(251, 191, 36, 0.32)',
    marker: '#eef2f8',
    gridDot: 'rgba(238, 242, 248, 0.055)',
  }),
});

function readThemeHint(node) {
  if (!node || typeof node !== 'object') return null;
  const attr = node.getAttribute?.('data-theme') ?? node.dataset?.theme ?? node.getAttribute?.('data-color-scheme');
  if (attr === 'dark' || attr === 'light') return attr;
  const hasDsDarkAttr = typeof node.hasAttribute === 'function'
    ? node.hasAttribute('data-ds-dark-theme')
    : (node.getAttribute?.('data-ds-dark-theme') != null || node.dataset?.dsDarkTheme !== undefined);
  if (hasDsDarkAttr) return 'dark';
  const classes = typeof node.className === 'string'
    ? node.className.split(/\s+/)
    : node.classList ? Array.from(node.classList) : [];
  if (classes.some((c) => c === 'dark' || c === 'pg-theme-dark' || c === 'theme-dark')) return 'dark';
  if (classes.some((c) => c === 'light' || c === 'pg-theme-light' || c === 'theme-light')) return 'light';
  const styleScheme = node.style?.colorScheme;
  if (styleScheme === 'dark' || styleScheme === 'light') return styleScheme;
  return null;
}

export function resolveShareTheme(explicitTheme, { documentRef = globalThis.document, windowRef = globalThis.window } = {}) {
  if (explicitTheme === 'light' || explicitTheme === 'dark') return explicitTheme;
  try {
    const saved = windowRef?.localStorage?.getItem?.(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}

  const root = documentRef?.documentElement;
  const rootHint = readThemeHint(root) ?? readThemeHint(documentRef?.body);
  if (rootHint) return rootHint;

  try {
    const computedScheme = root && typeof windowRef?.getComputedStyle === 'function'
      ? windowRef.getComputedStyle(root)?.colorScheme
      : '';
    if (computedScheme === 'dark' || computedScheme === 'light') return computedScheme;
  } catch {}

  try {
    if (typeof windowRef?.matchMedia === 'function' && windowRef.matchMedia('(prefers-color-scheme: dark)')?.matches) {
      return 'dark';
    }
  } catch {}

  return 'light';
}

export function getSharePalette(theme, env) {
  return SHARE_PALETTES[resolveShareTheme(theme, env)];
}

export function stripMarkdownSyntax(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/^[ \t]{0,3}\[[^\]\r\n]+\]:[^\r\n]*$/gm, '')
    .replace(/!?\[([^\]\r\n]*)\](?:\((?:[^\s()]|\([^\s()]*\))*(?:[ \t]+["'][^"'\r\n]*["'])?\)?|\[[^\]\r\n]*\])/g, '$1')
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
    .replace(/^[ \t]{0,3}(?:#{1,6}(?:[ \t]+|$)|[-+*][ \t]+|\d+[.)][ \t]+)/gm, '')
    .replace(/[ \t]+#{1,6}[ \t]*$/gm, '')
    .replace(/^[ \t]{0,3}(?:=+|-+)[ \t]*$/gm, '')
    .replace(/`+|\*+|~{2,}/g, '')
    .replace(/(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '')
    .trim();
}

// Strict privacy redaction for public social share images.
// Strips local paths (including spaced segments, forward-slash UNC, and Windows device paths),
// emails, tokens, multi-word credentials, scheme/scheme-less URL queries, and control characters
// before any text is drawn to canvas.
const PATH_SEG = '[^\\s\'"`<>|*?:,;)\\]}，。；：、）\\\\/]';
const NO_FILE_EXT_BEFORE_SPACE = '(?<![A-Za-z0-9]\\.[A-Za-z0-9]{1,6})';
const DIR_SEG_WIN = `(?:${PATH_SEG}+(?:${NO_FILE_EXT_BEFORE_SPACE} +${PATH_SEG}+)*(?=[\\\\/])[\\\\/])`;
const DIR_SEG_POSIX = `(?:${PATH_SEG}+(?:${NO_FILE_EXT_BEFORE_SPACE} +${PATH_SEG}+)*(?=\\/)\\/)`;

const QUOTED_WIN_PATH = /(["'`])(?:\\\\[.?][\\/]|[A-Za-z]:[\\/]|\\\\)[^"'`]*\1/g;
const QUOTED_POSIX_PATH = /(["'`])(?:~\/|\/(?:Users|home|root|var|tmp|etc|opt|mnt|Volumes|private|workspace|workspaces|srv|proc|sys|dev|usr|Library|Applications)\/|\/\/[^/\s"'`]+\/)[^"'`]*\1/gi;
const WINDOWS_ABS_PATH = new RegExp(
  `(?:\\\\\\\\[.?][\\\\/](?:[A-Za-z]:[\\\\/]|UNC[\\\\/])?|\\b[A-Za-z]:[\\\\/]|\\\\\\\\${PATH_SEG}+[\\\\/])${DIR_SEG_WIN}*${PATH_SEG}*`,
  'g',
);
const FORWARD_UNC_PATH = new RegExp(
  `(?<![A-Za-z0-9:/\\\\])\\/\\/${PATH_SEG}+\\/${DIR_SEG_POSIX}*${PATH_SEG}*`,
  'g',
);
const POSIX_HOME_OR_SYSTEM_PATH = new RegExp(
  `(^|[\\s'"\`(=,[{:：（])(?:~\\/|\\/(?:Users|home|root|var|tmp|etc|opt|mnt|Volumes|private|workspace|workspaces|srv|proc|sys|dev|usr|Library|Applications)\\/)${DIR_SEG_POSIX}*${PATH_SEG}*`,
  'gi',
);
const POSIX_MULTI_SEGMENT_PATH = new RegExp(
  `(^|[\\s'"\`(=,[{:：（])(\\/${DIR_SEG_POSIX}+${PATH_SEG}*)`,
  'g',
);
const RELATIVE_LOCAL_PATH = new RegExp(
  `(^|[\\s'"\`(=,[{:：（])(\\.{1,2}[\\\\/]${DIR_SEG_WIN}*${PATH_SEG}+)`,
  'g',
);
const FILE_URL = /\bfile:\/\/[^\s'"`<>]*/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const TOKEN_PREFIX_RE = /(?<![A-Za-z0-9])(?:asp_[\w-]+|sk-[A-Za-z0-9_-]{8,}|[sr]k_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|(?:AKIA|ASIA)[A-Z0-9]{12,}(?![A-Za-z0-9])|xox[abpr]-[A-Za-z0-9-]{8,}|glpat-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|hf_[A-Za-z0-9]{16,}|eyJ[\w-]{4,}\.[\w-]{4,}(?:\.[\w-]*)?)/gi;
const BEARER_RE = /\b(?:bearer|token|apikey|api-key)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SECRET_KV_KEY = '(?:' + [
  '(?:proxy-)?authorization',
  '(?:set-)?cookie',
  '[\\w-]*(?:password|passwd|pwd|passphrase)',
  '(?:[\\w-]*[_-])?pass',
  '[\\w-]*(?:secret|credential)s?(?:[_-]?id)?',
  '[\\w-]*(?:api|access|private|secret|auth|signing|encryption|master|client|app|subscription|session|webhook|hmac)[_-]?keys?(?:[_-]?id)?',
  '[\\w-]*(?:access|refresh|auth|id|session|csrf|xsrf|api|bearer|oauth|jwt|security)[_-]?token(?:[_-]?id)?',
  'token(?:[_-]?id)?',
  'x-[\\w-]*(?:token|key|secret|signature|auth)[\\w-]*',
].join('|') + ')';
const AUTH_KV_RE = new RegExp(
  `(?<![\\w-])(?:${SECRET_KV_KEY})\\s*[:=]\\s*(?:"[^"\\r\\n]*(?:"|$)|'[^'\\r\\n]*(?:'|$)|[^\\r\\n,;&)\\]}，。；：、）]*)`,
  'gi',
);
const URL_QUERY_FRAGMENT_RE = /\b((?:https?|wss?|ftp):\/\/)(?:[^\s/?#@'"]+@)?([^\s?#'"<>]*)(?:[?#][^\s'"<>]*)?/gi;
const SCHEMELESS_URL_QUERY_RE = /\b([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?::\d+)?(?:\/[^\s?#'"<>]*)?)[?#][^\s'"`<>)]+/g;
const QUERY_PARAM_RE = /\?[A-Za-z0-9_.-]+=[^\s'"`<>)]*/g;
const CONTROL_AND_BIDI_RE = /(?:\u001b\[[0-9;?]*[A-Za-z]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff])/g;
const REDACTED_KV_STUB_RE = /(?<![\w-])[\w-]+\s*[:=]\s*["']?<已隐藏>["']?/g;
const REDACTION_PLACEHOLDER_RE = /<(?:已隐藏|邮箱|路径)>/g;

export function sanitizeShareText(value, { maxChars = 160 } = {}) {
  if (typeof value !== 'string') return '';
  let text = value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/-----BEGIN [A-Z0-9 ]{0,40}?PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}?PRIVATE KEY-----|$)/g, ' ')
    .replace(URL_QUERY_FRAGMENT_RE, '$1$2')
    .replace(SCHEMELESS_URL_QUERY_RE, '$1')
    .replace(QUERY_PARAM_RE, '')
    .replace(FILE_URL, ' ')
    .replace(QUOTED_WIN_PATH, ' ')
    .replace(QUOTED_POSIX_PATH, ' ')
    .replace(WINDOWS_ABS_PATH, ' ')
    .replace(FORWARD_UNC_PATH, ' ')
    .replace(POSIX_HOME_OR_SYSTEM_PATH, '$1')
    .replace(POSIX_MULTI_SEGMENT_PATH, '$1')
    .replace(RELATIVE_LOCAL_PATH, '$1')
    .replace(AUTH_KV_RE, ' ')
    .replace(BEARER_RE, ' ')
    .replace(TOKEN_PREFIX_RE, ' ')
    .replace(EMAIL_RE, ' ')
    .replace(/\n/g, ' ');

  // Defense-in-depth pass through shared redaction rules, then strip internal markers
  // so public posters never show raw redaction tokens or leak Chinese markers in English mode.
  text = cleanDetail(text, { maxChars: Math.max(maxChars, 200) })
    .replace(REDACTED_KV_STUB_RE, ' ')
    .replace(REDACTION_PLACEHOLDER_RE, ' ')
    .replace(/\b(?:Bearer|Basic|Token)\s*(?=$|[\s,.;:)\]])/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const chars = Array.from(text);
  return chars.length > maxChars ? `${chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd()}…` : text;
}

export function createHiDpiCanvas(width, height, dpr = 2, documentRef = globalThis.document) {
  if (!documentRef || typeof documentRef.createElement !== 'function') {
    throw new Error('Canvas document is unavailable');
  }
  const safeW = Math.max(1, Math.round(Number(width) || 1));
  const safeH = Math.max(1, Math.round(Number(height) || 1));
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 2;
  const canvas = documentRef.createElement('canvas');
  canvas.width = Math.round(safeW * safeDpr);
  canvas.height = Math.round(safeH * safeDpr);
  if (canvas.style) {
    canvas.style.width = `${safeW}px`;
    canvas.style.height = `${safeH}px`;
  }
  const ctx = canvas.getContext?.('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable');
  if (typeof ctx.setTransform === 'function') {
    ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  } else if (typeof ctx.scale === 'function') {
    ctx.scale(safeDpr, safeDpr);
  }
  return { canvas, ctx, width: safeW, height: safeH, dpr: safeDpr };
}

export function roundRect(ctx, x, y, width, height, radius = 0) {
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  const maxR = Math.min(w / 2, h / 2);
  const r = typeof radius === 'number'
    ? { tl: radius, tr: radius, br: radius, bl: radius }
    : { tl: radius?.tl ?? 0, tr: radius?.tr ?? 0, br: radius?.br ?? 0, bl: radius?.bl ?? 0 };
  const tl = Math.max(0, Math.min(r.tl, maxR));
  const tr = Math.max(0, Math.min(r.tr, maxR));
  const br = Math.max(0, Math.min(r.br, maxR));
  const bl = Math.max(0, Math.min(r.bl, maxR));

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

const CJK_CHAR_RE = /[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef\u3000-\u303f]/;

export function measureTextWidth(ctx, text) {
  if (!text) return 0;
  if (typeof ctx?.measureText === 'function') {
    const measured = ctx.measureText(text)?.width;
    if (Number.isFinite(measured)) return measured;
  }
  let width = 0;
  for (const ch of Array.from(String(text))) {
    width += CJK_CHAR_RE.test(ch) ? 13 : 7.5;
  }
  return width;
}

function tokenizeForWrap(text) {
  const tokens = [];
  let buffer = '';
  for (const ch of Array.from(text)) {
    if (/\s/.test(ch)) {
      if (buffer) {
        tokens.push(buffer);
        buffer = '';
      }
      if (tokens[tokens.length - 1] !== ' ') tokens.push(' ');
    } else if (CJK_CHAR_RE.test(ch)) {
      if (buffer) {
        tokens.push(buffer);
        buffer = '';
      }
      tokens.push(ch);
    } else {
      buffer += ch;
    }
  }
  if (buffer) tokens.push(buffer);
  return tokens;
}

function truncateLine(ctx, line, maxWidth, ellipsis) {
  const trimmed = line.trimEnd();
  if (measureTextWidth(ctx, trimmed + ellipsis) <= maxWidth) return trimmed + ellipsis;
  const chars = Array.from(trimmed);
  while (chars.length > 0 && measureTextWidth(ctx, chars.join('').trimEnd() + ellipsis) > maxWidth) {
    chars.pop();
  }
  return chars.join('').trimEnd() + ellipsis;
}

export function wrapLines(ctx, text, maxWidth, { maxLines = Infinity, ellipsis = '…' } = {}) {
  const input = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!input || maxLines <= 0) return [];
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return [input];

  const tokens = tokenizeForWrap(input);
  const lines = [];
  let current = '';
  let overflowed = false;

  const pushCurrent = () => {
    if (current.trimEnd()) lines.push(current.trimEnd());
    current = '';
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === ' ' && !current) continue;
    const candidate = current + token;
    if (measureTextWidth(ctx, candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      pushCurrent();
      if (lines.length >= maxLines) {
        overflowed = true;
        break;
      }
      if (token === ' ') continue;
    }
    if (measureTextWidth(ctx, token) <= maxWidth) {
      current = token;
      continue;
    }
    // Single unbroken token wider than maxWidth: break by character.
    const chars = Array.from(token);
    for (let c = 0; c < chars.length; c += 1) {
      const ch = chars[c];
      if (current && measureTextWidth(ctx, current + ch) > maxWidth) {
        pushCurrent();
        if (lines.length >= maxLines) {
          overflowed = true;
          break;
        }
      }
      current += ch;
    }
    if (overflowed) break;
  }

  if (!overflowed && current.trimEnd()) {
    if (lines.length < maxLines) {
      lines.push(current.trimEnd());
    } else {
      overflowed = true;
    }
  }

  if (overflowed && lines.length > 0) {
    lines[lines.length - 1] = truncateLine(ctx, lines[lines.length - 1], maxWidth, ellipsis);
  }
  return lines.slice(0, maxLines);
}

export const BRAND_FOOTER_TEXT = 'Powered by Playground Workbench · DSH';

export function drawBrandFooter(ctx, width, height, palette, leftMeta = '', { footerHeight = 48, paddingX = 28 } = {}) {
  const topY = height - footerHeight;
  const centerY = topY + footerHeight / 2;

  ctx.save();
  // Top hairline divider
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(paddingX, topY + 0.5);
  ctx.lineTo(width - paddingX, topY + 0.5);
  ctx.stroke();

  // Right-aligned restrained brand badge: crisp P mark + Powered by Playground Workbench · DSH
  ctx.font = `500 11.5px ${SHARE_FONT_SANS}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  const brandTextWidth = measureTextWidth(ctx, BRAND_FOOTER_TEXT);
  const badgeSize = 18;
  const badgeGap = 7;
  const rightX = width - paddingX;
  const badgeX = rightX - brandTextWidth - badgeGap - badgeSize;
  const badgeY = centerY - badgeSize / 2;

  roundRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 5);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  ctx.font = `700 11.5px ${SHARE_FONT_TITLE}`;
  ctx.fillStyle = palette.accentText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('P', badgeX + badgeSize / 2, centerY + 0.5);

  ctx.font = `500 11.5px ${SHARE_FONT_SANS}`;
  ctx.fillStyle = palette.label;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(BRAND_FOOTER_TEXT, rightX, centerY + 0.5);

  // Left-aligned redacted metadata
  const safeLeft = sanitizeShareText(leftMeta, { maxChars: 120 });
  const maxLeftWidth = Math.max(0, badgeX - paddingX - 16);
  if (safeLeft && maxLeftWidth >= 24) {
    ctx.font = `400 11.5px ${SHARE_FONT_SANS}`;
    ctx.fillStyle = palette.label;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const [line] = wrapLines(ctx, safeLeft, maxLeftWidth, { maxLines: 1 });
    if (line) ctx.fillText(line, paddingX, centerY + 0.5);
  }
  ctx.restore();
}

export function canvasToPngBlob(canvas) {
  if (!canvas || typeof canvas.toBlob !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

export async function copyCanvasAsPng(canvas, { navigatorRef = globalThis.navigator, ClipboardItemCtor = globalThis.ClipboardItem } = {}) {
  if (typeof navigatorRef?.clipboard?.write !== 'function' || typeof ClipboardItemCtor !== 'function') {
    return { ok: false, reason: 'clipboard_unsupported' };
  }
  if (!canvas || typeof canvas.toBlob !== 'function') {
    return { ok: false, reason: 'encode_failed' };
  }

  // Construct ClipboardItem synchronously with a Promise-valued PNG blob inside the user
  // gesture before awaiting clipboard.write so WebKit/Safari preserves user activation.
  const encodeError = Object.assign(new Error('PNG encoding failed'), { code: 'encode_failed' });
  const blobPromise = canvasToPngBlob(canvas).then((blob) => {
    if (!blob) throw encodeError;
    return blob;
  });
  blobPromise.catch(() => {});

  try {
    const item = new ClipboardItemCtor({ 'image/png': blobPromise });
    const writePromise = navigatorRef.clipboard.write([item]);
    await Promise.all([writePromise, blobPromise]);
    return { ok: true };
  } catch (error) {
    if (error === encodeError || error?.code === 'encode_failed') {
      return { ok: false, reason: 'encode_failed', error };
    }
    if (error?.name === 'NotAllowedError') {
      return { ok: false, reason: 'clipboard_denied', error };
    }
    // Graceful fallback for runtimes whose ClipboardItem rejects Promise-valued entries.
    let blob;
    try {
      blob = await blobPromise;
    } catch (encError) {
      return { ok: false, reason: 'encode_failed', error: encError };
    }
    try {
      const fallbackItem = new ClipboardItemCtor({ 'image/png': blob });
      await navigatorRef.clipboard.write([fallbackItem]);
      return { ok: true };
    } catch (fallbackError) {
      const reason = fallbackError?.name === 'NotAllowedError' ? 'clipboard_denied' : 'clipboard_failed';
      return { ok: false, reason, error: fallbackError };
    }
  }
}

export function sanitizeDownloadFilename(filename, fallback = 'playground-share.png') {
  const raw = typeof filename === 'string' ? filename.trim() : '';
  const cleaned = raw
    .replace(/\.png$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return cleaned ? `${cleaned}.png` : fallback;
}

function pngBlobFromDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
  if (typeof Blob !== 'function' || typeof globalThis.atob !== 'function') return null;
  try {
    const binary = globalThis.atob(dataUrl.slice('data:image/png;base64,'.length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  } catch {
    return null;
  }
}

export async function downloadCanvasAsPng(
  canvas,
  filename = 'playground-share.png',
  {
    documentRef = globalThis.document,
    urlRef = globalThis.URL,
    setTimeoutFn = globalThis.setTimeout,
    revokeDelayMs = 1000,
  } = {},
) {
  if (!documentRef || typeof documentRef.createElement !== 'function') {
    return { ok: false, reason: 'download_unavailable' };
  }
  const safeFilename = sanitizeDownloadFilename(filename);

  const triggerDownload = (href) => {
    const link = documentRef.createElement('a');
    link.href = href;
    link.download = safeFilename;
    if ('rel' in link || typeof link === 'object') link.rel = 'noopener';
    if (link.style) link.style.display = 'none';
    const body = documentRef.body;
    body?.appendChild?.(link);
    try {
      link.click?.();
    } finally {
      link.remove?.();
      if (!link.remove && body?.removeChild) {
        try { body.removeChild(link); } catch {}
      }
    }
  };

  const scheduleRevoke = (objectUrl) => {
    if (!objectUrl || typeof urlRef?.revokeObjectURL !== 'function') return;
    if (typeof setTimeoutFn === 'function') {
      const timer = setTimeoutFn(() => {
        try { urlRef.revokeObjectURL(objectUrl); } catch {}
      }, revokeDelayMs);
      timer?.unref?.();
    } else {
      try { urlRef.revokeObjectURL(objectUrl); } catch {}
    }
  };

  const downloadBlob = (blob) => {
    let objectUrl;
    try {
      objectUrl = urlRef.createObjectURL(blob);
      triggerDownload(objectUrl);
      scheduleRevoke(objectUrl);
      return { ok: true, method: 'blob', filename: safeFilename };
    } catch (error) {
      if (objectUrl) {
        try { urlRef.revokeObjectURL?.(objectUrl); } catch {}
      }
      return { ok: false, reason: 'download_failed', error };
    }
  };

  // Synchronous path first so link.click() stays inside the direct user gesture
  // (avoids Safari/WebKit dropping async downloads while still using an ObjectURL).
  if (typeof canvas?.toDataURL === 'function') {
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png')) {
        if (typeof urlRef?.createObjectURL === 'function') {
          const syncBlob = pngBlobFromDataUrl(dataUrl);
          if (syncBlob) return downloadBlob(syncBlob);
        }
        try {
          triggerDownload(dataUrl);
          return { ok: true, method: 'dataurl', filename: safeFilename };
        } catch (error) {
          return { ok: false, reason: 'download_failed', error };
        }
      }
    } catch {
      // Fall through to async toBlob path below if toDataURL fails.
    }
  }

  const blob = await canvasToPngBlob(canvas);
  if (blob && typeof urlRef?.createObjectURL === 'function') {
    return downloadBlob(blob);
  }

  return { ok: false, reason: 'encode_failed' };
}
