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
  .pg-score-heading .pg-score-close { box-sizing:border-box; display:inline-grid; place-items:center; flex:none; width:28px; height:28px; min-height:28px; padding:0; border-color:var(--pg-control-line); border-radius:var(--pg-r8); color:var(--pg-muted); }
  .pg-score-heading .pg-score-close:hover:not(:disabled) { background:var(--pg-hover); color:var(--pg-text); border-color:var(--pg-line-strong); }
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
  /* Star map layout (issue #256 V1) — restyled to the starfield design language.
     All classes live in the pg-sm-* namespace (plus the shared pg-star group hook)
     so they can never collide with the author's .pg-star-* / .pg-starfield-* styles. */
  .pg-star-layout-toggle { display:inline-flex; align-items:center; gap:2px; margin-left:10px; padding:2px; border:1px solid var(--pg-control-line); border-radius:8px; background:var(--pg-inset); }
  .pg-star-layout-option { border:0; background:transparent; color:var(--pg-muted); font:500 12px var(--pg-font-body); line-height:1; padding:3px 10px; border-radius:6px; cursor:pointer; white-space:nowrap; }
  .pg-star-layout-option:hover { color:var(--pg-text); background:var(--pg-hover); }
  .pg-star-layout-option[aria-checked=true] { background:var(--pg-panel); color:var(--pg-accent); font-weight:600; box-shadow:0 1px 2px light-dark(rgb(15 23 42 / .06),rgb(0 0 0 / .25)); }
  .pg-star-layout-option:focus-visible { outline:2px solid var(--pg-accent); outline-offset:1px; }
  .pg-submit-star-counts { font-size:12px; color:var(--pg-fg-muted); font-variant-numeric:tabular-nums; white-space:nowrap; }
  .pg-star-sample-note { font-size:12px; color:var(--pg-fg-muted); }
  .pg-star-layout .pg-star-map-box { padding:0; }
  /* Stage: tone tokens + warm paper / deep navy radial background, mirroring the
     starfield stage but on our own root so the tokens are always defined here. */
  .pg-star-stage {
    --pg-sm-arc:light-dark(rgba(138,109,59,0.16),rgba(226,200,145,0.12));
    --pg-sm-card-bg:light-dark(#fffdf8,#0b1222);
    --pg-sm-text:light-dark(#1c1917,#e2e8f0);
    --pg-sm-muted:light-dark(#57534e,#b7c8e8);
    --pg-sm-done:light-dark(#21633d,#34d399);
    --pg-sm-running:light-dark(#4338ca,#818cf8);
    --pg-sm-series-0:light-dark(#a83a68,#f472b6);
    --pg-sm-series-1:light-dark(#0f766e,#2dd4bf);
    --pg-sm-series-2:light-dark(#4f46b8,#a5b4fc);
    --pg-sm-series-3:light-dark(#a16207,#fbbf24);
    --pg-sm-series-4:light-dark(#7c3aed,#c4b5fd);
    --pg-sm-series-5:light-dark(#1d4ed8,#60a5fa);
    --pg-sm-series-x:light-dark(#57534e,#a8a29e);
    --pg-sm-attention:var(--pg-warning);
    --pg-sm-error:var(--pg-error);
    position:relative; overflow:hidden; margin:0; display:flex; flex-direction:column;
    border:1px solid var(--pg-line); border-radius:12px;
    background:radial-gradient(ellipse at 52% 42%, #fcfaf4 0%, #f4efe3 66%, #ebe3d3 100%);
  }
  :is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-star-stage {
    background:radial-gradient(ellipse at 52% 45%, #0c162e 0%, #070d1e 64%, #040813 100%);
  }
  .pg-star-figure { margin:0; }
  .pg-star-figure svg { width:100%; height:auto; display:block; }
  .pg-star-map { touch-action:manipulation; }
  .pg-sm-fade { transition:opacity 260ms cubic-bezier(.22,1,.36,1); }
  .pg-sm-dust { opacity:.6; pointer-events:none; }
  .pg-sm-dust-dot { fill:light-dark(#78716c,#e2e8f0); animation:pg-sm-twinkle 3.8s ease-in-out infinite; }
  .pg-sm-ring-circle { fill:none; stroke:var(--pg-sm-arc); }
  .pg-sm-ring-label { fill:var(--pg-sm-muted); font:500 10px var(--pg-font-mono); font-variant-numeric:tabular-nums; }
  .pg-sm-zone-rect { fill:var(--pg-sm-card-bg); fill-opacity:.5; stroke:var(--pg-sm-arc); stroke-dasharray:4 4; }
  .pg-sm-zone-label { fill:var(--pg-sm-muted); font-size:11px; }
  .pg-sm-axis { stroke:var(--pg-sm-arc); }
  .pg-star { cursor:pointer; transition:opacity 260ms cubic-bezier(.22,1,.36,1); }
  .pg-star:focus { outline:none; }
  .pg-star[data-series=s0] { --pg-sm-tone:var(--pg-sm-series-0); }
  .pg-star[data-series=s1] { --pg-sm-tone:var(--pg-sm-series-1); }
  .pg-star[data-series=s2] { --pg-sm-tone:var(--pg-sm-series-2); }
  .pg-star[data-series=s3] { --pg-sm-tone:var(--pg-sm-series-3); }
  .pg-star[data-series=s4] { --pg-sm-tone:var(--pg-sm-series-4); }
  .pg-star[data-series=s5] { --pg-sm-tone:var(--pg-sm-series-5); }
  .pg-star[data-series=sx] { --pg-sm-tone:var(--pg-sm-series-x); }
  .pg-sm-core-bg { fill:var(--pg-sm-card-bg); stroke:var(--pg-sm-tone); stroke-width:1.8; }
  .pg-star[data-tone=pending] .pg-sm-core-bg { fill-opacity:.72; }
  .pg-sm-core { fill:var(--pg-sm-tone); }
  .pg-star[data-tone=pending] .pg-sm-core { fill:var(--pg-sm-card-bg); stroke:var(--pg-sm-tone); stroke-width:1.6; }
  .pg-sm-visual { transform-box:fill-box; transform-origin:center; transition:transform 180ms cubic-bezier(.22,1,.36,1); will-change:transform; }
  .pg-star:hover .pg-sm-visual,.pg-star:focus-visible .pg-sm-visual { transform:scale(1.24); }
  .pg-sm-sel-ring { fill:none; stroke:var(--pg-sm-tone); stroke-width:1.6; stroke-dasharray:4 3; opacity:0; transition:opacity 260ms cubic-bezier(.22,1,.36,1); }
  .pg-star[data-selected=true] .pg-sm-sel-ring { opacity:1; }
  .pg-star:focus-visible .pg-sm-sel-ring { opacity:1 !important; stroke-width:2.2; stroke-dasharray:4 3; }
  .pg-star[data-dimmed=true] { opacity:.18; }
  .pg-star[data-selected=true][data-dimmed=true] { opacity:.45; }
  .pg-sm-hint-title,.pg-sm-hint-sub { paint-order:stroke; stroke:light-dark(rgba(250,246,236,.94),#070d1e); stroke-width:3px; stroke-linejoin:round; pointer-events:none; }
  .pg-sm-hint-title { fill:light-dark(#1c1917,#f8fafc); font-weight:600; }
  .pg-sm-hint-sub { fill:var(--pg-sm-muted); font:500 10px var(--pg-font-mono); font-variant-numeric:tabular-nums; }
  .pg-sm-hover-pill { position:absolute; top:12px; left:12px; z-index:3; max-width:min(360px,calc(100% - 24px)); padding:8px 11px; border:1px solid var(--pg-line-strong); border-radius:10px; background:light-dark(rgb(255 255 255 / .94),rgb(11 18 34 / .92)); color:var(--pg-text); box-shadow:0 8px 24px light-dark(rgb(15 23 42 / .10),rgb(0 0 0 / .45)); font-size:11.5px; line-height:1.45; pointer-events:none; }
  .pg-sm-hover-title { font-weight:600; color:var(--pg-text); }
  .pg-sm-hover-series { margin-top:2px; font-size:10.5px; color:var(--pg-muted); }
  .pg-sm-hover-metrics { margin-top:4px; font:500 10.5px var(--pg-font-mono); color:var(--pg-text); font-variant-numeric:tabular-nums; }
  .pg-sm-legend { position:absolute; bottom:10px; left:12px; z-index:2; display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; max-width:calc(100% - 24px); padding:5px 10px; border:1px solid var(--pg-line); border-radius:8px; background:light-dark(rgb(248 251 255 / .95),rgb(11 18 34 / .86)); color:light-dark(#334155,var(--pg-muted)); font-size:10.5px; pointer-events:none; }
  .pg-sm-legend-item { display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
  .pg-sm-legend-dot { width:7px; height:7px; border-radius:9999px; flex:none; }
  .pg-sm-legend-dot[data-series=s0] { background:var(--pg-sm-series-0); }
  .pg-sm-legend-dot[data-series=s1] { background:var(--pg-sm-series-1); }
  .pg-sm-legend-dot[data-series=s2] { background:var(--pg-sm-series-2); }
  .pg-sm-legend-dot[data-series=s3] { background:var(--pg-sm-series-3); }
  .pg-sm-legend-dot[data-series=s4] { background:var(--pg-sm-series-4); }
  .pg-sm-legend-dot[data-series=s5] { background:var(--pg-sm-series-5); }
  .pg-sm-legend-dot[data-series=sx] { background:var(--pg-sm-series-x); }
  /* Right detail panel: rail-style components */
  .pg-star-detail { display:flex; flex-direction:column; gap:14px; min-width:0; }
  .pg-star-header { display:flex; flex-direction:column; gap:9px; padding:12px 14px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-panel); }
  .pg-star-header h3 { margin:0; font-size:13.5px; font-weight:600; color:var(--pg-text); }
  .pg-star-tags { display:flex; flex-wrap:wrap; gap:5px; }
  .pg-star-tag { display:inline-flex; align-items:center; padding:2px 7px; border:1px solid var(--pg-line); border-radius:999px; background:var(--pg-inset); font-size:10.5px; color:var(--pg-muted); }
  .pg-star-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(120px,1fr)); gap:8px; margin:0; }
  .pg-star-stats > div { padding:8px 10px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-inset); text-align:center; }
  .pg-star-stats dt { font-size:10.5px; color:var(--pg-muted); }
  .pg-star-stats dd { margin:3px 0 0; font:700 15px/1.2 var(--pg-font-mono); color:var(--pg-text); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  .pg-sm-trail { display:flex; flex-direction:column; gap:10px; }
  .pg-sm-trail-head { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }
  .pg-sm-trail-head h3 { margin:0; font-size:12px; color:var(--pg-text); font-weight:600; }
  .pg-sm-trail-head small { color:var(--pg-muted); }
  .pg-sm-trail-card { display:flex; flex-direction:column; gap:8px; padding:8px 10px 10px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-panel); }
  .pg-sm-lane { width:100%; height:auto; display:block; }
  .pg-sm-step { fill:none; stroke:var(--pg-sm-running); stroke-width:1.5; opacity:.75; }
  .pg-sm-point { cursor:pointer; }
  .pg-sm-point:focus { outline:none; }
  .pg-sm-dot { fill:var(--pg-sm-card-bg); stroke:var(--pg-sm-text); stroke-width:1.4; transition:transform 180ms cubic-bezier(.22,1,.36,1); transform-box:fill-box; transform-origin:center; }
  .pg-sm-point:hover .pg-sm-dot,.pg-sm-point:focus-visible .pg-sm-dot { transform:scale(1.24); }
  .pg-sm-point[data-record=true] .pg-sm-dot { fill:var(--pg-sm-done); stroke:var(--pg-sm-done); }
  .pg-sm-point[data-selected=true] .pg-sm-dot { stroke:var(--pg-accent); stroke-width:2.5; }
  .pg-sm-point:focus-visible .pg-sm-dot { stroke:var(--pg-accent); stroke-width:3; }
  .pg-sm-record { fill:var(--pg-sm-done); }
  .pg-sm-lane-label { fill:var(--pg-sm-muted); font:500 11px var(--pg-font-mono); }
  .pg-sm-trail-axis { stroke:var(--pg-line); }
  .pg-sm-tick { fill:var(--pg-sm-muted); font:500 9px var(--pg-font-mono); font-variant-numeric:tabular-nums; }
  .pg-sm-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
  .pg-sm-metric-box { padding:8px 10px; border:1px solid var(--pg-line); border-radius:8px; background:var(--pg-inset); text-align:center; }
  .pg-sm-metric-val { font:700 15px/1.2 var(--pg-font-mono); color:var(--pg-text); font-variant-numeric:tabular-nums; }
  .pg-sm-metric-lbl { margin-top:3px; font-size:10.5px; color:var(--pg-muted); }
  .pg-sm-attempts { display:flex; flex-direction:column; gap:4px; }
  .pg-sm-attempt-row { display:flex; align-items:center; gap:6px; width:100%; padding:6px 8px; border:1px solid var(--pg-line); border-radius:7px; background:var(--pg-inset); color:var(--pg-text); font:inherit; text-align:start; cursor:pointer; transition:border-color 140ms ease,background 140ms ease; }
  .pg-sm-attempt-row:hover { background:var(--pg-hover); border-color:var(--pg-line-strong); }
  .pg-sm-attempt-row[data-active=true] { border-color:var(--pg-accent-line); background:var(--pg-accent-soft); }
  .pg-sm-attempt-id { font:600 11.5px var(--pg-font-mono); color:var(--pg-text); font-variant-numeric:tabular-nums; flex:none; }
  .pg-sm-best-pill { padding:0 5px; border-radius:4px; background:var(--pg-accent-soft); color:var(--pg-accent); font-size:10px; font-weight:600; white-space:nowrap; }
  .pg-sm-attempt-score { margin-left:auto; font:700 11.5px var(--pg-font-mono); color:var(--pg-text); font-variant-numeric:tabular-nums; white-space:nowrap; }
  @container pg-submit-page (max-width:920px) {
    .pg-star-layout { grid-template-columns:minmax(0,1fr); }
    .pg-star-detail { border-top:1px solid var(--pg-line); padding-top:14px; }
  }
  @media (prefers-reduced-motion:reduce) {
    .pg-sm-dust-dot { animation:none; }
    .pg-star,.pg-sm-sel-ring,.pg-sm-visual,.pg-sm-dot { transition:none; }
    .pg-star:hover .pg-sm-visual,.pg-star:focus-visible .pg-sm-visual,.pg-sm-point:hover .pg-sm-dot,.pg-sm-point:focus-visible .pg-sm-dot { transform:none; }
  }
`;
