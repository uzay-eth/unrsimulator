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

// The next step of the quest line (a giver to walk back to, an errand's door, a place to search) is the one thing on
// the maps drawn as a magenta star: no road, area, building, place dot, player or pin uses that colour or that shape.
// The minimap, the full map and the beacon in the world (src/mmo/guide/marker.js) all use QUEST_MARK.
export const QUEST_MARK = { shape: 'star', fill: '#f0258c', night: '#ff6ab8', dark: '#3d0522', light: '#fff1f8' };
const QUEST_THEME = {
  fill: QUEST_MARK.fill,
  dark: QUEST_MARK.dark,
  light: QUEST_MARK.light,
  glow: 'rgba(240, 37, 140, .30)',
  halo: 'rgba(240, 37, 140, .24)',
  ring: 'rgba(200, 16, 108, .9)',
  routeEdge: 'rgba(52, 4, 28, .74)',
  pillBg: 'rgba(34, 8, 22, .92)',
  pillText: '#ffeef6',
  area: 'rgba(240, 37, 140, .16)',
  areaEdge: '#c8106c',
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
  area: 'rgba(56, 198, 255, .16)',
  areaEdge: '#24aef0',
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

// The quest star: five points, one up. The same outline at every size (minimap, full map).
function starPath(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.46 : r;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}

function drawQuestStar(g, x, y, r = 8, theme = QUEST_THEME) {
  g.save();
  g.beginPath();
  g.arc(x, y, r * 1.55, 0, Math.PI * 2);
  g.fillStyle = theme.glow;
  g.fill();
  g.lineJoin = 'round';
  starPath(g, x, y, r);
  g.lineWidth = 3.4;
  g.strokeStyle = theme.light; // a light edge first: the star reads on dark roofs as well as on the pale ground
  g.stroke();
  g.fillStyle = theme.fill;
  g.fill();
  g.lineWidth = 1.2;
  g.strokeStyle = theme.dark;
  g.stroke();
  g.restore();
}

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/** "240 m", "1.3 km": the distance shown next to an edge arrow and on the full map. */
export function distText(m) {
  if (!Number.isFinite(m)) return '';
  const d = Math.max(0, m);
  return d < 995 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`;
}

/**
 * Where the minimap shows a target, with no drawing: at its own place when that is inside the rim, otherwise on the
 * rim in its direction (moved inward where the N chip sits). Screen pixels in the S x S minimap.
 *   { x, y, edge, ang, dist }   edge: the target is outside (an arrow); ang: its direction on screen; dist: metres
 * For an area (kind 'area') dist is to the area's edge, 0 inside it.
 */
export function minimapTargetAt(guide, { S, p, radius, theta }) {
  if (!guide || !p || !S || !radius) return null;
  if (!Number.isFinite(guide.x) || !Number.isFinite(guide.z)) return null;
  const sc = S / (2 * radius);
  const dx = (guide.x - p.x) * sc, dz = (guide.z - p.z) * sc;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const rx = dx * cos - dz * sin, ry = dx * sin + dz * cos;
  const d = Math.hypot(rx, ry);
  const rim = S / 2 - 11;
  const ang = Math.atan2(ry, rx);
  const nearNorth = angleDiff(ang, -Math.PI / 2 + theta) < 0.34;
  // the compass button at the bottom of the minimap covers the rim there: an arrow that would be under it is drawn
  // just above it instead (as an arrow under the N chip is drawn just below the chip)
  const rot = minimapRotBox(S), rotR = (rot[2] - rot[0]) / 2, arrowR = S < 130 ? 7.5 : 8.8;
  const nearRot = angleDiff(ang, Math.PI / 2) < Math.asin(Math.min(1, (rotR + arrowR * 0.8) / (S / 2 - 3 - rotR)));
  const edgeR = nearRot ? S / 2 - 3 - 2 * rotR - arrowR - 2 : nearNorth ? S / 2 - (S < 130 ? 23 : 26) : rim;
  const metres = Math.hypot(guide.x - p.x, guide.z - p.z);
  const dist = guide.kind === 'area' ? Math.max(0, metres - (guide.radius || 90)) : metres;
  const edge = d > rim;
  return {
    x: S / 2 + (edge ? (rx / d) * edgeR : rx), y: S / 2 + (edge ? (ry / d) * edgeR : ry),
    edge, ang, dist, rx, ry, d, rim, edgeR,
  };
}

/** The compass button's box on a minimap S pixels wide (ui.css .minimap-rot: centred, 3 px above the bottom edge, 26 px
 *  wide, 22 px on a phone's small minimap). */
export function minimapRotBox(S) {
  const b = S < 130 ? 22 : 26;
  return [S / 2 - b / 2, S - 3 - b, S / 2 + b / 2, S - 3];
}

const boxesMeet = (p, q, pad = 0) => p[0] < q[2] + pad && p[2] > q[0] - pad && p[1] < q[3] + pad && p[3] > q[1] - pad;

/**
 * Where the distance plate of an edge arrow goes, with no drawing: an upright w x h box next to the arrow, on the side
 * toward the minimap's middle line (below an arrow in the upper part, above one in the lower part), as near the arrow's
 * own x as the round minimap allows. It never covers the arrow, the player's arrow in the middle or the N chip; where
 * the first side cannot do that, the other side is used.
 *   at     from minimapTargetAt (x, y, ang, edge)        size   the arrow's size        theta   the map's rotation
 * Returns { cx, cy, box: [x0, y0, x1, y1], arrow: [..], north: [..], zone: [..], rot: [..] } (the boxes it kept apart: the
 * arrow, the N chip, the player's arrow and the compass button), or null
 * when no place is free (nothing is drawn then).
 */
export function edgePlateAt(at, { S, w, h, size, theta = 0 }) {
  const ux = Math.cos(at.ang), uy = Math.sin(at.ang), mid = S / 2;
  const ah = size * (0.72 * Math.abs(ux) + Math.abs(uy)), aw = size * (Math.abs(ux) + 0.72 * Math.abs(uy));
  const arrow = [at.x - aw, at.y - ah, at.x + aw, at.y + ah];
  const na = -Math.PI / 2 + theta, nr = mid - 12, nh = S < 130 ? 8 : 9.5; // the N chip, as the minimap places it
  const north = [mid + Math.cos(na) * nr - nh, mid + Math.sin(na) * nr - nh, mid + Math.cos(na) * nr + nh, mid + Math.sin(na) * nr + nh];
  const z = 9 * S / 180 + 2; // the player's arrow
  const zone = [mid - z, mid - z, mid + z, mid + z];
  const rot = minimapRotBox(S); // the compass button
  const R = mid - 4;
  const inside = (b) => [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].every(([x, y]) => Math.hypot(x - mid, y - mid) <= R);
  const free = (cx, cy) => {
    const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    return inside(box) && !boxesMeet(box, arrow) && !boxesMeet(box, north, 1) && !boxesMeet(box, zone) && !boxesMeet(box, rot, 1) ? { cx, cy, box, arrow, north, zone, rot } : null;
  };
  // 1, 2: below or above the arrow, slid along to stay in the circle and beside the player's arrow
  const first = uy > 0.12 ? -1 : 1;
  for (const dir of [first, -first]) {
    const cy = at.y + dir * (ah + 3 + h / 2);
    const reach = Math.abs(cy - mid) + h / 2;
    if (reach >= R) continue;
    const half = Math.sqrt(R * R - reach * reach) - w / 2; // how far from the middle the box's centre may be at this height
    if (half < 0) continue;
    let cx = Math.max(mid - half, Math.min(mid + half, at.x));
    if (boxesMeet([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], zone)) {
      cx = at.x >= mid ? Math.max(cx, zone[2] + w / 2) : Math.min(cx, zone[0] - w / 2);
      if (Math.abs(cx - mid) > half) continue;
    }
    const hit = free(cx, cy);
    if (hit) return hit;
  }
  // 3, 4: left or right of the arrow (the side toward the middle first), slid up or down to stay in the circle
  const side = at.x >= mid ? -1 : 1;
  for (const dir of [side, -side]) {
    const cx = at.x + dir * (aw + 3 + w / 2);
    const reach = Math.abs(cx - mid) + w / 2;
    if (reach >= R) continue;
    const half = Math.sqrt(R * R - reach * reach) - h / 2;
    if (half < 0) continue;
    for (const cy of [Math.max(mid - half, Math.min(mid + half, at.y)), at.y >= mid ? Math.max(mid - half, zone[1] - h / 2) : Math.min(mid + half, zone[3] + h / 2)]) {
      const hit = free(cx, cy);
      if (hit) return hit;
    }
  }
  // 5: straight inward from the arrow
  const ea = Math.abs(ux) * w / 2 + Math.abs(uy) * h / 2;
  const back = size * 0.72 + 3 + ea;
  // 6, 7: the small minimap of a phone with the arrow right next to the N chip leaves none of those free: then just
  // under the player's arrow, or just over it (the side away from the target's arrow first)
  const near = at.y >= mid ? -1 : 1;
  const hit = free(at.x - ux * back, at.y - uy * back)
    || free(mid, mid + near * (z + 2 + h / 2)) || free(mid, mid - near * (z + 2 + h / 2));
  if (hit) return hit;
  // 8: none of the usual places (a long text on a phone's minimap with the N chip and the compass button both near):
  // the free place nearest the arrow, looked for on a 3 px grid
  let best = null, bestD = Infinity;
  for (let cy = mid - R + h / 2; cy <= mid + R - h / 2; cy += 3) {
    for (let cx = mid - R + w / 2; cx <= mid + R - w / 2; cx += 3) {
      const d = (cx - at.x) ** 2 + (cy - at.y) ** 2;
      if (d >= bestD) continue;
      const f = free(cx, cy);
      if (f) { best = f; bestD = d; }
    }
  }
  return best;
}

// The distance to a target that is off the minimap, in a small plate next to its arrow (upright, never rotated).
function drawEdgeDistance(g, at, size, theme, S, theta) {
  const text = distText(at.dist);
  if (!text) return;
  g.save();
  g.font = (S < 130 ? '700 10.5px' : '700 11.5px') + ' system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const tw = Number(g.measureText(text)?.width) || text.length * 6.2;
  const w = tw + (S < 130 ? 7 : 8), h = S < 130 ? 14 : 15;
  const place = edgePlateAt(at, { S, w, h, size, theta });
  if (place) {
    const { cx, cy } = place;
    roundRectPath(g, cx - w / 2, cy - h / 2, w, h, h / 2);
    g.fillStyle = theme.pillBg;
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = theme.fill;
    g.stroke();
    g.fillStyle = theme.pillText;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, cx, cy + 0.5);
  }
  g.restore();
}

/**
 * Minimap quest / map-target marker layer: destination marker when inside the minimap, directional arrow with the
 * distance at the rim when outside.
 * Point targets (`kind: 'point'`): the magenta quest star, or the sky-cyan diamond of a player's own pin.
 * Search areas (`kind: 'area'`): a dashed circle in the same colour.
 * Returns where it drew ({ x, y, edge, dist }, see minimapTargetAt) so the caller can put its pulse there; null if nothing.
 */
export function drawMinimapQuest(g, guide, { S, p, radius, theta }) {
  const at = minimapTargetAt(guide, { S, p, radius, theta });
  if (!at) return null;
  const theme = guideTheme(guide);
  const arrow = S < 130 ? 7.5 : 8.8;

  if (guide.kind === 'area') {
    const sc = S / (2 * radius);
    const ar = Math.max(10, (guide.radius || 90) * sc);
    if (at.d - ar <= S / 2) {
      g.save();
      g.beginPath();
      g.arc(S / 2 + at.rx, S / 2 + at.ry, ar, 0, Math.PI * 2);
      g.fillStyle = theme.area;
      g.fill();
      g.lineWidth = 2;
      g.setLineDash([5, 4]);
      g.strokeStyle = theme.areaEdge;
      g.stroke();
      g.setLineDash([]);
      g.restore();
    }
    if (at.edge) {
      drawEdgeArrow(g, at.x, at.y, at.ang, arrow, theme);
      drawEdgeDistance(g, at, arrow, theme, S, theta);
    }
    return at;
  }

  if (!at.edge) {
    if (guide.isPin) drawQuestDiamond(g, at.x, at.y, S < 130 ? 5.6 : 6.6, theme);
    else drawQuestStar(g, at.x, at.y, S < 130 ? 7.4 : 8.6, theme);
  } else {
    drawEdgeArrow(g, at.x, at.y, at.ang, arrow, theme);
    drawEdgeDistance(g, at, arrow, theme, S, theta);
  }
  return at;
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
    g.fillStyle = theme.area;
    g.fill();
    g.lineWidth = 3;
    g.setLineDash([8, 6]);
    g.strokeStyle = theme.routeEdge;
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = theme.fill;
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

  // 2. Destination: the quest star on its own spot, or the teardrop of a player's own pin pointing onto it
  g.save();
  g.beginPath();
  g.arc(px, py, 19, 0, Math.PI * 2);
  g.fillStyle = theme.halo;
  g.fill();
  if (!guide.isPin) {
    g.restore();
    drawQuestStar(g, px, py, 13, theme);
  } else {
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
  }

  // 3. Place name + live distance pill (place below pin when player approaches from north so it stays clear of player & route)
  const dist = player && Number.isFinite(player.x) && Number.isFinite(player.z)
    ? Math.round(Math.hypot(guide.x - player.x, guide.z - player.z))
    : null;
  const label = guide.label || guide.title || 'Destination';
  const distLine = dist != null ? distText(dist) : '';
  const below = !!(player && Number.isFinite(player.z) && player.z < guide.z && py + 62 < H - 64);
  // the star sits on the spot (its points reach 13 px up and down); the teardrop stands 26 px above it
  const up = guide.isPin ? 34 : 24, down = guide.isPin ? 14 : 20;
  drawQuestPill(g, px, below ? py + down : py - up, label, distLine, { W, H, small, below, theme });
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

const GOLEM_THEME = {
  fill: '#5be2ff',
  dark: '#06263e',
  light: '#eefcff',
  glow: 'rgba(91, 226, 255, .36)',
  halo: 'rgba(91, 226, 255, .28)',
  ring: 'rgba(52, 186, 232, .92)',
  pillBg: 'rgba(6, 24, 42, .94)',
  pillText: '#ecfcff',
};

function drawSnowflakeCrest(g, x, y, r = 8) {
  g.save();
  g.beginPath();
  g.arc(x, y, r * 1.55, 0, Math.PI * 2);
  g.fillStyle = GOLEM_THEME.glow;
  g.fill();

  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = GOLEM_THEME.dark;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = GOLEM_THEME.fill;
  g.stroke();

  g.strokeStyle = GOLEM_THEME.light;
  g.lineWidth = Math.max(1.3, r * 0.2);
  g.lineCap = 'round';
  const arm = r * 0.68;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const dx = Math.cos(a) * arm;
    const dy = Math.sin(a) * arm;
    g.beginPath();
    g.moveTo(x - dx, y - dy);
    g.lineTo(x + dx, y + dy);
    g.stroke();
  }
  g.beginPath();
  g.arc(x, y, r * 0.22, 0, Math.PI * 2);
  g.fillStyle = GOLEM_THEME.fill;
  g.fill();
  g.restore();
}

/**
 * Minimap world-event marker for the Giant Snow Golem: snowflake crest inside the rim,
 * icy-cyan directional arrow + distance pill on the rim when outside. Independent of questGuide.
 */
export function drawMinimapGolem(g, marker, { S, p, radius, theta }) {
  if (!marker || !Number.isFinite(marker.x) || !Number.isFinite(marker.z)) return null;
  const at = minimapTargetAt({ kind: 'point', x: marker.x, z: marker.z }, { S, p, radius, theta });
  if (!at) return null;
  const arrow = S < 130 ? 7.5 : 8.8;
  if (!at.edge) {
    drawSnowflakeCrest(g, at.x, at.y, S < 130 ? 7.2 : 8.6);
  } else {
    drawEdgeArrow(g, at.x, at.y, at.ang, arrow, GOLEM_THEME);
    drawEdgeDistance(g, at, arrow, GOLEM_THEME, S, theta);
  }
  return at;
}

/** Full-map world-event marker for the Giant Snow Golem (independent of questGuide). */
export function drawFullMapGolem(g, marker, { toScreen, W, H, player, small }) {
  if (!marker || !Number.isFinite(marker.x) || !Number.isFinite(marker.z)) return;
  const [px, py] = toScreen(marker.x, marker.z);
  drawSnowflakeCrest(g, px, py, small ? 10 : 12);
  const dist = player && Number.isFinite(player.x) && Number.isFinite(player.z)
    ? Math.round(Math.hypot(marker.x - player.x, marker.z - player.z))
    : null;
  const line1 = marker.label || (marker.phase === 'warning' ? 'Snow Golem Incoming' : 'Giant Snow Golem');
  const line2 = [marker.sub || '', dist != null ? distText(dist) : ''].filter(Boolean).join(' · ');
  const below = !!(player && Number.isFinite(player.z) && player.z < marker.z && py + 62 < H - 64);
  drawQuestPill(g, px, below ? py + 18 : py - 20, line1, line2, { W, H, small, below, theme: GOLEM_THEME });
}
