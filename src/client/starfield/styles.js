export const starfieldCss = `
.pg-starfield-page{display:flex;flex:1;min-height:0;height:100%;min-width:0;color:var(--pg-text);background:var(--pg-base)}
.pg-starfield-page[data-resizing-rail=true]{cursor:col-resize;user-select:none}
.pg-starfield-main{display:flex;flex-direction:column;flex:1 1 0%;min-width:0;min-height:0;height:100%;padding:10px 6px 12px 12px}
.pg-starfield-splitter{position:relative;flex:none;width:12px;display:flex;align-items:center;justify-content:center;cursor:col-resize;touch-action:none;user-select:none}
.pg-starfield-splitter::before{content:'';position:absolute;inset-block:0;left:50%;width:1px;background:var(--pg-line);transition:background-color 140ms ease}
.pg-starfield-splitter::after{content:'';position:relative;z-index:1;width:4px;height:36px;border-radius:999px;background:var(--pg-control-line);transition:height 140ms ease,background-color 140ms ease}
.pg-starfield-splitter:hover::before,.pg-starfield-splitter:focus-visible::before,.pg-starfield-splitter[data-dragging=true]::before{background:var(--pg-accent-line)}
.pg-starfield-splitter:hover::after,.pg-starfield-splitter:focus-visible::after,.pg-starfield-splitter[data-dragging=true]::after{height:52px;background:var(--pg-accent)}
.pg-starfield-splitter:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-2px}
.pg-starfield-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:7px 12px;border:1px solid var(--pg-line);border-radius:12px 12px 0 0;background:var(--pg-panel);font-size:11.5px;color:var(--pg-muted)}
.pg-starfield-zoom-group,.pg-starfield-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pg-starfield-scope-seg,.pg-starfield-level-seg{display:inline-flex;align-items:center;padding:2px;border:1px solid var(--pg-control-line);border-radius:8px;background:var(--pg-inset);gap:2px}
.pg-starfield-seg-btn{padding:2px 9px;border:0;border-radius:6px;background:transparent;color:var(--pg-muted);font:500 11.5px var(--pg-font-body);cursor:pointer;white-space:nowrap}
.pg-starfield-seg-btn:hover{color:var(--pg-text);background:var(--pg-hover)}
.pg-starfield-seg-btn[aria-pressed=true]{background:var(--pg-panel);color:var(--pg-accent);font-weight:600;box-shadow:0 1px 2px light-dark(rgb(15 23 42 / .06),rgb(0 0 0 / .25))}
.pg-starfield-seg-btn:disabled{opacity:.48;cursor:default}
.pg-starfield-zoom-label{display:inline-flex;align-items:center;gap:6px}
.pg-starfield-zoom-slider{width:92px;accent-color:var(--pg-accent);cursor:pointer}
.pg-starfield-zoom-readout{min-width:36px;font:500 11px var(--pg-font-mono);font-variant-numeric:tabular-nums;color:var(--pg-text)}
.pg-starfield-cam-btn{display:inline-flex;align-items:center;justify-content:center;min-height:26px;padding:3px 9px;border:1px solid var(--pg-control-line);border-radius:7px;background:var(--pg-control);color:var(--pg-text);font:500 11.5px var(--pg-font-body);cursor:pointer;white-space:nowrap}
.pg-starfield-cam-btn:hover:not(:disabled){background:var(--pg-hover);border-color:var(--pg-input-outline)}
.pg-starfield-cam-btn[aria-pressed=true]{color:var(--pg-accent);border-color:currentColor}
.pg-starfield-cam-btn:disabled{opacity:.48;cursor:default}
.pg-starfield-breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:4px 12px;border-inline:1px solid var(--pg-line);border-bottom:1px solid var(--pg-line);background:var(--pg-panel);font-size:11.5px;color:var(--pg-muted)}
.pg-starfield-crumb-btn{padding:2px 6px;border:0;border-radius:5px;background:transparent;color:var(--pg-muted);font:inherit;cursor:pointer}
.pg-starfield-crumb-btn:hover{background:var(--pg-hover);color:var(--pg-text)}
.pg-starfield-crumb-btn[aria-current=location]{color:var(--pg-text);font-weight:600}
.pg-starfield-crumb-sep{color:var(--pg-label);user-select:none}
.pg-starfield-evidence-notice{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:6px 12px;border-inline:1px solid var(--pg-line);border-bottom:1px solid var(--pg-line);background:var(--pg-warning-soft);color:var(--pg-text);font-size:11.5px;line-height:1.4}
.pg-starfield-evidence-notice-text{display:inline-flex;align-items:center;gap:7px;min-width:0}
.pg-starfield-evidence-notice-dot{width:7px;height:7px;border-radius:999px;flex:none;background:var(--pg-warning)}
.pg-starfield-evidence-retry{display:inline-flex;align-items:center;justify-content:center;min-height:24px;padding:2px 10px;border:1px solid var(--pg-control-line);border-radius:999px;background:var(--pg-control);color:var(--pg-text);font:500 11.5px var(--pg-font-body);cursor:pointer;white-space:nowrap}
.pg-starfield-evidence-retry:hover:not(:disabled){background:var(--pg-hover);border-color:var(--pg-input-outline)}
.pg-starfield-evidence-retry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:1px}
.pg-starfield-evidence-retry:disabled{opacity:.55;cursor:default}
.pg-starfield-stage{
  --pg-atlas-arc:light-dark(rgba(138,109,59,0.14),rgba(226,200,145,0.11));
  --pg-star-card-bg:light-dark(#fffdf8,#0b1222);
  --pg-star-text:light-dark(#1c1917,#e2e8f0);
  --pg-star-muted:light-dark(#57534e,#b7c8e8);
  --pg-star-done:light-dark(#21633d,#34d399);
  --pg-star-running:light-dark(#4338ca,#818cf8);
  --pg-star-attention:var(--pg-warning);
  --pg-star-error:var(--pg-error);
  position:relative;overflow:hidden;flex:1;min-height:420px;height:100%;border:1px solid var(--pg-line);border-top:0;border-radius:0 0 12px 12px;
  background:radial-gradient(ellipse at 52% 42%, #fcfaf4 0%, #f4efe3 66%, #ebe3d3 100%);
}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-starfield-stage{
  background:radial-gradient(ellipse at 52% 45%, #0c162e 0%, #070d1e 64%, #040813 100%);
}
.pg-star-svg{display:block;width:100%;height:100%;cursor:grab;touch-action:none;user-select:none}
.pg-star-svg[data-dragging=true]{cursor:grabbing}
.pg-star-fade{transition:opacity 260ms cubic-bezier(.22,1,.36,1)}
.pg-star-visual circle{--pg-track:light-dark(#334155,color-mix(in srgb,var(--pg-tone) 50%,transparent))}
.pg-nebula-hull,.pg-atlas-dim{cursor:pointer}
.pg-atlas-dim{fill:var(--pg-star-muted);transition:opacity .25s}
.pg-atlas-dim:is(:hover,:focus-visible,[aria-pressed=true]){fill:var(--pg-star-running)}
.pg-atlas-dim:is(:hover,:focus-visible,[aria-pressed=true]) path{opacity:1}
.pg-atlas-gas,[data-nb-threads]{opacity:.36;transition:opacity .25s}
[data-nebula]:is(:hover,:focus-within,[data-active=true]) :is(.pg-atlas-gas,[data-nb-threads]){opacity:.68}
.pg-nebula-pill{cursor:pointer}
.pg-nebula-pill:focus{outline:none}
.pg-nebula-pill-hit{fill:transparent;stroke:transparent;stroke-width:1.4;transition:stroke 160ms ease}
.pg-nebula-pill:focus-visible .pg-nebula-pill-hit{stroke:var(--pg-accent)}
.pg-atlas-nebula-title{paint-order:stroke;stroke:light-dark(rgba(250,246,236,.96),#070d1e);stroke-width:4px;stroke-linejoin:round;fill:light-dark(#1c1917,#f1f5f9);font:600 13px var(--pg-font-body);letter-spacing:.01em;transition:fill 160ms ease}
.pg-atlas-nebula-sub{paint-order:stroke;stroke:light-dark(rgba(250,246,236,.94),#070d1e);stroke-width:3px;stroke-linejoin:round;fill:var(--pg-star-muted);font:500 10px var(--pg-font-mono);font-variant-numeric:tabular-nums}
.pg-nebula-pill:hover .pg-atlas-nebula-title,.pg-nebula-pill[aria-pressed=true] .pg-atlas-nebula-title{fill:var(--pg-accent)}
.pg-atlas-callout{cursor:pointer}
.pg-atlas-callout:focus{outline:none}
.pg-atlas-callout-title{paint-order:stroke;stroke:light-dark(rgba(250,246,236,.96),#070d1e);stroke-width:3.8px;stroke-linejoin:round;fill:light-dark(#1c1917,#f8fafc);font:600 12.5px var(--pg-font-body)}
.pg-atlas-callout:hover .pg-atlas-callout-title,.pg-atlas-callout:focus-visible .pg-atlas-callout-title{fill:var(--pg-accent)}
.pg-atlas-callout-meta{paint-order:stroke;stroke:light-dark(rgba(250,246,236,.94),#070d1e);stroke-width:3px;stroke-linejoin:round;fill:var(--pg-star-muted);font:500 10px var(--pg-font-mono);font-variant-numeric:tabular-nums}
.pg-atlas-track-caption{paint-order:stroke;stroke:light-dark(rgba(250,246,236,.94),#070d1e);stroke-width:3px;stroke-linejoin:round;fill:var(--pg-star-muted);font:600 10px var(--pg-font-body);letter-spacing:.04em;pointer-events:none}
.pg-star-group{cursor:pointer;transition:opacity 260ms cubic-bezier(.22,1,.36,1)}
.pg-star-group:focus{outline:none}
.pg-star-group:focus-visible [data-sel-ring]{opacity:1 !important;stroke-width:2.2;stroke-dasharray:4 3}
.pg-star-visual{transform-box:fill-box;transform-origin:center;transition:transform 180ms cubic-bezier(.22,1,.36,1);will-change:transform}
.pg-star-group:hover .pg-star-visual,.pg-star-group:focus-visible .pg-star-visual{transform:scale(1.24)}
.pg-star-pulse{transform-box:fill-box;transform-origin:center;animation:pg-star-pulse 2.2s cubic-bezier(.22,1,.36,1) infinite;will-change:transform,opacity}
.pg-star-bg-dust{opacity:.58;fill:light-dark(#78716c,#e2e8f0)}
.pg-star-bg-dust circle{fill:inherit}
.pg-star-twinkle{animation:pg-star-twinkle 3.8s ease-in-out infinite;will-change:opacity}
.pg-star-svg[data-dragging=true] .pg-star-twinkle{animation:none}
.pg-star-label,.pg-star-sub{paint-order:stroke;stroke:light-dark(rgba(248,244,234,.94),#070d1e);stroke-width:3px;stroke-linejoin:round;pointer-events:none}
.pg-star-label{fill:light-dark(#1c1917,#f8fafc);stroke:light-dark(#f4efe3,#070d1e);stroke-width:3.4px;font-family:var(--pg-font-body)}
.pg-star-sub{font-family:var(--pg-font-mono);font-variant-numeric:tabular-nums}
.pg-star-search{position:absolute;top:12px;left:12px;z-index:4;display:flex;flex-direction:column;gap:6px;width:min(296px,calc(100% - 24px));max-height:calc(100% - 60px);font:12px var(--pg-font-body);color:var(--pg-star-text)}
.pg-star-search-field,.pg-star-search-results{border:1px solid var(--pg-control-line);border-radius:10px;background:var(--pg-star-card-bg);box-shadow:0 3px 12px light-dark(rgb(50 40 20 / .09),rgb(0 0 0 / .32))}
.pg-star-search-field{position:relative;flex:none;display:flex;align-items:center;padding:0 4px 0 30px;height:32px}
.pg-star-search-field::before,.pg-star-search-field::after{content:'';position:absolute;pointer-events:none;color:var(--pg-star-muted)}
.pg-star-search-field::before{left:10px;top:9px;width:9px;height:9px;border:1.5px solid;border-radius:50%}
.pg-star-search-field::after{left:19px;top:20px;width:6px;height:1.5px;background:currentColor;transform:rotate(45deg)}
.pg-star-search-field:focus-within{border-color:var(--pg-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--pg-accent) 22%,transparent)}
.pg-star-search-field input{flex:1;min-width:0;height:100%;padding:0;border:0;outline:none;background:transparent;color:inherit;font:inherit}
.pg-starfield-page .pg-star-search-field input:focus,.pg-starfield-page .pg-star-search-field input:focus-visible{outline:none;box-shadow:none}
.pg-star-search-field input::placeholder{color:var(--pg-star-muted)}
.pg-star-search-field input::-webkit-search-cancel-button{display:none}
.pg-star-search-field button{width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--pg-star-muted);font:16px/1 var(--pg-font-body);cursor:pointer}
.pg-star-search-field button:hover{color:var(--pg-star-text);background:var(--pg-hover)}
.pg-starfield-page .pg-star-search-field button:focus-visible{outline:2px solid var(--pg-accent);outline-offset:0}
.pg-star-search-results{padding:4px;overflow-y:auto;overscroll-behavior:contain;scroll-padding:4px}
.pg-star-search-group+.pg-star-search-group{margin-top:4px;padding-top:4px;border-top:1px solid var(--pg-line)}
.pg-star-search-group-label{padding:4px 8px 3px;font-size:10.5px;font-weight:600;color:var(--pg-star-muted);letter-spacing:.02em;user-select:none}
.pg-star-search-results [role=option]{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:3px 8px;padding:6px 8px;border-radius:6px;cursor:pointer}
.pg-star-search-results [role=option]:hover{background:var(--pg-hover)}
.pg-star-search-results [aria-selected=true]{background:var(--pg-accent-soft);box-shadow:inset 2px 0 var(--pg-accent)}
.pg-star-search-title,.pg-star-search-context{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pg-star-search-title{font-weight:600}
.pg-star-search-context,.pg-star-search-score{border-radius:999px;padding:1px 6px;background:var(--pg-inset);color:var(--pg-star-muted);font-size:10.5px}
.pg-star-search-context{justify-self:start;max-width:100%;box-sizing:border-box}
.pg-star-search-score{grid-area:1/2/3/3;white-space:nowrap}
.pg-star-search-score:not([data-unlit]):not([data-gap]){background:var(--pg-accent-soft);color:var(--pg-accent);font:600 11px var(--pg-font-mono)}
.pg-star-search-score[data-gap]{background:var(--pg-warning-soft);color:var(--pg-warning);font:600 11px var(--pg-font-mono)}
.pg-star-search-results [role=status]{padding:8px;color:var(--pg-star-muted)}
.pg-star-search:has([aria-expanded=true])~.pg-star-hover-pill{display:none}
.pg-star-hover-pill{position:absolute;top:54px;left:12px;z-index:3;max-width:min(360px,calc(100% - 24px));padding:8px 11px;border:1px solid var(--pg-line-strong);border-radius:10px;background:light-dark(rgb(255 255 255 / .94),rgb(11 18 34 / .92));color:var(--pg-text);box-shadow:0 8px 24px light-dark(rgb(15 23 42 / .10),rgb(0 0 0 / .45));font-size:11.5px;line-height:1.45;pointer-events:none}
.pg-star-hover-title{font-weight:600;color:var(--pg-text)}
.pg-star-hover-series{margin-top:2px;font-size:10.5px;color:var(--pg-muted)}
.pg-star-hover-metrics{margin-top:4px;font:500 10.5px var(--pg-font-mono);color:var(--pg-text);font-variant-numeric:tabular-nums}
.pg-star-legend{position:absolute;bottom:10px;left:12px;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;max-width:calc(100% - 24px);padding:5px 10px;border:1px solid var(--pg-line);border-radius:8px;background:light-dark(rgb(248 251 255 / .95),rgb(11 18 34 / .86));color:light-dark(#334155,var(--pg-muted));font-size:10.5px;pointer-events:none}
.pg-star-legend-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.pg-star-legend-dot{width:7px;height:7px;border-radius:9999px;flex:none}
.pg-star-legend-dot[data-tone=running]{background:var(--pg-star-running)}
.pg-star-legend-dot[data-tone=attention]{background:var(--pg-star-attention)}
.pg-star-legend-dot[data-tone=error]{background:var(--pg-star-error)}
.pg-star-legend-dot[data-tone=done]{background:var(--pg-star-done)}
.pg-starfield-empty{display:grid;place-items:center;gap:8px;flex:1;padding:36px 20px;text-align:center;border:1px dashed var(--pg-line);border-radius:12px;background:var(--pg-panel);color:var(--pg-muted)}
.pg-starfield-empty strong{color:var(--pg-text);font-size:14px}
.pg-starfield-loading{display:grid;place-items:center;gap:8px;flex:1;min-height:420px;text-align:center;border:1px solid var(--pg-line);border-top:0;border-radius:0 0 12px 12px;background:var(--pg-panel);color:var(--pg-muted)}
.pg-starfield-loading strong{color:var(--pg-text);font-size:14px;font-weight:600}

/* Dedicated Starfield Right Inspector Rail */
.pg-starfield-rail{display:flex;flex-direction:column;flex:none;min-width:260px;min-height:0;background:var(--pg-panel)}
.pg-starfield-rail-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid var(--pg-line)}
.pg-starfield-rail-head h2{margin:0;font-size:13px;font-weight:600;color:var(--pg-text)}
.pg-starfield-rail-body{flex:1;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.pg-sf-rail-header{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pg-sf-rail-title{margin:0;font-size:13px;font-weight:600;color:var(--pg-text);display:flex;align-items:center;gap:6px;min-width:0}
.pg-sf-rail-title span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-sf-back{padding:2px 8px;border:1px solid var(--pg-control-line);border-radius:6px;background:var(--pg-control);color:var(--pg-muted);font-size:11px;cursor:pointer;white-space:nowrap}
.pg-sf-back:hover{background:var(--pg-hover);color:var(--pg-text)}
.pg-sf-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.pg-sf-metric-box{padding:8px 10px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-inset);text-align:center}
.pg-sf-metric-val{font:700 15px/1.2 var(--pg-font-mono);color:var(--pg-text);font-variant-numeric:tabular-nums}
.pg-sf-metric-lbl{margin-top:3px;font-size:10.5px;color:var(--pg-muted)}
.pg-sf-search-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pg-sf-search-input{flex:1 1 112px;min-width:0;padding:5px 8px;border:1px solid var(--pg-control-line);border-radius:7px;background:var(--pg-base);color:var(--pg-text);font:12px var(--pg-font-body)}
.pg-sf-search-input:has(+.pg-sf-period-select){flex-basis:100%}
.pg-starfield-rail .pg-sf-search-bar :is(input,select):focus-visible{outline:2px solid var(--pg-accent);outline-offset:1px}
.pg-sf-search-bar select{min-width:0;max-width:100%;cursor:pointer;padding:5px 6px;border:1px solid var(--pg-control-line);border-radius:7px;background:var(--pg-base);color:var(--pg-text);font:11.5px var(--pg-font-body)}
.pg-sf-period-select{flex:1}
.pg-sf-list{display:flex;flex-direction:column;gap:5px}
.pg-sf-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 9px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-base);color:var(--pg-text);font:inherit;text-align:start;cursor:pointer;transition:border-color 140ms ease,background 140ms ease}
.pg-sf-row:hover{background:var(--pg-hover);border-color:var(--pg-line-strong)}
.pg-sf-row[data-active=true]{border-color:var(--pg-accent-line);background:var(--pg-accent-soft)}
.pg-sf-row[data-unlit]{border-style:dashed;color:var(--pg-muted)}
.pg-sf-row-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.pg-sf-row-title{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;font-weight:600}
.pg-sf-row-title span:first-of-type{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-sf-row-sub{font-size:10.5px;color:var(--pg-muted);font-variant-numeric:tabular-nums}
.pg-sf-row-score{display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex:none;min-width:64px}
.pg-sf-score-text{font:600 11px var(--pg-font-mono);font-variant-numeric:tabular-nums;color:var(--pg-text)}
.pg-sf-score-text small{color:var(--pg-muted);font-weight:400}
.pg-sf-bar{display:block;width:64px;height:4px;border-radius:99px;background:var(--pg-line-strong);overflow:hidden}
.pg-sf-bar-fill{display:block;height:100%;border-radius:99px;background:var(--pg-star-done,var(--pg-accent))}
.pg-sf-overlap-tag{flex:none;font-size:10px;padding:0 5px;border-radius:4px;background:var(--pg-accent-soft);color:var(--pg-accent);font-weight:600}
.pg-sf-detail-card{display:flex;flex-direction:column;gap:9px;padding:11px;border:1px solid var(--pg-line);border-radius:10px;background:var(--pg-base)}
.pg-sf-detail-head{display:flex;flex-direction:column;gap:4px}
.pg-sf-detail-title{margin:0;font-size:13.5px;font-weight:600;line-height:1.4;color:var(--pg-text)}
.pg-sf-series-tags{display:flex;flex-wrap:wrap;gap:5px}
.pg-sf-series-chip{display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border:1px solid var(--pg-line);border-radius:999px;background:var(--pg-inset);font-size:10.5px;color:var(--pg-muted)}
.pg-sf-chart-box{padding:8px 8px 6px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-inset)}
.pg-sf-chart-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--pg-muted);margin-bottom:4px}
.pg-sf-actions{display:flex;flex-wrap:wrap;gap:6px}
.pg-sf-actions .pg-button{flex:1 1 auto;min-height:30px;padding:4px 9px;font-size:12px;justify-content:center}
.pg-sf-attempts-box{display:flex;flex-direction:column;gap:6px;padding:10px 11px;border:1px solid var(--pg-line);border-radius:10px;background:var(--pg-base)}
.pg-sf-attempts-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--pg-text)}
.pg-sf-attempts-count{font:600 11px var(--pg-font-mono);color:var(--pg-muted);font-variant-numeric:tabular-nums}
.pg-sf-attempts-list{display:flex;flex-direction:column;gap:4px}
.pg-sf-attempt-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:6px 8px;border:1px solid var(--pg-line);border-radius:7px;background:var(--pg-inset);color:var(--pg-text);font:inherit;text-align:start;cursor:pointer;transition:border-color 140ms ease,background 140ms ease}
.pg-sf-attempt-row:hover{background:var(--pg-hover);border-color:var(--pg-line-strong)}
.pg-sf-attempt-left{display:flex;align-items:center;gap:6px;min-width:0;flex:1}
.pg-sf-attempt-id{font:600 11.5px var(--pg-font-mono);color:var(--pg-text);font-variant-numeric:tabular-nums;flex:none}
.pg-sf-attempt-status{font-size:11px;color:var(--pg-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-sf-attempt-status[data-tone=error]{color:var(--pg-error)}
.pg-sf-attempt-status[data-tone=warning]{color:var(--pg-warning)}
.pg-sf-attempt-status[data-tone=evaluating],.pg-sf-attempt-status[data-tone=running],.pg-sf-attempt-status[data-tone=active]{color:var(--pg-accent)}
.pg-sf-attempt-right{display:flex;align-items:center;gap:6px;flex:none}
.pg-sf-best-pill{padding:0 5px;border-radius:4px;background:var(--pg-accent-soft);color:var(--pg-accent);font-size:10px;font-weight:600}
.pg-sf-attempt-score{font:700 11.5px var(--pg-font-mono);color:var(--pg-text);font-variant-numeric:tabular-nums}
.pg-sf-attempt-time{font:10.5px var(--pg-font-mono);color:var(--pg-label);font-variant-numeric:tabular-nums}
.pg-sf-attempts-more{padding:5px 8px;border:1px dashed var(--pg-control-line);border-radius:7px;background:transparent;color:var(--pg-muted);font:500 11.5px var(--pg-font-body);cursor:pointer}
.pg-sf-attempts-more:hover{background:var(--pg-hover);color:var(--pg-text)}
.pg-sf-footer{display:grid;gap:5px;padding:9px 10px;font-size:11.5px;line-height:1.45;color:var(--pg-muted);background:var(--pg-inset);border:1px solid var(--pg-line);border-radius:8px}
.pg-sf-footer-title{font-size:12px;font-weight:600;color:var(--pg-text)}
.pg-sf-dot{width:7px;height:7px;border-radius:999px;flex:none;background:light-dark(#21633d,#34d399)}
.pg-sf-dot[data-tone=running]{background:var(--pg-accent)}
.pg-sf-dot[data-tone=attention]{background:var(--pg-warning)}
.pg-sf-dot[data-tone=error]{background:var(--pg-error)}
.pg-sf-dot[data-tone=muted]{background:var(--pg-label)}
@keyframes pg-star-pulse{0%{transform:scale(1);opacity:.72}75%{transform:scale(2.45);opacity:0}100%{transform:scale(2.45);opacity:0}}
@keyframes pg-star-twinkle{0%,100%{opacity:.16}50%{opacity:.72}}
@media (max-width:960px){.pg-starfield-page{flex-direction:column}.pg-starfield-main{padding:10px 12px}.pg-starfield-splitter{display:none}.pg-starfield-rail{width:100% !important;min-width:0;border-top:1px solid var(--pg-line)}}
@media (prefers-reduced-motion:reduce){.pg-star-pulse,.pg-star-twinkle{animation:none}.pg-star-fade,.pg-star-group,.pg-star-visual{transition:none}.pg-star-group:hover .pg-star-visual,.pg-star-group:focus-visible .pg-star-visual{transform:none}}
`;
