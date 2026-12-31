import * as React from 'react';
import { useDrawerFocus } from './drawer.js';
import { getPreference, msg, usePluginLanguage } from './preferences.js';
import { h } from './react.js';
import { useRequestScope } from './request-scope.js';
import { canvasToPngBlob, copyCanvasAsPng, downloadCanvasAsPng, resolveShareTheme } from './share-image.js';

export const shareModalCss = `
  .pg-share-backdrop {
    position:fixed; inset:0; z-index:1000; display:grid; place-items:center; padding:20px;
    background:light-dark(rgb(15 23 42 / .48),rgb(2 6 14 / .72));
    backdrop-filter:blur(4px);
  }
  .pg-share-modal {
    box-sizing:border-box; display:flex; flex-direction:column; width:min(700px,calc(100dvw - 32px));
    max-height:calc(100dvh - 40px); border:1px solid var(--pg-line-strong); border-radius:var(--pg-r14,14px);
    background:var(--pg-panel); color:var(--pg-text); box-shadow:0 32px 84px rgb(0 0 0 / .45);
    overflow:hidden; font-family:var(--pg-font-body);
  }
  .pg-share-modal * { box-sizing:border-box; }
  .pg-share-modal-head {
    display:flex; align-items:center; justify-content:space-between; gap:12px;
    padding:14px 18px; border-bottom:1px solid var(--pg-line);
  }
  .pg-share-modal-heading { min-width:0; display:flex; flex-direction:column; gap:2px; }
  .pg-share-modal-heading h2 { margin:0; font-size:16px; font-weight:600; line-height:1.35; font-family:var(--pg-font-title); }
  .pg-share-modal-heading h2:focus { outline:none; }
  .pg-share-modal-sub { margin:0; font-size:12px; color:var(--pg-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-share-modal-controls { display:flex; align-items:center; gap:8px; flex:none; }
  .pg-share-theme-seg {
    display:inline-flex; align-items:center; gap:2px; padding:2px;
    border:1px solid var(--pg-control-line); border-radius:8px; background:var(--pg-inset);
  }
  .pg-share-theme-btn {
    padding:3px 10px; border:0; border-radius:6px; background:transparent; color:var(--pg-muted);
    font:500 11.5px var(--pg-font-body); cursor:pointer; white-space:nowrap;
  }
  .pg-share-theme-btn:hover { color:var(--pg-text); background:var(--pg-hover); }
  .pg-share-theme-btn[aria-pressed=true] {
    background:var(--pg-panel); color:var(--pg-accent); font-weight:600;
    box-shadow:0 1px 2px light-dark(rgb(15 23 42 / .06),rgb(0 0 0 / .28));
  }
  .pg-share-close {
    display:inline-grid; place-items:center; width:30px; height:30px; min-height:30px; padding:0;
    border:1px solid var(--pg-control-line); border-radius:var(--pg-r8,8px);
    background:transparent; color:var(--pg-muted); cursor:pointer;
  }
  .pg-share-close:hover { background:var(--pg-hover); color:var(--pg-text); border-color:var(--pg-line-strong); }
  .pg-share-modal-body {
    display:flex; flex-direction:column; gap:12px; padding:16px 18px; overflow:auto; min-height:0;
    background:var(--pg-inset);
  }
  .pg-share-preview-stage {
    position:relative; display:grid; place-items:center; width:100%; aspect-ratio:4 / 3;
    border:1px solid var(--pg-line); border-radius:10px; overflow:hidden;
    background:var(--pg-base);
  }
  .pg-share-preview-img { display:block; width:100%; height:100%; object-fit:contain; }
  .pg-share-preview-placeholder {
    padding:24px; text-align:center; font-size:12.5px; color:var(--pg-muted);
  }
  .pg-share-preview-loading {
    position:absolute; top:10px; right:10px; padding:3px 9px; border-radius:999px;
    border:1px solid var(--pg-line); background:var(--pg-panel); color:var(--pg-muted);
    font-size:11px;
  }
  .pg-share-modal-status { margin:0; font-size:12px; line-height:1.45; color:var(--pg-muted); }
  .pg-share-modal-status[data-tone=success] { color:var(--pg-success); }
  .pg-share-modal-status[data-tone=warning] { color:var(--pg-warning); }
  .pg-share-modal-status[data-tone=error] { color:var(--pg-error); }
  .pg-share-manual { display:grid; gap:6px; font-size:12px; color:var(--pg-muted); }
  .pg-share-manual textarea { width:100%; min-width:0; resize:vertical; }
  .pg-share-modal-foot {
    display:flex; flex-direction:column; gap:10px; padding:14px 18px;
    border-top:1px solid var(--pg-line); background:var(--pg-panel);
  }
  .pg-share-modal-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
  .pg-share-modal-actions .pg-button { min-height:34px; font-size:12.5px; transition:border-color 140ms ease,color 140ms ease,background-color 140ms ease; }
  .pg-share-modal-actions .pg-submit-copy { display:inline-grid; place-items:center; }
  .pg-share-modal-actions .pg-submit-copy > span,.pg-share-modal-actions .pg-submit-copy::after { grid-area:1 / 1; }
  .pg-share-modal-actions .pg-submit-copy::after { content:attr(data-copy-label); visibility:hidden; }
  .pg-share-modal-actions .pg-submit-copy[data-copied=true] { border-color:var(--pg-success); color:var(--pg-success); }
  .pg-share-modal-privacy { margin:0; font-size:11.5px; line-height:1.5; color:var(--pg-label); }
  .pg-share-modal :is(button,textarea):focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; }
`;

export function ShareCardModal({
  onClose,
  renderCanvas,
  filename = 'playground-scorecard.png',
  summaryText = '',
  getSummaryText,
  loading = false,
  title,
  subtitle,
  renderKey,
}) {
  const language = usePluginLanguage();
  const titleId = React.useId();
  const [theme, setTheme] = React.useState(() => resolveShareTheme(getPreference('theme') ?? undefined));
  const [copyResult, setCopyResult] = React.useState({});
  const [shareResult, setShareResult] = React.useState({});
  const exportTimer = React.useRef();
  const preencodedRef = React.useRef({ canvas: null, blob: null });
  const resolvedSummaryText = React.useMemo(
    () => (typeof getSummaryText === 'function' ? getSummaryText() : summaryText),
    [getSummaryText, summaryText, renderKey, language],
  );
  const scope = useRequestScope([renderKey, filename, resolvedSummaryText, theme, language]);
  const focus = useDrawerFocus();

  const close = () => {
    clearTimeout(exportTimer.current);
    scope.abort('export');
    focus.restore();
    onClose?.();
  };
  focus.dismiss = close;

  React.useEffect(() => () => {
    scope.abort('export');
    clearTimeout(exportTimer.current);
  }, [scope]);

  // Render poster canvas live whenever data, theme, or language updates.
  const rendered = React.useMemo(() => {
    if (typeof renderCanvas !== 'function') return { error: true };
    try {
      const result = renderCanvas({ theme });
      const canvas = result?.canvas;
      if (!canvas) return { error: true };
      let previewUrl = '';
      if (typeof canvas.toDataURL === 'function') {
        try {
          const dataUrl = canvas.toDataURL('image/png');
          if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png')) previewUrl = dataUrl;
        } catch {}
      }
      return { canvas, previewUrl, error: false };
    } catch (error) {
      return { error: true, cause: error };
    }
  }, [renderCanvas, renderKey, theme, language]);

  // Pre-encode the rendered canvas to a PNG Blob in the background so clicking Copy/Download feels instant.
  React.useEffect(() => {
    const canvas = rendered.canvas;
    preencodedRef.current = { canvas, blob: null };
    if (!canvas || typeof canvas.toBlob !== 'function') return undefined;
    let active = true;
    canvasToPngBlob(canvas).then((blob) => {
      if (active && blob && preencodedRef.current.canvas === canvas) {
        preencodedRef.current = { canvas, blob };
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [rendered.canvas]);

  const copied = copyResult.scope === scope && copyResult.copied === true;
  const manualSummary = copyResult.scope === scope ? copyResult.value : '';
  const currentShare = shareResult.scope === scope ? shareResult : {};

  const copySummary = async () => {
    const read = scope.begin('export');
    if (!read) return;
    clearTimeout(exportTimer.current);
    setCopyResult({});
    setShareResult({});
    try {
      await globalThis.navigator.clipboard.writeText(resolvedSummaryText);
      if (read.isCurrent()) {
        setCopyResult({ scope, copied: true });
        exportTimer.current = setTimeout(() => { if (scope.isCurrent()) setCopyResult({}); }, 2500);
      }
    } catch {
      if (read.isCurrent()) setCopyResult({ scope, value: resolvedSummaryText });
    } finally {
      read.finish();
    }
  };

  const runImageExport = async (mode) => {
    const read = scope.begin('export');
    if (!read) return;
    clearTimeout(exportTimer.current);
    setCopyResult({});
    const targetKind = mode === 'copy' ? 'copied' : 'downloaded';
    setShareResult((prev) => (prev.scope === scope && prev.kind === targetKind ? prev : {}));
    const scheduleClear = (ms) => {
      exportTimer.current = setTimeout(() => { if (scope.isCurrent()) setShareResult({}); }, ms);
    };
    try {
      let canvas = rendered.canvas;
      if (!canvas && typeof renderCanvas === 'function') {
        canvas = renderCanvas({ theme })?.canvas;
      }
      if (!canvas) throw new Error('Share canvas unavailable');
      const preencodedBlob = preencodedRef.current.canvas === canvas ? preencodedRef.current.blob : null;
      if (mode === 'copy') {
        const outcome = await copyCanvasAsPng(canvas, { preencodedBlob });
        if (!read.isCurrent()) return;
        if (outcome.ok) {
          setShareResult({ scope, kind: 'copied', tone: 'success', message: msg('已复制分享图', 'Share image copied') });
          scheduleClear(2500);
        } else if (outcome.reason === 'clipboard_unsupported') {
          setShareResult({ scope, kind: 'fallback', tone: 'warning', message: msg('剪贴板不支持图片，请点下载 PNG', 'Clipboard does not support images. Click Download PNG.') });
          scheduleClear(4500);
        } else if (outcome.reason === 'clipboard_denied') {
          setShareResult({ scope, kind: 'fallback', tone: 'warning', message: msg('剪贴板权限被拒绝，请允许写入或点下载 PNG', 'Clipboard permission was denied. Allow access or click Download PNG.') });
          scheduleClear(4500);
        } else if (outcome.reason === 'encode_failed') {
          setShareResult({ scope, kind: 'error', tone: 'error', message: msg('分享图编码失败，请稍后重试。', 'Could not encode the share image. Please try again.') });
          scheduleClear(4500);
        } else {
          setShareResult({ scope, kind: 'fallback', tone: 'warning', message: msg('图片写入剪贴板失败，请点下载 PNG', 'Could not write the image to the clipboard. Click Download PNG.') });
          scheduleClear(4500);
        }
      } else {
        const outcome = await downloadCanvasAsPng(canvas, filename, { preencodedBlob });
        if (!read.isCurrent()) return;
        if (outcome.ok) {
          setShareResult({ scope, kind: 'downloaded', tone: 'success', message: msg('已保存 PNG', 'PNG saved') });
          scheduleClear(2500);
        } else if (outcome.reason === 'encode_failed') {
          setShareResult({ scope, kind: 'error', tone: 'error', message: msg('分享图编码失败，请稍后重试。', 'Could not encode the share image. Please try again.') });
          scheduleClear(4500);
        } else {
          setShareResult({ scope, kind: 'error', tone: 'error', message: msg('无法导出分享图。', 'Could not export share image.') });
          scheduleClear(4500);
        }
      }
    } catch {
      if (read.isCurrent()) {
        setShareResult({
          scope,
          kind: 'error',
          tone: 'error',
          message: msg('分享图生成失败，请稍后重试。', 'Could not generate the share image. Please try again.'),
        });
        scheduleClear(4500);
      }
    } finally {
      read.finish();
    }
  };

  const modalTitle = title || msg('分享战绩', 'Share result');
  const statusAnnouncement = copied ? msg('已复制战绩摘要', 'Result summary copied') : currentShare.message || '';

  return h('div', {
    className: 'pg-share-backdrop',
    'data-share-modal-backdrop': 'true',
    onClick: (event) => { if (event.target === event.currentTarget) close(); },
  },
  h('style', null, shareModalCss),
  h('div', {
    className: 'pg-share-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    'data-share-theme': theme,
    ref: (node) => { focus.dialog = node; },
  },
  h('header', { className: 'pg-share-modal-head' },
    h('div', { className: 'pg-share-modal-heading' },
      h('h2', { id: titleId, tabIndex: -1, ref: (node) => { focus.title = node; } }, modalTitle),
      subtitle ? h('p', { className: 'pg-share-modal-sub', title: subtitle }, subtitle) : null),
    h('div', { className: 'pg-share-modal-controls' },
      h('div', { className: 'pg-share-theme-seg', role: 'group', 'aria-label': msg('海报主题', 'Poster theme') },
        h('button', {
          type: 'button',
          className: 'pg-share-theme-btn',
          'data-theme-choice': 'light',
          'aria-pressed': theme === 'light',
          onClick: () => setTheme('light'),
        }, msg('浅色', 'Light')),
        h('button', {
          type: 'button',
          className: 'pg-share-theme-btn',
          'data-theme-choice': 'dark',
          'aria-pressed': theme === 'dark',
          onClick: () => setTheme('dark'),
        }, msg('深色', 'Dark'))),
      h('button', {
        type: 'button',
        className: 'pg-share-close',
        'aria-label': msg('关闭分享弹窗', 'Close share modal'),
        title: msg('关闭分享弹窗', 'Close share modal'),
        onClick: close,
      }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))))),
  h('div', { className: 'pg-share-modal-body' },
    h('div', { className: 'pg-share-preview-stage', 'data-share-preview': rendered.previewUrl ? 'ready' : loading ? 'loading' : 'unavailable' },
      rendered.previewUrl
        ? h('img', { className: 'pg-share-preview-img', src: rendered.previewUrl, alt: msg('战绩分享图预览', 'Result share card preview') })
        : h('p', { className: 'pg-share-preview-placeholder' },
          loading
            ? msg('正在加载评分详情并生成分享图…', 'Loading score details and rendering preview…')
            : msg('当前环境无法预览图片，仍可尝试下载或复制文字摘要。', 'Image preview is unavailable here. You can still download or copy the text summary.')),
      loading && rendered.previewUrl
        ? h('span', { className: 'pg-share-preview-loading' }, msg('正在补全评分详情…', 'Loading score details…'))
        : null),
    currentShare.message && currentShare.tone !== 'success'
      ? h('p', { className: 'pg-share-modal-status pg-score-share-status', 'data-tone': currentShare.tone }, currentShare.message)
      : null,
    h('span', { className: 'pg-sr-only', role: 'status' }, statusAnnouncement),
    manualSummary ? h('label', { className: 'pg-share-manual pg-submit-summary' },
      msg('无法访问剪贴板。请选中文本手动复制。', 'Clipboard access failed. Select and copy the text manually.'),
      h('textarea', {
        className: 'pg-input',
        rows: 7,
        readOnly: true,
        value: manualSummary,
        'aria-label': msg('战绩摘要', 'Result summary'),
      })) : null),
  h('footer', { className: 'pg-share-modal-foot' },
    h('div', { className: 'pg-share-modal-actions' },
      h('button', {
        type: 'button',
        className: 'pg-button pg-submit-copy',
        'data-copy-label': msg('复制分享图', 'Copy image'),
        'data-copied': currentShare.kind === 'copied' ? 'true' : undefined,
        onClick: () => runImageExport('copy'),
      }, h('span', null, currentShare.kind === 'copied' ? msg('✓ 已复制', '✓ Copied') : msg('复制分享图', 'Copy image'))),
      h('button', {
        type: 'button',
        className: 'pg-button pg-submit-copy',
        'data-copy-label': msg('下载 PNG', 'Download PNG'),
        'data-copied': currentShare.kind === 'downloaded' ? 'true' : undefined,
        onClick: () => runImageExport('download'),
      }, h('span', null, currentShare.kind === 'downloaded' ? msg('✓ 已下载', '✓ Downloaded') : msg('下载 PNG', 'Download PNG'))),
      h('button', {
        type: 'button',
        className: 'pg-button pg-submit-copy',
        'data-copy-label': msg('复制文字摘要', 'Copy text summary'),
        'data-copied': copied ? 'true' : undefined,
        onClick: copySummary,
      }, h('span', null, copied ? msg('✓ 已复制', '✓ Copied') : msg('复制文字摘要', 'Copy text summary')))),
    h('p', { className: 'pg-share-modal-privacy' },
      msg('已自动脱敏，不含本地路径、账号与私密日志', 'Redacted automatically: excludes local paths, accounts, and private logs')))));
}
