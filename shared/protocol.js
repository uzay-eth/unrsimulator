// Shared between the server (Node) and the client (Vite). Plain ES module, no dependencies.
// FROZEN 2026-12-01 01:15 PST by the lead (docs/PROTOCOL.md). Changes only through the lead.
// Additive change 2026-12-01 02:05 PST for part E (docs/PROTOCOL.md): looks (style/cls/colorway/banner), horse mode, level.
import { studentName } from './student-names.js';

export const PROTOCOL_VERSION = 1;

// ---- timing and limits (the server enforces, the client respects) ----
export const TICK_HZ = 10;                 // server snapshot rate for nearby players
export const STATE_HZ = 10;                // client state send rate
export const FAR_EVERY = 10;               // far players are sent every 10th tick (1 Hz)
export const NEAR_RADIUS = 150;            // metres: full-rate interest radius
export const NEAR_MAX = 48;                // at most this many full-rate entries per snapshot
export const MAX_FRAME_BYTES = 4096;       // any client frame above this closes the connection (1009)
export const MAX_SPEED = 18;               // m/s horizontal (bike sprint 13.5, downhill coast up to 17)
export const MAX_VSPEED = 30;              // m/s vertical
export const SPEED_SLACK = 2.5;            // metres of tolerance per state message
export const TELEPORT_COOLDOWN_MS = 2000;  // a teleport intent is honoured at most every 2 s
export const WORLD = { minX: -1150, maxX: 1150, minZ: -1600, maxZ: 1600, minY: -100, maxY: 300 };
export const CHAT_MAX_LEN = 200;           // characters after normalisation
export const NEARBY_CHAT_RADIUS = 40;      // metres
export const BUBBLE_MS = 4000;

// ---- expressions without free text ----
export const EMOTES = ['wave', 'cheer', 'sit', 'dance', 'point', 'shrug', 'clap', 'laugh'];
export const EMOTE_LABELS = { wave: 'Wave', cheer: 'Cheer', sit: 'Sit', dance: 'Dance', point: 'Point', shrug: 'Shrug', clap: 'Clap', laugh: 'Laugh' };
export const PHRASES = [
  'Hi!',
  'Follow me',
  'Wait for me',
  'Where is the Knowledge Center?',
  'Meet at the Quad',
  'Late for class!',
  'Nice!',
  'Thanks!',
  'Broom race?',
  'See you at the lake',
  'Go Nevada!',
  'Bye!',
];

// ---- legacy animal-handle lists (kept only for backwards-compat account validation & anti-spoof; never generated) ----
export const NAME_ADJECTIVES = [
  'Silver', 'Blue', 'Sage', 'Desert', 'Quick', 'Sunny', 'Quiet', 'Brave', 'Lucky', 'Clever', 'Calm', 'Bright',
  'Snowy', 'Sierra', 'Copper', 'Golden', 'Misty', 'Rapid', 'Gentle', 'Bold', 'Cosmic', 'Steady', 'Happy', 'Swift',
];
export const NAME_ANIMALS = [
  'Fox', 'Hawk', 'Owl', 'Heron', 'Rabbit', 'Lizard', 'Pika', 'Marmot', 'Falcon', 'Badger', 'Otter', 'Raven',
  'Bison', 'Trout', 'Quail', 'Lynx', 'Elk', 'Finch', 'Magpie', 'Coyote', 'Sparrow', 'Beaver', 'Mustang', 'Bobcat',
];
// ---- generated guest & simulated student names: realistic US college-student "First Last" (gender-matched) ----
export function guestName(rand = Math.random, gender = null) {
  return studentName(rand, gender);
}

// ---- avatar look (same keys as src/avatar LOOK_OPTIONS); the server validates shapes, not palettes ----
export const LOOK_KEYS = { skin: 'color', hair: 'color', top: 'color', bottom: 'color', shoes: 'color', hairStyle: 'enum', hat: 'enum' };
export const HAIR_STYLES = ['short', 'long', 'bun', 'curly', 'ponytail', 'none'];
export const HATS = ['none', 'cap', 'beanie'];
// The realistic body a player's look resolved to in the `real` look (public/real/people/people.json ids). Optional:
// old clients and old saved looks send none, and every client then maps the look to a body as before. Anything not
// in this list is dropped, never echoed (a forged or unknown id falls back the same way).
export const BODIES = ['m04', 'm09', 'm10', 'm12', 'm16', 'm17', 'm18', 'm20', 'f01', 'f03', 'f04', 'f07', 'f08', 'f12', 'f13', 'f17'];
// Part E: optional Adventurer look. Class names are our own; no weapons anywhere (props: staff, lantern, book, charms).
export const STYLES = ['student', 'adventurer'];
export const CLASSES = [
  { id: 'warden', name: 'Warden', blurb: 'Heavy armour and a banner pole. Stands guard over the Quad.' },
  { id: 'pathfinder', name: 'Pathfinder', blurb: 'Light gear and a half mask. Knows every shortcut on campus.' },
  { id: 'sage', name: 'Sage', blurb: 'Long robes, a book and a glowing lantern. Reads the stars at the planetarium.' },
  { id: 'mender', name: 'Mender', blurb: 'Sashes and charms. Keeps everyone going through finals week.' },
];
export const CLASS_IDS = CLASSES.map((c) => c.id);
export const COLORWAYS = 4; // colourway index 0..3 per class, open to everyone (palettes live in src/costume)
export const ALL_COLORWAYS = 6; // 4 and 5 are hunt unlocks (shared/hunt.js); validLook accepts them, the server checks the unlock
export const SADDLES = 3;   // horse saddle cloth 0..2, -1 none: hunt unlocks only
export const TRIMS = 2;     // banner trim 0 none, 1 gold: hunt unlock
// Exclusive outfits: 'none' (everyday palette) or 'unr' (Nevada navy & silver varsity set, UNR-verified accounts only).
export const OUTFITS = ['none', 'unr'];
// Banners: the 13 colleges and schools listed on https://www.unr.edu/about/colleges-schools (read 2026-12-01).
// Plain text names only; colours are ours (not official college colours).
export const BANNERS = [
  { name: 'College of Agriculture, Biotechnology and Natural Resources', short: 'Agriculture', color: 0x5f9e3a },
  { name: 'College of Business', short: 'Business', color: 0x2f6db5 },
  { name: 'College of Education and Human Development', short: 'Education', color: 0xe0a32e },
  { name: 'College of Engineering', short: 'Engineering', color: 0xd9622b },
  { name: 'College of Liberal Arts', short: 'Liberal Arts', color: 0x8c4fb8 },
  { name: 'College of Science', short: 'Science', color: 0x2aa6a0 },
  { name: 'Orvis School of Nursing', short: 'Nursing', color: 0xd9487a },
  { name: 'School of Public Health', short: 'Public Health', color: 0x3c9c6f },
  { name: 'Reynolds School of Journalism', short: 'Journalism', color: 0xc23b3b },
  { name: 'University of Nevada, Reno School of Medicine', short: 'Medicine', color: 0x4a62c9 },
  { name: 'School of Social Work', short: 'Social Work', color: 0xb5803a },
  { name: 'The Graduate School', short: 'Graduate School', color: 0x6c7a89 },
  { name: 'Honors College', short: 'Honors', color: 0xc9a227 },
];
export const NO_BANNER = -1;
export const MAX_LEVEL = 60;
export const LEVEL_UP_MIN_MS = 30000; // the server accepts at most one level-up per 30 s within a session
export function validLook(look) {
  if (!look || typeof look !== 'object') return null;
  const out = {};
  for (const [k, kind] of Object.entries(LOOK_KEYS)) {
    const v = look[k];
    if (kind === 'color') { if (!Number.isInteger(v) || v < 0 || v > 0xffffff) return null; out[k] = v; }
    else if (k === 'hairStyle') { if (!HAIR_STYLES.includes(v)) return null; out[k] = v; }
    else if (k === 'hat') { if (!HATS.includes(v)) return null; out[k] = v; }
  }
  // Part E fields are optional; absent or invalid ones fall back to the everyday student look
  out.style = STYLES.includes(look.style) ? look.style : 'student';
  out.cls = CLASS_IDS.includes(look.cls) ? look.cls : CLASS_IDS[0];
  out.colorway = Number.isInteger(look.colorway) && look.colorway >= 0 && look.colorway < ALL_COLORWAYS ? look.colorway : 0;
  out.banner = Number.isInteger(look.banner) && look.banner >= 0 && look.banner < BANNERS.length ? look.banner : NO_BANNER;
  // hunt (docs/HUNT.md): shape only here; whether the holder unlocked them is checked by the server (server/hunt)
  out.saddle = Number.isInteger(look.saddle) && look.saddle >= 0 && look.saddle < SADDLES ? look.saddle : -1;
  out.trim = look.trim === 1 ? 1 : 0;
  if (BODIES.includes(look.body)) out.body = look.body; // optional: absent means "map the look as before"
  if (look.outfit === 'unr') out.outfit = 'unr'; // optional: server clamps to UNR-verified accounts only
  const acc = validAcc(look.acc); // optional: worn accessories, set by the server only (a client's are dropped there)
  if (acc) out.acc = acc;
  return out;
}

// ---- worn accessories (docs/designs/wardrobe-christmas.md): look.acc ----
// The accessory ids of the pieces a holder wears (shared/econ-season.js gives a piece its id). Shape only here, like
// the rest of the look: at most ACC_MAX distinct ids, sorted. The server derives the list from what the holder wears
// and never takes it from a client; a client draws the ids it knows and ignores the others.
export const ACC_MAX = 8;
const ACC_RE = /^[a-z][a-z0-9-]{1,23}$/;
/** The list as a look carries it (a sorted copy), or null for anything that is not a well-formed, non-empty list. */
export function validAcc(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > ACC_MAX) return null;
  const out = [];
  for (const id of v) {
    if (typeof id !== 'string' || !ACC_RE.test(id) || out.includes(id)) return null;
    out.push(id);
  }
  return out.sort();
}

/**
 * Strip removed creator v1 fields (Adventurer class/colourway, Hat, Broom scarf) from a look while preserving
 * all valid appearance fields and optionally keeping the UNR-verified outfit. Safe on legacy saves & old clients.
 */
export function normalizePlayerLook(look, { allowUnrOutfit = false } = {}) {
  const out = validLook(look);
  if (!out) return null;
  out.style = 'student';
  out.cls = CLASS_IDS[0];
  out.colorway = 0;
  out.hat = 'none';
  out.saddle = -1;
  if (!allowUnrOutfit) delete out.outfit;
  delete out.acc; // never a player's own choice and never saved: the server derives it from the worn pieces
  return out;
}

// ---- movement state bits (one byte) ----
export const MODE = { walk: 0, run: 1, bike: 2, horse: 3 };
export const MODE_NAMES = ['walk', 'run', 'bike', 'horse'];
export const FLAG_GROUNDED = 0x04;
export const FLAG_EMOTING = 0x08;  // an emote pose is active (which one comes from the last 'em' event)
// bits 0-1: mode (0 walk, 1 run, 2 bike, 3 horse), bit 2: grounded, bit 3: emoting, bits 4-7: reserved (0)

// ---- binary snapshot (server -> client), little-endian ----
// header 8 bytes: u8 type(=1) | u8 reserved | u16 count | u32 serverTimeMs (mod 2^32)
// entry 12 bytes: u16 id | i16 x*10 | i16 y*10 | i16 z*10 | u16 heading*(65536/2PI) | u8 speed*10 | u8 state
export const SNAP_TYPE = 1;
export const SNAP_HEADER = 8;
export const SNAP_ENTRY = 12;
const TAU = Math.PI * 2;

// The bike and the horse are gone from the game (2026-12-04). A client from before still sends mode bits 2 (bike) and 3
// (horse) and the protocol stays readable, but what goes out to everyone else is a walker or a runner: nobody is seen on
// one. The other bits (grounded, emoting) are kept. The server's own copy of the state is untouched (the hunt's path checks
// still read the sender's real mode), so an old client is neither corrected nor kicked for it.
export function footState(state, speed) {
  const st = state & 0xff;
  if ((st & 3) < 2) return st;
  return (st & ~3) | (speed > 5.4 ? 1 : 0);
}

export function encodeSnapshot(entries, timeMs) {
  const buf = new ArrayBuffer(SNAP_HEADER + entries.length * SNAP_ENTRY);
  const dv = new DataView(buf);
  dv.setUint8(0, SNAP_TYPE);
  dv.setUint16(2, entries.length, true);
  dv.setUint32(4, timeMs >>> 0, true);
  let o = SNAP_HEADER;
  for (const e of entries) {
    dv.setUint16(o, e.id, true);
    dv.setInt16(o + 2, clampI16(Math.round(e.x * 10)), true);
    dv.setInt16(o + 4, clampI16(Math.round(e.y * 10)), true);
    dv.setInt16(o + 6, clampI16(Math.round(e.z * 10)), true);
    let h = e.heading % TAU; if (h < 0) h += TAU;
    dv.setUint16(o + 8, Math.round((h / TAU) * 65536) & 0xffff, true);
    dv.setUint8(o + 10, Math.max(0, Math.min(255, Math.round(e.speed * 10))));
    dv.setUint8(o + 11, footState(e.state, e.speed));
    o += SNAP_ENTRY;
  }
  return buf;
}

export function decodeSnapshot(buf) {
  const dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset || 0, buf.byteLength);
  if (dv.byteLength < SNAP_HEADER || dv.getUint8(0) !== SNAP_TYPE) return null;
  const n = dv.getUint16(2, true);
  if (dv.byteLength !== SNAP_HEADER + n * SNAP_ENTRY) return null;
  const time = dv.getUint32(4, true);
  const out = new Array(n);
  let o = SNAP_HEADER;
  for (let i = 0; i < n; i++) {
    const s = dv.getUint8(o + 11);
    out[i] = {
      id: dv.getUint16(o, true), x: dv.getInt16(o + 2, true) / 10, y: dv.getInt16(o + 4, true) / 10, z: dv.getInt16(o + 6, true) / 10,
      heading: (dv.getUint16(o + 8, true) / 65536) * TAU, speed: dv.getUint8(o + 10) / 10, state: s,
      mode: MODE_NAMES[s & 3] || 'walk', grounded: !!(s & FLAG_GROUNDED), emoting: !!(s & FLAG_EMOTING),
    };
    o += SNAP_ENTRY;
  }
  return { time, entries: out };
}

function clampI16(v) { return v < -32768 ? -32768 : v > 32767 ? 32767 : v; }

// ---- client state message validation (server side) ----
// {t:'s', p:[x, y, z, heading, speed, state], seq}
export function validLevel(v) { return Number.isInteger(v) && v >= 1 && v <= MAX_LEVEL ? v : null; }

export function validState(m) {
  if (!m || !Array.isArray(m.p) || m.p.length !== 6) return null;
  const [x, y, z, h, sp, st] = m.p;
  for (const v of [x, y, z, h, sp]) if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (!Number.isInteger(st) || st < 0 || st > 255 || (st & 0xf0)) return null;
  if (x < WORLD.minX || x > WORLD.maxX || z < WORLD.minZ || z > WORLD.maxZ || y < WORLD.minY || y > WORLD.maxY) return null;
  if (sp < 0 || sp > MAX_SPEED + 2) return null;
  return { x, y, z, heading: h, speed: sp, state: st };
}

// ---- snowball fights (lane Q, behind SNOW_ENABLED / SNOWBALL; default off) ----
export const SNOW_TYPES = ['snow_opt', 'snow_throw', 'snow_hit'];
// ---- broom flight (lane T7, behind VITE_BROOM / ?broom=1; old clients ignore unknown 'broom' frames) ----
export const BROOM_TYPE = 'broom';
export function validBroom(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.t !== BROOM_TYPE || typeof m.on !== 'boolean') return null;
  if (Object.keys(m).length !== 2) return null;
  return { on: m.on };
}
// Presence and PM-only address. Its namespace cannot overlap 12-character account pids.
export const validWhisperTarget = value => typeof value === 'string' && /^w_[A-Za-z0-9_-]{24}$/.test(value);
