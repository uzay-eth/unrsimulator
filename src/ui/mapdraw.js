// Draws the world (areas, roads, buildings) into a 2D canvas context in world coordinates.
// Shared by the minimap (rendered once into an offscreen canvas) and the full map (redrawn live, culled).
// Frame: x east, z south, so drawing x,z straight onto a y-down canvas gives a north-up map.

export const LAND = '#ebe8df';
export const OUTSIDE = '#d3d6cf';

const AREA_ORDER = ['wood', 'scrub', 'sand', 'paved', 'cemetery', 'construction', 'garden', 'lawn', 'playground', 'parking', 'track', 'pitch', 'water'];
const AREA_FILL = {
  wood: '#b3d39c', scrub: '#c9dcb0', sand: '#efe2b4', paved: '#e2ddd2', cemetery: '#cfd9c3', construction: '#ddd3c2',
  garden: '#bfdea6', lawn: '#b7da9f', playground: '#ecd5a4', parking: '#c6c9ce', track: '#dfa994', pitch: '#98d089', water: '#92c5e8',
};
const ROAD_ORDER = ['rail', 'track', 'steps', 'footway', 'path', 'cycleway', 'pedestrian', 'service', 'residential', 'tertiary', 'secondary', 'primary', 'motorway'];
// w: fallback width (m); min: minimum drawn width in css px; fill/edge colours.
const ROAD_STYLE = {
  motorway: { w: 14, min: 3.2, fill: '#f7c46f', edge: '#cf9535' },
  primary: { w: 11, min: 2.8, fill: '#fbd98f', edge: '#d9a94e' },
  secondary: { w: 9, min: 2.4, fill: '#fff0b8', edge: '#d8c47d' },
  tertiary: { w: 8, min: 2.1, fill: '#ffffff', edge: '#c9c6bd' },
  residential: { w: 7, min: 1.9, fill: '#ffffff', edge: '#cbc8bf' },
  service: { w: 4, min: 1.4, fill: '#fbfaf6', edge: '#d3d0c6' },
  pedestrian: { w: 5, min: 1.6, fill: '#f4ecdc', edge: '#d8cdb6' },
  cycleway: { w: 2.5, min: 1.2, fill: '#9cc0ee', edge: null },
  footway: { w: 2.5, min: 1.1, fill: '#d9a97e', edge: null },
  path: { w: 2, min: 1.0, fill: '#d9a97e', edge: null },
  track: { w: 3, min: 1.0, fill: '#c9b48f', edge: null },
  steps: { w: 2.5, min: 1.3, fill: '#c9976a', edge: null, dash: true },
  rail: { w: 3, min: 1.1, fill: '#8d939b', edge: null, dash: true },
};
const BLD = {
  plain: { fill: '#dad4ca', edge: '#bdb5a8' },
  named: { fill: '#b9ab9a', edge: '#97876f' },
  campus: { fill: '#a9b9d3', edge: '#6f86ac' },
};

function bbox(pts) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p[0] < a) a = p[0]; if (p[0] > c) c = p[0];
    if (p[1] < b) b = p[1]; if (p[1] > d) d = p[1];
  }
  return [a, b, c, d];
}
function polyArea(pts) {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; s += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(s) / 2;
}

/** Turn world.json into drawable lists with cached bounding boxes. */
export function prepareMap(world) {
  const w = world || {};
  const areas = (w.areas || []).filter((a) => a.ring && a.ring.length > 2)
    .map((a) => ({ kind: a.kind, ring: a.ring, holes: a.holes || [], bb: bbox(a.ring), order: Math.max(0, AREA_ORDER.indexOf(a.kind)) }))
    .sort((p, q) => p.order - q.order);
  const roads = (w.roads || []).filter((r) => r.pts && r.pts.length > 1)
    .map((r) => ({ kind: r.kind, w: r.w || 0, pts: r.pts, bb: bbox(r.pts), tunnel: !!r.tunnel, bridge: !!r.bridge, order: Math.max(0, ROAD_ORDER.indexOf(r.kind)) }));
  const roadsByKind = {};
  for (const k of ROAD_ORDER) roadsByKind[k] = [];
  for (const r of roads) (roadsByKind[r.kind] || roadsByKind.service).push(r);
  const buildings = (w.buildings || []).filter((b) => b.fp && b.fp.length > 2)
    .map((b) => ({ id: b.id, name: b.name, fp: b.fp, holes: b.holes || [], bb: bbox(b.fp), named: !!b.name, campus: !!b.campus, area: polyArea(b.fp) }));
  const meta = w.meta || {};
  let bounds = meta.bounds && isFinite(meta.bounds.minX) ? { ...meta.bounds } : null;
  if (!bounds) {
    bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const list of [buildings, roads, areas]) for (const it of list) {
      bounds.minX = Math.min(bounds.minX, it.bb[0]); bounds.maxX = Math.max(bounds.maxX, it.bb[2]);
      bounds.minZ = Math.min(bounds.minZ, it.bb[1]); bounds.maxZ = Math.max(bounds.maxZ, it.bb[3]);
    }
    if (!isFinite(bounds.minX)) bounds = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
  }
  const campus = meta.campus && meta.campus.length > 2 ? meta.campus : null;
  const byId = new Map(buildings.map((b) => [b.id, b]));
  return { areas, roadsByKind, buildings, byId, campus, bounds };
}

function ringPath(g, ring) {
  g.moveTo(ring[0][0], ring[0][1]);
  for (let i = 1; i < ring.length; i++) g.lineTo(ring[i][0], ring[i][1]);
  g.closePath();
}
function linePath(g, pts) {
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
}
function inView(bb, v) { return !v || !(bb[2] < v.minX || bb[0] > v.maxX || bb[3] < v.minZ || bb[1] > v.maxZ); }

/**
 * g: 2D context already transformed so that world (x, z) metres map to canvas units.
 * pxPerM: canvas css pixels per metre (for minimum line widths). view: world rect for culling, or null.
 */
export function drawMap(g, m, { pxPerM, view = null }) {
  const px = (n) => n / pxPerM; // css pixels -> metres
  g.lineCap = 'round'; g.lineJoin = 'round';

  // areas, grouped by kind (sorted)
  for (let i = 0; i < m.areas.length;) {
    const kind = m.areas[i].kind;
    g.beginPath();
    let any = false;
    for (; i < m.areas.length && m.areas[i].kind === kind; i++) {
      const a = m.areas[i];
      if (!inView(a.bb, view)) continue;
      ringPath(g, a.ring); for (const hole of a.holes) if (hole.length > 2) ringPath(g, hole);
      any = true;
    }
    if (!any) continue;
    g.fillStyle = AREA_FILL[kind] || '#d8dccf';
    g.fill('nonzero'); // rings are wound consistently (outer CCW, holes CW): overlapping same-kind areas must not cancel
    if (kind === 'water') { g.strokeStyle = '#6fa8d3'; g.lineWidth = px(1); g.stroke(); }
    else if (kind === 'pitch' || kind === 'track') { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = px(1.2); g.stroke(); }
  }

  // campus outline
  if (m.campus) {
    g.beginPath(); ringPath(g, m.campus);
    g.fillStyle = 'rgba(0,51,102,.05)'; g.fill();
    g.strokeStyle = 'rgba(0,70,140,.55)'; g.lineWidth = px(1.8); g.setLineDash([px(7), px(5)]); g.stroke(); g.setLineDash([]);
  }

  // roads: all casings first, then all fills, so junctions join cleanly
  for (const pass of ['edge', 'fill']) {
    for (const kind of ROAD_ORDER) {
      const list = m.roadsByKind[kind]; if (!list.length) continue;
      const st = ROAD_STYLE[kind];
      if (pass === 'edge' && !st.edge) continue;
      g.strokeStyle = pass === 'edge' ? st.edge : st.fill;
      if (st.dash) g.setLineDash([px(4), px(3)]);
      for (const r of list) {
        if (!inView(r.bb, view)) continue;
        const wm = Math.max((r.w || st.w) * (kind === 'motorway' || kind === 'primary' ? 0.9 : 1), px(st.min));
        g.lineWidth = pass === 'edge' ? wm + px(1.6) : wm;
        g.globalAlpha = r.tunnel ? 0.45 : 1;
        g.beginPath(); linePath(g, r.pts); g.stroke();
      }
      g.globalAlpha = 1;
      if (st.dash) g.setLineDash([]);
    }
  }

  // buildings
  for (const [group, test] of [[BLD.plain, (b) => !b.named], [BLD.named, (b) => b.named && !b.campus], [BLD.campus, (b) => b.named && b.campus]]) {
    g.beginPath();
    let any = false;
    for (const b of m.buildings) {
      if (!test(b) || !inView(b.bb, view)) continue;
      ringPath(g, b.fp); for (const hole of b.holes) if (hole.length > 2) ringPath(g, hole);
      any = true;
    }
    if (!any) continue;
    g.fillStyle = group.fill; g.fill('nonzero');
    g.strokeStyle = group.edge; g.lineWidth = px(0.8); g.stroke();
  }
}

const QUEST_THEME = {
  fill: '#f5c654',
  dark: '#1f1404',
  light: '#fff9e6',
  glow: 'rgba(245, 198, 84, .32)',
  halo: 'rgba(245, 198, 84, .28)',
  ring: 'rgba(214, 150, 20, .85)',
  routeEdge: 'rgba(28, 18, 4, .72)',
  pillBg: 'rgba(18, 13, 7, .9)',
  pillText: '#fff6dc',
};

const PIN_THEME = {
  fill: '#38c6ff',
  dark: '#062038',
  light: '#eaf8ff',
  glow: 'rgba(56, 198, 255, .34)',
  halo: 'rgba(56, 198, 255, .28)',
  ring: 'rgba(36, 174, 240, .88)',
  routeEdge: 'rgba(6, 28, 52, .78)',
  pillBg: 'rgba(8, 20, 36, .92)',
  pillText: '#edf8ff',
};

function guideTheme(guide) {
  return guide?.isPin ? PIN_THEME : QUEST_THEME;
}

function drawEdgeArrow(g, x, y, ang, size = 8.5, theme = QUEST_THEME) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.beginPath();
  g.moveTo(size, 0);
  g.lineTo(-size * 0.72, -size * 0.68);
  g.lineTo(-size * 0.36, 0);
  g.lineTo(-size * 0.72, size * 0.68);
  g.closePath();
  g.fillStyle = theme.fill;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = theme.dark;
  g.stroke();
  g.lineWidth = 0.9;
  g.strokeStyle = theme.light;
  g.stroke();
  g.restore();
}

function drawQuestDiamond(g, x, y, r = 6.5, theme = QUEST_THEME) {
  g.save();
  g.beginPath();
  g.arc(x, y, r * 1.9, 0, Math.PI * 2);
  g.fillStyle = theme.glow;
  g.fill();
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r * 0.88, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r * 0.88, y);
  g.closePath();
  g.fillStyle = theme.fill;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = theme.dark;
  g.stroke();
  g.beginPath();
  g.arc(x, y, r * 0.32, 0, Math.PI * 2);
  g.fillStyle = theme.light;
  g.fill();
  g.restore();
}

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/**
 * Minimap quest / map-target marker layer: destination marker when inside the minimap, directional arrow at the rim when outside.
 * Supports both point targets (`kind: 'point'`, gold for quests or sky-cyan for player pins) and search areas (`kind: 'area'`).
 */
export function drawMinimapQuest(g, guide, { S, p, radius, theta }) {
  if (!guide || !p || !S || !radius) return;
  if (!Number.isFinite(guide.x) || !Number.isFinite(guide.z)) return;
  const theme = guideTheme(guide);
  const sc = S / (2 * radius);
  const dx = (guide.x - p.x) * sc;
  const dz = (guide.z - p.z) * sc;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const rx = dx * cos - dz * sin;
  const ry = dx * sin + dz * cos;
  const dist = Math.hypot(rx, ry);
  const rim = S / 2 - 11;
  const ang = Math.atan2(ry, rx);
  const nearNorth = angleDiff(ang, -Math.PI / 2 + theta) < 0.34;
  const edgeR = nearNorth ? S / 2 - (S < 130 ? 23 : 26) : rim;

  if (guide.kind === 'area') {
    const ar = Math.max(10, (guide.radius || 90) * sc);
    if (dist - ar <= S / 2) {
      g.save();
      g.beginPath();
      g.arc(S / 2 + rx, S / 2 + ry, ar, 0, Math.PI * 2);
      g.fillStyle = 'rgba(245, 198, 84, .24)';
      g.fill();
      g.lineWidth = 2;
      g.setLineDash([5, 4]);
      g.strokeStyle = '#d49415';
      g.stroke();
      g.setLineDash([]);
      g.restore();
    }
    if (dist > rim) {
      drawEdgeArrow(g, S / 2 + (rx / dist) * edgeR, S / 2 + (ry / dist) * edgeR, ang, S < 130 ? 7.5 : 8.5, theme);
    }
    return;
  }

  if (dist <= rim) {
    drawQuestDiamond(g, S / 2 + rx, S / 2 + ry, S < 130 ? 5.6 : 6.6, theme);
  } else {
    drawEdgeArrow(g, S / 2 + (rx / dist) * edgeR, S / 2 + (ry / dist) * edgeR, ang, S < 130 ? 7.5 : 8.8, theme);
  }
}

function roundRectPath(g, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rad, y);
  g.arcTo(x + w, y, x + w, y + h, rad);
  g.arcTo(x + w, y + h, x, y + h, rad);
  g.arcTo(x, y + h, x, y, rad);
  g.arcTo(x, y, x + w, y, rad);
  g.closePath();
}

/**
 * Full-map quest / map-target guide layer:
 * - point target: suggested route along walkable paths (never drawn when mode === 'none'), destination pin, place name & distance pill;
 * - area target: shaded campus area ring + label pill (never a single spot).
 */
export function drawFullMapQuest(g, guide, { toScreen, W, H, s, player, small }) {
  if (!guide || !Number.isFinite(guide.x) || !Number.isFinite(guide.z)) return;
  const theme = guideTheme(guide);
  const [px, py] = toScreen(guide.x, guide.z);

  if (guide.kind === 'area') {
    const ar = Math.max(22, (guide.radius || 90) * s);
    g.save();
    g.beginPath();
    g.arc(px, py, ar, 0, Math.PI * 2);
    g.fillStyle = 'rgba(245, 198, 84, .22)';
    g.fill();
    g.lineWidth = 3;
    g.setLineDash([8, 6]);
    g.strokeStyle = 'rgba(36, 22, 4, .7)';
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = '#f5c654';
    g.stroke();
    g.setLineDash([]);
    g.restore();

    const label = guide.label || guide.title || 'Search area';
    const sub = guide.sub || 'Search this area';
    drawQuestPill(g, px, py - ar - 14, label, sub, { W, H, small, theme });
    return;
  }

  // 1. Suggested route along walks (omitted when route.mode === 'none' so no line crosses buildings or water)
  const pts = guide.route?.pts;
  if (Array.isArray(pts) && pts.length >= 2) {
    const dash = guide.route.mode === 'walk' ? [10, 7] : [6, 8];
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const [sx, sy] = toScreen(pts[i][0], pts[i][1]);
      if (i === 0) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    }
    g.setLineDash(dash);
    g.lineWidth = 6;
    g.strokeStyle = theme.routeEdge;
    g.stroke();
    g.lineWidth = 3.2;
    g.strokeStyle = theme.fill;
    g.stroke();
    g.setLineDash([]);
    g.restore();
  }

  // 2. Destination pin (halo + teardrop pin)
  g.save();
  g.beginPath();
  g.arc(px, py, 19, 0, Math.PI * 2);
  g.fillStyle = theme.halo;
  g.fill();
  g.beginPath();
  g.arc(px, py, 11, 0, Math.PI * 2);
  g.strokeStyle = theme.ring;
  g.lineWidth = 2;
  g.stroke();

  // Teardrop marker pointing onto (px, py)
  g.beginPath();
  g.moveTo(px, py);
  g.bezierCurveTo(px - 10, py - 10, px - 12, py - 24, px, py - 26);
  g.bezierCurveTo(px + 12, py - 24, px + 10, py - 10, px, py);
  g.closePath();
  g.fillStyle = theme.fill;
  g.fill();
  g.lineWidth = 2.2;
  g.strokeStyle = theme.dark;
  g.stroke();
  g.beginPath();
  g.arc(px, py - 16.5, 4, 0, Math.PI * 2);
  g.fillStyle = theme.light;
  g.fill();
  g.restore();

  // 3. Place name + live distance pill (place below pin when player approaches from north so it stays clear of player & route)
  const dist = player && Number.isFinite(player.x) && Number.isFinite(player.z)
    ? Math.round(Math.hypot(guide.x - player.x, guide.z - player.z))
    : null;
  const label = guide.label || guide.title || 'Destination';
  const distText = dist != null ? `${dist} m` : '';
  const below = !!(player && Number.isFinite(player.z) && player.z < guide.z && py + 62 < H - 64);
  drawQuestPill(g, px, below ? py + 14 : py - 34, label, distText, { W, H, small, below, theme });
}

function drawQuestPill(g, anchorX, anchorY, line1, line2, { W, H, small, below = false, theme = QUEST_THEME }) {
  g.save();
  const font1 = (small ? '700 12px' : '700 13px') + ' system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const font2 = (small ? '600 11px' : '600 11.5px') + ' system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  g.font = font1;
  const w1 = g.measureText(line1).width;
  g.font = font2;
  const w2 = line2 ? g.measureText(line2).width : 0;
  const padX = 11, padY = 6;
  const boxW = Math.min(W - 24, Math.max(w1, w2) + padX * 2);
  const boxH = line2 ? 38 : 24;
  const topMin = small ? 116 : 16;
  const left = Math.max(12, Math.min(W - boxW - 12, anchorX - boxW / 2));
  const rawTop = below ? anchorY : anchorY - boxH;
  const top = Math.max(topMin, Math.min(H - boxH - 64, rawTop));

  roundRectPath(g, left, top, boxW, boxH, 10);
  g.fillStyle = theme.pillBg;
  g.fill();
  g.lineWidth = 1.6;
  g.strokeStyle = theme.fill;
  g.stroke();

  g.textBaseline = 'top';
  g.textAlign = 'left';
  g.font = font1;
  g.fillStyle = theme.pillText;
  g.fillText(line1, left + padX, top + padY, boxW - padX * 2);
  if (line2) {
    g.font = font2;
    g.fillStyle = theme.fill;
    g.fillText(line2, left + padX, top + padY + 15, boxW - padX * 2);
  }
  g.restore();
}
