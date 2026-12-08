#!/usr/bin/env node
// The ECON HUD slot's constants from the worst-case probe (spec 11, the room rule). Reads the log of
//   node tools/econ-fit.mjs --ideal --jobs=2 > ideal.log
// (every non-busy grid scene in every grid viewport and shell, its neighbours at their worst-case content: the slot's
// column and the box of every HUD element in that column) and prints, per regime, width bucket and element, the edge
// the slot must keep 8 px from (MARGIN): for what stands over the slot its worst bottom edge, for what stands under it
// its worst top edge. Each is printed in the form it is constant in across the grid's heights: from the safe-area top
// ("top sat+N": the CSS --econ-t* calc(var(--sat, 0px) + Npx)), from the safe-area bottom ("floor sab+N": --econ-floor*
// calc(var(--sab, 0px) + Npx)) or, for what stands over the slot but is placed from the bottom, as a top under it
// ("top vh-sab-N": calc(100vh - var(--sab, 0px) - Npx)), and for what stands under it but is placed from the top as a
// floor over it ("floor vh-sat-N": calc(100vh - var(--sat, 0px) - Npx)). N is rounded up and includes the margin. Where an edge is
// constant in neither form (it moves with the height) the range is printed and the row is marked "varies".
// Rows are grouped by the shells (calm, mmo, chat, bar) that give the same value, so the table reads one constant per
// line; "lines": the chat's passive lines show (econ.css keys on .chat-feed:not([hidden]), the always-on chat on
// .chat.is-always). tools/econ-fit/calibration.txt is this script's output for the committed CSS; anyone can rerun the probe and
// this script and diffs the two:
//   node tools/econ-fit/calibrate.mjs ideal.log > /tmp/cal.txt && diff tools/econ-fit/calibration.txt /tmp/cal.txt
import { readFileSync } from 'node:fs';
import { MARGIN, bucket, regimeOf, isOver, BOTH } from './table.js';

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
const src = readFileSync(file ?? 0, 'utf8');
const over = (reg, el) => isOver(reg, el);

const G = new Map(); // regime|bucket|element|side -> Map(shell -> {fromTop:[], fromBottom:[]})
const FORM = new Map(); // regime|element|side|calm or no-calm (each HUD places its own) -> Map(width -> {fromTop:[], fromBottom:[]})
for (const line of src.split('\n')) {
  const m = line.match(/^ideal (\d+)x(\d+) (.*?) (\S+) (\{.*\})$/);
  if (!m) continue;
  const W = +m[1], H = +m[2], tags = m[3].split(' '), d = JSON.parse(m[5]);
  const reg = regimeOf(W, H, { touch: tags.includes('touch'), compact: tags.includes('compact') });
  if (reg === 'phone-port' && H <= 420) continue; // no phone is held upright 420 px tall
  if (reg === 'phone-land' && d.col[1] - d.col[0] < 199.5) continue; // a strip under 200 px wide is no slot (econ.css gates it)
  const shell = [tags.includes('calm') ? 'calm' : 'no-calm', tags.includes('mmo') ? 'mmo' : 'no-mmo', tags.includes('chat-always') ? 'chat-always' : 'chatbox', tags.includes('bar') ? 'bar' : 'no-bar', (d.els || []).some((e) => e[2] === 'chat-line') ? 'lines' : 'no-lines'].join(' ');
  // one edge per element name and scene: the lowest bottom of what stands over the slot (a column of chips, the
  // tracker's lines), the highest top of what stands under it (the chat's lines)
  const edge = new Map();
  for (const [t, b, el] of d.els || []) {
    const e = edge.get(el);
    if (!e) edge.set(el, { t, b }); else { e.t = Math.min(e.t, t); e.b = Math.max(e.b, b); }
  }
  for (const [el, { t, b }] of edge) for (const side of BOTH[reg]?.has(el) ? ['over', 'under'] : [over(reg, el) ? 'over' : 'under']) {
    const key = [reg, bucket(W), el, side].join('|');
    if (!G.has(key)) G.set(key, new Map());
    const s = G.get(key);
    if (!s.has(shell)) s.set(shell, { fromTop: [], fromBottom: [], at: [] });
    const v = s.get(shell);
    if (side === 'over') { v.fromTop.push(b - d.sat); v.fromBottom.push(H - b - d.sab); } else { v.fromBottom.push(H - t - d.sab); v.fromTop.push(t - d.sat); }
    v.at.push(`${W}x${H} ${m[4]}`);
    const fk = [reg, el, side, shell.split(' ')[0]].join('|'), byW = FORM.get(fk) ?? FORM.set(fk, new Map()).get(fk);
    if (!byW.has(W)) byW.set(W, { fromTop: [], fromBottom: [] });
    byW.get(W).fromTop.push(v.fromTop.at(-1)); byW.get(W).fromBottom.push(v.fromBottom.at(-1));
  }
}
// The form an edge is constant in, read where the grid has several heights at one width (a 844 px wide landscape at
// 390-520 px): a bucket probed at one height only (a 750 px wide landscape at 390) takes the same form, so a constant
// reads the same across its buckets.
const flipForm = (reg, el, side, hud) => { // true: the edge is constant from the other side of the screen
  for (const { fromTop, fromBottom } of FORM.get([reg, el, side, hud].join('|'))?.values() ?? []) {
    if (fromTop.length < 2) continue;
    if (spread(fromTop) >= 0.5 && spread(fromBottom) < 0.5) return side === 'over';
    if (spread(fromBottom) >= 0.5 && spread(fromTop) < 0.5) return side !== 'over';
  }
  return false;
};
const up = (x) => Math.ceil(x - 1e-6);
const spread = (a) => Math.max(...a) - Math.min(...a);
// the constant: the worst edge, in the form it does not move in across the grid's heights; where it moves in both
// (it depends on the width inside the bucket, or the height) the worst of them, marked with its range
function value(side, v, flip) {
  const r = (a) => `${up(Math.min(...a) + MARGIN)}..${up(Math.max(...a) + MARGIN)}`;
  if (side === 'over') {
    if (spread(v.fromTop) < 0.5 && !(flip && spread(v.fromBottom) < 0.5)) return `top sat+${up(Math.max(...v.fromTop) + MARGIN)}`;
    if (spread(v.fromBottom) < 0.5) return `top vh-sab-${Math.floor(Math.min(...v.fromBottom) - MARGIN + 1e-6)}`;
    return `top sat+${up(Math.max(...v.fromTop) + MARGIN)} (varies ${r(v.fromTop)})`;
  }
  if (spread(v.fromBottom) < 0.5 && !(flip && spread(v.fromTop) < 0.5)) return `floor sab+${up(Math.max(...v.fromBottom) + MARGIN)}`;
  if (spread(v.fromTop) < 0.5) return `floor vh-sat-${Math.floor(Math.min(...v.fromTop) - MARGIN + 1e-6)}`;
  return `floor sab+${up(Math.max(...v.fromBottom) + MARGIN)} (varies ${r(v.fromBottom)})`;
}
// --detail=<regime>:<element>: every viewport and scene behind that element's rows
const detail = (process.argv.find((a) => a.startsWith('--detail=')) || '').slice(9);
if (detail) {
  const [dr, de] = detail.split(':');
  for (const [k, s] of G) {
    const [reg, b, el, side] = k.split('|');
    if (reg !== dr || el !== de) continue;
    for (const [shell, v] of s) v.at.forEach((at, i) => console.log(`${reg} | ${b} | ${el} | ${shell} | ${at} | ${side === 'over' ? 'top sat+' + up(v.fromTop[i] + MARGIN) : 'floor sab+' + up(v.fromBottom[i] + MARGIN)}`));
  }
  process.exit(0);
}
const ORDER = ['phone-port', 'phone-land', 'tablet-side', 'desk-compact', 'desk-compact-land', 'desk'];
const bOrder = (b) => parseInt(b.split('..')[1] || '99999', 10);
const keys = [...G.keys()].sort((a, b) => {
  const [ra, ba, ea, sa] = a.split('|'), [rb, bb, eb, sb] = b.split('|');
  return ORDER.indexOf(ra) - ORDER.indexOf(rb) || sa.localeCompare(sb) || ea.localeCompare(eb) || bOrder(ba) - bOrder(bb);
});
console.log(`# ECON HUD slot calibration: worst-case edges per regime, width bucket and element, ${MARGIN} px margin included`);
console.log('# regime | width | element | stands | value | shells (calm mmo chat bar lines)');
for (const k of keys) {
  const [reg, b, el, side] = k.split('|');
  const byVal = new Map();
  for (const [shell, v] of G.get(k)) { const val = value(side, v, flipForm(reg, el, side, shell.split(' ')[0])); if (!byVal.has(val)) byVal.set(val, []); byVal.get(val).push(shell); }
  for (const [val, shells] of [...byVal].sort()) console.log(`${reg} | ${b} | ${el} | ${side} | ${val} | ${shells.sort().join(', ')}`);
}
