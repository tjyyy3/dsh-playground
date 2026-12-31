export const submitCss = `
  .pg-workbench.pg-submit-page { padding:0; }
  .pg-workbench.pg-submit-page { padding-bottom:32px; scroll-padding-bottom:32px; }
  .pg-workbench.pg-submit-page[data-view=starfield] { padding-bottom:0; overflow:hidden; }
  .pg-submit-page { height:100%; width:100%; min-width:0; display:flex; flex-direction:column; overflow:auto; background:var(--pg-base); font-size:13px; container:pg-submit-page / inline-size; }
  .pg-submit-page * { box-sizing:border-box; }
  .pg-submit-page :is(h1,h2,h3,p,dl,dd) { margin:0; }
  .pg-submit-page h2 { font-size:15px; font-weight:600; }
  .pg-submit-page small { font-size:11.5px; color:var(--pg-muted); }
  .pg-submit-page :is(button,summary,select,input):focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; }
  .pg-submit-table-scroll:focus-visible { outline:2px solid var(--pg-accent); outline-offset:-2px; }
  .pg-submit-page :is(h1,h2,[role=alert])[tabindex="-1"]:focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; }
  .pg-submit-page .pg-submit-kicker,.pg-submit-page time,.pg-submit-page code { font:11px/1.5 var(--pg-font-mono); color:var(--pg-label); }
  .pg-submit-page time { white-space:nowrap; }
  .pg-submit-page .pg-button { border-radius:6px; padding-inline:12px; }
  .pg-submit-bar { min-height:48px; display:flex; align-items:center; flex-wrap:wrap; gap:8px 16px; padding:6px 20px; background:var(--pg-inset); border-bottom:1px solid var(--pg-line); }
  .pg-submit-tabs { display:flex; padding:2px; gap:2px; border:1px solid var(--pg-control-line); border-radius:6px; background:var(--pg-control); }
  .pg-submit-tabs .pg-button { display:flex; align-items:center; gap:6px; min-height:28px; padding:0 12px; font-size:12.5px; border:0; border-radius:4px; color:var(--pg-muted); }
  .pg-submit-tabs .pg-button[aria-pressed=true] { background:var(--pg-selected); color:var(--pg-text); }
  .pg-submit-account { margin-inline-start:auto; }
  .pg-submit-filters { display:flex; align-items:center; flex-wrap:wrap; gap:10px 12px; margin-inline-start:auto; }
  .pg-submit-filters label { display:flex; align-items:center; padding:0 9px; gap:6px; min-height:32px; border:1px solid var(--pg-control-line); border-radius:6px; background:var(--pg-control); color:var(--pg-muted); }
  .pg-submit-filters select { max-width:145px; width:100%; border:0; font:inherit; color:var(--pg-text); background:var(--pg-control); }
  .pg-submit-filters label:first-child { width:198px; }
  .pg-submit-filters label { white-space:nowrap; }
  .pg-submit-filters label:last-of-type { width:122px; }
  .pg-submit-page .pg-submit-refresh { display:inline-flex; align-items:center; justify-content:center; gap:5px; min-height:32px; padding:0 11px; border:1px solid var(--pg-control-line); background:var(--pg-control); color:var(--pg-text); font-size:12px; white-space:nowrap; }
  .pg-submit-page .pg-submit-refresh:hover:not(:disabled) { background:var(--pg-hover); border-color:var(--pg-line-strong); }
  .pg-submit-page .pg-submit-refresh:disabled { opacity:.65; cursor:default; }
  .pg-submit-task-grid { flex:1; display:grid; grid-template-columns:minmax(215px,300px) minmax(0,1fr); min-height:0; }
  .pg-submit-rail { min-width:0; background:var(--pg-bar); overflow:auto; scrollbar-width:thin; }
  .pg-submit-rail { padding:14px 10px; border-inline-end:1px solid var(--pg-line); }
  .pg-submit-task { width:100%; display:grid; min-width:0; text-align:start; gap:8px; margin:0 0 7px; padding:11px 12px 13px; border:1px solid transparent; border-radius:8px; background:transparent; font:inherit; color:inherit; cursor:pointer; }
  .pg-submit-task:is(:hover,[aria-pressed=true],[aria-current=true]) { background:var(--pg-hover); border-color:var(--pg-control-line); }
  .pg-submit-task[aria-current=true] { cursor:default; }
  .pg-submit-task strong { font-size:13.5px; font-weight:500; overflow-wrap:anywhere; }
  .pg-submit-ticks { display:grid; grid-template-columns:repeat(6,1fr); gap:3px; }
  .pg-submit-ticks i { display:block; height:4px; border-radius:1px; background:var(--pg-control-line); }
  .pg-submit-ticks i[data-stage=done] { background:var(--pg-success); }
  .pg-submit-ticks i[data-stage=current] { background:var(--pg-warning); }
  .pg-submit-rail-meta { display:flex; justify-content:space-between; gap:8px; font-size:11.5px; color:var(--pg-muted); }
  .pg-submit-rail-meta [data-tone=warning] { color:var(--pg-warning); }
  .pg-submit-rail-meta [data-tone=active] { color:var(--pg-success); }
  .pg-submit-rail-meta [data-tone=evaluating] { color:var(--pg-info); }
  .pg-submit-rail-meta small { font:10px/1.5 var(--pg-font-mono); color:var(--pg-label); text-align:end; }
  .pg-submit-rail .pg-archived-toggle { padding:6px 12px; background:none; border:0; color:var(--pg-label); font:inherit; cursor:pointer; }
  .pg-submit-rail .pg-archived-row { display:flex; justify-content:space-between; align-items:center; min-width:0; gap:8px; padding:6px; }
  .pg-submit-rail .pg-task-row-open { color:var(--pg-text); background:var(--pg-panel); border:1px solid var(--pg-line); border-radius:6px; cursor:pointer; }
  .pg-submit-task-detail { min-width:0; overflow:auto; scrollbar-width:thin; }
  .pg-submit-task-grid[data-linked-history] > .pg-submit-task-detail { grid-column:2/-1; }
  .pg-submit-task-inner { max-width:860px; padding:22px 28px 40px; margin:auto; display:grid; gap:20px; }
  .pg-submit-task-header { display:flex; justify-content:space-between; align-items:start; gap:8px 16px; flex-wrap:wrap; }
  .pg-submit-task-header h1 { margin:7px 0 5px; font-size:24px; font-weight:600; letter-spacing:-.015em; overflow-wrap:anywhere; }
  .pg-submit-task-header p { color:var(--pg-muted); font-size:12.5px; overflow-wrap:anywhere; }
  .pg-submit-task-actions { display:flex; align-items:start; gap:8px; flex-wrap:wrap; }
  .pg-submit-task-actions .pg-archive { margin:0; display:grid; }
  .pg-submit-lifecycle { position:relative; padding:18px 18px 18px; border:1px solid var(--pg-control-line); border-radius:12px; background:var(--pg-panel); }
  .pg-submit-lifecycle::before,.pg-submit-lifecycle::after { position:absolute; content:''; width:12px; height:12px; border:solid var(--pg-accent); pointer-events:none; }
  .pg-submit-lifecycle::before { inset:-1px auto auto -1px; border-width:2px 0 0 2px; border-top-left-radius:12px; }
  .pg-submit-lifecycle::after { inset:auto -1px -1px auto; border-width:0 2px 2px 0; border-bottom-right-radius:12px; }
  .pg-submit-lifecycle header { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:16px; }
  .pg-submit-lifecycle header div { display:flex; gap:14px; flex-wrap:wrap; color:var(--pg-muted); font-size:11px; }
  .pg-submit-lifecycle [data-source]::before { content:''; display:inline-block; width:8px; height:8px; border:1px solid currentColor; margin-inline-end:5px; }
  .pg-submit-lifecycle [data-source=host]::before { background:linear-gradient(135deg, currentColor 50%, transparent 50%); }
  .pg-submit-lifecycle [data-source=platform]::before { background:currentColor; }
  .pg-submit-lifecycle ol { display:grid; grid-template-columns:repeat(6,minmax(104px,1fr)); margin:0; padding:0; overflow:auto; list-style:none; }
  .pg-submit-lifecycle li { display:grid; gap:8px; color:var(--pg-text); }
  .pg-submit-lifecycle li[data-stage=pending] { color:var(--pg-label); }
  .pg-submit-lifecycle li[data-stage=current] { color:var(--pg-warning); }
  .pg-submit-lifecycle li strong { font-weight:500; }
  .pg-submit-lifecycle li small { color:var(--pg-label); font-size:11px; }
  .pg-submit-node { display:flex; align-items:center; }
  .pg-submit-node span { display:grid; place-items:center; width:22px; height:22px; flex:none; border:1px solid currentColor; border-radius:50%; color:var(--pg-accent); font:10px var(--pg-font-mono); }
  [data-stage=current] > .pg-submit-node span { color:var(--pg-warning); }
  [data-stage=pending] > .pg-submit-node span { color:var(--pg-label); border-style:dashed; }
  .pg-submit-lifecycle li[data-stage=done] .pg-submit-node span { color:var(--pg-success); }
  .pg-submit-lifecycle li:not(:last-child) .pg-submit-node::after { content:''; flex:1; height:2px; margin:0 6px; background:var(--pg-success); }
  .pg-submit-lifecycle li[data-stage=current] .pg-submit-node::after,.pg-submit-lifecycle li[data-stage=pending] .pg-submit-node::after { background:repeating-linear-gradient(90deg,var(--pg-line-strong) 0 4px,transparent 4px 8px); }
  .pg-submit-risk { display:grid; gap:14px; padding:18px; border:1px solid var(--pg-warning-line); border-radius:12px; background:var(--pg-warning-soft); color:var(--pg-warning-text); }
  .pg-submit-risk header { display:flex; gap:12px; }
  .pg-submit-risk header small { display:block; margin-top:3px; }
  .pg-submit-risk header > span { color:var(--pg-warning); font-size:20px; line-height:1.2; }
  .pg-submit-risk h2 { color:var(--pg-warning); font-size:16px; margin-bottom:4px; }
  .pg-submit-risk p { font-size:13.5px; }
  .pg-submit-risk small,.pg-submit-risk dt { color:var(--pg-warning-text); }
  .pg-submit-risk dl { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:1px; border:1px solid var(--pg-warning-line); border-radius:8px; background:var(--pg-warning-line); overflow:hidden; }
  .pg-submit-risk dl div { display:grid; gap:4px; background:var(--pg-warning-soft); padding:11px 12px; }
  .pg-submit-risk dd { font:18px/1.3 var(--pg-font-mono); color:var(--pg-text); }
  .pg-submit-risk dt { font-size:11px; }
  .pg-submit-references { border:1px solid var(--pg-line); border-radius:8px; }
  .pg-submit-risk .pg-submit-references { border-color:var(--pg-warning-line); }
  .pg-submit-references summary { padding:10px 12px; cursor:pointer; }
  .pg-submit-references summary small { margin-inline-start:12px; }
  .pg-submit-references > div { padding:4px 12px 12px; display:grid; grid-template-columns:repeat(auto-fit,minmax(185px,1fr)); gap:8px; }
  .pg-submit-references label { display:grid; gap:4px; }
  .pg-submit-references input { min-width:0; }
  .pg-submit-risk-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .pg-submit-risk-actions small { flex:1 1 220px; }
  .pg-submit-risk-actions .pg-button { min-height:38px; padding-inline:14px; border-color:var(--pg-warning-line); }
  .pg-submit-risk-actions .pg-risk { padding-inline:16px; }
  .pg-submit-link { padding:0; background:none; border:0; color:var(--pg-accent); cursor:pointer; font:inherit; }
  .pg-submit-link:hover { text-decoration:underline; }
  .pg-submit-task-history { display:grid; gap:10px; }
  .pg-submit-task-history header,.pg-submit-table-card header { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
  .pg-submit-task-history header small,.pg-submit-table-card header small { color:var(--pg-label); }
  .pg-submit-task-history header button,.pg-submit-table-card header .pg-submit-kicker { margin-inline-start:auto; }
  .pg-submit-history-row { display:flex; align-items:center; gap:14px; flex-wrap:wrap; padding:12px 14px; min-height:54px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-panel); }
  .pg-submit-history-row time { margin-inline-start:auto; }
  .pg-submit-history-row strong { font:500 18px var(--pg-font-mono); }
  .pg-submit-history-row button { color:var(--pg-text); font:12.5px var(--pg-font-mono); }
  .pg-submit-history-row .pg-submit-relation { flex:1 1 150px; }
  .pg-submit-history-row .pg-submit-score-cell { flex:none; }
  .pg-submit-task-history > footer { border-top:1px solid var(--pg-line); padding-top:10px; text-align:center; }
  .pg-submit-task-history > footer .pg-button { width:100%; min-height:34px; border-color:var(--pg-line); background:var(--pg-control); color:var(--pg-muted); }
  .pg-submit-relation { display:inline-flex; align-items:center; gap:7px; max-width:100%; overflow:hidden; white-space:nowrap; color:var(--pg-muted); font-size:12px; }
  .pg-submit-relation > span { min-width:0; overflow:hidden; text-overflow:ellipsis; }
  .pg-submit-relation small { flex:none; padding:1px 6px; border:1px solid var(--pg-line); border-radius:999px; background:var(--pg-inset); color:var(--pg-label); font-size:10.5px; line-height:1.5; }
  .pg-submit-score-cell { display:inline-flex; align-items:baseline; justify-content:flex-end; gap:5px; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .pg-submit-score-cell strong { font-family:var(--pg-font-mono); font-size:14px; font-weight:600; }
  .pg-submit-score-cell small { flex:none; font-family:var(--pg-font-mono); font-size:11px; color:var(--pg-muted); }
  .pg-submit-page input[type=checkbox] { accent-color:var(--pg-accent); }
  .pg-submit-empty { padding:24px; }

  .pg-submit-scoring { width:100%; max-width:1440px; margin:0 auto; padding:18px clamp(16px,2.5cqi,32px) 72px; overflow:auto; scrollbar-width:thin; scroll-padding-bottom:32px; }
  .pg-submit-totals { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border:1px solid var(--pg-line); border-radius:12px; background:var(--pg-panel); }
  .pg-submit-totals > div { display:grid; gap:3px; padding:16px 18px; min-height:108px; align-content:center; }
  .pg-submit-totals > div + div { border-inline-start:1px solid var(--pg-line); }
  .pg-submit-totals dt { font-size:11px; color:var(--pg-label); }
  .pg-submit-totals dd { font:30px/1.12 var(--pg-font-mono); }
  .pg-submit-totals > div:last-child dd { color:var(--pg-warning); }
  .pg-submit-scoring-grid { display:grid; grid-template-columns:minmax(0,1fr) minmax(290px,360px); gap:16px; align-items:start; margin-top:16px; }
  .pg-submit-scoring-grid[data-score-dismissed=true] { grid-template-columns:minmax(0,1fr); }
  .pg-submit-table-card,.pg-submit-scorecard { min-width:0; border:1px solid var(--pg-line); border-radius:12px; background:var(--pg-panel); overflow:hidden; }
  .pg-submit-table-card header { padding:12px 16px; border-bottom:1px solid var(--pg-line); }
  .pg-submit-table-card header .pg-submit-kicker { white-space:nowrap; }
  .pg-submit-table-card > p { padding:8px 16px; }
  .pg-submit-table-scroll { overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; scrollbar-width:thin; container:pg-submit-table / inline-size; }
  .pg-submit-table-scroll tbody tr { cursor:pointer }
  .pg-submit-table-card table { width:100%; min-width:0; border-collapse:separate; border-spacing:0; table-layout:fixed; }
  .pg-submit-table-card :is(td,th) { padding:12px 8px; text-align:start; }
  .pg-submit-table-card :is(td,th):first-child { padding-inline-start:14px; width:68px; white-space:nowrap; }
  .pg-submit-table-card :is(td,th):last-child { padding-inline-end:14px; text-align:end; }
  .pg-submit-table-card :is(td,th):nth-child(2) { width:68px; white-space:nowrap; font-weight:500; }
  .pg-submit-table-card :is(td,th):nth-child(3) { width:auto; }
  .pg-submit-table-card :is(td,th):nth-child(4) { width:clamp(118px,21cqi,168px); white-space:nowrap; }
  .pg-submit-table-card td:nth-child(4) { white-space:normal; }
  .pg-submit-table-card :is(td,th):nth-child(5) { width:clamp(74px,14cqi,114px); white-space:nowrap; }
  .pg-submit-table-card :is(td,th):nth-child(6) { width:92px; white-space:nowrap; }
  .pg-submit-table-card :is(td,th):nth-child(7) { width:92px; white-space:nowrap; }
  .pg-submit-table-card thead { position:sticky; inset-block-start:0; z-index:1; }
  .pg-submit-table-card th { color:var(--pg-label); background:var(--pg-inset); border-bottom:1px solid var(--pg-line); font-size:11px; font-weight:500; }
  .pg-submit-table-card td { border-bottom:1px solid var(--pg-line); vertical-align:middle; }
  .pg-submit-table-card td:not(:first-child) { overflow:hidden; }
  .pg-submit-table-card tbody tr:last-child td { border-bottom:0; }
  .pg-submit-table-card tbody tr { transition:background-color 140ms ease; }
  .pg-submit-table-card tbody tr:hover { background:var(--pg-hover); }
  .pg-submit-table-card td:nth-child(5) { font-size:12px; color:var(--pg-muted); }
  .pg-submit-challenge span { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; line-height:1.5; }
  .pg-submit-table-card time { font-variant-numeric:tabular-nums; color:var(--pg-muted); }
  .pg-submit-reference-score { color:var(--pg-info); }
  .pg-submit-table-card td input { appearance:none; display:grid; place-items:center; width:18px; height:18px; margin:0; border:1px solid var(--pg-input-outline); border-radius:4px; cursor:pointer; }
  .pg-submit-table-card td input:checked { background:var(--pg-accent); border-color:var(--pg-accent); color:var(--pg-on-accent); }
  .pg-submit-table-card td input:checked::after { content:'✓'; font-size:11px; }
  .pg-submit-table-card td button { color:var(--pg-text); font:12.5px var(--pg-font-mono); }
  .pg-submit-table-card tr[data-selected=true] { background:color-mix(in srgb,var(--pg-accent) 12%,var(--pg-panel)); }
  .pg-submit-table-card tr[data-selected=true]:hover { background:color-mix(in srgb,var(--pg-accent) 16%,var(--pg-panel)); }
  .pg-submit-table-card tr[data-selected=true] td { border-bottom-color:color-mix(in srgb,var(--pg-accent) 32%,var(--pg-line)); }
  .pg-submit-table-card tr[data-selected=true] td button,.pg-submit-table-card tr[data-selected=true] .pg-submit-score-cell strong { color:var(--pg-accent); }
  .pg-submit-table-card tr[data-selected=true] td:first-child { box-shadow:inset 3px 0 0 var(--pg-accent); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status { display:inline-flex; align-items:center; gap:6px; max-width:100%; min-height:24px; overflow:hidden; padding:3px 9px; border:1px solid var(--pg-control-line); border-radius:999px; background:var(--pg-inset); color:var(--pg-muted); white-space:nowrap; font-size:12px; font-weight:500; line-height:1.35; }
  .pg-submit-status-stack { display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; min-width:0; max-width:100%; }
  .pg-submit-status-tags { display:flex; flex-wrap:wrap; align-items:center; gap:4px; max-width:100%; }
  .pg-score-badges { display:flex; flex-wrap:wrap; align-items:center; gap:5px; margin-top:6px; }
  .pg-submit-scorecard .pg-queue-box,.pg-submit-scorecard .pg-diag-box { margin-top:0; }
  .pg-submit-status-label { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status:is([data-tone=scored],[data-tone=success],[data-tone=neutral]) { border-color:var(--pg-success-line); background:var(--pg-success-soft); color:var(--pg-success); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status:is([data-tone=info],[data-tone=evaluating],[data-tone=active],[data-tone=running]) { border-color:var(--pg-info-line); background:var(--pg-info-soft); color:var(--pg-info); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-tone=warning] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); color:var(--pg-warning); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-tone=error] { border-color:color-mix(in srgb,var(--pg-error) 38%,transparent); background:color-mix(in srgb,var(--pg-error) 10%,var(--pg-panel)); color:var(--pg-error); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-tone=muted] { border-color:var(--pg-line); background:var(--pg-inset); color:var(--pg-muted); }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status::before { content:''; box-sizing:border-box; width:6px; height:6px; flex:none; border-radius:50%; background:currentColor; }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-shape=ring]::before { border:1.5px solid currentColor; background:transparent; }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-shape=square]::before { width:8px; height:8px; border:0; border-radius:50%; background:currentColor; }
  .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status[data-shape=striped]::before { width:8px; height:8px; border:1px solid currentColor; border-radius:2px; background:repeating-linear-gradient(135deg,currentColor 0 1px,transparent 1px 3px); }
  @media(prefers-reduced-motion:reduce) { .pg-submit-page :is(.pg-submit-table-card,.pg-submit-task-history) .pg-submit-status::before { animation:none; } .pg-submit-table-card tbody tr { transition:none; } }
  .pg-submit-table-card footer { padding:10px 12px; border-top:1px solid var(--pg-line); text-align:center; }
  .pg-submit-table-card footer .pg-button { width:100%; min-height:34px; border-color:var(--pg-line); border-radius:999px; background:var(--pg-control); color:var(--pg-muted); }
  .pg-submit-scorecard { display:grid; align-content:start; gap:14px; padding:16px 18px 18px; }
  .pg-score-heading { display:flex; flex-wrap:nowrap; justify-content:space-between; align-items:flex-start; gap:12px; min-width:0 }
  .pg-score-title { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }
  .pg-score-heading-actions { display:inline-flex; align-items:center; gap:6px; flex:none }
  .pg-button.pg-score-icon-btn,.pg-score-heading .pg-score-close { box-sizing:border-box; display:inline-grid; place-items:center; flex:none; width:28px; height:28px; min-height:28px; padding:0; border-color:var(--pg-control-line); border-radius:var(--pg-r8); color:var(--pg-muted); }
  .pg-button.pg-score-icon-btn:hover:not(:disabled),.pg-score-heading .pg-score-close:hover:not(:disabled) { background:var(--pg-hover); color:var(--pg-text); border-color:var(--pg-line-strong); }
  .pg-button.pg-score-refresh:disabled { opacity:.6; cursor:default; }
  .pg-button.pg-score-refresh[data-busy=true] svg { animation:pg-score-spin .9s linear infinite; }
  @keyframes pg-score-spin { to { transform:rotate(360deg); } }
  @media(prefers-reduced-motion:reduce) { .pg-button.pg-score-refresh[data-busy=true] svg { animation:none; } }
  .pg-score-heading p { margin:3px 0 0; color:var(--pg-muted); font-size:12px }
  .pg-score-hero { display:grid; gap:8px; padding:12px 14px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-inset); }
  .pg-score-hero-row { display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
  .pg-score-hero-label { color:var(--pg-muted); font-size:12px; white-space:nowrap; }
  .pg-score-total { display:flex; align-items:baseline; font-variant-numeric:tabular-nums }
  .pg-score-total strong { display:inline-flex; align-items:baseline; gap:5px; font:600 24px/1.1 var(--pg-font-mono); letter-spacing:-.03em }
  .pg-score-total small,.pg-submit-reference-score small { color:var(--pg-muted); font:400 12.5px/1 var(--pg-font-mono); white-space:nowrap }
  .pg-score-manual { color:var(--pg-muted); font-size:11.5px; }
  .pg-score-sota-track { position:relative; height:7px; width:100%; border-radius:999px; background:var(--pg-panel); border:1px solid var(--pg-line); overflow:hidden; }
  .pg-score-sota-gap { position:absolute; top:0; bottom:0; background:color-mix(in srgb,var(--pg-accent) 20%,transparent); }
  .pg-score-sota-fill { position:absolute; top:0; bottom:0; left:0; border-radius:999px; background:var(--pg-accent); transition:width 200ms ease; }
  .pg-score-sota-marker { position:absolute; top:0; bottom:0; width:2px; transform:translateX(-1px); background:var(--pg-text); opacity:.75; }
  .pg-submit-benchmark { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:4px 10px; margin:2px 0 0; padding-top:8px; border-top:1px solid var(--pg-line); color:var(--pg-muted); font-size:12px; font-variant-numeric:tabular-nums; }
  .pg-submit-benchmark-matched { color:var(--pg-success); font-weight:500; }
  .pg-submit-copy { display:inline-grid; place-items:center; }
  .pg-submit-copy > span,.pg-submit-copy::after { grid-area:1 / 1; }
  .pg-submit-copy::after { content:attr(data-copy-label); visibility:hidden; }
  .pg-submit-copy[data-copied=true] { border-color:var(--pg-success); color:var(--pg-success); }
  .pg-score-share-status { margin:0; font-size:12px; line-height:1.5; color:var(--pg-muted); }
  .pg-score-share-status[data-tone=success] { color:var(--pg-success); }
  .pg-score-share-status[data-tone=warning] { color:var(--pg-warning); }
  .pg-score-share-status[data-tone=error] { color:var(--pg-error); }
  .pg-submit-summary { display:grid; gap:var(--pg-s8); color:var(--pg-muted); }
  .pg-submit-summary textarea { width:100%; min-width:0; resize:vertical; }
  .pg-submit-compared { display:flex; flex-wrap:wrap; gap:8px 12px; padding:11px 12px; margin:14px 0; border:1px solid var(--pg-control-line); border-radius:8px; background:var(--pg-inset); font:12px var(--pg-font-mono); }
  .pg-submit-compared span::before { content:''; display:inline-block; width:10px; height:4px; margin-inline-end:5px; background:var(--pg-accent); vertical-align:middle; }
  .pg-submit-compared span:nth-child(2) { color:var(--pg-muted); }
  .pg-submit-compared span:nth-child(2)::before { background:var(--pg-label); }
  .pg-submit-compared strong { margin-inline-start:auto; color:var(--pg-accent); font-weight:500; }
  .pg-score-facts { border-block-start:1px solid var(--pg-line); padding-block-start:8px }
  .pg-score-facts dl { display:grid; gap:4px; margin-block:8px 0 }
  .pg-score-facts dl > div { display:grid; grid-template-columns:minmax(68px,auto) minmax(0,1fr); gap:8px }
  .pg-score-facts dt { color:var(--pg-muted) }
  .pg-score-facts dd { margin:0; overflow-wrap:anywhere }
  .pg-submit-dimensions { list-style:none; padding:0; margin:0; display:grid; gap:12px }
  .pg-submit-dimensions li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px 12px; align-items:baseline; }
  .pg-submit-feedback { overflow-wrap:anywhere; white-space:pre-wrap; }
  .pg-submit-feedback:not(:empty) { padding-top:12px; border-top:1px solid var(--pg-line); }
  .pg-submit-dimensions li > span { overflow-wrap:break-word; font-size:12.5px; }
  .pg-score-bar-track { grid-column:1 / -1; height:7px; width:100%; border-radius:999px; background:var(--pg-inset); border:1px solid var(--pg-line); overflow:hidden; }
  .pg-score-bar-fill { display:block; height:100%; border-radius:999px; background:var(--pg-accent); transition:width 200ms ease; }
  .pg-submit-dimensions strong { text-align:end; white-space:nowrap; font-family:var(--pg-font-mono); font-size:12.5px; font-variant-numeric:tabular-nums; }
  .pg-opt-card { display:grid; gap:10px; padding:13px 14px; border:1px solid color-mix(in srgb,var(--pg-accent) 28%,var(--pg-line)); border-radius:10px; background:var(--pg-inset); min-width:0; }
  .pg-opt-header { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; min-width:0; }
  .pg-opt-header h3 { font-size:13.5px; font-weight:600; color:var(--pg-text); }
  .pg-opt-target { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:2px 8px; border:1px solid var(--pg-line); border-radius:999px; background:var(--pg-panel); color:var(--pg-muted); font:11px/1.4 var(--pg-font-mono); }
  .pg-opt-summary { list-style:none; margin:0; padding:0; display:grid; gap:5px; font-size:12px; line-height:1.45; color:var(--pg-muted); overflow-wrap:anywhere; }
  .pg-opt-summary li { position:relative; padding-inline-start:12px; }
  .pg-opt-summary li::before { content:''; position:absolute; inset-inline-start:0; top:.55em; width:5px; height:5px; border-radius:50%; background:var(--pg-accent); }
  .pg-opt-summary li[data-kind=score] { color:var(--pg-text); font-weight:500; font-variant-numeric:tabular-nums; }
  .pg-opt-summary li[data-kind=zero] { color:var(--pg-warning-text); }
  .pg-opt-summary li[data-kind=zero]::before { background:var(--pg-warning); }
  .pg-opt-input-wrap { display:grid; min-width:0; }
  .pg-opt-constraint { width:100%; min-width:0; min-height:34px; padding:6px 10px; border:1px solid var(--pg-control-line); border-radius:6px; background:var(--pg-panel); color:var(--pg-text); font:inherit; font-size:12.5px; }
  .pg-opt-constraint::placeholder { color:var(--pg-label); }
  .pg-opt-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
  .pg-opt-dispatch { flex:1 1 auto; min-height:34px; font-weight:600; }
  .pg-opt-secondary { min-height:34px; }
  .pg-opt-loading { margin:0; font-size:12px; color:var(--pg-muted); }
  .pg-opt-note { font-size:11.5px; color:var(--pg-label); line-height:1.45; }
  .pg-score-legacy-validation { border-block-start:1px solid var(--pg-line); padding-block-start:10px; }
  .pg-score-legacy-validation .pg-validation[data-surface=score] { border-block-start:0; padding-block-start:4px; }
  @container pg-submit-table (max-width:620px) {
    .pg-submit-table-card :is(th,td):nth-child(6) { display:none; }
  }
  @container pg-submit-table (max-width:480px) {
    .pg-submit-table-card :is(th,td):nth-child(5) { display:none; }
  }
  @container pg-submit-page (max-width:1120px) {
    .pg-submit-task-grid { grid-template-columns:215px minmax(0,1fr); }
    .pg-submit-task-inner { padding-inline:18px; }
    .pg-submit-scoring-grid { grid-template-columns:minmax(0,1fr) minmax(270px,320px); }
  }
  @container pg-submit-page (max-width:920px) {
    .pg-submit-task-grid { grid-template-columns:200px minmax(0,1fr); min-height:max-content; }
    .pg-submit-scoring-grid { grid-template-columns:minmax(0,1fr); }
  }
  @container pg-submit-page (max-width:620px) {
    .pg-submit-task-grid { grid-template-columns:minmax(0,1fr); }
    .pg-submit-task-grid[data-linked-history] > .pg-submit-task-detail { grid-column:auto; }
    .pg-submit-rail { grid-row:auto; border-bottom:1px solid var(--pg-line); }
    .pg-submit-totals { grid-template-columns:repeat(2,minmax(0,1fr)); }
    .pg-submit-totals > div:nth-child(n+3) { border-top:1px solid var(--pg-line); }
  }
  .pg-submit-page[data-view=scores] { padding-bottom:0; }
  .pg-submit-page[data-view=scores] .pg-submit-bar { flex:none; }
  .pg-submit-scoring.pg-history { flex:1; min-height:0; padding:10px clamp(12px,2cqi,24px) 14px; display:flex; flex-direction:column; gap:10px; }
  .pg-history :is(h3,p) { margin:0; }
  .pg-history h3 { font-size:13.5px; }
  .pg-history-top,.pg-history-actions,.pg-history-current,.pg-trail-caption { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; }
  .pg-history-top .pg-submit-totals { display:flex; flex-wrap:wrap; gap:12px; border:0; background:none; }
  .pg-history-top .pg-submit-totals > div { display:flex; gap:5px; padding:0; min-height:0; align-items:center; border:0; }
  .pg-history-top .pg-submit-totals dd { font-size:12.5px; }
  @container pg-submit-page (max-width:960px) { .pg-history-top .pg-submit-totals { flex-basis:100%; order:3; } }
  .pg-history-top .pg-submit-totals { position:relative; }
  .pg-history-top [data-hint] { cursor:help; }
  .pg-history-top [data-hint]:is(:hover,:focus-visible)::after { content:attr(data-hint); position:absolute; z-index:5; top:100%; inset-inline-start:0; width:min(315px,100%); background:var(--pg-panel); color:var(--pg-text); border:1px solid var(--pg-line); border-radius:8px; padding:9px 12px; font-size:12px; line-height:1.6; white-space:normal; box-sizing:border-box; }
  .pg-history-count { display:flex; flex-wrap:wrap; justify-content:space-between; gap:4px; color:var(--pg-muted); font-size:11.5px; }
  .pg-history-switch { display:grid; grid-template-columns:1fr 1fr; gap:3px; padding:3px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-inset); }
  .pg-history-switch .pg-button { border:0; background:transparent; color:var(--pg-muted); font-size:12px; min-height:28px; }
  .pg-history-switch .pg-button[aria-pressed=true] { color:var(--pg-accent); background:var(--pg-panel); font-weight:600; }
  .pg-history .pg-submit-scoring-grid { min-height:0; flex:1; grid-template-columns:clamp(268px,var(--history-width,31%),46%) 0 minmax(0,1fr); grid-template-rows:minmax(0,1fr); align-items:stretch; gap:0; margin:0; border:1px solid var(--pg-line); border-radius:12px; overflow:hidden; background:var(--pg-panel); }
  .pg-history .pg-submit-scoring-grid[data-score-dismissed=true] { grid-template-columns:1fr; }
  .pg-history .pg-submit-scoring-grid[data-score-dismissed=true] .pg-history-list { border-inline-end:0; }
  .pg-history-divider { position:relative; z-index:2; width:14px; margin-inline:-7px; cursor:col-resize; touch-action:none; user-select:none; outline:none; }
  .pg-history-divider::after { content:""; position:absolute; inset:calc(50% - 18px) 6px; border-radius:4px; background:var(--pg-muted,#959db4); }
  .pg-history-divider:is(:hover,:focus-visible,:active)::after { inset:0 5px; background:var(--pg-accent,#6858d9); }
  .pg-history-list { display:flex; flex-direction:column; min-width:0; min-height:0; border-inline-end:1px solid var(--pg-line); }
  .pg-history-search { padding:12px; display:grid; gap:8px; border-bottom:1px solid var(--pg-line); }
  .pg-history-search input { background:var(--pg-control); color:var(--pg-text); border:1px solid var(--pg-control-line); border-radius:7px; font:inherit; font-size:12.5px; width:100%; min-width:0; padding:7px 10px; }
  .pg-history-items,.pg-history-panel,.pg-trail-scroll { overflow:auto; min-width:0; scrollbar-width:thin; }
  .pg-history-items { flex:1; min-height:0; }
  .pg-history-items[data-empty=true] { display:flex; flex-direction:column; }
  .pg-history-empty { margin:auto; width:100%; max-width:360px; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; gap:8px; padding:36px 20px; color:var(--pg-muted); }
  .pg-history .pg-submit-scoring-grid[data-score-dismissed=true] .pg-history-empty { max-width:420px; padding:48px 24px; }
  .pg-history-empty-icon { display:grid; place-items:center; width:40px; height:40px; margin-bottom:4px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-inset); color:var(--pg-label); }
  .pg-history-empty[data-kind=attention] .pg-history-empty-icon { border-color:var(--pg-success-line); background:var(--pg-success-soft); color:var(--pg-success); }
  .pg-history-empty-title { font-size:14px; font-weight:600; line-height:1.45; color:var(--pg-text); }
  .pg-history-empty-desc { font-size:12px; line-height:1.6; color:var(--pg-muted); }
  .pg-submit-page .pg-history-empty-reset { margin-top:6px; min-height:32px; padding:0 14px; border-color:var(--pg-control-line); background:var(--pg-control); color:var(--pg-text); font-size:12.5px; font-weight:500; }
  .pg-submit-page .pg-history-empty-reset:hover:not(:disabled) { background:var(--pg-hover); border-color:var(--pg-line-strong); }
  .pg-history-list-footer { flex:none; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:9px 12px; border-top:1px solid var(--pg-line); background:var(--pg-inset); font-size:11.5px; color:var(--pg-muted); }
  .pg-history-list-footer .pg-button { min-height:26px; padding:3px 10px; font-size:12px; flex:none; }
  .pg-history-item { display:grid; width:100%; gap:6px; padding:12px 14px; background:transparent; border:0; border-bottom:1px solid var(--pg-line); text-align:start; cursor:pointer; color:var(--pg-text); font:inherit; }
  .pg-history-item:hover { background:var(--pg-hover); }
  .pg-history-item[aria-pressed=true] { background:var(--pg-selected); box-shadow:inset 3px 0 var(--pg-accent); }
  .pg-history-item:focus-visible { outline-offset:-2px; }
  .pg-history-title,.pg-history-meta { display:flex; gap:6px 10px; align-items:baseline; }
  .pg-history-title strong { font-weight:600; font-size:13px; line-height:1.45; overflow-wrap:anywhere; }
  .pg-history-title b { font:600 13px var(--pg-font-mono); font-variant-numeric:tabular-nums; }
  .pg-history-meta { flex-wrap:wrap; font-size:12px; color:var(--pg-muted); }
  .pg-history-title b,.pg-history-meta small:last-child { margin-inline-start:auto; white-space:nowrap; }
  .pg-history small.pg-history-alert { color:var(--pg-warning); font-weight:500; }
  .pg-history-superseded { color:var(--pg-label); font-size:11px; font-weight:400; white-space:nowrap; }
  .pg-history-sub-status { display:inline-flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:4px 6px; margin-inline-start:auto; min-width:0; max-width:100%; }
  .pg-history-sub-status .pg-submit-status { display:inline-flex; align-items:center; gap:5px; max-width:100%; min-height:20px; overflow:hidden; padding:1px 7px; border:1px solid var(--pg-line); border-radius:999px; background:var(--pg-inset); color:var(--pg-muted); white-space:nowrap; font-size:11px; font-weight:500; line-height:1.35; }
  .pg-history-sub-status .pg-submit-status::before { content:''; box-sizing:border-box; width:5px; height:5px; flex:none; border-radius:50%; background:currentColor; }
  .pg-history-sub-status .pg-submit-status[data-shape=ring]::before { border:1.5px solid currentColor; background:transparent; }
  .pg-history-sub-status .pg-submit-status[data-shape=striped]::before { width:7px; height:7px; border:1px solid currentColor; border-radius:2px; background:repeating-linear-gradient(135deg,currentColor 0 1px,transparent 1px 3px); }
  .pg-history-sub-status .pg-history-superseded { margin-inline-start:0; }
  .pg-history-panel-wrap { position:relative; min-width:0; min-height:0; display:flex; flex-direction:column; overflow:hidden; }
  .pg-history-panel { flex:1; min-height:0; padding:16px clamp(14px,2cqi,26px) 24px; container:pg-record / inline-size; scroll-padding:15px; display:flex; flex-direction:column; gap:14px; }
  .pg-history-panel-submission { gap:12px; }
  .pg-history-panel-submission > .pg-submit-scorecard { flex:none; }
  .pg-history-sub-bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 12px; padding:8px 12px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-inset); font-size:12px; color:var(--pg-muted); }
  .pg-history-sub-trail-link.pg-button { border:0; background:transparent; padding:0; min-height:0; color:var(--pg-accent); font-size:12px; font-weight:500; }
  .pg-history-sub-trail-link.pg-button:hover { text-decoration:underline; background:transparent; }
  .pg-history-panel-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px 14px; flex-wrap:wrap; }
  .pg-history-panel-title { display:grid; gap:3px; flex:1 1 200px; min-width:0; }
  .pg-history-panel-title > h2 { font-size:18px; line-height:1.35; margin:0; overflow-wrap:anywhere; }
  .pg-history-panel-title > small { color:var(--pg-muted); font-size:12px; }
  .pg-history-challenge-share.pg-button { flex:none; display:inline-flex; align-items:center; gap:6px; min-height:30px; padding:4px 11px; font-size:12px; }
  .pg-history-attempts-col { min-width:0; display:grid; gap:8px; }
  .pg-history-row-actions { width:72px; white-space:nowrap; text-align:end; }
  .pg-history-row-action-btns { display:inline-flex; align-items:center; justify-content:flex-end; gap:4px; }
  .pg-history-row-action-btns .pg-score-icon-btn { width:26px; height:26px; min-height:26px; border-radius:6px; }
  .pg-history-drawer-backdrop { position:absolute; inset:0; z-index:20; display:flex; justify-content:flex-end; }
  .pg-history-drawer-backdrop::before { content:''; position:absolute; inset:0; background:rgba(0,0,0,0.42); backdrop-filter:blur(2px); pointer-events:none; }
  .pg-history-drawer { position:relative; z-index:1; width:min(460px,92%); height:100%; overflow:auto; padding:16px 18px 24px; background:var(--pg-panel); border-inline-start:1px solid var(--pg-line); box-shadow:-14px 0 36px rgba(0,0,0,0.32); scrollbar-width:thin; }
  .pg-history-drawer .pg-submit-scorecard { border:0; padding:0; background:transparent; box-shadow:none; }
  .pg-history-current { background:var(--pg-inset); padding:8px 12px; border-radius:7px; justify-content:space-between; font-variant-numeric:tabular-nums; font-size:12.5px; }
  .pg-history-actions { margin:0; }
  .pg-history-actions small,.pg-trail-caption small:first-of-type { margin-inline-start:auto; }
  .pg-history-current .pg-button,.pg-history-actions .pg-button { background:transparent; padding:0; border:0; color:var(--pg-accent); }
  .pg-history-panel .pg-submit-table-card { border-radius:8px; margin:0; }
  .pg-history-panel .pg-submit-table-card :is(td,th) { padding-block:9px; }
  .pg-history-panel .pg-submit-table-card :is(td,th):first-child { width:44px; }
  .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(2) { width:82px; }
  .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(5),
  .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(6),
  .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(7) { display:table-cell; }
  .pg-history-panel .pg-submit-table-card table { min-width:340px; }
  .pg-history small.pg-history-record { color:var(--pg-success); }
  .pg-trail-stats { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); padding:10px 0 14px; }
  .pg-trail-stats > :is(button,.pg-trail-stat-static) { min-width:0; border:0; background:none; padding:0 8px 0 0; font:inherit; text-align:start; display:grid; gap:3px; color:var(--pg-text); align-content:start; }
  .pg-trail-stats > button { cursor:pointer; }
  .pg-trail-stats > :is(button,.pg-trail-stat-static) + :is(button,.pg-trail-stat-static) { padding-inline-start:clamp(9px,2.5cqi,20px); border-inline-start:1px solid var(--pg-line); }
  .pg-trail-stats small { color:var(--pg-muted); font-size:11.5px; }
  .pg-trail-stats strong { font:600 clamp(17px,3.6cqi,23px) var(--pg-font-mono); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  .pg-trail-id { color:var(--pg-accent); font-size:12px; font-family:var(--pg-font-mono); overflow-wrap:anywhere; }
  .pg-trail-sota-gap { color:var(--pg-warning-text,var(--pg-warning)); font-size:11.5px; }
  .pg-trail-sota-matched,.pg-trail-gain { color:var(--pg-success); }
  .pg-trail-sota-matched { font-size:11.5px; font-weight:500; }
  .pg-trail-meta { color:var(--pg-muted); font-size:11.5px; font-family:var(--pg-font-mono); }
  .pg-trail-caption { border-top:1px solid var(--pg-line); padding-top:12px; margin-bottom:2px; font-size:12px; color:var(--pg-muted); }
  .pg-trail-actual::before { content:''; display:inline-block; width:7px; height:7px; background:var(--pg-accent); border-radius:50%; margin:0 5px 1px 0; }
  .pg-trail-key::before { content:''; display:inline-block; width:16px; border-top:2px solid var(--pg-accent); margin:0 6px 3px 0; }
  .pg-trail-sota::before { content:''; display:inline-block; width:16px; border-top:2px dashed var(--pg-warning); margin:0 6px 3px 0; }
  .pg-trail-scroll svg { display:block; width:100%; max-height:215px; font:11.5px var(--pg-font-mono); fill:var(--pg-muted); }
  .pg-trail-number { fill:var(--pg-text); font-weight:600; }
  .pg-trail-sota-tag { fill:var(--pg-warning); font-weight:600; font-size:11px; }
  .pg-trail-axis-time { fill:var(--pg-label); font-size:10px; opacity:.82; }
  .pg-trail-scroll g[role=button] { cursor:pointer; }
  .pg-trail-scroll g:is(:hover,:focus-visible) .pg-trail-dot { stroke:var(--pg-accent); stroke-width:4; }
  .pg-history-back.pg-button { display:none; }
  @container pg-submit-page (max-width:860px) {
    .pg-history .pg-submit-scoring-grid { grid-template-columns:minmax(0,1fr); }
    .pg-history-divider { display:none; }
    .pg-history[data-reading=false] .pg-history-panel-wrap,.pg-history[data-reading=true] .pg-history-list { display:none; }
    .pg-history-back.pg-button { display:inline-flex; align-self:flex-start; }
    .pg-submit-page .pg-submit-filters { margin:0; width:100%; gap:6px; flex-wrap:nowrap; }
    .pg-submit-page .pg-submit-filters label { flex:1; width:auto; min-width:0; }
    .pg-submit-page .pg-submit-filters select { min-width:0; }
    .pg-history-top > small { display:none; }
  }
  @container pg-record (max-width:470px) {
    .pg-trail-scroll svg { font-size:14px; }
    .pg-history-panel .pg-submit-table-card :is(td,th):first-child { width:40px; padding-inline:6px; }
    .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(2) { width:74px; }
    .pg-history-panel .pg-submit-table-card :is(td,th):nth-child(4) { display:none; }
    .pg-history-actions small { display:none; }
    .pg-history-actions .pg-button { margin-inline-start:auto; }
  }
`;
