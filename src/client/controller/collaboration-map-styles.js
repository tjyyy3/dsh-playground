export const collaborationMapCss = `
.pg-collaboration-map{min-width:0;color:var(--pg-text)}
.pg-collaboration-map[hidden],.pg-collaboration-group[hidden]{display:none}
.pg-collaboration-map h3{margin:0;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-collaboration-toolbar{position:sticky;top:0;z-index:6;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-height:40px;margin-bottom:0;padding:8px 12px;border:1px solid var(--pg-line);border-radius:12px 12px 0 0;background:var(--pg-panel);box-shadow:0 4px 12px light-dark(rgb(15 23 42 / .05),rgb(0 0 0 / .28))}
.pg-collaboration-filters{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.pg-collaboration-filter{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:28px;padding:4px 9px;border:1px solid var(--pg-control-line);border-radius:9999px;background:var(--pg-control);color:var(--pg-muted);font:500 11px var(--pg-font-body);white-space:nowrap;cursor:pointer}
.pg-collaboration-filter[aria-pressed=true]{border-color:var(--pg-accent-line);background:var(--pg-accent-soft);color:var(--pg-accent)}
.pg-collaboration-filter:disabled{cursor:default;opacity:1}
.pg-collaboration-challenge{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 200px;overflow:hidden}
.pg-collaboration-challenge h3{flex:0 1 auto;min-width:0}
.pg-collaboration-challenge small{flex:0 1 120px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11px var(--pg-font-mono);color:var(--pg-label)}
.pg-collaboration-focus-tag{flex:none;padding:2px 5px;border:1px solid var(--pg-accent-line);border-radius:4px;background:var(--pg-accent-soft);color:var(--pg-accent);font:600 10px var(--pg-font-mono);white-space:nowrap}
.pg-collaboration-toolbar .pg-solution-actions{flex-wrap:nowrap;gap:4px;flex:none}
.pg-collaboration-toolbar > .pg-button, .pg-collaboration-toolbar > .pg-solution-actions > .pg-button{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:28px;padding:4px 7px;font-size:12px;white-space:nowrap;border-color:transparent}
.pg-collaboration-best{flex:none;color:var(--pg-accent);font-size:11.5px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums}
.pg-collaboration-stage{position:relative;min-width:0}
.pg-collaboration-canvas{overflow:auto;border:1px solid var(--pg-line);border-top:0;border-radius:0 0 12px 12px;background:var(--pg-base);scrollbar-color:var(--pg-line-strong) var(--pg-panel);scrollbar-width:thin;scroll-padding:24px;cursor:grab;user-select:none}
.pg-collaboration-canvas[data-transformed=true]{overflow:hidden}
.pg-collaboration-canvas[data-dragging=true]{cursor:grabbing}
.pg-collaboration-zoom-reset{position:absolute;right:16px;bottom:16px;z-index:5;display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:4px 10px;border:1px solid var(--pg-line-strong);border-radius:9999px;background:color-mix(in srgb,var(--pg-panel) 92%,transparent);backdrop-filter:blur(8px);box-shadow:0 4px 14px rgb(15 23 42 / .1);color:var(--pg-text);font:500 11.5px var(--pg-font-mono);font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;transition:border-color 140ms ease,background 140ms ease,box-shadow 140ms ease}
.pg-collaboration-zoom-reset:hover{border-color:var(--pg-accent-line);background:var(--pg-panel);color:var(--pg-accent);box-shadow:0 6px 16px rgb(15 23 42 / .14)}
.pg-collaboration-zoom-reset:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-collaboration-zoom-reset{box-shadow:0 6px 18px rgb(0 0 0 / .45)}
.pg-collaboration-graph{position:relative;isolation:isolate;box-sizing:border-box;display:grid;grid-template-columns:132px minmax(450px,1fr);align-items:center;gap:48px;min-width:660px;min-height:300px;padding:36px 32px;background:radial-gradient(light-dark(rgb(15 23 42 / .07),rgb(255 255 255 / .08)) 1px,transparent 1px) 0 0 / 24px 24px,var(--pg-base)}
.pg-collaboration-links{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:0}
.pg-collaboration-links path[data-kind]{fill:none;stroke:light-dark(color-mix(in srgb,var(--pg-line-strong) 85%,var(--pg-text)),rgb(255 255 255 / .22));stroke-width:1.5;stroke-linecap:round;vector-effect:non-scaling-stroke}
.pg-collaboration-links path[data-kind=reviews]{stroke:var(--pg-info);stroke-dasharray:5 4;animation:pg-collaboration-flow 2s linear infinite;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-info) 40%,transparent)))}
.pg-collaboration-links path[data-running=true]{stroke:var(--pg-accent);stroke-dasharray:5 4;animation:pg-collaboration-flow 1.6s linear infinite;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-accent) 45%,transparent)))}
.pg-collaboration-links path[data-kind=hub],.pg-collaboration-links path[data-kind=entry]{stroke:var(--pg-line-strong);stroke-width:1.75}
.pg-collaboration-links path[data-source=controller-direct],.pg-collaboration-links path[data-source=standalone]{stroke-dasharray:5 4}
.pg-collaboration-links path[data-kind=hub][data-running=true],.pg-collaboration-links path[data-kind=entry][data-running=true]{stroke:var(--pg-success)}
.pg-collaboration-links path.pg-constellation-fiber-pulse{fill:none;stroke:var(--pg-success);stroke-width:2;stroke-dasharray:6 18;animation:pg-collaboration-flow 1.5s linear infinite;filter:drop-shadow(0 0 4px color-mix(in srgb,var(--pg-success) 40%,transparent))}
.pg-collaboration-links circle.pg-collaboration-port{fill:light-dark(var(--pg-panel),var(--pg-base));stroke:light-dark(var(--pg-line-strong),rgb(255 255 255 / .36));stroke-width:1.25}
.pg-collaboration-links circle.pg-collaboration-port[data-kind=reviews]{stroke:var(--pg-info)}
.pg-collaboration-links circle.pg-collaboration-port[data-running=true]{stroke:var(--pg-accent)}
.pg-collaboration-links marker path{fill:context-stroke}
.pg-collaboration-verdict,.pg-collaboration-edge-label{--pg-edge-color:var(--pg-line-strong)}
.pg-collaboration-links g[data-kind=reviews]{--pg-edge-color:var(--pg-info)}
.pg-collaboration-links g[data-running=true]{--pg-edge-color:var(--pg-accent)}
.pg-collaboration-verdict rect,.pg-collaboration-edge-label rect{fill:light-dark(#fff,#10141b);stroke:light-dark(var(--pg-line),color-mix(in srgb,var(--pg-edge-color) 32%,rgb(255 255 255 / .12)));stroke-width:1}
.pg-collaboration-verdict text,.pg-collaboration-edge-label text{fill:light-dark(var(--pg-muted),color-mix(in srgb,var(--pg-edge-color) 42%,var(--pg-text)));font:500 10px var(--pg-font-mono);letter-spacing:.03em}
.pg-collaboration-hub{position:relative;z-index:2;grid-column:1;grid-row:1;justify-self:center;align-self:center;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;font-size:13px}
.pg-collaboration-hub small{color:var(--pg-label);font-size:11px}
.pg-collaboration-column{grid-column:var(--pg-map-column);grid-row:1;align-self:center;justify-self:center;padding:2px 10px;border:1px solid light-dark(var(--pg-line),rgb(255 255 255 / .08));border-radius:9999px;background:light-dark(#fff,rgb(255 255 255 / .03));color:var(--pg-label);font:500 10.5px/1.6 var(--pg-font-mono);letter-spacing:.08em;text-align:center}
.pg-constellation-branches{position:relative;z-index:2;display:grid;gap:28px;min-width:0}
.pg-constellation-branch{position:relative;display:grid;grid-template-columns:196px minmax(230px,1fr);align-items:center;gap:36px;min-width:0;border:0;background:transparent;transition:opacity 180ms ease}
.pg-constellation-branch[data-ghost=true]{opacity:.52}
.pg-constellation-branch[data-ghost=true]:hover{opacity:.95}
.pg-constellation-branch[data-focused=true]{opacity:1}
.pg-constellation-branch-anchor{display:flex;flex-direction:column;justify-content:center;gap:5px;min-width:0;min-height:58px;padding:9px 12px;border:1px solid var(--pg-line-strong);border-radius:10px;background:var(--pg-panel);color:var(--pg-text);font:inherit;text-align:start;cursor:pointer;transition:border-color 160ms ease,background 160ms ease,box-shadow 160ms ease}
.pg-constellation-branch-anchor:hover{background:var(--pg-hover)}
.pg-constellation-branch-anchor[aria-pressed=true]{border-color:var(--pg-accent);box-shadow:0 3px 12px color-mix(in srgb,var(--pg-accent) 12%,transparent)}
.pg-constellation-branch-title{display:flex;align-items:center;gap:7px;min-width:0}
.pg-constellation-branch-title strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600}
.pg-constellation-branch-dot{flex:none;width:7px;height:7px;border-radius:9999px;corner-shape:round;background:light-dark(#21633d,#34d399)}
.pg-constellation-branch-dot[data-tone=running]{background:var(--pg-accent);box-shadow:0 0 7px color-mix(in srgb,var(--pg-accent) 45%,transparent)}
.pg-constellation-branch-dot[data-tone=error]{background:var(--pg-error)}
.pg-constellation-branch-meta{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0;color:var(--pg-label);font:10px var(--pg-font-mono)}
.pg-constellation-branch-meta>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;overflow-wrap:anywhere}
.pg-constellation-branch-badges{display:inline-flex;align-items:center;gap:6px;flex:none}
.pg-constellation-branch-score{padding:1px 5px;border:1px solid var(--pg-accent-line);border-radius:4px;background:var(--pg-accent-soft);color:var(--pg-accent);font-weight:600;white-space:nowrap}
.pg-constellation-branch-workers{display:grid;grid-template-columns:repeat(var(--pg-map-cols),minmax(150px,210px));grid-template-rows:24px repeat(var(--pg-branch-rows),auto);justify-content:start;align-items:center;gap:16px 48px;min-width:0}
.pg-constellation-branch-workers[data-headers=false]{grid-template-rows:repeat(var(--pg-branch-rows),auto)}
.pg-constellation-node{--pg-orb-color:light-dark(var(--pg-line-strong),color-mix(in srgb,var(--pg-text) 35%,var(--pg-line-strong)));position:relative;box-sizing:border-box;grid-column:var(--pg-map-column);grid-row:var(--pg-map-row);justify-self:center;display:flex;flex-direction:column;align-items:center;gap:14px;min-width:0;width:100%;max-width:276px;padding:10px 4px;border:0;border-radius:8px;background:transparent;color:var(--pg-text);font:inherit;text-align:center;cursor:pointer}
.pg-constellation-node[data-role=solve]{--pg-orb-color:var(--pg-accent)}
.pg-constellation-node[data-role=review],.pg-constellation-node[data-role=reviewer]{--pg-orb-color:var(--pg-info)}
.pg-constellation-node[data-tone=result]{--pg-orb-color:light-dark(#21633d,#34d399)}
.pg-constellation-node[data-tone=running]{--pg-orb-color:var(--pg-accent)}
.pg-constellation-node[data-tone=warning]{--pg-orb-color:var(--pg-warning)}
.pg-constellation-node[data-tone=error]{--pg-orb-color:var(--pg-error)}
.pg-constellation-node:hover .pg-constellation-orb{border-color:color-mix(in srgb,var(--pg-orb-color) 85%,var(--pg-text));box-shadow:0 3px 10px rgb(15 23 42 / .09);transform:scale(1.05)}
.pg-constellation-node:focus-visible,.pg-collaboration-filter:focus-visible,.pg-constellation-branch-anchor:focus-visible,.pg-collaboration-older-toggle:focus-visible,.pg-collaboration-canvas:focus-visible,.pg-collaboration-map summary:focus-visible,.pg-collaboration-map h2:focus-visible,.pg-collaboration-telemetry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:3px}
.pg-constellation-orb{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;width:42px;height:42px;border:1.5px solid var(--pg-orb-color);border-radius:9999px;corner-shape:round;background:#fff;box-shadow:0 1px 3px rgb(15 23 42 / .06);color:light-dark(var(--pg-text),color-mix(in srgb,var(--pg-orb-color) 24%,#fff));font:600 11.5px var(--pg-font-mono);letter-spacing:.02em;transition:transform 160ms cubic-bezier(.16,1,.3,1),border-color 160ms ease-out,box-shadow 160ms ease-out}
.pg-constellation-node[data-source=controller-direct] .pg-constellation-orb,.pg-constellation-node[data-source=standalone] .pg-constellation-orb{border-style:dashed}
.pg-constellation-node[aria-pressed=true] .pg-constellation-orb{border-width:2px;border-color:var(--pg-orb-color);background:var(--pg-accent-soft);background-image:linear-gradient(180deg,#fff,color-mix(in srgb,var(--pg-orb-color) 7%,#fff));box-shadow:0 2px 8px color-mix(in srgb,var(--pg-orb-color) 16%,transparent)}
.pg-constellation-reticle{position:absolute;top:50%;left:50%;width:64px;height:64px;transform:translate(-50%,-50%);visibility:hidden;stroke:var(--pg-orb-color);stroke-width:1.25;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-orb-color) 55%,transparent)));pointer-events:none}
.pg-constellation-node[aria-pressed=true] .pg-constellation-reticle,.pg-constellation-node:focus-visible .pg-constellation-reticle{visibility:visible}
.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{content:"";position:absolute;inset:-4px;border:1px solid var(--pg-accent);border-radius:9999px;corner-shape:round;animation:pg-constellation-pulse 2.6s ease-out infinite;pointer-events:none}
.pg-constellation-core{--pg-orb-color:var(--pg-accent);width:64px;height:64px;border:2px solid var(--pg-accent);border-radius:9999px;corner-shape:round;background:#fff;box-shadow:0 0 0 5px color-mix(in srgb,var(--pg-accent) 10%,transparent),0 5px 24px color-mix(in srgb,var(--pg-accent) 20%,transparent);color:var(--pg-accent);font:700 12px var(--pg-font-mono)}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-constellation-orb{background:linear-gradient(180deg,#161b24,#0b0e13);box-shadow:inset 0 1px 0 rgb(255 255 255 / .12),0 0 12px color-mix(in srgb,var(--pg-orb-color) 16%,transparent)}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-constellation-node:hover .pg-constellation-orb{box-shadow:inset 0 1px 0 rgb(255 255 255 / .18),0 0 16px color-mix(in srgb,var(--pg-orb-color) 28%,transparent)}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-constellation-node[aria-pressed=true] .pg-constellation-orb{background-image:linear-gradient(180deg,color-mix(in srgb,var(--pg-orb-color) 16%,#161b24),#0b0e13);box-shadow:inset 0 1px 0 rgb(255 255 255 / .2),0 0 18px color-mix(in srgb,var(--pg-orb-color) 28%,transparent)}
:is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-constellation-core{background:linear-gradient(180deg,#1b2511,#0e120b)}
.pg-constellation-core::before{content:"";position:absolute;inset:-7px;border:1px dashed color-mix(in srgb,var(--pg-accent) 65%,transparent);border-radius:9999px;corner-shape:round;pointer-events:none}
.pg-collaboration-hub[data-running=true] .pg-constellation-core::before{animation:pg-constellation-orbit 18s linear infinite}
.pg-constellation-copy{display:flex;flex-direction:column;gap:4px;min-width:0;width:100%;max-width:268px}
.pg-constellation-title{display:block;min-width:0}
.pg-constellation-title strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;line-height:1.45;letter-spacing:-.01em}
.pg-constellation-badges{display:flex;flex-wrap:wrap;justify-content:center;gap:4px}
.pg-constellation-badge{padding:0 5px;border:1px solid var(--pg-control-line);border-radius:4px;background:var(--pg-panel);color:var(--pg-muted);font:500 9.5px/1.6 var(--pg-font-mono);white-space:nowrap}
.pg-constellation-badge[data-badge=auto]{border-color:var(--pg-info);color:var(--pg-info)}
.pg-constellation-badge[data-badge=reassigned]{border-color:var(--pg-accent-line);color:var(--pg-accent)}
.pg-collaboration-role{color:var(--pg-label)}
.pg-collaboration-caption{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pg-muted);font-size:12px;line-height:1.45}
.pg-constellation-node[data-tone=running] .pg-collaboration-caption{color:var(--pg-accent)}
.pg-constellation-node[data-tone=error] .pg-collaboration-caption{color:var(--pg-error)}
.pg-constellation-evidence{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pg-label);font:10px/1.6 var(--pg-font-mono);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.pg-constellation-popover{position:absolute;inset:auto;bottom:calc(100% + 4px);left:50%;z-index:4;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:320px;max-width:calc(100vw - 24px);max-height:min(260px,calc(100vh - 24px));overflow-y:auto;margin:0;padding:12px 14px;border:1px solid light-dark(var(--pg-line-strong),rgb(255 255 255 / .12));border-top:2px solid var(--pg-orb-color);border-radius:10px;background:light-dark(rgb(255 255 255 / .98),rgb(14 18 24 / .95));backdrop-filter:blur(12px);box-shadow:0 12px 32px light-dark(rgb(15 23 42 / .1),rgb(0 0 0 / .6)),inset 0 1px 0 light-dark(transparent,rgb(255 255 255 / .05));color:var(--pg-text);text-align:start;white-space:normal;overflow-wrap:anywhere;transform:translateX(-50%);visibility:hidden;pointer-events:none}
.pg-constellation-node:not([data-summary-dismissed=true]):hover .pg-constellation-popover,.pg-constellation-node:not([data-summary-dismissed=true]):focus-within .pg-constellation-popover{visibility:visible}
.pg-constellation-node[data-summary-open=true]:not([data-summary-dismissed=true]) .pg-constellation-popover{visibility:visible}
.pg-constellation-popover-meta{color:var(--pg-label);font:10px/1.6 var(--pg-font-mono)}
.pg-constellation-popover-summary{font:12px/1.6 var(--pg-font-body)}
@supports selector(:popover-open){.pg-constellation-popover[popover]:not(:popover-open){display:none}.pg-constellation-popover:popover-open{position:fixed;inset:auto;top:var(--pg-popover-top);left:var(--pg-popover-left);transform:none;visibility:visible}}
.pg-collaboration-older{display:flex;align-items:center;margin-top:8px}
.pg-collaboration-older-toggle{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:4px 10px;border:1px solid var(--pg-control-line);border-radius:8px;background:var(--pg-panel);color:var(--pg-muted);font:500 11.5px var(--pg-font-body);cursor:pointer}
.pg-collaboration-older-toggle:hover{background:var(--pg-hover);color:var(--pg-text)}
.pg-collaboration-extras{margin-top:12px}
.pg-collaboration-linking{padding:10px 12px;border:1px dashed var(--pg-accent-line);border-radius:10px;background:color-mix(in srgb,var(--pg-accent-soft) 45%,var(--pg-panel))}
.pg-collaboration-linking h3{display:flex;align-items:center;gap:7px;color:var(--pg-text)}
.pg-collaboration-extras h3,.pg-collaboration-extras summary{color:var(--pg-muted);font-size:12px;margin:0 0 4px}
.pg-collaboration-extras summary{cursor:pointer}
.pg-collaboration-hidden-list{display:grid;gap:6px;padding:6px 0}
.pg-collaboration-hidden-item{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--pg-muted)}
.pg-collaboration-hidden-item .pg-button{min-height:24px;padding:2px 8px;font-size:11.5px}
.pg-collaboration-list{display:flex;flex-wrap:wrap;gap:4px 16px}
.pg-collaboration-list .pg-constellation-node{width:300px}
.pg-collaboration-status{margin:12px 0;color:var(--pg-muted);font-size:12px}
.pg-collaboration-telemetry{box-sizing:border-box;display:flex;flex:1;align-items:center;gap:10px;min-width:0;height:32px;padding:0 10px;border:1px solid var(--pg-control-line);border-radius:16px;background:transparent;color:var(--pg-muted);font:inherit;font-size:12px;text-align:start;white-space:nowrap;overflow:hidden;cursor:pointer}
.pg-collaboration-telemetry:hover{background:var(--pg-hover)}
.pg-collaboration-telemetry-dot{flex:none;width:6px;height:6px;border-radius:9999px;corner-shape:round;background:var(--pg-muted)}
.pg-collaboration-telemetry[data-running=true] .pg-collaboration-telemetry-count:first-child .pg-collaboration-telemetry-dot{background:var(--pg-accent)}
.pg-collaboration-telemetry-count[data-pending=true] .pg-collaboration-telemetry-dot{background:var(--pg-warning)}
.pg-collaboration-telemetry-count[data-pending=false]{color:var(--pg-label)}
.pg-collaboration-telemetry-count{display:flex;align-items:center;gap:4px;flex:none;white-space:nowrap}
.pg-collaboration-telemetry-count:first-child{flex:0 1 auto;min-width:0}
.pg-collaboration-telemetry-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-collaboration-telemetry .pg-collaboration-caption{flex:1}
.pg-collaboration-telemetry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
@keyframes pg-constellation-pulse{from{transform:scale(1);opacity:.45}to{transform:scale(1.5);opacity:0}}
@keyframes pg-collaboration-flow{to{stroke-dashoffset:-18}}
@keyframes pg-constellation-orbit{to{transform:rotate(360deg)}}
@media (max-width:960px){.pg-collaboration-toolbar{flex-wrap:wrap}.pg-collaboration-challenge{flex-basis:100%}.pg-collaboration-toolbar .pg-solution-actions{margin-inline-end:auto}}
@media (prefers-reduced-motion:reduce){.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{animation:none;opacity:0}.pg-collaboration-links path[data-kind],.pg-constellation-core::before{animation:none}.pg-collaboration-links path.pg-constellation-fiber-pulse{animation:none}.pg-constellation-orb{transition:none}.pg-constellation-node:hover .pg-constellation-orb{transform:none}}
`;
