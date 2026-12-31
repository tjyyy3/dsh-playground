export const homeCss = `
  .pg-home { flex:1; min-width:0; overflow:auto; padding:20px clamp(16px,3.25cqw,48px) 36px; scrollbar-width:thin; }
  .pg-home h1,.pg-home h2,.pg-home h3,.pg-home dl,.pg-home p { margin:0; }
  .pg-home h2 { font-size:16px; font-weight:650; }
  .pg-home h3 { font-size:14px; font-weight:600; }
  .pg-home-top { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(330px,1fr); gap:var(--pg-s16); }
  .pg-home-hero,.pg-home-work,.pg-home-lists > section,.pg-home-contest { min-width:0; border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); }
  .pg-home-hero { display:flex; flex-direction:column; align-items:flex-start; justify-content:space-between; gap:var(--pg-s24); padding:clamp(18px,1.9cqw,25px); background:var(--pg-grid),var(--pg-base); }
  .pg-home-hero-body { display:flex; flex-direction:column; align-items:flex-start; width:100%; min-width:0; }
  .pg-home-kicker { color:var(--pg-label); font:11px/1.5 var(--pg-font-mono); letter-spacing:.14em; }
  .pg-home-hero h1 { margin-top:10px; font-size:clamp(26px,3.15cqw,46px); line-height:1.15; letter-spacing:-.035em; }
  .pg-home .pg-home-tagline { margin-top:8px; color:var(--pg-muted); font-size:clamp(14px,1.45cqw,20px); line-height:1.45; }
  .pg-home-actions { display:flex; gap:var(--pg-s8); flex-wrap:wrap; margin-top:var(--pg-s16); }
  .pg-home .pg-home-browse-hint { margin-top:var(--pg-s8); }
  .pg-home .pg-home-stats { width:100%; display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); align-items:start; gap:10px; border-top:1px solid var(--pg-control-line); padding-top:var(--pg-s16); }
  .pg-home-stats > div { display:flex; flex-direction:column; gap:3px; }
  .pg-home-stats dt,.pg-home-work-facts dt { color:var(--pg-muted); font-size:12px; }
  .pg-home-stats dt { order:2; }
  .pg-home-stats dd { order:1; color:var(--pg-text); margin:0; font:600 clamp(13px,1.82cqw,26px)/1.15 var(--pg-font-mono); overflow-wrap:anywhere; }
  .pg-home-stats dd.pg-home-stat-status { order:3; font:12px/1.4 var(--pg-font-mono); }
  .pg-home-stats .pg-home-stat-status .pg-home-section-status { margin:2px 0 0; }
  .pg-home-section-status { display:flex; flex-wrap:wrap; align-items:center; gap:4px var(--pg-s8); margin-bottom:var(--pg-s8); color:var(--pg-muted); font:12px/1.4 var(--pg-font-mono); }
  .pg-home-placeholder { min-width:0; padding:var(--pg-s12) var(--pg-s16); border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); }
  .pg-home-placeholder .pg-home-section-status { margin:var(--pg-s8) 0 0; }
  .pg-home-work { display:flex; flex-direction:column; gap:10px; padding:var(--pg-s16); }
  .pg-home-work-head { display:flex; align-items:center; justify-content:space-between; gap:8px; border-bottom:1px solid var(--pg-control-line); padding-bottom:10px; }
  .pg-home-health-trigger.pg-button { min-height:26px; padding:0 8px; font-size:11.5px; }
  .pg-home-readiness-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .pg-home-readiness-summary { display:inline-flex; align-items:center; gap:5px; font-size:11px; color:var(--pg-muted); white-space:nowrap; }
  .pg-home-readiness-summary[data-tone=pass] { color:var(--pg-success); font-weight:550; }
  .pg-home-readiness-summary[data-tone=fail] { color:var(--pg-error); font-weight:600; }
  .pg-home-readiness-summary[data-tone=warn] { color:var(--pg-warning-text); font-weight:550; }
  .pg-home-work-kpis { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; font-variant-numeric:tabular-nums; }
  .pg-home-work-kpis > div { display:flex; flex-direction:column; gap:2px; padding:8px 10px; border:1px solid var(--pg-line); border-radius:var(--pg-r6,6px); background:var(--pg-base); }
  .pg-home-work-kpis dt { color:var(--pg-muted); font-size:11px; }
  .pg-home-work-kpis dd { margin:0; color:var(--pg-text); font:600 15px/1.25 var(--pg-font-mono); }
  .pg-home-work-latest { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 10px; border:1px solid var(--pg-line); border-radius:var(--pg-r6,6px); background:var(--pg-base); font-size:12px; color:var(--pg-muted); }
  .pg-home-work-latest strong { color:var(--pg-text); font:600 12px var(--pg-font-mono); }
  .pg-home-heatmap { --pg-hm-0:#e8edf2; --pg-hm-1:color-mix(in srgb,var(--pg-accent) 22%,var(--pg-base)); --pg-hm-2:color-mix(in srgb,var(--pg-accent) 46%,var(--pg-base)); --pg-hm-3:color-mix(in srgb,var(--pg-accent) 72%,var(--pg-base)); --pg-hm-4:var(--pg-accent); --pg-hm-stroke:rgba(23,34,46,.07); display:flex; flex-direction:column; gap:6px; padding:10px 12px; border:1px solid var(--pg-line); border-radius:var(--pg-r6,6px); background:var(--pg-base); }
  :is(.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-home-heatmap { --pg-hm-0:#171c23; --pg-hm-1:color-mix(in srgb,var(--pg-accent) 22%,#13181f); --pg-hm-2:color-mix(in srgb,var(--pg-accent) 46%,#13181f); --pg-hm-3:color-mix(in srgb,var(--pg-accent) 72%,#13181f); --pg-hm-4:var(--pg-accent); --pg-hm-stroke:rgba(255,255,255,.07); }
  .pg-home-heatmap-head { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; }
  .pg-home-heatmap-title { display:grid; align-items:center; color:var(--pg-text); font-weight:550; font-variant-numeric:tabular-nums; }
  .pg-home-heatmap-title>span,.pg-home-heatmap-title::after { grid-area:1/1; }
  .pg-home-heatmap-title::after { content:attr(data-loading-label); visibility:hidden; }
  .pg-home-heatmap-link { flex:none; padding:0; border:0; background:none; color:var(--pg-accent); font:500 11.5px var(--pg-font-body); cursor:pointer; }
  .pg-home-heatmap-link:hover { text-decoration:underline; }
  .pg-home-heatmap-scroll { overflow-x:auto; scrollbar-width:thin; padding:2px 0; }
  .pg-home-heatmap-svg { display:block; width:100%; max-width:440px; height:auto; }
  .pg-hm-label { fill:var(--pg-label); font:10px var(--pg-font-body); }
  .pg-hm-skeleton { pointer-events:none; fill:color-mix(in srgb,var(--pg-text) 9%,var(--pg-base)); stroke:var(--pg-hm-stroke); animation:pg-hm-pulse 1.6s ease-in-out infinite; }
  @keyframes pg-hm-pulse { 50% { opacity:.6; } }
  @media (prefers-reduced-motion: reduce) { .pg-hm-skeleton { animation:none; } }
  .pg-hm-cell { stroke:var(--pg-hm-stroke); stroke-width:1; shape-rendering:geometricPrecision; }
  .pg-hm-cell[data-level='0'],.pg-hm-swatch[data-level='0'] { fill:var(--pg-hm-0); background:var(--pg-hm-0); }
  .pg-hm-cell[data-level='1'],.pg-hm-swatch[data-level='1'] { fill:var(--pg-hm-1); background:var(--pg-hm-1); }
  .pg-hm-cell[data-level='2'],.pg-hm-swatch[data-level='2'] { fill:var(--pg-hm-2); background:var(--pg-hm-2); }
  .pg-hm-cell[data-level='3'],.pg-hm-swatch[data-level='3'] { fill:var(--pg-hm-3); background:var(--pg-hm-3); }
  .pg-hm-cell[data-level='4'],.pg-hm-swatch[data-level='4'] { fill:var(--pg-hm-4); background:var(--pg-hm-4); }
  .pg-home-heatmap-foot { display:flex; align-items:center; justify-content:space-between; gap:8px; color:var(--pg-label); font-size:10.5px; }
  .pg-home-heatmap-legend { display:inline-flex; align-items:center; gap:3px; }
  .pg-hm-swatch { display:inline-block; width:9px; height:9px; border-radius:2px; border:1px solid var(--pg-hm-stroke); }
  .pg-home-heatmap-signed-out { font-size:12px; }
  .pg-home-work .pg-home-actions { margin-top:auto; padding-top:2px; }
  .pg-home-saved { margin-top:4px; padding-top:var(--pg-s12); border-top:1px solid var(--pg-control-line); }
  .pg-home-saved ul { list-style:none; margin:var(--pg-s8) 0 0; padding:0; }
  .pg-home-saved li { display:flex; align-items:center; gap:var(--pg-s8); }
  .pg-home-saved .pg-button:first-child { flex:1; min-width:0; text-align:start; overflow-wrap:anywhere; }
  .pg-home-saved .pg-button:last-child { flex-shrink:0; }
  .pg-home-work-facts { display:grid; }
  .pg-home-work-facts > div { display:flex; justify-content:space-between; align-items:center; gap:10px; min-height:30px; }
  .pg-home-work-facts dd { margin:0; text-align:right; font:12px/1.45 var(--pg-font-mono); overflow-wrap:anywhere; }
  .pg-home-ready { font-size:12px; color:var(--pg-muted); }
  .pg-home-ready::before,.pg-home-contest-meta [data-status]::before { content:''; display:inline-block; width:7px; height:7px; margin-right:6px; border:1px solid currentColor; border-radius:50%; }
  .pg-home-ready::before { color:light-dark(var(--pg-success),var(--pg-info)); background:currentColor; }
  .pg-home-ready[data-running=true]::before { color:var(--pg-accent); }
  .pg-home-readiness,.pg-home-contest-list,.pg-home-lists ul { margin:0; padding:0; list-style:none; }
  .pg-home-readiness { display:grid; gap:3px; margin-top:6px; }
  .pg-home-readiness li { display:grid; grid-template-columns:22px minmax(0,1fr) auto auto; align-items:center; gap:7px; min-height:36px; border:1px solid transparent; border-radius:var(--pg-r4); padding:4px 6px; }
  .pg-home-readiness li[data-compact=true] { position:relative; min-height:28px; padding:2px 6px; }
  .pg-home-readiness li[data-state=next] { background:var(--pg-hover); }
  .pg-home-readiness li[data-check=subagent] { margin-top:4px; padding-top:7px; border-top-color:var(--pg-line); border-top-left-radius:0; border-top-right-radius:0; }
  .pg-home-readiness li[data-check=subagent][data-compact=true] { padding-top:5px; }
  .pg-home-readiness li[data-status=fail] { border-color:color-mix(in srgb,var(--pg-error) 42%,var(--pg-line)); background:color-mix(in srgb,var(--pg-error) 6%,var(--pg-base)); }
  .pg-home-readiness li[data-status=warn] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); }
  .pg-home-step { display:grid; place-items:center; width:20px; height:20px; border:1px solid var(--pg-control-line); border-radius:50%; color:var(--pg-muted); font:10px var(--pg-font-mono); }
  .pg-home-readiness li[data-optional=true] .pg-home-step { border-style:dashed; border-color:var(--pg-label); }
  .pg-home-readiness [data-state=done] .pg-home-step,.pg-home-readiness [data-status=pass] .pg-home-step { color:var(--pg-success); border-color:var(--pg-success-line); border-style:solid; }
  .pg-home-readiness [data-state=next] .pg-home-step { border-style:solid; color:var(--pg-text); }
  .pg-home-readiness [data-status=fail] .pg-home-step { border-style:solid; border-color:color-mix(in srgb,var(--pg-error) 50%,var(--pg-line)); color:var(--pg-error); }
  .pg-home-readiness [data-status=warn] .pg-home-step { border-style:solid; border-color:var(--pg-warning-line); color:var(--pg-warning); }
  .pg-home-readiness [data-status=checking] .pg-home-step { border-style:solid; border-color:var(--pg-info-line); color:var(--pg-info); }
  .pg-home-step-main { min-width:0; }
  .pg-home-readiness li[data-compact=true] .pg-home-step-main { display:flex; align-items:baseline; gap:6px; min-width:0; overflow:hidden; border-radius:var(--pg-r4); }
  .pg-home-readiness li[data-compact=true] .pg-home-step-main:focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; flex-wrap:wrap; overflow:visible; }
  .pg-home-readiness strong { font-weight:550; font-size:12px; }
  .pg-home-readiness li[data-compact=true] strong { flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-home-step-meta { flex:0 1 auto; color:var(--pg-label); font:11px/1.3 var(--pg-font-mono); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
  .pg-home-step-detail { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  .pg-home-readiness li[data-compact=true] .pg-home-step-main:focus-visible strong,.pg-home-readiness li[data-compact=true] .pg-home-step-main:focus-visible .pg-home-step-meta { white-space:normal; overflow:visible; text-overflow:clip; }
  .pg-home-readiness li[data-compact=true] .pg-home-step-main:focus-visible .pg-home-step-detail { position:static; width:auto; height:auto; overflow:visible; clip-path:none; white-space:normal; flex:1 0 100%; color:var(--pg-label); font-size:11px; line-height:1.35; overflow-wrap:anywhere; }
  .pg-home-readiness small { display:block; color:var(--pg-label); font-size:11px; line-height:1.35; overflow-wrap:anywhere; }
  .pg-home-readiness [data-status=fail] .pg-home-step-status { color:var(--pg-error); font-weight:600; }
  .pg-home-readiness [data-status=warn] .pg-home-step-status { color:var(--pg-warning-text); font-weight:550; }
  .pg-home-readiness [data-status=pass] .pg-home-step-status { color:var(--pg-success); }
  .pg-home-step-status { color:var(--pg-muted); font-size:10px; white-space:nowrap; }
  .pg-home-readiness-actions { display:flex; align-items:center; gap:4px; }
  .pg-home-readiness .pg-button { min-height:26px; padding:0 6px; font-size:11px; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; }
  .pg-home-section-head { display:flex; align-items:center; gap:var(--pg-s12); margin-bottom:var(--pg-s8); }
  .pg-home-section-head small { color:var(--pg-label); font:11px var(--pg-font-mono); }
  .pg-home-section-head button { margin-inline-start:auto; }
  .pg-home-competitions,.pg-home-lists { margin-top:var(--pg-s16); }
  .pg-home-contest-list { display:grid; grid-auto-flow:column; grid-auto-columns:max(226px,calc((100% - 24px) / 3)); gap:var(--pg-s12); overflow-x:auto; padding-bottom:3px; scrollbar-width:thin; }
  .pg-home-contest { display:grid; grid-template-rows:auto 1fr; align-items:start; gap:8px; padding:var(--pg-s12) var(--pg-s16); }
  .pg-home-contest h3 { overflow-wrap:anywhere; }
  .pg-home-contest-meta { display:flex; flex-wrap:wrap; gap:5px 12px; align-items:center; font:11px/1.4 var(--pg-font-mono); color:var(--pg-muted); }
  .pg-home-contest-meta [data-status=live] { color:var(--pg-success); }
  .pg-home-contest-meta [data-status=live]::before { background:currentColor; }
  .pg-home-contest-progress { appearance:none; width:min(180px,100%); height:3px; border:0; border-radius:3px; background:var(--pg-control-line); }
  .pg-home-contest-progress::-webkit-progress-bar { border-radius:3px; background:var(--pg-control-line); }
  .pg-home-contest-progress::-webkit-progress-value { border-radius:3px; background:var(--pg-success); }
  .pg-home-contest-progress::-moz-progress-bar { border-radius:3px; background:var(--pg-success); }
  .pg-home-contest .pg-button { justify-self:start; align-self:end; min-height:28px; }
  .pg-home-lists { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:var(--pg-s16); }
  .pg-home-lists > section { padding:var(--pg-s12) var(--pg-s16); }
  .pg-home-lists h2 { padding:1px 0 var(--pg-s8); }
  .pg-home-lists li { display:flex; justify-content:space-between; align-items:baseline; gap:var(--pg-s12); border-top:1px solid var(--pg-line); padding:6px 0; font-size:13px; }
  .pg-home-lists li > :first-child { min-width:0; overflow-wrap:anywhere; }
  .pg-home-lists li > :only-child { flex:1; }
  .pg-home-latest button { padding:0; border:0; background:none; color:var(--pg-text); text-align:start; font:inherit; cursor:pointer; }
  .pg-home-latest button:hover { color:var(--pg-info); text-decoration:underline; }
  .pg-home-latest span,.pg-home-feed time { flex:none; color:var(--pg-label); font:11px/1.4 var(--pg-font-mono); }
  .pg-home-feed li > span { color:var(--pg-muted); }
  @container (max-width:820px) { .pg-home-top { grid-template-columns:minmax(0,1fr); } .pg-home-hero { gap:var(--pg-s20); } }
  @container (max-width:620px) { .pg-home-lists { grid-auto-flow:row; } }
  @container (max-width:480px) { .pg-home .pg-home-stats { grid-template-columns:repeat(3,minmax(0,1fr)); } }
  @container (max-width:345px) { .pg-home-step-status { display:none; } }
`;
