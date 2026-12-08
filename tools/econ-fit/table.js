// The ECON HUD slot's calibration table (spec 11, the room rule at each regime's worst case), shared by its writer
// (tools/econ-fit/calibrate.mjs, from the probe's log) and its reader (tools/econ-fit/harness.js, the sweep's strict
// check). A regime's worst case spans its whole width bucket and its heights: a neighbour that wraps, grows or shrinks
// anywhere in the bucket counts at its largest, as a long chat line does. Each row is the edge the slot keeps 8 px
// (MARGIN) from: for what stands over the slot its worst bottom, for what stands under it its worst top.

export const MARGIN = 8;
/**
 * The strict room rule's test (spec 11): a part of `need` px fits in `room` px when room is at least need, float noise
 * (FIT_EPS) aside. A fold or hide is a failure only where the part would fit; at 0.1 px short it really does not.
 */
export const FIT_EPS = 0.05;
export const fits = (room, need) => room >= need - FIT_EPS;
// the CSS's width breakpoints (the core HUD's 340 / 520 / 700, YEAR's 640, the chat's 749 / 779, the key list's 879,
// calm's 1019)
export const CUTS = [340, 520, 640, 700, 749, 779, 879, 1019];
export const bucket = (W) => { let lo = 0; for (const c of CUTS) { if (W <= c) return `${lo ? lo + 1 : ''}..${c}`; lo = c; } return `${lo + 1}..`; };

/** The regime of a viewport and shell (touch: the touch HUD; compact: src/ui/index.js's compact HUD). */
export function regimeOf(W, H, { touch, compact }) {
  const land = W > H;
  if (touch) return land && H <= 520 ? 'phone-land' : land ? 'tablet-side' : 'phone-port';
  if (compact) return land && H <= 520 ? 'desk-compact-land' : 'desk-compact';
  return 'desk';
}
/** A viewport the table has no slot for: no phone is held upright 420 px tall; a landscape strip under 200 px wide. */
export const noSlot = (reg, H, colWidth) => (reg === 'phone-port' && H <= 420) || (reg === 'phone-land' && colWidth < 199.5);

// What stands over the slot (its top) and what stands under it (its floor). On a landscape phone the strip lies under
// the Talk prompt (calm's .talk-btn box) and the gift prompt, mid-screen; a short compact desktop window has the gift
// prompt mid-screen too.
const OVER = new Set(['chip', 'chip-visitor', 'icon-btn', 'minimap', 'search-field', 'calm-menu-btn', 'calm-clock', 'calm-place', 'calm-help', 'mmo-bottom', 'mmo-tracker', 'mmo-pin-card', 'yr-adv-tracker', 'yr-bldg-bar', 'help-hint']);
const OVER_IN = { 'phone-land': new Set(['talk-btn', 'talk-hint-text', 'xmas-prompt']), 'desk-compact-land': new Set(['xmas-prompt']) };
// ...and the core HUD's Help pill stands low in the landscape strip (above the chat); on a wide desktop the MMO strip
// stands at the bottom (the compact HUD's is at the top)
const UNDER_IN = { 'phone-land': new Set(['help-hint']), desk: new Set(['mmo-bottom']) };
// a name with @visitor is that element as a visitor's HUD places it (harness.js elName): the same role
const base = (el) => el.replace(/@visitor$/, '');
export const isOver = (reg, e) => { const el = base(e); return !UNDER_IN[reg]?.has(el) && (OVER.has(el) || !!OVER_IN[reg]?.has(el)); };
// placed from the top but standing under the slot in some shells (a portrait phone up to 640 px: the slot ends above
// the Advisor's line without the MMO shell, above YEAR's building bar always): the table has both roles
export const BOTH = { 'phone-port': new Set(['yr-adv-tracker', 'yr-bldg-bar']) };
/** The role one element plays for the slot in one viewport and shell (econ.css). */
export function sideOf(reg, e, W, mmo) {
  const el = base(e);
  if (BOTH[reg]?.has(el)) return W <= 640 && (el === 'yr-bldg-bar' || !mmo) ? 'under' : 'over';
  return isOver(reg, el) ? 'over' : 'under';
}

/** The shell words of a row: calm, mmo, chat, bar, lines (the chat's passive lines show in the slot's column). */
export const shellKey = ({ calm, mmo, chatAlways, bar, lines }) => [calm ? 'calm' : 'no-calm', mmo ? 'mmo' : 'no-mmo', chatAlways ? 'chat-always' : 'chatbox', bar ? 'bar' : 'no-bar', lines ? 'lines' : 'no-lines'].join(' ');

/** calibration.txt's rows: { reg, width, el, side, form ('top sat+' ...), n, shells: [shell key, ...] }. */
export function parseTable(text) {
  return text.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
    const [reg, width, el, side, value, shells] = l.split(' | ');
    const m = value.match(/^(top|floor) (sat\+|sab\+|vh-sat-|vh-sab-)(\d+)/);
    return { reg, width, el, side, form: `${m[1]} ${m[2]}`, n: Number(m[3]), shells: shells.split(', ') };
  });
}
/** A row's edge as a y on this screen: a top's y, or a floor's (the slot's bottom). */
export function edgeY(row, { sat, sab, H }) {
  switch (row.form) {
    case 'top sat+': return sat + row.n;
    case 'top vh-sab-': return H - sab - row.n;
    case 'floor sab+': return H - sab - row.n;
    case 'floor vh-sat-': return sat + row.n;
    default: throw new Error(`calibration form ${row.form}`);
  }
}
