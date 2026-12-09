// Floating overhead attraction markers for the four Quad Attractions: ONE instanced draw call,
// one 512x128 CanvasTexture atlas of 4 crisp vector glyphs (claw, photo, truck, busker), 0 lights,
// 0 fetched textures, 0 per-frame allocations. Visible within 75 m, gently bobbing.
import * as THREE from 'three';

export const QF_MARKER_KINDS = Object.freeze(['claw', 'photo', 'truck', 'busker']);
export const QF_MARKER_MAX_DIST = 75;

const CELL_PX = 128;
const MARKER_SIZE_M = 0.78;
const MARKER_LIFT_M = 0.65;
const BOB_SPEED = 2.1;
const BOB_AMP_M = 0.065;

const KIND_STYLE = Object.freeze({
  claw:   { bg: '#e8a838', ink: '#291700' }, // warm arcade gold
  photo:  { bg: '#5ca7ff', ink: '#072244' }, // Reno Arch sky blue
  truck:  { bg: '#e66b4c', ink: '#2c0d06' }, // terracotta food truck
  busker: { bg: '#c084fc', ink: '#240b3d' }, // busker plum-lavender
});

const KIND_INDEX = new Map(QF_MARKER_KINDS.map((k, i) => [k, i]));

function paintBubble(ctx, bg) {
  const x = 14, y = 10, w = 100, h = 82, r = 22, cx = CELL_PX / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(cx + 13, y + h);
  ctx.lineTo(cx, y + h + 24);
  ctx.lineTo(cx - 13, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
}

function paintMarkerCell(ctx, kind) {
  const style = KIND_STYLE[kind] || KIND_STYLE.claw;
  paintBubble(ctx, style.bg);
  const cx = CELL_PX / 2;
  const cy = 51;
  ctx.fillStyle = style.ink;
  ctx.strokeStyle = style.ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'claw') {
    // Crane cable + 3-prong claw grabbing a small star/plushie
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 26);
    ctx.lineTo(cx, cy - 10);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx - 19, cy + 4);
    ctx.lineTo(cx - 12, cy + 20);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 19, cy + 4);
    ctx.lineTo(cx + 12, cy + 20);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + 12, 9, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'photo') {
    // Classic camera silhouette with bright lens ring
    ctx.beginPath();
    ctx.roundRect?.(cx - 28, cy - 14, 56, 36, 8);
    if (!ctx.roundRect) ctx.rect(cx - 28, cy - 14, 56, 36);
    ctx.fill();
    ctx.fillRect(cx - 11, cy - 23, 22, 11);
    ctx.fillStyle = style.bg;
    ctx.beginPath();
    ctx.arc(cx, cy + 4, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = style.ink;
    ctx.beginPath();
    ctx.arc(cx, cy + 4, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'truck') {
    // Steaming mug / snack silhouette
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.rect(cx - 20, cy - 6, 32, 26);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 14, cy + 7, 9, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    // Two cozy steam curls
    ctx.lineWidth = 5;
    for (const sx of [-11, 2]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx, cy - 12);
      ctx.quadraticCurveTo(cx + sx + 5, cy - 19, cx + sx - 1, cy - 25);
      ctx.stroke();
    }
  } else if (kind === 'busker') {
    // Beamed eighth notes
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy + 16);
    ctx.lineTo(cx - 10, cy - 16);
    ctx.lineTo(cx + 18, cy - 22);
    ctx.lineTo(cx + 18, cy + 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx - 16, cy + 16, 10, 7, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 12, cy + 10, 10, 7, -0.35, 0, Math.PI * 2);
    ctx.fill();
  }
}

function buildMarkerAtlas() {
  const count = QF_MARKER_KINDS.length;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = CELL_PX * count;
    canvas.height = CELL_PX;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) {
      for (let i = 0; i < count; i++) {
        ctx.save();
        ctx.translate(i * CELL_PX, 0);
        paintMarkerCell(ctx, QF_MARKER_KINDS[i]);
        ctx.restore();
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    }
  }
  const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallback.colorSpace = THREE.SRGBColorSpace;
  fallback.needsUpdate = true;
  return fallback;
}

const VERT = /* glsl */`
attribute vec4 iPosKind;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec3 center = iPosKind.xyz;
  center.y += ${MARKER_LIFT_M.toFixed(2)} + sin(uTime * ${BOB_SPEED.toFixed(2)} + iPosKind.x * 0.7 + iPosKind.z * 0.3) * ${BOB_AMP_M.toFixed(2)};
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = center + (camRight * position.x + camUp * position.y) * ${MARKER_SIZE_M.toFixed(2)};
  float inset = ${(0.5 / CELL_PX).toFixed(6)};
  float cellU = mix(inset, 1.0 - inset, position.x + 0.5);
  vUv = vec2((iPosKind.w + cellU) / ${QF_MARKER_KINDS.length}.0, position.y + 0.5);
  gl_Position = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
varying vec2 vUv;
void main() {
  vec4 texel = texture2D(uAtlas, vUv);
  if (texel.a < 0.02) discard;
  gl_FragColor = texel;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Create one instanced draw call of floating markers for the Quad Attractions:
 * list = [{ id, kind, x, y, z }].
 * -> { object, update(time, camera), count, dispose() }
 */
export function createQuadFunMarkers({ scene = null } = {}, list = []) {
  const items = [];
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.y) || !Number.isFinite(entry.z)) continue;
      items.push({
        id: entry.id,
        slot: KIND_INDEX.has(entry.kind) ? KIND_INDEX.get(entry.kind) : 0,
        x: entry.x,
        y: entry.y,
        z: entry.z,
      });
    }
  }

  const total = items.length;
  const capacity = Math.max(1, total);
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));

  const posKindData = new Float32Array(capacity * 4);
  const posKind = new THREE.InstancedBufferAttribute(posKindData, 4);
  posKind.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPosKind', posKind);

  const visibleFlags = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const it = items[i];
    posKindData[i * 4] = it.x;
    posKindData[i * 4 + 1] = it.y;
    posKindData[i * 4 + 2] = it.z;
    posKindData[i * 4 + 3] = it.slot;
    visibleFlags[i] = 1;
  }
  posKind.needsUpdate = total > 0;
  geometry.instanceCount = total;

  const atlas = buildMarkerAtlas();
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: { uAtlas: { value: atlas }, uTime: { value: 0 } },
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'quadfun:markers';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = total > 0;
  if (scene) scene.add(mesh);

  const maxDistSq = QF_MARKER_MAX_DIST * QF_MARKER_MAX_DIST;
  let activeCount = total;
  let disposed = false;

  return {
    object: mesh,
    get count() { return activeCount; },
    update(time, camera, hidden = false) {
      if (disposed) return;
      if (hidden) { mesh.visible = false; return; }
      material.uniforms.uTime.value = Number(time) || 0;
      if (total === 0) { activeCount = 0; mesh.visible = false; return; }
      const hasCam = !!(camera && (camera.position || Number.isFinite(camera.x)));
      const cx = hasCam ? (camera.position ? camera.position.x : camera.x) : 0;
      const cz = hasCam ? (camera.position ? camera.position.z : camera.z) : 0;
      let changed = false, nextCount = 0;
      for (let i = 0; i < total; i++) {
        const it = items[i];
        let show = 1;
        if (hasCam) {
          const dx = it.x - cx, dz = it.z - cz;
          show = (dx * dx + dz * dz) <= maxDistSq ? 1 : 0;
        }
        if (visibleFlags[i] !== show) { visibleFlags[i] = show; changed = true; }
        if (show) nextCount++;
      }
      if (changed) {
        let out = 0;
        for (let i = 0; i < total; i++) {
          if (!visibleFlags[i]) continue;
          const it = items[i];
          posKindData[out * 4] = it.x;
          posKindData[out * 4 + 1] = it.y;
          posKindData[out * 4 + 2] = it.z;
          posKindData[out * 4 + 3] = it.slot;
          out++;
        }
        posKind.needsUpdate = true;
      }
      activeCount = nextCount;
      geometry.instanceCount = activeCount;
      mesh.visible = activeCount > 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      activeCount = 0;
      geometry.instanceCount = 0;
      mesh.visible = false;
      mesh.removeFromParent();
      quad.dispose();
      geometry.dispose();
      material.dispose();
      atlas.dispose();
    },
  };
}
