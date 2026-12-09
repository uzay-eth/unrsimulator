// Instanced role markers above the Quad market's characters: one canvas atlas and one instanced draw call for all
// markers, visible within 70 m, gently bobbing. Keeps the speech-bubble look of the prototype's drawMark().
import * as THREE from 'three';

export const MARKER_KINDS = Object.freeze(['market', 'faculty', 'fortune', 'outfits', 'brooms']);
export const MARKER_MAX_DIST = 70;

const CELL_PX = 128;
const MARKER_SIZE_M = 0.72;
const MARKER_LIFT_M = 0.62;
const BOB_SPEED = 2.2;
const BOB_AMP_M = 0.06;

const KIND_STYLES = {
  market:  { bg: '#3fa37a', ink: '#06261a' },
  faculty: { bg: '#6fb2ff', ink: '#06213f' },
  fortune: { bg: '#b58cf0', ink: '#24103f' },
  outfits: { bg: '#e0635a', ink: '#310a08' },
  brooms:  { bg: '#e8a838', ink: '#331d00' },
};

const KIND_INDEX = new Map(MARKER_KINDS.map((kind, idx) => [kind, idx]));
KIND_INDEX.set('reader', KIND_INDEX.get('fortune'));

function kindSlot(kind) {
  return KIND_INDEX.has(kind) ? KIND_INDEX.get(kind) : 0;
}

/** Paint one speech-bubble marker with its glyph into a 128 x 128 cell at the current canvas origin. */
function paintMarkerCell(ctx, kind) {
  const style = KIND_STYLES[kind] || KIND_STYLES.market;
  const x = 14;
  const y = 10;
  const w = 100;
  const h = 82;
  const r = 22;
  const cx = CELL_PX / 2;
  const cy = y + h / 2;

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

  ctx.fillStyle = style.bg;
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.fillStyle = style.ink;
  ctx.strokeStyle = style.ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'market') {
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = '800 30px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('W', cx, cy + 2);
  } else if (kind === 'faculty') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 24);
    ctx.lineTo(cx + 34, cy - 8);
    ctx.lineTo(cx, cy + 8);
    ctx.lineTo(cx - 34, cy - 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 18, cy + 2, 36, 18);
    ctx.fillRect(cx + 26, cy - 6, 5, 26);
  } else if (kind === 'fortune') {
    ctx.beginPath();
    ctx.arc(cx - 4, cy, 25, 0.6, Math.PI * 2 - 0.6);
    ctx.arc(cx + 9, cy, 19, Math.PI * 2 - 0.95, 0.95, true);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 22, cy - 18, 5, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'outfits') {
    // Winter sweater silhouette
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 22);
    ctx.lineTo(cx, cy - 15);
    ctx.lineTo(cx + 9, cy - 22);
    ctx.lineTo(cx + 19, cy - 20);
    ctx.lineTo(cx + 31, cy - 3);
    ctx.lineTo(cx + 22, cy + 4);
    ctx.lineTo(cx + 15, cy - 5);
    ctx.lineTo(cx + 15, cy + 23);
    ctx.lineTo(cx - 15, cy + 23);
    ctx.lineTo(cx - 15, cy - 5);
    ctx.lineTo(cx - 22, cy + 4);
    ctx.lineTo(cx - 31, cy - 3);
    ctx.lineTo(cx - 19, cy - 20);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'brooms') {
    // Diagonal broomstick with flared bristles
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx + 25, cy - 22);
    ctx.lineTo(cx - 4, cy + 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy);
    ctx.lineTo(cx + 1, cy + 10);
    ctx.lineTo(cx - 14, cy + 26);
    ctx.lineTo(cx - 28, cy + 16);
    ctx.closePath();
    ctx.fill();
  }
}

function buildMarkerAtlas() {
  const count = MARKER_KINDS.length;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = CELL_PX * count;
    canvas.height = CELL_PX;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) {
      for (let i = 0; i < count; i++) {
        ctx.save();
        ctx.translate(i * CELL_PX, 0);
        paintMarkerCell(ctx, MARKER_KINDS[i]);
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
attribute vec4 iPosKind; // world x, head-top y, world z, atlas slot index
uniform float uTime;
varying vec2 vUv;
void main() {
  vec3 center = iPosKind.xyz;
  center.y += ${MARKER_LIFT_M.toFixed(2)} + sin(uTime * ${BOB_SPEED.toFixed(2)} + iPosKind.x) * ${BOB_AMP_M.toFixed(2)};
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = center + (camRight * position.x + camUp * position.y) * ${MARKER_SIZE_M.toFixed(2)};

  float inset = ${(0.5 / CELL_PX).toFixed(6)};
  float cellU = mix(inset, 1.0 - inset, position.x + 0.5);
  vUv = vec2((iPosKind.w + cellU) / ${MARKER_KINDS.length}.0, position.y + 0.5);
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
 * Create one instanced draw call of floating role markers for a list of characters:
 * list = [{ id, kind, x, y, z }] where y is the top of the head.
 * -> { object, update(time, camera), count, dispose() }
 */
export function createMarkers({ scene = null } = {}, list = []) {
  const items = [];
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.y) || !Number.isFinite(entry.z)) continue;
      items.push({
        id: entry.id,
        slot: kindSlot(entry.kind),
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
    const item = items[i];
    const offset = i * 4;
    posKindData[offset] = item.x;
    posKindData[offset + 1] = item.y;
    posKindData[offset + 2] = item.z;
    posKindData[offset + 3] = item.slot;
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
    uniforms: {
      uAtlas: { value: atlas },
      uTime: { value: 0 },
    },
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'quadhub:markers';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = total > 0;
  if (scene) scene.add(mesh);

  const maxDistSq = MARKER_MAX_DIST * MARKER_MAX_DIST;
  let activeCount = total;
  let disposed = false;

  return {
    object: mesh,
    get count() { return activeCount; },
    update(time, camera) {
      if (disposed) return;
      material.uniforms.uTime.value = Number(time) || 0;
      if (total === 0) {
        activeCount = 0;
        mesh.visible = false;
        return;
      }

      const hasCam = !!(camera && (camera.position || Number.isFinite(camera.x)));
      const cx = hasCam ? (camera.position ? camera.position.x : camera.x) : 0;
      const cz = hasCam ? (camera.position ? camera.position.z : camera.z) : 0;

      let changed = false;
      let nextCount = 0;
      for (let i = 0; i < total; i++) {
        const item = items[i];
        let show = 1;
        if (hasCam) {
          const dx = item.x - cx;
          const dz = item.z - cz;
          show = (dx * dx + dz * dz) <= maxDistSq ? 1 : 0;
        }
        if (visibleFlags[i] !== show) {
          visibleFlags[i] = show;
          changed = true;
        }
        if (show) nextCount++;
      }

      if (changed) {
        let out = 0;
        for (let i = 0; i < total; i++) {
          if (!visibleFlags[i]) continue;
          const item = items[i];
          const offset = out * 4;
          posKindData[offset] = item.x;
          posKindData[offset + 1] = item.y;
          posKindData[offset + 2] = item.z;
          posKindData[offset + 3] = item.slot;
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
      geometry.dispose();
      material.dispose();
      atlas.dispose();
    },
  };
}
