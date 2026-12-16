const embeddedThemeTokens = {
  base: ['dsw-alias-bg-base'],
  panel: ['dsw-alias-bg-layer-1', 'dsw-alias-bg-module-platform', 'dsw-specific-selector'],
  'line-strong': ['dsw-alias-border-l1'],
  'control-line': ['dsw-alias-border-l2', 'dsw-alias-scrollbar-bg-l1', 'dsw-alias-scrollbar-bg-l2'],
  line: ['dsw-alias-border-l3', 'dsw-alias-border-l4', 'dsw-alias-separator-primary'],
  control: ['dsw-alias-button-floating-fill', 'dsw-alias-turn-trigger-bg',
    'dsw-specific-bubble', 'dsw-specific-input-major', 'dsw-specific-menu'],
  hover: ['dsw-alias-button-floating-hover', 'dsw-alias-button-info-hover', 'dsw-alias-interactive-bg-hover',
    'dsw-alias-interactive-bg-hover-solid', 'dsw-alias-turn-trigger-bg-hover'],
  'info-soft': ['dsw-alias-button-info-fill', 'dsw-alias-state-business-tertiary'],
  accent: ['dsw-alias-button-primary-fill'],
  'accent-hover': ['dsw-alias-button-primary-hover'],
  label: ['dsw-alias-label-caption', 'dsw-alias-label-tertiary', 'shiki-token-comment'],
  info: ['dsw-alias-label-deep-diving', 'dsw-alias-label-deep-diving-shimmer', 'dsw-alias-state-business-primary',
    'shiki-token-constant', 'shiki-token-link'],
  muted: ['dsw-alias-label-dimmed', 'dsw-alias-label-primary-dimmed', 'dsw-alias-label-secondary',
    'dsw-alias-label-shimmer', 'shiki-token-punctuation'],
  text: ['dsw-alias-label-primary', 'dsw-alias-label-primary-bluish'],
  'on-accent': ['dsw-alias-label-primary-foreground'],
  inset: ['dsw-alias-markdown-code-block'],
  'input-outline': ['dsw-alias-scrollbar-hover-l2'],
  error: ['dsw-alias-state-error-primary', 'shiki-token-keyword'],
  success: ['dsw-alias-state-success-primary', 'shiki-token-string', 'shiki-token-string-expression'],
  warning: ['dsw-alias-state-warn-label', 'dsw-alias-state-warn-primary', 'shiki-token-parameter'],
};

const embeddedThemeCss = Object.entries(embeddedThemeTokens).flatMap(([color, tokens]) =>
  tokens.map((token) => `    --${token}:var(--pg-${color});`)).join('\n');

export const controllerPanelCss = `
  .pg-controller { height:100%; min-width:0; min-height:0; display:flex; flex-direction:column; background:var(--pg-base); container:pg-controller / inline-size; }
  .pg-controller-bar { box-sizing:border-box; flex:none; display:flex; align-items:center; flex-wrap:nowrap; min-width:0; gap:8px 18px; min-height:56px; padding:0 var(--pg-s16); padding-inline-start:max(var(--pg-s16), var(--dsh-frame-leading-clearance, 0px)); border-bottom:1px solid var(--pg-line); background:var(--pg-bar); }
  .pg-controller-brand { display:flex; flex:none; align-items:center; gap:10px; padding:0; border:0; color:var(--pg-text); background:transparent; cursor:pointer; }
  .pg-controller-brand:focus-visible { outline:2px solid var(--pg-accent); outline-offset:4px; }
  .pg-controller-brand img { flex:none; }
  .pg-controller-brand strong { margin:0; font-size:15px; font-weight:600; letter-spacing:-.01em; }
  .pg-controller-brand small { font:10.5px/1.55 var(--pg-font-mono); color:var(--pg-label); border:1px solid var(--pg-control-line); border-radius:var(--pg-r4); padding:1px 5px; }
  .pg-controller-workspace { position:relative; box-sizing:border-box; display:flex; flex:0 2 200px; align-items:center; gap:10px; height:var(--pg-h36); min-width:0; max-width:240px; padding:0 10px 0 12px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); }
  .pg-controller-workspace:not(:has(select:disabled)):hover { background:var(--pg-hover); border-color:var(--pg-input-outline); }
  .pg-controller-workspace > svg { color:var(--pg-muted); flex:none; }
  .pg-controller-workspace-text { display:block; flex:1; min-width:0; max-width:180px; line-height:1.2; }
  .pg-controller-workspace-text > span { font-size:13px; font-weight:500; }
  .pg-controller-workspace-text > span { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pg-controller-workspace select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
  .pg-controller-workspace select:disabled { cursor:default; }
  .pg-controller-workspace:has(select:disabled) { color:var(--pg-label); }
  .pg-controller-bar button { font-family:inherit; }
  .pg-controller-account-mark { display:grid; place-items:center; width:24px; height:24px; margin-left:-4px; border-radius:5px; background:var(--pg-hover); color:var(--pg-accent); font:10.5px/1 var(--pg-font-mono); }
  .pg-controller :is(.pg-controller-workspace:focus-within,.pg-controller-tab:focus-visible,.pg-controller-icon:focus-visible,.pg-controller-connection:focus-visible,.pg-release-indicator:focus-visible,.pg-preference-menu button:focus-visible,.pg-controller-resize:focus-visible,.pg-controller-tasks summary:focus-visible,.pg-controller-row:focus-visible) { outline:2px solid var(--pg-accent); outline-offset:-2px; }
  .pg-controller-tabs { display:flex; flex:0 1 auto; min-width:0; align-self:stretch; min-height:54px; gap:2px; overflow-x:auto; scrollbar-width:none; }
  .pg-controller-tab { flex:none; padding:0 12px; border:0; border-bottom:2px solid transparent; background:transparent; color:var(--pg-muted); font-size:14px; font-weight:500; white-space:nowrap; cursor:pointer; }
  .pg-controller-tab:hover,.pg-controller-tab[aria-selected=true] { color:var(--pg-text); }
  .pg-controller-tab[aria-selected=true] { border-bottom-color:var(--pg-accent); font-weight:600; }
  .pg-controller-account { display:flex; flex:none; align-items:center; flex-wrap:nowrap; gap:var(--pg-s8); margin-left:auto; }
  .pg-controller-account :is(.pg-controller-icon,.pg-controller-connection,.pg-release-indicator) { box-sizing:border-box; height:var(--pg-h36); border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); color:var(--pg-muted); cursor:pointer; }
  .pg-controller-account :is(.pg-controller-icon,.pg-controller-connection,.pg-release-indicator):hover { background:var(--pg-hover); border-color:var(--pg-input-outline); color:var(--pg-text); }
  .pg-controller-account .pg-release-indicator { display:inline-flex; align-items:center; gap:6px; padding:0 10px; font-size:12.5px; color:var(--pg-info); border-color:var(--pg-info-line); background:var(--pg-info-soft); white-space:nowrap; }
  .pg-controller-account .pg-controller-connection { display:flex; align-items:center; gap:8px; padding:0 10px; font-size:13px; color:var(--pg-text); white-space:nowrap; }
  .pg-controller-connection-dot { width:7px; height:7px; flex:none; border-radius:50%; background:var(--pg-label); }
  .pg-controller-connection[data-status=authenticated] .pg-controller-connection-dot { background:var(--pg-success); }
  .pg-controller-connection:is([data-status=unavailable],[data-status=unauthenticated]) .pg-controller-connection-dot { background:var(--pg-error); }
  .pg-controller-icon { display:grid; place-items:center; flex:none; width:var(--pg-h36); padding:0; }
  .pg-controller-account .pg-controller-icon[aria-expanded=true] { background:var(--pg-hover); }
  .pg-preference { position:relative; flex:none; }
  .pg-preference-menu,.pg-preference-tip { position:absolute; z-index:20; top:calc(100% + 6px); right:0; width:max-content; max-width:calc(100vw - 16px); box-sizing:border-box; background:var(--pg-control); border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); box-shadow:0 8px 24px rgba(15,23,42,.14),0 1px 3px rgba(15,23,42,.08); }
  .pg-preference-menu { min-width:148px; padding:6px; transform-origin:top right; animation:pg-menu-in 140ms cubic-bezier(.16,1,.3,1); }
  @keyframes pg-menu-in { from { opacity:0; transform:translateY(-4px) scale(.98); } to { opacity:1; transform:translateY(0) scale(1); } }
  @media(prefers-reduced-motion:reduce) { .pg-preference-menu { animation:none; } }
  .pg-preference-menu::before { content:''; position:absolute; left:0; right:0; bottom:100%; height:8px; }
  .pg-preference-heading { padding:6px 10px 4px; color:var(--pg-label); font-size:11.5px; font-weight:500; }
  .pg-preference-menu [role=group] + [role=group] { margin-top:4px; padding-top:4px; border-top:1px solid var(--pg-control-line); }
  .pg-preference-menu button { display:flex; align-items:center; justify-content:space-between; gap:var(--pg-s16); width:100%; min-height:32px; padding:5px 10px; text-align:start; font-size:13px; white-space:nowrap; border:0; border-radius:var(--pg-r6); background:transparent; color:inherit; cursor:pointer; transition:background-color 120ms ease,color 120ms ease; }
  .pg-preference-menu button[aria-checked=true] { color:var(--pg-accent); font-weight:600; }
  .pg-preference-menu button:hover { background:var(--pg-hover); }
  .pg-preference-tip { visibility:hidden; padding:5px 8px; font-size:12px; pointer-events:none; }
  .pg-preference:hover .pg-preference-tip,.pg-preference button:focus-visible + .pg-preference-tip { visibility:visible; }
  .pg-overview-refresh .pg-preference-tip { left:0; right:auto; }
  .pg-controller-account .pg-controller-icon[aria-disabled=true] { color:var(--pg-label); cursor:default; }
  .pg-theme-moon { display:none; }
  :is(.pg-controller.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-theme-sun { display:none; }
  :is(.pg-controller.pg-theme-dark,body[data-ds-dark-theme] .pg-controller:not(.pg-theme-light)) .pg-theme-moon { display:inline; }
  .pg-controller-body { flex:1; min-height:0; display:flex; position:relative; container-type:inline-size; }
  .pg-controller-chat { container:pg-controller-stage / inline-size; flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; background:var(--pg-grid),var(--pg-base); }
  .pg-controller:is(.pg-theme-light,.pg-theme-dark) :is(.pg-controller-chat,.pg-controller-markdown) {
${embeddedThemeCss}
    --shiki-token-function:light-dark(#6e348e,#ce9cf0);
  }
  .pg-controller-chat-head { display:flex; flex-wrap:nowrap; min-width:0; flex:none; align-items:center; gap:var(--pg-s8); box-sizing:border-box; height:50px; padding:7px var(--pg-s16); border-bottom:1px solid var(--pg-line); background:var(--pg-base); }
  .pg-controller-chat-head h2 { flex:none; margin:0; }
  .pg-controller-switcher { position:relative; flex:0 1 auto; min-width:0; }
  .pg-controller-switcher-heading { margin:0; font:inherit; }
  .pg-controller-switcher-btn { display:inline-flex; align-items:center; gap:6px; max-width:220px; min-height:30px; padding:3px 9px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); color:var(--pg-text); font-size:13.5px; font-weight:600; cursor:pointer; transition:background-color 120ms ease,border-color 120ms ease; }
  .pg-controller-switcher-btn:hover:not(:disabled),.pg-controller-switcher-btn[aria-expanded=true] { background:var(--pg-hover); border-color:var(--pg-input-outline); }
  .pg-controller-switcher-btn:focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px; }
  .pg-controller-switcher-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-controller-switcher-dot { width:7px; height:7px; flex:none; border-radius:50%; background:var(--pg-success); }
  .pg-controller-switcher-count { font:10.5px/1.2 var(--pg-font-mono); color:var(--pg-muted); padding:1px 5px; border-radius:999px; background:var(--pg-base); border:1px solid var(--pg-line); }
  .pg-controller-switcher-menu { position:absolute; z-index:30; top:calc(100% + 6px); left:0; min-width:240px; max-width:min(320px,calc(100vw - 24px)); padding:6px; box-sizing:border-box; border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); box-shadow:0 10px 28px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.08); }
  .pg-controller-switcher-list { display:grid; gap:2px; max-height:240px; overflow:auto; }
  .pg-controller-switcher-item,.pg-controller-switcher-new { display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; min-height:34px; padding:6px 10px; border:0; border-radius:var(--pg-r6); background:transparent; color:var(--pg-text); font:12.5px/1.35 inherit; text-align:start; cursor:pointer; }
  .pg-controller-switcher-item:hover:not(:disabled),.pg-controller-switcher-new:hover:not(:disabled) { background:var(--pg-hover); }
  .pg-controller-switcher-item[aria-checked=true] { color:var(--pg-accent); font-weight:600; }
  .pg-controller-switcher-item:disabled { color:var(--pg-label); cursor:default; }
  .pg-controller-switcher-item-main { display:grid; gap:1px; min-width:0; }
  .pg-controller-switcher-item-title { display:inline-flex; align-items:center; gap:5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-controller-switcher-item-sub { font-size:11px; font-weight:400; color:var(--pg-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-controller-switcher-check { flex:none; font-size:12px; }
  .pg-controller-switcher-meta { flex:none; font-size:11px; font-weight:500; color:var(--pg-muted); }
  .pg-controller-switcher-footer { margin-top:4px; padding-top:4px; border-top:1px solid var(--pg-control-line); }
  .pg-controller-switcher-new { color:var(--pg-accent); font-weight:600; justify-content:flex-start; }
  .pg-controller-native-stage { flex:1; min-height:0; min-width:0; flex-direction:column }
  .pg-controller-map-stage { flex:1; min-height:0; padding:var(--pg-s16); overflow:auto; background:var(--pg-base) }
  .pg-controller-map-stage[hidden] { display:none }
  .pg-controller-chat-head h2 { font-weight:600; font-size:15px; margin:0; }
  .pg-controller-delegation-notice { display:flex; flex:none; align-items:center; gap:var(--pg-s8); min-width:0; padding:4px var(--pg-s16); border-bottom:1px solid var(--pg-line); background:var(--pg-panel); color:var(--pg-muted); font-size:12px; line-height:1.5; }
  .pg-controller-delegation-notice strong { flex:none; color:var(--pg-text); font-size:12px; font-weight:500; white-space:nowrap; }
  .pg-controller-delegation-notice > span { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-controller-delegation-notice > button { flex:none; width:28px; height:28px; }
  .pg-controller-delegation-notice > .pg-button { width:auto; height:auto; min-height:28px; padding:2px 10px; white-space:nowrap; }
  .pg-controller-delegation-notice[data-revealed=true] { flex-wrap:wrap; align-items:flex-start; }
  .pg-controller-delegation-notice[data-revealed=true] > span { flex:1 1 100%; overflow:visible; text-overflow:clip; white-space:normal; overflow-wrap:anywhere; user-select:all; }
  .pg-controller-delegation-notice[data-blank-controller-notice=true] { align-items:flex-start; padding-block:6px; }
  .pg-controller-delegation-notice[data-blank-controller-notice=true] > span { overflow:visible; text-overflow:clip; white-space:normal; line-height:1.45; }
  .pg-controller-view-switch { display:flex; margin-left:auto; padding:2px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); }
  .pg-controller-view-switch { flex:none }
  .pg-controller-view-short { display:none }
  .pg-controller-view-switch .pg-button { min-height:28px; padding:0 12px; border:0; border-radius:var(--pg-r4); font-size:12.5px; color:var(--pg-muted); }
  .pg-controller-view-switch .pg-button[aria-pressed=true] { background:var(--pg-selected); color:var(--pg-text); }
  .pg-starter-seat { padding-inline:var(--dsh-composer-side-clearance, 0); }
  .pg-controller-starters { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; max-width:var(--dsh-composer-card-max-width, 100%); margin-inline:auto; color:var(--pg-muted); font-size:12px; }
  .pg-starter-options,.pg-starter-copy { display:flex; flex-wrap:wrap; align-items:center; gap:4px; }
  .pg-starter-button { min-height:30px; padding:4px 10px; border:0; border-radius:var(--pg-r8); background:var(--pg-panel); color:var(--pg-text); font:inherit; cursor:pointer; }
  .pg-starter-button:is(:hover,:focus-visible) { background:var(--pg-hover); color:var(--pg-accent-strong); }
  .pg-starter-button:focus-visible { outline:2px solid var(--pg-accent); outline-offset:1px; }
  .pg-starter-copy-text { flex-basis:100%; user-select:text; }
  .pg-starter-preview { position:absolute; display:grid; overflow-wrap:anywhere; pointer-events:none; color:var(--pg-muted); }
  .pg-starter-preview > span { grid-area:1/1; visibility:hidden; }
  .pg-starter-preview[data-positioned] > [data-visible=true] { visibility:visible; }
  .pg-controller [data-composer-card]:has(.pg-starter-preview) [data-composer-input] {
    min-height:max(52px, var(--pg-starter-preview-space, 0px));
  }
  .pg-controller [data-composer-card]:has(.pg-starter-preview[data-positioned][data-previewing=true]) :is([data-composer-input], [data-composer-placeholder]) { opacity:0; }
  .pg-starter-copy-button { padding-inline:4px; background:transparent; color:var(--pg-muted); text-decoration:underline; text-underline-offset:2px; }
  .pg-controller-placeholder { margin:auto; max-width:440px; padding:var(--pg-s24); line-height:1.6; }
  .pg-controller-resize { box-sizing:border-box; position:relative; z-index:1; flex:none; width:5px; margin-right:-5px; cursor:col-resize; touch-action:none; }
  .pg-controller-resize:hover { background:var(--pg-hover); }
  .pg-controller-tasks { box-sizing:border-box; flex:none; min-width:0; display:flex; flex-direction:column; border-left:1px solid var(--pg-line); background:var(--pg-panel); }
  .pg-controller-task-head { display:flex; align-items:center; gap:10px; padding:10px 14px; border-bottom:1px solid var(--pg-line); }
  .pg-controller-tasks > .pg-controller-task-head { display:grid; grid-template-columns:minmax(0,1fr) auto auto; row-gap:4px; }
  .pg-controller-tasks > .pg-controller-task-head > .pg-controller-task-count { grid-column:1; grid-row:2; }
  .pg-controller-list-entry { grid-column:2/-1; grid-row:2; justify-self:end; }
  .pg-controller-tasks h2 { flex:none; font-size:15px; font-weight:600; margin:0; }
  .pg-controller-task-count { min-width:0; overflow-wrap:anywhere; color:var(--pg-label); font:11px/1.5 var(--pg-font-mono); }
  .pg-button.pg-controller-refresh { margin-left:auto; display:grid; place-items:center; width:var(--pg-h30); min-height:var(--pg-h30); padding:0; border-color:var(--pg-control-line); border-radius:var(--pg-r6); color:var(--pg-muted); }
  .pg-controller-task-status { display:flex; align-items:center; flex-wrap:wrap; gap:var(--pg-s8); padding:0 var(--pg-s16) 10px; color:var(--pg-label); font:10.5px/1.5 var(--pg-font-mono); }
  .pg-controller-rule { flex:1; height:1px; background:var(--pg-line); }
  .pg-controller-evidence { display:inline-flex; align-items:center; gap:var(--pg-s4); }
  .pg-controller-evidence::before { content:""; box-sizing:border-box; width:8px; height:8px; border:1px solid var(--pg-muted); }
  .pg-controller-evidence[data-evidence=host]::before { background:linear-gradient(135deg,var(--pg-muted) 50%,transparent 50%); }
  .pg-controller-evidence[data-evidence=none]::before { border:1px dashed var(--pg-label); }
  .pg-controller-task-content { overflow:auto; min-height:0; padding:10px 14px 16px; scrollbar-width:thin; scrollbar-color:var(--pg-control-line) transparent; }
  .pg-rail-attention,.pg-rail-section { display:grid; gap:var(--pg-s8); margin:0 4px var(--pg-s12); padding:10px 0 0; }
  .pg-rail-attention > h2,.pg-rail-section > h2 { font-size:13px; }
  .pg-controller-tasks .pg-rail-quiet { margin:0 4px var(--pg-s12); padding:7px 0; }
  .pg-rail-attention > .pg-rail-quiet { margin-inline:0; }
  .pg-rail-action { display:grid; align-items:start; gap:6px; padding:9px var(--pg-s12); border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); overflow-wrap:anywhere; }
  .pg-rail-action[data-kind=quota] { border-inline-start-color:var(--pg-accent); }
  .pg-rail-action[data-kind=failure] { border-inline-start-color:var(--pg-error); }
  .pg-rail-action h3 { margin:0; font-size:12px; font-weight:600; }
  .pg-controller-tasks .pg-rail-action p,.pg-controller-tasks .pg-rail-section p { margin:0; font-size:11.5px; }
  .pg-rail-action > .pg-button { justify-self:start; }
  .pg-rail-action .pg-actions { display:flex; flex-wrap:wrap; gap:6px; margin:0; }
  .pg-rail-action .pg-button { min-height:27px; padding:4px 9px; font-size:11.5px; }
  .pg-workspace-tasks { min-width:0; margin:0 0 12px; padding:0 0 12px; border-bottom:1px solid var(--pg-line); }
  .pg-workspace-tasks[data-compact=true] { margin-bottom:8px; padding-bottom:0; border-bottom:0; }
  .pg-workspace-tasks-head { display:flex; align-items:center; gap:6px; margin:0 0 6px; }
  .pg-workspace-tasks-head h2 { margin:0; color:var(--pg-muted); font-size:12px; font-weight:600; }
  .pg-workspace-tasks-count { color:var(--pg-label); font-size:11.5px; font-weight:500; font-variant-numeric:tabular-nums; }
  .pg-workspace-task-scroll-wrap { position:relative; min-width:0; }
  .pg-workspace-task-scroll-wrap[data-scroll-more=true]::after { content:''; position:absolute; inset-inline:0; bottom:0; height:24px; pointer-events:none; background:linear-gradient(to bottom,transparent,var(--pg-panel)); }
  .pg-workspace-task-groups { max-height:360px; overflow-y:auto; scrollbar-width:thin; scrollbar-color:var(--pg-control-line) transparent; }
  .pg-workspace-task-groups-inner { display:grid; gap:6px; min-width:0; }
  .pg-workspace-tasks[data-compact=true] .pg-workspace-task-groups { max-height:180px; }
  .pg-workspace-task-group[data-group=linking] > h3 { color:var(--pg-accent); }
  .pg-workspace-tasks-splitter { position:relative; display:flex; align-items:center; justify-content:center; height:16px; margin:4px -4px 2px; cursor:row-resize; touch-action:none; user-select:none; border-radius:4px; }
  .pg-workspace-tasks-splitter::before { content:''; position:absolute; inset-inline:4px; top:50%; height:1px; background:var(--pg-line-strong); transition:background-color 140ms ease; }
  .pg-workspace-tasks-splitter::after { content:''; position:relative; z-index:1; width:36px; height:4px; border-radius:999px; background:var(--pg-control-line); transition:width 140ms ease,background-color 140ms ease; }
  .pg-workspace-tasks-splitter:hover::before,.pg-workspace-tasks-splitter:focus-visible::before,.pg-workspace-tasks-splitter[data-dragging=true]::before { background:var(--pg-accent-line); }
  .pg-workspace-tasks-splitter:hover::after,.pg-workspace-tasks-splitter:focus-visible::after,.pg-workspace-tasks-splitter[data-dragging=true]::after { width:48px; background:var(--pg-accent); }
  .pg-workspace-tasks-splitter:focus-visible { outline:2px solid var(--pg-accent); outline-offset:-2px; }
  .pg-workspace-task-group > h3 { margin:0 0 4px; color:var(--pg-muted); font-size:11px; font-weight:500; overflow-wrap:anywhere; }
  .pg-workspace-task-group > div { display:grid; gap:3px; }
  .pg-workspace-task { box-sizing:border-box; display:grid; gap:2px; width:100%; min-width:0; padding:6px 9px; border:1px solid transparent; border-radius:var(--pg-r8); background:transparent; color:var(--pg-text); text-align:left; font:inherit; cursor:pointer; }
  .pg-workspace-task:hover { background:var(--pg-hover); }
  .pg-workspace-task:focus-visible { outline:2px solid var(--pg-accent); outline-offset:-2px; }
  .pg-workspace-task[aria-pressed=true] { border-color:var(--pg-accent); background:var(--pg-inset); }
  .pg-workspace-task-heading { display:flex; align-items:center; gap:7px; min-width:0; }
  .pg-workspace-task-heading strong { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; font-weight:500; }
  .pg-workspace-task-tag { flex:none; margin-inline-start:auto; padding:0 5px; border:1px solid var(--pg-control-line); border-radius:4px; background:var(--pg-panel); color:var(--pg-muted); font:500 9.5px/1.6 var(--pg-font-mono); white-space:nowrap; }
  .pg-workspace-task-dot { box-sizing:border-box; flex:none; width:7px; height:7px; border:1px solid var(--pg-label); border-radius:50%; }
  .pg-workspace-task-dot[data-tone=running] { border-color:var(--pg-accent); background:var(--pg-accent); }
  .pg-workspace-task-dot[data-tone=result] { border-color:var(--pg-success); background:var(--pg-success); }
  .pg-workspace-task-dot[data-tone=error] { border-color:var(--pg-error); background:var(--pg-error); }
  .pg-workspace-task-summary { overflow:hidden; color:var(--pg-muted); font-size:11px; line-height:1.4; padding-inline-start:14px; text-overflow:ellipsis; white-space:nowrap; }
  .pg-controller-inspector .pg-controller-result { display:grid; gap:8px; padding:10px 12px; border:1px solid var(--pg-line); border-radius:10px; background:var(--pg-inset); }
  .pg-controller-result-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .pg-controller-inspector .pg-controller-result h3 { margin:0; font-size:12px; font-weight:600; }
  .pg-button.pg-inline-copy { min-height:24px; padding:2px 8px; font-size:11.5px; line-height:1.3; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-panel); color:var(--pg-muted); transition:color 150ms ease,border-color 150ms ease,background-color 150ms ease; }
  .pg-button.pg-inline-copy:hover:not(:disabled) { background:var(--pg-hover); color:var(--pg-text); }
  .pg-button.pg-inline-copy[data-copied=true] { border-color:var(--pg-success); color:var(--pg-success); }
  .pg-button.pg-icon-close { box-sizing:border-box; position:relative; display:inline-grid; place-items:center; flex:none; width:28px; height:28px; min-height:28px; padding:0; border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:transparent; color:var(--pg-muted); }
  .pg-button.pg-icon-close::before,.pg-button.pg-icon-close::after { content:''; position:absolute; width:12px; height:1.6px; border-radius:999px; background:currentColor; }
  .pg-button.pg-icon-close::before { transform:rotate(45deg); }
  .pg-button.pg-icon-close::after { transform:rotate(-45deg); }
  .pg-button.pg-icon-close:hover:not(:disabled) { background:var(--pg-hover); color:var(--pg-text); border-color:var(--pg-line-strong); }
  .pg-controller-inspector .pg-controller-historical-summary { margin:0; color:var(--pg-text); font-size:12px; line-height:1.6; overflow-wrap:anywhere; }
  .pg-controller-inspector .pg-inspector-footnote { margin:0; color:var(--pg-muted); font-size:11px; line-height:1.45; }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule) { border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-inset); color:var(--pg-muted); font-size:12px; }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule) > summary { display:flex; align-items:center; gap:6px; padding:8px 10px; cursor:pointer; list-style:none; font-size:12px; font-weight:500; color:var(--pg-text); border-radius:inherit; }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule) > summary:hover { background:var(--pg-hover); }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule) > summary::-webkit-details-marker { display:none; }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule) > summary::before { content:'▸'; color:var(--pg-muted); font-size:10px; transition:transform 150ms ease; }
  :is(.pg-controller-directory,.pg-controller-raw,.pg-rail-schedule)[open] > summary::before { transform:rotate(90deg); }
  .pg-rail-schedule { margin-top:8px; }
  .pg-rail-schedule-meta { margin-inline-start:auto; color:var(--pg-muted); font-size:11px; font-weight:400; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums; }
  .pg-rail-schedule-count { flex:none; min-width:18px; padding:1px 6px; border-radius:999px; background:var(--pg-panel); border:1px solid var(--pg-line); color:var(--pg-muted); font-size:11px; font-weight:500; text-align:center; font-variant-numeric:tabular-nums; }
  .pg-rail-schedule ul { display:grid; gap:6px; list-style:none; margin:0; padding:8px 10px 10px; border-top:1px solid var(--pg-line); }
  .pg-rail-schedule li { display:grid; gap:2px; font-size:12px; overflow-wrap:anywhere; }
  .pg-rail-schedule li strong { color:var(--pg-text); font-weight:500; line-height:1.4; }
  .pg-rail-schedule li small { color:var(--pg-muted); font-size:11px; font-variant-numeric:tabular-nums; }
  .pg-rail-section { border-top:1px solid var(--pg-line); }
  .pg-rail-section ul { display:grid; gap:5px; list-style:none; margin:0; padding:0; }
  .pg-rail-section li { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 8px; font-size:12px; overflow-wrap:anywhere; }
  .pg-rail-section li small { color:var(--pg-muted); font-size:11px; }
  .pg-controller-tasks p { color:var(--pg-muted); font-size:13px; line-height:1.5; }
  .pg-challenge-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; flex:0 1 auto; min-width:0; padding:0; }
  .pg-collaboration-challenge > div:first-child { min-width:0; }
  .pg-challenge-actions .pg-challenge-primary { margin-inline-start:auto; }
  .pg-controller-directory code { user-select:all; overflow-wrap:anywhere; }
  .pg-controller-directory button { margin-inline-start:8px; }
  .pg-controller-external-chats > summary::-webkit-details-marker { display:none; }
  .pg-controller-external-chats > summary:hover { background:var(--pg-hover); }
  .pg-controller-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; width:100%; padding:10px 12px; border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-control); color:var(--pg-text); text-align:left; font:inherit; cursor:pointer; }
  .pg-controller-row:hover:not(:disabled) { background:var(--pg-hover); }
  .pg-controller-row:disabled { color:var(--pg-label); cursor:default; }
  .pg-controller-row strong { font-size:13.5px; line-height:1.35; font-weight:500; overflow-wrap:anywhere; }
  .pg-controller-row-arrow { grid-area:1 / 2 / 3 / 3; align-self:center; color:var(--pg-label); font-size:18px; line-height:1; }
  .pg-controller-row-meta { grid-column:1; display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; font-size:11.5px; color:var(--pg-muted); }
  .pg-controller-row-meta .pg-badge { min-height:0; border:0; padding:0; font-size:inherit; }
  .pg-controller-row-meta .pg-badge::before { width:8px; height:8px; }
  .pg-controller-row-time { font:10.5px/1.4 var(--pg-font-mono); color:var(--pg-label); overflow-wrap:anywhere; }
  .pg-controller-inspector { display:grid; gap:10px; min-width:0; padding:0 0 12px; border-bottom:1px solid var(--pg-line); }
  .pg-inspector-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
  .pg-inspector-title-group { flex:1; min-width:0; display:grid; gap:2px; }
  .pg-controller-tasks .pg-inspector-head h2 { margin:0; font-size:14px; font-weight:600; line-height:1.35; overflow-wrap:anywhere; }
  .pg-controller-tasks .pg-inspector-challenge { margin:0; color:var(--pg-muted); font-size:12px; line-height:1.4; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pg-inspector-meta { display:flex; flex-wrap:wrap; align-items:center; gap:5px 10px; font-size:11.5px; color:var(--pg-muted); }
  .pg-inspector-meta-group { display:inline-flex; flex-wrap:wrap; align-items:center; gap:5px; }
  .pg-inspector-meta .pg-badge { border-radius:999px; background:var(--pg-inset); padding:1px 8px; font-weight:500; }
  .pg-inspector-meta .pg-controller-evidence::before { display:none; }
  .pg-inspector-meta-sep { color:var(--pg-label); }
  .pg-inspector-meta-item { color:var(--pg-muted); }
  .pg-inspector-actions { display:flex; flex-wrap:wrap; gap:8px; margin:0; }
  .pg-inspector-actions .pg-button { min-height:30px; padding:4px 11px; font-size:12px; border-radius:var(--pg-r8); }
  .pg-inspector-actions .pg-inspector-primary { background:var(--pg-inset); font-weight:500; }
  .pg-inspector-override { display:grid; gap:8px; padding:9px 10px; border:1px dashed var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-inset); }
  .pg-inspector-reassign { display:grid; gap:4px; font-size:11.5px; color:var(--pg-muted); }
  .pg-inspector-reassign select { min-height:28px; padding:3px 8px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); color:var(--pg-text); font:inherit; }
  .pg-inspector-override > .pg-button { justify-self:start; min-height:26px; padding:3px 9px; font-size:11.5px; }
  .pg-controller-inspector .pg-note,.pg-controller-inspector .pg-actions { margin:0; }
  .pg-controller-inspector .pg-controller-directory-body { display:flex; flex-wrap:wrap; align-items:center; gap:6px 8px; padding:8px 10px 10px; border-top:1px solid var(--pg-line); }
  .pg-controller-inspector .pg-controller-directory code { flex:1 1 180px; min-width:0; display:block; font-size:11px; white-space:pre-wrap; overflow-wrap:anywhere; }
  .pg-controller-inspector :is(h2,summary):focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px }
  .pg-controller-inspector .pg-badge::before { animation:none }
  @container pg-controller-stage (max-width:540px) {
    .pg-controller-chat-head { gap:var(--pg-s4); padding-inline:var(--pg-s8) }
    .pg-controller-chat-head > h2 { display:none }
    .pg-controller-view-switch .pg-button { padding-inline:6px; font-size:12px }
    .pg-controller-view-label { display:none }
    .pg-controller-view-short { display:inline }
  }
  .pg-controller-result { display:grid; gap:var(--pg-s8); }
  .pg-controller-result h4 { display:flex; align-items:center; gap:var(--pg-s8); margin:0; color:var(--pg-label); font:10.5px/1.5 var(--pg-font-mono); letter-spacing:.08em; }
  .pg-controller-result h4::after { content:""; flex:1; height:1px; background:var(--pg-line); }
  .pg-controller-markdown { min-width:0; color:var(--pg-text); overflow-wrap:anywhere; font-size:13.5px; line-height:1.55; }
  .pg-controller-markdown pre,.pg-controller-markdown table,.pg-controller-raw pre { max-width:100%; overflow:auto; }
  .pg-controller-markdown > pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; }
  .pg-controller-raw pre { margin:0; padding:8px 10px 10px; border-top:1px solid var(--pg-line); white-space:pre-wrap; overflow-wrap:anywhere; font:11px/1.55 var(--pg-font-mono); }
  .pg-controller-error,.pg-controller-tasks .pg-controller-error { color:var(--pg-error); }
  .pg-controller-bar[data-compact=true] { gap:8px; }
  .pg-controller-bar[data-compact=true] .pg-controller-workspace { flex-basis:160px; }
  .pg-controller-bar[data-compact=true] .pg-controller-tab { padding-inline:8px; }
  .pg-controller-bar[data-compact=true] :is(.pg-controller-brand small,.pg-controller-connection-status) { display:none; }
  @media (width < 860px) {
    .pg-controller-brand small,.pg-controller-connection-status { display:none; }
  }
  @container pg-controller (max-width:740px) {
    .pg-controller-bar { gap:6px; padding:0 10px; padding-inline-start:max(10px, var(--dsh-frame-leading-clearance, 0px)); }
    .pg-controller-brand strong { display:none; }
    .pg-controller-workspace { flex-basis:120px; padding:0 8px; gap:6px; }
    .pg-controller-tab { padding-inline:6px; font-size:13px; }
  }
  @container pg-controller (max-width:600px) {
    .pg-controller-bar { gap:4px 6px; padding:4px 8px; padding-inline-start:max(8px, var(--dsh-frame-leading-clearance, 0px)); }
    .pg-controller-brand strong { display:none; }
    .pg-controller-tabs { min-height:36px; }
    .pg-controller-bar[data-compact=true] .pg-controller-workspace { flex-basis:120px; min-width:72px; }
    .pg-controller-chat-head { padding-inline:var(--pg-s12); }
    .pg-controller-tasks { width:min(380px,90%); }
  }
  @container (max-width:720px) {
    .pg-controller-resize { display:none; }
    .pg-controller-tasks { position:absolute; right:0; top:0; bottom:0; max-width:90%; z-index:10; box-shadow:-8px 0 24px rgba(0,0,0,.24); }
  }
`;
