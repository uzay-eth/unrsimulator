// The next place, shown three ways (docs/designs/first-year.md sections 4 and 9):
//   - in the world: a thin beam with a ring on the ground and a turning diamond (3 draw calls, ~170 triangles);
//   - a locator: a small diamond at the place, drawn last and through walls at a constant size on screen (about
//     20 px), so a hall door facing a wall still shows where to go (2 draw calls; hidden within 15 m of the place);
//   - an edge arrow when the place is off screen, or when the locator would sit under the HUD or the title card
//     (one DOM element, no text);
//   - a dot on the minimap (one DOM element over the HUD's minimap; nothing of the HUD is changed).
// Mint, not the university's silver and blue and not the amber of other players' minimap dots.
import { CLEAR_LAYERS, KEEP_CLEAR, paints, coveredBy, screenDirection, edgePoint, placeArrow, clampSpot, unseen, arrowTransform } from './locator.js';
import { arrivalRadiusForTarget } from '../../mmo/guide/land.js';

const MINT = 0x5fe3c0;
const MINT_CSS = '#5fe3c0';
const STYLE_ID = 'yr-chapter-style';
const CSS = `
.yr-mm-dot{position:absolute;left:0;top:0;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:${MINT_CSS};
  border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);pointer-events:none;z-index:2;box-sizing:border-box}
.yr-mm-dot.is-far{width:10px;height:10px;margin:-5px 0 0 -5px;opacity:.85}
.yr-edge{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;pointer-events:none;z-index:30;
  filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))}
.yr-edge svg{display:block;width:100%;height:100%}
`;

function hasDom() { return typeof document !== 'undefined' && !!document.createElement; }

export function createMarker(engine) {
  const THREE = engine.ctx.THREE;
  const group = new THREE.Group(); group.name = 'year:marker'; group.visible = false;
  const mat = (opacity) => new THREE.MeshBasicMaterial({ color: MINT, transparent: true, opacity, depthWrite: false, fog: false,
    toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1, 10, 1, true), mat(0.36));
  let ringOuterR = 8;
  const makeRingGeo = (r) => {
    const outer = Number.isFinite(r) && r > 0 ? r : 8;
    const band = Math.min(0.95, Math.max(0.45, outer * 0.068));
    return new THREE.RingGeometry(Math.max(0.4, outer - band), outer, outer > 5 ? 64 : 36);
  };
  const ring = new THREE.Mesh(makeRingGeo(ringOuterR), mat(0.8));
  ring.rotation.x = -Math.PI / 2;
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), mat(0.95));
  for (const m of [beam, ring, gem]) { m.frustumCulled = false; m.renderOrder = 5; m.castShadow = false; m.receiveShadow = false; }
  // the locator: white halo behind a mint core, no depth test, drawn after everything else
  const locMat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false,
    fog: false, toneMapped: false, forceSinglePass: true });
  const locGeo = new THREE.OctahedronGeometry(0.5);
  const halo = new THREE.Mesh(locGeo, locMat(0xffffff, 0.85)); halo.scale.setScalar(1.4); halo.renderOrder = 1000;
  const core = new THREE.Mesh(locGeo, locMat(MINT, 1)); core.renderOrder = 1001;
  const loc = new THREE.Group(); loc.name = 'year:locator'; loc.add(halo, core);
  for (const m of [halo, core]) { m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; }
  group.add(beam, ring, gem, loc);
  engine.scene.add(group);

  const dom = hasDom();
  let dot = null, arrow = null;
  if (dom) {
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; document.head.appendChild(st);
    }
    dot = document.createElement('i'); dot.className = 'yr-mm-dot'; dot.hidden = true; dot.setAttribute('aria-hidden', 'true');
    arrow = document.createElement('div'); arrow.className = 'yr-edge'; arrow.hidden = true; arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML = `<svg viewBox="0 0 34 34"><path d="M31 17 L9 5 L14 17 L9 29 Z" fill="${MINT_CSS}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;
    (document.getElementById('ui') || document.body).appendChild(arrow);
  }

  const v = new THREE.Vector3(), camPos = new THREE.Vector3();
  let mm = null, mmRot = null, S = 0, radius = 220, lookT = 0, overlay = false, t = 0, last = 0, cur = null;
  let coverT = 0, covered = false;
  let edgeX = NaN, edgeY = NaN, edgeCheckedAt = -Infinity, spot0 = null;
  let keep = []; // boxes of the controls and pills shown now (KEEP_CLEAR), read twice a second
  let lastW = 0, lastH = 0, settle = 0; // the screen's size at the last frame; short re-reads after it changes
  let drawnMemo = new WeakMap(); // drawn(el) for the length of one half-second: a hit test asks it for every layer
  const LOC_PX = 20, LOC_NEAR = 15;

  // does this element draw something where it is hit? (an element with no style, as in tests, counts as drawn)
  function drawn(el) {
    if (typeof getComputedStyle !== 'function') return true;
    const memo = el && typeof el === 'object' ? drawnMemo.get(el) : undefined;
    if (memo !== undefined) return memo;
    let cs; try { cs = getComputedStyle(el); } catch { return true; }
    if (!cs) return true;
    let text = false;
    for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.textContent.trim()) { text = true; break; }
    const out = paints({ background: cs.backgroundColor, backgroundImage: cs.backgroundImage, border: parseFloat(cs.borderTopWidth) || 0,
      borderColor: cs.borderTopColor, shadow: cs.boxShadow, text, tag: el.tagName });
    if (el && typeof el === 'object') drawnMemo.set(el, out);
    return out;
  }

  // is the screen point (CSS px) under a piece of our UI (title card, chip, HUD, a touch control, a display-only pill)?
  // Building labels and the 3D canvas do not count, and neither do the clear input layers on touch screens nor anything
  // else that draws nothing there: the hit test looks through them to what is drawn underneath (locator.js).
  function stackKinds(px, py) {
    const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(px, py)
      : [document.elementFromPoint?.(px, py)];
    const ui = document.getElementById('ui') || document.querySelector('.unr-ui');
    const labels = document.getElementById('labels');
    const kinds = [];
    for (const el of stack) {
      if (!el || el === arrow || el === ui || arrow?.contains?.(el)) continue;
      if (el.tagName === 'CANVAS' || !ui || !ui.contains(el) || (labels && labels.contains(el))) { kinds.push('stop'); break; }
      const k = el.matches?.(CLEAR_LAYERS) || !drawn(el) ? 'clear' : 'ui';
      kinds.push(k);
      if (k === 'ui') break;
    }
    return kinds;
  }
  const coveredAt = (px, py) => coveredBy(stackKinds(px, py), keep, px, py); // the locator: a point
  const hitAt = (px, py) => coveredBy(stackKinds(px, py), null, px, py); // the arrow: its box is checked against `keep`

  // is nothing of this element seen (display, visibility or a fully transparent ancestor)? Element.checkVisibility
  // where the browser has it; else the computed styles up to the interface's root (Safari before 17.4)
  function hiddenNow(el, ui) {
    if (typeof el.checkVisibility === 'function') return !el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    if (typeof getComputedStyle !== 'function') return false;
    const chain = [];
    for (let n = el; n; n = n.parentElement) { try { chain.push(getComputedStyle(n)); } catch { /* ignore */ } if (n === ui) break; }
    return unseen(chain);
  }

  // boxes of the controls and pills shown now; a hit test does not see the ones with pointer-events: none
  function keepBoxes() {
    const out = [];
    const ui = document.getElementById('ui') || document.querySelector('.unr-ui');
    if (!ui?.querySelectorAll) return out;
    for (const el of ui.querySelectorAll(KEEP_CLEAR)) {
      if (el.closest?.('[hidden]')) continue;
      if (hiddenNow(el, ui)) continue;
      const r = el.getBoundingClientRect?.();
      if (r && r.width > 0 && r.height > 0) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    return out;
  }

  function place(spot) {
    const gy = engine.ctx.heightAt(spot.x, spot.z);
    // The spot is the entrance, on the ground. The ring stays there even if an old roof height is still attached.
    const h = 48;
    beam.scale.set(1, h, 1);
    beam.position.set(spot.x, gy + h / 2, spot.z);
    const nextR = arrivalRadiusForTarget(spot);
    if (Math.abs(nextR - ringOuterR) > 0.05) {
      ring.geometry.dispose();
      ring.geometry = makeRingGeo(nextR);
      ringOuterR = nextR;
    }
    ring.visible = true;
    ring.position.set(spot.x, gy + 0.18, spot.z);
    gem.userData.y = gy + 6.5;
    gem.scale.setScalar(1);
    gem.position.set(spot.x, gem.userData.y, spot.z);
    spot.anchorY = gy + 3;
  }

  function hideAll() {
    group.visible = false;
    if (dot) dot.hidden = true;
    if (arrow) arrow.hidden = true;
  }

  return {
    /** spot: {x, z, top|null} or null for "nothing to show" */
    draw(spot) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now; t += dt;
      const player = engine.player;
      if (!spot || !player || engine.playing === false || engine._guideHandlesYearMarker?.() || engine._visitorNoQuests?.()) { hideAll(); return; }
      if (!cur || cur.x !== spot.x || cur.z !== spot.z || cur.top !== spot.top) { cur = { ...spot }; place(cur); }
      // the screen's size (a rotated phone, a resized window): what was read for the old size is read again now, and
      // twice more shortly after, while the controls take their new places
      const W = typeof innerWidth === 'number' && innerWidth > 0 ? innerWidth : 0;
      const H = typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 0;
      if (W !== lastW || H !== lastH) { lastW = W; lastH = H; lookT = 0; coverT = 0; edgeCheckedAt = -Infinity; settle = 2; }
      // a map or a dialog over the game: nothing of ours on top of it (checked twice a second; while the minimap has no
      // size, as in photo mode, the minimap is looked for on every frame as before, the boxes still twice a second)
      lookT -= dt;
      const due = lookT <= 0;
      if (dom && (due || !S)) {
        if (due) lookT = settle > 0 ? (settle--, 0.15) : 0.5;
        overlay = !!document.querySelector('.unr-ui .fullmap:not([hidden]), .unr-ui .modal:not([hidden]), .unr-ui .dlg:not([hidden])');
        if (!mm || !mm.isConnected) { mm = document.querySelector('.unr-ui .minimap') || document.querySelector('.minimap'); mmRot = mm?.querySelector('.minimap-rot') || null; if (mm && dot) mm.appendChild(dot); }
        S = mm ? mm.clientWidth : 0;
        if (due) { keep = keepBoxes(); drawnMemo = new WeakMap(); }
      }
      group.visible = true;
      const d = Math.hypot(cur.x - player.x, cur.z - player.z);
      beam.material.opacity = 0.36 * Math.max(0.25, Math.min(1, (d - 3) / 12)); // thin out when you stand in it
      gem.position.y = gem.userData.y + Math.sin(t * 2.2) * 0.25; gem.rotation.y = t * 1.3;
      const k = 1 + Math.sin(t * 2.6) * 0.08; ring.scale.set(k, k, 1);

      // where the place is on screen (normalized: -1..1, y down), shared by the locator and the edge arrow
      const cam = engine.camera;
      let sx = 0, sy = 0, behind = false, onScreen = true;
      loc.position.set(cur.x, cur.anchorY, cur.z);
      if (cam) {
        cam.updateMatrixWorld?.();
        v.copy(loc.position).applyMatrix4(cam.matrixWorldInverse);
        // camera space: in front is -z; exactly sideways has no projection and counts as behind (locator.js)
        ({ sx, sy, behind } = screenDirection(v.x, v.y, v.z, cam.projectionMatrix.elements));
        if (!behind) v.applyMatrix4(cam.projectionMatrix);
        onScreen = !behind && Math.abs(sx) <= 0.94 && Math.abs(sy) <= 0.9;
        if (onScreen && H) {
          // The canvas place label is drawn over the world at this anchor.
          // Place the locator just above it, using the same CSS-pixel gap at any distance.
          v.y += 2 * 28 / H;
          loc.position.copy(v).unproject(cam);
          sy = -v.y;
          onScreen = Math.abs(sy) <= 0.9;
        }
        // constant angular size: LOC_PX tall on a screen H px high (800 when there is no window, e.g. tests)
        camPos.setFromMatrixPosition(cam.matrixWorld);
        const dist = camPos.distanceTo(loc.position);
        const fov = ((cam.fov || 60) * Math.PI) / 180;
        loc.scale.setScalar((LOC_PX * 2 * dist * Math.tan(fov / 2)) / (H || 800));
      }
      if (dom && onScreen && W && H && (coverT -= dt) <= 0) { coverT = 0.25; covered = coveredAt(((sx + 1) / 2) * W, ((sy + 1) / 2) * H); }
      if (!onScreen) covered = false;
      loc.visible = !overlay && onScreen && !covered && d >= LOC_NEAR;
      loc.rotation.y = t * 0.9;
      if (!dom) return;

      // minimap dot: the projection of src/ui/minimap.js (heading-up or north-up; 220 m radius, 330 m on the bike)
      if (dot) {
        if (!mm || !S || overlay) dot.hidden = true;
        else {
          radius += ((player.mode === 'bike' ? 330 : 220) - radius) * Math.min(1, dt * 2.5);
          const headingUp = !mmRot || mmRot.getAttribute('aria-pressed') !== 'false';
          const theta = headingUp ? -Math.PI / 2 + (player.heading || 0) : 0;
          const sc = S / (2 * radius), dx = (cur.x - player.x) * sc, dz = (cur.z - player.z) * sc;
          let px = dx * Math.cos(theta) - dz * Math.sin(theta), py = dx * Math.sin(theta) + dz * Math.cos(theta);
          const lim = S / 2 - 8, l = Math.hypot(px, py), far = l > lim;
          if (far) { px *= lim / l; py *= lim / l; }
          dot.classList.toggle('is-far', far);
          dot.style.transform = `translate(${(S / 2 + px).toFixed(1)}px, ${(S / 2 + py).toFixed(1)}px)`;
          dot.hidden = false;
        }
      }

      // edge arrow: while the place is off screen, behind the camera, or on screen but under our UI (the locator's stand-in)
      if (arrow) {
        if (overlay || !cam || !W || !H) { arrow.hidden = true; return; }
        if (onScreen && (!covered || d < LOC_NEAR)) { arrow.hidden = true; return; }
        // the ray from the screen's centre toward the place, stopped at the edge; then moved sideways or inward until
        // the arrow is clear of every control and pill (locator.js placeArrow: at most four hit tests, as on main).
        // Keep the bearing live, but reuse the obstruction check while the edge point is steady.
        const e = edgePoint(sx, sy, behind, W, H);
        if (arrow.hidden || !spot0 || now - edgeCheckedAt >= 250 || !(Math.hypot(e.x - edgeX, e.y - edgeY) < 12)) {
          edgeX = e.x; edgeY = e.y; edgeCheckedAt = now;
          const p = placeArrow(e.x, e.y, e.ux, e.uy, hitAt, keep, { W, H });
          spot0 = { dx: p.x - e.x, dy: p.y - e.y };
        }
        const at = clampSpot(e.x + spot0.dx, e.y + spot0.dy, W, H); // a reused offset never carries it past the margin
        arrow.style.transform = arrowTransform(at.x, at.y, e.angle);
        arrow.hidden = false;
      }
    },
    hide: hideAll,
    stats: () => ({ visible: group.visible, locator: group.visible && loc.visible,
      drawCalls: group.visible ? (ring.visible ? 3 : 2) + (loc.visible ? 2 : 0) : 0 }),
    dispose() {
      engine.scene.remove(group);
      for (const m of [beam, ring, gem]) { m.geometry.dispose(); m.material.dispose(); }
      locGeo.dispose(); halo.material.dispose(); core.material.dispose();
      dot?.remove(); arrow?.remove();
    },
  };
}
