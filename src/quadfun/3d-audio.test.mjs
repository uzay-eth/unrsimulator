// Unit tests for Quad Attractions 3D scenery, overhead markers, Busker spatial audio,
// Photo Booth PNG frame renderer, and QuadFun network client.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { quadFrame, quadOutline } from '../../shared/quad-hub.js';
import { PHOTO_FRAMES, QF_MSG, quadFunSpots } from '../../shared/quadfun.js';
import { isCompetitiveMode, quadFunOn } from './switch.js';
import { buildQuadFun, createBuffVfx } from './build.js';
import { createQuadFunMarkers, QF_MARKER_KINDS } from './markers.js';
import { buskerDistanceGain, createBuskerAudio, BUSKER_AUDIO_PREF_KEY, MMO_PREFS_KEY } from './busker-audio.js';
import { drawPhotoFrame, nearbyBoothPlayers, photoFileName, PHOTO_SITE } from './photobooth.js';
import { createQuadFunClient } from './client.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const frame = quadFrame(ring);

test('quadFunOn respects VITE_QUAD_FUN and ?quadfun=0/1 overrides', () => {
  assert.equal(quadFunOn(new URLSearchParams(''), { VITE_QUAD_FUN: '0' }), false);
  assert.equal(quadFunOn(new URLSearchParams(''), { VITE_QUAD_FUN: '1' }), true);
  assert.equal(quadFunOn(new URLSearchParams('quadfun=0'), { VITE_QUAD_FUN: '1' }), false);
  assert.equal(quadFunOn(new URLSearchParams('quadfun=off'), { VITE_QUAD_FUN: '1' }), false);
  assert.equal(quadFunOn(new URLSearchParams('quadfun=1'), { VITE_QUAD_FUN: '0' }), true);
});

test('buildQuadFun merges static scenery cleanly, uses 0 point lights, stays under triangle/draw budgets, and disposes cleanly', () => {
  for (const profErrands of [true, false]) {
    const spots = quadFunSpots({ profErrands });
    const built = buildQuadFun(frame, () => 0, { spots, quality: 'high', winter: true });
    assert.equal(built.stats.staticDraws, 4);
    assert.ok(built.stats.draws <= 9, `draws <= 9 (got ${built.stats.draws})`);
    assert.equal(built.stats.pointLights, 0);
    assert.ok(built.stats.triangles > 300 && built.stats.triangles < 6000, `triangles reasonable (${built.stats.triangles})`);
    assert.equal(built.clickTargets.length, 4);
    assert.ok(built.colliders.length >= 4);

    let lights = 0;
    built.root.traverse((o) => { if (o.isLight || o instanceof THREE.Light) lights++; });
    assert.equal(lights, 0);

    // Step animation + claw trigger + dancer ring + leaderboard update without throwing in Node
    built.triggerClawAnim();
    built.setDancerCount(3);
    built.updateLeaderboard([{ rank: 1, name: 'Maya', total: 50 }]);
    built.update(1.2, 0.8, 0.016);
    built.update(3.5, 0.2, 0.016);
    built.applyQuality('low');
    built.dispose();
  }
});

test('createQuadFunMarkers creates 1 instanced draw call for 4 attractions and culls beyond max distance', () => {
  const scene = new THREE.Scene();
  const list = QF_MARKER_KINDS.map((kind, i) => ({ id: kind, kind, x: i * 5, y: 3, z: 0 }));
  const m = createQuadFunMarkers({ scene }, list);
  assert.equal(m.count, 4);
  m.update(1.0, { x: 0, z: 0 });
  assert.equal(m.count, 4);
  m.update(2.0, { x: 200, z: 200 });
  assert.equal(m.count, 0);
  m.dispose();
  assert.equal(scene.children.length, 0);
});

test('createBuffVfx activates only when warmHands or ciderGlow is on and disposes cleanly', () => {
  const scene = new THREE.Scene();
  const vfx = createBuffVfx({ scene });
  assert.equal(vfx.active, false);
  vfx.update(0.016, { x: 1, y: 0, z: 2 }, { warmHands: true, ciderGlow: false });
  assert.equal(vfx.active, true);
  assert.equal(scene.children.length, 1);
  vfx.update(0.016, { x: 1, y: 0, z: 2 }, { warmHands: false, ciderGlow: false });
  assert.equal(vfx.active, false);
  assert.equal(scene.children.length, 0);
  vfx.dispose();
});

test('buskerDistanceGain is 1 inside 4 m, smoothly drops, and is 0 at and beyond 16 m', () => {
  assert.equal(buskerDistanceGain(0), 1);
  assert.equal(buskerDistanceGain(4), 1);
  const mid = buskerDistanceGain(10);
  assert.ok(mid > 0.2 && mid < 0.3, `quadratic mid gain ~0.25 (got ${mid})`);
  assert.equal(buskerDistanceGain(16), 0);
  assert.equal(buskerDistanceGain(25), 0);
  assert.equal(buskerDistanceGain(Infinity), 0);
});

test('createBuskerAudio waits for trusted gesture, respects mute/MMO prefs/volume/visibility, and silences on dispose', () => {
  const winListeners = new Map();
  const docListeners = new Map();
  let vis = 'visible';
  const win = {
    addEventListener(ev, fn) { winListeners.set(ev, fn); },
    removeEventListener(ev) { winListeners.delete(ev); },
  };
  const doc = {
    get visibilityState() { return vis; },
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
    removeEventListener(ev) { docListeners.delete(ev); },
  };
  const mem = new Map();
  const storage = {
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); },
  };
  let ctxCreated = 0, started = 0, closed = 0;
  class FakeAudioContext {
    constructor() { ctxCreated++; this.state = 'running'; this.currentTime = 1.0; this.destination = {}; }
    createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {} }; }
    createOscillator() { return { type: 'sine', frequency: { value: 0 }, connect() {}, start() { started++; }, stop() {} }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { closed++; this.state = 'closed'; return Promise.resolve(); }
  }

  const engine = { settings: { sound: true } };
  const audio = createBuskerAudio({ engine, doc, win, storage, AudioCtor: FakeAudioContext });

  // No AudioContext created before a trusted user gesture
  audio.update(2);
  assert.equal(ctxCreated, 0);
  assert.equal(started, 0);

  // Untrusted gesture ignored
  winListeners.get('pointerdown')({ isTrusted: false });
  assert.equal(ctxCreated, 0);

  // Trusted gesture initializes AudioContext and plays when near busker
  winListeners.get('pointerdown')({ isTrusted: true });
  assert.equal(ctxCreated, 1);
  audio.update(2);
  assert.ok(started > 0, 'schedules busker notes inside 16 m');

  // Out of range schedules nothing more
  const beforeFar = started;
  audio.update(20);
  assert.equal(started, beforeFar);

  // Respects MMO sound pref mute
  storage.setItem(MMO_PREFS_KEY, JSON.stringify({ sound: false }));
  assert.equal(audio.isMuted(), true);
  storage.setItem(MMO_PREFS_KEY, JSON.stringify({ sound: true }));
  assert.equal(audio.isMuted(), false);

  // Local mute persists safely
  audio.setMuted(true);
  assert.equal(audio.isMuted(), true);
  assert.equal(JSON.parse(storage.getItem(BUSKER_AUDIO_PREF_KEY)).muted, true);
  audio.setMuted(false);
  audio.setVolume(0.5);
  assert.equal(audio.getVolume(), 0.5);

  // Visibility hidden silences immediately
  vis = 'hidden';
  docListeners.get('visibilitychange')({ isTrusted: false });
  const beforeHidden = started;
  audio.update(2);
  assert.equal(started, beforeHidden);

  audio.dispose();
  assert.equal(closed, 1);
  assert.equal(winListeners.size, 0);
  assert.equal(docListeners.size, 0);
});

test('drawPhotoFrame renders all 3 frames with game URL and nearbyBoothPlayers caps at 4', () => {
  for (const f of PHOTO_FRAMES) {
    const texts = [];
    const fakeCtx = {
      save() {}, restore() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
      arc() {}, closePath() {}, fill() {}, stroke() {}, translate() {}, rotate() {},
      createLinearGradient() { return { addColorStop() {} }; },
      fillText(t) { texts.push(String(t)); },
    };
    drawPhotoFrame(fakeCtx, 1280, 720, f.id, { site: PHOTO_SITE, players: 3 });
    assert.ok(texts.includes(PHOTO_SITE), `frame ${f.id} includes ${PHOTO_SITE}`);
    assert.ok(texts.some((t) => t.includes('3 friends')), `frame ${f.id} notes group size`);
  }
  assert.match(photoFileName('reno-arch'), /^unr-quad-reno-arch-\d{8}-\d{6}\.png$/);

  const remotes = new Map([
    [1, { id: 1, hasPos: true, x: 1, z: 0 }],
    [2, { id: 2, hasPos: true, x: 2, z: 0 }],
    [3, { id: 3, hasPos: true, x: 3, z: 0 }],
    [4, { id: 4, hasPos: true, x: 4, z: 0 }],
    [5, { id: 5, hasPos: true, x: 20, z: 0 }],
  ]);
  const list = nearbyBoothPlayers({ player: { x: 0, z: 0 }, remotes, boothX: 0, boothZ: 0 });
  assert.equal(list.length, 4);
});

test('createQuadFunClient tracks cfg, state, active buffs, board, dance, and resolves action promises', async () => {
  const sent = [];
  const handlers = new Map();
  const net = {
    sendExt(m) { sent.push(m); return true; },
    on(ev, fn) { handlers.set(ev, fn); return () => handlers.delete(ev); },
  };
  let clock = 10_000;
  const client = createQuadFunClient({ net, now: () => clock });
  assert.equal(sent[0].t, QF_MSG.hello);

  client._onFrame({ t: QF_MSG.cfg, on: true, v: 1, profErrands: true });
  assert.equal(client.cfg.on, true);
  assert.equal(client.cfg.profErrands, true);

  client._onFrame({
    t: QF_MSG.state,
    ok: true,
    day: '2026-12-09',
    clawLeft: 9,
    clawCap: 10,
    clawCost: 15,
    collection: ['plush.wolf-pup'],
    buffs: [{ id: 'run_speed', expiresAt: clock + 60_000 }],
    tippedToday: 15,
    tipDailyCap: 2000,
    board: [{ rank: 1, name: 'Maya', total: 15 }],
    dance: { bpm: 108, epochMs: 1000, dancers: [{ id: 1 }, { id: 2 }] },
  });
  assert.equal(client.hasBuff('run_speed'), true);
  assert.equal(client.hasBuff('study_xp'), false);
  assert.equal(client.state.board.length, 1);

  const p = client.playClaw();
  const reqMsg = sent.find((m) => m.t === QF_MSG.claw);
  assert.ok(reqMsg && typeof reqMsg.req === 'string' && reqMsg.req.length >= 8);
  client._onFrame({
    t: QF_MSG.result,
    req: reqMsg.req,
    action: 'claw',
    ok: true,
    prize: 'keychain.arch',
    silver: 15,
    clawLeft: 8,
  });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.prize.id, 'keychain.arch');
  assert.equal(res.prize.name, 'Reno Arch Keychain');
  assert.equal(client.state.clawLeft, 8);
  assert.ok(client.state.collection.includes('keychain.arch'));
  client.dispose();
});

test('isCompetitiveMode suppresses run-speed buff during activeDuel and class mini-games', () => {
  const noModalDoc = { querySelector: () => null };
  assert.equal(isCompetitiveMode({ snow: { activeDuel: null } }, noModalDoc), false);
  assert.equal(isCompetitiveMode({ snow: { activeDuel: { id: 7 } } }, noModalDoc), true);
  const modalDoc = { querySelector: (sel) => (sel.includes('.cg-modal') ? {} : null) };
  assert.equal(isCompetitiveMode({ snow: { activeDuel: null } }, modalDoc), true);
});

test('createQuadFunClient clockOffsetMs keeps buffs active when client clock runs 10 min fast', () => {
  const net = { sendExt: () => true, on: () => () => {} };
  const serverNow = 1_000_000;
  const fastClientNow = serverNow + 10 * 60_000; // client device 10 minutes fast
  const client = createQuadFunClient({ net, now: () => fastClientNow });
  client._onFrame({ t: QF_MSG.cfg, on: true, v: 1, profErrands: true });
  client._onFrame({
    t: QF_MSG.state,
    ok: true,
    now: serverNow,
    day: '2026-12-09',
    buffs: [{ id: 'run_speed', expiresAt: serverNow + 5 * 60_000 }],
    board: [],
    dance: { bpm: 108, epochMs: serverNow - 1000, dancers: [] },
  });
  assert.equal(client.clockOffsetMs, -10 * 60_000);
  assert.equal(client.syncedNow(), serverNow);
  assert.equal(client.hasBuff('run_speed'), true);
  assert.equal(client.activeBuffs().length, 1);
  client.dispose();
});
