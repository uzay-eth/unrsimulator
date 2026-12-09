// Single place for the product name and global tunables.
export const FIRST_YEAR = typeof __FIRST_YEAR__ !== 'undefined' && __FIRST_YEAR__; // @first-year
export const TITLE = 'UNR Simulator';
export const DISCLAIMER = 'Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno.';
export const CREDITS = [
  '© OpenStreetMap contributors (ODbL)',
  'Elevation and lidar: U.S. Geological Survey 3D Elevation Program (3DEP), public domain',
  'Weather: Open-Meteo.com (CC BY 4.0)',
  'Rendering: three.js (MIT)',
];
export const RENO = { lat: 39.5442, lon: -119.8164, tz: 'America/Los_Angeles' };
export const SNOWBALL = import.meta.env?.VITE_SNOWBALL === '1' || import.meta.env?.VITE_SNOWBALL === 'true';
export const SOCIAL_MENU = import.meta.env?.VITE_SOCIAL_MENU === '1' || (typeof location !== 'undefined' && new URLSearchParams(location.search).get('social') === '1');
export const PHOTO_MODE = import.meta.env?.VITE_PHOTO_MODE === '1'; // src/photo: photo mode, Save / Share, links to a spot (?s=). Off unless the build sets VITE_PHOTO_MODE=1; off = exactly as before
export const PAINT_N = import.meta.env?.VITE_PAINT_N === '1'; // night/paint-n: the hillside N, its trailhead and the painting game. Off unless the build sets VITE_PAINT_N=1 (server: PAINTN=1); off = exactly as before; ?paintn=0 too
export const LIFE = import.meta.env?.VITE_LIFE === '1'; // campus wildlife (src/life): ducks, geese, squirrels, birds. Off unless the build sets VITE_LIFE=1: never loaded, the game is as before; ?life=1 turns it on for one visit
export const PWA = { app: import.meta.env?.VITE_PWA === '1' }; // src/pwa: home-screen app, off unless the build sets VITE_PWA=1 (vite.config.js passes the same to the plugin)
export const UI_CALM = import.meta.env?.VITE_UI_CALM === '1'; // src/ui/calm: start screen over the live campus and a calm HUD. Off unless the build sets VITE_UI_CALM=1; ?ui=calm turns it on for one visit, ?ui=off off; off = not one byte of it is fetched
export const MMO = import.meta.env?.VITE_MMO === '1'; // src/mmo: the MMO shell (system menu on Esc, person menu, quest scrolls, MMO bar). Off unless the build sets VITE_MMO=1; off = not one byte of it is fetched
export const BROOM = import.meta.env?.VITE_BROOM === '1' || import.meta.env?.VITE_BROOM === 'true'; // src/fly: broom flight, off unless VITE_BROOM=1 or ?broom=1; off = zero bytes fetched
export const BROOM_UPGRADES = !!(import.meta.env && import.meta.env.VITE_BROOM_UPGRADES === '1'); // src/broom: the Broom Master, broom woods and +0..+9 upgrades (server: BROOM_UPGRADES=1). Needs VITE_BROOM=1. Off unless VITE_BROOM_UPGRADES=1; off = zero bytes of src/broom fetched and every broom drawn and flown as before
export const YEAR_LABELS = import.meta.env?.VITE_YEAR_LABELS === '1'; // src/year/academics: college + department labels, server-stored XP/credits/class standing & Level-5 declaration; off by default
export const ONBOARD = import.meta.env?.VITE_ONBOARD === '1'; // src/onboard: first-visit character creation (name, all 16 bodies, look) and interactive tutorial. Off unless VITE_ONBOARD=1; ?onboard=1 turns it on for one visit, ?onboard=0 off; off = zero bytes fetched
export const CLASS_GAMES = import.meta.env?.VITE_CLASS_GAMES === '1'; // src/year/academics/class-game: interactive 2-4 min course mini-games (server: CLASS_GAMES=1); off by default
export const ECON = !!(import.meta.env && import.meta.env.VITE_ECON === '1'); // src/econ: inventory, skill-book chests, wear slots, degree plan, study tasks (server: ECON_ENABLED=1). Off unless VITE_ECON=1; off = zero bytes fetched
export const ADVISOR = import.meta.env?.VITE_ADVISOR === '1'; // src/year/academics/advisor: Academic Advisor NPC at PSAC replacing blocking Lv-5 card (server: ADVISOR_ENABLED=1); off by default
export const NO_DAILY_CAP = import.meta.env?.VITE_NO_DAILY_CAP === '1'; // academics PR 2: remove daily/distinct-day course session caps (server: NO_DAILY_CAP=1); off by default
export const CREDITS_120 = import.meta.env?.VITE_CREDITS_120 === '1'; // academics PR 3: 56-course 120+ credit degree catalog & degree-plan blocks (server: CREDITS_120=1); off by default
export const QUAD_FUN = import.meta.env?.VITE_QUAD_FUN === '1'; // Quad attractions (Photo Booth, Claw Machine, Food Truck, Busker; server: QUAD_FUN=1); off by default
export const PROF_ERRANDS = import.meta.env?.VITE_PROF_ERRANDS === '1'; // src/errands: the five campus professors as daily errand givers (server: PROF_ERRANDS=1). Needs VITE_QUADHUB=1 and VITE_ECON=1; off unless VITE_PROF_ERRANDS=1; off = zero bytes of src/errands fetched and errand_* frames blocked in src/net
