import { setNpcDialogHost } from './npcdialog/host.js'; // first on purpose: its key listener must be added before any other (src/npcdialog/host.js)
import { FIRST_YEAR } from './config.js'; // @first-year
import { TITLE, CREDITS, DISCLAIMER, SNOWBALL, SOCIAL_MENU, PAINT_N, PWA, UI_CALM, BROOM, MMO, ONBOARD } from './config.js';
import { TRAILHEAD_PLACE, paintNOn, bootPaintN } from './paintn/place.js';
import { createUI } from './ui/index.js';
import { Engine, LOOK_OPTIONS, DEFAULT_LOOK } from './engine/engine.js';
import { colorwayColors } from './costume/palettes.js';
import { EMOTES, EMOTE_LABELS, PHRASES, CLASSES, BANNERS, STYLES, COLORWAYS } from '../shared/protocol.js';
import { installPhoto } from './photo/boot.js';
import { lifeOn } from './life/switch.js';
import { createSingleTabGuard, makeTabId } from './net/single-tab.js';
import { hasStoredSession } from './net/link.js';
import { resolvePresenceUrl } from './net/index.js';
import { settleOwnerAtStart, watchOtherPages, watchOwner } from './onboard/owner.js';
import { initFunnel, funnelAttachNet, funnelFail, funnelWorldReady } from './funnel/index.js';
import { probePlayFirst } from './playfirst/flag.js';
import { attachCampusGuideSwitch, installCampusGuide } from './campusguide/switch.js'; // tiny; the Guide itself is a lazy chunk

const bootStartMs = performance.now(); // the first-session funnel's load time starts here (src/funnel)

document.title = TITLE;
const params = new URLSearchParams(location.search);
// Shared browsers (fix/quest-save-signout): before anything reads the quest, experience or First Year saves, put aside
// the previous person's (an account that signed out here, or whose session is gone); from now on this page stops
// writing them as soon as another page of this browser hands them to someone else. A build without a server can tell
// nothing about sessions and touches nothing.
let ownerPage = null, presenceUrl = null;
try {
  presenceUrl = resolvePresenceUrl();
  ownerPage = settleOwnerAtStart(localStorage, { hasSession: presenceUrl ? hasStoredSession(presenceUrl, localStorage) : null });
  watchOtherPages(ownerPage);
} catch (e) { console.error('owner', e); }
const uiRoot = document.getElementById('ui');
const webgl2 = hasWebGL2(); // asked once, here, before anything lazy is requested: a browser that cannot play fetches none of it (issue #181)
const calmUI = webgl2 && (params.get('ui') === 'calm' || (UI_CALM && params.get('ui') !== 'off')) ? import('./ui/calm/index.js') : null; // src/ui/calm: lazy, fetched only while the switch is on
// src/econ: lazy, and built only while VITE_ECON=1. Decided at the top level on purpose: Rollup keeps every statement inside
// a try block (boot's), so an import() guarded there would still emit the chunk; a false constant here drops it from the
// build. Nothing is imported while the module is evaluated: the function runs in boot(), after the WebGL 2 check.
const econUI = import.meta.env.VITE_ECON === '1'
  ? () => import('./econ/index.js')
  : null;
// The ECON market (VITE_ECON_MARKET=1, which also needs VITE_ECON=1): its own lazy chunk, decided here for the same reason,
// and fetched by src/econ only once the server says the market is on.
const econMarketUI = import.meta.env.VITE_ECON === '1' && import.meta.env.VITE_ECON_MARKET === '1'
  ? () => import('./econ/market-index.js')
  : null;
// src/broom (the Broom Master: broom woods and +0..+9 upgrades): lazy, and built only while VITE_BROOM_UPGRADES=1; decided
// here at the top level for the same reason. Fetched only when broom flight itself is on.
const broomUI = import.meta.env.VITE_BROOM_UPGRADES === '1'
  ? () => import('./broom/index.js')
  : null;

// src/wardrobe (VITE_WARDROBE=1, which also needs VITE_ECON=1): the wear slots at the top of the Bag and the season's
// stall. Its own lazy chunk, decided here for the same reason; installed after ECON (it reads api.econ).
const wardrobeUI = import.meta.env.VITE_ECON === '1' && import.meta.env.VITE_WARDROBE === '1'
  ? () => import('./wardrobe/index.js')
  : null;
// src/pets (VITE_PETS=1, which also needs VITE_ECON=1): companion pets, Bag pet tiles, HUD badge and 3D companions.
const petsUI = import.meta.env.VITE_ECON === '1' && import.meta.env.VITE_PETS === '1'
  ? () => import('./pets/index.js')
  : null;
// src/errands (the five campus professors as daily errand givers; needs VITE_QUADHUB=1 and VITE_ECON=1): its own lazy
// chunk, decided here at the top level for the same reason, so a VITE_PROF_ERRANDS=0 build drops src/errands/ to 0 bytes.
const profErrandsUI = import.meta.env.VITE_ECON === '1' && import.meta.env.VITE_QUADHUB === '1' && import.meta.env.VITE_PROF_ERRANDS === '1'
  ? () => import('./errands/index.js')
  : null;
// src/quadfun (Quad Attractions: Photo Booth, Claw Machine, Food Truck, Busker; needs VITE_QUADHUB=1): lazy chunk cut when VITE_QUAD_FUN!=1 // @quadfun
const quadFunUI = import.meta.env.VITE_QUADHUB === '1' && import.meta.env.VITE_QUAD_FUN === '1' // @quadfun
  ? () => import('./quadfun/index.js') // @quadfun
  : null; // @quadfun
// src/golem (VITE_SNOW_GOLEM=1): Giant Snow Golem world event on The Quad (3D boss, shockwave VFX, HUD, minimap marker).
const golemUI = import.meta.env.VITE_SNOW_GOLEM === '1'
  ? () => import('./golem/index.js')
  : null;

function hasWebGL2() {
  // a build's first script (src/gl-gate.js) has already asked, before it let the early requests start; a page without
  // it (the dev server, or the file did not load) asks here
  window.__unrBooted = true; // from here on a late gate script does nothing (the game requests its files itself)
  if (typeof window.__unrWebGL2 === 'boolean') return window.__unrWebGL2;
  try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch { return false; }
}

let engine = null;
const api = {
  title: TITLE,
  lookOptions: LOOK_OPTIONS,
  defaultLook: DEFAULT_LOOK,
  credits: [...CREDITS, DISCLAIMER],
  disclaimer: DISCLAIMER,
  isMobile: matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
  world: null,
  places: [],
  onPlay(look) {
    if (!engine || sessionReplaced) return;
    if (look) engine.setLook(look);
    engine.start();
    ui.showHUD();
  },
  onLookChange(look, opts) { engine?.setLook(look, opts); },
  getPlayer() { const p = engine?.ctx?.getPlayer(); return p ? { x: p.x, z: p.z, heading: p.heading, mode: p.mode } : { x: 0, z: 0, heading: 0, mode: 'walk' }; },
  teleportToPlace(place) { engine?.teleportToPlace(place); },
  setMode(mode) { engine?.setMode(mode); }, // 'walk' | 'bike' | 'horse'
  setTimeOverride(h) { if (!engine) return; engine.timeOverride = h; engine.atmosphere.setTimeOverride(h); engine.events.dispatchEvent(new CustomEvent('timeoverride', { detail: { hours: h } })); },
  setWeatherOverride(w) { engine?.atmosphere.setWeatherOverride(w); },
  getAtmosphere() { return engine?.atmosphere?.getState() || null; },
  input: null,
  colorwayColors: (cls, i) => colorwayColors(cls, i), // [main, accent] for the customiser chips
};

const ui = createUI(uiRoot, api);
// The anonymous first-session funnel (src/funnel): silent unless the server advertises it (FUNNEL_STATS=1). Storage that
// cannot be reached is no error; nothing is written unless the server says the funnel is on.
try {
  let ls = null, ss = null;
  try { ls = localStorage; } catch { ls = null; }
  try { ss = sessionStorage; } catch { ss = null; }
  let hasSession = false;
  try { hasSession = !!presenceUrl && hasStoredSession(presenceUrl, ls); } catch { hasSession = false; }
  const funnel = initFunnel({
    presenceUrl, isMobile: api.isMobile, storage: ls, tabStorage: ss, hasSession, bootStartMs,
    fetch: typeof fetch === 'function' ? fetch.bind(window) : null, WS: typeof WebSocket === 'function' ? WebSocket : null,
    location, crypto: window.crypto,
  });
  funnel?.probeHealth?.();
} catch (e) { console.error('funnel', e); }
// PLAY_FIRST (docs/designs/play-first.md): ask GET /health once, so the Welcome card knows before the socket speaks.
// Never throws, never waited on.
try { probePlayFirst({ presenceUrl, location, fetch: typeof fetch === 'function' ? fetch.bind(window) : null }); } catch (e) { console.error('playfirst', e); }
const tabId = makeTabId();
let sessionReplaced = false;
let tabGuard = null;
function handleSessionReplaced() {
  if (sessionReplaced) return;
  sessionReplaced = true;
  tabGuard?.dispose?.();
  engine?.haltForReplaced?.();
  ui.showSessionReplaced();
}
const pwa = webgl2 && PWA.app ? import('./pwa/index.js').then((m) => m.initPwa(uiRoot)).catch(() => null) : null; // src/pwa: lazy, off the first frame; not even fetched while the app is off (VITE_PWA)

async function boot() {
  if (!webgl2) {
    funnelFail('webgl_unsupported');
    ui.showError(`<p><strong>This 3D campus needs WebGL 2.</strong></p><p>Your browser or device does not support it.</p>
      <p>Try a current version of Chrome, Edge, Firefox or Safari (iOS 15+), and make sure hardware acceleration is turned on.</p>`);
    return;
  }
  tabGuard = createSingleTabGuard({ tabId, onReplaced: handleSessionReplaced });
  try {
    const snowOn = params.has('snow') ? params.get('snow') !== '0' : SNOWBALL;
    const snowP = snowOn ? import('./snow/index.js') : null;
    snowP?.catch(() => {});
    const bp = params.get('broom');
    const broomOn = bp === '0' || bp === 'off' ? false : bp === '1' || bp === 'on' || bp === 'true' ? true : BROOM;
    const flyP = broomOn ? import('./fly/index.js') : null;
    flyP?.catch(() => {});
    const broomUpP = broomUI && broomOn ? broomUI() : null;
    broomUpP?.catch(() => {});
    const onboardParam = params.get('onboard');
    const onboardOn = onboardParam === '1' || onboardParam === 'true' || (ONBOARD && onboardParam !== '0' && onboardParam !== 'off');
    let preOnboardBody = null;
    if (onboardOn) { try { preOnboardBody = localStorage.getItem('unr-real-body-v1'); } catch { /* private mode */ } }
    const onboardUI = onboardOn ? import('./onboard/index.js') : null; // src/onboard: lazy, fetched only while VITE_ONBOARD=1 or ?onboard=1
    onboardUI?.catch(() => {});
    const yearP = FIRST_YEAR ? import('./year/index.js') : null; // @first-year
    yearP?.catch(() => {}); // @first-year
    const mmoP = MMO ? import('./mmo/index.js') : null;
    mmoP?.catch(() => {});
    const acadP = import.meta.env.VITE_YEAR_LABELS === '1' ? import('./year/academics/index.js') : null;
    acadP?.catch(() => {});
    const econP = econUI ? econUI() : null;
    econP?.catch(() => {});
    const wardrobeP = econP && wardrobeUI ? wardrobeUI() : null;
    wardrobeP?.catch(() => {});
    const petsP = econP && petsUI ? petsUI() : null;
    petsP?.catch(() => {});
    const golemP = golemUI ? golemUI() : null;
    golemP?.catch(() => {});
    if (sessionReplaced) return;
    const snowMod = snowP ? await snowP : null;
    snowMod?.installSnowSocketHook();
    if (sessionReplaced) return;
    engine = new Engine(document.getElementById('app'), params, { tabId });
    api.input = engine.input.api();
    api.emotes = EMOTES; api.phrases = PHRASES; api.emoteLabels = EMOTE_LABELS;
    api.emote = (name) => engine.doEmote(name);
    api.phrase = (i) => engine.doPhrase(i);
    api.talk = () => engine.talk();
    setNpcDialogHost({ root: uiRoot, isMobile: api.isMobile, getPlayer: () => engine.player }); // where the conversation box mounts on first use
    if (params.has('npcdlg')) import('./npcdialog/index.js').then((m) => { window.__npcdialog = m; }).catch((e) => console.error('npcdialog', e)); // layout checks open the box directly
    engine.events.addEventListener('modechange', (e) => api.onModeChange?.(e.detail.mode));
    ui.setProgress(0.01, 'Starting up');
    await engine.load((f, label) => ui.setProgress(f, label));
    if (sessionReplaced) { engine.haltForReplaced(); return; }
    funnelAttachNet(engine.net); // before the net connects (title screen or Play): funnel_cfg turns the funnel on
    attachCampusGuideSwitch(engine.net); // likewise: latches the server's cg_cfg for src/campusguide (installed below)
    // signing out, or signing in as someone else, starts the page again on a clean save (src/onboard/owner.js); the net
    // is made in load() and connects only later (title screen or Play), so no account frame has arrived yet
    // a sign-in whose session has no room to be kept (storage full) does not restart the page: it would come back as the
    // guest's every time; the player is told instead
    watchOwner(engine.net, {
      page: ownerPage, reload: () => location.reload(),
      sessionKept: () => !!presenceUrl && hasStoredSession(presenceUrl, localStorage),
      onNoRoom: () => ui.showToast('Your browser storage is full, so this sign-in cannot be kept here. Free up some site storage, then sign in again.'),
    });
    const flyMod = flyP ? await flyP : null;
    if (sessionReplaced) { engine.haltForReplaced(); return; }
    engine.net?.on?.('stopped', (ev) => {
      if (ev && (ev.code === 'session_replaced' || ev.code === 'replaced')) handleSessionReplaced();
    });
    if (engine.net?.stopped === 'session_replaced' || engine.net?.stopped === 'replaced') { handleSessionReplaced(); return; }
    api.world = engine.world;
    api.net = engine.net;
    api.progress = engine.progress;
    api.hunt = engine.hunt?.api || null; // docs/HUNT.md client seams
    api.events = engine.events;
    if (SOCIAL_MENU) api.attachSocial = hud => import('./ui/social/index.js').then(m => m.install(engine, api, ui, hud));
    api.getSettings = () => ({ ...engine.settings });
    api.setSetting = (k, v) => engine.setSetting(k, v);
    api.select = (t) => engine.select(t);
    api.follow = (t) => engine.followTarget(t);
    api.classes = CLASSES; api.banners = BANNERS; api.styles = STYLES; api.colorways = COLORWAYS;
    // search: one row per real place. Aliases students use become `aka`; OSM duplicates (same ref, or the same
    // name within 150 m) are merged into one row.
    const AKA = { 'Mackay Mines': ['Mackay School of Mines'], 'John Mackay': ['John Mackay Statue'], 'Lawlor Events Center': ['Lawlor'],
      'William N Pennington Student Achievement Center': ['Pennington Student Achievement Center', 'PSAC'],
      'Mathewson-IGT Knowledge Center': ['Knowledge Center', 'KC'], 'Joe Crowley Student Union': ['Student Union', 'JCSU'],
      'E. L. Wiegand Fitness Center': ['Wiegand Fitness Center', 'Fitness Center'], 'Fleischmann Planetarium': ['Planetarium'] };
    const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const merged = [];
    for (const p of engine.world.places) {
      const dup = merged.find((q) => (p.ref && q.ref === p.ref) || (norm(q.name) === norm(p.name) && Math.hypot(q.x - p.x, q.z - p.z) < 150));
      if (dup) { if (norm(dup.name) !== norm(p.name)) dup.aka = [...new Set([...(dup.aka || []), p.name])]; if (!dup.ref && p.ref) dup.ref = p.ref; continue; }
      merged.push({ ...p, aka: [...(AKA[p.name] || [])] });
    }
    if (paintNOn(PAINT_N, params)) merged.push(TRAILHEAD_PLACE); // night/paint-n: the trailhead on the map and in search
    // ECON (VITE_ECON=1 builds only; folded away otherwise): the bookstore counter in the Joe, where Skill Books are sold
    if (import.meta.env.VITE_ECON === '1') merged.push({ name: 'Bookstore counter', kind: 'poi', x: 3.46, z: -176.98, aka: ['Bookstore', 'Sell Skill Books', 'Joe bookstore'] });
    api.places = merged.sort((a, b) => a.name.localeCompare(b.name));
    if (import.meta.env.VITE_ECON === '1' && import.meta.env.VITE_ECON_MARKET === '1') econP?.then((m) => { const mp = m.marketPlace?.(); if (mp) { api.places.push(mp); api.places.sort((a, b) => a.name.localeCompare(b.name)); } }, () => {}); // the Market board: the one shared place entry (shared/econ.js MARKET_PLACE), added when the ECON chunk has loaded (boot never waits for it here; this runs before boot's own await of econP below, so before the HUD and map are built)
    if (snowMod) {
      const snow = snowMod.createSnowSystem(engine, api);
      api.snow = snow.api;
      const baseStep = engine.step.bind(engine);
      engine.step = (dt) => { baseStep(dt); snow.update(dt); };
    }
    if (flyMod) {
      const fly = flyMod.createFlySystem(engine, api);
      api.fly = fly.api;
      const baseStep = engine.step.bind(engine);
      engine.step = (dt) => { baseStep(dt); fly.update(dt); };
    }
    if (sessionReplaced) { engine.haltForReplaced(); return; }
    engine.run(ui);
    if (FIRST_YEAR) (await yearP).installYear(engine, api); // @first-year
    if (paintNOn(PAINT_N, params)) bootPaintN(engine, ui, api); // night/paint-n: lazy chunk; must stay before the HUD is built
    window.__engine = engine; // debugging and screenshot tooling
    window.__ui = ui;
    window.__photo = installPhoto(engine, api, uiRoot); // src/photo: spot links (?s=), the P key and the HUD camera button
    if (mmoP) await mmoP.then((m) => m.installMmo(engine, api, ui)).catch((e) => console.error('mmo', e)); // src/mmo: lazy, fetched only while VITE_MMO=1
    if (acadP) await acadP.then((m) => m.installAcademics(engine, api, ui)).catch((e) => console.error('academics', e)); // lazy, compiled & fetched only while VITE_YEAR_LABELS=1
    if (sessionReplaced) { engine.haltForReplaced(); return; }
    if (econP) await econP.then((m) => m.installEcon(engine, api, ui, { loadMarket: econMarketUI })).catch((e) => console.error('econ', e)); // after academics (it reads api.academics); never on a replaced tab (the halt above)
    if (wardrobeP && api.econ) await wardrobeP.then((m) => m.installWardrobe(engine, api, ui)).catch((e) => console.error('wardrobe', e)); // after ECON: the Bag's wear slots and the season's stall
    if (broomUpP) await broomUpP.then((m) => m.installBroom(engine, api, ui)).catch((e) => console.error('broom', e)); // after econ (the Bag) and mmo (its window stack); never on a replaced tab
    if (petsP && api.econ) await petsP.then((m) => m.installPets(engine, api, ui)).catch((e) => console.error('pets', e)); // after econ, wardrobe and broom: companion pets, HUD badge and Bag tiles
    if (golemP) await golemP.then((m) => m.installGolem(engine, api, ui)).catch((e) => console.error('golem', e)); // Giant Snow Golem world event on The Quad
    if (calmUI) await calmUI.then((m) => m.installCalm(engine, api, ui, uiRoot)).catch((e) => console.error('calm', e));
    if (onboardUI) await onboardUI.then((m) => m.installOnboard(engine, api, ui, uiRoot, params, { preBody: preOnboardBody })).catch((e) => console.error('onboard', e));
    // real look: Play becomes usable when the player's realistic body is ready, or after 2.5 s (then it fades in)
    await playerBodyReady(engine, 2500);
    if (sessionReplaced) { engine.haltForReplaced(); return; }
    funnelWorldReady(); // the campus is loaded and playable: the funnel's world_ready and load time
    if (params.has('play') || params.has('cam')) {
      // ?look=adventurer:<class>:<colourway>:<banner>  or  ?look=student  (screenshots and testing)
      if (params.has('look')) {
        const [, , , bn] = params.get('look').split(':');
        engine.setLook({ ...DEFAULT_LOOK, style: 'student', cls: 'warden', colorway: 0, hat: 'none', saddle: -1, banner: bn === undefined ? -1 : Number(bn) });
      }
      engine.start();
      if (params.get('hud') !== '0') ui.showHUD();
      else uiRoot.style.display = 'none'; // clean frames for fixed-camera screenshots
    } else {
      ui.showTitle();
    }
    // Defer non-critical ambient/seasonal extras until after the first playable frame has painted
    setTimeout(async () => {
      if (sessionReplaced || engine?.halted) return;
      if (lifeOn(params)) import('./life/index.js').then((m) => m.startLife(engine, params)).catch((e) => console.error('life', e));
      if (import.meta.env.VITE_XMAS === '1') await import('./xmas/index.js').then((m) => m.installXmas(engine, api, ui, uiRoot, params)).catch((e) => console.error('xmas', e)); // @xmas
      // The Quad market: these lines are cut from any build without VITE_QUADHUB=1 (vite.config.js), so such a build has none of it; ?hub=0 turns it off for one page // @quadhub
      if (import.meta.env.VITE_QUADHUB === '1') await import('./quadhub/index.js').then((m) => m.installQuadHub(engine, api, ui, uiRoot, params)).catch((e) => console.error('quadhub', e)); // @quadhub
      // Professor errands: right after the Quad market, so the square it vacates and the professors it spawns are decided together; this line is cut from any build without VITE_PROF_ERRANDS=1 (vite.config.js) // @proferrands
      if (profErrandsUI) await profErrandsUI().then((m) => m.installProfErrands(engine, api, ui, uiRoot, params)).catch((e) => console.error('errands', e)); // @proferrands
      // Quad attractions: right after Quad market & errands so HUB_FREE_SPOTS and minimap markers compose cleanly; cut without VITE_QUAD_FUN=1 // @quadfun
      if (quadFunUI) await quadFunUI().then((m) => m.installQuadFun(engine, api, ui, uiRoot, params)).catch((e) => console.error('quadfun', e)); // @quadfun
      try { installCampusGuide(engine, api, ui, uiRoot, params); } catch (e) { console.error('campusguide', e); } // Sage + chat help: nothing until the server's cg_cfg
      if (import.meta.env.VITE_SEASON_SANTA === '1') await import('./season/index.js').then((m) => m.installSeason(engine, api, ui, uiRoot, params)).catch((e) => console.error('season', e)); // Santa's sleigh
    }, 250);
  } catch (e) {
    console.error(e);
    funnelFail('asset_error');
    ui.showError(`<p><strong>Something went wrong while loading.</strong></p><p>${String(e.message || e).replace(/[<>&]/g, '')}</p><p>Reload the page to try again.</p>`);
  }
}
/** Resolves when the player's realistic body is on screen (real look), or after `capMs`; at once in other looks. */
function playerBodyReady(eng, capMs) {
  const rp = eng?.avatar?.object?.userData?.realPeople;
  if (!rp?.ready) return Promise.resolve();
  return Promise.race([rp.ready, new Promise((r) => setTimeout(r, capMs))]);
}
boot();
