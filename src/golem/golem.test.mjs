// Unit tests for Giant Snow Golem client: wire state, off-switch safety, 3D budgets,
// animations, HUD rendering/hiding, minimap marker, and controller shockwave knockback/chill.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  GOLEM_BODY_RADIUS, GOLEM_CLIENT_HIT_RADIUS, GOLEM_HEIGHT, GOLEM_LABEL_HIDE_RADIUS, GOLEM_MIN_DAMAGE,
  GOLEM_MSG, GOLEM_SPOT_LOCAL, GOLEM_TARGET_DY, GOLEM_WAVE_PUSH_SPEED, GOLEM_WAVE_RADIUS, GOLEM_WAVE_SLIDE_S,
  GOLEM_WAVE_SLOW_FACTOR,
} from '../../shared/golem.js';
import { BUSKER_DANCE_LEAVE_M, BUSKER_MUSIC_RADIUS_M, quadFunSpots } from '../../shared/quadfun.js';
import { createGolemClient } from './client.js';
import { buildGolemArmGeometry, buildGolemBodyGeometry, createGolemModel } from './model.js';
import { createGolemHud, formatRewardLine } from './hud.js';
import { installGolem, chillPopAnchor, OWN_TAG_HEAD_M, OWN_TAG_PX, CHILL_POP_HALF_PX } from './install.js';
import { Controller } from '../player/controller.js';
import { drawMinimapGolem } from '../ui/mapdraw.js';
import { labelBlockedByFocus } from '../world/labels.js';
import { occludedByEventFocus } from '../mmo/guide/marker.js';

function makeFakeNet() {
  const listeners = new Map();
  const sent = [];
  return {
    sent,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    emit(ev, payload) {
      for (const fn of [...(listeners.get(ev) || [])]) fn(payload);
    },
    sendExt(obj) {
      sent.push(obj);
      return true;
    },
  };
}

function makeFakeDoc() {
  const makeEl = (tag) => {
    const cls = new Set();
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      hidden: false,
      textContent: '',
      dataset: {},
      style: {},
      parentNode: null,
      children,
      classList: {
        add: (...a) => a.forEach((c) => cls.add(c)),
        remove: (...a) => a.forEach((c) => cls.delete(c)),
        contains: (c) => cls.has(c),
        toggle: (c, v) => (v === undefined ? (cls.has(c) ? (cls.delete(c), false) : (cls.add(c), true)) : (v ? cls.add(c) : cls.delete(c), !!v)),
      },
      set className(s) { cls.clear(); for (const c of String(s || '').split(/\s+/).filter(Boolean)) cls.add(c); },
      get className() { return [...cls].join(' '); },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      append(...nodes) {
        for (const n of nodes) {
          if (!n) continue;
          n.parentNode = el;
          children.push(n);
        }
      },
      remove() {
        if (!el.parentNode) return;
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
        el.parentNode = null;
      },
    };
    return el;
  };
  const body = makeEl('body');
  const hud = makeEl('div');
  hud.className = 'ui-hud';
  body.append(hud);
  let openWin = null;
  let openMap = null;
  return {
    body,
    hud,
    setOpenWin(w) { openWin = w; },
    setOpenMap(m) { openMap = m; },
    createElement: makeEl,
    querySelector(sel) {
      if (sel === '.ui-hud') return hud;
      if (sel.includes('.mmo-win:not([hidden])') && openWin) return openWin;
      if (sel.includes('.fullmap:not([hidden])') && openMap) return openMap;
      return null;
    },
    getElementById() { return null; },
  };
}

test('golem client: zero outbound frames until golem_cfg { on: true }, then handles full lifecycle', () => {
  const net = makeFakeNet();
  let t = 1_700_000_000_000;
  const client = createGolemClient(net, { now: () => t });

  // Off-switch safety: nothing sent before cfg { on: true }
  assert.equal(client.sendHello(), false);
  assert.equal(client.sendHit({ s: 1, p: [137, 20, 495], f: 0.4 }), false);
  assert.equal(net.sent.length, 0);

  // Server sends cfg { on: false } -> still zero frames
  net.emit('message', { t: GOLEM_MSG.cfg, on: false, v: 1 });
  assert.equal(net.sent.length, 0);

  // Server enables golem -> sends golem_hello
  net.emit('message', { t: GOLEM_MSG.cfg, on: true, v: 1, spot: [137.43, 18.55, 495.51], schedule: [12, 18, 21] });
  assert.deepEqual(net.sent, [{ t: GOLEM_MSG.hello }]);

  // Warning -> Active -> Hit -> Wave -> Defeat -> Reward
  net.emit('message', {
    t: GOLEM_MSG.state, phase: 'warning', eventId: 'reno-2026-12-09-12',
    now: t + 500, landsAt: t + 600_500, pos: [137.43, 18.55, 495.51],
  });
  assert.equal(client.state.phase, 'warning');
  assert.equal(client.serverNow(), t + 500);

  net.emit('message', {
    t: GOLEM_MSG.state, phase: 'active', eventId: 'reno-2026-12-09-12',
    now: t + 600_500, endsAt: t + 1_080_500, hp: 740, maxHp: 740, players: 3, myDamage: 0, minDamage: 30,
  });
  assert.equal(client.state.phase, 'active');
  assert.equal(client.sendHit({ s: 7, p: [137.431, 21.123, 495.519], f: 0.4123 }), true);
  assert.deepEqual(net.sent.at(-1), { t: GOLEM_MSG.hit, s: 7, p: [137.43, 21.12, 495.52], f: 0.412 });

  let acked = null;
  client.on('hitAck', (a) => { acked = a; });
  net.emit('message', { t: GOLEM_MSG.hitAck, eventId: 'reno-2026-12-09-12', s: 7, ok: true, dmg: 15, crit: true, hp: 725, maxHp: 740, myDamage: 15 });
  assert.equal(acked.crit, true);
  assert.equal(client.state.hp, 725);
  assert.equal(client.state.myDamage, 15);

  let gotWave = null;
  client.on('wave', (w) => { gotWave = w; });
  net.emit('message', { t: GOLEM_MSG.wave, eventId: 'reno-2026-12-09-12', waveId: 1, phase: 'impact', at: t + 620_000, radius: 9.2 });
  assert.equal(gotWave.phase, 'impact');
  assert.equal(gotWave.waveId, 1);

  let gotReward = null;
  client.on('reward', (r) => { gotReward = r; });
  net.emit('message', { t: GOLEM_MSG.defeat, eventId: 'reno-2026-12-09-12', participants: 3, totalDamage: 740, top3: [{ rank: 1, name: 'Alice', damage: 300 }] });
  assert.equal(client.state.phase, 'defeated');
  assert.equal(client.state.defeat.top3[0].name, 'Alice');

  net.emit('message', { t: GOLEM_MSG.reward, eventId: 'reno-2026-12-09-12', damage: 40, xp: 40, silver: 0, chest: 1, cosmetic: 'wear.hat.frost-crown', bound: false, cappedWb: 10, pending: 1 });
  assert.equal(gotReward.cosmetic, 'wear.hat.frost-crown');
  assert.equal(gotReward.cappedWb, true);
  assert.equal(gotReward.pending, true);

  // Going offline resets cleanly
  net.emit('state', 'offline');
  assert.equal(client.cfg.on, false);
  assert.equal(client.state.phase, 'idle');
  client.dispose();
});

test('3D Giant Snow Golem respects <= 5 draw calls, 0 shadow casters, finite geometry, and animations', () => {
  const bodyGeo = buildGolemBodyGeometry();
  const armGeo = buildGolemArmGeometry(1);
  for (const [name, g] of [['body', bodyGeo], ['arm', armGeo]]) {
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const col = g.getAttribute('color');
    assert.ok(pos && nor && col, `${name}: attributes present`);
    assert.ok(pos.count > 60, `${name}: has vertices`);
    for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), `${name}: finite pos`);
    for (let i = 0; i < nor.array.length; i++) assert.ok(Number.isFinite(nor.array[i]), `${name}: finite normal`);
    for (let i = 0; i < col.array.length; i++) assert.ok(col.array[i] >= 0 && col.array[i] <= 1, `${name}: valid color`);
  }
  // Giant scale: 3.5-4.0x a 1.75 m player (6.125..7.00 m), broad shadow/ice base, articulated arms spanning wide
  const bodyH = bodyGeo.boundingBox.max.y - bodyGeo.boundingBox.min.y;
  const bodyR = Math.max(Math.abs(bodyGeo.boundingBox.max.x), Math.abs(bodyGeo.boundingBox.min.x));
  assert.ok(bodyH >= 1.75 * 3.5 && bodyH <= 1.75 * 4.05, `golem height ${bodyH.toFixed(2)} m is 3.5-4x player height`);
  assert.ok(bodyR >= 2.8, `scaled shadow/ice base radius ${bodyR.toFixed(2)} m >= 2.8 m`);
  const armSpanY = armGeo.boundingBox.max.y - armGeo.boundingBox.min.y;
  const armReachZ = armGeo.boundingBox.max.z - armGeo.boundingBox.min.z;
  assert.ok(armSpanY >= 2.8 && armReachZ >= 1.8, `articulated arm reads as arm (spanY=${armSpanY.toFixed(2)}, reachZ=${armReachZ.toFixed(2)})`);
  bodyGeo.dispose();
  armGeo.dispose();

  const scene = new THREE.Scene();
  const model = createGolemModel({ scene, heightAt: () => 18.55 });
  assert.ok(Math.abs(model.leftArm.position.x) >= 2.0 && Math.abs(model.rightArm.position.x) >= 2.0, 'arms mount proud of torso');
  const st = model.stats();
  assert.ok(st.drawCalls <= 5, `drawCalls ${st.drawCalls} <= 5`);
  assert.equal(st.shadowCasters, 0, 'zero shadow casters');
  assert.equal(model.group.visible, false, 'hidden while idle');

  // Landing -> Active -> Hit -> Shockwave telegraph -> Shockwave impact -> Defeat shatter
  model.setPhase('active', { pos: { x: 137.43, y: 18.55, z: 495.51 }, hpFrac: 1 });
  assert.equal(model.group.visible, true);
  for (let i = 0; i < 40; i++) model.update(0.033, new THREE.Color(0xffffff), 0);
  model.triggerHit([137.43, 21.5, 495.51], true);
  model.update(0.033, new THREE.Color(0x90a8d0), 0.8);
  model.triggerWave('telegraph', GOLEM_WAVE_RADIUS, 2.2);
  model.update(0.01, null, 0);
  assert.equal(model.waveRing.visible, true);
  assert.ok(model.waveRing.scale.x >= GOLEM_BODY_RADIUS + 0.6, `shockwave origin ${model.waveRing.scale.x.toFixed(2)} m starts outside scaled body`);
  model.triggerWave('impact', GOLEM_WAVE_RADIUS, 0.7);
  model.update(0.1, null, 0);
  assert.ok(model.particles.count > 0, 'shockwave spawns instanced shards');

  model.setPhase('defeated');
  for (let i = 0; i < 35; i++) model.update(0.033, null, 0);
  assert.equal(model.group.visible, true);
  model.dispose();
  assert.equal(scene.children.length, 0, 'dispose removes root from scene');
});

test('golem HUD renders warning, active HP bar, qualification badge, chill pill, reward toast, and hides behind modals', () => {
  const doc = makeFakeDoc();
  let t = 1_700_000_000_000;
  const hud = createGolemHud({ doc, hudRoot: doc.hud, isMobile: false, now: () => t });

  hud.render({ phase: 'warning', landsAt: t + 95_000 }, { serverNowMs: t });
  assert.equal(hud.el.hidden, false);
  assert.equal(doc.hud.classList.contains('golem-hud-active'), true);
  assert.equal(hud.el.dataset.phase, 'warning');

  hud.render({ phase: 'active', endsAt: t + 300_000, hp: 500, maxHp: 740, players: 4, myDamage: 40, minDamage: GOLEM_MIN_DAMAGE }, { serverNowMs: t });
  assert.equal(hud.el.dataset.phase, 'active');
  assert.match(hud.el.children[1].children[1].textContent, /500 \/ 740/);
  assert.match(hud.el.children[2].children[1].textContent, /Dmg 40 ✓/);

  hud.setChill(3500);
  hud.render({ phase: 'active', endsAt: t + 299_000, hp: 500, maxHp: 740, players: 4, myDamage: 40, minDamage: 30 }, { serverNowMs: t });
  assert.equal(hud.chillEl.hidden, false);

  // Open modal hides HUD bar and clears active shift class
  doc.setOpenWin({});
  hud.render({ phase: 'active', endsAt: t + 299_000, hp: 500, maxHp: 740, players: 4, myDamage: 40, minDamage: 30 }, { serverNowMs: t });
  assert.equal(hud.el.hidden, true);
  assert.equal(doc.hud.classList.contains('golem-hud-active'), false);
  doc.setOpenWin(null);

  // Open full map also hides HUD bar and blocks reward toast
  hud.showReward({ xp: 40, silver: 10, chest: 0, cosmetic: 'wear.hat.frost-crown', bound: false });
  doc.setOpenMap({});
  hud.render({ phase: 'active', endsAt: t + 299_000, hp: 500, maxHp: 740, players: 4, myDamage: 40, minDamage: 30 }, { serverNowMs: t });
  assert.equal(hud.el.hidden, true);
  assert.equal(hud.toastEl.classList.contains('is-blocked'), true);
  doc.setOpenMap(null);
  hud.render({ phase: 'active', endsAt: t + 299_000, hp: 500, maxHp: 740, players: 4, myDamage: 40, minDamage: 30 }, { serverNowMs: t });
  assert.equal(hud.el.hidden, false);
  assert.equal(hud.toastEl.classList.contains('is-blocked'), false);

  // Reward toast formatting (also supports numeric cappedWb/pending from server wire frames)
  const line = formatRewardLine({ xp: 40, silver: 10, chest: 1, cosmetic: 'wear.top.golem-scarf', bound: true, pending: true });
  assert.equal(line, '+40 XP · +10 WB · Book Chest · Golem Scarf! (Bound, Pending)');
  assert.equal(hud.toastEl.hidden, false);
  assert.equal(hud.toastEl.classList.contains('is-rare'), true);
  hud.dispose();
});

test('controller knockback & chill: slides ~4.5-5.5 m through wall collision in walk mode, ignores broom mode', () => {
  const ctx = {
    world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } },
    heightAt: () => 0,
    events: { dispatchEvent() {} },
  };
  const col = {
    solidAt: () => false,
    topUnder: () => 0,
    resolve: (x, z) => ({ x, z, hit: false }),
  };
  const input = {
    move: () => ({ x: 0, y: 0, analog: 0 }),
    running: () => false,
    consumeJump: () => false,
  };
  const ctrl = new Controller(ctx, col);
  ctrl.place(0, 0, 0);
  assert.equal(ctrl.applyKnockback(GOLEM_WAVE_PUSH_SPEED, 3.6, 0, GOLEM_WAVE_SLIDE_S), true);
  assert.equal(ctrl.applySlow(GOLEM_WAVE_SLOW_FACTOR, 3.5), true);
  for (let i = 0; i < 60; i++) ctrl.update(1 / 60, input, 0);
  assert.ok(ctrl.x >= 3.8 && ctrl.x <= 6.2, `knockback distance ${ctrl.x.toFixed(2)} m within ~4.5-5.5 m target band`);

  // While slowed, forward walk speed is capped near WALK * 0.55 (~1.98 m/s)
  const walkInput = { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => false, consumeJump: () => false };
  for (let i = 0; i < 45; i++) ctrl.update(1 / 60, walkInput, 0);
  assert.ok(ctrl.speed <= 2.25, `chilled walk speed ${ctrl.speed.toFixed(2)} m/s <= 2.25`);

  // Broom mode ignores knockback & slow
  ctrl.mode = 'broom';
  assert.equal(ctrl.applyKnockback(11, 3, 0, 0.42), false);
  assert.equal(ctrl.applySlow(0.55, 3.5), false);

  // Food-truck speedMultiplier buff (release 85) composes multiplicatively with Golem chill and survives expiry
  ctrl.setMode('walk');
  ctrl.place(0, 0, 0);
  ctrl.speedMultiplier = 1.15; // max food-truck speed buff
  const runInput = { move: () => ({ x: 0, y: 1, analog: 1 }), running: () => true, consumeJump: () => false };
  for (let i = 0; i < 60; i++) ctrl.update(1 / 60, runInput, 0);
  const buffedRun = ctrl.speed;
  assert.ok(buffedRun >= 7.8 && buffedRun <= 8.4, `buffed run speed ${buffedRun.toFixed(2)} m/s (~8.28 m/s)`);

  assert.equal(ctrl.applySlow(GOLEM_WAVE_SLOW_FACTOR, 1.0), true);
  for (let i = 0; i < 45; i++) ctrl.update(1 / 60, runInput, 0);
  const chilledBuffedRun = ctrl.speed;
  assert.ok(chilledBuffedRun >= 4.1 && chilledBuffedRun <= 4.9, `chilled + buffed run ${chilledBuffedRun.toFixed(2)} m/s (~4.55 m/s)`);

  // Once chill expires, the food-truck speedMultiplier remains intact
  for (let i = 0; i < 90; i++) ctrl.update(1 / 60, runInput, 0);
  assert.ok(ctrl.speed >= 7.8 && ctrl.speed <= 8.4, `buffed run restored after chill: ${ctrl.speed.toFixed(2)} m/s`);
});

test('Quad Attractions (shared/quadfun.js) stand well clear of the Golem spot and 9.2 m shockwave ring', () => {
  for (const profErrands of [true, false]) {
    for (const s of quadFunSpots({ profErrands })) {
      const dist = Math.hypot(s.lx - GOLEM_SPOT_LOCAL.lx, s.lz - GOLEM_SPOT_LOCAL.lz);
      const halfFootprint = Math.hypot(s.w / 2, s.d / 2);
      const clearance = dist - halfFootprint - GOLEM_WAVE_RADIUS;
      assert.ok(clearance >= 25, `${s.id} (profErrands=${profErrands}): dist=${dist.toFixed(1)} m, clearance=${clearance.toFixed(1)} m >= 25 m`);
      if (s.id === 'busker') {
        assert.ok(dist > GOLEM_WAVE_RADIUS + BUSKER_MUSIC_RADIUS_M + 20, `busker music radius clear of shockwave (dist=${dist.toFixed(1)} m)`);
        assert.ok(dist > GOLEM_WAVE_RADIUS + BUSKER_DANCE_LEAVE_M + 20, `busker dance circle clear of shockwave (dist=${dist.toFixed(1)} m)`);
      }
    }
  }
});

test('installGolem wires external snowball target, minimap marker, and shockwave push end-to-end', () => {
  const net = makeFakeNet();
  const doc = makeFakeDoc();
  const scene = new THREE.Scene();
  const ctrl = {
    x: 137.43, y: 18.55, z: 500.0, mode: 'walk',
    knocked: null, slowed: null,
    applyKnockback(vx, vy, vz, s) { this.knocked = { vx, vy, vz, s }; return true; },
    applySlow(f, d) { this.slowed = { f, d }; return true; },
  };
  let extFn = null;
  const pops = [];
  const api = {
    isMobile: false,
    snow: {
      optIn: true,
      setExternalTarget(fn) { extFn = fn; },
      showEventPop(text, pos, kind) { pops.push({ text, pos, kind }); },
    },
    getAtmosphere: () => ({ night: 0, sunColor: new THREE.Color(0xffffff) }),
  };
  const engine = {
    net,
    world: null,
    ctx: { scene, heightAt: () => 18.55 },
    player: ctrl,
    step() {},
  };

  const g = installGolem(engine, api, {}, { doc, win: {} });
  assert.ok(api.golemMarker);
  assert.equal(api.golemMarker.get(), null);
  assert.equal(extFn(), null);

  net.emit('message', { t: GOLEM_MSG.cfg, on: true, v: 1, spot: [137.43, 18.55, 495.51] });
  net.emit('message', { t: GOLEM_MSG.state, phase: 'active', eventId: 'e1', now: 1000, endsAt: 481_000, hp: 300, maxHp: 300, players: 1 });

  const target = extFn();
  assert.ok(target && target.id === 'snow-golem');
  assert.equal(target.hitRadius, GOLEM_CLIENT_HIT_RADIUS);
  assert.equal(target.y, 18.55 + GOLEM_TARGET_DY);
  assert.ok(engine.ctx.eventFocus && engine.ctx.eventFocus.labelHideRadius === GOLEM_LABEL_HIDE_RADIUS && engine.ctx.eventFocus.height >= GOLEM_HEIGHT);
  const mark = api.golemMarker.get();
  assert.ok(mark && mark.phase === 'active');

  // Active focus hides world labels within 25 m (The Quad) and behind the Golem (Mackay Mines), plus the route beam
  const focus = engine.ctx.eventFocus;
  const fightCam = { position: { x: 137.43, y: 21.0, z: 517.0 } };
  const fightPlayer = { x: 137.43, y: 18.55, z: 508.0 };
  assert.equal(labelBlockedByFocus({ name: 'The Quad', x: 139.9, z: 507.3 }, focus, fightCam.position.x, fightCam.position.z), true);
  assert.equal(labelBlockedByFocus({ name: 'Mackay Mines', x: 115.5, z: 391.5 }, focus, fightCam.position.x, fightCam.position.z), true);
  assert.equal(labelBlockedByFocus({ name: 'Ross Hall', x: 80.2, z: 469.5 }, focus, fightCam.position.x, fightCam.position.z), false);
  assert.equal(occludedByEventFocus({ x: 124.3, z: 431.4 }, focus, fightPlayer, fightCam), true, 'John Mackay route beam hidden behind active Golem');
  assert.equal(occludedByEventFocus({ x: 181.9, z: 457.5 }, focus, fightPlayer, fightCam), false, 'off-axis route beam stays visible');
  assert.equal(occludedByEventFocus({ x: 124.3, z: 431.4 }, null, fightPlayer, fightCam), false, 'route beam returns when Golem is not active');

  // Verify minimap draw helper runs cleanly
  const ops = [];
  const fakeG = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, arc() { ops.push('arc'); },
    moveTo() {}, lineTo() {}, fill() {}, stroke() {}, translate() {}, rotate() {},
    measureText: () => ({ width: 30 }), arcTo() {}, fillText() {},
  };
  const at = drawMinimapGolem(fakeG, mark, { S: 148, p: { x: 137.43, z: 505 }, radius: 220, theta: 0 });
  assert.ok(at && at.edge === false && ops.length > 0);

  // Local player hit triggers golem_hit
  target.onHit({ s: 3, p: [137.43, 22.0, 495.51], f: 0.35, isSelf: true });
  assert.equal(net.sent.at(-1).t, GOLEM_MSG.hit);

  // Shockwave within 9.2 m pushes player southward (+z) and applies slow
  net.emit('message', { t: GOLEM_MSG.wave, eventId: 'e1', waveId: 2, phase: 'impact', at: 2000, radius: GOLEM_WAVE_RADIUS });
  assert.ok(ctrl.knocked && ctrl.knocked.vz > 5, 'pushed radially away (+z)');
  assert.ok(ctrl.slowed && ctrl.slowed.f === GOLEM_WAVE_SLOW_FACTOR);
  // CHILLED! is anchored above the own name tag (whose bottom is at the head + 0.3 m), not at the old p.y + 1.8
  const chill = pops.find((x) => x.text === 'CHILLED!');
  assert.ok(chill && chill.kind === 'got', 'CHILLED pop shown');
  // the anchor is a function asked anew each frame, so the pop stays over a player the wave throws
  assert.equal(typeof chill.pos, 'function');
  const at0 = chill.pos();
  assert.ok(at0[1] > ctrl.y + OWN_TAG_HEAD_M + 0.5, `CHILLED anchor above the tag (y=${at0[1].toFixed(2)})`);

  // Defeat clears eventFocus so world labels and quest route beam return immediately
  net.emit('message', { t: GOLEM_MSG.state, phase: 'defeated', eventId: 'e1', now: 3000, hp: 0, maxHp: 300, players: 1 });
  assert.equal(engine.ctx.eventFocus, null);

  g.dispose();
  assert.equal(extFn, null);
  assert.equal(api.golemMarker, null);
});

// Phone HUD (docs/designs/phone-hud.md, 6): CHILLED! clears the local player's name tag on screen at every camera
// distance, phone and desktop. The tag (src/net/overlay.js) has its bottom at the projected head + 0.3 m and is
// OWN_TAG_PX tall; the pop is centred on its anchor (about 2 * CHILL_POP_HALF_PX tall) and then only rises.
test('CHILLED pop anchor sits above the own name tag at every zoom (phone and desktop)', () => {
  for (const [W, H, fov, small] of [[390, 844, 72, true], [1440, 900, 60, false]]) {
    const cam = new THREE.PerspectiveCamera(fov, W / H, 0.1, 2000);
    const project = (x, y, z) => {
      const v = new THREE.Vector3(x, y, z).project(cam);
      if (v.z < -1 || v.z > 1) return null;
      return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
    };
    const p = { x: 10, y: 18.55, z: 40, mode: 'walk' };
    for (const dist of [2.5, 4, 6, 9, 14, 22]) {
      for (const pitch of [0.15, 0.45]) {
        cam.position.set(p.x, p.y + 1.6 + Math.sin(pitch) * dist, p.z + Math.cos(pitch) * dist);
        cam.lookAt(p.x, p.y + 1.4, p.z);
        cam.updateMatrixWorld(); cam.updateProjectionMatrix();
        const tagBottom = project(p.x, p.y + OWN_TAG_HEAD_M, p.z)[1];
        const tagTop = tagBottom - (small ? OWN_TAG_PX.phone : OWN_TAG_PX.desktop);
        const a = chillPopAnchor(p, project, { small });
        const popBottom = project(a[0], a[1], a[2])[1] + CHILL_POP_HALF_PX;
        assert.ok(popBottom <= tagTop - 2, `${small ? 'phone' : 'desktop'} d=${dist} pitch=${pitch}: pop bottom ${popBottom.toFixed(1)} above tag top ${tagTop.toFixed(1)}`);
        // and the old anchor (p.y + 1.8) was on the tag
        const oldBottom = project(p.x, p.y + 1.8, p.z)[1] + CHILL_POP_HALF_PX;
        assert.ok(oldBottom > tagTop, 'old anchor overlapped the tag');
      }
    }
  }
  // no camera: a fixed lift of 1 m over the tag's anchor
  assert.deepEqual(chillPopAnchor({ x: 1, y: 2, z: 3 }, null), [1, 2 + OWN_TAG_HEAD_M + 1, 3]);
});
