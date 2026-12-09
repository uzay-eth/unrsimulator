// Santa's sleigh over campus (docs/designs/santa-sleigh.md). Lazy-loaded only in a VITE_SEASON_SANTA=1 build, after
// the first playable frame. Draws Santa where the server's clock puts him (shared/season.js: no position is ever
// sent) and the player's own gift box, offers a held gift for opening in the HUD's dialogue box, and plays the bells.
// Keeps nothing in browser storage. Puts one read-only debug handle on window (__santa) for the QA scripts.
import { Vector3 } from 'three';
import {
  DROP_POINTS, SANTA_GREETINGS, SANTA_GREET_HIT_R, SANTA_GREET_R, giftAt, santaAt, santaPhase,
} from '../../shared/season.js';
import { santaOn } from './switch.js';
import { REHELLO_AFTER_HIDDEN_MS, buildHeights, createSeasonCore, heightAtU, rayMiss } from './core.js';
import { createSantaVisual, createGiftVisual } from './model.js';
import { createBells } from './bells.js';
import { OFFER_NAME, createGiftOffer } from './offer.js';

const GREET_GAP_MS = 8000;
const SLOW_EVERY_S = 0.25; // the catch test and the gift offer run 4 times a second
// while the HUD shows one of these, the player's attention is elsewhere: no gift offer comes up
const HUD_BUSY = ['has-modal', 'has-dlg', 'chat-typing', 'mmo-has-win', 'yr-has-modal'];
const HUD_BUSY_PARTS = '.xmas-prompt:not([hidden]), .talk-hint:not([hidden]), .npcdlg:not([hidden])';
const MOUNTS = ['broom', 'horse', 'bike'];

export function installSeason(engine, api, ui, uiRoot, params, opts = {}) {
  if (!santaOn({ buildOn: opts.buildOn, params })) return null;
  const net = engine?.net;
  if (!engine?.scene || !net || typeof net.on !== 'function' || typeof net.sendExt !== 'function') return null;
  const doc = opts.doc || document;
  const win = opts.win || window;
  const heightAt = engine.ctx?.heightAt || (() => 0);
  const heights = buildHeights(heightAt);

  const core = createSeasonCore({
    send: (obj) => net.sendExt(obj),
    toast: (text) => ui?.showToast?.(text),
  });

  let disposed = false;
  let santa = null;  // the sleigh's visual, made when Santa first flies and removed when he stops
  let gift = null;   // the gift box's visual, made when a box first exists
  let timeSec = 0;
  let slow = 0;
  let greetAt = -Infinity;
  let greetIx = 0;
  let hiddenAt = null;
  const pose = { x: 0, y: 0, z: 0, heading: 0, turn: 0, u: 0 };
  const giftPos = { x: 0, y: 0, z: 0, f: 0 };
  const flat = {};
  const ray = new Vector3();
  const bells = createBells({ engine, doc, win });
  // the offer to open a held gift: the HUD's own dialogue box with one button (no part of its own on the page)
  const hasDialogue = typeof ui?.showDialogue === 'function' && typeof ui?.closeDialogue === 'function';
  const offer = createGiftOffer({
    show: (npc) => ui.showDialogue(npc),
    close: () => ui.closeDialogue(),
    isBusy: () => {
      const hud = uiRoot?.querySelector?.('.ui-hud');
      if (!hasDialogue || !hud) return true;
      return HUD_BUSY.some((c) => hud.classList.contains(c)) || !!uiRoot.querySelector(HUD_BUSY_PARTS);
    },
    isOurs: () => uiRoot?.querySelector?.('.dlg:not([hidden]) .dlg-name')?.textContent === OFFER_NAME,
    open: () => core.open(),
  });
  let heldSeen = 0;

  const quality = () => engine.quality || 'high';
  function dropSanta() { if (santa) { engine.scene.remove(santa.root); santa.dispose(); santa = null; } bells.stop(); }
  function dropGift() { if (gift) { engine.scene.remove(gift.root); gift.dispose(); gift = null; } }

  // ---- the wire: frames in, hello out ----
  const offMessage = net.on('message', (m) => { if (!disposed) core.onMessage(m); });
  // a new connection, or a sign-in or sign-out on this one: nothing known holds; ask again
  const offState = net.on('state', (s) => {
    if (disposed) return;
    core.reset(); offer.reset(); heldSeen = 0;
    if (s === 'online') core.hello();
  });
  const offAuth = net.on('auth', () => {
    if (disposed) return;
    core.reset(); offer.reset(); heldSeen = 0;
    core.hello();
  });
  if (net.state === 'online') core.hello();

  // the page was away for a while: the clock offset may have drifted, the day may have changed
  const onVisibility = () => {
    if (disposed) return;
    if (doc.visibilityState !== 'visible') { if (hiddenAt == null) hiddenAt = Date.now(); return; }
    const away = hiddenAt == null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (away > REHELLO_AFTER_HIDDEN_MS && net.state === 'online') core.hello();
  };
  doc.addEventListener('visibilitychange', onVisibility);

  // ---- the greeting: a click or tap on the sleigh, from a broom, close by ----
  let downX = 0, downY = 0, downOk = false;
  const canvas = engine.renderer?.domElement || null;
  // the world is clicked on the canvas, or on a touch device on the look layer that lies over it (never on a HUD part)
  const onWorld = (e) => !!canvas && (e.target === canvas || e.target?.classList?.contains?.('touch-look') === true);
  const onDown = (e) => { downOk = e.isTrusted === true && onWorld(e); downX = e.clientX; downY = e.clientY; };
  const onUp = (e) => {
    if (disposed || !downOk || e.isTrusted !== true || !onWorld(e) || !santa || !core.flying) return;
    downOk = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return; // a drag turns the camera; it is not a click
    const p = engine.player;
    if (!p || p.mode !== 'broom' || !engine.playing) return;
    if (Math.hypot(p.x - pose.x, p.y - pose.y, p.z - pose.z) > SANTA_GREET_R) return;
    const now = Date.now();
    if (now - greetAt < GREET_GAP_MS) return;
    const r = canvas.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    const cam = engine.camera;
    ray.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1), 0.5).unproject(cam).sub(cam.position).normalize();
    if (rayMiss(cam.position, ray, pose) > SANTA_GREET_HIT_R) return;
    greetAt = now;
    const line = SANTA_GREETINGS[greetIx++ % SANTA_GREETINGS.length];
    // a toast, not a conversation box: a box closes when the player moves a few metres, and a rider beside the sleigh
    // moves 10 m every second
    ui?.showToast?.(`Santa: ${line}`);
  };
  // on the document, in the capture phase: the look layer may be made after this install, and may stop its events
  doc.addEventListener('pointerdown', onDown, true);
  doc.addEventListener('pointerup', onUp, true);

  const onQuality = () => { dropSanta(); dropGift(); }; // rebuilt at the new quality on the next frame
  engine.events?.addEventListener?.('quality', onQuality);

  // ---- every frame ----
  function update(dt) {
    if (disposed) return;
    const d = Math.min(0.05, Math.max(0, Number(dt) || 0));
    timeSec += d;
    const night = Number(engine.nightFactor || 0);
    const flying = core.flying;
    const t = flying ? core.serverNow() : NaN;
    const p = engine.player;

    if (flying) {
      if (!santa) { santa = createSantaVisual({ quality: quality() }); engine.scene.add(santa.root); }
      santaAt(t, pose);
      pose.y = heightAtU(heights, pose.u);
      santa.update(pose, timeSec, night, engine.camera.position);
      bells.update(p && engine.playing ? Math.hypot(p.x - pose.x, p.y - pose.y, p.z - pose.z) : Infinity);
    } else if (santa) {
      dropSanta();
    }

    const box = flying ? core.box : null;
    if (box) {
      if (!gift) { gift = createGiftVisual({ quality: quality() }); engine.scene.add(gift.root); }
      const point = DROP_POINTS[box.point];
      giftAt(point, box.at, t, flat);
      const ground = Number(heightAt(point.x, point.z)) || 0;
      const from = heightAtU(heights, santaPhase(box.at)) - 3; // it leaves from under the sleigh
      const left = 1 - flat.f;
      giftPos.x = flat.x; giftPos.z = flat.z; giftPos.f = flat.f;
      giftPos.y = ground + (from - ground) * left * Math.sqrt(left); // quicker at first, gentle at the ground
      gift.update(giftPos, flat.f, timeSec, night);
    } else if (gift) {
      dropGift();
    }

    slow += d;
    if (slow >= SLOW_EVERY_S) {
      slow = 0;
      if (box && p && engine.playing) core.tryCatch(Math.hypot(p.x - giftPos.x, p.z - giftPos.z), p.y - giftPos.y);
      else core.expire();
      const held = core.held;
      if (held > heldSeen) offer.noteCaught();
      heldSeen = held;
      offer.update({
        held, opening: core.opening, refusedAt: core.openRefusedAt, playing: !!engine.playing && !engine.follow?.fixed,
        onFoot: !!p && !MOUNTS.includes(p.mode), x: p ? p.x : NaN, z: p ? p.z : NaN,
      });
      if (net.state === 'online') core.helloIfSilent();
    }
  }

  const origStep = engine.step;
  const baseStep = typeof origStep === 'function' ? origStep.bind(engine) : null;
  const wrappedStep = (dt) => { if (baseStep) baseStep(dt); update(dt); };
  if (baseStep) engine.step = wrappedStep;

  const handle = Object.freeze({
    get active() { return !disposed; },
    get flying() { return core.flying; },
    get phase() { return core.phase; },
    get who() { return core.who; },
    get held() { return core.held; },
    get offered() { return offer.shown; },
    get bells() { return core.bells; },
    get box() { const b = core.box; return b ? Object.freeze({ point: b.point, at: b.at, place: DROP_POINTS[b.point].place }) : null; },
    get pose() { return santa ? Object.freeze({ x: pose.x, y: pose.y, z: pose.z, heading: pose.heading, u: pose.u }) : null; },
    get giftPos() { return gift ? Object.freeze({ x: giftPos.x, y: giftPos.y, z: giftPos.z, f: giftPos.f }) : null; },
    get stats() { return Object.freeze({ santa: santa ? santa.stats : null, gift: gift ? gift.stats : null, quality: quality() }); },
  });
  try { Object.defineProperty(win, '__santa', { value: handle, configurable: true, writable: false, enumerable: false }); } catch { /* another handle is there */ }

  function dispose() {
    if (disposed) return;
    disposed = true;
    offMessage?.(); offState?.(); offAuth?.();
    doc.removeEventListener('visibilitychange', onVisibility);
    doc.removeEventListener('pointerdown', onDown, true);
    doc.removeEventListener('pointerup', onUp, true);
    engine.events?.removeEventListener?.('quality', onQuality);
    if (engine.step === wrappedStep && origStep) engine.step = origStep;
    dropSanta(); dropGift();
    bells.dispose();
    offer.reset();
    try { if (win.__santa === handle) delete win.__santa; } catch { /* ignore */ }
  }

  void api;
  return { handle, update, dispose, core };
}
