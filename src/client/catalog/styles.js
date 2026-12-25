const catalogCss = `
  .pg-workbench.pg-workbench-catalog{padding:0;overflow:hidden}
  .pg-workbench-catalog .pg-workbench-inner,.pg-workbench-catalog .pg-workbench-grid,.pg-workbench-catalog .pg-workbench-column{height:100%;max-width:none;margin:0;min-height:0}
  .pg-workbench-catalog .pg-workbench-grid{align-items:stretch}
  .pg-workbench .pg-guide.pg-catalog{container-type:inline-size;display:grid;grid-template-columns:minmax(0,248px) minmax(0,1fr);margin:0;padding:0;border:0;border-radius:0;background:var(--pg-base);height:100%;min-height:0}
  .pg-catalog-sidebar,.pg-catalog-main{overflow:auto;scrollbar-width:thin;scrollbar-color:var(--pg-line) transparent;min-width:0}
  .pg-catalog-sidebar{padding:18px 12px;background:var(--pg-bar);border-right:1px solid var(--pg-line)}
  .pg-catalog-caption{margin:0 10px 12px;font:10.5px/1.5 var(--pg-font-mono);color:var(--pg-label);letter-spacing:.08em}
  .pg-catalog-competitions{display:grid;gap:4px}
  .pg-catalog-divider{width:100%;height:0;margin:4px 0;border:0;border-top:1px solid var(--pg-line)}
  .pg-catalog-mobile-select{display:none}
  .pg-catalog-competition{display:flex;align-items:center;gap:10px;min-width:0;padding:9px 10px;min-height:52px;border:1px solid transparent;border-radius:var(--pg-r6);background:none;color:var(--pg-text);font:inherit;text-align:start;cursor:pointer}
  .pg-catalog-competition:hover,.pg-catalog-competition[aria-pressed=true]{background:var(--pg-hover);border-color:var(--pg-control-line)}
  .pg-catalog-competition:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-2px}
  .pg-catalog-competition strong,.pg-catalog-competition small{display:block;line-height:1.3;overflow-wrap:anywhere}
  .pg-catalog-competition strong{font-size:13px;font-weight:500}
  .pg-catalog-competition small{color:var(--pg-label);font-size:11.5px}
  .pg-catalog-dot{box-sizing:border-box;width:7px;height:7px;flex:none;border:1px solid var(--pg-label);border-radius:100%}
  .pg-catalog-dot[data-state=live]{background:var(--pg-success);border-color:var(--pg-success)}
  .pg-catalog-dot[data-state=upcoming]{background:var(--pg-info);border-color:var(--pg-info)}
  .pg-catalog-main{box-sizing:border-box;width:100%;max-width:1192px;margin:0 auto;padding:22px 44px 40px}
  .pg-catalog .pg-competition-info{gap:14px 24px;margin:0 0 18px;padding:18px 20px;min-height:57px;border:1px solid var(--pg-line);border-radius:12px;background:var(--pg-panel)}
  .pg-competition-summary{flex:1 1 250px;min-width:0}
  .pg-competition-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .pg-competition-title h2{font-size:22px;letter-spacing:-.01em}
  .pg-competition-title .pg-badge{border:0;padding:0;font-size:12px}
  .pg-competition-title .pg-badge[data-tone=success]::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
  .pg-catalog .pg-competition-time{margin:3px 0 0;font:12px/1.5 var(--pg-font-mono)}
  .pg-catalog-period-select{min-width:0;max-width:100%}
  .pg-catalog-periods{display:flex;flex-wrap:wrap;padding:2px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-base)}
  .pg-catalog-periods .pg-button{min-height:var(--pg-h30);padding:0 12px;border:0;border-radius:var(--pg-r4);color:var(--pg-muted);font-size:12.5px}
  .pg-catalog-periods .pg-button[aria-pressed=true]{background:var(--pg-control-line);color:var(--pg-text)}
  .pg-catalog-deadline{display:flex;align-items:baseline;gap:6px;font-size:12px;color:var(--pg-muted)}
  .pg-catalog-deadline strong{font-family:var(--pg-font-mono);font-size:26px;font-weight:500;color:var(--pg-accent)}
  .pg-catalog-deadlines{display:grid;gap:6px;margin:12px 0 0;padding:10px 12px;border:1px solid var(--pg-line);border-radius:var(--pg-r8);background:var(--pg-panel)}
  .pg-catalog-deadline-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 10px;font-size:12px;color:var(--pg-text)}
  .pg-catalog-deadline-head-main{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;min-width:0}
  .pg-catalog-deadline-heading{margin:0;font:600 12.5px/1.4 var(--pg-font-title);color:var(--pg-text)}
  .pg-catalog-deadline-summary{color:var(--pg-muted);font-size:11px}
  .pg-catalog .pg-catalog-deadline-toggle{flex:none;display:inline-flex;align-items:center;min-height:28px;padding:4px 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-panel);color:var(--pg-muted);font:500 11.5px var(--pg-font-body);cursor:pointer}
  .pg-catalog .pg-catalog-deadline-toggle:hover{background:var(--pg-hover);color:var(--pg-text)}
  .pg-catalog .pg-catalog-deadline-toggle:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-catalog-deadline-lists{display:grid;gap:6px;min-width:0}
  .pg-catalog-deadline-group{display:flex;align-items:flex-start;gap:8px;min-width:0}
  .pg-catalog-deadline-kind{flex:none;min-height:28px;margin-top:4px;display:inline-flex;align-items:center;padding:0 6px;border-radius:var(--pg-r4);background:var(--pg-inset);color:var(--pg-muted);font:11px/1 var(--pg-font-mono)}
  /* One row that scrolls sideways, so the rail stays two rows tall in a narrow panel; the 4px keeps the focus ring
     unclipped, the extra 12px on the right keeps the last chip clear of the fade that hints at more to scroll. */
  .pg-catalog .pg-catalog-deadline-list{display:flex;flex-wrap:nowrap;flex:1;gap:6px;min-width:0;margin:-4px;padding:4px 12px 4px 4px;overflow-x:auto;list-style:none;scrollbar-width:thin;-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 14px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 14px),transparent)}
  .pg-catalog .pg-catalog-deadline-list>li{flex:0 0 auto;min-width:0;max-width:min(100%,340px)}
  .pg-catalog .pg-deadline-chip{display:inline-flex;align-items:center;gap:8px;min-height:28px;max-width:100%;padding:3px 10px 3px 8px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-base);color:var(--pg-text);font-size:12px;text-align:start;cursor:pointer}
  .pg-catalog .pg-deadline-chip:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-deadline-when{display:inline-flex;flex:none;align-items:baseline;gap:3px;font-size:11px;white-space:nowrap;color:var(--pg-muted)}
  .pg-deadline-when strong{font:500 13px/1 var(--pg-font-mono);color:var(--pg-text)}
  .pg-deadline-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pg-catalog .pg-deadline-chip[data-kind=start]{border-color:var(--pg-info-line);background:var(--pg-info-soft)}
  .pg-catalog .pg-deadline-chip[data-kind=start] .pg-deadline-when strong{color:var(--pg-info)}
  .pg-catalog .pg-deadline-chip[data-urgent=true]{border-color:var(--pg-warning-line);background:var(--pg-warning-soft)}
  .pg-deadline-chip[data-urgent=true] .pg-deadline-when{color:var(--pg-warning-text)}
  .pg-deadline-chip[data-urgent=true] .pg-deadline-when strong{color:var(--pg-warning)}
  .pg-catalog .pg-deadline-chip:hover{background:var(--pg-hover);border-color:var(--pg-input-outline)}
  .pg-catalog .pg-deadline-chip[data-kind=start]:hover{background:var(--pg-info-soft);border-color:var(--pg-info)}
  .pg-catalog .pg-deadline-chip[data-urgent=true]:hover{background:var(--pg-warning-soft);border-color:var(--pg-warning)}
  .pg-catalog-incomplete{display:flex;flex:1 0 100%;align-items:center;gap:8px}
  .pg-catalog-open.pg-button{min-height:34px;padding:4px 12px;border-radius:var(--pg-r6);font-size:12.5px}
  .pg-catalog-open::after{content:' ↗'}
  .pg-catalog-toolbar{display:flex;flex-wrap:wrap;align-items:flex-start;gap:10px;margin-bottom:18px}
  .pg-catalog-search{position:relative;flex:1 1 300px;min-width:0}
  .pg-catalog-search::before{content:"";position:absolute;left:14px;top:14px;width:8px;height:8px;border:1px solid var(--pg-label);border-radius:50%;pointer-events:none}
  .pg-catalog-search::after{content:"";position:absolute;left:22px;top:23px;width:5px;height:1px;background:var(--pg-label);transform:rotate(45deg);pointer-events:none}
  .pg-catalog-search .pg-input{width:100%;min-height:40px;padding-inline-start:36px;font-size:14px}
  .pg-catalog .pg-catalog-filters{margin:0;gap:10px;flex:0 1 auto}
  .pg-catalog .pg-filter{position:relative;flex:0 0 auto;min-width:0;display:flex;align-items:center}
  .pg-catalog .pg-filter:has(select)>span{position:absolute;left:12px;pointer-events:none}
  .pg-catalog .pg-filter select{min-height:40px;min-width:132px;padding-inline-start:47px;font-size:12.5px}
  .pg-catalog .pg-filter-discipline select{min-width:184px;max-width:220px}
  .pg-catalog .pg-filter-other{display:grid;flex:1 0 100%;order:1}
  .pg-catalog .pg-filter-check{min-height:38px;flex:0 0 auto;padding:0 12px;gap:8px;background:var(--pg-control);border:1px solid var(--pg-control-line);border-radius:var(--pg-r8);cursor:pointer}
  .pg-catalog .pg-filter-check input{appearance:none;position:relative;width:28px;height:16px;margin:0;background:var(--pg-control-line);border-radius:999px;cursor:pointer}
  .pg-catalog .pg-filter-check input::before{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:100%;background:var(--pg-muted)}
  .pg-catalog .pg-filter-check input:checked{background:var(--pg-accent)}
  .pg-catalog .pg-filter-check input:checked::before{left:14px;background:var(--pg-inset)}
  .pg-catalog .pg-filter-check input:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-filter-star{display:inline-flex;align-items:center;color:#F59E0B}
  .pg-catalog-saved-empty{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding-block:12px}
  .pg-overview-empty{display:grid;gap:12px;margin:0 0 18px;padding:18px 20px;border-color:var(--pg-line);background:var(--pg-panel)}
  .pg-overview-empty-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .pg-overview-empty-time{margin:0;font:12px/1.5 var(--pg-font-mono)}
  .pg-overview-summary{margin:0;font-size:14px;line-height:1.65;color:var(--pg-text);overflow-wrap:anywhere}
  .pg-overview-empty .pg-note{margin:0}
  .pg-overview-empty .pg-actions{margin-top:4px}
  .pg-catalog .pg-catalog-groups{margin:0;gap:6px}
  .pg-catalog .pg-group-chip{min-height:30px;border-radius:var(--pg-r6);background:var(--pg-control);color:var(--pg-muted);padding:4px 11px;font-size:12.5px}
  .pg-catalog .pg-group-chip[aria-pressed=true]{background:var(--pg-accent);color:var(--pg-on-accent)}
  .pg-catalog .pg-group-count{font-family:var(--pg-font-mono);font-size:10.5px}
  .pg-catalog-stats{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:16px 0 18px;color:var(--pg-label);font:11px/1.5 var(--pg-font-mono)}
  .pg-catalog .pg-catalog-count{margin:0;font:inherit;color:inherit}
  .pg-catalog-stats-line{flex:1;border-top:1px solid var(--pg-line)}
  .pg-catalog .pg-catalog-refresh{min-height:20px;padding:1px 6px;font-size:11px;color:var(--pg-muted)}
  .pg-catalog-loading{display:flex;align-items:center;gap:8px;margin:0 0 10px;padding:6px 10px;border:1px solid var(--pg-line);border-radius:var(--pg-r6);background:var(--pg-panel);font-size:12px;color:var(--pg-muted)}
  .pg-catalog .pg-challenge-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;transition:opacity .15s ease}
  .pg-catalog .pg-challenge-grid.is-placeholder{opacity:.52;pointer-events:none}
  .pg-catalog .pg-challenge-skeleton{min-width:0;min-height:224px;display:flex;flex-direction:column;gap:12px;margin:0;padding:16px;pointer-events:none;border-color:var(--pg-line);background:var(--pg-panel)}
  .pg-skeleton-row{display:flex;align-items:center;justify-content:space-between;gap:10px}
  .pg-skeleton-bar{display:block;height:12px;border-radius:var(--pg-r4);background:linear-gradient(90deg,var(--pg-control) 25%,var(--pg-hover) 50%,var(--pg-control) 75%);background-size:200% 100%;animation:pg-shimmer 1.4s ease-in-out infinite}
  .pg-skeleton-bar.is-title{height:18px;width:78%;margin-top:4px}
  .pg-skeleton-bar.is-meta{width:54%}
  .pg-skeleton-bar.is-short{width:34%}
  .pg-skeleton-bar.is-pill{width:52px;height:18px;border-radius:999px}
  .pg-skeleton-bar.is-action{width:88px;height:32px;border-radius:var(--pg-r6);margin-top:auto}
  @keyframes pg-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
  @media (prefers-reduced-motion:reduce){.pg-skeleton-bar{animation:none;background:var(--pg-control)}}
  .pg-catalog .pg-challenge{min-width:0;min-height:224px;display:flex;flex-direction:column;margin:0;padding:16px}
  .pg-catalog .pg-challenge-head{flex-wrap:nowrap;gap:8px}
  .pg-challenge-head .pg-challenge-id{flex:1;min-width:0}
  .pg-catalog .pg-challenge h3{font-size:16px;margin:10px 0 0}
  .pg-challenge-id{overflow-wrap:anywhere;color:var(--pg-label);font:11px/1.5 var(--pg-font-mono)}
  .pg-challenge-id .pg-button{min-height:0;padding:0;border:0;font:inherit;color:inherit;overflow-wrap:anywhere;text-align:start}
  .pg-catalog .pg-challenge-meta{margin:2px 0 10px;font-size:12.5px;color:var(--pg-muted)}
  .pg-challenge-facts,.pg-challenge-facts>span{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
  .pg-challenge-facts{gap:16px;font-size:12px;color:var(--pg-muted)}
  .pg-challenge-facts strong{font-weight:500;color:var(--pg-text)}
  .pg-challenge-meter{display:flex;gap:2px}
  .pg-challenge-meter i{width:5px;height:12px;border-radius:1px;background:var(--pg-control-line)}
  .pg-challenge-meter i[data-filled=true]{background:var(--pg-text)}
  .pg-challenge-progress-group{display:grid;gap:4px;margin:12px 0 10px;padding:8px 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-base);color:var(--pg-text)}
  .pg-catalog .pg-challenge-progress{display:flex;align-items:center;gap:8px;margin:0}
  .pg-challenge-progress-group:has(.pg-challenge-progress + .pg-challenge-progress){gap:2px;margin-block:8px 4px;padding-block:4px}
  .pg-challenge-progress-group:has(.pg-challenge-progress + .pg-challenge-progress) .pg-challenge-progress{line-height:17px}
  .pg-challenge-progress::before{content:"";width:7px;height:7px;flex:none;border-radius:50%;background:var(--pg-label)}
  .pg-challenge-progress[data-tone=running]::before{background:var(--pg-success)}
  .pg-challenge-progress[data-tone=result]::before{background:var(--pg-text)}
  .pg-catalog .pg-challenge .pg-actions{margin-top:auto;padding-top:6px}
  .pg-catalog .pg-actions .pg-button{min-height:34px;padding:4px 12px;border-radius:var(--pg-r6);font-size:12.5px}
  .pg-catalog .pg-badge[data-tone=open]{border-color:var(--pg-success-line)}
  .pg-lifecycle-notice{margin:10px 0 0;padding:7px 10px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r6);background:var(--pg-inset);color:var(--pg-muted);font-size:12px;line-height:1.45}
  .pg-lifecycle-notice[data-lifecycle=unstarted]{border-color:var(--pg-warning-line);background:var(--pg-warning-soft);color:var(--pg-warning-text)}
  @container (max-width:1230px){
    .pg-catalog-main{padding-inline:24px}
    .pg-catalog .pg-challenge-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  @container (max-width:790px){
    .pg-catalog-sidebar{padding:12px 8px}
    .pg-catalog .pg-challenge-grid{grid-template-columns:1fr}
    .pg-catalog-main{padding-inline:16px}
  }
  @media(max-width:760px){
    .pg-workbench .pg-guide.pg-catalog{display:block;overflow:auto;height:100%}
    .pg-catalog .pg-catalog-main{overflow:visible}
    .pg-catalog-sidebar{border:0;border-bottom:1px solid var(--pg-line)}
    .pg-catalog-caption,.pg-catalog-competitions,.pg-catalog-periods{display:none}
    .pg-catalog-mobile-select{display:block;max-width:100%}
    .pg-catalog .pg-catalog-filters{flex-wrap:wrap}
  }
`;

const challengeDetailCss = `
  .pg-drawer-backdrop{position:fixed;inset:0;top:var(--dsh-frame-top-clearance,0px);z-index:40;display:flex;justify-content:flex-end;background:rgba(15,23,42,.36)}
  .pg-drawer{box-sizing:border-box;width:min(640px,100vw);height:100%;overflow:auto;background:var(--pg-base);color:var(--pg-text);box-shadow:-12px 0 30px rgba(15,23,42,.18)}
  .pg-drawer-backdrop[data-drawer=challenge]{background:rgba(4,5,7,.66);padding:0}
  .pg-challenge-drawer.pg-drawer{width:min(640px,100%);height:100%;padding:0;display:flex;flex-direction:column;overflow:hidden;border:0;border-inline-start:1px solid var(--pg-line);border-radius:0;background:var(--pg-base);box-shadow:none}
  .pg-detail-top{display:flex;flex:none;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--pg-line)}
  .pg-detail-id,.pg-detail-copy-status{font:12px/1.5 var(--pg-font-mono);color:var(--pg-muted);overflow-wrap:anywhere}
  .pg-detail-copy-status{flex:1}
  .pg-detail-copy.pg-button{min-height:28px;width:28px;padding:0;border-color:transparent;color:var(--pg-label)}
  .pg-detail-copy-icon{display:inline-block;position:relative;width:8px;height:8px;border:1px solid currentColor;border-radius:2px}
  .pg-detail-copy-icon::before{content:"";position:absolute;top:-4px;left:-4px;width:7px;height:7px;border:solid currentColor;border-width:1px 0 0 1px;border-radius:2px}
  .pg-challenge-drawer .pg-drawer-close{min-width:66px;min-height:32px;font-size:12.5px;flex:none}
  .pg-detail-heading{display:grid;flex:none;gap:12px;padding:18px 22px 0}
  .pg-challenge-drawer .pg-drawer-title{font-size:24px;font-weight:600;letter-spacing:-.015em;line-height:1.3}
  .pg-detail-facts,.pg-detail-tags{display:flex;flex-wrap:wrap;gap:6px}
  .pg-detail-facts .pg-badge{min-height:22px;padding:0 8px;font-size:12px}
  .pg-detail-facts .pg-badge[data-tone=open]{border-color:var(--pg-success-line)}
  .pg-detail-lifecycle-notice{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r8);background:var(--pg-inset);color:var(--pg-muted);font-size:12.5px;line-height:1.55;overflow-wrap:anywhere}
  .pg-detail-lifecycle-notice[data-lifecycle=unstarted]{border-color:var(--pg-warning-line);background:var(--pg-warning-soft);color:var(--pg-warning-text)}
  .pg-detail-nav{display:flex;gap:2px;flex:none;margin-top:15px;padding:0 12px;overflow-x:auto;border-bottom:1px solid var(--pg-line)}
  .pg-detail-nav .pg-button{min-height:42px;padding:0 10px;border:0;border-bottom:2px solid transparent;border-radius:0;white-space:nowrap;color:var(--pg-muted);background:transparent}
  .pg-detail-nav .pg-button[aria-current=location]{border-bottom:2px solid var(--pg-accent);color:var(--pg-text);font-weight:600}
  .pg-detail-nav .pg-button:hover{color:var(--pg-text);background:var(--pg-hover)}
  .pg-detail-nav .pg-button:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-3px}
  .pg-detail-body{position:relative;box-sizing:border-box;flex:1;min-height:0;overflow:auto;padding:18px 22px 28px;scrollbar-width:thin;scrollbar-color:var(--pg-line) transparent}
  .pg-detail-body:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-3px}
  .pg-detail-body>[data-section]+[data-section]{padding-top:32px}
  .pg-detail-section-head{display:flex;align-items:center;gap:12px;margin:0 0 16px;color:var(--pg-text);font-size:16px;line-height:1.5;font-weight:600}
  .pg-detail-section-head::after{content:"";flex:1;border-top:1px solid var(--pg-line)}
  .pg-challenge-drawer .pg-detail-summary{margin:0 0 18px;color:var(--pg-text);font-size:14.5px;line-height:1.7}
  .pg-detail-section{margin:0 0 18px}
  .pg-detail-rule{display:flex;align-items:center;gap:8px;margin:0 0 10px;color:var(--pg-label);font-size:12px;line-height:1.5;font-weight:600}
  .pg-detail-rule::after{content:"";flex:1;border-top:1px solid var(--pg-line)}
  .pg-detail-note{display:flex;align-items:flex-start;gap:9px;margin:0 0 16px;padding:0;border:0;color:var(--pg-muted);font-size:12.5px;line-height:1.7;overflow-wrap:anywhere}
  .pg-detail-note>span{color:var(--pg-label)}
  .pg-detail-progress-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:10px}
  .pg-detail-progress{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:10px;margin:0}
  .pg-detail-progress>div{display:flex;flex-direction:column;gap:3px;padding:8px 0;border:0;border-bottom:1px solid var(--pg-line)}
  .pg-detail-progress dt{order:1;color:var(--pg-muted);font-size:12px}
  .pg-detail-progress dd{margin:0;font:20px/1.35 var(--pg-font-mono)}
  .pg-detail-tags,.pg-detail-resources{margin:0;padding:0;list-style:none}
  .pg-detail-resources{display:grid;gap:0}
  .pg-detail-resources li{padding:12px 0;border:0;border-bottom:1px solid var(--pg-line);border-radius:0;font-size:13px;line-height:1.7;overflow-wrap:anywhere}
  .pg-statement,.pg-statement-body{box-sizing:border-box;margin:0;padding:0;border:0;border-radius:0;background:transparent;overflow-wrap:anywhere;font:inherit;font-size:14px;line-height:1.7}
  .pg-statement{white-space:pre-wrap}
  .pg-statement-body{color:var(--pg-text);opacity:1}
  .pg-challenge-drawer .pg-statement-body :is(h1,h2,h3,h4,h5,h6,p,li,strong,em,span,td,th,pre,code,.katex,.katex *){color:var(--pg-text);opacity:1}
  .pg-challenge-drawer .pg-statement-body a{color:var(--pg-accent)}
  .pg-challenge-drawer .pg-statement-body blockquote{color:var(--pg-muted)}
  .pg-detail-footer{position:relative;z-index:2;display:flex;flex:none;flex-wrap:wrap;align-items:center;gap:8px;padding:14px 18px;border-top:1px solid var(--pg-line);background:var(--pg-panel)}
  .pg-detail-footer .pg-button{min-height:var(--pg-h42);white-space:normal}
  .pg-detail-footer .pg-primary{flex:1 1 200px}
  .pg-detail-primary-group{position:relative;display:flex;flex:1 1 250px;min-width:0;align-items:center;gap:8px}
  .pg-detail-primary-group .pg-primary{flex:1 1 0;min-width:0}
  .pg-detail-dispatch{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:0}
  .pg-detail-dispatch-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pg-detail-dispatch:not(:is(:disabled,[aria-disabled=true]))::after{content:' →'}
  .pg-detail-dispatch::after{flex:none}
  .pg-detail-more{flex:none}
  .pg-detail-footer .pg-detail-more-trigger{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:var(--pg-h42);min-width:var(--pg-h42);min-height:var(--pg-h42);padding:0;border-color:var(--pg-control-line);background:var(--pg-control);color:var(--pg-muted)}
  .pg-detail-footer .pg-detail-more-trigger:hover:not(:disabled),.pg-detail-footer .pg-detail-more-trigger[aria-expanded=true]{background:var(--pg-hover);border-color:var(--pg-line-strong);color:var(--pg-text)}
  .pg-detail-footer .pg-detail-more-trigger:disabled{background:var(--pg-hover);border-color:var(--pg-control-line);color:var(--pg-label)}
  .pg-detail-more-menu{position:absolute;inset-inline-end:0;bottom:calc(100% + 8px);z-index:10;box-sizing:border-box;width:max-content;min-width:min(248px,100%);max-width:min(304px,100%);display:grid;gap:2px;padding:5px;border:1px solid var(--pg-line-strong);border-radius:var(--pg-r10);background:var(--pg-panel);box-shadow:0 12px 28px light-dark(rgba(15,23,42,.14),rgba(0,0,0,.48))}
  .pg-detail-more-sep{height:1px;margin:3px 6px;background:var(--pg-line)}
  .pg-detail-more-item{box-sizing:border-box;display:grid;gap:2px;width:100%;padding:9px 11px;border:0;border-radius:var(--pg-r6);background:transparent;color:var(--pg-text);font:inherit;text-align:start;cursor:pointer}
  .pg-detail-more-item:hover:not(:disabled){background:var(--pg-hover)}
  .pg-detail-more-menu .pg-detail-more-item:focus-visible{outline:2px solid var(--pg-accent);outline-offset:-2px}
  .pg-detail-more-item:disabled{color:var(--pg-label);cursor:default}
  .pg-detail-more-item-title{font-size:13px;font-weight:500;line-height:1.4;color:inherit}
  .pg-detail-more-item-desc{font-size:11.5px;line-height:1.45;color:var(--pg-muted)}
  .pg-detail-footer .pg-detail-web{min-width:122px;border-color:transparent}
  .pg-detail-footer .pg-detail-discuss{border-color:transparent;color:var(--pg-muted)}
  .pg-detail-web::after,.pg-detail-discuss::after{content:' ↗'}
  .pg-detail-footer>.pg-button:last-child:not(.pg-primary){color:var(--pg-muted)}
  @media(max-height:560px){
    .pg-detail-heading{max-height:42%;overflow-y:auto;padding-top:12px;gap:8px}
    .pg-detail-nav{margin-top:8px}
  }
  @media(max-width:600px){
    .pg-detail-body,.pg-detail-heading{padding-inline:16px}
    .pg-detail-progress-grid{grid-template-columns:1fr;gap:0}
    .pg-detail-progress{gap:6px}
    .pg-detail-progress>div{padding:8px 0}
  }
`;

export { catalogCss, challengeDetailCss };
