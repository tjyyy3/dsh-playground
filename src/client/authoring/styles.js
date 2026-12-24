export const authoringStarterCss = `
  .pg-author-starters{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;padding:4px var(--dsh-composer-side-clearance,0) 10px;font-size:13px}
  .pg-author-starters button{font:inherit;line-height:1.4;cursor:pointer;color:inherit;padding:6px 12px;border-radius:16px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:transparent}
  .pg-author-starters button:is(:hover,:focus-visible){background:color-mix(in srgb,currentColor 7%,transparent);border-color:currentColor}
  .pg-author-starters button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
  .pg-author-starters [role=status]{flex-basis:100%;text-align:center}
`;

export const authoringCss = `
  .pg-author{display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr) minmax(190px,285px);flex:1;min-width:0;min-height:0;overflow:auto;background:var(--pg-base);color:var(--pg-text)}
  .pg-author *{box-sizing:border-box}
  .pg-author :is(h1,h2){font-family:var(--pg-font-title)}
  .pg-author-rail,.pg-author-meta{min-width:0;background:var(--pg-panel);padding:16px 12px}
  .pg-author-rail{border-inline-end:1px solid var(--pg-line);display:flex;flex-direction:column;gap:6px}
  .pg-author-rail h2{margin:8px 9px 2px;color:var(--pg-muted);font:11px var(--pg-font-mono,ui-monospace,monospace);letter-spacing:.08em}
  .pg-author-rail details{margin:12px 9px;color:var(--pg-muted);font-size:12px}
  .pg-author-rail details summary{cursor:pointer;color:var(--pg-text)}
  .pg-author-rail details p{margin:8px 0}
  .pg-author button.pg-author-new{width:100%;min-height:38px}
  .pg-author-draft{padding:10px 12px;color:inherit;background:transparent;border:1px solid transparent;border-radius:8px;text-align:start;cursor:pointer;overflow-wrap:anywhere}
  .pg-author-draft:hover,.pg-author-draft[aria-current]{background:var(--pg-hover);border-color:var(--pg-line)}
  .pg-author-core{align-self:start;display:flex;flex-direction:column;gap:18px;width:100%;max-width:900px;justify-self:center;min-width:0;padding:22px 28px 36px}
  .pg-author-banner{margin:0;padding:10px 14px;border:1px solid var(--pg-info-line);border-radius:8px;background:color-mix(in srgb,var(--pg-info) 9%,var(--pg-base));font-size:12.5px;line-height:1.5}
  .pg-author-heading{display:grid;gap:4px}
  .pg-author-heading h1{margin:0;font-size:24px;line-height:1.3;font-weight:600;letter-spacing:-.015em;overflow-wrap:anywhere}
  .pg-author-heading p{margin:0;font-size:13px;color:var(--pg-muted)}
  .pg-author-mono,.pg-author code,.pg-author-steps li>span{font-family:var(--pg-font-mono,ui-monospace,monospace);font-size:11px;overflow-wrap:anywhere;color:var(--pg-muted)}
  .pg-author-steps{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
  .pg-author-steps li{display:flex;flex-direction:column;gap:4px;padding:8px 12px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-panel);color:var(--pg-muted);font-size:13px}
  .pg-author-steps li[aria-current]{border-color:var(--pg-accent);background:var(--pg-accent-soft);color:var(--pg-text)}
  .pg-author-steps li[aria-current]>span{color:var(--pg-accent-strong)}
  .pg-author-actions{display:flex;flex-wrap:wrap;gap:8px}
  .pg-author-card{min-width:0;border:1px solid var(--pg-line);border-radius:12px;background:var(--pg-panel);overflow:hidden}
  .pg-author-card header{display:flex;align-items:center;flex-wrap:wrap;gap:9px;padding:12px 15px;border-bottom:1px solid var(--pg-line)}
  .pg-author-card h2,.pg-author-meta h2{margin:0;font-size:15px;font-weight:600}
  .pg-author-card header button:first-of-type{margin-inline-start:auto}
  .pg-author-note,.pg-author-error{margin:0;padding:11px 15px;color:var(--pg-muted);font-size:12px}
  .pg-author-error{border-radius:8px;background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-base));color:var(--pg-error)}
  .pg-author-findings{margin:0;padding:0;list-style:none}
  .pg-author-findings li{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,auto);align-items:start;gap:10px;padding:11px 15px;font-size:13px;line-height:1.4}
  .pg-author-findings li+li{border-top:1px solid var(--pg-line)}
  .pg-author-finding-copy{display:grid;gap:3px;overflow-wrap:anywhere}
  .pg-author-finding-copy small{font-size:12px;color:var(--pg-muted)}
  .pg-author-findings code{max-width:160px}
  .pg-author-severity{margin-top:1px;padding:2px 5px;border-radius:4px;background:var(--pg-warning-soft);color:var(--pg-warning);font-size:10px;font-weight:600}
  .pg-author-severity[data-severity="error"]{background:color-mix(in srgb,var(--pg-error) 12%,var(--pg-base));color:var(--pg-error)}
  .pg-author-facts,.pg-author-counts,.pg-author-meta dl{margin:0}
  .pg-author-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 14px;padding:12px 15px 10px;font-size:12px}
  .pg-author dd{margin:0;overflow-wrap:anywhere}
  .pg-author dt{color:var(--pg-muted)}
  .pg-author-counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:8px;padding:0 15px 12px}
  .pg-author-counts div{padding:7px 9px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-base)}
  .pg-author-counts dt{font-size:11px}
  .pg-author-counts dd{margin-top:3px;font:500 15px var(--pg-font-mono,ui-monospace,monospace)}
  .pg-author-meta{border-inline-start:1px solid var(--pg-line);padding:20px 16px}
  .pg-author-meta>h2{margin-bottom:16px}
  .pg-author-meta label{display:grid;gap:6px;font-size:12px;color:var(--pg-muted)}
  .pg-author-meta input{width:100%;min-width:0;padding:8px 9px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-base);color:var(--pg-text)}
  .pg-author-meta dl{display:grid;gap:10px;margin-top:14px;font-size:12px}
  .pg-author-meta dd{margin-top:3px}
  .pg-author :is(button,a,input,summary):focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-author-upload{display:grid;gap:10px;margin-top:20px;font-size:12px}
  .pg-author-upload-card,.pg-author-upload-record{min-width:0;display:grid;gap:10px;padding:12px;border:1px solid var(--pg-line);border-radius:8px;background:var(--pg-base)}
  .pg-author-upload-card h2{padding-bottom:10px;border-bottom:1px solid var(--pg-line)}
  .pg-author-upload :is(p,dl){margin:0}
  .pg-author-upload p,.pg-author-upload time{color:var(--pg-muted);line-height:1.45}
  .pg-author-upload select{width:100%;min-width:0;padding:6px;border:1px solid var(--pg-line);border-radius:6px;background:var(--pg-panel);color:var(--pg-text)}
  .pg-author-upload select:focus-visible{outline:2px solid var(--pg-accent);outline-offset:2px}
  .pg-author-upload-sha{display:block;margin-top:4px}
  .pg-author-upload p.pg-author-upload-alert{color:var(--pg-error)}
  .pg-author-upload-history{display:grid;gap:8px}
  .pg-author-upload-history header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
  .pg-author-upload-status{display:grid;gap:3px}
  .pg-author-upload-status time{font-family:var(--pg-font-mono,ui-monospace,monospace);font-size:10px}
  .pg-author-upload-status[data-state=received]{color:var(--pg-accent-strong)}
  .pg-author-upload-status[data-state=unknown]{color:var(--pg-warning)}
  .pg-author-upload-status[data-state=rejected]{color:var(--pg-error)}
  .pg-author-upload-record details dl{margin-top:8px}
  .pg-author-upload-record summary{cursor:pointer}
  .pg-author-upload a{color:var(--pg-accent-strong)}
  @container (max-width:1080px){.pg-author{grid-template-columns:minmax(145px,190px) minmax(0,1fr) minmax(145px,195px)}.pg-author-core{padding-inline:18px}}
  @container (max-width:760px){.pg-author{grid-template-columns:minmax(135px,175px) minmax(0,1fr)}.pg-author-meta{grid-column:2;border-inline-start:0;border-top:1px solid var(--pg-line)}.pg-author-rail{grid-row:span 2}}
  @container (max-width:500px){.pg-author{grid-template-columns:minmax(0,1fr)}.pg-author-meta,.pg-author-rail{grid-column:auto;grid-row:auto}.pg-author-rail{border-inline-end:0;border-bottom:1px solid var(--pg-line)}.pg-author-core{padding:14px}.pg-author-findings li{grid-template-columns:auto minmax(0,1fr)}.pg-author-findings code{grid-column:2}}
`;
