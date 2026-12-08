export const validationStyles = `
  .pg-controller-validation {
    flex:none; max-height:44%; min-width:0; overflow:auto; padding:0 16px; border-bottom:1px solid var(--pg-line);
  }
  .pg-validation-picker { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:8px; font-size:12px }
  .pg-validation-official { display:grid; gap:4px; min-width:0; overflow-wrap:anywhere }
  .pg-validation-official h3 { font-size:13px; margin:0 }
  .pg-validation-official p { margin:0; white-space:pre-wrap }
  .pg-validation {
    display:grid; gap:10px; box-sizing:border-box; min-width:0;
    color:var(--pg-text); font-size:13px; line-height:1.5; overflow-wrap:anywhere;
  }
  .pg-validation[data-surface=score] { border-block-start:1px solid var(--pg-line); padding-block-start:12px }
  .pg-validation[data-surface=controller] { gap:0 }
  .pg-validation-content:not([hidden]) { display:grid; gap:12px; min-width:0 }
  .pg-validation[data-surface=controller] .pg-validation-content:not([hidden]) { border-block-start:1px solid var(--pg-line); padding-block:12px }
  .pg-validation-header,.pg-validation-actions {
    display:flex; flex-wrap:wrap; align-items:center; gap:8px;
  }
  .pg-validation-header { justify-content:space-between; gap:4px 16px }
  .pg-validation[data-surface=controller] .pg-validation-header { padding-block:4px; justify-content:start }
  .pg-validation[data-surface=controller] .pg-validation-title { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 10px; flex:1 1 auto }
  .pg-validation-title { min-width:0 }
  .pg-validation-origin { display:block; color:var(--pg-muted); font-size:12px }
  .pg-validation .pg-validation-header h2,.pg-validation .pg-validation-card h3 {
    margin:0; color:var(--pg-text); line-height:1.35; font-weight:600;
  }
  .pg-validation .pg-validation-header h2 { font-size:15px }
  .pg-validation .pg-validation-card h3 { font-size:14px }
  .pg-validation-fields { display:grid; gap:4px; margin:0; min-width:0 }
  .pg-validation-fields > div {
    display:flex; flex-wrap:wrap; align-items:baseline; column-gap:12px;
  }
  .pg-validation-fields dt { flex:0 1 108px; color:var(--pg-muted); font-size:12px }
  .pg-validation-fields dd { flex:1 1 140px; min-width:0; margin:0; white-space:pre-wrap }
  .pg-validation-card,.pg-validation-form,.pg-validation-note { display:grid; gap:8px; min-width:0 }
  .pg-validation-card { padding-block:4px 8px; min-width:0 }
  .pg-validation .pg-validation-body,.pg-validation .pg-validation-error { margin:0; white-space:pre-wrap }
  .pg-validation-error { color:var(--pg-error) }
  .pg-validation-status:not(:empty) {
    margin:0; color:var(--pg-muted); font-size:12px;
  }
  .pg-validation-status[data-status=plan_ready] { color:var(--pg-accent-strong); font-weight:600 }
  .pg-validation-status[data-status=completed] { color:var(--pg-success) }
  .pg-validation-status:is([data-status=blocked],[data-status=unknown]) {
    color:var(--pg-warning-text);
  }
  .pg-validation-status:empty { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .pg-validation[data-surface=controller] > .pg-validation-error { padding-block-end:8px }
  .pg-validation-details { min-width:0 }
  .pg-validation-details summary { cursor:pointer; color:var(--pg-muted); width:fit-content; max-width:100%; min-height:24px }
  .pg-validation-details summary:hover,.pg-validation-details[open] > summary { color:var(--pg-text) }
  .pg-validation-details > :not(summary) { margin-block-start:8px }
  .pg-validation-preview,.pg-validation-progress,.pg-validation-review { display:grid; gap:8px; min-width:0 }
  .pg-validation-review { justify-items:start }
  .pg-validation-header > .pg-validation-review:has([aria-expanded=true]) { flex:1 1 100% }
  .pg-validation-review > .pg-validation-card { box-sizing:border-box; width:100%; padding:12px; background:var(--pg-inset); border-radius:var(--pg-r8) }
  .pg-validation-preview > .pg-validation-fields > div,.pg-validation-review .pg-validation-fields > div {
    display:grid; gap:2px; padding:6px 0; border-top:1px solid var(--pg-line);
  }
  .pg-validation-preview > p:empty { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .pg-validation-list { margin:0; padding-inline-start:1.4em }
  .pg-validation-list li + li { margin-top:4px }
  .pg-validation-markdown :is(pre,table) { max-width:100%; overflow:auto }
  .pg-validation-note {
    padding-top:8px; border-top:1px solid var(--pg-line); justify-items:start;
  }
  .pg-validation-note .pg-validation-form { width:100% }
  .pg-validation-form label,.pg-validation-muted { font-size:12px; color:var(--pg-muted) }
  .pg-validation-form :is(input,textarea),.pg-validation-button {
    box-sizing:border-box; max-width:100%; min-height:var(--pg-h36); padding:6px 10px;
    border:1px solid var(--pg-control-line); border-radius:var(--pg-r6);
    background:var(--pg-control); color:var(--pg-text); font:inherit;
  }
  .pg-validation-form :is(input,textarea) { width:100%; min-width:0 }
  .pg-validation-form textarea { resize:vertical }
  .pg-validation-button { cursor:pointer }
  .pg-validation-button.is-quiet { color:var(--pg-accent-strong); border-color:transparent; background:transparent }
  .pg-validation-button:hover:not(:disabled) { background:var(--pg-hover); border-color:var(--pg-input-outline) }
  .pg-validation-button.is-primary {
    color:var(--dsw-alias-label-primary-foreground,var(--pg-on-accent));
    background:var(--dsw-alias-button-primary-fill,var(--pg-accent));
    border-color:var(--dsw-alias-button-primary-fill,var(--pg-accent)); font-weight:600;
  }
  .pg-validation-button.is-primary:hover:not(:disabled) {
    background:var(--dsw-alias-button-primary-hover,var(--pg-accent-hover));
    border-color:var(--dsw-alias-button-primary-hover,var(--pg-accent-hover));
  }
  .pg-validation-button:disabled {
    color:var(--pg-muted); background:var(--pg-hover); border-color:var(--pg-control-line); cursor:default;
  }
  .pg-validation :is(button,summary,input,textarea,h2,h3,.pg-validation-status):focus-visible {
    outline:2px solid var(--pg-accent); outline-offset:2px;
  }
`;
