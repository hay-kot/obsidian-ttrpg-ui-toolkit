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
  html, body { height: auto; overflow: auto; user-select: auto; }
  .app { height: min(72vh, 720px); min-height: 380px; }
  #btn-player, #btn-gm, #btn-walls, #btn-lights, #btn-collision, #btn-reset-fog, #btn-grid, #btn-new-turn, .sep { display: none; }
  .zoom-pad button { width: 44px; height: 44px; font-size: 18px; }
  .tokens-strip .chip, header.bar button, header.bar select { min-height: 36px; }
  #picks { padding: 12px; display: grid; gap: 12px; }
  #picks .lead { color: var(--muted); font-size: 13px; line-height: 1.45; margin: 0; }
  #picks .lead b { color: var(--text); }
  .pk-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; display: grid; gap: 9px; }
  .pk-card.sel { border-color: var(--amber); box-shadow: 0 0 0 1px var(--amber); }
  .pk-card h2 { margin: 0; font-size: 17px; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .pk-card h2 small { color: var(--muted); font-size: 12px; font-weight: 400; }
  .pk-stats { color: var(--muted); font-size: 12px; } .pk-stats b { color: var(--text); }
  .pk-l { display: block; color: var(--muted); font-size: 12px; margin-bottom: 3px; }
  .pk-d { color: var(--muted); font-size: 12px; margin-top: 3px; }
  #picks select, #picks input[type=text], #picks textarea { width: 100%; font: 16px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 8px; min-height: 44px; border-radius: 6px; border: 1px solid var(--border); background: var(--panel-alt); color: var(--text); }
  #picks textarea { min-height: 54px; resize: vertical; }
  #picks input[type=text].pk-other { margin-top: 6px; }
  #picks button { min-height: 44px; padding: 8px 12px; font-size: 14px; }
  #picks button.arm { border-color: var(--amber); color: var(--amber); font-weight: 600; background: rgba(245,158,11,.12); }
  .pk-row { display: flex; gap: 6px; align-items: end; } .pk-row > div { flex: 1; min-width: 0; }
  .pk-move { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 14px; }
  .pk-move span { flex: 1 1 160px; }
  .pk-checks { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 14px; }
  .pk-checks label { display: flex; gap: 6px; align-items: center; min-height: 32px; }
  .pk-tip { margin: 0; color: var(--muted); font-size: 13px; border-left: 3px solid var(--border); padding-left: 8px; }
  .pk-ref { display: grid; gap: 4px; font-size: 13px; }
  .pk-ref h3 { margin: 4px 0 2px; font-size: 14px; }
  .pk-ref div { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
  .pk-ref span:first-child { font-weight: 600; }
  .pk-order { display: flex; flex-wrap: wrap; gap: 6px; }
  .pk-order span { font-size: 12px; padding: 5px 8px; border-radius: 999px; border: 1px solid var(--border); }
  .pk-order .pc { color: #93c5fd; } .pk-order .foe { color: #fca5a5; }
  .pk-copy { position: sticky; bottom: 0; background: var(--panel); border-top: 1px solid var(--border); padding: 10px 12px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; z-index: 20; }
  .pk-copy textarea { flex: 1 1 220px; height: 60px; font: 12px ui-monospace, monospace !important; }
  .pk-copy .primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  #pk-done { color: var(--green); font-size: 13px; }
  .pk-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; }
  @media (min-width: 1000px) {
    body { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(380px, 1fr); }
    .app { height: 100vh; position: sticky; top: 0; }
    #picks-wrap { height: 100vh; overflow: auto; }
  }
`;

const BODY = `
<div id="picks-wrap">
  <section id="picks">
    <div id="pk-intro"></div>
    <p class="lead"><b>How to pick:</b> tap <b>Move on map</b> on a card, then the square on the map (the token walks there round walls). Tap <b>Aim on map</b>, then a creature, or the square where a cone, cube or area starts. Choose the rest on the card and press <b>Copy picks</b>. Drag to pan, pinch or +/&minus; to zoom.</p>
    <div class="pk-order" id="pk-order"></div>
    <div class="pk-cards" id="pk-cards"></div>
    <div class="pk-ref" id="pk-ref"></div>
  </section>
  <div class="pk-copy">
    <button class="primary" id="pk-copy" type="button">Copy picks</button>
    <textarea id="pk-out" readonly aria-label="Your picks as text"></textarea>
    <button id="pk-reset" type="button">Clear</button>
    <span id="pk-done"></span>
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
let P = {};
try { P = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
const hot = window.claude && window.claude.hot;
if (hot && hot.data && hot.data.P) P = hot.data.P;
for (const pc of S.pcs) {
  P[pc.id] = P[pc.id] || {};
  for (const f of pc.fields) if (P[pc.id][f.id] === undefined) P[pc.id][f.id] = f.kind === 'many' ? (f.default ? f.default.split('|') : []) : (f.default ?? '');
}
let armed = null;
const tok = pc => V().cur().tokens.find(t => t.side === 'pc' && same(t.name, pc.name));
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {}
  if (hot && hot.snapshot) hot.snapshot(() => ({ P }));
  renderOut();
};
const moveText = pc => { const t = tok(pc); return t && t.history.length > 1 ? t.history.join(' > ') + ' (' + t.spent + ' ft)' : 'stay'; };
const targetField = pc => pc.fields.find(f => f.id === 'target');
const optionFor = (f, words) => (f.options || []).find(o => same(o.label, words) || norm(o.label).startsWith(norm(words)));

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
    armed = null; save(); renderCards(); v.draw();
    return true;
  }
  if (armed && armed.what === 'move') {
    const pc = S.pcs.find(p => p.id === armed.id), t = tok(pc);
    const n = t.size || 1, taken = [];
    for (let dc = 0; dc < n; dc++) for (let dr = 0; dr < n; dr++) { const o = v.tokenAt(c + dc, r + dr); if (o && o !== t) taken.push(o); }
    if (taken.length) { v.showToast(n > 1 ? t.name + ' fills ' + n + '×' + n + ' from that square: ' + taken[0].name + ' is in the way' : 'That square is taken', true); return true; }
    s.selectedId = t.id; armed = null; setTimeout(renderCards);
    return false; // the map walks the token there
  }
  const sel = s.tokens.find(t => t.id === s.selectedId);
  if (sel && sel.side === 'foe' && !v.tokenAt(c, r)) { v.showToast('Foes move on their own turns', true); return true; }
  return false;
};
window.__onHud = () => { renderCards(); renderOut(); };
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
  const first = f.default === undefined || f.default === '' ? '<option value="">— choose —</option>' : '';
  sel.innerHTML = first + opts.map(o => '<option' + (o.label === k[f.id] ? ' selected' : '') + ' value="' + esc(o.label) + '">' + esc(o.label + (o.recommended ? ' ★' : '') + (o.blocked ? ' (' + o.blocked + ')' : '')) + '</option>').join('');
  const d = document.createElement('div'); d.className = 'pk-d';
  const other = document.createElement('input'); other.type = 'text'; other.className = 'pk-other'; other.placeholder = 'Your own'; other.value = k[f.id + '#other'] || '';
  const show = () => {
    const o = opts.find(x => x.label === k[f.id]);
    d.innerHTML = o ? [o.why ? '<b>' + md(o.why) + '</b>' : '', o.detail ? md(o.detail) : ''].filter(Boolean).join(' · ') : '';
    other.hidden = k[f.id] !== OTHER;
  };
  sel.addEventListener('change', () => {
    k[f.id] = sel.value;
    if (f.id === 'target' && (!sel.value || sel.value === '—')) { delete k['#aim']; delete k['#aimWho']; V().draw(); }
    show(); save();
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
  armed = armed && armed.id === pc.id && armed.what === what ? null : { id: pc.id, what };
  const t = tok(pc);
  if (armed && t) { const s = V().cur(); s.selectedId = t.id; V().refreshHud(); V().draw(); }
  if (armed) {
    V().showToast(what === 'move' ? 'Tap where ' + pc.name + ' moves' : 'Tap what ' + pc.name + ' aims at');
    document.querySelector('.app').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  renderCards();
}

function cardsInOrder() {
  const at = pc => { const i = ORDER.findIndex(o => o.side === 'pc' && same(o.name, pc.name)); return i < 0 ? 99 : i; };
  return [...S.pcs].sort((a, b) => at(a) - at(b));
}

function renderCards() {
  const box = document.getElementById('pk-cards'); if (!box || !V()) return;
  const focus = document.activeElement;
  if (focus && box.contains(focus) && (focus.tagName === 'TEXTAREA' || focus.type === 'text')) return; // not under the player's typing
  box.innerHTML = '';
  for (const pc of cardsInOrder()) {
    const t = tok(pc), o = ORDER.find(x => x.side === 'pc' && same(x.name, pc.name));
    const mv = armed && armed.id === pc.id && armed.what === 'move', am = armed && armed.id === pc.id && armed.what === 'aim';
    const el = document.createElement('article'); el.className = 'pk-card' + (mv || am ? ' sel' : '');
    el.innerHTML = '<h2>' + esc(pc.name) + '<small>' + [o && o.init !== undefined ? 'init ' + o.init : '', t ? 'at ' + V().sqName(t.col, t.row) : 'not on the map'].filter(Boolean).join(' · ') + '</small></h2>'
      + (pc.stats ? '<div class="pk-stats">' + md(pc.stats) + '</div>' : '');
    if (t) {
      const m = document.createElement('div'); m.className = 'pk-move';
      m.innerHTML = '<span>Move: <b>' + esc(moveText(pc)) + '</b></span>';
      const b = document.createElement('button'); b.type = 'button'; b.className = mv ? 'arm' : ''; b.textContent = mv ? 'Tap a square on the map…' : 'Move on map';
      b.addEventListener('click', () => arm(pc, 'move')); m.append(b);
      if (t.history.length > 1) {
        const u = document.createElement('button'); u.type = 'button'; u.textContent = 'Undo move';
        u.addEventListener('click', () => {
          const h0 = V().parseSq(t.history[0]); t.col = h0.col; t.row = h0.row; t.spent = 0; t.history = [t.history[0]];
          V().stamp(); V().refreshHud(); V().draw();
        });
        m.append(u);
      }
      el.append(m);
    }
    for (const f of pc.fields) if (!(t && f.id === 'move')) el.append(control(pc, f));
    if (pc.tip) { const p = document.createElement('p'); p.className = 'pk-tip'; p.innerHTML = md(pc.tip); el.append(p); }
    box.append(el);
  }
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
}

document.getElementById('pk-intro').innerHTML = (S.intro || []).filter(p => !/^Order:/.test(p)).map(p => '<p class="lead">' + md(p) + '</p>').join('');
document.getElementById('pk-order').innerHTML = ORDER.map(o => '<span class="' + o.side + '">' + (o.init !== undefined ? '<b>' + o.init + '</b> ' : '') + esc(o.name) + '</span>').join('');
document.getElementById('pk-ref').innerHTML = (S.sections || []).map(s => '<h3>' + esc(s.title) + '</h3>' + (s.note ? '<p class="pk-tip">' + md(s.note) + '</p>' : '')
  + s.items.map(i => '<div><span>' + md(i.name) + '</span><span>' + md(i.detail || '') + '</span></div>').join('')).join('');
document.getElementById('pk-copy').addEventListener('click', async () => {
  const txt = document.getElementById('pk-out').value, done = document.getElementById('pk-done');
  try { await navigator.clipboard.writeText(txt); done.textContent = 'Copied. Paste it in the chat.'; }
  catch (e) { const ta = document.getElementById('pk-out'); ta.focus(); ta.select(); done.textContent = 'Selected: copy it by hand.'; }
});
document.getElementById('pk-reset').addEventListener('click', () => {
  if (!confirm('Clear every pick on this page?')) return;
  P = {}; try { localStorage.removeItem(KEY); } catch (e) {} location.reload();
});
V().fit(); renderCards(); renderOut();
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
      hint: "Tap Move on map or Aim on map on a card, then a square · drag to pan · pinch or +/− to zoom",
      fitRegion: o.fitRegion ?? (o.levels[0] ? regionAround(o.levels[0]) : undefined),
      editing: false,
      css: CSS,
      bodyHtml: BODY.replace("__SPEC__", () => scriptJson({ spec, order: o.order ?? [] })),
      script: SCRIPT,
    },
  });
}
