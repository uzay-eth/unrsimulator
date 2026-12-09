// Floating RPG quest markers above the five campus professors: ONE THREE.InstancedMesh draw call (count = 5), one
// 512x128 CanvasTexture atlas of four 128x128 glyphs, 0 lights, 0 fetched textures, 0 per-frame allocations.
//   cell 0 'available'  bold warm gold   !
//   cell 1 'ready'      radiant gold    ?   (hand in here)
//   cell 2 'progress'   cool silver      ?   (errand in progress)
//   cell 3 'done'       calm sky-blue mortarboard / faculty badge
// Each instance billboards toward the camera, bobs gently above the professor's head (headY + 1.28), is fully
// visible within 95 m and fades smoothly to nothing at 110 m (vFade in the vertex shader, so no instance is ever
// moved or compacted per frame). Renders crisply in headless WebGL/Metal browsers; dispose() frees everything.
import * as THREE from 'three';

export const ERRAND_MARKER_STATES = Object.freeze(['available', 'ready', 'progress', 'done']);
const STATE_INDEX = new Map(ERRAND_MARKER_STATES.map((s, i) => [s, i]));

export const MARKER_MAX_DIST = 110;   // nothing is drawn at or beyond this distance (vFade reaches 0)
export const MARKER_FADE_START = 95;  // fully visible up to here, then a smooth fade to MARKER_MAX_DIST
const CELL_PX = 128;                  // one glyph per 128x128 cell; the atlas is 4 cells wide, 128 tall
const ATLAS_W = CELL_PX * ERRAND_MARKER_STATES.length;
const MARKER_SIZE_M = 0.84;
const HEAD_H_M = 1.75;                // the avatar's head height above the ground; the marker rides at headY + LIFT
const LIFT_M = 1.28;                  // high enough to float in clear air above the NPC nameplate pill
const BOB_SPEED = 2.2;
const BOB_AMP_M = 0.06;

const STYLE = {
  available: { glyph: '!', ink: '#ffc94d', ring: '#ffdf8a' },  // warm gold
  ready: { glyph: '?', ink: '#ffe27a', ring: '#fff3c4' },      // radiant gold
  progress: { glyph: '?', ink: '#cfd8e3', ring: '#eef3fa' },   // cool silver
  done: { glyph: null, ink: '#8fc1ff', ring: '#cfe6ff' },      // calm sky-blue faculty badge
};

/** Paint one glyph cell: a dark translucent badge with a glow halo, a coloured ring, and a crisp outlined glyph. */
function paintCell(ctx, state) {
  const style = STYLE[state] || STYLE.available;
  const cx = CELL_PX / 2, cy = CELL_PX / 2;
  // glow halo so the marker pops against snow, sky and brick
  ctx.save();
  ctx.shadowColor = style.ink;
  ctx.shadowBlur = 18;
  ctx.beginPath(); ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(16, 13, 8, 0.62)';
  ctx.fill();
  ctx.restore();
  // badge ring
  ctx.beginPath(); ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.lineWidth = 7; ctx.strokeStyle = style.ring; ctx.stroke();
  if (state === 'done') {
    // mortarboard: the faculty badge
    ctx.fillStyle = style.ink;
    ctx.strokeStyle = style.ink;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 26);
    ctx.lineTo(cx + 36, cy - 9);
    ctx.lineTo(cx, cy + 8);
    ctx.lineTo(cx - 36, cy - 9);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 19, cy + 2, 38, 19);
    ctx.fillRect(cx + 27, cy - 7, 5, 28);
    return;
  }
  // '!' or '?': dark outline first, then the bright fill
  ctx.font = '800 74px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 11;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(14, 11, 6, 0.92)';
  ctx.strokeText(style.glyph, cx, cy + 4);
  ctx.fillStyle = style.ink;
  ctx.fillText(style.glyph, cx, cy + 4);
}

function buildAtlas() {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_W;
    canvas.height = CELL_PX;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) {
      for (let i = 0; i < ERRAND_MARKER_STATES.length; i++) {
        ctx.save();
        ctx.translate(i * CELL_PX, 0);
        paintCell(ctx, ERRAND_MARKER_STATES[i]);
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
attribute vec3 aPos;   // world x, headY, world z
attribute float aCell; // atlas cell (ERRAND_MARKER_STATES index)
uniform float uTime;
uniform vec3 uCamPos;
varying vec2 vUv;
varying float vFade;
void main() {
  vec3 center = aPos;
  center.y += ${LIFT_M.toFixed(2)} + sin(uTime * ${BOB_SPEED.toFixed(2)} + aPos.x * 1.7 + aPos.z * 2.3) * ${BOB_AMP_M.toFixed(2)};
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = center + (camRight * position.x + camUp * position.y) * ${MARKER_SIZE_M.toFixed(2)};

  float inset = ${(0.5 / CELL_PX).toFixed(6)};
  float cellU = mix(inset, 1.0 - inset, position.x + 0.5);
  vUv = vec2((aCell + cellU) / ${ERRAND_MARKER_STATES.length}.0, position.y + 0.5);

  float d = distance(aPos.xz, uCamPos.xz);
  vFade = 1.0 - smoothstep(${MARKER_FADE_START.toFixed(1)}, ${MARKER_MAX_DIST.toFixed(1)}, d);

  gl_Position = projectionMatrix * (viewMatrix * vec4(worldPos, 1.0));
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vFade;
void main() {
  vec4 texel = texture2D(uAtlas, vUv);
  if (texel.a < 0.02 || vFade <= 0.0) discard;
  gl_FragColor = vec4(texel.rgb, texel.a * vFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * One instanced draw call of quest markers above the professors.
 * engine: { scene, ctx: { heightAt(x, z) } }. spots: PROF_CAMPUS_SPOTS (shared/prof-errands.js).
 * -> { object, count, setState(profId, state), update(time, camera), dispose() }
 */
export function createErrandMarkers(engine, spots = []) {
  const scene = engine?.scene || null;
  const heightAt = typeof engine?.ctx?.heightAt === 'function' ? (x, z) => engine.ctx.heightAt(x, z) : () => 0;

  const items = [];
  for (const s of Array.isArray(spots) ? spots : []) {
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
    const gy = heightAt(s.x, s.z);
    items.push({ id: s.id, x: s.x, z: s.z, y: (Number.isFinite(gy) ? gy : 0) + HEAD_H_M, cell: STATE_INDEX.get('done') ?? 3 });
  }
  const total = items.length;

  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  const posData = new Float32Array(Math.max(1, total) * 3);
  const cellData = new Float32Array(Math.max(1, total));
  const aPos = new THREE.InstancedBufferAttribute(posData, 3);
  const aCell = new THREE.InstancedBufferAttribute(cellData, 1);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aCell.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPos', aPos);
  geometry.setAttribute('aCell', aCell);
  for (let i = 0; i < total; i++) {
    posData[i * 3] = items[i].x;
    posData[i * 3 + 1] = items[i].y;
    posData[i * 3 + 2] = items[i].z;
    cellData[i] = items[i].cell;
  }
  aPos.needsUpdate = total > 0;
  aCell.needsUpdate = total > 0;
  geometry.instanceCount = total;

  const atlas = buildAtlas();
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uAtlas: { value: atlas },
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
    },
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'errands:markers';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = total > 0;
  if (scene) scene.add(mesh);

  let disposed = false;
  const byId = new Map(items.map((it, i) => [it.id, i]));

  return {
    object: mesh,
    get count() { return total; },
    /** Set one professor's marker cell ('available' | 'ready' | 'progress' | 'done'); unknown state is ignored. */
    setState(profId, state) {
      if (disposed) return false;
      const cell = STATE_INDEX.get(state);
      const i = byId.get(profId);
      if (cell === undefined || i === undefined) return false;
      if (items[i].cell === cell) return true;
      items[i].cell = cell;
      cellData[i] = cell;
      aCell.needsUpdate = true;
      return true;
    },
    /** Per frame: only the two uniforms are written; no allocation, no instance compaction. */
    update(time, camera) {
      if (disposed) return;
      material.uniforms.uTime.value = Number(time) || 0;
      const p = camera?.position;
      if (p) material.uniforms.uCamPos.value.set(p.x, p.y, p.z);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      geometry.instanceCount = 0;
      mesh.visible = false;
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      atlas.dispose();
    },
  };
}
