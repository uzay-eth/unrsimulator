// Hunt catalogue (docs/HUNT.md; owner: lead). Shared by the server (spots, points, unlocks) and the client (names, icons).
// No fighting anywhere: things you find on a walk. No prize, money or winning words in any text here.

export const TIERS = { common: 'common', rare: 'rare', set: 'set' };

// kind ids are stable protocol values
export const KINDS = [
  // common: 1 point, come back every Reno day, many spots
  { id: 'leaf', name: 'Autumn Leaf', tier: 'common', points: 1, hint: 'Lawns and tree rows' },
  { id: 'pebble', name: 'Lake Pebble', tier: 'common', points: 1, hint: 'The lake shore' },
  { id: 'cone', name: 'Pine Cone', tier: 'common', points: 1, hint: 'Under the pines, at the edges of campus' },
  { id: 'crane', name: 'Paper Crane', tier: 'common', points: 1, hint: 'Courtyards and doorways' },
  // rare: 5 points, come back every Monday (Reno), few spots
  { id: 'feather', name: 'Silver Feather', tier: 'rare', points: 5, hint: 'High up where the crowds cheer' },
  { id: 'lens', name: 'Stargazer Lens', tier: 'rare', points: 5, hint: 'Where people watch the sky' },
  { id: 'compass', name: 'Brass Compass', tier: 'rare', points: 5, hint: 'The far edges of campus' },
  { id: 'postcard', name: 'Old Postcard', tier: 'rare', points: 5, hint: 'One at every landmark' },
];
export const KIND_IDS = KINDS.map((k) => k.id);
export const kindById = (id) => KINDS.find((k) => k.id === id) || null;

// sets: five pieces each, once per season, inside one part of campus; complete = +10 points and an unlock
export const SET_PIECE_POINTS = 3;
export const SET_BONUS = 10;
export const SETS = [
  { id: 'quad', name: 'Quad Keepsakes', area: 'The Quad and the old halls around it',
    pieces: ['Brass Bell Charm', 'Ivy Sprig', 'Chalk Stub', 'Bench Plaque Rubbing', 'Clock Tower Sketch'], unlock: 'colorway:4' },
  { id: 'lake', name: 'Lakeside', area: 'Manzanita Lake and its banks',
    pieces: ['Duck Feather', 'Reed Whistle', 'Smooth Skipping Stone', 'Willow Leaf', 'Paper Boat'], unlock: 'saddle:0' },
  { id: 'hill', name: 'North Hill', area: 'The north end of campus, toward the hills',
    pieces: ['Sagebrush Sprig', 'Hawk Feather', 'Trail Marker', 'Hillside Wildflower', 'Wind-worn Map'], unlock: 'saddle:1' },
  { id: 'arts', name: 'Arts Row', area: 'Around the arts buildings and the Knowledge Center',
    pieces: ['Paint Brush', 'Sheet of Music', 'Clay Figure', 'Library Bookmark', 'Ink Sketch'], unlock: 'colorway:5' },
  { id: 'fields', name: 'Fields and Stands', area: 'The stadium, the ballpark and the fields',
    pieces: ['Ticket Stub', 'Foam Finger', 'Chalk Line Marker', 'Pennant Scrap', 'Team Whistle'], unlock: 'trim:1' },
];
export const SET_IDS = SETS.map((s) => s.id);
export const setById = (id) => SETS.find((s) => s.id === id) || null;

// "everything": every set piece plus one of each rare kind -> +25 points and the silver broom scarf (look.saddle 2)
export const EVERYTHING_BONUS = 25;
export const EVERYTHING_UNLOCK = 'saddle:2';

// unlock ids -> what they open (look fields; the server clamps anything not unlocked)
export const UNLOCKS = {
  'colorway:4': { name: 'Twilight colourway', look: { colorway: 4 } },
  'colorway:5': { name: 'Desert Bloom colourway', look: { colorway: 5 } },
  'saddle:0': { name: 'Lakeside broom scarf', look: { saddle: 0 } },
  'saddle:1': { name: 'Sagebrush broom scarf', look: { saddle: 1 } },
  'saddle:2': { name: 'Silver broom scarf', look: { saddle: 2 } },
  'trim:1': { name: 'Gold banner trim', look: { trim: 1 } },
};

// clamp a validLook() result to what the holder has unlocked (a Set of unlock ids)
export function clampLook(look, unlocked) {
  if (!look) return look;
  const has = (id) => unlocked && unlocked.has(id);
  const out = { ...look };
  if (out.colorway >= 4 && !has(`colorway:${out.colorway}`)) out.colorway = 0;
  if (out.saddle >= 0 && !has(`saddle:${out.saddle}`)) out.saddle = -1;
  if (out.trim === 1 && !has('trim:1')) out.trim = 0;
  return out;
}

export const HUNT_SEE_M = 40;      // spots are sent within this distance of the server-accepted position
export const PICK_REACH_M = 2.5;   // horizontal reach for a pickup (3 m vertical)
export const PICK_AFTER_TELEPORT_M = 20; // metres to travel after a teleport before the next pickup counts
