/**
 * The fight picks page with the battle map on it: `rpg gm picks <s> turn --map
 * <vtt>`. The real map (the VTT artifact: artwork, walls, fog of war, paths
 * around walls) above a card a PC, all by tap so a phone needs no keyboard:
 * "Move on map" then a square walks the PC's token there and writes the path
 * and the feet; "Aim on map" then a creature or a square sets the target (and
 * the square, for an area); every other field is a select or a box. Copy picks
 * writes the same lines as the plain picks page, the move and the aim with them.
 */

import { buildVttArtifactHtml, type VttArtifactLevel } from "lib/domains/battlemap/vtt-artifact";
import type { PicksSpec } from "./picks";

export interface PicksMapOrder {
  name: string;
  init?: number;
  side: "pc" | "foe";
}

export interface PicksMapOptions {
  levels: VttArtifactLevel[];
  /** The initiative order, shown as chips (and the PCs' cards follow it). */
  order?: PicksMapOrder[];
  /** The squares Fit shows (0-based, inclusive); else around the tokens. */
  fitRegion?: { c0: number; r0: number; c1: number; r1: number };
  vision?: number;
  view?: "player" | "gm";
}

const CSS = `
  html, body { height: auto; overflow: visible; user-select: auto; }
  :root { --primary: #2563eb; }
  .app { height: min(55vh, 720px); min-height: 380px; grid-template-columns: minmax(0, 1fr); }
  footer.hud, footer.hud > * { min-width: 0; }
  #btn-player, #btn-gm, #btn-fog, #btn-walls, #btn-lights, #btn-collision, #btn-reset-fog, #btn-grid, #btn-new-turn, .sep { display: none; }
  header.bar button, header.bar select { min-height: 44px; font-size: 16px; }
  header.bar button.on { background: var(--primary); border-color: var(--primary); }
  .zoom-pad button { width: 44px; height: 44px; font-size: 18px; }
  .tokens-strip { display: none; }
  ::placeholder { color: var(--muted); opacity: 1; }
  .app.pk-armed .stage { box-shadow: inset 0 0 0 3px var(--amber); }
  .app.pk-armed .toast { top: 70px; }
  .pk-banner { position: absolute; top: 10px; left: 10px; right: 10px; z-index: 7; display: none; align-items: center; gap: 10px;
    padding: 6px 6px 6px 14px; border-radius: 10px; background: rgba(22,27,34,.95); border: 1px solid var(--amber); color: var(--text); font-size: 15px; font-weight: 600; }
  .pk-banner span { flex: 1; min-width: 0; }
  .pk-banner button { min-height: 44px; padding: 0 14px; font-size: 15px; }
  .app.pk-armed .pk-banner { display: flex; }
  .pk-strip { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; width: 100%; padding: 1px; }
  .pk-strip::-webkit-scrollbar { display: none; }
  .pk-strip > * { flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 12px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel-alt); color: var(--text); font-size: 14px; white-space: nowrap; }
  .pk-strip b { font-variant-numeric: tabular-nums; }
  .pk-strip small { color: var(--muted); font-size: 13px; }
  .pk-strip > .foe { background: transparent; }
  .pk-strip .armed { border-color: var(--amber); box-shadow: 0 0 0 1px var(--amber); }
  #picks { padding: 12px; display: grid; gap: 12px; }
  #picks .lead { color: var(--muted); font-size: 14px; line-height: 1.45; margin: 0; }
  #picks .lead b { color: var(--text); }
  .pk-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; display: grid; gap: 14px; scroll-margin: 12px; }
  .pk-card.sel { border-color: var(--amber); box-shadow: 0 0 0 1px var(--amber); }
  .pk-card.flash { animation: pk-flash 1.2s ease-out; }
  @keyframes pk-flash { from { box-shadow: 0 0 0 3px var(--amber); } to { box-shadow: 0 0 0 0 transparent; } }
  @media (prefers-reduced-motion: reduce) { .pk-card.flash { animation: none; } }
  .pk-card h2 { margin: 0; font-size: 17px; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .pk-card h2 small { color: var(--muted); font-size: 13px; font-weight: 400; }
  .pk-card h2 .ok { color: var(--green); font-size: 14px; margin-left: 6px; }
  .pk-stats { color: var(--muted); font-size: 13px; margin-top: -8px; } .pk-stats b { color: var(--text); }
  .pk-l { display: block; color: var(--muted); font-size: 13px; margin-bottom: 4px; }
  .pk-d { color: var(--muted); font-size: 13px; line-height: 1.4; margin-top: 6px; }
  .pk-d b { color: var(--text); font-weight: 600; }
  #picks-wrap select, #picks-wrap input[type=text], #picks-wrap textarea { width: 100%; font: 16px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 8px; min-height: 44px; border-radius: 6px; border: 1px solid var(--border); background: var(--panel-alt); color: var(--text); }
  #picks textarea { min-height: 54px; resize: vertical; }
  #picks input[type=text].pk-other { margin-top: 6px; }
  #picks-wrap button { min-height: 44px; padding: 8px 12px; font-size: 15px; }
  #picks button.arm { border-color: var(--amber); color: var(--amber); font-weight: 600; background: rgba(245,158,11,.12); }
  .pk-row { display: flex; gap: 6px; align-items: end; } .pk-row > div { flex: 1; min-width: 0; }
  .pk-move { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 15px; }
  .pk-move span { flex: 1 1 140px; }
  .pk-checks { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 15px; }
  .pk-checks label { display: flex; gap: 8px; align-items: center; min-height: 44px; }
  .pk-tip { margin: 0; color: var(--muted); font-size: 13px; border-left: 3px solid var(--border); padding-left: 8px; }
  .pk-ref { display: grid; gap: 4px; font-size: 14px; }
  .pk-ref h3 { margin: 4px 0 2px; font-size: 15px; }
  .pk-ref div { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
  .pk-ref span:first-child { font-weight: 600; }
  .pk-end { display: flex; justify-content: flex-end; }
  #picks-wrap button.pk-words { justify-self: start; }
  .pk-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; }
  .pk-copy { position: sticky; bottom: 0; z-index: 20; background: var(--panel); border-top: 1px solid var(--border); padding: 8px 12px calc(8px + env(safe-area-inset-bottom)); display: grid; gap: 8px; }
  .pk-copy-row { display: flex; gap: 8px; align-items: center; }
  #picks-wrap .pk-copy .primary { flex: 1; background: var(--primary); border-color: var(--primary); color: #fff; font-weight: 600; font-size: 16px; }
  .pk-copy .primary small { font-weight: 400; opacity: .9; font-size: 14px; }
  #picks-wrap .pk-copy textarea { height: 96px; font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; resize: none; }
  #pk-done { color: var(--green); font-size: 14px; }
  #pk-done:empty { display: none; }
  @media (min-width: 1000px) {
    body { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(380px, 1fr); }
    .app { height: 100vh; position: sticky; top: 0; }
    #picks-wrap { height: 100vh; overflow: auto; }
    .pk-strip { flex-wrap: wrap; overflow: visible; }
  }
`;

const BODY = `
<div id="picks-wrap">
  <section id="picks">
    <div id="pk-intro"></div>
    <p class="lead">Tap <b>Move on map</b> or <b>Aim on map</b> on a card, then a square on the map. Choose the rest, then <b>Copy picks</b>. <b>★</b> marks a suggestion.</p>
    <div class="pk-cards" id="pk-cards"></div>
    <div class="pk-ref" id="pk-ref"></div>
    <div class="pk-end"><button id="pk-reset" type="button">Clear every pick</button></div>
  </section>
  <div class="pk-copy">
    <textarea id="pk-out" readonly hidden aria-label="Your picks as text"></textarea>
    <div class="pk-copy-row">
      <button class="primary" id="pk-copy" type="button">Copy picks <small id="pk-count"></small></button>
      <button id="pk-show" type="button" aria-expanded="false" aria-controls="pk-out">Text</button>
    </div>
    <span id="pk-done" role="status"></span>
  </div>
</div>
<script id="pk-spec" type="application/json">__SPEC__</script>
`;

// The card layer: plain browser JS, run after the map's script (window.__vtt is set).
const SCRIPT = String.raw`
(() => {
const D = JSON.parse(document.getElementById('pk-spec').textContent);
const S = D.spec, ORDER = D.order || [];
const V = () => window.__vtt;
const KEY = 'rpg-picks-map:' + S.title;
const OTHER = 'Other (write it)';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const norm = s => String(s || '').toLowerCase().trim();
const same = (a, b) => norm(a) === norm(b) || norm(a).split(/\s+/)[0] === norm(b).split(/\s+/)[0];
const calm = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let P = {};
try { P = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
const hot = window.claude && window.claude.hot;
if (hot && hot.data && hot.data.P) P = hot.data.P;
for (const pc of S.pcs) {
  P[pc.id] = P[pc.id] || {};
  for (const f of pc.fields) if (P[pc.id][f.id] === undefined) P[pc.id][f.id] = f.kind === 'many' ? (f.default ? f.default.split('|') : []) : (f.default ?? '');
}
let armed = null, back = null;
// Says and Notes wait behind one button, open once asked for or once either has text.
const WORDS = ['says', 'note'], wordsOpen = new Set();
const app = document.querySelector('.app');
const tok = pc => V().cur().tokens.find(t => t.side === 'pc' && same(t.name, pc.name));
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {}
  if (hot && hot.snapshot) hot.snapshot(() => ({ P }));
  renderOut();
};
const moveText = pc => { const t = tok(pc); return t && t.history.length > 1 ? t.history.join(' > ') + ' (' + t.spent + ' ft)' : 'stay'; };
const targetField = pc => pc.fields.find(f => f.id === 'target');
const optionFor = (f, words) => (f.options || []).find(o => same(o.label, words) || norm(o.label).startsWith(norm(words)));
const cardOf = pc => document.querySelector('.pk-card[data-pc="' + CSS.escape(pc.id) + '"]');

// Back to the card once the tap on the map is done, when the card is out of view (the phone).
function toCard(pc) {
  const el = cardOf(pc); if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.top > innerHeight * 0.6) el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

// The map's own selection only shows while a card is armed: amber means "tap the map".
const unselect = () => { V().cur().selectedId = null; };

const banner = document.createElement('div');
banner.className = 'pk-banner'; banner.setAttribute('role', 'status');
banner.innerHTML = '<span></span><button type="button">Cancel</button>';
banner.querySelector('button').addEventListener('click', () => { const pc = S.pcs.find(p => p.id === armed.id); disarm(); toCard(pc); });
document.getElementById('stage').append(banner);
function disarm() { armed = null; back = null; unselect(); app.classList.remove('pk-armed'); renderCards(); renderStrip(); V().draw(); }

window.__pickTap = (c, r) => {
  const v = V(), s = v.cur(), sq = v.sqName(c, r);
  if (armed && armed.what === 'aim') {
    const pc = S.pcs.find(p => p.id === armed.id), k = P[pc.id], f = targetField(pc);
    const who = v.tokenAt(c, r);
    k['#aim'] = sq;
    if (f) {
      const o = who && (optionFor(f, who.name) || (who.side === 'pc' ? optionFor(f, 'an ally') : null)) || optionFor(f, 'a square') || optionFor(f, 'square');
      if (o) k[f.id] = o.label;
      if (who && who.side === 'pc' && o && !same(o.label, who.name)) k['#aimWho'] = who.name; else delete k['#aimWho'];
    }
    v.showToast(pc.name + ' aims at ' + (who ? who.name + ' (' + sq + ')' : sq));
    save(); disarm(); setTimeout(() => toCard(pc), 450);
    return true;
  }
  if (armed && armed.what === 'move') {
    const pc = S.pcs.find(p => p.id === armed.id), t = tok(pc);
    const n = t.size || 1, taken = [];
    for (let dc = 0; dc < n; dc++) for (let dr = 0; dr < n; dr++) { const o = v.tokenAt(c + dc, r + dr); if (o && o !== t) taken.push(o); }
    if (taken.length) { v.showToast(n > 1 ? t.name + ' fills ' + n + '×' + n + ' from that square: ' + taken[0].name + ' is in the way' : 'That square is taken', true); return true; }
    s.selectedId = t.id; back = pc;
    return false; // the map walks the token there; with no path it says so and the card stays armed
  }
  // Not armed: a tap only says how; nothing moves by accident.
  const who = v.tokenAt(c, r);
  const pc = who && who.side === 'pc' && S.pcs.find(p => same(p.name, who.name));
  if (pc) { v.showToast('Tap Move on map on the card to move ' + pc.name); toCard(pc); }
  else v.showToast(who ? who.name + ' at ' + sq : 'Tap Move on map or Aim on map on a card first');
  return true;
};
// A hover shows a path only for the PC armed to move.
window.__hoverFrom = () => (armed && armed.what === 'move' ? tok(S.pcs.find(p => p.id === armed.id)) || null : null);
window.__onHud = () => {
  // The walk is over: drop the selection and go back to the card.
  if (back) { const pc = back; back = null; armed = null; app.classList.remove('pk-armed'); unselect(); V().draw(); setTimeout(() => toCard(pc), 250); }
  renderCards(); renderStrip(); renderOut();
};
window.__drawExtra = (ctx, s, CELL) => {
  for (const pc of S.pcs) {
    const at = V().parseSq(P[pc.id]['#aim']); if (!at) continue;
    const x = at.col * CELL, y = at.row * CELL;
    ctx.save(); ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3 / s.cam.zoom; ctx.setLineDash([6 / s.cam.zoom, 4 / s.cam.zoom]);
    ctx.strokeRect(x + 2, y + 2, CELL - 4, CELL - 4);
    ctx.setLineDash([]); ctx.fillStyle = '#fbbf24'; ctx.font = '700 ' + (CELL * 0.26) + 'px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
    ctx.fillText('◎' + pc.name.slice(0, 2), x + CELL - 3, y + 3); ctx.restore();
  }
};
// Arrow keys walk the map's selected token: only while a card is armed to move.
document.addEventListener('keydown', e => {
  if (/^(Arrow|[wasdWASD]$)/.test(e.key) && !(armed && armed.what === 'move') && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) e.stopPropagation();
}, true);

const optText = o => o.label === '—' ? 'None' : o.label;

function control(pc, f) {
  const k = P[pc.id], id = 'pk-' + pc.id + '-' + f.id, wrap = document.createElement('div');
  wrap.innerHTML = '<label class="pk-l" for="' + id + '">' + esc(f.label) + '</label>' + (f.help ? '<div class="pk-d">' + md(f.help) + '</div>' : '');
  if (f.kind === 'text') {
    const el = document.createElement(f.id === 'note' ? 'textarea' : 'input');
    if (el.tagName === 'INPUT') el.type = 'text';
    el.id = id; el.placeholder = f.placeholder || ''; el.value = k[f.id] || '';
    el.addEventListener('input', () => { k[f.id] = el.value; save(); });
    wrap.append(el); return wrap;
  }
  const opts = [...(f.options || []).filter(o => o.recommended), ...(f.options || []).filter(o => !o.recommended)];
  if (f.free) opts.push({ label: OTHER });
  if (f.kind === 'many') {
    const box = document.createElement('div'); box.className = 'pk-checks';
    for (const o of opts) {
      const l = document.createElement('label');
      l.innerHTML = '<input type="checkbox"' + (k[f.id].includes(o.label) ? ' checked' : '') + '> ' + md(o.label) + (o.blocked ? ' <small>(' + esc(o.blocked) + ')</small>' : '');
      l.querySelector('input').addEventListener('change', e => { k[f.id] = e.target.checked ? [...new Set([...k[f.id], o.label])] : k[f.id].filter(x => x !== o.label); save(); });
      box.append(l);
    }
    wrap.append(box); return wrap;
  }
  const sel = document.createElement('select'); sel.id = id;
  const first = f.default === undefined || f.default === '' ? '<option value="">Choose…</option>' : '';
  sel.innerHTML = first + opts.map(o => '<option' + (o.label === k[f.id] ? ' selected' : '') + ' value="' + esc(o.label) + '">' + esc(optText(o) + (o.recommended ? ' ★' : '') + (o.blocked ? ' (' + o.blocked + ')' : '')) + '</option>').join('');
  const d = document.createElement('div'); d.className = 'pk-d';
  const other = document.createElement('input'); other.type = 'text'; other.className = 'pk-other'; other.placeholder = 'Your own'; other.value = k[f.id + '#other'] || '';
  const show = () => {
    const o = opts.find(x => x.label === k[f.id]);
    d.innerHTML = o ? [o.why ? '<b>' + md(o.why) + '</b>' : '', o.detail ? md(o.detail) : ''].filter(Boolean).join(' · ') : '';
    d.hidden = !d.innerHTML;
    other.hidden = k[f.id] !== OTHER;
  };
  sel.addEventListener('change', () => {
    k[f.id] = sel.value;
    if (f.id === 'target' && (!sel.value || sel.value === '—')) { delete k['#aim']; delete k['#aimWho']; V().draw(); }
    show(); save();
    if (f.id === 'action') renderCards();
  });
  other.addEventListener('input', () => { k[f.id + '#other'] = other.value; save(); });
  show();
  if (f.id === 'target') {
    const row = document.createElement('div'); row.className = 'pk-row';
    const inner = document.createElement('div'); inner.append(wrap.querySelector('label'), sel);
    const am = armed && armed.id === pc.id && armed.what === 'aim';
    const b = document.createElement('button'); b.type = 'button'; b.className = am ? 'arm' : '';
    b.textContent = am ? 'Tap the map…' : (k['#aim'] ? 'Aim: ' + k['#aim'] : 'Aim on map');
    b.addEventListener('click', () => arm(pc, 'aim'));
    row.append(inner, b); wrap.append(row, other, d); return wrap;
  }
  wrap.append(sel, other, d); return wrap;
}

function arm(pc, what) {
  if (armed && armed.id === pc.id && armed.what === what) { disarm(); return; }
  armed = { id: pc.id, what };
  const t = tok(pc), s = V().cur();
  s.selectedId = t ? t.id : null;
  app.classList.add('pk-armed');
  banner.querySelector('span').textContent = what === 'move' ? 'Tap where ' + pc.name + ' moves' : 'Tap what ' + pc.name + ' aims at';
  V().refreshHud(); V().draw();
  if (app.getBoundingClientRect().top < -40) app.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
  renderCards(); renderStrip();
}

function cardsInOrder() {
  const at = pc => { const i = ORDER.findIndex(o => o.side === 'pc' && same(o.name, pc.name)); return i < 0 ? 99 : i; };
  return [...S.pcs].sort((a, b) => at(a) - at(b));
}

const hasAction = pc => { const f = pc.fields.find(x => x.id === 'action'); return !f || !!P[pc.id][f.id]; };

// One strip under the map, in initiative order: who acts when, and where they stand. A PC's chip goes to its card.
function renderStrip() {
  const box = document.querySelector('.pk-strip'); if (!box || !V()) return;
  const toks = V().cur().tokens;
  const rows = ORDER.length ? ORDER.map(o => ({ ...o, t: toks.find(t => same(t.name, o.name)) }))
    : toks.map(t => ({ name: t.name, side: t.side, t }));
  box.innerHTML = '';
  for (const o of rows) {
    const pc = o.side === 'pc' && S.pcs.find(p => same(p.name, o.name));
    const el = document.createElement(pc ? 'button' : 'span');
    el.className = o.side + (pc && armed && armed.id === pc.id ? ' armed' : '');
    el.innerHTML = '<span class="dot ' + o.side + '"></span>' + (o.init !== undefined ? '<b>' + o.init + '</b> ' : '') + esc(o.name)
      + (o.t ? ' <small>' + V().sqName(o.t.col, o.t.row) + '</small>' : '');
    if (pc) { el.type = 'button'; el.addEventListener('click', () => toCard(pc)); }
    box.append(el);
  }
}

function renderCards() {
  const box = document.getElementById('pk-cards'); if (!box || !V()) return;
  const focus = document.activeElement;
  if (focus && box.contains(focus) && (focus.tagName === 'TEXTAREA' || focus.type === 'text')) return; // not under the player's typing
  const refocus = focus && box.contains(focus) && focus.id;
  box.innerHTML = '';
  for (const pc of cardsInOrder()) {
    const t = tok(pc), o = ORDER.find(x => x.side === 'pc' && same(x.name, pc.name));
    const mv = armed && armed.id === pc.id && armed.what === 'move', am = armed && armed.id === pc.id && armed.what === 'aim';
    const el = document.createElement('article'); el.className = 'pk-card' + (mv || am ? ' sel' : ''); el.dataset.pc = pc.id;
    el.innerHTML = '<h2><span>' + esc(pc.name) + (hasAction(pc) ? '<span class="ok" aria-label="action chosen">✓</span>' : '') + '</span><small>' + [o && o.init !== undefined ? 'init ' + o.init : '', t ? 'at ' + V().sqName(t.col, t.row) : 'not on the map'].filter(Boolean).join(' · ') + '</small></h2>'
      + (pc.stats ? '<div class="pk-stats">' + md(pc.stats) + '</div>' : '');
    if (t) {
      const m = document.createElement('div'); m.className = 'pk-move';
      m.innerHTML = '<span>Move: <b>' + esc(moveText(pc)) + '</b></span>';
      const b = document.createElement('button'); b.type = 'button'; b.className = mv ? 'arm' : ''; b.textContent = mv ? 'Tap the map…' : 'Move on map';
      b.addEventListener('click', () => arm(pc, 'move')); m.append(b);
      if (t.history.length > 1) {
        const u = document.createElement('button'); u.type = 'button'; u.textContent = 'Undo'; u.setAttribute('aria-label', 'Undo the move');
        u.addEventListener('click', () => {
          const h0 = V().parseSq(t.history[0]); t.col = h0.col; t.row = h0.row; t.spent = 0; t.history = [t.history[0]];
          V().stamp(); V().refreshHud(); V().draw();
        });
        m.append(u);
      }
      el.append(m);
    }
    const words = pc.fields.filter(f => WORDS.includes(f.id) && f.kind === 'text');
    const open = wordsOpen.has(pc.id) || words.some(f => String(P[pc.id][f.id] || '').trim());
    for (const f of pc.fields) if (!(t && f.id === 'move') && (open || !words.includes(f))) el.append(control(pc, f));
    if (words.length && !open) {
      const w = document.createElement('button'); w.type = 'button'; w.className = 'pk-words'; w.textContent = '+ Words or a note';
      w.addEventListener('click', () => { wordsOpen.add(pc.id); renderCards(); const f = document.getElementById('pk-' + pc.id + '-' + words[0].id); if (f) f.focus(); });
      el.append(w);
    }
    if (pc.tip) { const p = document.createElement('p'); p.className = 'pk-tip'; p.innerHTML = md(pc.tip); el.append(p); }
    box.append(el);
  }
  if (refocus) { const f = document.getElementById(refocus); if (f) f.focus(); }
}

function value(pc, f) {
  const k = P[pc.id]; let v = k[f.id];
  if (f.kind === 'text') return String(v || '').trim();
  const fix = x => x === OTHER ? (k[f.id + '#other'] || 'other') : x;
  if (f.kind === 'many') return (v || []).map(fix).join(', ');
  v = fix(v || '');
  if (f.id === 'target' && v && v !== '—') return v + (k['#aimWho'] ? ': ' + k['#aimWho'] : '') + (k['#aim'] ? ' (' + k['#aim'] + ')' : '');
  return f.kind === 'one' && v === (f.default ?? '') && (v === '—' || v === 'None') ? '' : v;
}

function renderOut() {
  const out = document.getElementById('pk-out'); if (!out || !V()) return;
  const L = [S.copyHeader];
  for (const pc of cardsInOrder()) {
    const t = tok(pc);
    const bits = (t ? [['move', moveText(pc)]] : []).concat(pc.fields.filter(f => !(t && f.id === 'move')).map(f => [f.short || f.label.replace(/\s*\(.*\)$/, ''), value(pc, f)]))
      .filter(x => x[1]).map(x => x[0] + ': ' + x[1]);
    L.push('- ' + pc.name + ': ' + (bits.join('; ') || '(nothing picked)'));
  }
  out.value = L.join('\n');
  const n = S.pcs.filter(hasAction).length;
  document.getElementById('pk-count').textContent = S.pcs.length > 1 ? '· ' + n + ' of ' + S.pcs.length + ' ready' : '';
}

const strip = document.createElement('div'); strip.className = 'pk-strip'; strip.setAttribute('aria-label', 'Initiative order');
document.querySelector('footer.hud').prepend(strip);
document.getElementById('pk-intro').innerHTML = (S.intro || []).filter(p => !/^Order:/.test(p)).map(p => '<p class="lead">' + md(p) + '</p>').join('');
document.getElementById('pk-ref').innerHTML = (S.sections || []).map(s => '<h3>' + esc(s.title) + '</h3>' + (s.note ? '<p class="pk-tip">' + md(s.note) + '</p>' : '')
  + s.items.map(i => '<div><span>' + md(i.name) + '</span><span>' + md(i.detail || '') + '</span></div>').join('')).join('');
const outEl = document.getElementById('pk-out'), showBtn = document.getElementById('pk-show');
const showText = on => { outEl.hidden = !on; showBtn.setAttribute('aria-expanded', String(on)); showBtn.textContent = on ? 'Hide text' : 'Text'; };
showBtn.addEventListener('click', () => showText(outEl.hidden));
document.getElementById('pk-copy').addEventListener('click', async () => {
  const txt = outEl.value, done = document.getElementById('pk-done');
  try { await navigator.clipboard.writeText(txt); done.textContent = 'Copied. Paste it in the chat.'; }
  catch (e) { showText(true); outEl.focus(); outEl.select(); done.textContent = 'Selected: copy it by hand.'; }
});
document.getElementById('pk-reset').addEventListener('click', () => {
  if (!confirm('Clear every pick on this page?')) return;
  P = {}; try { localStorage.removeItem(KEY); } catch (e) {} location.reload();
});
unselect(); V().fit(); V().draw(); renderStrip(); renderCards(); renderOut();
})();
`;

const scriptJson = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/** The squares around every token on the first level, a few squares of margin, for Fit. */
export function regionAround(
  level: VttArtifactLevel,
  margin = 4
): { c0: number; r0: number; c1: number; r1: number } | undefined {
  const t = level.tokens ?? [];
  if (!t.length) return undefined;
  const cs = t.map((x) => x.col),
    rs = t.map((x) => x.row);
  return {
    c0: Math.max(0, Math.min(...cs) - margin),
    r0: Math.max(0, Math.min(...rs) - margin),
    c1: Math.min(level.cols - 1, Math.max(...cs) + margin),
    r1: Math.min(level.rows - 1, Math.max(...rs) + margin),
  };
}

export function renderPicksMapPage(spec: PicksSpec, o: PicksMapOptions): string {
  const pcs = spec.pcs.map((p) => p.name).join(", ");
  return buildVttArtifactHtml({
    title: spec.title,
    levels: o.levels,
    initialView: o.view ?? "player",
    initialVisionFeet: o.vision ?? 60,
    embed: {
      pageTitle: spec.title,
      search: `Battle map and turn picks for a round of a tabletop fight: the real map with fog of war, tokens moved by tapping a square, and a card for each character (${pcs}) with action, target, bonus action and reaction, and a Copy picks button.`,
      hint: "Drag to pan · pinch or +/− to zoom",
      fitRegion: o.fitRegion ?? (o.levels[0] ? regionAround(o.levels[0]) : undefined),
      editing: false,
      css: CSS,
      bodyHtml: BODY.replace("__SPEC__", () => scriptJson({ spec, order: o.order ?? [] })),
      script: SCRIPT,
    },
  });
}
