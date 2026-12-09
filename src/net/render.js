// Remote players: full avatars for the nearest few, one instanced marker mesh for the rest. Names and bubbles are drawn
// by overlay.js (passed in; it also runs offline). Owner: C1. Contract: docs/PROTOCOL.md "Client net API".
import { createAvatar, DEFAULT_LOOK } from '../avatar/index.js';
import { MODE_NAMES, FLAG_GROUNDED, FLAG_EMOTING, BROOM_TYPE } from '../../shared/protocol.js';
import { sampleAt, wrapPi, INTERP_DELAY_MS, SNAP_DISTANCE } from './interp.js';

const NEAR_BY_QUALITY = { high: 16, medium: 12, low: 10 }; // triangle budget (1.5 M on high with 50 remotes)
const MAX_MARKERS = 512;
const STALE_MS = 6000;          // no snapshot entry for this long: hide (the server's leave message removes the record)
const DROP_MS = 25000;          // no data at all for this long: forget the record
const AVATAR_HEIGHT = 1.75;
const POOL_MAX = 4;
const SELECT_EVERY = 0.25;      // seconds between re-selecting the nearest set

// every field validLook returns: an outfit or look change must re-dress the remote avatar immediately
export const lookKey = (l) => (l ? `${l.skin}|${l.hair}|${l.hairStyle}|${l.top}|${l.bottom}|${l.shoes}|${l.hat}|${l.style}|${l.cls}|${l.colorway}|${l.banner}|${l.saddle ?? -1}|${l.trim ?? 0}|${l.body ?? ''}|${l.outfit ?? ''}|${Array.isArray(l.acc) ? l.acc.join(',') : ''}` : ''); // WARDROBE: acc = worn accessories

export function createRemotes(ctx, link, overlay) {
  const THREE = ctx.THREE;
  const group = new THREE.Group();
  group.name = 'net-remotes';
  ctx.scene.add(group);

  let nearMax = NEAR_BY_QUALITY[ctx.quality] || 12;
  const onQuality = (e) => { nearMax = NEAR_BY_QUALITY[e?.detail?.quality ?? ctx.quality] || 12; selectT = 1; };
  ctx.events?.addEventListener('quality', onQuality);

  // ---------- markers: one InstancedMesh, one draw call ----------
  const mGeo = new THREE.CapsuleGeometry(0.3, 1.15, 2, 6);
  mGeo.translate(0, AVATAR_HEIGHT / 2, 0);
  const mMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  const markers = new THREE.InstancedMesh(mGeo, mMat, MAX_MARKERS);
  markers.name = 'net-markers';
  markers.count = 0; markers.visible = false; markers.frustumCulled = false; markers.castShadow = false; markers.receiveShadow = false;
  markers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  markers.setColorAt(0, new THREE.Color(0xffffff)); // allocates instanceColor
  group.add(markers);
  const markerOwner = new Int32Array(MAX_MARKERS).fill(-1);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();
  const Y = new THREE.Vector3(0, 1, 0);
  const _qFlyTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.05);

  // ---------- avatars ----------
  const active = new Map();   // id -> { avatar, key, t }
  const pool = [];            // idle avatars (setLook on reuse)
  function acquire(p) {
    const look = p.look || DEFAULT_LOOK;
    let avatar = pool.pop();
    if (avatar) avatar.setLook(look); else avatar = createAvatar(ctx, look);
    avatar.object.userData.remoteId = p.id;
    avatar.object.visible = true;
    group.add(avatar.object);
    const a = { avatar, key: lookKey(look), ref: p.look, t: (p.id % 97) * 0.37 };
    active.set(p.id, a);
    return a;
  }
  function release(id) {
    const a = active.get(id);
    if (!a) return;
    active.delete(id);
    delete a.avatar.object.userData.remoteId;
    group.remove(a.avatar.object);
    if (pool.length < POOL_MAX) { a.avatar.object.visible = false; pool.push(a.avatar); }
    else a.avatar.dispose?.();
  }

  // ---------- per-frame ----------
  // scratch reused every frame (no per-frame closures, arrays, sets or option objects)
  const tmp = {};
  const vis = [];         // visible (non-stale) players, rebuilt every frame
  const ranked = [];
  const drop = [];
  let selectT = 1;
  const fullSet = new Set();
  const nameOrder = [];   // players with avatars sorted by distance (for names)
  // Track relayed broom riders (`{ t: 'broom', id, on }`) so sky-flyer avatar priority never triggers on running jumps
  // and stays stable while a flyer slows to land.
  const broomSet = new Set();
  const linkOffs = [];
  if (typeof link?.on === 'function') {
    linkOffs.push(link.on('message', (m) => {
      if (!m || m.t !== BROOM_TYPE || !Number.isInteger(m.id) || typeof m.on !== 'boolean') return;
      if (m.on) broomSet.add(m.id); else broomSet.delete(m.id);
    }));
    linkOffs.push(link.on('leave', (p) => { if (p && Number.isInteger(p.id)) broomSet.delete(p.id); }));
    linkOffs.push(link.on('state', (st) => { if (st !== 'online' && st !== 'connecting') broomSet.clear(); }));
  }

  const FLY_FULL_R2 = 145 * 145;
  // Airborne broom riders silhouetted against the sky get priority for full broom avatars (still strictly capped by nearMax)
  const rankKey = (p) => p.dist2 * (active.has(p.id) ? 0.6 : 1) * (broomSet.has(p.id) && p.dist2 <= FLY_FULL_R2 ? 0.06 : 1);
  const byRank = (a, b) => rankKey(a) - rankKey(b);
  const byDist2 = (a, b) => a.dist2 - b.dist2;
  const animIn = { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, turnRate: 0, t: 0, emote: null, emoteT: 0 };
  const v3 = new THREE.Vector3();
  const stats = { avatars: 0, markers: 0, visible: 0 };
  const EMPTY_NAMES = [];
  let hidden = false;

  function setHidden(v) {
    const next = !!v;
    if (next === hidden) return;
    hidden = next;
    group.visible = !hidden;
    if (hidden) {
      markers.count = 0;
      markers.visible = false;
    } else {
      selectT = SELECT_EVERY; // re-select nearest remotes immediately when preview ends
    }
  }

  function update(dt, camera) {
    const nowMs = performance.now();
    const rt = link.clock.now(nowMs) - INTERP_DELAY_MS;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    vis.length = 0;

    for (const p of link.players.values()) {
      const idle = nowMs - p.lastSeen;
      if (!p.hasPos) { if (idle > DROP_MS) { link.players.delete(p.id); link.emit('leave', p); } continue; }
      if (idle > DROP_MS) { link.players.delete(p.id); link.emit('leave', p); release(p.id); continue; }
      const s = sampleAt(p.buf, rt, tmp);
      if (!s) continue;
      if (!p.dispInit) { p.dispInit = true; p.x = s.x; p.y = s.y; p.z = s.z; p.heading = s.h; p.speed = s.sp; }
      else {
        const dx = s.x - p.x, dz = s.z - p.z;
        if (Math.hypot(dx, dz) > SNAP_DISTANCE || Math.abs(s.y - p.y) > SNAP_DISTANCE) { p.x = s.x; p.y = s.y; p.z = s.z; p.heading = s.h; p.turnRate = 0; }
        else {
          const kp = s.far ? 1 - Math.exp(-6 * dt) : 1 - Math.exp(-40 * dt);
          p.x += dx * kp; p.z += dz * kp; p.y += (s.y - p.y) * kp;
          const dh = wrapPi(s.h - p.heading) * (s.far ? 1 - Math.exp(-6 * dt) : 1 - Math.exp(-25 * dt));
          p.heading += dh;
          p.turnRate += ((dt > 0 ? dh / dt : 0) - p.turnRate) * (1 - Math.exp(-8 * dt));
        }
        p.speed += (s.sp - p.speed) * (1 - Math.exp(-12 * dt));
      }
      p.vy += (s.vy - p.vy) * (1 - Math.exp(-10 * dt));
      p.far = s.far;
      p.mode = MODE_NAMES[s.st & 3] || 'walk';
      p.grounded = !!(s.st & FLAG_GROUNDED);
      p.emoting = !!(s.st & FLAG_EMOTING);
      p.running = p.mode === 'run';
      if (p.emote) { // the sender's state flag keeps an emote alive; moving away from it ends it
        p.emoteT += dt;
        if (p.emoteGrace > 0) p.emoteGrace -= dt;
        else if (!p.emoting) p.emote = null;
        if (p.emoteT > 30 || (p.speed > 1.2 && p.emote !== 'dance' && p.emoteGrace <= 0)) p.emote = null;
      }
      if (idle > STALE_MS) { release(p.id); continue; }
      const ddx = p.x - cx, ddz = p.z - cz;
      p.dist2 = ddx * ddx + ddz * ddz + (p.y - cy) * (p.y - cy) * 0.1;
      vis.push(p);
    }
    stats.visible = vis.length;

    drop.length = 0; for (const id of active.keys()) if (!link.players.has(id)) drop.push(id); // removed by leave / reconnect
    for (let i = 0; i < drop.length; i++) release(drop[i]);

    // Creator / Customize preview framing: hide remote players, markers, attached brooms and remote nameplates/bubbles
    // locally while keeping interpolation and server presence live so other clients still see the local player normally.
    if (hidden) {
      group.visible = false;
      markers.count = 0;
      markers.visible = false;
      stats.avatars = 0;
      stats.markers = 0;
      overlay?.draw(camera, nowMs, EMPTY_NAMES);
      return;
    }
    group.visible = true;

    // choose the nearest set a few times per second (with hysteresis so the border does not flicker)
    selectT += dt;
    if (selectT >= SELECT_EVERY) {
      selectT = 0;
      ranked.length = 0; for (let i = 0; i < vis.length; i++) ranked.push(vis[i]);
      ranked.sort(byRank);
      fullSet.clear();
      for (let i = 0; i < ranked.length && i < nearMax; i++) fullSet.add(ranked[i].id);
      drop.length = 0; for (const id of active.keys()) if (!fullSet.has(id)) drop.push(id);
      for (let i = 0; i < drop.length; i++) release(drop[i]);
      for (let i = 0; i < ranked.length; i++) { const p = ranked[i]; if (fullSet.has(p.id) && !active.has(p.id)) acquire(p); }
      ranked.length = 0;
    }

    // avatars
    const cam = camera;
    cam.getWorldDirection(v3); const fx = v3.x, fz = v3.z;
    nameOrder.length = 0;
    for (const [id, a] of active) {
      const p = link.players.get(id);
      if (!p) continue;
      if (p.look && p.look !== a.ref) { // a join / look message replaces the object; the key skips no-op re-dresses
        a.ref = p.look;
        const k = lookKey(p.look);
        if (k !== a.key) { a.avatar.setLook(p.look); a.key = k; }
      }
      const o = a.avatar.object;
      o.position.set(p.x, p.y, p.z);
      o.rotation.y = p.heading - Math.PI / 2;
      const behind = (p.x - cx) * fx + (p.z - cz) * fz < 0 && p.dist2 > 400;
      a.t += dt;
      if (!behind) {
        animIn.speed = p.speed; animIn.vy = p.vy; animIn.grounded = p.grounded; animIn.mode = 'walk'; // an old client's bike or horse is drawn walking: nobody is seen on one
        const syncT = p.emote === 'dance' && typeof link._dancePhaseFor === 'function' ? link._dancePhaseFor(p) : null;
        animIn.running = p.running; animIn.turnRate = p.turnRate; animIn.t = a.t; animIn.emote = p.emote; animIn.emoteT = syncT != null ? syncT : p.emoteT;
        a.avatar.update(dt, animIn);
      }
      nameOrder.push(p);
    }
    nameOrder.sort(byDist2);

    // markers for everyone else (distant flyers tilt forward along heading instead of floating upright)
    let n = 0;
    for (let i = 0; i < vis.length; i++) {
      const p = vis[i];
      if (fullSet.has(p.id) || n >= MAX_MARKERS) continue;
      _p.set(p.x, p.y, p.z);
      _q.setFromAxisAngle(Y, p.heading - Math.PI / 2);
      // Tilt distant broom riders forward (> 8.5 m/s exceeds max ground run speed 7.2 m/s, so jumpers stay upright)
      if (broomSet.has(p.id) || (!p.grounded && p.speed > 8.5)) _q.multiply(_qFlyTilt);
      _m.compose(_p, _q, _s);
      markers.setMatrixAt(n, _m);
      if (markerOwner[n] !== p.id) {
        markerOwner[n] = p.id;
        _c.setHex(p.look ? p.look.top : 0x8899aa);
        markers.setColorAt(n, _c);
        markers.instanceColor.needsUpdate = true;
      }
      n++;
    }
    markers.count = n; markers.visible = n > 0;
    if (n) markers.instanceMatrix.needsUpdate = true;
    stats.avatars = active.size; stats.markers = n;

    overlay?.draw(camera, nowMs, nameOrder);
  }

  function dispose() {
    ctx.events?.removeEventListener('quality', onQuality);
    for (const off of linkOffs) { try { off?.(); } catch { /* ignore */ } }
    linkOffs.length = 0;
    broomSet.clear();
    for (const id of [...active.keys()]) release(id);
    for (const a of pool) a.dispose?.();
    pool.length = 0;
    group.remove(markers); ctx.scene.remove(group);
    mGeo.dispose(); mMat.dispose(); markers.dispose?.();
  }

  const debug = () => [...active].map(([id, a]) => ({ id, key: a.key })); // tooling: which look each full avatar wears
  return { update, dispose, stats, debug, setHidden, get hidden() { return hidden; }, get nearMax() { return nearMax; }, group };
}
