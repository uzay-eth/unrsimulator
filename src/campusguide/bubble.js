// Campus Guide: the cue bubble over Sage's head (docs/designs/campus-guide.md section 2).
// One THREE.Sprite (one draw call) with a speech bubble drawn on a canvas: "Hi! Tap to talk" on a phone, "Hi! Click to
// talk" on a desktop; a small "?" once this browser has talked to Sage. No asset file. Its world size follows the
// camera distance every frame (size.js), so it reads at a fixed on-screen size from the spawn point. It depth-tests
// (buildings hide it) and sits above the name tag, so it never overlaps Sage's body. It is not a world label
// (src/world/labels.js) nor a guide marker, so an active Snow Golem, which hides those within 25 m, leaves it alone.
// No allocations per frame.
import * as THREE from 'three';
import { BUBBLE_ASPECT, SMALL_ASPECT, SHIFT_STEPS, bubbleShiftSteps, bubbleSize, pressInRange, rectHit } from './size.js';

export const BUBBLE_MAX_M = 45;      // no bubble beyond this camera distance (the name tag fades out at 45 m too)
const BOB_SPEED = 2.2;
const BOB_PX = 3;                    // the bob, in on-screen pixels

const NAVY = '#0b2c55', INK = '#0b2c55', FILL = '#ffffff', RIM = '#5ca7ff', CAPTION = '#2b6fc2';
export const BUBBLE_CAPTION = 'CAMPUS GUIDE'; // the bubble says who Sage is even when the name tag is not drawn

function paint(canvas, text, small, caption = '', shift = 0) {
  const W = small ? 160 : 512;
  const H = Math.round(W / (small ? SMALL_ASPECT : BUBBLE_ASPECT));
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, W, H);
  const tail = Math.round(H * (small ? 0.16 : 0.2));
  const pad = small ? 8 : 10;
  const x = pad, y = pad, w = W - pad * 2, h = H - pad * 2 - tail;
  const r = small ? h / 2 : h * 0.42;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  const cx = W / 2, tw = small ? 14 : 22;
  const tx = cx - (small ? 0 : shift) * (W / SHIFT_STEPS); // the tail, under Sage when the bubble has slid sideways (size.js)
  g.lineTo(tx + tw, y + h); g.lineTo(tx, y + h + tail); g.lineTo(tx - tw, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  g.shadowColor = 'rgba(4, 12, 24, .45)'; g.shadowBlur = small ? 6 : 10; g.shadowOffsetY = 2;
  g.fillStyle = FILL; g.fill();
  g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
  g.lineWidth = small ? 4 : 6; g.strokeStyle = RIM; g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const font = (wt, n) => `${wt} ${n}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const maxW = w - (small ? 10 : 36);
  const fit = (str, wt, n) => { g.font = font(wt, n); const tw = g.measureText(str).width; if (tw > maxW) { n = Math.floor(n * maxW / tw); g.font = font(wt, n); } return n; };
  if (small || !caption) {
    g.fillStyle = small ? NAVY : INK;
    const fs = fit(text, 800, small ? Math.round(h * 0.7) : Math.round(h * 0.5));
    g.fillText(text, cx, y + h / 2 + fs * 0.04);
    return;
  }
  // a small-caps caption over the main line
  const cs = fit(caption, 800, Math.round(h * 0.22));
  if ('letterSpacing' in g) g.letterSpacing = `${Math.round(cs * 0.12)}px`;
  g.fillStyle = CAPTION;
  g.fillText(caption, cx, y + h * 0.3);
  if ('letterSpacing' in g) g.letterSpacing = '0px';
  g.fillStyle = INK;
  const fs = fit(text, 800, Math.round(h * 0.38));
  g.fillText(text, cx, y + h * 0.66 + fs * 0.04);
}

/**
 * -> { object, setSmall(on), update(dt, { x, y, z, camera, viewW, viewH, hidden }), hit(px, py, camera, viewW, viewH),
 *      dispose() }
 * (x, y, z): the name tag's anchor (Sage's head top + 0.4 m).
 */
export function createGuideBubble({ scene, mobile = false, small = false, doc = globalThis.document } = {}) {
  const canvas = doc?.createElement?.('canvas') || null;
  const label = mobile ? 'Hi! Tap to talk' : 'Hi! Click to talk';
  let isSmall = !!small;
  let shift = 0; // whole steps the bubble has slid to stay inside the screen (size.js bubbleShiftSteps); negative = left
  let tex = null;
  const mat = new THREE.SpriteMaterial({ transparent: true, depthTest: true, depthWrite: false, fog: false, toneMapped: false });
  function repaint() {
    if (!canvas) return;
    paint(canvas, isSmall ? '?' : label, isSmall, BUBBLE_CAPTION, shift);
    // a new texture for a new canvas size (rare: once, when the bubble turns into "?")
    const old = tex;
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    mat.map = tex; mat.needsUpdate = true;
    old?.dispose();
  }
  repaint();
  const sprite = new THREE.Sprite(mat);
  sprite.name = 'campusguide:bubble';
  sprite.center.set(0.5, 0); // anchored at its bottom edge (the tail's tip)
  sprite.renderOrder = 10;   // after Sage's body; buildings in front still hide it (depth test)
  sprite.frustumCulled = false;
  sprite.visible = false;
  scene?.add(sprite);

  let t = 0, disposed = false;
  let lastPx = 0, lastAspect = BUBBLE_ASPECT, lastD = Infinity;
  const v = new THREE.Vector3();
  const sizeArgs = { d: 0, fovDeg: 60, viewW: 1440, viewH: 900, phone: !!mobile, small: isSmall };
  const shiftArgs = { cx: 0, px: 0, viewW: 1440, small: isSmall };
  function setShift(n) {
    if (n === shift) return;
    shift = n;
    sprite.center.x = 0.5 - shift / SHIFT_STEPS; // the tail's tip (the point that stays on Sage) within the sprite
    repaint();
  }

  return {
    object: sprite,
    get small() { return isSmall; },
    get shift() { return shift; },
    setSmall(on) {
      if (disposed || isSmall === !!on) return;
      isSmall = !!on; sizeArgs.small = isSmall; shiftArgs.small = isSmall;
      shift = 0; sprite.center.x = 0.5;
      repaint();
    },
    update(dt, { x, y, z, camera, viewW, viewH, hidden = false }) {
      if (disposed) return;
      t += Math.min(0.1, Math.max(0, dt || 0));
      if (hidden || !camera || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) { sprite.visible = false; return; }
      const cp = camera.position;
      const d = Math.hypot(x - cp.x, y - cp.y, z - cp.z);
      lastD = d;
      if (d > BUBBLE_MAX_M) { sprite.visible = false; return; }
      sizeArgs.d = d; sizeArgs.fovDeg = camera.fov; sizeArgs.viewW = viewW; sizeArgs.viewH = viewH;
      const s = bubbleSize(sizeArgs);
      const per = s.w / Math.max(1e-6, s.px);
      sprite.scale.set(s.w, s.h, 1);
      sprite.position.set(x, y + s.lift + Math.sin(t * BOB_SPEED) * BOB_PX * per, z);
      lastPx = s.px; lastAspect = isSmall ? SMALL_ASPECT : BUBBLE_ASPECT;
      // keep the whole bubble on screen: slide it away from a near edge (rare repaint, only when the step changes)
      v.set(x, y, z).project(camera);
      if (v.z <= 1 && v.z >= -1) {
        shiftArgs.cx = (v.x * 0.5 + 0.5) * viewW; shiftArgs.px = s.px; shiftArgs.viewW = viewW;
        setShift(bubbleShiftSteps(shift, shiftArgs));
      }
      sprite.visible = true;
    },
    /** CSS-pixel screen point of a world point, written into `out` (no allocation), or null behind the camera. */
    screenOf(x, y, z, camera, viewW, viewH, out) {
      if (!camera) return null;
      v.set(x, y, z).project(camera);
      if (v.z > 1 || v.z < -1) return null;
      out.x = (v.x * 0.5 + 0.5) * viewW; out.y = (-v.y * 0.5 + 0.5) * viewH;
      return out;
    },
    /** Is the CSS-pixel point (px, py) on the bubble as drawn last frame? Only within BUBBLE_PRESS_M of the camera. */
    hit(px, py, camera, viewW, viewH) {
      if (disposed || !sprite.visible || !camera || !lastPx || !pressInRange(lastD)) return false;
      const hPx = lastPx / lastAspect;
      v.set(sprite.position.x, sprite.position.y + sprite.scale.y / 2, sprite.position.z).project(camera);
      if (v.z > 1 || v.z < -1) return false;
      return rectHit(px, py, (v.x * 0.5 + 0.5) * viewW + (shift * lastPx) / SHIFT_STEPS, (-v.y * 0.5 + 0.5) * viewH, lastPx, hPx);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      sprite.removeFromParent();
      tex?.dispose(); tex = null;
      mat.dispose();
    },
  };
}
