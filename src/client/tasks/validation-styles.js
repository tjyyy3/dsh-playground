export const validationStyles = `
  .pg-controller-validation {
    flex:none; max-height:42%; min-width:0; overflow:auto; padding:8px 12px; border-bottom:1px solid var(--pg-line);
  }
  .pg-validation-picker { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:8px; font-size:12px }
  .pg-validation-official { border-inline-start:2px solid var(--pg-line); padding-inline-start:10px; }
  .pg-validation-official h3 { font-size:14px; margin:0 0 6px }
  .pg-validation-official p { margin:4px 0; white-space:pre-wrap }
  .pg-validation {
    display:grid; gap:12px; box-sizing:border-box; min-width:0; padding:clamp(12px,3%,20px);
    border:1px solid var(--pg-line); border-radius:var(--pg-r10);
    background:var(--pg-panel); color:var(--pg-text); font-size:13px; line-height:1.55; overflow-wrap:anywhere;
  }
  .pg-validation-header,.pg-validation-actions {
    display:flex; flex-wrap:wrap; align-items:center; gap:8px;
  }
  .pg-validation-header { justify-content:space-between }
  .pg-validation .pg-validation-header h2,.pg-validation .pg-validation-card h3 {
    margin:0; color:var(--pg-text); line-height:1.35; font-weight:600;
  }
  .pg-validation .pg-validation-header h2 { font-size:17px }
  .pg-validation .pg-validation-card h3 { font-size:14px }
  .pg-validation-fields { display:grid; gap:4px; margin:0; min-width:0 }
  .pg-validation-fields > div {
    display:flex; flex-wrap:wrap; align-items:baseline; column-gap:12px;
  }
  .pg-validation-fields dt { flex:0 1 108px; color:var(--pg-muted); font-size:12px }
  .pg-validation-fields dd { flex:1 1 140px; min-width:0; margin:0; white-space:pre-wrap }
  .pg-validation-card,.pg-validation-form,.pg-validation-note { display:grid; gap:8px; min-width:0 }
  .pg-validation-card {
    padding:12px; border:1px solid var(--pg-line); border-radius:var(--pg-r8); background:var(--pg-base);
  }
  .pg-validation-plan { border-inline-start:3px solid var(--pg-accent) }
  .pg-validation-record { border-inline-start:3px solid var(--pg-success) }
  .pg-validation .pg-validation-body,.pg-validation .pg-validation-error { margin:0; white-space:pre-wrap }
  .pg-validation-error { color:var(--pg-error) }
  .pg-validation-status:not(:empty) {
    justify-self:start; padding:3px 8px; border:1px solid var(--pg-info-line);
    border-radius:var(--pg-r6); color:var(--pg-info); background:var(--pg-info-soft); font-weight:600;
  }
  .pg-validation-status[data-status=completed] {
    color:var(--pg-success); background:var(--pg-success-soft); border-color:var(--pg-success-line);
  }
  .pg-validation-status:is([data-status=blocked],[data-status=unknown]) {
    color:var(--pg-warning-text); background:var(--pg-warning-soft); border-color:var(--pg-warning-line);
  }
  .pg-validation-status:empty { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .pg-validation-details { min-width:0 }
  .pg-validation-details summary { cursor:pointer; color:var(--pg-accent-strong); width:fit-content; max-width:100% }
  .pg-validation-details > :not(summary) { margin-block-start:8px }
  .pg-validation-preview,.pg-validation-progress,.pg-validation-review { display:grid; gap:8px; min-width:0 }
  .pg-validation-review { justify-items:start; padding-top:8px; border-top:1px solid var(--pg-line) }
  .pg-validation-review > .pg-validation-card { box-sizing:border-box; width:100% }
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
