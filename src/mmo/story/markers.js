// Wave 3B STORY: the sign above a quest giver's head. Two shapes of our own, drawn on a canvas:
//  - 'offer': a sky-blue speech bubble with three dots ("this person's quest is in hand, the objective is elsewhere")
//  - 'ready': a gold speech bubble with a dark check mark ("talk to me now: hand in, or pick something up")
// One sprite per marked character, placed over the name tag and bobbing a little. No network, no assets.
import * as THREE from 'three';

const SIZE = 128;
const LIFT = 0.62;       // metres above the name tag point (head + 0.4)
const SCALE = 0.78;      // world size of the sprite
const MAX_D = 160;       // not drawn farther than this from the camera

function drawBubble(kind) {
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const g = c.getContext('2d');
  if (!g) return c;
  const fill = kind === 'ready' ? '#f4b63a' : '#4aa8f0';
  const edge = kind === 'ready' ? '#7a4b00' : '#0d3f6e';
  // bubble: rounded square with a tail at the bottom centre
  const x = 14, y = 10, w = 100, hh = 82, r = 22;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + hh - r); g.quadraticCurveTo(x + w, y + hh, x + w - r, y + hh);
  g.lineTo(SIZE / 2 + 13, y + hh); g.lineTo(SIZE / 2, y + hh + 24); g.lineTo(SIZE / 2 - 13, y + hh);
  g.lineTo(x + r, y + hh); g.quadraticCurveTo(x, y + hh, x, y + hh - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  g.fillStyle = fill; g.fill();
  g.lineWidth = 7; g.strokeStyle = '#ffffff'; g.stroke();
  g.lineWidth = 2.5; g.strokeStyle = edge; g.stroke();
  const cx = SIZE / 2, cy = y + hh / 2;
  if (kind === 'ready') {
    g.beginPath();
    g.moveTo(cx - 24, cy + 1); g.lineTo(cx - 6, cy + 18); g.lineTo(cx + 26, cy - 17);
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = 13; g.strokeStyle = '#3b2400'; g.stroke();
  } else {
    g.fillStyle = '#ffffff';
    for (const dx of [-24, 0, 24]) { g.beginPath(); g.arc(cx + dx, cy, 8.5, 0, Math.PI * 2); g.fill(); }
  }
  return c;
}

export function createGiverMarkers(engine) {
  const scene = engine?.scene;
  if (!scene || typeof document === 'undefined') return { update() {}, dispose() {}, shown: () => new Map() };
  const mats = {};
  for (const kind of ['offer', 'ready']) {
    const tex = new THREE.CanvasTexture(drawBubble(kind));
    tex.colorSpace = THREE.SRGBColorSpace;
    mats[kind] = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false });
  }
  const sprites = new Map(); // name -> sprite
  let t = 0;
  let last = new Map();
  function spriteFor(name) {
    let s = sprites.get(name);
    if (!s) {
      s = new THREE.Sprite(mats.offer);
      s.name = 'story:marker:' + name;
      s.scale.set(SCALE, SCALE, 1);
      s.renderOrder = 5;
      scene.add(s);
      sprites.set(name, s);
    }
    return s;
  }
  return {
    /** states: Map name -> 'offer' | 'ready'. Positions come from the characters' name tag points. */
    update(dt, states) {
      t += Math.min(0.1, Math.max(0, dt || 0));
      last = states instanceof Map ? states : new Map();
      const tags = engine.npcs?.talkables?.() || [];
      const cam = engine.camera?.position;
      for (const [name, s] of sprites) if (!last.has(name)) s.visible = false;
      for (const [name, kind] of last) {
        const tag = tags.find((x) => x.name === name);
        const s = spriteFor(name);
        if (!tag || !Number.isFinite(tag.x) || !Number.isFinite(tag.y) || !Number.isFinite(tag.z)) { s.visible = false; continue; }
        if (s.material !== mats[kind]) s.material = mats[kind] || mats.offer;
        s.position.set(tag.x, tag.y + LIFT + Math.sin(t * 2.2) * 0.07, tag.z);
        s.visible = !cam || Math.hypot(cam.x - tag.x, cam.z - tag.z) <= MAX_D;
      }
    },
    shown: () => new Map(last),
    dispose() {
      for (const s of sprites.values()) scene.remove(s);
      sprites.clear();
      for (const m of Object.values(mats)) { m.map?.dispose(); m.dispose(); }
    },
  };
}
