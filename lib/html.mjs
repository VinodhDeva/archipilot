// Standalone HTML shell around a rendered diagram or explainer, and the artifact check that verifies it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { EXPLAINER_CSS, renderExplainer } from './explainer.mjs';
import { renderDiagram } from './render.mjs';
import { esc } from './svg.mjs';
import { TYPES } from './validate.mjs';

export const VERSION = '1.1.0';
const LABELS = { architecture: 'Architecture', workflow: 'Workflow', sequence: 'Sequence', dataflow: 'Data flow', lifecycle: 'Lifecycle', erd: 'Entity relationships', class: 'Class model', tree: 'Tree', timeline: 'Timeline', waterfall: 'Waterfall', explainer: 'Explainer' };
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Keeps "</script>" and HTML comments inside labels from ending the JSON block.
const safeJson = (s) => s.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Everything inside <main>; the check re-renders this from the embedded source.
export const renderBody = (type, ir) => (type === 'explainer' ? renderExplainer(ir) : `<div class="canvas">${renderDiagram(type, ir)}</div>`);

const PAGE_CSS = `:root{--bg:#eef1f4;--panel:#ffffff;--raise:#f6f8fa;--fg:#0f1720;--muted:#5b6675;--border:#dde2e8;--btn:#ffffff;--btn-hover:#eef1f4;--accent:#0d8f84;--accent-ink:#ffffff;--ring:#0d8f84}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#07090c;--panel:#0d1116;--raise:#131921;--fg:#e8edf2;--muted:#8a96a6;--border:#1e2630;--btn:#111720;--btn-hover:#18202b;--accent:#2dd4bf;--accent-ink:#04211e;--ring:#2dd4bf}}
:root[data-theme="dark"]{--bg:#07090c;--panel:#0d1116;--raise:#131921;--fg:#e8edf2;--muted:#8a96a6;--border:#1e2630;--btn:#111720;--btn-hover:#18202b;--accent:#2dd4bf;--accent-ink:#04211e;--ring:#2dd4bf}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1;transition:background-color .35s ease,color .35s ease}
.bar{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 24px;background:var(--bg);border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:10px;font-weight:650;letter-spacing:-.01em;font-size:15px}
.mark{width:18px;height:20px;background:var(--accent);clip-path:polygon(50% 0,100% 100%,50% 76%,0 100%);transition:transform .6s cubic-bezier(.2,.8,.2,1)}
.brand:hover .mark{transform:rotate(-12deg) translateY(-1px)}
.brand .sep{color:var(--border);font-weight:400}.brand .kind{color:var(--muted);font-weight:500}
.tools{display:flex;align-items:center;gap:6px}
.seg{display:inline-flex;background:var(--btn);border:1px solid var(--border);border-radius:10px;padding:2px}
.seg button{border:0;background:transparent;border-radius:8px}
button{font:inherit;font-size:13px;font-weight:550;color:var(--fg);background:var(--btn);border:1px solid var(--border);border-radius:10px;padding:6px 12px;cursor:pointer;transition:background-color .15s ease,color .15s ease,transform .12s ease,border-color .15s ease}
button:hover{background:var(--btn-hover)}button:active{transform:scale(.96)}
button:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
button.primary:hover{background:color-mix(in srgb,var(--accent) 88%,var(--fg))}
button[aria-pressed="true"]{color:var(--accent)}
.intro{max-width:1440px;margin:0 auto;padding:28px 24px 18px}
h1{margin:0;font-size:30px;line-height:1.1;letter-spacing:-.025em;font-weight:700}
.intro p{margin:6px 0 0;color:var(--muted);max-width:72ch;font-size:15.5px}
main{max-width:1440px;margin:0 auto;padding:0 24px 40px}
.canvas{background:var(--panel);border:1px solid var(--border);border-radius:14px;overflow:auto;padding:12px;transition:background-color .35s ease,border-color .35s ease}
.intro,main>*{animation:ap-rise .6s cubic-bezier(.2,.8,.2,1) both}main>*{animation-delay:.08s}
@keyframes ap-rise{from{opacity:0;transform:translateY(10px)}}
@media (prefers-reduced-motion:reduce){.intro,main>*{animation:none}}
@media (max-width:720px){.bar{padding:8px 12px}.intro{padding:20px 12px 12px}main{padding:0 12px 24px}h1{font-size:24px}.brand .kind,.brand .sep{display:none}}
${EXPLAINER_CSS}
${fs.readFileSync(new URL('./viewer.css', import.meta.url), 'utf8')}`;

// Viewer runtime and chrome, inlined so each artifact stays a single self-contained file.
const PAGE_JS = fs.readFileSync(new URL('./viewer.js', import.meta.url), 'utf8');

export function buildHtml(type, ir) {
  const source = JSON.stringify(ir);
  const ex = type === 'explainer';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="archipilot ${VERSION}">
<meta name="diagram-type" content="${type}">
<meta name="diagram-sha256" content="${sha256(source)}">
<title>${esc(ir.meta.title)}</title>
<style>${PAGE_CSS}</style>
</head>
<body${ex ? ' class="ex-page"' : ''}>
<header class="bar"><div class="brand"><span class="mark" aria-hidden="true"></span><span>ArchiPilot</span><span class="sep" aria-hidden="true">/</span><span class="kind">${esc(LABELS[type])}</span></div>
<div class="tools">${ex ? '' : '<button id="tour" class="primary" type="button" title="Walk through the flow step by step (T)">▶ Tour</button>'}<button id="motion" type="button" aria-pressed="false" title="Play or pause the flow animation (L)">○ Still</button><button id="theme" type="button" aria-label="Toggle dark or light theme" title="Theme">◐</button>${ex ? '' : '<span class="seg" role="group" aria-label="Export"><button id="svg" type="button" title="Download SVG">SVG</button><button id="png" type="button" title="Download PNG">PNG</button></span>'}</div></header>
<section class="intro"><h1>${esc(ir.meta.title)}</h1>${ir.meta.description ? `<p>${esc(ir.meta.description)}</p>` : ''}</section>
<main>${renderBody(type, ir)}</main>
<script type="application/json" id="diagram-source">${safeJson(source)}</script>
<script>${PAGE_JS}</script>
</body>
</html>
`;
}

// Static artifact checks: provenance matches the embedded source, the page body is exactly its render, no external loads.
export function checkHtml(html) {
  const d = [];
  const err = (code, message) => d.push({ severity: 'error', code, path: 'html', message });
  const meta = (name) => (html.match(new RegExp(`<meta name="${name}" content="([^"]*)">`)) || [])[1];
  const type = meta('diagram-type');
  if (!TYPES.includes(type)) err('type', `diagram-type meta is missing or unknown (${type})`);
  const src = (html.match(/<script type="application\/json" id="diagram-source">([\s\S]*?)<\/script>/) || [])[1];
  let ir = null;
  if (src == null) err('source', 'embedded diagram source is missing');
  else {
    try { ir = JSON.parse(src); } catch { err('source', 'embedded diagram source is not valid JSON'); }
    if (ir && sha256(JSON.stringify(ir)) !== meta('diagram-sha256')) err('provenance', 'diagram-sha256 does not match the embedded source');
  }
  if (ir && TYPES.includes(type)) {
    let expected = null;
    try { expected = renderBody(type, ir); } catch (e) { err('body-mismatch', `embedded source no longer renders: ${e.message}`); }
    const actual = (html.match(/<main>([\s\S]*)<\/main>/) || [])[1];
    if (expected != null && actual !== expected) err('body-mismatch', 'the page body does not match a render of the embedded source');
    // Nothing drawn outside <main>.
    const count = (s) => (s.match(/<svg[\s>]/g) || []).length;
    if (expected != null && count(html) !== count(expected)) err('svg', `expected ${count(expected)} <svg>, found ${count(html)}`);
  }
  if (/\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(html) || /@import|url\(\s*["']?https?:/i.test(html)) err('external', 'artifact references an external resource');
  if (html.length > 8 * 1024 * 1024) err('size', 'artifact is larger than 8 MB');
  return { ok: !d.length, type, sha256: sha256(html), diagnostics: d };
}
