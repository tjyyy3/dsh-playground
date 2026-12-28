import { cleanDetail } from '../../../lib/redaction.js';

const THEME_STORAGE_KEY = 'dsh-playground.ui-theme';

export const SHARE_FONT_SANS = '"Noto Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
export const SHARE_FONT_TITLE = '"Space Grotesk", "Noto Sans SC", system-ui, -apple-system, sans-serif';
export const SHARE_FONT_MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, "SF Mono", ui-monospace, monospace';

export const SHARE_PALETTES = Object.freeze({
  light: Object.freeze({
    mode: 'light',
    bg: '#f5f1e8',
    bgAccent: '#ede6d7',
    ink: '#151722',
    inkMuted: 'rgba(21, 23, 34, 0.58)',
    inkFaint: 'rgba(21, 23, 34, 0.30)',
    rule: 'rgba(21, 23, 34, 0.13)',
    ruleStrong: 'rgba(21, 23, 34, 0.26)',
    gold: '#a6790b',
    goldSoft: 'rgba(166, 121, 11, 0.13)',
    emerald: '#0c7c66',
    emeraldSoft: 'rgba(12, 124, 102, 0.11)',
    arcStroke: 'rgba(21, 23, 34, 0.08)',
    panelTint: 'rgba(21, 23, 34, 0.032)',
    chartFillTop: 'rgba(12, 124, 102, 0.18)',
    chartFillTopGold: 'rgba(166, 121, 11, 0.20)',
    chartFillBot: 'rgba(12, 124, 102, 0.01)',
    // Semantic aliases
    surface: '#ede6d7',
    surfaceSubtle: 'rgba(21, 23, 34, 0.04)',
    border: 'rgba(21, 23, 34, 0.13)',
    borderStrong: 'rgba(21, 23, 34, 0.26)',
    text: '#151722',
    muted: 'rgba(21, 23, 34, 0.58)',
    label: 'rgba(21, 23, 34, 0.58)',
    accent: '#a6790b',
    accentSoft: 'rgba(166, 121, 11, 0.13)',
    accentBorder: 'rgba(166, 121, 11, 0.34)',
    accentText: '#f5f1e8',
    green: '#0c7c66',
    greenSoft: 'rgba(12, 124, 102, 0.11)',
    greenBorder: 'rgba(12, 124, 102, 0.32)',
    amber: '#a6790b',
    amberSoft: 'rgba(166, 121, 11, 0.13)',
    amberBorder: 'rgba(166, 121, 11, 0.34)',
    marker: '#151722',
    gridDot: 'rgba(21, 23, 34, 0.055)',
  }),
  dark: Object.freeze({
    mode: 'dark',
    bg: '#0b0d13',
    bgAccent: '#121624',
    ink: '#f4f1ea',
    inkMuted: 'rgba(244, 241, 234, 0.56)',
    inkFaint: 'rgba(244, 241, 234, 0.26)',
    rule: 'rgba(244, 241, 234, 0.12)',
    ruleStrong: 'rgba(244, 241, 234, 0.22)',
    gold: '#e8c547',
    goldSoft: 'rgba(232, 197, 71, 0.16)',
    emerald: '#38d9a9',
    emeraldSoft: 'rgba(56, 217, 169, 0.15)',
    arcStroke: 'rgba(232, 197, 71, 0.10)',
    panelTint: 'rgba(255, 255, 255, 0.028)',
    chartFillTop: 'rgba(56, 217, 169, 0.24)',
    chartFillTopGold: 'rgba(232, 197, 71, 0.25)',
    chartFillBot: 'rgba(56, 217, 169, 0.01)',
    // Semantic aliases
    surface: '#121624',
    surfaceSubtle: 'rgba(255, 255, 255, 0.04)',
    border: 'rgba(244, 241, 234, 0.12)',
    borderStrong: 'rgba(244, 241, 234, 0.22)',
    text: '#f4f1ea',
    muted: 'rgba(244, 241, 234, 0.56)',
    label: 'rgba(244, 241, 234, 0.56)',
    accent: '#e8c547',
    accentSoft: 'rgba(232, 197, 71, 0.16)',
    accentBorder: 'rgba(232, 197, 71, 0.34)',
    accentText: '#0b0d13',
    green: '#38d9a9',
    greenSoft: 'rgba(56, 217, 169, 0.15)',
    greenBorder: 'rgba(56, 217, 169, 0.34)',
    amber: '#e8c547',
    amberSoft: 'rgba(232, 197, 71, 0.16)',
    amberBorder: 'rgba(232, 197, 71, 0.34)',
    marker: '#f4f1ea',
    gridDot: 'rgba(244, 241, 234, 0.055)',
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

// Official Playground Workbench "Ag" icon vector path from root icon.svg (32x32 viewBox).
export const AG_LOGO_PATH_D = 'M16.89062 20.5H10.85156V19.89062Q11.27344 19.85938 11.84375 19.73828Q12.41406 19.61719 12.41406 19.4375Q12.41406 19.375 12.40234 19.29688Q12.39062 19.21875 12.33594 19.08594L11.39062 16.78906H7.5625Q7.429688 17.10938 7.269531 17.53906Q7.109375 17.96875 6.992188 18.30469Q6.84375 18.74219 6.816406 18.9375Q6.789062 19.13281 6.789062 19.21094Q6.789062 19.46094 7.167969 19.63672Q7.546875 19.8125 8.429688 19.89062V20.5H3.882812V19.89062Q4.140625 19.875 4.464844 19.80859Q4.789062 19.74219 4.976562 19.625Q5.296875 19.4375 5.519531 19.16406Q5.742188 18.89062 5.890625 18.51562Q6.796875 16.32031 7.707031 14.11719Q8.617188 11.91406 9.71875 9.257812H11.28125Q12.8125 13.02344 13.67969 15.21094Q14.54688 17.39844 15.15625 18.83594Q15.25781 19.07031 15.41406 19.26172Q15.57031 19.45312 15.85938 19.625Q16.07812 19.75 16.36719 19.8125Q16.65625 19.875 16.89062 19.89062ZM11.07031 16.01562 9.460938 12 7.875 16.01562Z M25.65625 13.625H23.9375Q24.24219 13.96875 24.39453 14.35156Q24.54688 14.73438 24.54688 15.14844Q24.54688 15.6875 24.25781 16.16016Q23.96875 16.63281 23.5 16.92969Q23.02344 17.23438 22.38281 17.40625Q21.74219 17.57812 20.99219 17.57812H19.71875Q19.625 17.64844 19.51172 17.80078Q19.39844 17.95312 19.39844 18.09375Q19.39844 18.4375 19.67188 18.57031Q19.94531 18.70312 20.66406 18.71875Q21.375 18.73438 22.10156 18.77734Q22.82812 18.82031 23.14062 18.82812Q23.59375 18.85156 24.03906 19.01172Q24.48438 19.17188 24.8125 19.42969Q25.17188 19.70312 25.40625 20.12891Q25.64062 20.55469 25.64062 21.10938Q25.64062 21.70312 25.35547 22.22656Q25.07031 22.75 24.48438 23.13281Q23.86719 23.53125 23.00391 23.75Q22.14062 23.96875 20.86719 23.96875Q18.8125 23.96875 17.74219 23.46875Q16.67188 22.96875 16.67188 21.96875Q16.67188 21.35156 17.25 20.95312Q17.82812 20.55469 19.04688 20.51562V20.42188Q18.32812 20.17969 17.92578 19.77734Q17.52344 19.375 17.52344 18.84375Q17.52344 18.51562 17.68359 18.28906Q17.84375 18.0625 18.09375 17.89062Q18.3125 17.74219 18.625 17.63672Q18.9375 17.53125 19.14844 17.46875V17.38281Q18.09375 16.99219 17.59766 16.42969Q17.10156 15.86719 17.10156 15.05469Q17.10156 13.90625 18.16016 13.21875Q19.21875 12.53125 20.84375 12.53125Q21.375 12.53125 21.87109 12.62109Q22.36719 12.71094 22.625 12.78125H25.65625ZM21.99219 15.11719Q21.99219 14.20312 21.70312 13.67188Q21.41406 13.14062 20.8125 13.14062Q20.50781 13.14062 20.28125 13.28516Q20.05469 13.42969 19.91406 13.70312Q19.78125 13.96875 19.73438 14.32422Q19.6875 14.67969 19.6875 15.05469Q19.6875 15.90625 19.98438 16.45312Q20.28125 17 20.82812 17Q21.39062 17 21.69141 16.50781Q21.99219 16.01562 21.99219 15.11719ZM23.30469 21.67969Q23.30469 21.41406 23.15625 21.15234Q23.00781 20.89062 22.49219 20.72656Q22.21094 20.67969 21.56641 20.66406Q20.92188 20.64844 19.79688 20.64844Q19.52344 20.88281 19.33984 21.20312Q19.15625 21.52344 19.15625 21.97656Q19.15625 22.17188 19.26562 22.40625Q19.375 22.64062 19.60938 22.84375Q19.88281 23.07031 20.21875 23.19922Q20.55469 23.32812 21.23438 23.32812Q22.24219 23.32812 22.77344 22.9375Q23.30469 22.54688 23.30469 21.67969Z';

let cachedAgPath2D = null;

function traceSvgPathToCtx(ctx, pathData) {
  const tokens = pathData.match(/[MLHVQZ]|-?(?:\d+\.?\d*|\.\d+)/gi) || [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  ctx.beginPath();
  while (i < tokens.length) {
    if (/^[MLHVQZ]$/i.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        ctx.closePath();
        continue;
      }
    }
    if (cmd === 'M') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.moveTo(cx, cy);
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'H') {
      cx = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'V') {
      cy = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'Q') {
      const cpx = Number(tokens[i++]);
      const cpy = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.quadraticCurveTo(cpx, cpy, cx, cy);
    } else {
      i += 1;
    }
  }
}

export function drawBrandLogoTile(ctx, x, y, size = 20) {
  const scale = size / 32;
  ctx.save();
  ctx.translate?.(x, y);
  ctx.scale?.(scale, scale);

  // Rounded 32x32 tile (rx=6) with official #1a1a2e base & #30314a right accent bar.
  roundRect(ctx, 0, 0, 32, 32, 6);
  ctx.fillStyle = '#1a1a2e';
  ctx.fill();
  ctx.clip?.();
  ctx.fillStyle = '#30314a';
  ctx.fillRect(26.5, 0, 5.5, 32);

  // Official gold #e8c547 serif "Ag" vector emblem.
  ctx.fillStyle = '#e8c547';
  if (typeof globalThis.Path2D === 'function') {
    if (!cachedAgPath2D) cachedAgPath2D = new globalThis.Path2D(AG_LOGO_PATH_D);
    ctx.fill(cachedAgPath2D);
  } else {
    traceSvgPathToCtx(ctx, AG_LOGO_PATH_D);
    ctx.fill();
  }
  ctx.restore();
}

export function drawCelestialBackdrop(ctx, width, height, palette, focusX = width * 0.74, focusY = height * 0.56) {
  // Subtle observatory radial depth (with solid fallback for minimal mocks).
  if (typeof ctx.createRadialGradient === 'function') {
    const bg = ctx.createRadialGradient(focusX, focusY, 20, focusX, focusY, width * 0.85);
    bg.addColorStop(0, palette.bgAccent || palette.bg);
    bg.addColorStop(1, palette.bg);
    ctx.fillStyle = bg;
  } else {
    ctx.fillStyle = palette.bg;
  }
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  // Precision observatory coordinate arcs (hairline geometry)
  ctx.strokeStyle = palette.arcStroke || palette.rule;
  ctx.lineWidth = 1;
  [160, 290, 440, 610].forEach((radius, idx) => {
    ctx.beginPath();
    ctx.setLineDash?.(idx === 1 ? [3, 6] : []);
    ctx.arc?.(focusX, focusY, radius, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.setLineDash?.([]);

  // Subtle focus crosshairs
  ctx.beginPath();
  ctx.moveTo(focusX - 660, focusY);
  ctx.lineTo(focusX + 660, focusY);
  ctx.moveTo(focusX, focusY - 520);
  ctx.lineTo(focusX, focusY + 520);
  ctx.stroke();

  // Archival inset border frame (24px inset)
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  if (typeof ctx.strokeRect === 'function') {
    ctx.strokeRect(24, 24, width - 48, height - 48);
  } else {
    ctx.beginPath();
    ctx.moveTo(24, 24);
    ctx.lineTo(width - 24, 24);
    ctx.lineTo(width - 24, height - 24);
    ctx.lineTo(24, height - 24);
    ctx.closePath();
    ctx.stroke();
  }

  // Brass-gold corner registration ticks (scientific plate craft)
  const corners = [[24, 24], [width - 24, 24], [24, height - 24], [width - 24, height - 24]];
  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 1.25;
  for (const [cx, cy] of corners) {
    const dx = cx < width / 2 ? 10 : -10;
    const dy = cy < height / 2 ? 10 : -10;
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx, cy);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawTopMasthead(ctx, width, palette, leftSubtitle = '', rightMeta = '', { pad = 52 } = {}) {
  drawBrandLogoTile(ctx, pad, 46, 30);

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 12px ${SHARE_FONT_MONO}`;
  const safeRight = sanitizeShareText(rightMeta, { maxChars: 64 });
  const rightW = safeRight ? measureTextWidth(ctx, safeRight) : 0;
  if (safeRight) ctx.fillText(safeRight, width - pad, 62);

  ctx.textAlign = 'left';
  ctx.fillStyle = palette.ink;
  ctx.font = `700 13px ${SHARE_FONT_MONO}`;
  ctx.fillText('BOHRIUM PLAYGROUND', pad + 40, 56);

  const safeLeft = sanitizeShareText(leftSubtitle, { maxChars: 80 });
  const maxLeftW = Math.max(80, width - pad * 2 - 40 - rightW - 20);
  if (safeLeft) {
    ctx.fillStyle = palette.inkMuted;
    ctx.font = `500 11px ${SHARE_FONT_SANS}`;
    const [subLine] = wrapLines(ctx, safeLeft, maxLeftW, { maxLines: 1 });
    if (subLine) ctx.fillText(subLine, pad + 40, 72);
  }

  // Crisp hairline divider
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, 92);
  ctx.lineTo(width - pad, 92);
  ctx.stroke();
  ctx.restore();
}

export function drawBottomColophon(ctx, width, height, palette, leftTag = '', rightTag = 'play.bohrium.com', { pad = 52 } = {}) {
  const y = height - 62;
  ctx.save();
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, y - 16);
  ctx.lineTo(width - pad, y - 16);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 12px ${SHARE_FONT_SANS}`;
  if (leftTag) ctx.fillText(leftTag, pad, y + 8);

  ctx.textAlign = 'right';
  ctx.fillStyle = palette.gold;
  ctx.font = `600 13px ${SHARE_FONT_MONO}`;
  if (rightTag) ctx.fillText(rightTag, width - pad, y + 8);
  ctx.restore();
}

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

  // Right-aligned restrained brand badge: official Playground Ag logo tile + Powered by Playground Workbench · DSH
  ctx.font = `500 11.5px ${SHARE_FONT_SANS}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  const brandTextWidth = measureTextWidth(ctx, BRAND_FOOTER_TEXT);
  const badgeSize = 20;
  const badgeGap = 8;
  const rightX = width - paddingX;
  const badgeX = rightX - brandTextWidth - badgeGap - badgeSize;
  const badgeY = centerY - badgeSize / 2;

  drawBrandLogoTile(ctx, badgeX, badgeY, badgeSize);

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

export async function copyCanvasAsPng(canvas, { navigatorRef = globalThis.navigator, ClipboardItemCtor = globalThis.ClipboardItem, preencodedBlob } = {}) {
  if (typeof navigatorRef?.clipboard?.write !== 'function' || typeof ClipboardItemCtor !== 'function') {
    return { ok: false, reason: 'clipboard_unsupported' };
  }
  const hasPreencoded = preencodedBlob && typeof preencodedBlob === 'object';
  if (!hasPreencoded && (!canvas || typeof canvas.toBlob !== 'function')) {
    return { ok: false, reason: 'encode_failed' };
  }

  if (hasPreencoded) {
    try {
      const item = new ClipboardItemCtor({ 'image/png': preencodedBlob });
      await navigatorRef.clipboard.write([item]);
      return { ok: true };
    } catch (error) {
      const reason = error?.name === 'NotAllowedError' ? 'clipboard_denied' : 'clipboard_failed';
      return { ok: false, reason, error };
    }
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
    preencodedBlob,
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

  if (preencodedBlob && typeof preencodedBlob === 'object' && typeof urlRef?.createObjectURL === 'function') {
    return downloadBlob(preencodedBlob);
  }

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
