// Client presence layer (owner: C1). Contract: docs/PROTOCOL.md "Client net API".
// createNet(ctx, { url, look }) -> net. With no url nothing happens at all: state 'off', no socket, no meshes, no timers.
import { createLink } from './link.js';
import { createRemotes } from './render.js';
import { createOverlay } from './overlay.js';

const ECON_EXT = !!(import.meta.env && import.meta.env.VITE_ECON === '1'); // econ_* frames go out only from a VITE_ECON=1 build
const BROOM_EXT = !!(import.meta.env && import.meta.env.VITE_BROOM_UPGRADES === '1'); // broom_* frames (the Broom Master) go out only from a VITE_BROOM_UPGRADES=1 build
const SEASON_EXT = !!(import.meta.env && import.meta.env.VITE_SEASON_SANTA === '1'); // season_* frames go out only from a VITE_SEASON_SANTA=1 build
const PET_EXT = !!(import.meta.env && import.meta.env.VITE_PETS === '1'); // pet_* frames (companion pets) go out only from a VITE_PETS=1 build
const ERRAND_EXT = !!(import.meta.env && import.meta.env.VITE_PROF_ERRANDS === '1'); // errand_* frames go out only from a VITE_PROF_ERRANDS=1 build
const QUADFUN_EXT = !!(import.meta.env && import.meta.env.VITE_QUAD_FUN === '1'); // qf_* frames (Quad attractions) go out only from a VITE_QUAD_FUN=1 build
const GOLEM_EXT = !!(import.meta.env && import.meta.env.VITE_SNOW_GOLEM === '1'); // golem_* frames (Giant Snow Golem) go out only from a VITE_SNOW_GOLEM=1 build

// ?server=ws://host:port/ws (runtime) overrides VITE_PRESENCE_URL (build time); neither means offline.
// Security (review finding #2): a link like `?play&server=wss://evil/ws` must not be able to point a production build at
// someone else's server. Two layers:
//   1. link.js scopes the stored session token per server origin, so a token is only ever sent back to the origin
//      that issued it (a foreign server never sees it).
//   2. here: a `?server=` that differs from the build-time VITE_PRESENCE_URL is honoured only in a dev build, or in a
//      build WITHOUT a built-in server when it points at a loopback / private address (localhost, 127/8, ::1, 10/8,
//      172.16/12, 192.168/16, 100.64/10 tailnet). A build with a built-in server (the public site) ignores it.
export function resolvePresenceUrl() {
  let q = null, built = null, dev = false;
  try { q = new URLSearchParams(location.search).get('server'); } catch { /* not in a browser */ }
  try { built = import.meta.env?.VITE_PRESENCE_URL || null; dev = !!import.meta.env?.DEV; } catch { built = null; }
  return pickPresenceUrl(q, built, dev);
}
export function pickPresenceUrl(query, built, dev) {
  const b = validUrl(built), o = validUrl(query);
  if (!o) return b;
  if (o === b || dev) return o;
  // launch: a build with a built-in server (the public site) ignores ?server= completely; only a local test build
  // without one may be pointed at a loopback / private / tailnet address
  if (!b && isPrivateHost(new URL(o).hostname)) return o;
  try { console.warn('[net] ?server= ignored: only a loopback or private address may override the built-in server'); } catch { /* ignore */ }
  return b;
}
export function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some((x) => x > 255)) return false;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}
function validUrl(u) {
  if (typeof u !== 'string' || !u) return null;
  try { const p = new URL(u); return p.protocol === 'ws:' || p.protocol === 'wss:' ? p.href : null; } catch { return null; }
}

export function createNet(ctx, opts = {}) {
  const url = validUrl(opts.url === undefined ? resolvePresenceUrl() : opts.url);
  let look = opts.look || null;
  let localName = null;
  let lookEdited = false;
  let visitorMode = false;
  const link = createLink({
    url,
    tabId: opts.tabId,
    getLook: () => look,
    getLevel: () => ctx.progress?.level ?? 1,
    getName: () => localName,
    getLookEdited: () => lookEdited,
    getVisitor: () => visitorMode,
  });
  let remotes = null;
  let remotesHidden = false;
  let disposed = false;
  // the 2D overlay (names, bubbles, NPC tags) is independent of the online 3D layer: it also draws offline
  let overlay, overlayTried = false;
  const getOverlay = () => {
    if (!overlayTried && !disposed) { overlayTried = true; try { overlay = createOverlay(ctx, link, net); } catch (e) { console.error('[net] overlay', e); overlay = null; } }
    return overlay;
  };
  const NO_NAMES = [];

  const ensureRemotes = () => {
    if (!remotes && !disposed) {
      remotes = createRemotes(ctx, link, getOverlay());
      if (remotesHidden) remotes.setHidden(true);
    }
  };
  link.on('state', (s) => { if (s === 'online') ensureRemotes(); });
  link.on('name', (m) => { if (m?.ok === true && typeof m.name === 'string') localName = m.name; });
  link.on('profile', (p) => { if (p?.cleared) localName = null; else if (typeof p?.name === 'string') localName = p.name; });
  link.on('auth', (m) => {
    if (m?.state === 'signed_out') localName = null;
    else if (m?.state === 'signed_in') {
      visitorMode = false;
      if (typeof m.account?.name === 'string' && link.name === m.account.name && localName !== link.name) {
        localName = null;
      }
    }
  });
  link.on('nameStatus', (ev) => { if (ev?.rejected) localName = null; else if (localName !== null && typeof ev?.name === 'string') localName = ev.name; });

  const net = {
    get state() { return link.state; },
    get tabId() { return link.tabId; },
    get stopped() { return link.stopped; },
    get selfId() { return link.selfId; },
    get name() { return link.state === 'online' ? (link.name || localName) : (localName || link.name); },
    get count() { return link.state === 'online' ? link.count : 1; },
    get features() { return link.features; },
    get weather() { return link.weather; },
    get hunt() { return link.hunt; },          // docs/HUNT.md client seams: { on, season, bag, finds, pick, requestBag, requestStanding }     // server-relayed reading or null (docs/LAUNCH.md)
    get players() { return link.players; },
    get sent() { return link.sent; },          // the last position the server got, and the jumps between two it got (src/mmo walk)
    get sentJumps() { return link.sentJumps; },
    get url() { return url; },
    get level() { return link.level; },
    get banners() { return link.banners; },   // { [bannerIndex]: n } from the server's count message, or null
    get student() { return link.student; },   // {gate, student} from the server while STUDENT_GATE=1, else null (src/ui/social/student.js)
    showOwnTag: false,                         // draw a name tag over the local player too
    selfAcademic: null,                        // wave 3 YEAR: { dept, standing, sim: false } when VITE_YEAR_LABELS=1
    petTags: null,                             // PETS: optional () => [{ x, y, z, text, own, d2 }] for subtle pet nameplates
    get onCorrection() { return link.onCorrection; },
    set onCorrection(fn) { link.onCorrection = typeof fn === 'function' ? fn : null; },
    chat: link.chat,
    auth: link.auth,
    on: link.on,
    connect() { link.connect(); },
    close() { link.close(); },
    replaceLocally() { link.replaceLocally(); },
    sendState(player) { link.sendState(player); },
    teleport(x, z) { link.teleport(x, z); },
    emote(name) { return link.emote(name); },
    phrase(i) { return link.phrase(i); },
    // src/mmo (MMO_ENABLED), src/year/academics (YEAR_ENABLED) and src/econ (ECON_ENABLED; only in a VITE_ECON=1 build). Replies of all
    // three (mmo_*, year_*, econ_*) are not link.js cases: they reach every net.on('message') listener, which picks its own prefix.
    sendExt(obj) { return !!obj && typeof obj.t === 'string' && (obj.t.startsWith('mmo_') || obj.t.startsWith('year_') || (ECON_EXT && obj.t.startsWith('econ_')) || (BROOM_EXT && obj.t.startsWith('broom_')) || (SEASON_EXT && obj.t.startsWith('season_')) || (PET_EXT && obj.t.startsWith('pet_')) || (ERRAND_EXT && obj.t.startsWith('errand_')) || (QUADFUN_EXT && obj.t.startsWith('qf_')) || (GOLEM_EXT && obj.t.startsWith('golem_'))) && link.state === 'online' && !!link.send(obj); },
    setBroom(on) { return link.state === 'online' && link.send({ t: 'broom', on: !!on }); },
    ownLook() { return look; },
    setLevel(level) { link.setLevel(level); },
    setLook(l) { if (l) look = l; link.setLook(); },
    setLocalName(n) { localName = typeof n === 'string' && n.trim() ? n.slice(0, 64) : null; },
    setName(n) {
      if (link.state !== 'online') {
        if (typeof n === 'string' && n.trim()) localName = n.slice(0, 64);
        return false;
      }
      return link.setName(n);
    },
    setLookEdited(v) { lookEdited = !!v; },
    setVisitor(v) { visitorMode = !!v; },
    get visitor() { return visitorMode; },
    setRemotesHidden(v) { remotesHidden = !!v; remotes?.setHidden?.(remotesHidden); },
    get remotesHidden() { return remotesHidden; },
    update(dt, camera) {
      if (remotes) remotes.update(dt, camera);
      else if (!disposed && camera) getOverlay()?.draw(camera, performance.now(), NO_NAMES);
    },
    // debug / RESULT numbers
    debugRemotes() { return remotes ? remotes.debug() : []; },
    get _dancePhaseFor() { return link._dancePhaseFor || null; },
    set _dancePhaseFor(fn) { link._dancePhaseFor = typeof fn === 'function' ? fn : null; },
    get stats() { return { ...link.stats, attempts: link.attempts, ...(remotes ? remotes.stats : {}) }; },
    dispose() { disposed = true; link.close(); remotes?.dispose(); remotes = null; overlay?.dispose(); overlay = null; },
  };
  return net;
}
