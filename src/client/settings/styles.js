import { healthCheckCss } from '../shared/health-check.js';

export const sectionScrollMargin = 16;

export const settingsCss = healthCheckCss + `
  .pg-settings-page { flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; background:var(--pg-base); font:14px/1.55 var(--pg-font-title); container-type:inline-size }
  .pg-settings-page[hidden] { display:none }
  .pg-settings-page *, .pg-settings-page *::before, .pg-settings-page *::after { box-sizing:border-box }
  .pg-settings-page :is(button,a,summary,input,textarea):focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px }
  .pg-settings-page h1,.pg-settings-page h2,.pg-settings-page h3 { margin:0; font-family:var(--pg-font-title); font-weight:600 }
  .pg-settings-page h1,.pg-settings-page h3 { font-size:15px }
  .pg-settings-page h2 { font-size:18px }
  .pg-settings-page p { margin:0 }
  .pg-settings-page .pg-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:36px; padding:0 12px; border-radius:var(--pg-r6); font-size:12.5px; text-decoration:none }
  .pg-settings-page .pg-primary:not(:disabled) { padding:0 14px; border-color:transparent }
  .pg-settings-page .pg-input { min-width:0; width:100%; height:38px; padding:0 12px; background:var(--pg-inset); border-color:var(--pg-control-line); border-radius:var(--pg-r6); font:12.5px/1.55 var(--pg-font-mono) }
  .pg-settings-page .pg-input::placeholder { color:var(--pg-label) }
  .pg-settings-header { flex:none; display:flex; flex-wrap:wrap; align-items:center; gap:8px 18px; min-height:56px; padding:0 16px; padding-inline-start:max(16px, var(--dsh-frame-leading-clearance, 0px)); border-bottom:1px solid var(--pg-line); background:var(--pg-bar) }
  .pg-settings-header .pg-settings-back { min-height:34px; border-color:var(--pg-control-line) }
  .pg-settings-escape { margin-left:auto; color:var(--pg-label); font:11px/1.55 var(--pg-font-mono) }
  .pg-settings-scroll { flex:1; min-height:0; display:flex; overflow:auto; scrollbar-color:var(--pg-control-line) var(--pg-base) }
  .pg-settings-nav { position:sticky; top:0; flex:0 0 221px; align-self:flex-start; min-height:100%; display:flex; flex-direction:column; gap:2px; padding:22px 12px; border-right:1px solid var(--pg-line); background:var(--pg-bar) }
  .pg-settings-nav button { display:flex; align-items:center; gap:10px; min-height:38px; padding:0 12px; border:0; border-radius:var(--pg-r6); background:transparent; color:var(--pg-muted); font:inherit; font-size:13.5px; text-align:start; cursor:pointer }
  .pg-settings-nav button:hover { background:var(--pg-hover); color:var(--pg-text) }
  .pg-settings-nav button[aria-current=true] { background:var(--pg-line); color:var(--pg-text) }
  .pg-settings-dot { width:7px; height:7px; flex:none; margin-left:auto; border-radius:50%; background:currentColor }
  .pg-settings-dot[data-tone=warning] { color:var(--pg-warning) }
  .pg-settings-dot[data-tone=info] { color:var(--pg-info) }
  .pg-settings-main { flex:1; min-width:0 }
  .pg-settings-content { display:flex; flex-direction:column; gap:28px; max-width:860px; padding:26px 32px 60px }
  .pg-settings-section { display:flex; flex-direction:column; gap:12px; min-width:0; scroll-margin-block-start:${sectionScrollMargin}px }
  .pg-settings-section:focus-visible { outline:2px solid var(--pg-accent); outline-offset:4px }
  .pg-settings-section[data-section=account],.pg-settings-auth { display:grid; gap:14px }
  .pg-settings-section:is([data-section=api],[data-section=diagnostics]) { gap:10px }
  .pg-settings-diagnostics { display:grid; gap:12px; padding:14px 16px; border:1px solid var(--pg-line); border-radius:var(--pg-r10) }
  .pg-settings-diagnostics .pg-health-list { padding-bottom:12px; border-bottom:1px solid var(--pg-line) }
  .pg-settings-diagnostics .pg-health-action.pg-button { min-height:28px; padding:2px 9px; font-size:11.5px }
  .pg-settings-diagnostics-checks { display:grid; gap:6px; margin:0; padding-bottom:10px; border-bottom:1px solid var(--pg-line); font-size:12.5px }
  .pg-settings-diagnostics-item { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:6px 12px }
  .pg-settings-diagnostics-item dt { color:var(--pg-muted) }
  .pg-settings-diagnostics-item dd { margin:0; font-family:var(--pg-font-mono); color:var(--pg-text) }
  .pg-settings-diagnostics-item[data-tone=warning] dd { color:var(--pg-warning) }
  .pg-settings-drift { display:grid; gap:4px; padding:12px 14px; border:1px solid var(--pg-line); border-radius:var(--pg-r10); font-size:12.5px }
  .pg-settings-drift strong { font-size:13px }
  .pg-settings-drift[data-tone=warning] { border-color:var(--pg-warning-line); background:var(--pg-warning-soft); color:var(--pg-warning-text) }
  .pg-settings-drift[data-tone=info] { border-color:var(--pg-info-line); background:var(--pg-info-soft); color:var(--pg-info) }
  .pg-settings-diagnostics-row,.pg-settings-diagnostics-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px }
  .pg-settings-diagnostics p { flex:1 1 260px; color:var(--pg-muted); font-size:12.5px }
  .pg-settings-diagnostics .pg-button { min-height:34px; border-color:var(--pg-control-line) }
  .pg-settings-diagnostics .pg-feedback-link { color:var(--pg-accent-strong); text-underline-offset:.18em }
  .pg-settings-diagnostics .pg-feedback-status:not(:empty) { margin-block-start:8px; color:var(--pg-muted); font-size:12.5px }
  .pg-settings-diagnostics .pg-feedback-address { width:100%; margin-block-start:6px; user-select:text }
  .pg-settings-page .pg-settings-diagnostics-text { height:auto; min-height:8em; padding:8px 12px; resize:vertical }
  .pg-settings-field { display:grid; gap:6px; color:var(--pg-muted); font-size:12.5px }
  .pg-settings-account-card { display:flex; flex-wrap:wrap; align-items:center; gap:16px; padding:18px; border:1px solid var(--pg-control-line); border-radius:12px; background:var(--pg-panel) }
  .pg-settings-avatar { flex:none; display:grid; place-items:center; width:48px; height:48px; border-radius:var(--pg-r10); background:var(--pg-accent-soft); border:1px solid var(--pg-accent-line); color:var(--pg-accent); font:15px/1 var(--pg-font-mono) }
  .pg-settings-account-card:not([data-status=signed-in]) .pg-settings-avatar { background:var(--pg-control); border-color:var(--pg-control-line); color:var(--pg-muted) }
  .pg-settings-account-info { flex:1 1 220px; display:grid; gap:3px; min-width:0; overflow-wrap:anywhere; color:var(--pg-muted); font-size:12.5px }
  .pg-settings-account-name { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  .pg-settings-account-name strong { color:var(--pg-text); font-size:16px; font-weight:600 }
  .pg-settings-account-state,.pg-settings-cli-state { display:inline-flex; align-items:center; gap:5px; color:var(--pg-muted); font-size:12px }
  .pg-settings-account-state::before,.pg-settings-cli[data-tone=warning] .pg-settings-cli-state::before { content:""; width:7px; height:7px; flex:none; border-radius:50%; background:currentColor }
  .pg-settings-account-card[data-status=signed-in] .pg-settings-account-state { color:var(--pg-success) }
  .pg-settings-account-card:is([data-status=invalid],[data-status=error]) .pg-settings-account-state,.pg-settings-page .pg-settings-clear { color:var(--pg-error) }
  .pg-settings-verification { color:var(--pg-label); font:11px/1.55 var(--pg-font-mono) }
  .pg-settings-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  .pg-settings-switch { display:grid; gap:16px; padding:18px; border:1px solid var(--pg-line); border-radius:12px; background:var(--pg-inset) }
  .pg-settings-switch-head { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px }
  .pg-settings-switch-note,.pg-settings-other-caption { color:var(--pg-label); font-size:12px }
  .pg-settings-steps { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr)); gap:10px; margin:0; padding:0; list-style:none }
  .pg-settings-steps li { display:grid; gap:4px; padding:10px 12px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-panel); font-size:13px }
  .pg-settings-steps small { color:var(--pg-label); font:11px/1.55 var(--pg-font-mono) }
  .pg-settings-steps li[data-state=done] { border-color:var(--pg-success-line); background:var(--pg-success-soft) }
  .pg-settings-steps li[data-state=done] small { color:var(--pg-success) }
  .pg-settings-steps li:is([data-state=active],[data-state=confirm]) { border-color:var(--pg-accent) }
  .pg-settings-steps li:is([data-state=active],[data-state=confirm]) small { color:var(--pg-text) }
  .pg-settings-token-row { display:flex; gap:8px }
  .pg-settings-token-row .pg-button { flex:none; min-height:38px }
  .pg-settings-confirm { display:flex; flex-wrap:wrap; align-items:center; gap:14px; padding:12px 14px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r8); background:var(--pg-inset) }
  .pg-settings-confirm strong { font-weight:600; overflow-wrap:anywhere }
  .pg-settings-confirm code { flex:1; color:var(--pg-muted); font:11.5px/1.55 var(--pg-font-mono) }
  .pg-settings-other { margin:0; border:1px solid var(--pg-line); border-radius:var(--pg-r10); background:var(--pg-inset) }
  .pg-settings-other summary { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:12px 14px; list-style:none; cursor:pointer; font-size:13px }
  .pg-settings-other summary::-webkit-details-marker { display:none }
  .pg-settings-other summary svg { color:var(--pg-label) }
  .pg-settings-other[open] summary svg { transform:rotate(90deg) }
  .pg-settings-other-body { display:grid; gap:8px; padding:0 14px 14px }
  .pg-settings-other-body form { display:grid; gap:8px; justify-items:start }
  .pg-settings-other-body label { display:grid; gap:4px; width:100%; max-width:360px; color:var(--pg-muted); font-size:12.5px }
  .pg-settings-cli,.pg-settings-preference { display:flex; flex-wrap:wrap; align-items:center; gap:12px 14px; padding:14px 16px; border:1px solid var(--pg-line); border-radius:var(--pg-r10) }
  .pg-settings-cli-reading,.pg-settings-cli-status { display:grid; gap:4px; min-width:0 }
  .pg-settings-cli-reading { flex:1 1 216px }
  .pg-settings-cli-manual { color:var(--pg-muted); font-size:12.5px }
  .pg-settings-cli-guide { color:var(--pg-warning-text); font-size:12.5px }
  .pg-settings-cli-copy { padding:0; border:0; border-radius:2px; background:transparent; color:inherit; font:inherit; font-weight:600; text-decoration:underline; text-underline-offset:.18em; cursor:pointer }
  .pg-settings-cli-copy-status:not(:empty) { margin-inline-start:.5em; font-weight:600 }
  .pg-settings-cli-actions { display:flex; flex-wrap:wrap; gap:8px }
  .pg-settings-cli .pg-button { min-height:34px }
  .pg-settings-cli[data-tone=warning] { background:var(--pg-warning-soft); border-color:var(--pg-warning-line) }
  .pg-settings-cli[data-tone=warning] .pg-settings-cli-state { color:var(--pg-warning); font-size:12.5px }
  .pg-settings-cli[data-tone=warning] .pg-button { border-color:var(--pg-warning-line) }
  .pg-settings-cli[data-tone=warning] :is(code,.pg-button) { color:var(--pg-warning-text) }
  .pg-settings-cli code { font:12px/1.55 var(--pg-font-mono) }
  .pg-settings-preference > :first-child { display:grid; flex:1 1 200px }
  .pg-settings-preference small { color:var(--pg-label); font-size:12px }
  .pg-settings-segmented { display:flex; flex-wrap:wrap; padding:2px; border:1px solid var(--pg-control-line); border-radius:var(--pg-r6); background:var(--pg-control) }
  .pg-settings-segmented button { min-height:30px; padding:0 12px; border:0; border-radius:var(--pg-r4); background:transparent; color:var(--pg-muted); font:inherit; font-size:12.5px; cursor:pointer }
  .pg-settings-segmented button:hover { background:var(--pg-hover); color:var(--pg-text) }
  .pg-settings-segmented button[aria-pressed=true] { background:light-dark(var(--pg-accent-soft),var(--pg-selected)); color:light-dark(var(--pg-accent),var(--pg-text)) }
  .pg-settings-notice input,.pg-release-pref input[role=switch],.pg-switch-pill { appearance:none; position:relative; display:inline-grid; align-items:center; flex:none; width:42px; height:24px; min-height:24px; margin:0; padding:0; border:0; border-radius:999px; background:var(--pg-control-line); cursor:pointer; transition:background-color 150ms ease }
  .pg-settings-notice input::before,.pg-release-pref input[role=switch]::before,.pg-switch-pill::before { content:""; width:18px; height:18px; margin:0 3px; border-radius:50%; background:var(--pg-muted); transition:background-color 150ms ease }
  .pg-settings-notice input:checked,.pg-release-pref input[role=switch]:checked,.pg-switch-pill[aria-checked=true] { background:var(--pg-accent) }
  .pg-settings-notice input:checked::before,.pg-release-pref input[role=switch]:checked::before,.pg-switch-pill[aria-checked=true]::before { justify-self:end; background:var(--pg-inset) }
  .pg-switch-pill:disabled { opacity:.55; cursor:default }
  @media(prefers-reduced-motion:reduce) { .pg-settings-notice input,.pg-release-pref input[role=switch],.pg-switch-pill,.pg-settings-notice input::before,.pg-release-pref input[role=switch]::before,.pg-switch-pill::before { transition:none } }
  @media(forced-colors:active) {
    .pg-settings-notice input,.pg-release-pref input[role=switch] { appearance:auto }
    .pg-switch-pill { forced-color-adjust:none; background:Canvas; border:1px solid ButtonText }
    .pg-switch-pill::before { background:ButtonText }
    .pg-switch-pill[aria-checked=true] { background:Highlight; border-color:Highlight }
    .pg-switch-pill[aria-checked=true]::before { background:HighlightText }
    .pg-switch-pill:disabled { opacity:1; border-color:GrayText }
    .pg-switch-pill:disabled::before { background:GrayText }
  }
  @container(max-width:700px) {
    .pg-settings-scroll { flex-direction:column }
    .pg-settings-nav { position:static; flex:0 0 auto; align-self:stretch; flex-direction:row; flex-wrap:wrap; min-height:auto; padding:8px 12px; border-right:0; border-bottom:1px solid var(--pg-line) }
    .pg-settings-content { padding:20px 16px 44px }
  }
  @container(max-width:420px) {
    .pg-settings-header { padding-block:8px }
    .pg-settings-token-row { flex-wrap:wrap }
  }
`;

export const releaseSettingsCss = `
  .pg-settings-release { display:grid; gap:12px; min-width:0; overflow-wrap:anywhere }
  .pg-release-header,.pg-release-summary,.pg-release-versions,.pg-release-actions,.pg-release-pref { display:flex; flex-wrap:wrap; align-items:center; gap:12px }
  .pg-release-header,.pg-release-summary { justify-content:space-between }
  .pg-settings-release-channel { padding:4px 12px; border:1px solid var(--pg-line); border-radius:var(--pg-r6); color:var(--pg-muted); background:var(--pg-control); font-size:12.5px }
  .pg-release-channel-control { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; font-size:12px; color:var(--pg-muted) }
  .pg-release-channel-switch { display:inline-flex; gap:2px; padding:3px; border:1px solid var(--pg-control-line); border-radius:8px; background:var(--pg-control) }
  .pg-release-channel-switch button { min-height:26px; padding:2px 10px; border:1px solid transparent; border-radius:5px; background:transparent; color:var(--pg-muted); font:inherit; white-space:nowrap; cursor:pointer }
  .pg-release-channel-switch button[aria-pressed=true] { border-color:var(--pg-line); background:var(--pg-selected); color:var(--pg-text); font-weight:600 }
  .pg-release-channel-switch button:disabled { cursor:default; color:var(--pg-label) }
  .pg-release-channel-switch button:focus-visible { outline:2px solid var(--pg-accent); outline-offset:2px }
  .pg-release-channel-tip { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; padding:10px 12px; border:1px solid var(--pg-info-line); border-radius:var(--pg-r8); background:var(--pg-info-soft); color:var(--pg-info); font-size:12.5px }
  .pg-release-channel-tip > span { flex:1 1 260px }
  .pg-release-channel-tip .pg-button { min-height:30px; border-color:var(--pg-info-line); white-space:nowrap }
  .pg-release-channel-message { margin:0; padding-inline:2px }
  .pg-settings-release-card { display:grid; gap:14px; padding:18px; border:1px solid var(--pg-control-line); border-radius:12px; background:var(--pg-panel) }
  .pg-settings-release-card[data-tone=info] { border-color:var(--pg-info-line); background:var(--pg-info-soft) }
  .pg-release-versions { gap:16px }
  .pg-release-version { display:grid; gap:2px; font-family:var(--pg-font-mono) }
  .pg-release-version small { color:var(--pg-label); font-size:10.5px; letter-spacing:.1em }
  .pg-release-version strong { font-size:22px; font-weight:400 }
  .pg-release-arrow,.pg-settings-release-card[data-tone=info] .pg-release-target :is(small,strong) { color:var(--pg-info) }
  .pg-release-installing { padding:10px 12px; border:1px solid var(--pg-info-line); border-radius:var(--pg-r6); color:var(--pg-text); background:var(--pg-info-soft); line-height:1.6 }
  .pg-release-verified { display:flex; flex-wrap:wrap; gap:8px; color:var(--pg-info); font-size:12px }
  .pg-release-verified span { flex:1 1 170px; padding:8px 10px; border:1px solid var(--pg-info-line); border-radius:var(--pg-r6) }
  .pg-release-verified span::before { content:"✓"; margin-right:8px; color:var(--pg-success) }
  .pg-release-pref { padding:12px 16px; border:1px solid var(--pg-line); border-radius:var(--pg-r10); font-size:12.5px }
  .pg-release-pref label { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  .pg-release-pref input:not([role=switch]) { width:16px; height:16px; margin:0; accent-color:var(--pg-accent) }
  .pg-release-source { flex:1 1 180px; color:var(--pg-muted) }
  .pg-release-source-value { color:var(--pg-text); font-family:var(--pg-font-mono) }
  .pg-release-pref .pg-release-check { min-height:32px }
  .pg-release-details { padding:12px 14px; border:1px solid var(--pg-line); border-radius:var(--pg-r10); color:var(--pg-muted); font-size:13px }
  .pg-release-details summary { cursor:pointer }
  .pg-settings-page .pg-release-details p { margin-block:8px }
  .pg-release-spec { display:block; margin:8px 0; user-select:all }
`;
