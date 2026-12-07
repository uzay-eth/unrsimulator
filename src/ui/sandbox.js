// Sandbox for src/ui with a fake engine api. URL params: scene=loading|title|hud|map|search|settings|about|help|bag|sets|looks|standing|error, mobile=1.
import { createUI } from './index.js';
import { TITLE, DISCLAIMER, CREDITS } from '../config.js';
import { EMOTES, EMOTE_LABELS, PHRASES } from '../../shared/protocol.js';
import { createFakeNet } from './fakenet.js';
import { createFakeHunt } from './fakehunt.js';

const q = new URLSearchParams(location.search);
const scene = q.get('scene') || 'title';
const isMobile = q.get('mobile') === '1' || matchMedia('(pointer: coarse)').matches;

// ---------- fake world (replaced by public/data/world.json when it exists)
function fakeWorld() {
  const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const buildings = [], roads = [], areas = [], places = [];
  const names = ['Morrill Hall', 'Mackay Stadium', 'Knowledge Center', 'Mathewson-IGT Knowledge Center', 'Jot Travis Student Union', 'Getchell Library', 'Fleischmann Agriculture', 'Lawlor Events Center', 'Ansari Business Building', 'Church Fine Arts', 'Mackay Science Hall', 'Palmer Engineering', 'Scrugham Engineering Mines', 'Thompson Building', 'Lincoln Hall', 'Manzanita Hall', 'Nevada Hall', 'Orvis School of Nursing', 'Joe Crowley Student Union', 'Hartman Hall'];
  let ni = 0;
  for (let gx = -4; gx <= 4; gx++) for (let gz = -6; gz <= 6; gz++) {
    const x0 = gx * 150 + 20, z0 = gz * 150 + 20;
    if (Math.abs(gx) <= 1 && Math.abs(gz) <= 1) continue; // quad
    const n = 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < n; i++) {
      const w = 30 + rnd() * 60, d = 25 + rnd() * 50, ox = x0 + rnd() * 50, oz = z0 + rnd() * 50;
      const inCampus = Math.abs(gx) <= 3 && Math.abs(gz) <= 4;
      const name = inCampus && rnd() < .28 && ni < names.length ? names[ni++] : null;
      const b = { id: 'w' + buildings.length, name, kind: 'yes', fp: [[ox, oz + d], [ox + w, oz + d], [ox + w, oz], [ox, oz]], base: 0, eave: 10, top: 12, roof: 'flat', campus: inCampus };
      buildings.push(b);
      if (name) places.push({ name, kind: 'building', x: ox + w / 2, z: oz + d / 2, ref: b.id });
    }
    if (rnd() < .2) areas.push({ id: 'p' + areas.length, kind: 'parking', ring: [[x0 + 80, z0 + 80], [x0 + 130, z0 + 80], [x0 + 130, z0 + 125], [x0 + 80, z0 + 125]], holes: [] });
  }
  for (let i = -5; i <= 5; i++) {
    roads.push({ id: 'rx' + i, kind: Math.abs(i) === 2 ? 'secondary' : 'residential', w: 8, pts: [[-1100, i * 150 + 10], [1100, i * 150 + 10]] });
    roads.push({ id: 'rz' + i, kind: i === 0 ? 'primary' : 'tertiary', w: 9, pts: [[i * 150 + 10, -1600], [i * 150 + 10, 1600]] });
  }
  for (let i = 0; i < 14; i++) roads.push({ id: 'f' + i, kind: i % 3 ? 'footway' : 'path', w: 2.5, pts: [[-300 + i * 40, -300], [-200 + i * 20, -100], [-100 + i * 30, 120], [-300 + i * 45, 300]] });
  roads.push({ id: 'steps', kind: 'steps', w: 2.5, pts: [[-60, 40], [-60, 80]] });
  areas.push({ id: 'quad', kind: 'lawn', name: 'The Quad', ring: [[-110, -120], [160, -120], [160, 150], [-110, 150]], holes: [] });
  areas.push({ id: 'lake', kind: 'water', name: 'Manzanita Lake', ring: [[380, -180], [470, -190], [520, -120], [470, -60], [390, -80]], holes: [] });
  areas.push({ id: 'pitch', kind: 'pitch', name: 'Greek Row Field', ring: [[-420, 200], [-340, 200], [-340, 260], [-420, 260]], holes: [] });
  places.push({ name: 'The Quad', kind: 'lawn', x: 25, z: 15 }, { name: 'Manzanita Lake', kind: 'water', x: 440, z: -120 }, { name: 'Greek Row Field', kind: 'pitch', x: -380, z: 230 }, { name: 'John Mackay Statue', kind: 'poi', x: -80, z: 0 }, { name: 'Wolf Pack Park', kind: 'poi', x: 200, z: 300 });
  return { version: 1, meta: { title: TITLE, bounds: { minX: -1100, maxX: 1100, minZ: -1600, maxZ: 1600 }, campus: [[-520, -640], [560, -640], [560, 620], [-520, 620]] }, buildings, roads, areas, places };
}

async function main() {
let world = null;
try {
  const r = await fetch('/data/world.json', { cache: 'no-cache' });
  if (r.ok && /json/.test(r.headers.get('content-type') || '')) world = await r.json();
} catch { /* no world yet */ }
const real = !!world;
if (!world) world = fakeWorld();
const AKA = { 'Mathewson-IGT Knowledge Center': ['Knowledge Center', 'KC'], 'Joe Crowley Student Union': ['Student Union', 'JCSU'], 'Mackay Mines': ['Mackay School of Mines'], 'William N Pennington Student Achievement Center': ['PSAC'] };
const places = world.places.map((p) => (AKA[p.name] ? { ...p, aka: AKA[p.name] } : p)).sort((a, b) => a.name.localeCompare(b.name));
document.title = 'UI sandbox (' + (real ? 'real world.json' : 'fake world') + ')';

// ---------- fake engine state
const log = document.getElementById('log');
const st = { x: 0, z: 0, heading: 0, mode: 'walk', t: 0, tele: null, timeOv: null, wxOv: null, joy: [0, 0], looks: 0 };
const cx0 = (world.places.find((p) => /quad|morrill/i.test(p.name)) || { x: 0, z: 0 });
const LOOK = { skin: [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0x5c3a21, 0xffdbac], hair: [0x2b1d14, 0x6a4e2e, 0xd9b26f, 0x9c3a22, 0x111111, 0xcfd2d6, 0x3b6ea5], hairStyle: ['short', 'long', 'bun', 'none'], top: [0x003366, 0xa7a9ac, 0xb03a2e, 0x2e7d4f, 0xf2c14e, 0x222222, 0xffffff, 0x6f4fb2], bottom: [0x2e3a4a, 0x6b5a45, 0x111111, 0x3d5a80, 0xa7a9ac], shoes: [0x222222, 0xeeeeee, 0xb03a2e, 0x003366], hat: ['none', 'cap', 'beanie'] };
const DEF = { skin: 0xc68642, hair: 0x2b1d14, hairStyle: 'short', top: 0x003366, bottom: 0x2e3a4a, shoes: 0x222222, hat: 'none' };
const hexs = (n) => '#' + n.toString(16).padStart(6, '0');
function paintAvatar(l) {
  const set = (id, c) => (document.getElementById(id).style.background = hexs(c));
  set('a-hair', l.hair); set('a-head', l.skin); set('a-top', l.top); set('a-bot', l.bottom); set('a-shoes', l.shoes);
  document.getElementById('a-hair').style.display = l.hairStyle === 'none' ? 'none' : '';
}
paintAvatar(DEF);

function renoHours() {
  if (st.timeOv != null) return st.timeOv;
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date());
  return +p.find((x) => x.type === 'hour').value % 24 + +p.find((x) => x.type === 'minute').value / 60;
}
const WX = { 0: ['Clear', 12], 2: ['Partly cloudy', 10], 3: ['Overcast', 8], 45: ['Fog', 3], 61: ['Rain', 6], 71: ['Snow', -2] };

const api = {
  title: TITLE, lookOptions: LOOK, defaultLook: DEF,
  onPlay(look) { window.__played = look; if (log) log.textContent = 'play ' + JSON.stringify(look); ui.showHUD(); },
  onLookChange(look) { paintAvatar(look); window.__look = look; },
  world, places,
  getPlayer: () => ({ x: st.x, z: st.z, heading: st.heading, mode: st.mode, speed: 0 }),
  teleportToPlace(p) { st.tele = p; st.x = p.x; st.z = p.z + 12; st.heading = Math.PI / 2; window.__teleported = p.name; },
  setMode(m) { st.mode = m; },
  setTimeOverride(h) { st.timeOv = h; window.__timeOv = h; },
  setWeatherOverride(w) { st.wxOv = w; },
  getAtmosphere() {
    const hours = renoHours(), code = st.wxOv ? st.wxOv.code : 0, [label, tempC] = WX[code] || WX[0];
    return { hours, isNight: hours < 6 || hours > 20, weather: { code, label, tempC, source: st.wxOv ? 'override' : 'live' } };
  },
  credits: [...CREDITS, DISCLAIMER], disclaimer: DISCLAIMER, isMobile,
  net: null, emotes: EMOTES, phrases: PHRASES, emoteLabels: EMOTE_LABELS,
  emote(name) { (window.__emotes = window.__emotes || []).push(name); },
  phrase(i) { (window.__phrases = window.__phrases || []).push(i); },
  talk() { window.__talked = (window.__talked || 0) + 1; ui.showDialogue(NPC); },
  input: {
    setJoystick(x, y) { st.joy = [x, y]; window.__joy = [x, y]; },
    setLook(dx, dy) { st.looks++; window.__looks = st.looks; window.__lastLook = [dx, dy]; },
    jump() { window.__jumps = (window.__jumps || 0) + 1; },
    toggleRun(on) { window.__run = on; },
  },
};

window.addEventListener('keydown', (e) => { window.__keys = (window.__keys || '') + e.key; });
// Part E fakes: look presets, progress, engine events, settings
{
  const look = q.get('style') === 'adventurer' ? { style: 'adventurer', cls: q.get('cls') || 'sage', colorway: +(q.get('cw') || 0), banner: +(q.get('banner') || 3) } : null;
  if (look) { try { localStorage.setItem('unr-sim-look-v1', JSON.stringify({ ...DEF, ...look })); } catch { /* ignore */ } }
  else if (q.get('style') === 'student') { try { localStorage.setItem('unr-sim-look-v1', JSON.stringify({ ...DEF, style: 'student', banner: +(q.get('banner') ?? -1) })); } catch { /* ignore */ } }
}
const progHandlers = new Map();
const PROG = { level: +(q.get('lv') || 7), xp: 96, xpToNext: 40 + 20 * +(q.get('lv') || 7), discovered: { buildings: 41, landmarks: 6, npcs: 3 }, totals: { buildings: 188, landmarks: 14, npcs: 10 },
  on(ev, cb) { if (!progHandlers.has(ev)) progHandlers.set(ev, new Set()); progHandlers.get(ev).add(cb); return () => progHandlers.get(ev).delete(cb); } };
api.progress = PROG;
api.events = new EventTarget();
const SETTINGS = { clickToMove: true, classicCamera: true, quickBar: true, targetSelect: true };
api.getSettings = () => ({ ...SETTINGS });
api.setSetting = (k, v) => { SETTINGS[k] = !!v; window.__settings = { ...SETTINGS }; };
api.select = (d) => { api.events.dispatchEvent(new CustomEvent('select', { detail: d })); };
api.follow = (t) => { window.__followed = t; api.events.dispatchEvent(new CustomEvent('follow', { detail: t ? { id: t.id } : null })); };
api.input.tapAt = (x, y) => { (window.__taps = window.__taps || []).push([x, y]); };
api.input.zoom = (d) => { window.__zoom = (window.__zoom || 0) + d; };
window.__fake = {
  levelup() { PROG.level++; PROG.xp = 0; PROG.xpToNext = 40 + 20 * PROG.level; for (const cb of progHandlers.get('levelup') || []) cb({ level: PROG.level }); },
  xp(amount, reason, detail) { PROG.xp += amount; for (const cb of progHandlers.get('xp') || []) cb({ amount, reason, detail }); },
  select(d) { api.select(d); },
};
const NPC = { id: 'guide', name: 'Casey, campus tour guide', role: 'Tour guide', lines: ['Welcome to Morrill Hall! It is the oldest building on this campus: it opened in 1887.', 'The Quad in front of you is where students gather on sunny afternoons.', 'If you want a view of the whole campus, walk up to the Knowledge Center next.'] };
const ui = createUI(document.getElementById('root'), api);
window.__fakeNote = 'part E fakes installed';
// fake net for the social UI: ?net=off|alone|online|retry  &players=N  &chat=1 &pm=1 &signed=1 &later=1 (features switch on after 2.5 s)
{
  const mode = q.get('net') || 'online';
  api.net = createFakeNet({ mode, players: +(q.get('players') || 12), chat: q.get('chat') === '1', pm: q.get('pm') === '1', stream: q.get('stream') === '1', signin: q.get('signin') === '1', signed: q.get('signed') === '1', later: q.get('later') === '1', traffic: q.get('traffic') !== '0', player: () => st, center: cx0 });
  window.__net = api.net;
}
// fake hunt: ?hunt=off|empty|half|set|all  &season=points|first|none  &standing=entries|empty|error  &signin=1 (sign-in offered)  &me=far  &seasontext=...
{
  const scn = q.get('scene');
  const mode = q.get('hunt') || (['help', 'bag', 'standing', 'sets', 'looks'].includes(scn) ? 'half' : 'off');
  if (mode !== 'off') {
    const fh = createFakeHunt({ bag: mode, season: q.get('season') || 'points', standing: q.get('standing') || 'entries', me: q.get('me'), nosets: q.get('nosets') === '1', seasonText: q.get('seasontext') || '' }, api.net);
    api.hunt = fh.hunt; window.__hunt = fh.hooks;
  }
}
window.__ui = ui; window.__api = api; window.__NPC = NPC;

let last = performance.now();
st.x = cx0.x + 60; st.z = cx0.z;
function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now; st.t += dt;
  if (!st.tele && !q.get('freeze')) {
    const a = st.t * 0.25, R = 70;
    st.x = cx0.x + Math.cos(a) * R; st.z = cx0.z + Math.sin(a) * R;
    st.heading = -a - Math.PI / 2 + Math.PI; // tangent in frame convention (0 = east, +pi/2 = north)
  }
  ui.update(dt);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// ---------- scenes
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
if (scene === 'loading') {
  ui.setProgress(0.18, 'Reading the campus map'); await settle(500); ui.setProgress(0.55, 'Shaping the terrain');
  window.__shotReady = true;
} else if (scene === 'error') {
  ui.showError('Your browser does not support <b>WebGL 2</b>, which this game needs.<br><br>Try a recent version of Chrome, Edge, Firefox or Safari, and make sure hardware acceleration is on.');
  window.__shotReady = true;
} else {
  for (let i = 1; i <= 5; i++) { ui.setProgress(i / 5, ['Reading the campus map', 'Shaping the terrain', 'Raising buildings', 'Planting trees', 'Ready'][i - 1]); await settle(30); }
  ui.showTitle();
  if (scene !== 'title') {
    await settle(200);
    document.querySelector('.btn-play').click();
    await settle(500);
    if (scene === 'map') ui.openMap();
    else if (scene === 'search') ui.openMap({ focusSearch: true });
    else if (scene === 'settings') document.querySelector('.hud-tools .tool-settings').click();
    else if (scene === 'about') document.querySelector('.hud-tools .tool-about').click();
    else if (scene === 'help') ui.openHelp(q.get('tab') || undefined);
    else if (scene === 'bag' || scene === 'sets' || scene === 'looks') ui.openBag(scene === 'bag' ? (q.get('tab') || 'things') : scene);
    else if (scene === 'standing') ui.openStanding();
  }
  await settle(900);
  window.__shotReady = true;
}
}
main();
