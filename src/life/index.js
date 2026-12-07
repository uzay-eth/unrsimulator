// Campus wildlife (night/life): waterfowl on Manzanita Lake, squirrels under the big trees, small birds on roofs and
// lamps, a few large birds circling by day, bats at the lamps by night. Scenery only: no colliders, nothing to
// feed, catch, ride or hurt, client only, no server code, nothing stored.
//
// Loaded lazily by src/main.js when the switch is on (src/life/switch.js). It reads the engine and never writes to
// it, with one exception stated here: while it runs it hides the three older wildlife layers of src/npc
// ('npc:ducks', 'npc:geese', 'npc:squirrels', loop-walking birds that do not react to anyone) so the lake does not
// show two kinds of duck. dispose() shows them again. No file outside src/life is touched for that.
import { roofModel } from '../world/buildings.js';
import { patchCharacterNightMaterial } from '../avatar/nightMat.js';
import { analyzeFootprint, polygonCentroid, ensureCCW } from '../landmarks/lib.js';
import { buildWaterField } from './field.js';
import { createFowl, groupWish } from './fowl.js';
import { createSquirrels } from './squirrels.js';
import { createBirds } from './birds.js';
import { buildFowl, buildSquirrel, buildBird, buildWake, lifeColors } from './geo.js';
import { makeLayer, lifeTime } from './render.js';
import { strSeed, h01 } from './rng.js';
import { weatherOf, pinnedClock } from './cond.js';
import { takeOverOlderWildlife } from './npclayers.js';

const LAKE_ID = 'r3750573', QUAD_ID = 'w354410223';
const HOUSE = new Set(['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'duplex', 'garage', 'garages', 'shed', 'carport', 'roof', 'hut', 'kiosk', 'service', 'storage_tank', 'static_caravan', 'parking']);
const DRAW_R = { fowl: 190, squirrel: 120, bird: 280 };

function ringArea(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return Math.abs(s) / 2; }
export function startLife(engine, params = new URLSearchParams()) {
  const ctx = engine.ctx, scene = ctx.scene, world = ctx.world, heightAt = ctx.heightAt;
  const solid = (x, z) => !!ctx.collision?.solidAt(x, heightAt(x, z) + 0.3, z);
  const finds = () => ctx.net?.hunt?.finds?.values?.() || null; // the pickups the server has shown this player
  const trees = engine.trees?.positions || null;
  let quality = ctx.quality || 'high';

  // ---- the lake ----
  let fowl = null, lakeField = null, waterY = 0;
  const lake = world.areas.find((a) => a.id === LAKE_ID) || world.areas.find((a) => a.kind === 'water' && /manzanita lake/i.test(a.name || ''));
  if (lake?.ring?.length >= 3) {
    lakeField = buildWaterField(lake.ring, lake.holes || [], 10, 1);
    waterY = lake._level; // set by the engine's createWater
    if (!Number.isFinite(waterY)) {
      const hs = [], [x0, z0, x1, z1] = lakeField.bb;
      for (let x = x0; x <= x1; x += 6) for (let z = z0; z <= z1; z += 6) if (lakeField.dist(x, z) > 0) hs.push(heightAt(x, z));
      hs.sort((a, b) => a - b);
      waterY = (hs[Math.floor(hs.length * 0.3)] ?? heightAt(lakeField.centre.x, lakeField.centre.z)) + 0.15;
    }
    // the two aerating fountains, where src/landmarks/manzanita-lake.js puts them: keep the birds out of the spray
    const fountains = [];
    try {
      const outer = ensureCCW(lake.ring), frame = analyzeFootprint(outer, [0, 1]), [cx, cz] = polygonCentroid(outer);
      for (const [fx, fz] of [[cx + frame.rx * 4 + frame.fx * (frame.hd * 0.34), cz + frame.rz * 4 + frame.fz * (frame.hd * 0.34)], [cx - frame.rx * 3 - frame.fx * (frame.hd * 0.12), cz - frame.rz * 3 - frame.fz * (frame.hd * 0.12)], [cx, cz]]) {
        if (fountains.length >= 2) break;
        if (lakeField.dist(fx, fz) > 0) fountains.push({ x: fx, z: fz, r: 4.4 });
      }
    } catch { /* no fountains known: nothing to avoid */ }
    const treeNear = trees ? (x, z, r) => { for (let i = 0; i < trees.X.length; i++) if (Math.abs(trees.X[i] - x) < r && Math.abs(trees.Z[i] - z) < r && trees.T[i] !== 2) return true; return false; } : null;
    fowl = createFowl({ field: lakeField, waterY, heightAt, solid, fountains, finds, treeNear }, { quality });
  }

  // ---- squirrels ----
  const quad = world.areas.find((a) => a.id === QUAD_ID) || world.areas.find((a) => /^the quad$/i.test(a.name || ''));
  const squirrels = trees ? createSquirrels({ trees, heightAt, solid, waterAt: ctx.waterAt, quad: quad?.ring || null, campus: world.meta.campus || null, finds }, { quality }) : null;

  // ---- birds: roof edges of ordinary buildings (hand-made landmarks have their own roofs: left alone), lamp heads ----
  const replaced = new Set((engine.landmarks || []).flatMap((l) => l.ids || []));
  const buildings = [];
  for (const b of world.buildings) {
    const wallH = b.eave - b.base;
    if (replaced.has(b.id) || !(wallH >= 3.5) || wallH > 45 || !b.fp || b.fp.length < 3) continue;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of b.fp) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    let perch;
    buildings.push({
      seed: strSeed(b.id), fp: b.fp, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2,
      // flat roofs of larger buildings have a parapet (0.55 to 1.05 m, src/world/buildings.js): sit on it, give or take 0.25 m
      get perchY() {
        if (perch === undefined) {
          let flat = false;
          try { flat = roofModel(b).regions == null; } catch { /* treat as pitched */ }
          perch = b.eave + (flat && !HOUSE.has(b.kind) && wallH >= 4.2 && ringArea(b.fp) >= 110 ? 0.75 : 0.03);
        }
        return perch;
      },
    });
  }
  let lamps = [], lampSig = 0, lampMesh = null, lampTop = 4.39, lampLookAt = 0;
  function readLamps() { // the lamp posts the world module is drawing right now (those near the camera)
    // classic posts carry an octahedron head whose top is 4.39 m up; the Realm skin's lantern cap tops out at 4.05 m
    if (!lampMesh || !lampMesh.parent) { // look the mesh up once, and again only if it went away (every 5 s at most)
      const real = performance.now();
      if (real - lampLookAt < 5000 && lampLookAt > 0) { lamps = []; lampSig = 0; return; }
      lampLookAt = real;
      lampMesh = scene.getObjectByName('lamp-posts'); lampTop = 4.39;
      if (!lampMesh) { lampMesh = scene.getObjectByName('realm-lamp-posts'); lampTop = 4.05; }
    }
    const m = lampMesh, top = lampTop;
    if (!m?.isInstancedMesh) { lampMesh = null; lamps = []; lampSig = 0; return; }
    const a = m.instanceMatrix.array, n = m.count;
    const sig = n * 7919 + Math.round((a[12] || 0) * 10) + Math.round((a[(Math.max(1, n) - 1) * 16 + 14] || 0) * 10);
    if (sig === lampSig) return;
    lampSig = sig; lamps = [];
    for (let i = 0; i < n; i++) { const o = i * 16; lamps.push({ x: a[o + 12] + a[o] * 0.85, y: a[o + 13] + top, z: a[o + 14] + a[o + 2] * 0.85 }); }
  }
  const birds = createBirds({ buildings, lamps: () => lamps, lampSig: () => lampSig, heightAt }, { quality });

  // ---- drawing ----
  const C = lifeColors(ctx.palette);
  const L = {
    duck: fowl && makeLayer(scene, 'duck', buildFowl(C, false), 40, patchCharacterNightMaterial),
    goose: fowl && makeLayer(scene, 'goose', buildFowl(C, true), 16, patchCharacterNightMaterial),
    squirrel: squirrels && makeLayer(scene, 'squirrel', buildSquirrel(C), 20, patchCharacterNightMaterial),
    bird: makeLayer(scene, 'bird', buildBird(), 96, patchCharacterNightMaterial),
    wake: fowl && makeLayer(scene, 'wake', buildWake(C), 56, null),
  };
  const layers = Object.values(L).filter(Boolean);

  // the older loop-walking wildlife of src/npc steps aside while this runs (see the note at the top)
  const older = takeOverOlderWildlife(scene, { waterfowl: !!fowl, squirrels: !!squirrels });

  const onQuality = (e) => {
    quality = e?.detail?.quality || ctx.quality || quality;
    fowl?.setQuality(quality); squirrels?.setQuality(quality); birds.setQuality(quality);
  };
  ctx.events?.addEventListener?.('quality', onQuality);
  // the clock was moved (time slider): forget timers kept in clock seconds and take up the new clock's positions
  const onClock = () => { fowl?.reset(); squirrels?.reset(); birds.reset(); lakeOn = false; };
  ctx.events?.addEventListener?.('timeoverride', onClock);

  // ---- clock, conditions, people ----
  const manual = params.has('shot'); // screenshots: time only moves when the tool calls tick()
  const pin = pinnedClock(params);
  let vnow = pin ?? ctx.renoNow().getTime() / 1000;
  const clockOffset = pin != null ? vnow - ctx.renoNow().getTime() / 1000 : 0;
  const cond = { night: 0, rain: false, storm: false };
  let condAt = -1e9, lampAt = -1e9, lakeOn = false, disposed = false, failed = false;
  const threats = [], extra = [];
  const focus = { x: 0, z: 0 };
  const stats = { ducks: 0, geese: 0, squirrels: 0, birds: 0, drawCalls: 0, triangles: 0, quality };

  function gatherThreats() {
    threats.length = 0;
    const p = engine.player;
    if (p) {
      const sp = p.speed || 0, h = p.heading || 0;
      threats.push({ x: p.x, z: p.z, vx: Math.cos(h) * sp, vz: -Math.sin(h) * sp, speed: sp, ride: p.mode === 'bike' || p.mode === 'horse' });
    }
    const others = ctx.net?.players;
    if (others?.size) for (const q of others.values()) {
      // only people who are really there: a remote without a position yet sits at (0, 0), and one not heard from for
      // 6 s is no longer drawn (src/net/render.js) though it stays in the list for a while
      if (!q.hasPos || (q.lastSeen && performance.now() - q.lastSeen > 6000)) continue;
      if (!Number.isFinite(q.x) || Math.abs(q.x - focus.x) > 220 || Math.abs(q.z - focus.z) > 220) continue;
      const sp = q.speed || 0, h = q.heading || 0;
      threats.push({ x: q.x, z: q.z, vx: Math.cos(h) * sp, vz: -Math.sin(h) * sp, speed: sp, ride: q.mode === 'bike' || q.mode === 'horse' });
    }
    for (const t of extra) threats.push(t);
  }

  function tick(dt) {
    if (disposed || failed) return;
    try {
      const real = performance.now() / 1000;
      if (manual) vnow += dt; else vnow = ctx.renoNow().getTime() / 1000 + clockOffset;
      const now = vnow;
      lifeTime.value = now % 3600;
      if (manual || real - condAt > 1) {
        condAt = real;
        Object.assign(cond, weatherOf(ctx.getAtmosphere?.()?.weather?.code));
      }
      cond.night = ctx.nightFactor?.() || 0;
      if (manual || real - lampAt > 0.5) { lampAt = real; readLamps(); }
      const cam = ctx.camera.position;
      focus.x = cam.x; focus.z = cam.z;
      gatherThreats();
      for (const l of layers) l.begin();
      // waterfowl: only while the lake is anywhere near
      if (fowl) {
        const near = Math.hypot(cam.x - lakeField.centre.x, cam.z - lakeField.centre.z) < lakeField.radius + DRAW_R.fowl;
        if (near && !lakeOn) fowl.reset();
        lakeOn = near;
        if (near) {
          fowl.update(dt, now, threats, cond);
          for (const m of fowl.active) {
            const goose = m.kind === 'goose';
            (goose ? L.goose : L.duck).put(m.x, m.y, m.z, m.scale, m.heading, m.swim ? -m.dip * 0.5 : 0, 0, m.sleep, m.phase, m.amp, m.flap, m.dip,
              goose ? C.gooseBody : m.variant === 0 ? C.drakeBody : C.henBody, goose ? C.gooseNeck : m.variant === 0 ? C.drakeHead : C.henHead);
            if (m.wake > 0.05) L.wake.put(m.x, waterY + 0.03, m.z, m.wake * (goose ? 1.5 : 1.15), m.heading, 0, 0, 0, 0, 0, 0, 0, C.white, null);
          }
        }
      }
      if (squirrels) {
        squirrels.update(dt, now, focus, threats, cond);
        for (const s of squirrels.active) {
          if (s.vis < 0.03 || Math.abs(s.x - cam.x) > DRAW_R.squirrel || Math.abs(s.z - cam.z) > DRAW_R.squirrel) continue;
          L.squirrel.put(s.x, s.y + s.hop, s.z, s.scale * s.vis, s.heading, s.pitch, 0, s.pose, s.phase, s.amp, s.flick, s.dig, s.variant ? C.squirrelFox : C.squirrelGrey, null);
        }
      }
      for (const b of birds.update(dt, now, focus, threats, cond)) {
        if (b.variant !== 1 && (Math.abs(b.x - cam.x) > DRAW_R.bird || Math.abs(b.z - cam.z) > DRAW_R.bird)) continue;
        L.bird.put(b.x, b.y, b.z, b.scale * b.vis, b.heading, b.pitch, b.roll, b.pose, b.phase, b.amp, 0, 0,
          b.variant === 1 ? C.soarer : b.variant === 2 ? C.bat : h01(b.seed, 40) < 0.35 ? C.birdPale : C.bird, null);
      }
      stats.ducks = L.duck ? L.duck.end() : 0; stats.geese = L.goose ? L.goose.end() : 0;
      stats.squirrels = L.squirrel ? L.squirrel.end() : 0; stats.birds = L.bird.end(); stats.wakes = L.wake ? L.wake.end() : 0;
      stats.drawCalls = 0; stats.triangles = 0; stats.quality = quality;
      for (const l of layers) if (l.count) { stats.drawCalls++; stats.triangles += l.count * l.tris; }
    } catch (e) {
      failed = true;
      console.error('[life] stopped', e);
      dispose();
    }
  }

  let last = performance.now(), raf = 0;
  function loop(t) {
    if (disposed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
    if (t - last > 2000) { fowl?.reset(); squirrels?.reset(); } // back from a hidden tab: take up the clock's positions
    last = t;
    if (document.visibilityState === 'hidden') return;
    tick(dt);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    ctx.events?.removeEventListener?.('quality', onQuality);
    ctx.events?.removeEventListener?.('timeoverride', onClock);
    for (const l of layers) l.dispose();
    older.release();
    if (typeof window !== 'undefined' && window.__life === api) window.__life = null;
  }

  const api = {
    tick, dispose, stats: () => ({ ...stats, hiddenNpcLayers: older.count, lamps: lamps.length }),
    fowl, squirrels, birds, cond, lake: lakeField,
    // screenshot and test tooling: pretend people, e.g. { x, z, vx, vz, speed, ride }
    debug: {
      threats: extra, focus, wish: groupWish, get now() { return vnow; },
      setNow(t) { vnow = t; fowl?.reset(); squirrels?.reset(); birds.reset(); lakeOn = false; },
      // cost measurement: draw the same frame as if the switch were off (animals hidden, the older npc layers back)
      hide(v) { for (const l of layers) l.mesh.visible = !v && l.count > 0; older.show(v); },
    },
  };
  if (typeof window !== 'undefined') window.__life = api;
  if (manual) tick(0); else raf = requestAnimationFrame((t) => { last = t; loop(t); });
  return api;
}
