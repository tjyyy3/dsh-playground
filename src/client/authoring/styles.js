export const authoringCss = `
  .pg-author{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden;background:var(--pg-base);color:var(--pg-text)}
  .pg-author[data-resizing-rail=true]{cursor:col-resize;user-select:none}
  .pg-author-header{justify-content:space-between;gap:10px;position:relative;z-index:2}
  .pg-author-header .pg-controller-switcher-btn{max-width:min(260px,100%)}
  .pg-author-header .pg-controller-switcher-menu{width:max-content;max-width:min(320px,100cqi - 28px)}
  .pg-author-notice{margin-inline:auto;color:var(--pg-muted);font-size:12px;line-height:1.35}
  .pg-author-status-pill{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:min(360px,100%);min-height:28px;margin-inline:auto;padding:3px 10px;border:1px solid var(--pg-line);border-radius:999px;background:var(--pg-panel);color:var(--pg-text);font:inherit;font-size:12px;line-height:1.3;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease}
  .pg-author-status-pill:hover:not(:disabled){background:var(--pg-hover);border-color:var(--pg-line-strong)}
  .pg-author-status-pill:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-author-status-pill:disabled{opacity:.65;cursor:default}
  .pg-author-status-dir{font-family:var(--pg-font-mono,ui-monospace,monospace);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pg-author-status-sep{flex:none;color:var(--pg-label)}
  .pg-author-status-stage{flex:none;color:var(--pg-muted);white-space:nowrap}
  .pg-author-status-pill[data-tone=error] .pg-author-status-stage{color:var(--pg-error)}
  .pg-author-status-pill[data-tone=warning] .pg-author-status-stage{color:var(--pg-warning)}
  .pg-author-status-pill[data-tone=ready] .pg-author-status-stage{color:var(--pg-success,var(--pg-accent-strong))}
  .pg-author-toggle.pg-button{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:30px;padding:4px 10px;border-radius:var(--pg-r6);font-size:12px;white-space:nowrap}
  .pg-author-toggle[aria-expanded=true]{background:var(--pg-accent-soft);border-color:var(--pg-accent);color:var(--pg-accent-strong)}
  .pg-author-toggle-dot{width:7px;height:7px;flex:none;border-radius:50%;background:var(--pg-muted)}
  .pg-author-toggle-dot[data-tone=error]{background:var(--pg-error)}
  .pg-author-toggle-dot[data-tone=warning]{background:var(--pg-warning)}
  .pg-author-toggle-dot[data-tone=ready]{background:var(--pg-success,var(--pg-accent))}
  .pg-author-body{display:flex;flex:1;min-height:0;min-width:0}
  .pg-author-body>[hidden]{display:none}
  .pg-author-splitter{position:relative;flex:none;width:12px;display:flex;align-items:center;justify-content:center;cursor:col-resize;touch-action:none;user-select:none}
  .pg-author-splitter::before{content:'';position:absolute;inset-block:0;left:50%;width:1px;background:var(--pg-line);transition:background-color 140ms ease}
  .pg-author-splitter::after{content:'';position:relative;z-index:1;width:4px;height:36px;border-radius:999px;background:var(--pg-control-line);transition:height 140ms ease,background-color 140ms ease}
  .pg-author-splitter:hover::before,.pg-author-splitter:focus-visible::before,.pg-author-splitter[data-dragging=true]::before{background:var(--pg-accent-line,var(--pg-accent))}
  .pg-author-splitter:hover::after,.pg-author-splitter:focus-visible::after,.pg-author-splitter[data-dragging=true]::after{height:52px;background:var(--pg-accent)}
  .pg-author-splitter:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-2px}
  .pg-author-empty{display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:10px;flex:1;overflow:auto;text-align:center;padding:30px 18px}
  .pg-author-empty h1{margin:0;font:600 23px/1.3 var(--pg-font-title);letter-spacing:-.02em}
  .pg-author-empty p{max-width:36ch;margin:0 0 12px;color:var(--pg-muted);font-size:14px;line-height:1.65}
  .pg-author-empty .pg-primary{padding:10px 20px;font-weight:600}
  .pg-author-empty .pg-author-local{border-color:transparent;color:var(--pg-muted)}
  .pg-author-rail{box-sizing:border-box;flex:none;width:380px;min-width:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;display:flex;flex-direction:column;gap:12px;padding:16px;background:var(--pg-base)}
  .pg-author-rail>*{flex:none}
  .pg-author-rail *{box-sizing:border-box}
  .pg-author-intro{margin:0;padding:8px 10px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-panel);color:var(--pg-muted);font-size:12px;line-height:1.5}
  .pg-author-directory{display:grid;gap:8px;min-width:0;color:var(--pg-muted);font-size:12px;line-height:1.5}
  .pg-author-directory p{margin:0}
  .pg-author-directory summary{cursor:pointer;color:var(--pg-text)}
  .pg-author-directory details p{margin-block:5px}
  .pg-author-rail .pg-button{min-height:32px;padding:5px 10px;font-size:12.5px}
  .pg-author-mono,.pg-author-rail code,.pg-author-steps li>span{font-family:var(--pg-font-mono,ui-monospace,monospace);font-size:11px;overflow-wrap:anywhere;color:var(--pg-muted)}
  .pg-author-steps{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
  .pg-author-steps li{display:flex;flex-direction:column;gap:4px;padding:7px 8px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-panel);color:var(--pg-muted);font-size:12px;line-height:1.35;overflow-wrap:anywhere}
  .pg-author-steps li[aria-current]{border-color:var(--pg-accent);background:var(--pg-accent-soft);color:var(--pg-text);font-weight:500}
  .pg-author-steps li[aria-current]>span{color:var(--pg-accent-strong)}
  .pg-author-steps li[data-done=true]{color:var(--pg-text)}
  .pg-author-steps li[data-done=true]>span{color:var(--pg-success,var(--pg-accent))}
  .pg-author-actions{display:flex;flex-wrap:wrap;gap:8px}
  .pg-author-card{min-width:0;border:1px solid var(--pg-line);border-radius:12px;background:var(--pg-panel);overflow:hidden}
  .pg-author-card header{display:flex;align-items:center;flex-wrap:wrap;gap:9px;padding:12px 15px;border-bottom:1px solid var(--pg-line)}
  .pg-author-rail h2{margin:0;font:600 14px/1.4 var(--pg-font-title)}
  .pg-author-card header button:first-of-type{margin-inline-start:auto}
  .pg-author-note,.pg-author-error{margin:0;padding:11px 15px;color:var(--pg-muted);font-size:12px}
  .pg-author-error{border-radius:8px;background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-base));color:var(--pg-error)}
  .pg-author-findings{margin:0;padding:0;list-style:none}
  .pg-author-findings li{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:10px;padding:11px 15px;font-size:13px;line-height:1.4}
  .pg-author-findings li+li{border-top:1px solid var(--pg-line)}
  .pg-author-finding-copy{display:grid;gap:3px;overflow-wrap:anywhere}
  .pg-author-finding-copy small{font-size:12px;color:var(--pg-muted)}
  .pg-author-findings code{grid-column:2}
  .pg-author-severity{margin-top:1px;padding:2px 5px;border-radius:4px;background:var(--pg-warning-soft);color:var(--pg-warning);font-size:10px;font-weight:600}
  .pg-author-severity[data-severity="error"]{background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-base));color:var(--pg-error)}
  .pg-author-facts,.pg-author-counts,.pg-author-upload dl{margin:0}
  .pg-author-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 14px;padding:12px 15px 10px;font-size:12px}
  .pg-author-rail dd{margin:0;overflow-wrap:anywhere}
  .pg-author-rail dt{color:var(--pg-muted)}
  .pg-author-counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:8px;padding:12px 15px}
  .pg-author-counts div{padding:7px 9px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-base)}
  .pg-author-counts dt{font-size:11px}
  .pg-author-counts dd{margin-top:3px;font:500 15px var(--pg-font-mono,ui-monospace,monospace)}
  .pg-author-tech-details{border-top:1px solid var(--pg-line);font-size:12px;color:var(--pg-muted)}
  .pg-author-tech-details>summary{padding:9px 15px;cursor:pointer;color:var(--pg-muted)}
  .pg-author-tech-details>summary:hover{color:var(--pg-text)}
  .pg-author-tech-details .pg-author-facts{padding-top:4px}
  .pg-author-rail :is(button,a,summary):focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-author-upload dl{display:grid;gap:8px}
  .pg-author-upload dd{margin-top:3px}
  .pg-author-upload{display:grid;gap:10px;font-size:12px}
  .pg-author-upload-card,.pg-author-upload-record{min-width:0;display:grid;gap:10px;padding:12px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-base)}
  .pg-author-upload-card h2{padding-bottom:10px;border-bottom:1px solid var(--pg-line)}
  .pg-author-upload :is(p,dl){margin:0}
  .pg-author-upload p,.pg-author-upload time{color:var(--pg-muted);line-height:1.45}
  .pg-author-upload select{width:100%;min-width:0;padding:6px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-panel);color:var(--pg-text)}
  .pg-author-upload select:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-author-upload-sha{display:block;margin-top:4px}
  .pg-author-upload p.pg-author-upload-alert{color:var(--pg-error)}
  .pg-author-upload-history{display:grid;gap:8px}
  .pg-author-upload-history header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
  .pg-author-upload-status{display:grid;gap:3px}
  .pg-author-upload-status time{font-family:var(--pg-font-mono,ui-monospace,monospace);font-size:10px}
  .pg-author-upload-status[data-state=received]{color:var(--pg-accent-strong)}
  .pg-author-upload-status[data-state=unknown]{color:var(--pg-warning)}
  .pg-author-upload-status[data-state=rejected]{color:var(--pg-error)}
  .pg-author-upload-record details dl{margin-top:8px}
  .pg-author-upload-record summary{cursor:pointer}
  .pg-author-upload a{color:var(--pg-accent-strong)}
  @container (max-width:800px){
    .pg-author-splitter{display:none}
    .pg-author-rail{flex:1;width:auto!important;border-inline-start:0}
  }
  @container (max-width:560px){
    .pg-author-header{flex-wrap:wrap;height:auto;min-height:46px;gap:6px}
    .pg-author-notice,.pg-author-status-pill{order:1;flex:1 0 100%;max-width:none;justify-content:center;margin:0}
    .pg-author-rail{padding:12px;scrollbar-gutter:auto}
    .pg-author-facts{grid-template-columns:minmax(0,1fr);gap:3px}
    .pg-author-facts dd+dt{margin-top:5px}
  }
`;
