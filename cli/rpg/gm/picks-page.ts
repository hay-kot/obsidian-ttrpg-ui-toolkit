/**
 * The page `rpg gm picks` writes: one self-contained HTML file (no network,
 * no fonts to fetch) that a model publishes as an artifact. A card a PC, each
 * field a list of options with what each does, party questions, reference
 * cards, and a sticky "Copy picks" bar whose text the player pastes back.
 * Picks are kept in the browser (localStorage, keyed by the title) so a
 * reload or a republish of the same page keeps them.
 */

import type { PicksSpec } from "./picks";

const CSS = `
:root{color-scheme:light dark;
 --bg:light-dark(#f3ede1,#17140f);--panel:light-dark(#fbf7ef,#221d16);--ink:light-dark(#2a2118,#ece3d3);
 --muted:light-dark(#6f6152,#a89a86);--line:light-dark(#d8ccb6,#3a3227);--accent:light-dark(#8a3b12,#e39a5b);
 --ok:light-dark(#2e6b34,#8fd19a);--warn:light-dark(#8a6a12,#e0c070)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 Georgia,"Iowan Old Style",serif}
header{padding:16px 18px 4px}
h1{font-size:23px;margin:0 0 2px;font-weight:600;text-wrap:balance}
.sub{color:var(--muted);font:13px system-ui,sans-serif}
.intro{max-width:80ch;font:14px/1.5 system-ui,sans-serif;color:var(--muted);padding:0 18px}
.intro p{margin:6px 0}
main{padding:8px 18px 24px;display:grid;gap:16px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px;align-items:start}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.card h2{font-size:19px;margin:0}
.stats{font:12.5px/1.4 system-ui,sans-serif;color:var(--muted)}
.stats b{color:var(--ink)}
.tip{font:12px/1.4 system-ui,sans-serif;color:var(--muted);border-left:3px solid var(--line);padding-left:8px;margin:6px 0 10px}
fieldset{border:0;margin:0;padding:0;min-width:0}
legend{font:600 11.5px/1.2 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-bottom:4px;padding:0}
.help{font:12px/1.4 system-ui,sans-serif;color:var(--muted);margin:0 0 6px}
.opts{display:flex;flex-direction:column;gap:2px;max-height:340px;overflow:auto;padding-right:2px}
.opt{display:grid;grid-template-columns:20px 1fr;gap:2px 6px;padding:5px 6px;border-radius:6px;cursor:pointer;font:13.5px/1.35 system-ui,sans-serif}
.opt:hover{background:color-mix(in srgb,var(--accent) 8%,transparent)}
.opt input{margin:2px 0 0;accent-color:var(--accent)}
.opt .d{grid-column:2;font-size:12px;color:var(--muted)}
.opt .w{color:var(--ok);font-weight:600}
.opt.recd{border-left:3px solid var(--ok)}
.opt.on{background:color-mix(in srgb,var(--accent) 14%,transparent)}
.opt.blocked .n{color:var(--muted)}
.why{font:600 10.5px system-ui,sans-serif;color:var(--warn);margin-left:6px;text-transform:uppercase;letter-spacing:.03em}
.rec{font:600 10.5px system-ui,sans-serif;color:var(--ok);margin-left:6px;text-transform:uppercase;letter-spacing:.03em}
input[type=text],textarea{width:100%;font:14px system-ui,sans-serif;padding:6px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
textarea{min-height:40px;resize:vertical}
.filter{margin-bottom:4px}
.party{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;display:grid;gap:12px}
.party h2,.refs h2{font-size:18px;margin:0}
.refs{display:grid;gap:10px}
.ref{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px;font:13px/1.45 system-ui,sans-serif}
.ref h3{font:600 15px Georgia,serif;margin:0 0 4px}
.ref dl{margin:0;display:grid;grid-template-columns:max-content 1fr;gap:3px 12px}
.ref dt{font-weight:600}.ref dd{margin:0;color:var(--muted)}
.copybar{position:sticky;bottom:0;background:var(--panel);border-top:1px solid var(--line);padding:10px 18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#out{flex:1;min-width:240px;font:12px ui-monospace,monospace;height:64px}
button{font:13px system-ui,sans-serif;padding:8px 12px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:light-dark(#fff,#1a120a);font-weight:600}
.done{color:var(--ok);font:13px system-ui,sans-serif}
@media (max-width:520px){main{padding:8px 10px 24px}.cards{grid-template-columns:1fr}
.copybar{display:grid;grid-template-columns:auto 1fr auto;padding:8px 10px;gap:8px}#out{min-width:0;height:44px}.done{grid-column:1/-1}}
`;

const SCRIPT = `
const S=JSON.parse(document.getElementById('spec').textContent);
const KEY='rpg-picks:'+S.title;
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const md=s=>esc(s).replace(/\\*\\*(.+?)\\*\\*/g,'<b>$1</b>');
let P={};try{P=JSON.parse(localStorage.getItem(KEY))||{}}catch(e){}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(P))}catch(e){}out()};
const OTHER='Other (write it)';
function init(scope,f){const k=scope+'.'+f.id;if(P[k]===undefined)P[k]=f.kind==='many'?(f.default?f.default.split('|'):[]):(f.default??'');if(P[k+'#other']===undefined)P[k+'#other']='';return k}
function field(scope,f){
  const k=init(scope,f);const fs=document.createElement('fieldset');
  fs.innerHTML='<legend>'+esc(f.label)+'</legend>'+(f.help?'<p class="help">'+md(f.help)+'</p>':'');
  if(f.kind==='text'){const t=document.createElement('textarea');t.placeholder=f.placeholder||'';t.value=P[k];t.oninput=()=>{P[k]=t.value;save()};fs.append(t);return fs}
  const opts=[...(f.options||[]).filter(o=>o.recommended),...(f.options||[]).filter(o=>!o.recommended)];if(f.free)opts.push({label:OTHER});
  if(opts.length>12){const q=document.createElement('input');q.type='text';q.placeholder='Filter…';q.className='filter';q.oninput=()=>{const w=q.value.toLowerCase();box.querySelectorAll('.opt').forEach(o=>o.style.display=o.textContent.toLowerCase().includes(w)?'':'none')};fs.append(q)}
  const box=document.createElement('div');box.className='opts';
  const name=k.replace(/\\W/g,'_');
  for(const o of opts){const on=f.kind==='many'?P[k].includes(o.label):P[k]===o.label;
    const l=document.createElement('label');l.className='opt'+(on?' on':'')+(o.blocked?' blocked':'')+(o.recommended?' recd':'');
    l.innerHTML='<input type="'+(f.kind==='many'?'checkbox':'radio')+'" name="'+name+'"'+(on?' checked':'')+'><span class="n">'+md(o.label)+(o.recommended?'<span class="rec">recommended</span>':'')+(o.blocked?'<span class="why">'+esc(o.blocked)+'</span>':'')+'</span>'+(o.why?'<span class="d w">'+md(o.why)+'</span>':'')+(o.detail?'<span class="d">'+md(o.detail)+'</span>':'');
    l.querySelector('input').onchange=e=>{if(f.kind==='many'){P[k]=e.target.checked?[...new Set([...P[k],o.label])]:P[k].filter(x=>x!==o.label)}else P[k]=o.label;
      box.querySelectorAll('.opt').forEach(x=>x.classList.toggle('on',x.querySelector('input').checked));oth.hidden=!(f.kind==='many'?P[k].includes(OTHER):P[k]===OTHER);save()};
    box.append(l)}
  fs.append(box);
  const oth=document.createElement('input');oth.type='text';oth.placeholder='Your own';oth.value=P[k+'#other'];oth.hidden=!(f.kind==='many'?P[k].includes(OTHER):P[k]===OTHER);oth.oninput=()=>{P[k+'#other']=oth.value;save()};fs.append(oth);
  return fs}
function val(scope,f){const k=scope+'.'+f.id;let v=P[k];if(f.kind==='text')return (v||'').trim();
  const fix=x=>x===OTHER?(P[k+'#other']||'other'):x;
  if(f.kind==='many')return (v||[]).map(fix).join(', ');v=fix(v||'');return v===(f.default??'')&&f.kind==='one'&&(v==='—'||v==='None')?'':v}
function out(){const L=[S.copyHeader];
  for(const pc of S.pcs){const bits=pc.fields.map(f=>[f.short||f.label.replace(/\\s*\\(.*\\)$/,''),val(pc.id,f)]).filter(x=>x[1]).map(x=>x[0]+': '+x[1]);L.push('- '+pc.name+': '+(bits.join('; ')||'(nothing picked)'))}
  for(const q of S.questions){const v=val('party',q);if(v)L.push('- '+(q.short||q.label)+': '+v)}
  document.getElementById('out').value=L.join('\\n')}
document.getElementById('ttl').textContent=S.title;document.title=S.title;
document.getElementById('sub').textContent=S.subtitle||'';
document.getElementById('intro').innerHTML=(S.intro||[]).map(p=>'<p>'+md(p)+'</p>').join('');
const cards=document.getElementById('cards');
for(const pc of S.pcs){const c=document.createElement('article');c.className='card';
  c.innerHTML='<h2>'+esc(pc.name)+'</h2>'+(pc.stats?'<div class="stats">'+md(pc.stats)+'</div>':'');
  if(pc.tip){const t=document.createElement('p');t.className='tip';t.innerHTML=md(pc.tip);c.append(t)}
  for(const f of pc.fields)c.append(field(pc.id,f));
  cards.append(c)}
if(!S.pcs.length)cards.remove();
const party=document.getElementById('party');
if(S.questions.length){party.innerHTML='<h2>'+(S.pcs.length?'The party':'Questions')+'</h2>';for(const q of S.questions)party.append(field('party',q))}else party.remove();
const refs=document.getElementById('refs');
if(S.sections.length)refs.innerHTML=S.sections.map(s=>'<section class="ref"><h3>'+esc(s.title)+'</h3>'+(s.note?'<p class="help">'+md(s.note)+'</p>':'')+'<dl>'+s.items.map(i=>'<dt>'+md(i.name)+(i.tag?' <span class="rec">'+esc(i.tag)+'</span>':'')+'</dt><dd>'+md(i.detail||'')+'</dd>').join('')+'</dl></section>').join('');else refs.remove();
document.getElementById('copy').onclick=async()=>{const t=document.getElementById('out').value,d=document.getElementById('copied');
  try{await navigator.clipboard.writeText(t);d.textContent='Copied. Paste it in the chat.'}catch(e){const a=document.getElementById('out');a.focus();a.select();d.textContent='Selected: press Ctrl/Cmd+C.'}};
document.getElementById('reset').onclick=()=>{if(confirm('Clear every pick on this page?')){P={};try{localStorage.removeItem(KEY)}catch(e){}location.reload()}};
out();
`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The JSON inside a <script> tag, safe from a "</script>" in the data. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export function renderPicksPage(spec: PicksSpec): string {
  const search =
    `${spec.copyHeader}: ${spec.pcs.map((p) => p.name).join(", ") || "questions"}. ${spec.subtitle ?? ""}`.trim();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(spec.title)}</title>
<meta name="claude:search" content="${escapeHtml(search)}">
<style>${CSS}</style>
</head>
<body>
<header><h1 id="ttl"></h1><div class="sub" id="sub"></div></header>
<div class="intro" id="intro"></div>
<main>
<div class="cards" id="cards"></div>
<section class="party" id="party"></section>
<section class="refs" id="refs"></section>
</main>
<div class="copybar">
<button class="primary" id="copy">Copy picks</button>
<textarea id="out" readonly aria-label="Your picks as text"></textarea>
<button id="reset">Clear</button>
<span class="done" id="copied"></span>
</div>
<script id="spec" type="application/json">${scriptJson(spec)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
