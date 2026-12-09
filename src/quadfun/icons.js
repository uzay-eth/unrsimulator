// Inline SVG art for Quad Attractions: the 12 claw keepsakes, the 4 food-truck items (by item id or buff id),
// and the small attraction glyphs (photo booth, claw, truck, busker, music, mute, dance).
// Pure module: no DOM and no CSS import, so node --test can load it. Zero external images.
// Strokes use currentColor; fills use the .qf-ico-* token classes styled in quadfun.css.
import { foodById, foodByBuffId } from '../../shared/quadfun.js';

const SVG_OPEN = '<svg class="qf-ico" viewBox="0 0 32 32" aria-hidden="true">';
const SVG_CLOSE = '</svg>';

function svg(body) {
  return SVG_OPEN + body + SVG_CLOSE;
}

// A light crisp outline so the shape stays readable on a dark tile and on the HUD pill.
const LINE = ' class="qf-ico-line" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round"';
const BODY = ' class="qf-ico-body" fill="currentColor"';
const LID = ' class="qf-ico-lid" fill="currentColor"'; // CSS lightens this against the body
const GOLD = ' class="qf-ico-gold"'; // CSS paints Wolf Pack gold
const INK = ' class="qf-ico-ink"'; // CSS paints near-black (button eyes, noses)

// A stitched plush button eye: ink pupil with a tiny cross stitch.
function buttonEye(cx, cy, r = 1.15) {
  return `<circle${INK} cx="${cx}" cy="${cy}" r="${r}"/>` +
    `<path${LINE} stroke-width="0.8" d="M${cx - r} ${cy}h${r * 2}M${cx} ${cy - r}v${r * 2}"/>`;
}

// A little ribbon bow accent (gold) at a plush's neck.
function ribbon(cx, cy) {
  return `<path${GOLD} d="M${cx} ${cy}l-4.4-2.6.8 5.2zM${cx} ${cy}l4.4-2.6-.8 5.2z"/>` +
    `<circle${GOLD} cx="${cx}" cy="${cy}" r="1.3"/>`;
}

const KEEPSAKES = {
  // Wolf pup plushie: pointy ears, round head, stitched snout, ribbon.
  'wolf-pup': svg(
    `<path${BODY} d="M8.2 12.6 10.6 4.4l4 5.4-2 1.4zM23.8 12.6l-2.4-8.2-4 5.4 2 1.4z"/>` +
    `<path${BODY} d="M9.4 15.4c.8-3.4 3.4-5.4 6.6-5.4s5.8 2 6.6 5.4c1.2 5.4-1.6 10.4-6.6 10.4s-7.8-5-6.6-10.4z"/>` +
    `<path${LID} d="M12.4 21.2c.9 1.6 2.2 2.5 3.6 2.5s2.7-.9 3.6-2.5c-1.1.7-2.3 1-3.6 1s-2.5-.3-3.6-1z"/>` +
    `<path${INK} d="M14.6 19.4h2.8l-1.4 1.8z"/>` +
    buttonEye(12.6, 16.2) + buttonEye(19.4, 16.2) +
    ribbon(16, 26.6) +
    `<path${LINE} d="M8.2 12.6 10.6 4.4l4 5.4M23.8 12.6 21.4 4.4l-4 5.4M9.4 15.4c.8-3.4 3.4-5.4 6.6-5.4s5.8 2 6.6 5.4c1.2 5.4-1.6 10.4-6.6 10.4s-7.8-5-6.6-10.4z" stroke-dasharray="2 1.6"/>`,
  ),
  // Desert jackrabbit plushie: tall ears with ink tips, hopping body, big hind foot.
  jackrabbit: svg(
    `<path${BODY} d="M11.6 3.4c1 0 1.8.9 2 2.3.3 2.9.1 6.9-.5 9.1-.4-3.4-1-7-1.5-9.1-.2-1.3 0-2.3 0-2.3z"/>` +
    `<path${BODY} d="M19.2 3.4c1 0 1.8.9 2 2.3.3 2.9.1 6.9-.5 9.1-.4-3.4-1-7-1.5-9.1-.2-1.3 0-2.3 0-2.3z"/>` +
    `<path${INK} d="M11.8 3.6c.6 0 1.1.5 1.2 1.4.2 1.4.1 3-.1 4.2-.4-1.7-.9-3.7-1.1-5.6zM19.4 3.6c.6 0 1.1.5 1.2 1.4.2 1.4.1 3-.1 4.2-.4-1.7-.9-3.7-1.1-5.6z"/>` +
    `<path${BODY} d="M8.6 22.6c.2-4.8 3.4-8.6 7.4-8.6 3.6 0 6.6 2.4 7.6 5.6 1.2.3 2.6 1.1 3.2 2.3-1.7 1.7-3.8 2.1-5.7 1.7-1.2 2.4-3.5 3.8-6.2 3.8-4.2 0-7.3-2.2-7.3-4.8z"/>` +
    `<path${LID} d="M7.4 24.8c1.2 1.3 2.3.7 3.4-.4-.8 1.7-2.5 2.3-4 1.5-.6-.4-.2-1.3.6-1.1z"/>` +
    buttonEye(13, 17.6, 1.05) + buttonEye(19.4, 17.6, 1.05) +
    ribbon(16.2, 25.4) +
    `<path${LINE} d="M11.6 3.4c.6 5 .2 9-.3 11.4M20.4 3.4c.6 5 .2 9-.3 11.4M9.4 21.8c2.4-2.8 9.2-3.4 12.8.4" stroke-dasharray="2 1.6"/>`,
  ),
  // Sage grouse plushie: plump body, neck ruff, fanned tail.
  'sage-grouse': svg(
    `<path${LID} d="M4.6 16.4c1.7-3.4 3.6-4.8 5.5-4.4 1.2-2.3 2.7-3.4 4.4-2.6-1.7 2.6-2.3 4.7-1.9 6.6-2.5.2-5 .9-8 0.4z"/>` +
    `<path${BODY} d="M12.8 14.8c2.3-3.6 6.7-4.8 9.6-2.5 2.5 1.9 3.4 4.6 2.5 7.5.8 1.7.6 3.6-.7 4.8-2.5 2.5-6.7 3.4-10 1.7-2.9-1.5-4.2-4.2-3.8-7.1-.2-1.5.7-2.9 2.4-4.4z"/>` +
    `<path${LID} d="M17 12.4c2.7.2 4.6 1.5 5.4 3.4-1.7.6-3.5.6-5.4.2-.8-1.5-.8-2.5 0-3.6z"/>` +
    `<circle${BODY} cx="23" cy="15.4" r="1.6"/>` +
    `<path${INK} d="M24.2 15.8l3.6.8-3.4 1.2z"/>` +
    buttonEye(21.6, 16.6, 1) +
    ribbon(13.4, 26.2) +
    `<path${LINE} d="M6.6 16.6c2.1-2.9 4.4-4 6.7-3.4M13.2 15.4c2.1-2.7 6.2-3.7 9.4-1.7 2.7 1.9 3.6 5.2 1.7 8.6-2.7 2.9-7.7 3.6-10.8 1.2-2.5-1.7-3.8-4.4-3.2-7.3" stroke-dasharray="2 1.6"/>`,
  ),
  // Tahoe trout plushie: curved fish with tail fin, gill stitch, tiny bow.
  'tahoe-trout': svg(
    `<path${BODY} d="M5.2 18.6c2-4.4 6.2-7 11-6.6 2 .2 3.6-.4 5.2-1.6 1.4 2.4 2.6 3.8 4.6 4.2-1.8 2-3.8 2.8-6.2 2.8-2 2.4-5 4-8.6 4-3 0-5.4-1-7-2.8z"/>` +
    `<path${LID} d="M6.4 17.8c2-1.6 4.4-1.8 6.4-.4-2 1.6-4.4 1.8-6.4.4z"/>` +
    `<path${LID} d="M24.6 10.6l3.4-2.4-.6 4zM24.4 21.6l3.6 2.2-4 .4z"/>` +
    buttonEye(11.4, 15.6, 1) +
    `<path${INK} d="M8.6 19.4c1.2.8 2.6 1 4 .6" stroke="currentColor" stroke-width="1" fill="none" stroke-linecap="round"/>` +
    `<path${GOLD} d="M15.8 9.2l-2.2-2.4 3.4.4zM17.4 9l2.6-2-.4 3.4z"/>` +
    `<path${LINE} d="M5.4 18.8c2.2-4.2 6.4-6.8 10.8-6.4 2.2.2 3.8-.4 5.4-1.6M5.6 19.2c2.4 2.6 6 4.2 9.6 4.2 3.4 0 6.4-1.4 8.4-3.8" stroke-dasharray="2 1.6"/>`,
  ),
  // Campus raven plushie: spread wing, sharp beak, short tail.
  raven: svg(
    `<path${BODY} d="M3.4 15.8c3.4-3.8 6.8-5 9.7-3.8-.8 1.7-1 3.4-.4 4.8-3 .2-6-.2-9.3-1z"/>` +
    `<path${BODY} d="M19.8 12.4c3.4-1.3 6.7-.2 10.1 2.7-3.4.7-6.3.4-9.1-.7-.4-.8-.6-1.4-.9-2z"/>` +
    `<path${BODY} d="M12.6 13.6c2.5-2.3 5.5-2.5 7.8-.6 1.3 2.5.6 5.5-1.7 7.6-1.7-1.3-2.5-3.4-2.3-5.7-1.5.8-2.7 2.1-3.4 3.8-1.5-1.5-1.9-3.4-.4-5.1z"/>` +
    `<path${INK} d="M19.6 14.4l5.4 1.2-5.2 1.2z"/>` +
    `<path${LID} d="M11.6 18.6c-1.7.9-3 2.1-3.6 3.6 1.7-.2 3.2-.8 4.2-1.9.2-.6.2-1.2-.6-1.7z"/>` +
    buttonEye(17.4, 14.6, 1) +
    ribbon(12.2, 24.6) +
    `<path${LINE} d="M3.4 15.8c3.6-3.4 7.2-4.4 10.2-3M29.6 15.1c-3.4-2.5-7-2.9-9.9-1.3M13.6 13.8c2.3-1.9 5.1-1.7 7 .2 1.5 3.1.2 6.3-2.5 7.8" stroke-dasharray="2 1.6"/>`,
  ),
  // Bighorn lamb plushie: round woolly body, curved gold horns, button eyes, ribbon.
  'bighorn-lamb': svg(
    `<path${GOLD} d="M10.6 11.4c-.2-3.4 1.7-6.6 3.6-7.6-.6 2.8-.4 5.1.7 6.8-1.7.2-3.4.4-4.3.8z"/>` +
    `<path${GOLD} d="M21.4 11.4c.2-3.4-1.7-6.6-3.6-7.6.6 2.8.4 5.1-.7 6.8 1.7.2 3.4.4 4.3.8z"/>` +
    `<path${BODY} d="M11.4 13.8c1.5-2.5 3.4-3.6 4.6-3.6s3.1 1.1 4.6 3.6c1.7 2.7 1.5 5.5-.2 7.6 1.9.8 3.6 2.3 4.2 4-2.1.8-4.2.4-5.9-.4-1.3 2.3-3.1 3.6-5.5 3.6s-4.2-1.3-5.5-3.6c-1.7.8-3.8 1.2-5.9.4.6-1.7 2.3-3.2 4.2-4-1.7-2.1-1.9-4.9-.2-7.6z"/>` +
    buttonEye(13.6, 15.6, 1.05) + buttonEye(18.4, 15.6, 1.05) +
    `<path${INK} d="M14.8 19.6c.4.5.8.7 1.2.7s.8-.2 1.2-.7" stroke="currentColor" stroke-width="0.9" fill="none" stroke-linecap="round"/>` +
    ribbon(16, 27) +
    `<path${LINE} d="M10.8 11.4C10.2 7.8 12.4 5 14.2 4.4M21.2 11.4c.6-3.6-1.6-6.4-3.4-7M11.6 14.4c1.3-2.3 3.1-3.4 4.4-3.4s3.1 1.1 4.4 3.4c1.9 4.8-.4 9.6-4.4 11-4-1.4-6.3-6.2-4.4-11z" stroke-dasharray="2 1.6"/>`,
  ),
  // Reno Arch keychain: gold arch charm hanging from a silver keyring loop.
  arch: svg(
    `<circle${LINE} cx="16" cy="6.2" r="3.4"/>` +
    `<path${LINE} d="M16 9.6v2.2"/>` +
    `<path${GOLD} d="M9.4 27.4V17.2c0-3.9 3-6.8 6.6-6.8s6.6 2.9 6.6 6.8v10.2h-3.4V17.6c0-1.8-1.4-3-3.2-3s-3.2 1.2-3.2 3v9.8z"/>` +
    `<path${INK} d="M12.6 21.4h6.8v1.6h-6.8z" opacity="0.55"/>` +
    `<path${LINE} d="M9.4 27.4V17.2c0-3.9 3-6.8 6.6-6.8s6.6 2.9 6.6 6.8v10.2M12.8 27.4V17.6c0-1.8 1.4-3 3.2-3s3.2 1.2 3.2 3v9.8"/>`,
  ),
  // Morrill bell keychain: a little bell charm on a keyring loop.
  morrill: svg(
    `<circle${LINE} cx="16" cy="6.2" r="3.4"/>` +
    `<path${LINE} d="M16 9.6v2"/>` +
    `<path${GOLD} d="M16 11.4c-3.6 0-5.8 2.6-5.8 6.2 0 2.6-.8 4.4-2 5.6h15.6c-1.2-1.2-2-3-2-5.6 0-3.6-2.2-6.2-5.8-6.2z"/>` +
    `<circle${INK} cx="16" cy="25.4" r="1.7"/>` +
    `<path${LINE} d="M10.2 17.6c0-3.6 2.2-6.2 5.8-6.2s5.8 2.6 5.8 6.2c0 2.6-.8 4.4-2 5.6M16 23.7a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z"/>`,
  ),
  // Silver paw keychain: paw-print charm on a keyring loop.
  'wolf-paw': svg(
    `<circle${LINE} cx="16" cy="6.2" r="3.4"/>` +
    `<path${LINE} d="M16 9.6v2.4"/>` +
    `<circle${BODY} cx="10.6" cy="16.4" r="2.1"/>` +
    `<circle${BODY} cx="14.6" cy="13.4" r="2.1"/>` +
    `<circle${BODY} cx="18.6" cy="13.4" r="2.1"/>` +
    `<circle${BODY} cx="22.4" cy="16.4" r="2.1"/>` +
    `<path${BODY} d="M11.6 21.4c.8-1.5 2.3-2.4 4.4-2.4s3.6.9 4.4 2.4c1 2.7.6 5.8-1.5 7.6-1.9 1.7-5.9 1.7-7.8 0-2.1-1.8-2.5-4.9-1.5-7.6z"/>` +
    `<path${LINE} d="M10.6 14.3a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM14.6 11.3a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM18.6 11.3a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM22.4 14.3a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM12.4 21.6c1.1-1.1 2.7-1.7 3.6-1.7s2.5.6 3.6 1.7c1.5 3.2.4 6.4-2 8-2.3 1.1-5.1.6-6.8-1.3-1.5-1.5-1.9-4 0-6.7z"/>`,
  ),
  // Tiny paper crown hat.
  'claw-crown': svg(
    `<path${GOLD} d="M6.4 22.6 5 10.8l6 4.6 5-8 5 8 6-4.6-1.4 11.8z"/>` +
    `<circle${INK} cx="5" cy="10.8" r="1.4"/><circle${INK} cx="16" cy="7.4" r="1.4"/><circle${INK} cx="27" cy="10.8" r="1.4"/>` +
    `<path${BODY} d="M6.4 24.4h19.2v3H6.4z"/>` +
    `<path${LINE} d="M6.4 22.6 5 10.8l6 4.6 5-8 5 8 6-4.6-1.4 11.8M6.4 24.4h19.2v3H6.4z"/>` +
    `<path${INK} d="M10.6 26h2.2M14.9 26h2.2M19.2 26h2.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
  ),
  // Quad propeller cap: dome cap with a spinning propeller on top.
  'claw-propeller': svg(
    `<path${BODY} d="M6.2 21.4c0-6 4.4-10.4 9.8-10.4s9.8 4.4 9.8 10.4v1.4H6.2z"/>` +
    `<path${LINE} d="M6.2 21.4c0-6 4.4-10.4 9.8-10.4s9.8 4.4 9.8 10.4"/>` +
    `<path${LID} d="M16 11v10.4M10.6 12.6c-1 2.8-1.4 5.8-1.4 8.8M21.4 12.6c1 2.8 1.4 5.8 1.4 8.8"/>` +
    `<path${GOLD} d="M16 8.6C13 5.4 8.6 5 5.6 7.4c2.6 1.8 6 2 10.4 1.2zM16 8.6c3-3.2 7.4-3.6 10.4-1.2-2.6 1.8-6 2-10.4 1.2z"/>` +
    `<circle${INK} cx="16" cy="8.6" r="1.6"/>` +
    `<path${LINE} d="M6.2 22.8h19.6v2.6H6.2z"/>`,
  ),
  // Reno artist beret: tilted flat cap with a stem.
  'claw-beret': svg(
    `<path${BODY} d="M4.8 19.6C5.4 13.4 10 9.4 16.2 9.4c6.6 0 11.2 4.4 11.8 10.2.2 1.6-1 2.6-2.6 2.4-4.6-.6-10.6-.8-15.4-.4-1.2.1-2-.6-2-1.8z"/>` +
    `<path${GOLD} d="M16.6 8.8c.9-2.2 2.4-3.2 4-3-.4 1.9-1.4 3-3 3.4z"/>` +
    `<circle${INK} cx="20.4" cy="5.6" r="1.2"/>` +
    `<path${LINE} d="M4.8 19.6c.6-6.2 5.2-10.2 11.4-10.2 6.6 0 11.2 4.4 11.8 10.2M5.6 21.6c4.8.4 10.8.2 15.4-.4" stroke-dasharray="2 1.6"/>`,
  ),
};

// A generic plushie fallback for an unknown keepsake kind.
const KEEPSAKE_FALLBACK = svg(
  `<path${BODY} d="M10 13.4 12 7l3 4.2M22 13.4 20 7l-3 4.2"/>` +
  `<path${BODY} d="M10 14.6c.7-2.8 3-4.4 6-4.4s5.3 1.6 6 4.4c1 4.4-1.4 8.6-6 8.6s-7-4.2-6-8.6z"/>` +
  buttonEye(13, 14.6) + buttonEye(19, 14.6) +
  ribbon(16, 24.2) +
  `<path${LINE} d="M10 14.6c.7-2.8 3-4.4 6-4.4s5.3 1.6 6 4.4c1 4.4-1.4 8.6-6 8.6s-7-4.2-6-8.6z" stroke-dasharray="2 1.6"/>`,
);

const FOOD = {
  // Sierra Hot Cocoa: mug with a handle, steam wisps, a marshmallow.
  'hot-cocoa': svg(
    `<path${BODY} d="M8 12.6h13.4v10.2c0 2.6-2 4.6-4.6 4.6h-4.2c-2.6 0-4.6-2-4.6-4.6z"/>` +
    `<path${LINE} d="M21.4 14.6h1.8c2.2 0 3.6 1.5 3.6 3.5s-1.4 3.5-3.6 3.5h-1.8"/>` +
    `<path${LID} d="M9.8 12.6c0-2 2.8-2 2.8-4M14.4 12.6c0-2 2.8-2 2.8-4M19 12.6c0-2 2.8-2 2.8-4"/>` +
    `<path${GOLD} d="M11.4 9.4h3.2v3.2h-3.2z"/>` +
    `<path${LINE} d="M8 12.6h13.4v10.2c0 2.6-2 4.6-4.6 4.6h-4.2c-2.6 0-4.6-2-4.6-4.6z"/>`,
  ),
  // Reno Street Tacos: taco shell with filling bumps.
  'street-tacos': svg(
    `<path${GOLD} d="M4.6 22.6c0-7.4 5.2-13 11.4-13s11.4 5.6 11.4 13z"/>` +
    `<path${BODY} d="M7 20.2c1.2-1 2.6-1.2 4-.6 1.4-1 2.8-1.2 4.2-.6 1.4-1 2.8-1.2 4.2-.6 1.2-.8 2.6-.8 3.6-.2l-1 3.2H8z"/>` +
    `<circle${LID} cx="11" cy="14.6" r="1.5"/><circle${LID} cx="16" cy="12.8" r="1.5"/><circle${LID} cx="21" cy="14.6" r="1.5"/>` +
    `<path${LINE} d="M4.6 22.6c0-7.4 5.2-13 11.4-13s11.4 5.6 11.4 13M4.6 22.6h22.8"/>`,
  ),
  // Cinnamon Churro: ridged stick, diagonal, with cinnamon dots.
  'churro': svg(
    `<path${GOLD} d="M8.2 25.8 22.6 11.4c1-1 2.6-1 3.6 0s1 2.6 0 3.6L11.8 29.4c-1 1-2.6 1-3.6 0s-1-2.6 0-3.6z"/>` +
    `<path${INK} d="M11 22.6l2 2M14.4 19.2l2 2M17.8 15.8l2 2M21.2 12.4l2 2" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>` +
    `<circle${LID} cx="10.4" cy="24.4" r="0.9"/><circle${LID} cx="13.8" cy="21" r="0.9"/><circle${LID} cx="17.2" cy="17.6" r="0.9"/><circle${LID} cx="20.6" cy="14.2" r="0.9"/>` +
    `<path${LINE} d="M8.2 25.8 22.6 11.4c1-1 2.6-1 3.6 0s1 2.6 0 3.6L11.8 29.4c-1 1-2.6 1-3.6 0s-1-2.6 0-3.6z"/>`,
  ),
  // Truckee Apple Cider: cup with an apple slice and a sparkle.
  'apple-cider': svg(
    `<path${BODY} d="M9 10.6h14l-1.6 14.2c-.2 2-1.8 3.6-3.9 3.6h-4.9c-2.1 0-3.7-1.6-3.9-3.6z"/>` +
    `<path${GOLD} d="M12.2 10.6 20 7.4c.8-.3 1.6.3 1.4 1.2l-1.4 6.4z"/>` +
    `<circle${LID} cx="13" cy="17" r="1.1"/><circle${LID} cx="19" cy="20" r="1.1"/><circle${LID} cx="15.4" cy="23.4" r="1.1"/>` +
    `<path${GOLD} d="M24.6 4.6l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/>` +
    `<path${LINE} d="M9 10.6h14l-1.6 14.2c-.2 2-1.8 3.6-3.9 3.6h-4.9c-2.1 0-3.7-1.6-3.9-3.6z"/>`,
  ),
};

const FOOD_FALLBACK = FOOD['hot-cocoa'];

const ATTRACTIONS = {
  // Photo booth: camera body, lens, flash.
  photo: svg(
    `<path${BODY} d="M5 11.4h4l1.8-2.8h8.4L21 11.4h6c1.2 0 2 .9 2 2v11c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2v-11c0-1.1.9-2 2-2z"/>` +
    `<circle${LINE} cx="16" cy="18.6" r="5.2"/>` +
    `<circle${INK} cx="16" cy="18.6" r="2.6"/>` +
    `<circle${GOLD} cx="24.6" cy="14.2" r="1.2"/>` +
    `<path${LINE} d="M5 11.4h4l1.8-2.8h8.4L21 11.4h6c1.2 0 2 .9 2 2v11c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2v-11c0-1.1.9-2 2-2z"/>`,
  ),
  // Claw machine: gantry claw — rail, cable, two curved arms.
  claw: svg(
    `<path${LINE} d="M5 6.4h22" stroke-width="2"/>` +
    `<path${LINE} d="M16 6.4v8"/>` +
    `<path${BODY} d="M16 14.4c-1.8 0-3 1-3.4 2.6l-2.8 6.2c-.4 1 .2 2 1.2 2 .7 0 1.3-.4 1.6-1l1.4-3.4h4l1.4 3.4c.3.6.9 1 1.6 1 1 0 1.6-1 1.2-2l-2.8-6.2c-.4-1.6-1.6-2.6-3.4-2.6z"/>` +
    `<path${LINE} d="M12.6 17c-.4 1-.2 2 .6 2.6M19.4 17c.4 1 .2 2-.6 2.6"/>` +
    `<path${LID} d="M8 27h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="3 2"/>`,
  ),
  // Food truck: box body, cab, wheels, striped awning.
  truck: svg(
    `<path${BODY} d="M4 10.4h17.4v12H4z"/>` +
    `<path${BODY} d="M21.4 14h4.2c1 0 1.9.5 2.4 1.3l1.8 2.9c.3.5.4 1 .4 1.6v2.2H21.4z"/>` +
    `<path${LID} d="M23.4 15.8h2.6l1.4 2.4h-4z"/>` +
    `<circle${INK} cx="9.4" cy="24.4" r="2.4"/><circle${INK} cx="24.6" cy="24.4" r="2.4"/>` +
    `<circle${LID} cx="9.4" cy="24.4" r="1"/><circle${LID} cx="24.6" cy="24.4" r="1"/>` +
    `<path${GOLD} d="M4 10.4h17.4v3H4z"/>` +
    `<path${LINE} d="M4 10.4h17.4v12M21.4 22.4V14h4.2c1 0 1.9.5 2.4 1.3l1.8 2.9c.3.5.4 1 .4 1.6v2.6M4 13.4h17.4"/>`,
  ),
  // Busker: acoustic guitar — figure-8 body, sound hole, neck.
  busker: svg(
    `<path${BODY} d="M11.8 18.2c-2.8-.6-5 1-5 3.6 0 2.8 2.2 4.6 5 4.6 2.6 0 4.8-1.6 5-4l.2-1.8c.2-2.4-2.2-4-5.2-3.4z"/>` +
    `<path${BODY} d="M15.4 13.6c-1.8-.8-3.8.2-3.8 2.2 0 .4.1.8.2 1.2 1-.8 2.4-1 3.6-.6z"/>` +
    `<circle${INK} cx="12.4" cy="24" r="1.8"/>` +
    `<path${GOLD} d="M14.6 15.4 25 5l2 2-10.4 10.4z"/>` +
    `<path${INK} d="M25.6 4.4l2.4 2.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>` +
    `<path${LINE} d="M11.8 18.2c-2.8-.6-5 1-5 3.6 0 2.8 2.2 4.6 5 4.6 2.6 0 4.8-1.6 5-4M14.6 15.4 25 5"/>`,
  ),
  // Music note.
  music: svg(
    `<path${BODY} d="M12.6 6.2h11.2v3h-8.6v11.4c0 2.4-1.8 4-4.2 4s-4-1.5-4-3.6 1.7-3.6 4-3.6c.9 0 1.7.3 2.4.7V9.2c0-1.7 1.4-3 3.2-3z" transform="translate(-1.4 0)"/>` +
    `<path${LINE} d="M11.2 9.2h11.2v3h-8.6v11.4c0 2.4-1.8 4-4.2 4s-4-1.5-4-3.6 1.7-3.6 4-3.6c.9 0 1.7.3 2.4.7V9.2z"/>`,
  ),
  // Muted note: note with a slash.
  mute: svg(
    `<path${BODY} d="M11.2 9.2h8.6v2.4h-6.4v9.2c0 2-1.5 3.3-3.5 3.3s-3.4-1.2-3.4-3 1.4-3 3.3-3c.7 0 1.4.2 2 .6V9.2z" opacity="0.85"/>` +
    `<path${LINE} d="M5 26.6 27 5.4" stroke-width="2"/>`,
  ),
  // Dance: a figure mid-step with arms up.
  dance: svg(
    `<circle${BODY} cx="16" cy="7.4" r="3"/>` +
    `<path${LINE} d="M16 10.6v7.2" stroke-width="2"/>` +
    `<path${LINE} d="M16 12.4 9.4 8.6M16 12.4l6.6-3.8" stroke-width="2"/>` +
    `<path${LINE} d="M16 17.8l-4.6 8M16 17.8l5.4 6.2-1.2 3" stroke-width="2"/>` +
    `<path${GOLD} d="M6.4 21.4l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1zM26 18.6l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>`,
  ),
};

const ATTRACTION_FALLBACK = ATTRACTIONS.music;

function lastSegment(kind) {
  const s = String(kind || '');
  const i = s.lastIndexOf('.');
  return i >= 0 ? s.slice(i + 1) : s;
}

/**
 * Inline SVG for a claw keepsake kind ('plush.wolf-pup', 'keychain.arch', 'wear.hat.claw-crown', ...).
 * Accepts the full item kind or just its last segment ('wolf-pup'). Unknown kinds get a generic plushie.
 * The string is safe to assign to innerHTML (no user text).
 */
export function keepsakeIconSvg(kind) {
  const k = String(kind || '');
  return KEEPSAKES[k] || KEEPSAKES[lastSegment(k)] || KEEPSAKE_FALLBACK;
}

/**
 * Inline SVG for a food-truck item by item id ('hot-cocoa') or by buff id ('warm_hands').
 * Unknown ids get the cocoa mug.
 */
export function foodIconSvg(idOrBuffId) {
  const key = String(idOrBuffId || '');
  const item = foodById(key) || foodByBuffId(key);
  return (item && FOOD[item.id]) || FOOD_FALLBACK;
}

/** Inline SVG glyph for an attraction/control: photo, claw, truck, busker, music, mute, dance. */
export function attractionIconSvg(kind) {
  return ATTRACTIONS[String(kind || '')] || ATTRACTION_FALLBACK;
}
