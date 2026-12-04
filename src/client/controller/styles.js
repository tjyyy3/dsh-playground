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
  .pg-controller { height:100%; min-height:0; display:flex; flex-direction:column; background:var(--pg-base); }
  .pg-controller-bar { box-sizing:border-box; flex:none; display:flex; align-items:center; flex-wrap:wrap; gap:8px 18px; min-height:56px; padding:0 var(--pg-s16); border-bottom:1px solid var(--pg-line); background:var(--pg-bar); }
  .pg-controller-brand { display:flex; align-items:center; gap:10px; padding:0; border:0; color:var(--pg-text); background:transparent; cursor:pointer; }
  .pg-controller-brand:focus-visible { outline:2px solid var(--pg-accent); outline-offset:4px; }
  .pg-controller-brand img { flex:none; }
  .pg-controller-brand strong { margin:0; font-size:15px; font-weight:600; letter-spacing:-.01em; }
  .pg-controller-brand small { font:10.5px/1.55 var(--pg-font-mono); color:var(--pg-label); border:1px solid var(--pg-control-line); border-radius:var(--pg-r4); padding:1px 5px; }
  .pg-controller-workspace { position:relative; box-sizing:border-box; display:flex; align-items:center; gap:10px; height:var(--pg-h36); min-width:min(100%, 230px); max-width:min(100%, 280px); padding:0 10px 0 12px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); }
  .pg-controller-workspace:not(:has(select:disabled)):hover { background:var(--pg-hover); border-color:var(--pg-input-outline); }
  .pg-controller-workspace > svg { color:var(--pg-muted); flex:none; }
  .pg-controller-workspace-text { display:grid; flex:1; min-width:0; line-height:1.2; }
  .pg-controller-workspace-text > span { font-size:13px; font-weight:500; }
  .pg-controller-workspace-text small { font:10.5px/1.2 var(--pg-font-mono); color:var(--pg-label); }
  .pg-controller-workspace-text > * { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pg-controller-workspace select { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
  .pg-controller-workspace select:disabled { cursor:default; }
  .pg-controller-workspace:has(select:disabled) { color:var(--pg-label); }
  .pg-controller-bar button { font-family:inherit; }
  .pg-controller-account-mark { display:grid; place-items:center; width:24px; height:24px; margin-left:-4px; border-radius:5px; background:var(--pg-hover); color:var(--pg-accent); font:10.5px/1 var(--pg-font-mono); }
  .pg-controller :is(.pg-controller-workspace:focus-within,.pg-controller-tab:focus-visible,.pg-controller-icon:focus-visible,.pg-controller-connection:focus-visible,.pg-release-indicator:focus-visible,.pg-preference-menu button:focus-visible,.pg-controller-resize:focus-visible,.pg-controller-tasks summary:focus-visible,.pg-controller-row:focus-visible) { outline:2px solid var(--pg-accent); outline-offset:-2px; }
  .pg-controller-tabs { display:flex; align-self:stretch; min-height:54px; gap:2px; }
  .pg-controller-tab { padding:0 12px; border:0; border-bottom:2px solid transparent; background:transparent; color:var(--pg-muted); font-size:14px; font-weight:500; cursor:pointer; }
  .pg-controller-tab:hover,.pg-controller-tab[aria-selected=true] { color:var(--pg-text); }
  .pg-controller-tab[aria-selected=true] { border-bottom-color:var(--pg-accent); font-weight:600; }
  .pg-controller-account { display:flex; align-items:center; flex-wrap:wrap; gap:var(--pg-s8); margin-left:auto; }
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
  .pg-preference-menu,.pg-preference-tip { position:absolute; z-index:20; top:calc(100% + 4px); right:0; width:max-content; max-width:calc(100vw - 16px); box-sizing:border-box; background:var(--pg-control); border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); box-shadow:0 4px 12px rgba(0,0,0,.24); }
  .pg-preference-menu { padding:var(--pg-s4); }
  .pg-preference-menu button { display:flex; align-items:center; justify-content:space-between; gap:var(--pg-s12); width:100%; min-height:var(--pg-h30); padding:4px 8px; text-align:start; border:0; border-radius:var(--pg-r4); background:transparent; color:inherit; cursor:pointer; }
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
  .pg-controller-chat { flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; background:var(--pg-grid),var(--pg-base); }
  .pg-controller:is(.pg-theme-light,.pg-theme-dark) :is(.pg-controller-chat,.pg-controller-markdown) {
${embeddedThemeCss}
    --shiki-token-function:light-dark(#6e348e,#ce9cf0);
  }
  .pg-controller-chat-head { display:flex; flex:none; flex-wrap:wrap; align-items:center; gap:10px 14px; box-sizing:border-box; min-height:50px; padding:7px var(--pg-s24); border-bottom:1px solid var(--pg-line); background:color-mix(in srgb,var(--pg-base) 86%,transparent); }
  .pg-controller-chat-head h2 { font-weight:600; font-size:14px; margin:0; }
  .pg-controller-chat-head .pg-badge { height:22px; padding:0 8px; border-color:var(--pg-success-line); background:var(--pg-success-soft); }
  .pg-controller-chat-head .pg-badge::before { content:""; width:6px; height:6px; border-radius:50%; background:currentColor; }
  .pg-controller-session { font:11px/1.55 var(--pg-font-mono); color:var(--pg-label); }
  .pg-controller-view-switch { display:flex; margin-left:auto; padding:2px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); }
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
  .pg-controller-task-details { display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; background:var(--pg-base); }
  .pg-controller-task-details > .pg-controller-task-head { justify-content:space-between; border-bottom:1px solid var(--pg-line); }
  .pg-controller-task-details .pg-controller-task-content { padding-top:var(--pg-s12); }
  .pg-controller-task-head { display:flex; align-items:center; gap:10px; padding:14px var(--pg-s16) 10px; }
  .pg-controller-tasks > .pg-controller-task-head { display:grid; grid-template-columns:minmax(0,1fr) auto auto; row-gap:4px; }
  .pg-controller-tasks > .pg-controller-task-head > .pg-controller-task-count { grid-column:1/-1; grid-row:2; }
  :is(.pg-controller-tasks,.pg-controller-task-details) h2 { flex:none; font-size:15px; font-weight:600; margin:0; }
  .pg-controller-task-details .pg-controller-task-intro { margin:0; padding:0 var(--pg-s16) var(--pg-s12); font-size:12px; }
  .pg-controller-evidence-info { position:relative; flex:none; }
  .pg-controller-evidence-info summary { display:flex; align-items:center; gap:4px; color:var(--pg-muted); cursor:pointer; border-radius:var(--pg-r4); padding:5px 3px; font-size:11px; }
  .pg-controller-evidence-info summary:hover,.pg-controller-evidence-info[open] summary { color:var(--pg-text); }
  .pg-controller-evidence-info summary::-webkit-details-marker { display:none; }
  .pg-controller-evidence-info ul { position:absolute; right:0; top:100%; z-index:3; width:min(270px,calc(100vw - 48px)); box-sizing:border-box; margin:4px 0 0; padding:8px 10px; list-style:none; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control); box-shadow:0 8px 24px #0008; }
  .pg-controller-evidence-info li { display:grid; grid-template-columns:86px minmax(0,1fr); align-items:baseline; gap:5px; padding:4px 0; font-size:11px; color:var(--pg-muted); }
  .pg-controller-evidence-info .pg-controller-evidence { color:var(--pg-text); }
  .pg-controller-task-empty { margin:6px 4px var(--pg-s16); padding:var(--pg-s16); border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); }
  .pg-controller-task-empty h3 { margin:0; font-size:14px; font-weight:600; }
  .pg-controller-task-empty ol { margin:var(--pg-s12) 0 var(--pg-s16); padding-inline-start:20px; color:var(--pg-muted); font-size:12px; line-height:1.55; }
  .pg-controller-task-empty li + li { margin-top:7px; }
  .pg-controller-task-empty .pg-button { min-height:30px; }
  .pg-controller-task-count { min-width:0; overflow-wrap:anywhere; color:var(--pg-label); font:11px/1.5 var(--pg-font-mono); }
  .pg-button.pg-controller-refresh { margin-left:auto; display:grid; place-items:center; width:var(--pg-h30); min-height:var(--pg-h30); padding:0; border-color:var(--pg-control-line); border-radius:var(--pg-r6); color:var(--pg-muted); }
  .pg-controller-task-status { display:flex; align-items:center; flex-wrap:wrap; gap:var(--pg-s8); padding:0 var(--pg-s16) 10px; color:var(--pg-label); font:10.5px/1.5 var(--pg-font-mono); }
  .pg-controller-rule { flex:1; height:1px; background:var(--pg-line); }
  .pg-controller-evidence { display:inline-flex; align-items:center; gap:var(--pg-s4); }
  .pg-controller-evidence::before { content:""; box-sizing:border-box; width:8px; height:8px; border:1px solid var(--pg-muted); }
  .pg-controller-evidence[data-evidence=host]::before { background:linear-gradient(135deg,var(--pg-muted) 50%,transparent 50%); }
  .pg-controller-evidence[data-evidence=none]::before { border:1px dashed var(--pg-label); }
  .pg-controller-task-content { overflow:auto; min-height:0; padding:0 10px 12px; scrollbar-width:thin; scrollbar-color:var(--pg-control-line) transparent; }
  .pg-rail-attention,.pg-rail-section { display:grid; gap:var(--pg-s8); margin:0 4px var(--pg-s12); padding:10px 0 0; }
  .pg-rail-attention > h2,.pg-rail-section > h2 { font-size:13px; }
  .pg-controller-tasks .pg-rail-quiet { margin:0 4px var(--pg-s12); padding:7px 0; }
  .pg-rail-attention > .pg-rail-quiet { margin-inline:0; }
  .pg-rail-action { display:grid; align-items:start; gap:6px; padding:9px var(--pg-s12); border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-control); overflow-wrap:anywhere; }
  .pg-rail-action[data-kind=material],.pg-rail-action[data-kind=quota] { border-inline-start-color:var(--pg-accent); }
  .pg-rail-action[data-kind=failure] { border-inline-start-color:var(--pg-error); }
  .pg-rail-action h3 { margin:0; font-size:12px; font-weight:600; }
  .pg-controller-tasks .pg-rail-action p,.pg-controller-tasks .pg-rail-section p { margin:0; font-size:11.5px; }
  .pg-rail-action > .pg-button { justify-self:start; }
  .pg-rail-action .pg-actions { display:flex; flex-wrap:wrap; gap:6px; margin:0; }
  .pg-rail-action .pg-button { min-height:27px; padding:4px 9px; font-size:11.5px; }
  .pg-rail-material-paths { margin:0; padding-inline-start:16px; color:var(--pg-muted); font:11px/1.5 var(--pg-font-mono); }
  .pg-rail-section { border-top:1px solid var(--pg-line); }
  .pg-rail-section ul { display:grid; gap:5px; list-style:none; margin:0; padding:0; }
  .pg-rail-section li { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 8px; font-size:12px; overflow-wrap:anywhere; }
  .pg-rail-section li small { color:var(--pg-muted); font-size:11px; }
  .pg-rail-section .pg-rail-running-copy { display:grid; gap:2px; min-width:0; }
  .pg-rail-section .pg-rail-running-dot { flex:none; width:6px; height:6px; border-radius:50%; background:var(--pg-success); }
  .pg-rail-section .pg-rail-result-link { margin-inline-start:auto; min-height:22px; padding:1px 6px; }
  .pg-controller-tasks p { color:var(--pg-muted); font-size:13px; line-height:1.5; }
  .pg-controller-challenge,.pg-controller-maintenance { margin-bottom:6px; }
  .pg-challenge-card { position:relative; margin-bottom:8px; padding:8px; border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-control); }
  .pg-challenge-card .pg-controller-group { padding-inline-end:105px; }
  .pg-challenge-primary { position:absolute; right:8px; top:8px; }
  .pg-challenge-info { color:var(--pg-muted); font-size:12px; }
  .pg-challenge-info summary { position:absolute; inset-inline-end:10px; top:12px; cursor:pointer; list-style:none; }
  .pg-challenge-info summary::-webkit-details-marker { display:none; }
  .pg-challenge-card .pg-challenge-primary { right:36px; }
  .pg-challenge-info p { margin:4px 0; }
  .pg-challenge-card[data-compact] .pg-controller-group { display:grid; grid-template-columns:auto minmax(0,1fr); align-content:start; gap:4px 8px; min-height:64px; box-sizing:border-box; padding:4px 24px 4px 4px; }
  .pg-challenge-card[data-compact] .pg-controller-group-label small { padding-inline-end:110px; }
  .pg-challenge-card[data-compact] .pg-challenge-stage { grid-column:2; justify-self:start; }
  .pg-challenge-card[data-compact] .pg-challenge-primary { top:34px; right:8px; }
  .pg-challenge-card[data-compact] .pg-challenge-info summary { display:grid; place-items:center; top:8px; right:8px; width:24px; height:24px; }
  .pg-challenge-progress { display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px; }
  .pg-challenge-progress ol { display:flex; flex:1; gap:4px; margin:4px 0; padding:0; list-style:none; }
  .pg-challenge-progress li { flex:1; padding-block:4px; border-top:2px solid var(--pg-line); color:var(--pg-muted); }
  .pg-challenge-progress [aria-current] { border-color:currentColor; color:var(--pg-text); font-weight:700; }
  .pg-challenge-stage { font-size:12px; font-weight:600; white-space:nowrap; }
  .pg-controller-directory code { user-select:all; overflow-wrap:anywhere; }
  .pg-controller-directory button { margin-inline-start:8px; }
  .pg-controller-group { display:flex; align-items:center; gap:var(--pg-s8); padding:var(--pg-s8); border-radius:var(--pg-r6); cursor:pointer; }
  .pg-controller-group::-webkit-details-marker,.pg-controller-external-chats > summary::-webkit-details-marker { display:none; }
  .pg-controller-group:hover,.pg-controller-external-chats > summary:hover { background:var(--pg-hover); }
  .pg-controller-group > svg { color:var(--pg-label); flex:none; }
  details[open] > .pg-controller-group > svg { transform:rotate(90deg); }
  .pg-controller-group-label { display:grid; flex:1; min-width:0; font-size:12.5px; font-weight:600; line-height:1.3; }
  .pg-controller-group-label > span,.pg-controller-group-label > small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pg-controller-group-label > small { color:var(--pg-label); font:10.5px/1.3 var(--pg-font-mono); }
  .pg-controller-group-label .pg-controller-group-overview { margin-top:3px; color:var(--pg-muted); }
  .pg-controller-maintenance .pg-controller-group-label { color:var(--pg-label); font-weight:400; }
  .pg-controller-group-rows { display:grid; gap:2px; padding:2px 0 6px 18px; }
  .pg-controller-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; width:100%; padding:10px 12px; border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-control); color:var(--pg-text); text-align:left; font:inherit; cursor:pointer; }
  .pg-controller-row:hover:not(:disabled) { background:var(--pg-hover); }
  .pg-controller-row:disabled { color:var(--pg-label); cursor:default; }
  .pg-controller-row strong { font-size:13.5px; line-height:1.35; font-weight:500; overflow-wrap:anywhere; }
  .pg-controller-row-arrow { grid-area:1 / 2 / 3 / 3; align-self:center; color:var(--pg-label); font-size:18px; line-height:1; }
  .pg-controller-row-meta { grid-column:1; display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; font-size:11.5px; color:var(--pg-muted); }
  .pg-controller-row-meta .pg-badge { min-height:0; border:0; padding:0; font-size:inherit; }
  .pg-controller-row-meta .pg-badge::before { width:8px; height:8px; }
  .pg-controller-row-time { font:10.5px/1.4 var(--pg-font-mono); color:var(--pg-label); overflow-wrap:anywhere; }
  .pg-controller-detail { display:grid; gap:var(--pg-s16); padding:var(--pg-s12) 6px 4px; }
  .pg-controller-detail > .pg-controller-back,.pg-controller-result > .pg-controller-back { justify-self:start; min-height:34px; }
  .pg-controller-detail > .pg-controller-back:first-child { min-height:var(--pg-h30); }
  .pg-controller-detail-title { display:grid; gap:var(--pg-s8); }
  .pg-controller-detail h3 { margin:0; font-size:17px; font-weight:600; line-height:1.35; overflow-wrap:anywhere; }
  .pg-controller-detail .pg-controller-detail-context { margin:0; color:var(--pg-label); font-size:11.5px; overflow-wrap:anywhere; }
  .pg-controller-detail-meta { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
  .pg-controller-detail-meta > * { box-sizing:border-box; display:inline-flex; align-items:center; gap:6px; min-height:24px; padding:0 8px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r4); font-size:12px; }
  .pg-controller-detail-meta > :not(.pg-badge) { color:var(--pg-muted); }
  .pg-controller-detail-meta > time { font-family:var(--pg-font-mono); }
  .pg-controller-detail > p { margin:0; }
  .pg-controller-result { display:grid; gap:var(--pg-s8); }
  .pg-controller-result h4 { display:flex; align-items:center; gap:var(--pg-s8); margin:0; color:var(--pg-label); font:10.5px/1.5 var(--pg-font-mono); letter-spacing:.08em; }
  .pg-controller-result h4::after { content:""; flex:1; height:1px; background:var(--pg-line); }
  .pg-controller-markdown { min-width:0; color:var(--pg-text); overflow-wrap:anywhere; font-size:13.5px; line-height:1.55; }
  .pg-controller-markdown pre,.pg-controller-markdown table,.pg-controller-raw pre { max-width:100%; overflow:auto; }
  .pg-controller-markdown > pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; }
  .pg-controller-raw { border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-inset); color:var(--pg-muted); font-size:12.5px; }
  .pg-controller-raw summary { padding:9px var(--pg-s12); cursor:pointer; }
  .pg-controller-raw pre { margin:0; padding:10px var(--pg-s12); border-top:1px solid var(--pg-line); white-space:pre-wrap; overflow-wrap:anywhere; font:11px/1.55 var(--pg-font-mono); }
  .pg-controller-error,.pg-controller-tasks .pg-controller-error { color:var(--pg-error); }
  @media (max-width:600px) {
    .pg-controller-bar { gap:4px 8px; padding:4px 8px; }
    .pg-controller-tabs { min-height:36px; }
    .pg-controller-workspace { min-width:0; }
    .pg-controller-chat-head { padding-inline:var(--pg-s12); }
    .pg-controller-tasks { width:min(380px,90%); }
  }
  @container (max-width:720px) {
    .pg-challenge-card .pg-controller-group { padding-right:112px; }
    .pg-challenge-card .pg-controller-challenge { margin:0; }
    .pg-challenge-card .pg-controller-group-label small,.pg-challenge-progress ol { display:none; }
    .pg-controller-resize { display:none; }
    .pg-controller-tasks { position:absolute; right:0; top:0; bottom:0; max-width:90%; z-index:10; box-shadow:-8px 0 24px rgba(0,0,0,.24); }
  }
`;
