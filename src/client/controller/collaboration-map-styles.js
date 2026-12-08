export const collaborationMapCss = `
  .pg-collaboration-map { container:pg-collaboration / inline-size; min-width:0; color:var(--pg-text); }
  .pg-collaboration-map[hidden],.pg-collaboration-group[hidden] { display:none; }
  .pg-collaboration-map h2 { margin:0; font-size:15px; }
  .pg-collaboration-map h3 { margin:0; font-size:14px; overflow-wrap:anywhere; }
  .pg-collaboration-heading { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:16px; }
  .pg-collaboration-heading > time { margin-inline-end:auto; color:var(--pg-muted); font-size:12px; }
  .pg-collaboration-scope { margin:0 0 var(--pg-s16); color:var(--pg-muted); font-size:12px; line-height:1.6; }
  .pg-collaboration-selector { display:flex; align-items:center; gap:8px; min-width:0; font-size:12px; }
  .pg-collaboration-selector select { min-width:0; max-width:100%; padding:6px; border:1px solid var(--pg-line); border-radius:4px; background:var(--pg-panel); color:var(--pg-text); font:inherit; }
  .pg-collaboration-challenge { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px; margin-bottom:16px; }
  .pg-collaboration-challenge small { display:block; margin-top:4px; color:var(--pg-muted); overflow-wrap:anywhere; }
  .pg-collaboration-graph { position:relative; isolation:isolate; display:grid; grid-template-columns:minmax(150px,.8fr) repeat(2,minmax(0,1fr)); gap:20px 28px; padding:16px; align-items:start; }
  .pg-collaboration-graph[data-explicit=true] { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .pg-collaboration-links { position:absolute; inset:0; width:100%; height:100%; overflow:visible; pointer-events:none; z-index:-1; }
  .pg-collaboration-links path { fill:none; stroke:var(--pg-line-strong); stroke-width:1; vector-effect:non-scaling-stroke; }
  .pg-collaboration-links path[data-kind=reviews] { stroke-dasharray:4 4; }
  .pg-collaboration-links path[data-running=true] { stroke:var(--pg-accent); stroke-dasharray:5 5; animation:pg-collaboration-flow 1.2s linear infinite; }
  .pg-collaboration-verdict rect { fill:var(--pg-panel); stroke:var(--pg-line); stroke-width:1; }
  .pg-collaboration-verdict text { fill:var(--pg-muted); font:10px var(--pg-font-body); }
  @keyframes pg-collaboration-flow { to { stroke-dashoffset:-20; } }
  .pg-collaboration-hub { grid-column:1; grid-row:1 / span var(--pg-map-rows); align-self:center; padding:16px 12px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-panel); overflow-wrap:anywhere; font-size:13px; }
  .pg-collaboration-hub small { display:block; margin-top:8px; color:var(--pg-muted); font-size:12px; }
  .pg-collaboration-column { grid-column:var(--pg-map-column); grid-row:1; color:var(--pg-muted); font-size:12px; font-weight:600; }
  .pg-collaboration-card { box-sizing:border-box; grid-column:var(--pg-map-column); grid-row:var(--pg-map-row); display:flex; flex-direction:column; gap:8px; min-width:0; width:100%; padding:12px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-panel); color:var(--pg-text); font:inherit; text-align:start; cursor:pointer; }
  .pg-collaboration-card:hover { background:var(--pg-hover); }
  .pg-collaboration-card[aria-pressed=true] { border-color:var(--pg-accent); }
  .pg-collaboration-card:focus-visible,.pg-collaboration-selector select:focus-visible,.pg-collaboration-map summary:focus-visible,.pg-collaboration-map h2:focus-visible,.pg-collaboration-telemetry:focus-visible { outline:2px solid var(--pg-accent); outline-offset:3px; }
  .pg-collaboration-card strong { font-size:14px; font-weight:600; overflow-wrap:anywhere; }
  .pg-collaboration-meta { display:flex; flex-wrap:wrap; gap:4px 8px; color:var(--pg-muted); font-size:12px; }
  .pg-collaboration-state { padding:0 4px; border:1px solid var(--pg-line); border-radius:var(--pg-r4); }
  .pg-collaboration-state[data-tone=running] { color:var(--pg-accent); }
  .pg-collaboration-state[data-tone=error] { color:var(--pg-error); }
  .pg-collaboration-evidence { color:var(--pg-muted); font-size:12px; }
  .pg-collaboration-caption { display:block; min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--pg-muted); font-size:12px; }
  .pg-collaboration-report,.pg-collaboration-relations { font-size:12px; color:var(--pg-muted); overflow-wrap:anywhere; }
  .pg-collaboration-extras { margin-top:24px; }
  .pg-collaboration-extras h3,.pg-collaboration-extras summary { margin-bottom:12px; }
  .pg-collaboration-extras summary { cursor:pointer; font-size:13px; }
  .pg-collaboration-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
  .pg-collaboration-list .pg-collaboration-card { grid-column:auto; grid-row:auto; }
  .pg-collaboration-status { margin:16px 0; color:var(--pg-muted); font-size:13px; }
  .pg-collaboration-telemetry { box-sizing:border-box; display:flex; flex:1; align-items:center; gap:8px; min-width:0; height:32px; padding:0 8px; border:1px solid transparent; border-radius:var(--pg-r4); background:transparent; color:var(--pg-muted); font:inherit; font-size:12px; text-align:start; cursor:pointer; }
  .pg-collaboration-telemetry:hover { background:var(--pg-hover); }
  .pg-collaboration-telemetry-dot { flex:none; width:6px; height:6px; border-radius:50%; background:var(--pg-muted); }
  .pg-collaboration-telemetry[data-running=true] .pg-collaboration-telemetry-count:first-child .pg-collaboration-telemetry-dot { background:var(--pg-accent); }
  .pg-collaboration-telemetry-count[data-pending=true] .pg-collaboration-telemetry-dot { background:var(--pg-warning); }
  .pg-collaboration-telemetry-count { display:flex; align-items:center; gap:4px; flex:none; white-space:nowrap; }
  .pg-collaboration-telemetry .pg-collaboration-caption { flex:1; }
  .pg-collaboration-telemetry-action { flex:none; color:var(--pg-text); }
  .pg-collaboration-telemetry-action-short { display:none; }
  @container pg-controller-stage (max-width:540px) {
    .pg-collaboration-telemetry { gap:4px; padding-inline:4px; }
    .pg-collaboration-telemetry-action-full { display:none; }
    .pg-collaboration-telemetry-action-short { display:inline; }
  }
  @container pg-collaboration (max-width:680px) {
    .pg-collaboration-graph { grid-template-columns:repeat(2,minmax(0,1fr)); gap:20px; }
    .pg-collaboration-hub { grid-column:1 / -1; grid-row:1; }
    .pg-collaboration-graph[data-explicit=false] .pg-collaboration-card { grid-column:var(--pg-map-mobile-column); grid-row:var(--pg-map-mobile-row); }
    .pg-collaboration-graph[data-explicit=true] { grid-template-columns:minmax(0,1fr); }
    .pg-collaboration-graph[data-explicit=true] .pg-collaboration-card,.pg-collaboration-column { grid-column:1; grid-row:var(--pg-map-stack-row); }
  }
  @container pg-collaboration (max-width:400px) {
    .pg-collaboration-graph,.pg-collaboration-list { grid-template-columns:minmax(0,1fr); }
    .pg-collaboration-graph[data-explicit=false] .pg-collaboration-card { grid-column:1; grid-row:var(--pg-map-stack-row); }
    .pg-collaboration-selector { width:100%; }
    .pg-collaboration-selector select { flex:1; }
  }
  @media (prefers-reduced-motion:reduce) { .pg-collaboration-links path[data-running=true] { animation:none; } }
`;
