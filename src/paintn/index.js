// Paint the N (night/paint-n). Loaded lazily by src/main.js when the switch (config.PAINT_N) is on.
// attachPaintN(engine, ui, api): the letter on the hillside in today's state, the trailhead marker, the climb, the
// painting game, and one line when today's N is finished. Details and limits: docs/night/paint-n/RESULT.md.
//
// URL parameters (testing and stills): paintn=0 off; paintn=game opens the painting at once; paintn=climb plays the
// climb; paintn=view puts the camera at the top of the climb; paintnlevels=<0..100>[,<0..100> x12] shows the letter at
// those levels (display only, never sent anywhere).
import * as THREE from 'three';
import './paintn.css';
import { PATCHES, GOAL, TRAILHEAD, renoDay } from '../../server/paintn/rules.js';
import { createHill, LETTER } from './hill.js';
import { createPaintState } from './state.js';
import { openGame } from './game.js';
import { enterStartsPaintN, OVERLAY_SEL } from './enter.js';

const NEAR = 9;      // metres from the trailhead ring at which the card appears
const TAG_FAR = 260; // metres within which the marker carries its name
const CLIMB_S = 6.5;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const people = (n) => `${n} ${n === 1 ? 'painter' : 'painters'}`;

// boot: what src/paintn/place.js collected before this chunk arrived ({ ticket, last, busy, onEscape }); tests may omit it
export function attachPaintN(engine, ui, api, boot = { busy: false, onEscape: null }) {
  const ctx = engine.ctx, params = engine.params;
  const hill = createHill(ctx);
  const state = createPaintState(engine.net, { early: boot });

  // display-only levels for stills
  let demo = null;
  if (params.has('paintnlevels')) {
    const v = params.get('paintnlevels').split(',').map((x) => Math.max(0, Math.min(GOAL, Math.round(Number(x)) || 0)));
    demo = Array.from({ length: PATCHES }, (_, i) => v[i % v.length]);
  }
  const levels = () => demo || state.patches;
  hill.setPatches(levels());

  // ---------- DOM: the marker's name, the card at the trailhead, the climb caption ----------
  const root = el('div', 'paintn-ui');
  const tag = el('div', 'paintn-tag', 'Trail to the N'); tag.hidden = true;
  const prompt = el('div', 'paintn-prompt'); prompt.hidden = true;
  const pTitle = el('div', 'paintn-prompt-title', 'Trail to the N');
  const pSub = el('div', 'paintn-prompt-sub');
  const go = el('button', 'paintn-btn paintn-primary', 'Climb up and paint'); go.type = 'button';
  prompt.append(pTitle, pSub, go);
  const climbBar = el('div', 'paintn-climb'); climbBar.hidden = true;
  const skip = el('button', 'paintn-btn', 'Skip'); skip.type = 'button';
  climbBar.append(el('span', null, 'Climbing to the N…'), skip);
  root.append(tag, prompt, climbBar);
  document.body.appendChild(root);

  function status() {
    if (state.mode === 'local') return `Offline: your N is only on this device. ${state.percent}% fresh today.`;
    const n = state.painters ? `, ${people(state.painters)} so far` : '';
    return state.fresh ? `The N is fresh today${n}. Touch-ups welcome.` : `Today’s N is ${state.percent}% fresh${n}.`;
  }

  // one line for everyone when today's N is finished (the HUD's toast path)
  let announced = null, pendingLine = null;
  function announce() {
    const day = state.mode + ':' + renoDay(); // the N's day is Reno's, wherever the player is
    if (announced === day) return;
    announced = day;
    const n = state.freshPainters ?? state.painters;
    pendingLine = state.mode === 'shared' && n > 0 ? `The N is fresh today, painted by ${people(n)}.` : 'The N is fresh today.';
  }
  state.on((s, why) => {
    hill.setPatches(levels());
    if (why === 'fresh') announce();
  });
  if (state.fresh) announce();

  // ---------- the climb and the game ----------
  const hidden = [];
  function hideHud(on) {
    if (on) {
      for (const id of ['ui', 'labels', 'net-overlay']) { const e = document.getElementById(id); if (e && e.style.visibility !== 'hidden') { hidden.push([e, e.style.visibility]); e.style.visibility = 'hidden'; } }
    } else { for (const [e, v] of hidden.splice(0)) e.style.visibility = v; }
  }
  // keys go nowhere else while the climb or the game is up (the gate itself is registered by place.js, before the HUD)
  let busy = false, climb = null, game = null;
  const setBusy = (v) => { busy = v; boot.busy = v; };
  boot.onEscape = () => { if (climb) climb.skip = true; else if (game && game.phase !== 'play') game.close(); };

  const end = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  function climbPose(t) { // t 0..1 -> camera position (end) and target (look) along the hike
    const e = t * t * (3 - 2 * t);
    const top = hill.front(LETTER.L * 1.3);
    a.set(TRAILHEAD.x, 0, TRAILHEAD.z); b.copy(top);
    end.lerpVectors(a, b, e);
    let gnd = -1e9;
    for (const d of [-80, -40, 0, 40, 80]) { const k = Math.min(1, Math.max(0, e + d / 1000)); gnd = Math.max(gnd, ctx.heightAt(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k)); }
    end.y = gnd + 6 + LETTER.L * 0.6 * e * e + Math.sin(e * 40) * 0.5 * (1 - e); // ends well above the slope, looking down on the letter
    look.copy(hill.letterCentre);
  }
  // whatever goes wrong on the way up or in the game, the player gets the campus back
  function begin(skipClimb = false) {
    const chapterRound = api.octoberPaintAtTrailhead?.(); // @october
    if (chapterRound) return chapterRound(); // @october
    if (busy || engine.follow.fixed) return Promise.resolve();
    return run(skipClimb).catch((e) => { console.error('[paintn]', e); try { game?.close(); } catch { /* already gone */ } climb = null; climbBar.hidden = true; if (busy) finish(); });
  }
  async function run(skipClimb) {
    setBusy(true); prompt.hidden = true; tag.hidden = true;
    engine.input?.keys?.clear?.();
    const round = state.start(); // the server is asked while we climb
    hideHud(true);
    const from = engine.camera.position.clone();
    const fromLook = from.clone().add(engine.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(60));
    const fixed = { pos: from.clone(), look: fromLook.clone() };
    engine.follow.fixed = fixed;
    climb = { t: 0, skip: skipClimb };
    climbBar.hidden = false;
    await new Promise((res) => {
      climb.step = (dt) => {
        climb.t = climb.skip ? 1 : Math.min(1, climb.t + dt / CLIMB_S);
        climbPose(climb.t);
        const k = Math.min(1, climb.t / 0.14); // leave the follow camera smoothly
        fixed.pos.lerpVectors(from, end, k * k * (3 - 2 * k));
        if (k >= 1) fixed.pos.copy(end);
        fixed.look.lerpVectors(fromLook, look, Math.min(1, climb.t / 0.2));
        if (climb.t >= 1) res();
      };
    });
    climb = null; climbBar.hidden = true;
    const r = await round;
    game = openGame({
      patches: demo || r.patches, mode: r.mode, counts: r.counts, why: r.why, palette: ctx.palette,
      onFinish: (gains) => state.finish(r, gains),
      today: () => ({ percent: state.percent, painters: state.painters, fresh: state.fresh }),
      onClose: finish,
    });
  }
  function finish() {
    game = null;
    engine.input?.keys?.clear?.();
    engine.follow.fixed = null; engine.follow.inited = false;
    hideHud(false);
    setBusy(false);
    hill.setPatches(levels());
  }
  go.addEventListener('click', () => { go.blur(); begin(); });
  skip.addEventListener('click', () => { if (climb) climb.skip = true; });
  addEventListener('keydown', (e) => {
    if (busy || prompt.hidden || e.repeat || e.key !== 'Enter') return;
    if (!enterStartsPaintN(e)) return;
    begin();
  });

  const mode = params.get('paintn');

  // ---------- every frame ----------
  let last = performance.now(), slow = 0, overlayOpen = false, shotDone = false, played = 0, hinted = false;
  const v = new THREE.Vector3();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    hill.update(dt, engine.camera);
    if (climb?.step) climb.step(dt);
    const playing = engine.playing && !busy && !engine.follow.fixed;
    slow += dt;
    if (slow > 0.25) { // a map, the bag or any other panel on top: our card and tag stay out of the way
      slow = 0;
      overlayOpen = !!document.querySelector(OVERLAY_SEL);
      if (!prompt.hidden) pSub.textContent = status();
      if (engine.playing && !busy) {
        // while the onboarding tutorial runs, the daily N hint neither counts down nor consumes the
        // one-per-day takeHint(): the normal countdown resumes once the tutorial ends
        const tutActive = !!api?.onboard?.tutorial?.active || !!document.querySelector?.('.unr-ui.onb-tut-active');
        if (!tutActive) {
          played += 0.25;
          if (pendingLine) { ui.showToast?.(pendingLine); pendingLine = null; hinted = true; }
          // once a day on this device, a little after Play: the N exists, and where the trail starts
          else if (!hinted && played > 12 && !params.has('shot')) {
            hinted = true;
            if (state.takeHint() && !state.fresh) ui.showToast?.(`Today\u2019s N on the hill is ${state.percent}% fresh. Map: Trail to the N.`);
          }
        }
      }
    }
    const p = engine.player;
    const d = p ? Math.hypot(p.x - TRAILHEAD.x, p.z - TRAILHEAD.z) : 1e9;
    if (api.octoberPaintAtTrailhead?.()) { prompt.hidden = true; tag.hidden = true; return; } // @october
    const showPrompt = playing && !overlayOpen && d < NEAR;
    if (showPrompt === prompt.hidden) { prompt.hidden = !showPrompt; if (showPrompt) pSub.textContent = status(); }
    let showTag = playing && !overlayOpen && !showPrompt && d < TAG_FAR;
    if (showTag) {
      v.copy(hill.markerTop).project(engine.camera);
      showTag = v.z > -1 && v.z < 1 && Math.abs(v.x) < 0.96 && Math.abs(v.y) < 0.94;
      if (showTag) tag.style.transform = `translate(-50%, -100%) translate(${((v.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * innerHeight).toFixed(1)}px)`;
    }
    if (showTag === tag.hidden) tag.hidden = !showTag;
    // stills: the engine freezes its loop for ?shot; draw once more with the letter in place
    if (!shotDone && params.has('shot') && window.__shotReady) {
      shotDone = true;
      if (mode === 'view') { climbPose(1); engine.camera.position.copy(end); engine.camera.lookAt(look); }
      engine.renderOnce?.();
      const info = engine.renderer.info.render;
      window.__paintnStats = { calls: info.calls, triangles: info.triangles }; // this frame, with the letter in place
      window.__paintnReady = true;
    }
  }
  requestAnimationFrame(frame);

  if (mode === 'view') { climbPose(1); engine.follow.fixed = { pos: end.clone(), look: look.clone() }; }
  if (mode === 'game' || mode === 'climb') {
    const wait = () => { if (engine.playing) begin(mode === 'game'); else setTimeout(wait, 100); };
    wait();
  }

  const handle = { hill, state, begin, get game() { return game; }, get busy() { return busy; }, status };
  window.__paintn = handle; // debugging and screenshot tooling, like window.__engine
  return handle;
}
