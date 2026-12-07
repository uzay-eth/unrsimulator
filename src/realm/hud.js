// Static RPG interface mock for Directions A, B, and C.
// 100% original HTML/CSS & inline procedural SVG ornaments/icons — peaceful campus actions only,
// zero copied art, zero UNR logos/seals.
// Renders four corner anchors: top-left character status, bottom-left chat log,
// bottom-center 8-slot quick bar, top-right round minimap drawn from real world.json.

import { prepareMap } from '../ui/mapdraw.js';

const THEMES = {
  a: {
    cls: 'realm-hud-a',
    charName: 'Sierra Rider',
    level: 'Lv. 18',
    banner: 'Silver Banner · Quad',
    vitLabel: 'Vitality',
    staLabel: 'Pace',
    place: 'The Quad',
    chat: [
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Kaya', text: 'Meet by Morrill Hall steps before lecture?' },
      { tag: '[Campus]', cls: 'tag-campus', sender: 'Deniz', text: 'Mounted loop around Manzanita Lake at dusk.' },
      { tag: '[Nearby]', cls: 'tag-local', sender: 'Alex', text: 'Lanterns along the west walkway just lit up.' },
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Maya', text: 'Heading north toward Mackay Mines plaza now.' },
    ],
    mapColors: { bg: '#211c16', lawn: '#3f4928', water: '#244d4b', path: '#806e50', bld: '#6d5c49', bldEdge: '#b89b62', player: '#f6cb64' },
    crestSvg: `<svg viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="15" stroke="#d4aa54" stroke-width="1.6" fill="#2c1712"/><path d="M18 7 L25 18 L18 29 L11 18 Z" stroke="#e8c778" stroke-width="1.4" fill="#8c2e24"/><circle cx="18" cy="18" r="3.2" fill="#f3dca0"/></svg>`,
  },
  b: {
    cls: 'realm-hud-b',
    charName: 'Quad Scholar',
    level: 'Lv. 18',
    banner: 'North Quad · Reno',
    vitLabel: 'Energy',
    staLabel: 'Stride',
    place: 'The Quad',
    chat: [
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Kaya', text: 'Meet by Morrill Hall veranda before class?' },
      { tag: '[Campus]', cls: 'tag-campus', sender: 'Deniz', text: 'Riding down past Manzanita Lake at dusk.' },
      { tag: '[Nearby]', cls: 'tag-local', sender: 'Alex', text: 'Book stalls are open beside Ross Hall.' },
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Maya', text: 'See you by the John Mackay statue!' },
    ],
    mapColors: { bg: '#1c2026', lawn: '#3a5732', water: '#275a75', path: '#99896e', bld: '#7a4538', bldEdge: '#d4c8b0', player: '#ffd878' },
    crestSvg: `<svg viewBox="0 0 36 36" fill="none"><path d="M18 4 L30 9 V19 C30 26 24 30 18 33 C12 30 6 26 6 19 V9 Z" fill="#173761" stroke="#c8beaa" stroke-width="1.6"/><path d="M11 21 L18 11 L25 21 H11 Z" fill="#d9cfb8" opacity="0.9"/><circle cx="18" cy="24.5" r="2.2" fill="#e8c068"/></svg>`,
  },
  c: {
    cls: 'realm-hud-c',
    charName: 'Highland Walker',
    level: 'Lv. 18',
    banner: 'Sierra Fellowship',
    vitLabel: 'Vitality',
    staLabel: 'Endurance',
    place: 'The Quad',
    chat: [
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Kaya', text: 'Sun is dropping over Peavine—great view from Morrill.' },
      { tag: '[Campus]', cls: 'tag-campus', sender: 'Deniz', text: 'Bringing the horses along the west flagstone walk.' },
      { tag: '[Nearby]', cls: 'tag-local', sender: 'Alex', text: 'Warm tea at the plaza stall by Frandsen.' },
      { tag: '[Quad]', cls: 'tag-quad', sender: 'Maya', text: 'Meet on the Mackay terrace in five.' },
    ],
    mapColors: { bg: '#1f1b17', lawn: '#45522c', water: '#255566', path: '#8c7a5c', bld: '#784836', bldEdge: '#6da390', player: '#f7c868' },
    crestSvg: `<svg viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="15" fill="#1d384c" stroke="#c49452" stroke-width="1.6"/><circle cx="18" cy="18" r="11" stroke="#68a18e" stroke-width="1.1" stroke-dasharray="3 2"/><path d="M18 8 L21.5 18 L18 28 L14.5 18 Z" fill="#e5bd6c"/><path d="M8 18 L18 14.5 L28 18 L18 21.5 Z" fill="#68a18e" opacity="0.85"/></svg>`,
  },
};

// 8 peaceful non-combat campus/traversal action icons (100% original minimal SVGs)
const SLOT_ICONS = [
  { key: '1', label: 'Stride', svg: `<svg viewBox="0 0 24 24"><path d="M6 19c2-3 4-4 7-4l3-6-3-2-3 4-3 1" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="15" cy="5.5" r="2" fill="currentColor"/></svg>` },
  { key: '2', label: 'Mount', svg: `<svg viewBox="0 0 24 24"><path d="M4 17c1-3 3-5 6-5h5l3-4 2 1-1 4 1 6h-2l-1-4h-6l-2 4H7l1-4-2 2z" fill="currentColor"/></svg>` },
  { key: '3', label: 'Lantern', svg: `<svg viewBox="0 0 24 24"><path d="M9 6h6m-5 0l-1 3v6l1 3h4l1-3V9l-1-3" stroke="currentColor" stroke-width="1.6" fill="rgba(255,204,108,0.28)"/><path d="M12 3v3m0 12v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>` },
  { key: '4', label: 'Map', svg: `<svg viewBox="0 0 24 24"><path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2V6zm5-2v14m6-12v14" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>` },
  { key: '5', label: 'Compass', svg: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M15.5 8.5l-2.3 5.2-5.2 2.3 2.3-5.2z" fill="currentColor"/></svg>` },
  { key: '6', label: 'Wave', svg: `<svg viewBox="0 0 24 24"><path d="M7 13V7.5a1.2 1.2 0 0 1 2.4 0V11m0-4.5a1.2 1.2 0 0 1 2.4 0V11m0-3.5a1.2 1.2 0 0 1 2.4 0V12m0-2a1.2 1.2 0 0 1 2.4 0v4.5c0 3.2-2.2 5.5-5.2 5.5-2.6 0-4.4-1.8-4.4-4.5V13z" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>` },
  { key: '7', label: 'Rest', svg: `<svg viewBox="0 0 24 24"><path d="M5 14h14M7 14v5m10-5v5M6 10h12v4H6z" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"/></svg>` },
  { key: '8', label: 'Notes', svg: `<svg viewBox="0 0 24 24"><path d="M6 4h11a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6V4zm3 4h6m-6 4h6m-6 4h4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>` },
];

const CSS = `
.realm-hud { position: fixed; inset: 0; pointer-events: none; z-index: 20; font-family: Georgia, "Palatino Linotype", "Book Antiqua", serif; color: #efe5cf; }
.realm-hud * { box-sizing: border-box; }

/* Shared panel chrome */
.rh-panel { position: fixed; background: rgba(16, 13, 11, 0.84); border: 1.5px solid #9d7e45; box-shadow: 0 4px 18px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(242,214,148,0.18); backdrop-filter: blur(2px); }

/* Theme A: Obsidian Lacquer & Burnished Gold Fretwork */
.realm-hud-a .rh-panel { background: linear-gradient(180deg, rgba(22,16,13,0.90), rgba(12,9,8,0.88)); border: 1.5px solid #b58d47; border-radius: 3px; box-shadow: 0 6px 20px rgba(0,0,0,0.65), inset 0 0 0 2px rgba(96,62,28,0.45), inset 0 1px 0 rgba(255,224,158,0.28); }
.realm-hud-a .rh-corner { position: absolute; width: 9px; height: 9px; border: 2px solid #e0ba68; pointer-events: none; }
.realm-hud-a .rh-c-tl { top: -2px; left: -2px; border-right: 0; border-bottom: 0; }
.realm-hud-a .rh-c-tr { top: -2px; right: -2px; border-left: 0; border-bottom: 0; }
.realm-hud-a .rh-c-bl { bottom: -2px; left: -2px; border-right: 0; border-top: 0; }
.realm-hud-a .rh-c-br { bottom: -2px; right: -2px; border-left: 0; border-top: 0; }
.realm-hud-a .rh-bar-vit > i { background: linear-gradient(90deg, #8e241b, #d24b38); }
.realm-hud-a .rh-bar-sta > i { background: linear-gradient(90deg, #a67824, #e3b856); }

/* Theme B: Hammered Dark Iron & Collegiate Silver-Gold */
.realm-hud-b .rh-panel { background: linear-gradient(180deg, rgba(22,26,34,0.88), rgba(13,16,22,0.88)); border: 2px solid #7e858f; border-radius: 7px; box-shadow: 0 6px 20px rgba(0,0,0,0.58), inset 0 0 0 1.5px rgba(214,196,158,0.25); }
.realm-hud-b .rh-corner { position: absolute; width: 6px; height: 6px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #f0e4cc, #7d735e); border: 1px solid #30343c; }
.realm-hud-b .rh-c-tl { top: 4px; left: 4px; }
.realm-hud-b .rh-c-tr { top: 4px; right: 4px; }
.realm-hud-b .rh-c-bl { bottom: 4px; left: 4px; }
.realm-hud-b .rh-c-br { bottom: 4px; right: 4px; }
.realm-hud-b .rh-bar-vit > i { background: linear-gradient(90deg, #21518a, #4987c9); }
.realm-hud-b .rh-bar-sta > i { background: linear-gradient(90deg, #8c6b2d, #d4ac55); }

/* Theme C: Dark Walnut & Oxidized Verdigris Copper */
.realm-hud-c .rh-panel { background: linear-gradient(180deg, rgba(26,21,17,0.88), rgba(16,13,11,0.88)); border: 1.5px solid #b3834a; border-radius: 5px; box-shadow: 0 6px 22px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(108,168,148,0.30); }
.realm-hud-c .rh-corner { position: absolute; width: 8px; height: 8px; border: 1.5px solid #6fa895; transform: rotate(45deg); background: #261d17; }
.realm-hud-c .rh-c-tl { top: -4px; left: -4px; }
.realm-hud-c .rh-c-tr { top: -4px; right: -4px; }
.realm-hud-c .rh-c-bl { bottom: -4px; left: -4px; }
.realm-hud-c .rh-c-br { bottom: -4px; right: -4px; }
.realm-hud-c .rh-bar-vit > i { background: linear-gradient(90deg, #326e5c, #5da890); }
.realm-hud-c .rh-bar-sta > i { background: linear-gradient(90deg, #9c6a2c, #dfa44e); }

/* Top-left character status */
.rh-status { top: 14px; left: 14px; display: flex; align-items: center; gap: 10px; padding: 9px 14px 9px 10px; min-width: 244px; }
.rh-crest { width: 42px; height: 42px; flex: 0 0 42px; }
.rh-status-meta { flex: 1; min-width: 0; }
.rh-name-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.rh-name { font-size: 14px; font-weight: 700; color: #f6ebd2; letter-spacing: 0.02em; text-shadow: 0 1px 2px #000; }
.rh-lvl { font-size: 11px; font-weight: 700; color: #e8c36c; font-family: system-ui, sans-serif; background: rgba(255,214,128,0.12); padding: 1px 6px; border-radius: 3px; border: 1px solid rgba(224,186,104,0.35); }
.rh-banner { font-size: 10.5px; color: #c9bea8; margin: 1px 0 6px; font-family: system-ui, sans-serif; letter-spacing: 0.04em; text-transform: uppercase; }
.rh-gauge { height: 7px; background: rgba(0,0,0,0.65); border: 1px solid rgba(224,196,136,0.32); border-radius: 2px; overflow: hidden; margin-bottom: 4px; }
.rh-gauge > i { display: block; height: 100%; }

/* Top-right circular minimap */
.rh-map-wrap { position: fixed; top: 14px; right: 14px; width: 158px; display: flex; flex-direction: column; align-items: center; }
.rh-map-ring { position: relative; width: 148px; height: 148px; border-radius: 50%; padding: 5px; background: radial-gradient(circle, #382c1e, #1a1410); border: 2px solid #c29b50; box-shadow: 0 6px 20px rgba(0,0,0,0.65), inset 0 0 0 2px rgba(255,226,158,0.22); }
.realm-hud-b .rh-map-ring { border-color: #9ba2ab; background: radial-gradient(circle, #303742, #151921); }
.realm-hud-c .rh-map-ring { border-color: #c28f4d; box-shadow: 0 6px 20px rgba(0,0,0,0.65), inset 0 0 0 2px rgba(105,166,146,0.35); }
.rh-map-ring canvas { display: block; width: 100%; height: 100%; border-radius: 50%; }
.rh-card { position: absolute; font: 700 10px/1 system-ui, sans-serif; color: #f4d892; text-shadow: 0 1px 3px #000; background: rgba(18,14,10,0.85); padding: 2px 4px; border-radius: 3px; border: 1px solid rgba(204,166,94,0.5); }
.rh-card-n { top: -6px; left: 50%; transform: translateX(-50%); }
.rh-card-s { bottom: -6px; left: 50%; transform: translateX(-50%); }
.rh-card-e { right: -6px; top: 50%; transform: translateY(-50%); }
.rh-card-w { left: -6px; top: 50%; transform: translateY(-50%); }
.rh-map-label { margin-top: 6px; padding: 3px 12px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; color: #f3e4c2; background: rgba(16,13,11,0.86); border: 1px solid rgba(196,158,86,0.55); border-radius: 3px; text-shadow: 0 1px 2px #000; }

/* Bottom-left chat box */
.rh-chat { bottom: 14px; left: 14px; width: 372px; padding: 8px 10px 7px; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.rh-chat-head { display: flex; gap: 6px; margin-bottom: 5px; border-bottom: 1px solid rgba(214,182,118,0.22); padding-bottom: 4px; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
.rh-chat-tab { padding: 2px 6px; border-radius: 2px; color: #bfb49d; background: rgba(255,255,255,0.05); }
.rh-chat-tab.active { color: #1a140d; background: #d6b262; }
.realm-hud-b .rh-chat-tab.active { color: #f5f2ea; background: #265085; }
.realm-hud-c .rh-chat-tab.active { color: #f5f2ea; background: #366f5e; }
.rh-chat-lines { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; line-height: 1.32; text-shadow: 0 1px 2px #000; }
.rh-chat-line .tag-quad { color: #f0c265; font-weight: 700; }
.rh-chat-line .tag-campus { color: #8ec4e8; font-weight: 700; }
.rh-chat-line .tag-local { color: #9ad19c; font-weight: 700; }
.rh-chat-line .sender { color: #f7efe0; font-weight: 600; margin: 0 3px; }
.rh-chat-line .msg { color: #ddd2be; }
.rh-chat-input { margin-top: 6px; padding: 4px 8px; font-size: 11px; color: #9e9482; background: rgba(0,0,0,0.45); border: 1px solid rgba(194,160,96,0.28); border-radius: 2px; }

/* Bottom-center 8-slot quick bar */
.rh-quick { bottom: 14px; left: 50%; transform: translateX(-50%); padding: 6px 8px; display: flex; gap: 5px; align-items: center; }
.rh-slot { position: relative; width: 42px; height: 42px; background: linear-gradient(180deg, rgba(42,35,28,0.92), rgba(18,15,12,0.96)); border: 1.5px solid #8a7042; border-radius: 3px; display: grid; place-items: center; color: #e8d5ad; box-shadow: inset 0 1px 3px rgba(0,0,0,0.7); }
.realm-hud-b .rh-slot { background: linear-gradient(180deg, rgba(36,42,52,0.94), rgba(16,20,26,0.96)); border-color: #77808c; border-radius: 5px; }
.realm-hud-c .rh-slot { border-color: #9e7644; box-shadow: inset 0 0 0 1px rgba(105,166,146,0.22); }
.rh-slot.active { border-color: #f0c86e; color: #fff2cc; box-shadow: 0 0 8px rgba(235,184,78,0.35), inset 0 0 6px rgba(235,184,78,0.22); }
.rh-slot svg { width: 22px; height: 22px; }
.rh-slot-num { position: absolute; top: 2px; left: 4px; font: 700 9.5px/1 system-ui, sans-serif; color: #d8c290; text-shadow: 0 1px 2px #000; }

/* Responsive compact layout for 390x844 phones */
@media (max-width: 640px) {
  .rh-status { top: 10px; left: 10px; min-width: 180px; padding: 6px 10px 6px 7px; gap: 7px; }
  .rh-crest { width: 32px; height: 32px; flex-basis: 32px; }
  .rh-name { font-size: 12px; }
  .rh-banner { font-size: 9px; margin-bottom: 4px; }
  .rh-map-wrap { top: 10px; right: 10px; width: 108px; }
  .rh-map-ring { width: 102px; height: 102px; padding: 4px; }
  .rh-map-label { font-size: 9.5px; padding: 2px 8px; }
  .rh-chat { bottom: 64px; left: 10px; right: 10px; width: auto; padding: 6px 8px; }
  .rh-chat-lines { font-size: 10.5px; gap: 2px; }
  .rh-chat-lines .rh-chat-line:nth-child(n+3) { display: none; }
  .rh-chat-input { display: none; }
  .rh-quick { bottom: 10px; padding: 4px 5px; gap: 3px; }
  .rh-slot { width: 36px; height: 36px; }
  .rh-slot svg { width: 18px; height: 18px; }
}
`;

function injectHudStyles() {
  if (document.getElementById('realm-hud-css')) return;
  const st = document.createElement('style');
  st.id = 'realm-hud-css';
  st.textContent = CSS;
  document.head.appendChild(st);
}

function drawMinimap(canvas, worldMap, colors, px, pz, heading) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, W, H);

  // World radius shown inside circular minimap (165 m around player)
  const spanM = 165;
  const scale = (W * 0.5) / spanM;
  ctx.save();
  ctx.translate(W * 0.5, H * 0.5);
  ctx.scale(scale, scale);
  ctx.translate(-px, -pz);

  const view = { minX: px - spanM - 30, maxX: px + spanM + 30, minZ: pz - spanM - 30, maxZ: pz + spanM + 30 };
  const inV = (bb) => !(bb[2] < view.minX || bb[0] > view.maxX || bb[3] < view.minZ || bb[1] > view.maxZ);

  const trace = (ring) => {
    ctx.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
    ctx.closePath();
  };

  // Lawns & water from real world.json
  for (const kind of ['lawn', 'garden', 'wood', 'water']) {
    ctx.beginPath();
    let any = false;
    for (const a of worldMap.areas) {
      if (a.kind !== kind || !inV(a.bb)) continue;
      trace(a.ring);
      any = true;
    }
    if (!any) continue;
    ctx.fillStyle = kind === 'water' ? colors.water : colors.lawn;
    ctx.fill();
  }

  // Footpaths & roads
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colors.path;
  for (const [kind, list] of Object.entries(worldMap.roadsByKind)) {
    const isFoot = ['footway', 'path', 'pedestrian', 'steps', 'cycleway'].includes(kind);
    ctx.lineWidth = isFoot ? 2.4 : 4.2;
    ctx.beginPath();
    for (const r of list) {
      if (!inV(r.bb)) continue;
      ctx.moveTo(r.pts[0][0], r.pts[0][1]);
      for (let i = 1; i < r.pts.length; i++) ctx.lineTo(r.pts[i][0], r.pts[i][1]);
    }
    ctx.stroke();
  }

  // Real OSM building footprints
  ctx.fillStyle = colors.bld;
  ctx.strokeStyle = colors.bldEdge;
  ctx.lineWidth = 1.2;
  for (const b of worldMap.buildings) {
    if (!inV(b.bb)) continue;
    ctx.beginPath();
    trace(b.fp);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // Player heading chevron centered in the minimap
  ctx.save();
  ctx.translate(W * 0.5, H * 0.5);
  // frame angle: 0 = +x (east), PI/2 = -z (north); canvas y is south (+z), so angle on canvas is -heading + PI/2
  ctx.rotate(-heading + Math.PI * 0.5);
  ctx.fillStyle = colors.player;
  ctx.strokeStyle = '#140e08';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(7, 8);
  ctx.lineTo(0, 4);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function createRealmHUD(root, dir, world) {
  injectHudStyles();
  const theme = THEMES[dir] || THEMES.a;
  const worldMap = prepareMap(world);

  const el = document.createElement('div');
  el.className = `realm-hud ${theme.cls}`;

  const corners = `<span class="rh-corner rh-c-tl"></span><span class="rh-corner rh-c-tr"></span><span class="rh-corner rh-c-bl"></span><span class="rh-corner rh-c-br"></span>`;

  el.innerHTML = `
    <div class="rh-panel rh-status">
      ${corners}
      <div class="rh-crest">${theme.crestSvg}</div>
      <div class="rh-status-meta">
        <div class="rh-name-row">
          <span class="rh-name">${theme.charName}</span>
          <span class="rh-lvl">${theme.level}</span>
        </div>
        <div class="rh-banner">${theme.banner}</div>
        <div class="rh-gauge rh-bar-vit" title="${theme.vitLabel}"><i style="width:88%"></i></div>
        <div class="rh-gauge rh-bar-sta" title="${theme.staLabel}"><i style="width:74%"></i></div>
      </div>
    </div>

    <div class="rh-map-wrap">
      <div class="rh-map-ring">
        <canvas width="260" height="260"></canvas>
        <span class="rh-card rh-card-n">N</span>
        <span class="rh-card rh-card-s">S</span>
        <span class="rh-card rh-card-e">E</span>
        <span class="rh-card rh-card-w">W</span>
      </div>
      <div class="rh-map-label">${theme.place}</div>
    </div>

    <div class="rh-panel rh-chat">
      ${corners}
      <div class="rh-chat-head">
        <span class="rh-chat-tab active">All</span>
        <span class="rh-chat-tab">Quad</span>
        <span class="rh-chat-tab">Campus</span>
        <span class="rh-chat-tab">Nearby</span>
      </div>
      <div class="rh-chat-lines">
        ${theme.chat.map((c) => `<div class="rh-chat-line"><span class="${c.cls}">${c.tag}</span><span class="sender">${c.sender}:</span><span class="msg">${c.text}</span></div>`).join('')}
      </div>
      <div class="rh-chat-input">[Campus] Press Enter to chat…</div>
    </div>

    <div class="rh-panel rh-quick">
      ${corners}
      ${SLOT_ICONS.map((s, i) => `<div class="rh-slot${i === 1 ? ' active' : ''}" title="${s.label}"><span class="rh-slot-num">${s.key}</span>${s.svg}</div>`).join('')}
    </div>
  `;

  root.appendChild(el);
  const mapCanvas = el.querySelector('.rh-map-ring canvas');

  return {
    el,
    setVisible(on) { el.style.display = on ? '' : 'none'; },
    update(px, pz, heading) {
      drawMinimap(mapCanvas, worldMap, theme.mapColors, px, pz, heading);
    },
  };
}
