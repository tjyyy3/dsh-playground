export const homeCss = `
  .pg-home {
    --home-gap:clamp(12px,1.3cqw,18px);
    flex:1; min-width:0; overflow:auto; padding:var(--pg-s16) clamp(12px,2.2cqw,36px) 32px;
    display:flex; flex-direction:column; gap:var(--home-gap); background:var(--pg-base);
    font-size:13px; line-height:1.5; font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
    scrollbar-width:thin; scrollbar-color:var(--pg-line-strong) transparent;
  }
  .pg-home > * { flex:none; }
  .pg-home :is(h1,h2,h3,dl,dd,p,ul,ol) { margin:0; }
  .pg-home :is(ul,ol) { list-style:none; padding:0; }
  .pg-home h2 { font-size:15px; font-weight:650; line-height:1.4; }
  .pg-home h3 { font-size:14px; font-weight:600; }
  .pg-home :is(button,summary):focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; }
  .pg-home :is(.pg-home-link,.pg-home-row-title,.pg-home-latest button,.pg-home-events button) {
    cursor:pointer; padding:0; border:0; background:none; font:inherit; font-variant-numeric:tabular-nums; color:inherit; text-align:start;
  }
  .pg-home button.pg-home-link { min-height:26px; color:var(--pg-accent); font-size:12px; font-weight:550; }
  .pg-home .pg-home-link:hover,.pg-home-latest button:hover { text-decoration:underline; text-underline-offset:3px; }
  .pg-home-grid,.pg-home-lists { display:grid; grid-template-columns:minmax(0,1.45fr) minmax(0,1fr); gap:var(--home-gap); align-items:start; }
  .pg-home-grid > div { display:grid; gap:var(--home-gap); grid-template-columns:minmax(0,1fr); }
  .pg-home-command,.pg-home-welcome,.pg-home-competitions,.pg-home-queue,.pg-home-activity,.pg-home-events,.pg-home-community {
    min-width:0; background:var(--pg-control); border:1px solid var(--pg-control-line); border-radius:var(--pg-r10);
    padding:var(--pg-s12) var(--pg-s16);
  }
  .pg-home-command,.pg-home-welcome,.pg-home-section-head,.pg-home-actions,.pg-home-telemetry,.pg-home-contest-meta,.pg-home-pulse {
    display:flex; align-items:center; flex-wrap:wrap; gap:var(--pg-s8) var(--pg-s12);
  }
  .pg-home-command,.pg-home-welcome,.pg-home-section-head { justify-content:space-between; }
  .pg-home-command { min-height:54px; box-sizing:border-box; padding-block:9px; }
  .pg-home-actions { gap:var(--pg-s8); }
  .pg-home-actions .pg-button,.pg-home-contest .pg-button { min-height:34px; font-size:13px; border-radius:var(--pg-r6); padding:5px 12px; }
  .pg-home-actions .pg-home-author { color:var(--pg-accent); background:var(--pg-accent-soft); border-color:var(--pg-accent-line); font-weight:550; }
  .pg-home-actions .pg-home-author:hover:not(:disabled) { background:color-mix(in srgb,var(--pg-accent) 12%,var(--pg-control)); border-color:var(--pg-accent); }
  .pg-home-telemetry { color:var(--pg-muted); font-size:12px; }
  .pg-home-telemetry .pg-home-link { display:inline-flex; gap:4px; align-items:center; }
  .pg-home-status { display:inline-flex; align-items:center; gap:7px; background:var(--pg-inset); padding:4px 10px; border-radius:999px; font-weight:600; }
  .pg-home-status[data-tone=ready] { color:var(--pg-success); background:var(--pg-success-soft); }
  .pg-home-status[data-tone=running] { color:var(--pg-accent); background:var(--pg-accent-soft); }
  .pg-home-status::before,.pg-home-contest-meta [data-status]::before,.pg-home-live strong::before {
    content:''; display:inline-block; flex:none; width:7px; height:7px; border-radius:50%; background:currentColor;
  }
  .pg-home-welcome { padding:clamp(16px,2.1cqw,28px); gap:var(--pg-s16); background:var(--pg-grid),var(--pg-control); }
  .pg-home-welcome h1 { font-size:clamp(19px,2cqw,26px); letter-spacing:-.02em; line-height:1.25; }
  .pg-home-welcome p { margin-top:6px; color:var(--pg-muted); }
  .pg-home-checks { width:100%; font-size:12px; color:var(--pg-muted); }
  .pg-home-checks summary { width:fit-content; cursor:pointer; font-weight:550; line-height:24px; }
  .pg-home-checks summary:hover { color:var(--pg-accent); }
  .pg-home-queue .pg-home-checks { padding-top:var(--pg-s8); border-top:1px solid var(--pg-line); }
  .pg-home .pg-home-readiness { display:grid; gap:3px; margin-top:6px; }
  .pg-home-readiness li { display:grid; grid-template-columns:22px minmax(0,1fr) auto auto; align-items:center; gap:7px; min-height:38px; border-radius:var(--pg-r4); padding:4px; }
  .pg-home-readiness li[data-state=next] { background:var(--pg-hover); }
  .pg-home-step { display:grid; place-items:center; width:20px; height:20px; border:1px dashed var(--pg-label); border-radius:50%; font:11px var(--pg-font-mono); }
  .pg-home-readiness [data-state=done] .pg-home-step { color:var(--pg-success); border-style:solid; }
  .pg-home-readiness [data-state=next] .pg-home-step { border-style:solid; color:var(--pg-text); }
  .pg-home-readiness strong { font-weight:550; color:var(--pg-text); }
  .pg-home-readiness small { display:block; font-size:12px; }
  .pg-home-readiness .pg-button { min-height:28px; padding:0 8px; font-size:12px; }
  .pg-home-section-head { min-height:28px; margin-bottom:var(--pg-s8); }
  .pg-home-section-status,.pg-home-hint { display:flex; flex-wrap:wrap; align-items:center; gap:4px var(--pg-s8); color:var(--pg-muted); font-size:12px; }
  .pg-home-section-status { font-size:11px; }
  .pg-home-hint,.pg-home-competitions > .pg-home-section-status { padding:4px 0 var(--pg-s8); }
  .pg-home-contest { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:var(--pg-s12); border-top:1px solid var(--pg-line); padding:12px 0; }
  .pg-home-contest:last-child { padding-bottom:4px; }
  .pg-home-contest .pg-button { min-height:30px; padding:4px 10px; font-size:12px; }
  .pg-home-contest-meta { gap:4px 12px; font-size:12px; color:var(--pg-muted); margin-top:4px; }
  .pg-home-contest-meta [data-status] { display:inline-flex; gap:6px; align-items:center; color:var(--pg-info); }
  .pg-home-contest-meta [data-status=live] { color:var(--pg-success); }
  .pg-home-contest-progress {
    --bar-color:var(--pg-label); display:block; appearance:none; width:100%; height:4px; margin-top:9px; border:0;
    border-radius:3px; overflow:hidden; background:var(--pg-line);
  }
  .pg-home-contest-progress[data-personal=true] { --bar-color:var(--pg-accent); }
  .pg-home-contest-progress::-webkit-progress-bar { background:var(--pg-line); }
  .pg-home-contest-progress::-webkit-progress-value { border-radius:3px; background:var(--bar-color); }
  .pg-home-contest-progress::-moz-progress-bar { border-radius:3px; background:var(--bar-color); }
  .pg-home-queue li,.pg-home-events li { position:relative; border-top:1px solid var(--pg-line); }
  .pg-home-queue li,.pg-home-events li button { display:flex; gap:10px; align-items:center; min-height:44px; }
  .pg-home-queue li:hover,.pg-home-events li:hover { background:var(--pg-hover); }
  .pg-home-queue .pg-home-row-title,.pg-home-events button > span:nth-child(2) {
    flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis;
  }
  .pg-home-queue .pg-home-row-title { font-weight:550; }
  .pg-home-row-title::after { content:''; position:absolute; inset:0; }
  .pg-home-queue .pg-bookmark { position:relative; color:var(--pg-accent); }
  .pg-home-row-meta { display:flex; align-items:center; justify-content:flex-end; gap:4px 8px; font-size:12px; flex-wrap:wrap; color:var(--pg-label); }
  .pg-home-events li button { width:100%; }
  .pg-home-events button > span:first-child { color:var(--pg-label); font:12px var(--pg-font-mono); }
  .pg-home-events button > span[data-tone=running],.pg-home-row-meta [data-tone=running] { color:var(--pg-accent); font:550 12px var(--pg-font-body); }
  .pg-home-score { font-size:12px; line-height:1.5; font-weight:600; border-radius:var(--pg-r4); padding:2px 7px; color:var(--pg-success); background:var(--pg-success-soft); }
  .pg-home [data-tone=error] { color:var(--pg-error); background:color-mix(in srgb,var(--pg-error) 8%,var(--pg-control)); }
  .pg-home [data-tone=warning] { color:var(--pg-warning); background:var(--pg-warning-soft); }
  .pg-home-calendar { color:var(--pg-label); font-size:11px; padding:4px 0 12px; }
  .pg-home-heatmap { display:grid; grid-template-columns:auto repeat(7,minmax(0,1fr)); align-items:center; text-align:center; gap:4px; }
  .pg-home-heatmap time { font-family:var(--pg-font-mono); margin-right:4px; }
  .pg-home-heatmap svg { display:block; width:100%; height:18px; border-radius:3px; }
  .pg-home-heatmap svg:hover { outline:1px solid var(--pg-text); outline-offset:1px; }
  .pg-home-calendar [data-level="0"] { color:var(--pg-line); }
  .pg-home-calendar [data-level="1"] { color:color-mix(in srgb,var(--pg-accent) 32%,var(--pg-line)); }
  .pg-home-calendar [data-level="2"] { color:color-mix(in srgb,var(--pg-accent) 64%,var(--pg-line)); }
  .pg-home-calendar [data-level="3"] { color:var(--pg-accent); }
  .pg-home-legend,.pg-home-legend span { display:flex; align-items:center; gap:5px; }
  .pg-home-legend { gap:10px; flex-wrap:wrap; margin-top:8px; }
  .pg-home-legend span:first-child { margin-inline-end:auto; }
  .pg-home-legend i { width:10px; height:10px; border-radius:2px; background:currentColor; }
  .pg-home-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; }
  .pg-home-metrics > div { display:flex; flex-direction:column; justify-content:space-between; border:1px solid var(--pg-line); border-radius:var(--pg-r6); background:var(--pg-inset); padding:8px 6px; text-align:center; }
  .pg-home-metrics dt { color:var(--pg-muted); font-size:12px; }
  .pg-home-metrics dd { margin-top:4px; font-size:19px; line-height:1.25; font-weight:650; }
  .pg-home-community { padding-block:10px; }
  .pg-home:has(.pg-home-pulse [aria-expanded=false]) { scroll-padding-block-end:var(--home-pulse-space,80px); }
  .pg-home-community:has(.pg-home-pulse [aria-expanded=false]) { position:sticky; bottom:0; z-index:1; }
  .pg-home-pulse { font-size:12px; column-gap:var(--pg-s16); }
  .pg-home-stats,.pg-home-stats > div,.pg-home-live,.pg-home-live strong { display:flex; align-items:center; gap:5px; }
  .pg-home-stats { gap:6px 14px; flex-wrap:wrap; }
  .pg-home-stats > div { flex-wrap:wrap; }
  .pg-home-stats dt { color:var(--pg-muted); }
  .pg-home-stats dd:first-of-type { order:-1; font-weight:650; font-size:13px; }
  .pg-home-live { flex:1 1 166px; min-width:0; gap:9px; border-inline-start:1px solid var(--pg-line); padding-inline-start:var(--pg-s16); }
  .pg-home-live strong { flex:none; font-weight:550; color:var(--pg-label); }
  .pg-home-live strong[data-live=true] { color:var(--pg-success); }
  .pg-home-live > span { color:var(--pg-muted); overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  @keyframes pg-home-live-pulse { 50% { opacity:.42; } }
  @media (prefers-reduced-motion:no-preference) {
    .pg-home-live [data-live=true]::before { animation:pg-home-live-pulse 2s ease-in-out infinite; }
  }
  .pg-home-lists { grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr)); gap:var(--pg-s24); margin-top:10px; padding:14px 0 4px; border-top:1px solid var(--pg-control-line); }
  .pg-home-lists h2 { margin-bottom:8px; }
  .pg-home-lists li { display:flex; justify-content:space-between; align-items:baseline; gap:var(--pg-s12); border-top:1px solid var(--pg-line); padding:8px 0; }
  .pg-home-lists li > :first-child { min-width:0; }
  .pg-home-latest span,.pg-home-feed time { color:var(--pg-label); font-size:12px; flex:none; max-width:40%; }
  .pg-home-feed li > span { color:var(--pg-muted); }
  @container (960px <= width < 1120px) {
    .pg-home-stats > div { flex-direction:column; align-items:start; gap:0; }
  }
  @container (width < 1060px) {
    .pg-home-actions .pg-button { padding-inline:9px; font-size:12px; }
    .pg-home-telemetry,.pg-home-actions,.pg-home-pulse { column-gap:8px; }
    .pg-home-live { border:0; padding:0; }
    .pg-home-stats { column-gap:10px; }
  }
  @container (width < 960px) {
    .pg-home { --home-pulse-space:110px; }
    .pg-home-grid,.pg-home-lists { grid-template-columns:minmax(0,1fr); }
    .pg-home-stats { flex-basis:100%; justify-content:space-between; }
  }
  @container (width < 620px) {
    .pg-home { padding:12px; --home-pulse-space:166px; }
    .pg-home-command,.pg-home-welcome,.pg-home-competitions,.pg-home-queue,.pg-home-activity,.pg-home-events,.pg-home-community { padding-inline:12px; }
    .pg-home-actions { width:100%; }
    .pg-home-actions .pg-button { flex:1 0 auto; max-width:100%; }
    .pg-home-queue li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; padding-block:8px; min-height:0; }
    .pg-home-queue .pg-home-row-title { white-space:normal; }
    .pg-home-row-meta { grid-column:1; justify-content:start; }
    .pg-home-queue .pg-bookmark { grid-column:2; grid-row:1 / 3; }
    .pg-home-metrics dt { font-size:11px; }
    .pg-home-stats { justify-content:start; }
    .pg-home-readiness li { grid-template-columns:22px minmax(0,1fr) auto; }
    .pg-home-readiness .pg-button { grid-column:2 / -1; justify-self:start; }
  }
  @container (width < 400px) {
    .pg-home-contest { grid-template-columns:minmax(0,1fr); gap:8px; }
    .pg-home-contest .pg-button { justify-self:start; }
    .pg-home-live { flex-basis:100%; }
    .pg-home-heatmap { font-size:10px; }
    .pg-home-events li button { flex-wrap:wrap; }
  }
`;
