const instrumentCss = `
  :where(.pg-theme-light) { color-scheme:light; }
  :where(.pg-theme-dark) { color-scheme:dark; }
  :where(.pg-controller,.pg-workbench,.pg-guide,.pg-card,.pg-task-modal,.pg-codex-chats) {
    --pg-base:light-dark(#f7f8fa,#090b0e); --pg-panel:light-dark(#fff,#0d1014); --pg-hover:light-dark(#e8edf2,#141920);
    --pg-line:light-dark(#d9e0e7,#1e232c); --pg-line-strong:light-dark(#b8c4d0,#2c3340);
    --pg-control:light-dark(#fff,#0f1216); --pg-control-line:light-dark(#ccd6e0,#262c36);
    --pg-selected:light-dark(#e2e9ef,#1e242d); --pg-input-outline:light-dark(#68798a,#808b9b);
    --pg-accent:light-dark(#5034dc,#c6f24e); --pg-accent-hover:light-dark(#4026be,#daff73);
    --pg-accent-soft:light-dark(#efebff,#12170c); --pg-accent-line:light-dark(#c2b7ff,#2e3a1e);
    --pg-on-accent:light-dark(#fff,#0a0c0f); --pg-accent-strong:var(--pg-accent);
    --pg-success:light-dark(#21633d,#c6f24e); --pg-success-soft:light-dark(#eaf6ed,#12170c);
    --pg-success-line:light-dark(#a9c9b3,#2e3a1e);
    --pg-info:light-dark(#175b89,#7cc0ff); --pg-info-line:light-dark(#b3cbe0,#23364a);
    --pg-info-soft:light-dark(#edf5fc,#0f1620);
    --pg-warning:light-dark(#824800,#ffb04a); --pg-warning-line:light-dark(#d7bb91,#4a3a1a);
    --pg-warning-soft:light-dark(#fff5e6,#120f09); --pg-warning-text:light-dark(#633c11,#e8d7bc);
    --pg-error:light-dark(#a32a21,#ff8e7a);
    --pg-text:light-dark(#17222e,#e6eaf0); --pg-muted:light-dark(#425267,#a3adbb); --pg-label:light-dark(#526277,#808b9b);
    --pg-bar:light-dark(#f0f3f7,#0b0d10); --pg-inset:light-dark(#f3f6f9,#0a0c0f);
    --pg-r4:4px; --pg-r6:6px; --pg-r8:8px; --pg-r10:10px; --pg-r14:14px;
    --pg-s4:4px; --pg-s8:8px; --pg-s12:12px; --pg-s16:16px; --pg-s24:24px;
    --pg-h30:30px; --pg-h36:36px; --pg-h42:42px;
    --pg-font-body:"Noto Sans SC",system-ui,sans-serif;
    --pg-font-title:"Space Grotesk",var(--pg-font-body);
    --pg-font-mono:"JetBrains Mono","Cascadia Mono",Consolas,"SF Mono",ui-monospace,monospace;
    --pg-grid:radial-gradient(color-mix(in srgb,var(--pg-text) 5%,transparent) 1px,transparent 1px) 0 0 / 22px 22px;
    color:var(--pg-text);
    accent-color:var(--pg-accent);
    font-family:var(--pg-font-body);
  }
  :where(.pg-controller,.pg-workbench,.pg-guide,.pg-card,.pg-task-modal,.pg-codex-chats) ::selection {
    background:color-mix(in srgb,var(--pg-accent) 25%,var(--pg-base)); color:var(--pg-text);
  }
  :where(.pg-controller-brand,.pg-controller-chat-head,.pg-controller-tasks,.pg-workbench,.pg-guide,.pg-card,.pg-task-modal) :is(h1,h2,h3) {
    font-family:var(--pg-font-title);
  }
`;

const css = instrumentCss + `

  .pg-guide,.pg-card{box-sizing:border-box;max-width:100%;line-height:1.55;color:var(--pg-text);border:1px solid var(--pg-line);border-radius:var(--pg-r10);background:var(--pg-panel);padding:12px 14px}
  .pg-guide{margin:4px 0 8px}
  .pg-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .pg-card.pg-controller-sync { display:flex; align-items:center; gap:8px; padding:7px 12px; color:var(--pg-muted); font-size:12px; min-width:0 }
  .pg-controller-sync-label { flex-shrink:0 }
  .pg-controller-sync-detail { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .pg-upgrade-notices:empty { display:none }
  .pg-upgrade-notice { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; padding:10px 16px; border-bottom:1px solid var(--pg-line); background:var(--pg-control); color:var(--pg-text); font-size:13px }
  .pg-upgrade-notice > span { flex:1 1 240px; overflow-wrap:anywhere }
  .pg-upgrade-notice > a { color:var(--pg-info); text-underline-offset:3px }
  .pg-upgrade-notice .pg-button { min-height:32px }
  .pg-brand{display:flex;align-items:center;gap:8px;min-width:0;overflow-wrap:anywhere;font-weight:600;font-size:14px;line-height:1.4;margin:0}
  .pg-column-heading h2{margin:0}
  .pg-confirm-title{margin:0;font:inherit;font-size:14px;line-height:1.4}
  .pg-mark{color:var(--pg-accent);font-weight:700}
  .pg-guide p,.pg-note{font-size:12px;line-height:1.6;color:var(--pg-muted);margin:8px 0}
  .pg-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .pg-button{min-height:var(--pg-h36);font:inherit;font-size:13px;line-height:1.4;padding:6px 14px;border-radius:var(--pg-r8);border:1px solid var(--pg-line-strong);background:transparent;color:var(--pg-text);cursor:pointer}
  .pg-button:hover:not(:disabled){background:var(--pg-hover);border-color:var(--pg-input-outline)}
  button.pg-copy-button[data-copy-label]{display:inline-grid;place-items:center}
  .pg-copy-button>span,.pg-copy-button::before,.pg-copy-button::after{grid-area:1/1}
  .pg-copy-button::before{content:attr(data-copy-alternate);visibility:hidden}
  .pg-copy-button::after{content:attr(data-copy-label);visibility:hidden}
  button.pg-copy-button[data-copied=true]{color:var(--pg-success)}
  .pg-button.pg-copy-button[data-copied=true]{border-color:var(--pg-success)}
  .pg-button.pg-bookmark{box-sizing:border-box;display:inline-grid;place-items:center;flex:none;width:28px;height:28px;min-height:28px;padding:0;border-color:transparent;border-radius:var(--pg-r6);color:var(--pg-label)}
  .pg-button.pg-bookmark:hover:not(:disabled){background:var(--pg-hover);border-color:transparent}
  .pg-button.pg-bookmark[aria-pressed="true"]{color:#F59E0B}
  .pg-button:focus-visible,.pg-input:focus-visible,.pg-session-picker:focus-visible,.pg-split-control input:focus-visible,.pg-raw summary:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-button:is(:disabled,[aria-disabled="true"]){background:var(--pg-hover);border-color:var(--pg-control-line);color:var(--pg-label);cursor:default}
  .pg-toggle{border:0;background:transparent;padding:3px 0;color:var(--pg-muted)}
  .pg-card h3{font-family:var(--pg-font-title);font-weight:600;font-size:14px;line-height:1.5;margin:0;overflow-wrap:anywhere}
  .pg-badge{display:inline-flex;align-items:center;gap:6px;min-height:20px;font-size:11.5px;border:1px solid var(--pg-control-line);border-radius:var(--pg-r4);padding:0 6px;color:var(--pg-muted);white-space:nowrap}
  .pg-badge:is([data-tone=running],[data-tone=result],[data-tone=evaluating],[data-tone=warning],[data-tone=scored],[data-tone=error],[data-tone=unknown])::before {content:"";width:7px;height:7px;box-sizing:border-box;border-radius:50%;background:currentColor;flex:none}
  .pg-badge:is([data-tone=running],[data-tone=open],[data-tone=success]){color:var(--pg-success)}
  .pg-badge:is([data-tone=result],[data-tone=scored]){color:var(--pg-text)}
  .pg-badge[data-tone=scored]::before{border-radius:0}
  .pg-badge[data-tone=evaluating]{color:var(--pg-info)}
  .pg-badge[data-tone=warning]{color:var(--pg-warning)}
  .pg-badge[data-tone=error],.pg-error{color:var(--pg-error)}
  .pg-badge[data-tone=error]::before{border:1.5px solid currentColor;background:none}
  .pg-badge[data-tone=unknown]::before{width:9px;height:9px;border:1px solid var(--pg-label);border-radius:2px;background:repeating-linear-gradient(135deg,var(--pg-label) 0 1.5px,transparent 1.5px 3.5px)}
  .pg-badge[data-tone=running]::before{animation:pg-signal-pulse 1.8s ease-out infinite}
  .pg-quota-pill{display:inline-flex;align-items:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 6px;border-radius:999px;border:1px solid transparent;font-size:10.5px;line-height:1.35;font-weight:500}
  .pg-quota-pill[data-quota=free]{border-color:var(--pg-success-line);background:var(--pg-success-soft);color:var(--pg-success)}
  .pg-quota-pill[data-quota=charged]{background:color-mix(in srgb,var(--pg-muted) 10%,transparent);color:var(--pg-label)}
  .pg-subtype-pill{display:inline-flex;align-items:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 6px;border-radius:4px;border:1px solid var(--pg-line);background:var(--pg-inset);color:var(--pg-label);font:10px/1.4 var(--pg-font-mono)}
  .pg-queue-box,.pg-diag-box{display:grid;gap:6px;margin-top:8px;padding:10px 12px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-inset);font-size:12px}
  .pg-diag-heading{font-size:11px;font-weight:600;color:var(--pg-label);letter-spacing:.02em}
  .pg-diag-list{display:grid;gap:4px;margin:0}
  .pg-diag-list>div{display:grid;grid-template-columns:minmax(72px,auto) minmax(0,1fr);gap:8px;align-items:baseline}
  .pg-diag-list dt{color:var(--pg-muted);font-size:11.5px;white-space:nowrap}
  .pg-diag-list dd{margin:0;color:var(--pg-text);overflow-wrap:anywhere;font-size:12px}
  .pg-queue-hint{margin:4px 0 0;padding:8px 10px;border:1px solid var(--pg-warning-line);border-radius:6px;background:var(--pg-warning-soft);color:var(--pg-warning-text);font-size:11.5px;line-height:1.55}
  .pg-tool-tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px}
  @keyframes pg-signal-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--pg-success) 55%,transparent)}70%,100%{box-shadow:0 0 0 6px transparent}}
  @media(prefers-reduced-motion:reduce){.pg-badge[data-tone=running]::before{animation:none}}
  .pg-facts{display:flex;gap:8px 16px;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--pg-muted)}
  .pg-score{font-family:var(--pg-font-mono);font-size:15px;font-weight:600;margin:12px 0 8px}
  .pg-list{list-style:none;padding:0;margin:10px 0 0}
  .pg-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:9px 0;border-top:1px solid var(--pg-line);font-size:12px}
  .pg-row .pg-badge{align-self:start}
  .pg-row-main{min-width:0;overflow-wrap:anywhere}
  .pg-row-sub{margin-top:4px;color:var(--pg-muted)}
  .pg-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;margin:8px 0}
  .pg-metric{padding:8px 10px;border:1px solid var(--pg-line);border-radius:8px}
  .pg-metric dt{font-size:11px;color:var(--pg-muted);overflow-wrap:anywhere}
  .pg-metric dd{margin:5px 0 0;font-size:17px;font-weight:600}
  .pg-raw{font-size:12px;margin-top:10px;color:var(--pg-muted)}
  .pg-raw summary{cursor:pointer}
  .pg-raw pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;font:inherit;font-size:12px;line-height:1.6}
  .pg-error{font-size:12px;line-height:1.6;overflow-wrap:anywhere;white-space:pre-line}
  .pg-card footer{margin-top:10px;font-size:11px;color:var(--pg-muted)}
  .pg-primary{background:var(--pg-accent);border-color:transparent;color:var(--pg-on-accent);font-weight:600}
  .pg-primary:hover:not(:disabled):not([aria-disabled="true"]){background:var(--pg-accent-hover);border-color:transparent}
  .pg-list-action{background:var(--pg-accent-soft);border-color:var(--pg-accent);color:var(--pg-accent);font-weight:600}
  .pg-risk{background:var(--pg-warning);border-color:transparent;color:var(--pg-warning-soft);font-weight:600}
  .pg-risk:hover:not(:disabled){background:var(--pg-warning);border-color:transparent}
  .pg-input{box-sizing:border-box;min-height:var(--pg-h36);padding:6px 10px;font:inherit;color:var(--pg-text);background:var(--pg-control);border:1px solid var(--pg-control-line);border-radius:var(--pg-r8)}
  .pg-input:disabled{background:var(--pg-hover);color:var(--pg-label)}
  .pg-input::placeholder,.pg-codex-chats textarea::placeholder{color:var(--pg-label)}
  .pg-confirm-impact{display:flex;align-items:flex-start;gap:8px;margin:10px 0;padding:10px;border:1px solid var(--pg-warning);border-radius:8px;color:var(--pg-warning);font-size:12px;line-height:1.5}.pg-readonly{box-sizing:border-box;padding:8px 10px;border:1px solid var(--pg-line);border-radius:7px;background:var(--pg-panel);color:var(--pg-muted);font-size:12px}.pg-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
`;

const taskModalCss = instrumentCss + `
    .pg-task-modal{--pg-task-accent:var(--pg-accent);--pg-task-text:var(--pg-text);--pg-task-secondary:var(--pg-muted);--pg-task-base:var(--pg-base);--pg-task-subtle:color-mix(in srgb,var(--pg-task-text) 3%,var(--pg-task-base));--pg-task-border:var(--pg-line);--pg-task-error:var(--pg-error);box-sizing:border-box;width:544px;max-width:100%;max-height:calc(100dvh - 96px);gap:0;padding:0;border-radius:var(--pg-r14);background:var(--pg-task-base);color:var(--pg-task-text);font-size:14px;overflow:hidden}
    .pg-task-modal *{box-sizing:border-box}.pg-task-modal ::selection{background:color-mix(in srgb,var(--pg-task-accent) 25%,var(--pg-task-base));color:var(--pg-task-text)}
    .pg-task-modal svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex:none}
    .pg-task-header{position:relative;flex:none;padding:24px 24px 0}.pg-task-header h2{padding-right:36px;margin:0;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.2px}.pg-task-subtitle{margin:6px 0 0;color:var(--pg-task-secondary);font-size:13px;line-height:20px}
    .pg-task-close{position:absolute;top:20px;right:20px;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--pg-task-secondary);cursor:pointer}.pg-task-close:hover:not(:disabled){background:var(--pg-task-subtle);color:var(--pg-task-text)}
    .pg-task-body{display:grid;gap:24px;min-height:0;padding:24px;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--pg-task-border) transparent}
    .pg-task-summary{padding:16px;border-radius:10px;background:var(--pg-task-subtle)}.pg-task-summary-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.pg-task-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;margin:0;font-size:16px;line-height:25px;font-weight:500}.pg-task-mode{flex:none;margin-top:2px;padding:1px 7px;border:1px solid var(--pg-task-border);border-radius:5px;color:var(--pg-task-secondary);font-size:11px;line-height:18px;white-space:nowrap}.pg-task-id{margin:7px 0 0;color:var(--pg-task-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
    .pg-task-field{display:grid;gap:8px}.pg-task-field label{font-size:14px;font-weight:500;line-height:21px}.pg-task-select-wrap{position:relative;min-width:0}.pg-task-select-wrap>svg{position:absolute;top:13px;left:13px;pointer-events:none;color:var(--pg-task-secondary)}.pg-task-select-wrap>.pg-task-chevron{top:14px;right:13px;left:auto;width:15px;height:15px}
    .pg-task-select{appearance:none;display:block;width:100%;height:var(--pg-h42);padding:0 40px;border:1px solid var(--pg-task-border);border-radius:8px;background:var(--pg-task-base);color:var(--pg-task-text);font:inherit;font-size:14px;line-height:22px}.pg-task-select[data-empty=true]{color:var(--pg-task-secondary)}.pg-task-select:hover:not(:disabled){border-color:var(--pg-task-secondary)}.pg-task-select:disabled{background:var(--pg-task-subtle);color:var(--pg-task-secondary)}.pg-task-select[aria-invalid=true]{border-color:var(--pg-task-error)}
    .pg-task-path{margin:0;padding:10px 12px;border:1px solid var(--pg-line);border-radius:7px;background:var(--pg-task-subtle);color:var(--pg-task-secondary);font-size:12px;line-height:20px;overflow-wrap:anywhere;white-space:pre-wrap}.pg-task-hint{margin:0;color:var(--pg-task-secondary);font-size:12px;line-height:19px}
    .pg-task-add{justify-self:start;display:flex;align-items:center;gap:7px;height:36px;margin-top:4px;padding:0 10px 0 8px;border:1px solid var(--pg-task-border);border-radius:7px;background:var(--pg-task-base);color:var(--pg-task-secondary);font:inherit;font-size:12px;cursor:pointer}.pg-task-add svg{width:15px;height:15px}.pg-task-add:hover:not(:disabled){background:var(--pg-task-subtle);border-color:var(--pg-task-secondary)}.pg-task-error{margin:2px 0 0;color:var(--pg-task-error);font-size:12px;line-height:20px;overflow-wrap:anywhere}
    .pg-task-footer{flex:none;padding:16px 24px 20px;border-top:1px solid var(--pg-line)}.pg-task-footer p{margin:0 0 16px;color:var(--pg-task-secondary);font-size:12px;line-height:19px}.pg-task-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px}
    .pg-task-button{display:flex;align-items:center;justify-content:center;gap:8px;min-width:76px;height:var(--pg-h42);padding:0 16px;border:1px solid var(--pg-task-border);border-radius:8px;background:var(--pg-task-base);color:var(--pg-task-text);font:inherit;font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer}
    .pg-task-button:hover:not(:disabled){background:var(--pg-task-subtle);border-color:var(--pg-task-secondary)}
    .pg-task-create{min-width:144px;border-color:transparent;background:var(--pg-accent);color:var(--pg-on-accent)}
    .pg-task-create:hover:not(:disabled){background:var(--pg-accent-hover);border-color:transparent}
    .pg-task-button:disabled,.pg-task-add:disabled,.pg-task-close:disabled{cursor:default;color:var(--pg-label)}
    .pg-task-create:disabled{border-color:transparent;background:color-mix(in srgb,var(--pg-task-text) 8%,var(--pg-task-base))}
    .pg-task-create[data-busy=true]{background:var(--pg-accent);color:var(--pg-on-accent)}
    .pg-task-create svg{width:15px;height:15px;animation:pg-task-spin 1s linear infinite}
    .pg-task-modal button:focus-visible,.pg-task-select:focus-visible{outline:2px solid var(--pg-task-accent);outline-offset:3px}.pg-task-select:focus-visible{border-color:var(--pg-task-accent);outline-offset:2px}
    @keyframes pg-task-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.pg-task-create svg{animation:none}}
    @media(max-width:600px){.pg-task-header{padding:22px 20px 0}.pg-task-header h2{font-size:19px}.pg-task-body{padding:20px;gap:20px}.pg-task-footer{padding:16px 20px 20px}.pg-task-summary{padding:14px}}
  `;

export { css, taskModalCss };

