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
.pg-collaboration-group{overflow:auto;border:1px solid var(--pg-line);border-radius:12px;background:var(--pg-panel);scrollbar-color:var(--pg-line-strong) var(--pg-panel)}
.pg-collaboration-graph{position:relative;isolation:isolate;box-sizing:border-box;display:grid;grid-template-columns:180px minmax(300px,1fr);min-width:540px;min-height:360px;gap:16px 70px;padding:36px 32px;align-items:center;background:var(--pg-grid)}
.pg-collaboration-graph[data-explicit=true]{grid-template-columns:repeat(3,minmax(240px,1fr));min-width:900px;column-gap:52px;align-items:start}
.pg-collaboration-links{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:-1}
.pg-collaboration-links path{fill:none;stroke:var(--pg-line-strong);stroke-width:1;vector-effect:non-scaling-stroke}
.pg-collaboration-links path[data-kind=reviews]{stroke-dasharray:4 4}
.pg-collaboration-links path[data-running=true]{stroke:var(--pg-accent)}
.pg-collaboration-verdict rect{fill:var(--pg-panel);stroke:var(--pg-line);stroke-width:1}
.pg-collaboration-verdict text{fill:var(--pg-muted);font:10px var(--pg-font-body)}
.pg-collaboration-hub{grid-column:1;grid-row:1 / span var(--pg-map-rows);justify-self:center;align-self:center;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;font-size:13px}
.pg-collaboration-hub small{color:var(--pg-label);font-size:11px}
.pg-collaboration-column{grid-column:var(--pg-map-column);grid-row:1;color:var(--pg-label);font-size:12px;padding-inline-start:8px}
.pg-constellation-node{--pg-orb-color:var(--pg-line-strong);box-sizing:border-box;grid-column:var(--pg-map-column);grid-row:var(--pg-map-row);display:flex;align-items:center;gap:12px;min-width:0;width:100%;max-width:330px;padding:8px;border:0;border-radius:40px;background:transparent;color:var(--pg-text);font:inherit;text-align:start;cursor:pointer}
.pg-constellation-node[data-tone=running]{--pg-orb-color:var(--pg-accent)}
.pg-constellation-node[data-tone=warning]{--pg-orb-color:var(--pg-warning)}
.pg-constellation-node[data-tone=error]{--pg-orb-color:var(--pg-error)}
.pg-constellation-node:hover{background:var(--pg-hover)}
.pg-constellation-node:focus-visible,.pg-collaboration-challenge select:focus-visible,.pg-collaboration-map summary:focus-visible,.pg-collaboration-map h2:focus-visible,.pg-collaboration-telemetry:focus-visible{outline:2px solid var(--pg-accent);outline-offset:3px}
.pg-constellation-orb{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;width:38px;height:38px;border:2px solid var(--pg-orb-color);border-radius:9999px;corner-shape:round;background:var(--pg-panel);color:var(--pg-text);font:600 10px var(--pg-font-body)}
.pg-constellation-node[aria-pressed=true] .pg-constellation-orb{border-color:var(--pg-accent);background:var(--pg-accent-soft);box-shadow:0 0 0 5px var(--pg-accent-soft)}
.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{content:"";position:absolute;inset:-3px;border:1px solid var(--pg-accent);border-radius:9999px;corner-shape:round;animation:pg-constellation-pulse 3s ease-out infinite;pointer-events:none}
.pg-constellation-core{border-radius:9999px;corner-shape:round;width:48px;height:48px;border-color:var(--pg-accent);background:radial-gradient(circle,var(--pg-accent-soft),var(--pg-panel) 70%)}
.pg-constellation-core>span{width:10px;height:10px;border-radius:9999px;corner-shape:round;background:var(--pg-accent);box-shadow:0 0 14px var(--pg-accent)}
.pg-constellation-copy{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:260px;flex:1}
.pg-constellation-title{display:flex;align-items:baseline;gap:8px;min-width:0}
.pg-constellation-title strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
.pg-constellation-title time{flex:none;color:var(--pg-label);font:10px var(--pg-font-mono);font-variant-numeric:tabular-nums}
.pg-collaboration-role{flex:none;font-size:10px;color:var(--pg-label)}
.pg-collaboration-caption{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pg-muted);font-size:12px}
.pg-constellation-node[data-tone=running] .pg-collaboration-caption{color:var(--pg-accent)}
.pg-constellation-node[data-tone=error] .pg-collaboration-caption{color:var(--pg-error)}
.pg-constellation-evidence{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pg-label);font-size:11px}
.pg-collaboration-extras{margin-top:12px}
.pg-collaboration-extras h3,.pg-collaboration-extras summary{color:var(--pg-muted);font-size:12px;margin:0 0 4px}
.pg-collaboration-extras summary{cursor:pointer}
.pg-collaboration-list{display:flex;flex-wrap:wrap;gap:4px 16px}
.pg-collaboration-list .pg-constellation-node{width:300px}
.pg-collaboration-status{margin:12px 0;color:var(--pg-muted);font-size:12px}
.pg-collaboration-telemetry{box-sizing:border-box;display:flex;flex:1;align-items:center;gap:8px;min-width:0;height:32px;padding:0 10px;border:1px solid var(--pg-control-line);border-radius:16px;background:transparent;color:var(--pg-muted);font:inherit;font-size:12px;text-align:start;cursor:pointer}
.pg-collaboration-telemetry:hover{background:var(--pg-hover)}
.pg-collaboration-telemetry-dot{flex:none;width:6px;height:6px;border-radius:9999px;corner-shape:round;background:var(--pg-muted)}
.pg-collaboration-telemetry[data-running=true] .pg-collaboration-telemetry-count:first-child .pg-collaboration-telemetry-dot{background:var(--pg-accent)}
.pg-collaboration-telemetry-count[data-pending=true] .pg-collaboration-telemetry-dot{background:var(--pg-warning)}
.pg-collaboration-telemetry-count{display:flex;align-items:center;gap:4px;flex:none;white-space:nowrap}
.pg-collaboration-telemetry .pg-collaboration-caption{flex:1}
@keyframes pg-constellation-pulse{from{transform:scale(1);opacity:.45}to{transform:scale(1.5);opacity:0}}
@media (max-width:960px){.pg-collaboration-toolbar{flex-wrap:wrap}.pg-collaboration-challenge{flex-basis:100%}.pg-collaboration-toolbar .pg-solution-actions{margin-inline-end:auto}}
@media (prefers-reduced-motion:reduce){.pg-constellation-node[data-tone=running] .pg-constellation-orb::after{animation:none;opacity:0}}
`;
