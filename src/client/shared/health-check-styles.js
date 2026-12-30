export const healthCheckCss = `
  .pg-home-work-health { border:1px solid var(--pg-line); border-radius:var(--pg-r6,6px); background:var(--pg-base); color:var(--pg-text); }
  .pg-home-work-health[data-tone=pass] { border-color:var(--pg-success-line); background:var(--pg-success-soft); }
  .pg-home-work-health[data-tone=warn][data-blocking=true] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); }
  .pg-home-work-health[data-tone=warn]:not([data-blocking=true]):not([data-dismissed=true]) { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); }
  .pg-home-work-health[data-tone=fail] { border-color:color-mix(in srgb,var(--pg-error) 48%,var(--pg-line)); background:color-mix(in srgb,var(--pg-error) 8%,var(--pg-base)); }
  .pg-home-work-health[data-dismissed=true]:not([data-blocking=true]) { border-color:var(--pg-line); background:var(--pg-base); }
  .pg-home-work-health-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 8px; padding:7px 10px; }
  .pg-home-work-health-lead { display:flex; align-items:center; gap:6px; min-width:0; flex:1 1 140px; }
  .pg-home-work-health-title { font-size:12px; font-weight:600; color:var(--pg-text); white-space:nowrap; }
  .pg-home-work-health[data-tone=pass] .pg-home-work-health-title { color:var(--pg-success); }
  .pg-home-work-health[data-tone=fail] .pg-home-work-health-title { color:var(--pg-error); }
  .pg-home-work-health[data-tone=warn][data-blocking=true] .pg-home-work-health-title { color:var(--pg-warning-text); }
  .pg-home-work-health[data-dismissed=true]:not([data-blocking=true]) .pg-home-work-health-title { color:var(--pg-muted); font-weight:500; }
  .pg-home-work-health-note { color:var(--pg-muted); font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-home-work-health[data-tone=fail] .pg-home-work-health-note { color:var(--pg-error); }
  .pg-home-work-health[data-tone=warn][data-blocking=true] .pg-home-work-health-note { color:var(--pg-warning-text); }
  .pg-home-work-health-controls { display:flex; flex-wrap:wrap; align-items:center; gap:4px; flex:none; }
  .pg-home-work-health-controls .pg-button { min-height:24px; padding:0 7px; font-size:11px; border-radius:var(--pg-r4,4px); }
  .pg-home-work-health-panel { padding:0 10px 9px; border-top:1px solid var(--pg-line); }
  .pg-health-dot { width:7px; height:7px; flex:none; border-radius:50%; background:var(--pg-muted); }
  .pg-health-dot[data-tone=pass] { background:var(--pg-success); }
  .pg-health-dot[data-tone=optional],.pg-health-dot[data-tone=warn] { background:var(--pg-warning); }
  .pg-health-dot[data-tone=fail] { background:var(--pg-error); }
  .pg-health-dot[data-tone=checking] { background:var(--pg-info); }
  .pg-health-list { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
  .pg-health-list[data-layout=compact] { gap:6px; margin-top:8px; }
  .pg-health-item { display:grid; grid-template-columns:22px minmax(0,1fr); gap:8px; align-items:start; padding:10px 12px; border:1px solid var(--pg-line); border-radius:var(--pg-r6); background:var(--pg-base); }
  .pg-health-list[data-layout=compact] .pg-health-item { grid-template-columns:18px minmax(0,1fr); gap:6px; padding:7px 9px; }
  .pg-health-item[data-status=fail] { border-color:color-mix(in srgb,var(--pg-error) 42%,var(--pg-line)); background:color-mix(in srgb,var(--pg-error) 6%,var(--pg-base)); }
  .pg-health-item[data-status=warn] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); }
  .pg-health-mark { display:grid; place-items:center; width:20px; height:20px; margin-top:1px; border-radius:50%; border:1px solid var(--pg-control-line); font:600 11px/1 var(--pg-font-mono); color:var(--pg-muted); background:var(--pg-panel); }
  .pg-health-list[data-layout=compact] .pg-health-mark { width:18px; height:18px; font-size:10px; }
  .pg-health-item[data-status=pass] .pg-health-mark { border-color:var(--pg-success-line); background:var(--pg-success-soft); color:var(--pg-success); }
  .pg-health-item[data-status=optional] .pg-health-mark,.pg-health-item[data-status=warn] .pg-health-mark { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); color:var(--pg-warning); }
  .pg-health-item[data-status=fail] .pg-health-mark { border-color:color-mix(in srgb,var(--pg-error) 50%,var(--pg-line)); background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-panel)); color:var(--pg-error); }
  .pg-health-item[data-status=checking] .pg-health-mark { border-color:var(--pg-info-line); background:var(--pg-info-soft); color:var(--pg-info); }
  .pg-health-body { display:grid; gap:4px; min-width:0; }
  .pg-health-list[data-layout=compact] .pg-health-body { gap:2px; }
  .pg-health-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 8px; }
  .pg-health-title { font-size:12.5px; font-weight:600; color:var(--pg-text); }
  .pg-health-list[data-layout=compact] .pg-health-title { font-size:12px; }
  .pg-health-pill { display:inline-flex; align-items:center; padding:1px 7px; border-radius:999px; border:1px solid var(--pg-control-line); font:500 11px/1.45 var(--pg-font-body); color:var(--pg-muted); background:var(--pg-panel); white-space:nowrap; }
  .pg-health-list[data-layout=compact] .pg-health-pill { padding:0 6px; font-size:10px; }
  .pg-health-pill[data-status=pass] { border-color:var(--pg-success-line); background:var(--pg-success-soft); color:var(--pg-success); }
  .pg-health-pill[data-status=optional],.pg-health-pill[data-status=warn] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); color:var(--pg-warning-text); }
  .pg-health-pill[data-status=fail] { border-color:color-mix(in srgb,var(--pg-error) 48%,var(--pg-line)); background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-panel)); color:var(--pg-error); }
  .pg-health-pill[data-status=checking] { border-color:var(--pg-info-line); background:var(--pg-info-soft); color:var(--pg-info); }
  .pg-health-detail { margin:0; color:var(--pg-muted); font-size:12px; line-height:1.5; overflow-wrap:anywhere; }
  .pg-health-list[data-layout=compact] .pg-health-detail { font-size:11px; line-height:1.4; }
  .pg-health-item-actions { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:4px; }
  .pg-health-action.pg-button { min-height:28px; padding:2px 9px; font-size:11.5px; border-radius:var(--pg-r6); text-decoration:none; display:inline-flex; align-items:center; justify-content:center; }
  .pg-health-list[data-layout=compact] .pg-health-action.pg-button { min-height:24px; padding:1px 7px; font-size:11px; }
  .pg-health-dismiss.pg-button { border-color:transparent; color:var(--pg-muted); }
  .pg-health-dismiss.pg-button:hover:not(:disabled) { color:var(--pg-text); background:var(--pg-hover); }
  .pg-health-copy-status { color:var(--pg-success); font-size:11.5px; font-weight:500; }
  .pg-health-copy-fallback { display:block; width:100%; margin-top:4px; padding:6px 8px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r4); background:var(--pg-inset); color:var(--pg-text); font:11.5px/1.45 var(--pg-font-mono); white-space:pre-wrap; overflow-wrap:anywhere; user-select:all; }
  .pg-health-transport-error { margin:0 0 8px; padding:7px 10px; border:1px solid var(--pg-warning-line); border-radius:var(--pg-r6,6px); background:var(--pg-warning-soft); color:var(--pg-warning-text); font-size:12px; line-height:1.45; }
  .pg-home-work-health-panel .pg-health-transport-error { margin:8px 0 0; padding:6px 8px; font-size:11px; }
  .pg-home-readiness-head + .pg-health-transport-error { margin:6px 0 0; padding:6px 8px; font-size:11px; }
`;
