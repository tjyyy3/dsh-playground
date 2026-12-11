export const collaborationMapCss = `
.pg-collaboration-map{min-width:0;color:var(--pg-text)}
.pg-collaboration-map[hidden],.pg-collaboration-group[hidden]{display:none}
.pg-collaboration-map h3{margin:0;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-collaboration-toolbar{display:flex;align-items:center;gap:8px;min-height:40px;margin-bottom:8px}
.pg-collaboration-challenge{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.pg-collaboration-challenge small{font:11px var(--pg-font-mono);color:var(--pg-label);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100px}
.pg-collaboration-challenge select{min-width:0;max-width:260px;flex:1;border:0;border-radius:4px;padding:4px;background:var(--pg-panel);color:var(--pg-text);font:inherit;font-size:13px}
.pg-collaboration-toolbar .pg-solution-actions{flex-wrap:nowrap;gap:4px}
.pg-collaboration-toolbar > .pg-button, .pg-collaboration-toolbar > .pg-solution-actions > .pg-button{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:28px;padding:4px 7px;font-size:12px;white-space:nowrap;border-color:transparent}
.pg-collaboration-best{color:var(--pg-accent);font-size:11px;white-space:nowrap}
.pg-collaboration-group{overflow:auto;border:1px solid var(--pg-line);border-radius:12px;background:light-dark(var(--pg-panel),var(--pg-base));scrollbar-color:var(--pg-line-strong) var(--pg-panel)}
.pg-collaboration-graph{position:relative;isolation:isolate;box-sizing:border-box;display:grid;grid-template-columns:180px minmax(220px,280px);justify-content:center;min-width:540px;min-height:300px;gap:32px clamp(64px,7vw,120px);padding:40px 44px;align-items:center;box-shadow:inset 0 1px 0 light-dark(transparent,rgb(255 255 255 / .04));background:radial-gradient(light-dark(rgb(15 23 42 / .07),rgb(255 255 255 / .08)) 1px,transparent 1px) 0 0 / 24px 24px,light-dark(var(--pg-panel),var(--pg-base))}
.pg-collaboration-graph[data-explicit=true]{grid-template-columns:repeat(var(--pg-map-cols),minmax(220px,268px));min-width:calc(var(--pg-map-cols) * 220px + (var(--pg-map-cols) - 1) * 64px + 88px);align-items:start}
.pg-collaboration-links{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:-1}
.pg-collaboration-links path[data-kind]{fill:none;stroke:light-dark(color-mix(in srgb,var(--pg-line-strong) 85%,var(--pg-text)),rgb(255 255 255 / .22));stroke-width:1.5;stroke-linecap:round;vector-effect:non-scaling-stroke}
.pg-collaboration-links path[data-kind=reviews]{stroke:var(--pg-info);stroke-dasharray:5 4;animation:pg-collaboration-flow 2s linear infinite;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-info) 40%,transparent)))}
.pg-collaboration-links path[data-running=true]{stroke:var(--pg-accent);stroke-dasharray:5 4;animation:pg-collaboration-flow 1.6s linear infinite;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-accent) 45%,transparent)))}
.pg-collaboration-links circle.pg-collaboration-port{fill:light-dark(var(--pg-panel),var(--pg-base));stroke:light-dark(var(--pg-line-strong),rgb(255 255 255 / .36));stroke-width:1.25}
.pg-collaboration-links circle.pg-collaboration-port[data-kind=reviews]{stroke:var(--pg-info)}
.pg-collaboration-links circle.pg-collaboration-port[data-running=true]{stroke:var(--pg-accent)}
.pg-collaboration-links marker path{fill:context-stroke}
.pg-collaboration-verdict,.pg-collaboration-edge-label{--pg-edge-color:var(--pg-line-strong)}
.pg-collaboration-links g[data-kind=reviews]{--pg-edge-color:var(--pg-info)}
.pg-collaboration-links g[data-running=true]{--pg-edge-color:var(--pg-accent)}
.pg-collaboration-verdict rect,.pg-collaboration-edge-label rect{fill:light-dark(#fff,#10141b);stroke:light-dark(var(--pg-line),color-mix(in srgb,var(--pg-edge-color) 32%,rgb(255 255 255 / .12)));stroke-width:1}
.pg-collaboration-verdict text,.pg-collaboration-edge-label text{fill:light-dark(var(--pg-muted),color-mix(in srgb,var(--pg-edge-color) 42%,var(--pg-text)));font:500 10px var(--pg-font-mono);letter-spacing:.03em}
.pg-collaboration-hub{grid-column:1;grid-row:1 / span var(--pg-map-rows);justify-self:center;align-self:center;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;font-size:13px}
.pg-collaboration-hub small{color:var(--pg-label);font-size:11px}
.pg-collaboration-column{grid-column:var(--pg-map-column);grid-row:1;justify-self:center;padding:2px 10px;border:1px solid light-dark(var(--pg-line),rgb(255 255 255 / .08));border-radius:9999px;background:light-dark(#fff,rgb(255 255 255 / .03));color:var(--pg-label);font:500 10.5px/1.6 var(--pg-font-mono);letter-spacing:.08em;text-align:center;text-transform:uppercase}
.pg-constellation-node{--pg-orb-color:light-dark(var(--pg-line-strong),color-mix(in srgb,var(--pg-text) 35%,var(--pg-line-strong)));position:relative;box-sizing:border-box;grid-column:var(--pg-map-column);grid-row:var(--pg-map-row);justify-self:center;display:flex;flex-direction:column;align-items:center;gap:14px;min-width:0;width:100%;max-width:276px;padding:10px 4px;border:0;border-radius:8px;background:transparent;color:var(--pg-text);font:inherit;text-align:center;cursor:pointer}
.pg-constellation-node[data-tone=result]{--pg-orb-color:var(--pg-success)}
.pg-constellation-node[data-role=solve]{--pg-orb-color:var(--pg-accent)}
.pg-constellation-node[data-role=review],.pg-constellation-node[data-role=reviewer]{--pg-orb-color:var(--pg-info)}
.pg-constellation-node[data-tone=running]{--pg-orb-color:var(--pg-accent)}
.pg-constellation-node[data-tone=warning]{--pg-orb-color:var(--pg-warning)}
.pg-constellation-node[data-tone=error]{--pg-orb-color:var(--pg-error)}
.pg-constellation-node:hover .pg-constellation-orb{border-color:color-mix(in srgb,var(--pg-orb-color) 85%,var(--pg-text));box-shadow:light-dark(0 3px 10px rgb(15 23 42 / .09),inset 0 1px 0 rgb(255 255 255 / .18),0 0 16px color-mix(in srgb,var(--pg-orb-color) 28%,transparent));transform:scale(1.05)}
.pg-constellation-node:focus-visible,.pg-collaboration-challenge select:focus-visible,.pg-collaboration-map summary:focus-visible,.pg-collaboration-map h2:focus-visible,.pg-collaboration-telemetry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:3px}
.pg-constellation-orb{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;width:42px;height:42px;border:1.5px solid var(--pg-orb-color);border-radius:9999px;corner-shape:round;background:light-dark(#fff,linear-gradient(180deg,#161b24,#0b0e13));box-shadow:light-dark(0 1px 3px rgb(15 23 42 / .06),inset 0 1px 0 rgb(255 255 255 / .12),0 0 12px color-mix(in srgb,var(--pg-orb-color) 16%,transparent));color:light-dark(var(--pg-text),color-mix(in srgb,var(--pg-orb-color) 24%,#fff));font:600 11.5px var(--pg-font-mono);letter-spacing:.02em;transition:transform 160ms cubic-bezier(.16,1,.3,1),border-color 160ms ease-out,box-shadow 160ms ease-out}
.pg-constellation-node[aria-pressed=true] .pg-constellation-orb{border-width:2px;border-color:var(--pg-orb-color);background:var(--pg-accent-soft);background-image:light-dark(linear-gradient(180deg,#fff,color-mix(in srgb,var(--pg-orb-color) 7%,#fff)),linear-gradient(180deg,color-mix(in srgb,var(--pg-orb-color) 16%,#161b24),#0b0e13));box-shadow:light-dark(0 2px 8px color-mix(in srgb,var(--pg-orb-color) 16%,transparent),inset 0 1px 0 rgb(255 255 255 / .2),0 0 18px color-mix(in srgb,var(--pg-orb-color) 28%,transparent))}
.pg-constellation-reticle{position:absolute;top:50%;left:50%;width:64px;height:64px;transform:translate(-50%,-50%);visibility:hidden;stroke:var(--pg-orb-color);stroke-width:1.25;filter:drop-shadow(0 0 4px light-dark(transparent,color-mix(in srgb,var(--pg-orb-color) 55%,transparent)));pointer-events:none}
.pg-constellation-node[aria-pressed=true] .pg-constellation-reticle,.pg-constellation-node:focus-visible .pg-constellation-reticle{visibility:visible}
.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{content:"";position:absolute;inset:-4px;border:1px solid var(--pg-accent);border-radius:9999px;corner-shape:round;animation:pg-constellation-pulse 2.6s ease-out infinite;pointer-events:none}
.pg-constellation-core{--pg-orb-color:var(--pg-accent);border-radius:9999px;corner-shape:round;width:48px;height:48px;border:1.5px solid var(--pg-accent);background:light-dark(#fff,linear-gradient(180deg,#161b24,#0b0e13));box-shadow:light-dark(0 1px 4px rgb(15 23 42 / .07),inset 0 1px 0 rgb(255 255 255 / .14),0 0 14px color-mix(in srgb,var(--pg-accent) 20%,transparent))}
.pg-constellation-core::before{content:"";position:absolute;inset:-9px;border:1px dashed color-mix(in srgb,var(--pg-accent) 65%,transparent);border-radius:9999px;corner-shape:round;animation:pg-constellation-orbit 32s linear infinite;pointer-events:none}
.pg-constellation-core>span{width:9px;height:9px;border-radius:9999px;corner-shape:round;background:var(--pg-accent);box-shadow:0 0 10px var(--pg-accent)}
.pg-constellation-copy{display:flex;flex-direction:column;gap:4px;min-width:0;width:100%;max-width:268px}
.pg-constellation-title{display:block;min-width:0}
.pg-constellation-title strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;line-height:1.45;letter-spacing:-.01em}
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
.pg-collaboration-extras{margin-top:12px}
.pg-collaboration-extras h3,.pg-collaboration-extras summary{color:var(--pg-muted);font-size:12px;margin:0 0 4px}
.pg-collaboration-extras summary{cursor:pointer}
.pg-collaboration-list{display:flex;flex-wrap:wrap;gap:4px 16px}
.pg-collaboration-list .pg-constellation-node{width:300px}
.pg-collaboration-status{margin:12px 0;color:var(--pg-muted);font-size:12px}
.pg-collaboration-telemetry{box-sizing:border-box;display:flex;flex:1;align-items:center;gap:8px;min-width:0;height:32px;padding:0 10px;border:1px solid var(--pg-control-line);border-radius:16px;background:transparent;color:var(--pg-muted);font:inherit;font-size:12px;text-align:start;white-space:nowrap;overflow:hidden;cursor:pointer}
.pg-collaboration-telemetry:hover{background:var(--pg-hover)}
.pg-collaboration-telemetry-dot{flex:none;width:6px;height:6px;border-radius:9999px;corner-shape:round;background:var(--pg-muted)}
.pg-collaboration-telemetry[data-running=true] .pg-collaboration-telemetry-count:first-child .pg-collaboration-telemetry-dot{background:var(--pg-accent)}
.pg-collaboration-telemetry-count[data-pending=true] .pg-collaboration-telemetry-dot{background:var(--pg-warning)}
.pg-collaboration-telemetry-count{display:flex;align-items:center;gap:4px;flex:none;white-space:nowrap}
.pg-collaboration-telemetry-count:first-child{flex:0 1 auto;min-width:0}
.pg-collaboration-telemetry-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-collaboration-telemetry .pg-collaboration-caption{flex:1}
.pg-collaboration-telemetry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
@keyframes pg-constellation-pulse{from{transform:scale(1);opacity:.45}to{transform:scale(1.5);opacity:0}}
@keyframes pg-collaboration-flow{to{stroke-dashoffset:-18}}
@keyframes pg-constellation-orbit{to{transform:rotate(360deg)}}
@media (max-width:960px){.pg-collaboration-toolbar{flex-wrap:wrap}.pg-collaboration-challenge{flex-basis:100%}.pg-collaboration-toolbar .pg-solution-actions{margin-inline-end:auto}}
@media (prefers-reduced-motion:reduce){.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{animation:none;opacity:0}.pg-collaboration-links path[data-kind],.pg-constellation-core::before{animation:none}.pg-constellation-orb{transition:none}.pg-constellation-node:hover .pg-constellation-orb{transform:none}}
`;
