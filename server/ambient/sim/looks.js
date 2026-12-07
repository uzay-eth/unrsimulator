// Looks the way players make them in the title screen: palette swatches (src/avatar LOOK_OPTIONS), the dice,
// the default look kept as is, Student or Adventurer (class, colourway), a college banner or none. Like every client
// in the `real` look, the look also carries the realistic body that client would have resolved for it (#158).
import { CLASS_IDS, COLORWAYS, BANNERS, NO_BANNER, HAIR_STYLES, HATS, BODIES, validLook } from '../../../shared/protocol.js';

// copy of src/avatar/index.js LOOK_OPTIONS / DEFAULT_LOOK (PALETTE.unrBlue 0x003366, unrSilver 0xa8aeb5); the server
// cannot import three.js modules. server/ambient/sim/sim.test.js checks the copy against the client file.
export const LOOK_OPTIONS = {
  skin: [0xf7d7bd, 0xebc29e, 0xd49c6e, 0xb67b4d, 0x8a5430, 0x5c3720],
  hair: [0x1e1815, 0x452d1e, 0x7b5233, 0xb8864b, 0xd9b878, 0x993d24, 0xc8cdd4],
  hairStyle: HAIR_STYLES,
  top: [0x003366, 0xa8aeb5, 0x1e5288, 0xa63a2b, 0x2f684e, 0xd99b38, 0x5d4777, 0x262b33],
  bottom: [0x2b394a, 0x465a73, 0x7a6850, 0x2c2e33, 0x4a5543, 0x8f7d65],
  shoes: [0xebe8e0, 0x242830, 0x003366, 0x9e382b, 0x7a5c40, 0x4d7360],
  hat: HATS,
};
export const DEFAULT_LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none',
  style: 'student', cls: CLASS_IDS[0], colorway: 0, banner: NO_BANNER,
};

// Copy of src/real/people/avatar.js HAIR_GROUPS (hair style -> the people with that haircut, the first one the group's
// default; includes f13 and m17 so all 16 shipped bodies are reachable, issue #195). The server cannot import that
// module (three.js). server/ambient/looks.test.js checks the copy, and bodyFor against the client's personForLook, so
// the two cannot drift apart.
export const HAIR_GROUPS = {
  short: ['m10', 'm12', 'm20', 'm17', 'f03', 'f13'],
  long: ['f08', 'f07'],
  bun: ['f17', 'f04'],
  curly: ['m04'],
  ponytail: ['f12', 'f01', 'm09'],
  none: ['m16', 'm18'],
};
const BODY_HAIR = {};
for (const [hs, ids] of Object.entries(HAIR_GROUPS)) for (const id of ids) BODY_HAIR[id] = hs;
const GROUPED = new Set(BODIES);
const gender = (id) => id[0]; // public/real/people/people.json: every id starts with its `g` (checked by the test)

// The body a real client resolves for a hair style (src/real/people/avatar.js personForLook on a look without `body`):
// without a current body the group's default; with one, the same body if it has that haircut, else the first person
// of the same gender who has it, else the current body stays (nobody of that gender has that haircut).
// Inherited object keys ('toString', 'constructor') fall back safely to HAIR_GROUPS.short (issue #195).
export function bodyFor(hairStyle, currentId = null) {
  const group = (typeof hairStyle === 'string' && Object.hasOwn(HAIR_GROUPS, hairStyle)) ? HAIR_GROUPS[hairStyle] : HAIR_GROUPS.short;
  if (!currentId) return group[0];
  if (group.includes(currentId)) return currentId;
  return group.find((id) => gender(id) === gender(currentId)) || currentId;
}

const pick = (rand, a) => a[Math.floor(rand() * a.length)];

// `body`: the body this player shows already (a look changed during a session); a real client keeps its chosen body
// or stays same-gender across picks. New players choose across all 16 shipped bodies (issue #195).
export function makeLook(rand, body = null) {
  const look = { ...DEFAULT_LOOK };
  const r = rand();
  if (r < 0.14) { /* kept the default look */ } else if (r < 0.5) {
    // the dice: every kept row at random (hats and Adventurer split are retired)
    for (const k of ['skin', 'hair', 'hairStyle', 'top', 'bottom', 'shoes']) look[k] = pick(rand, LOOK_OPTIONS[k]);
  } else {
    // picked a few rows by hand
    for (const k of ['skin', 'hair', 'hairStyle', 'top', 'bottom', 'shoes']) if (rand() < 0.6) look[k] = pick(rand, LOOK_OPTIONS[k]);
  }
  look.hat = 'none';
  look.style = 'student';
  look.cls = CLASS_IDS[0];
  look.colorway = 0;
  look.banner = rand() < 0.42 ? NO_BANNER : Math.floor(rand() * BANNERS.length);
  if (!GROUPED.has(body)) {
    const chosen = pick(rand, BODIES);
    look.body = chosen;
    if (BODY_HAIR[chosen]) look.hairStyle = BODY_HAIR[chosen];
  } else {
    look.body = bodyFor(look.hairStyle, body);
  }
  return validLook(look);
}

// level 1..40, most players low
export function makeLevel(rand) {
  return 1 + Math.floor(39 * Math.pow(rand(), 1.9));
}
