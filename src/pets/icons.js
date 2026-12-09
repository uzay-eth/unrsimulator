// Species silhouettes for the Bag, the Player Market, the HUD badge and the Companion Pets window.
// Pure module: no DOM and no CSS. Strokes use currentColor; fills use the Bag's .ei-body / --econ-c hook.
import { petByKind, petBySpecies } from '../../shared/pets.js';

const SVG_OPEN = '<svg class="pet-ico" viewBox="0 0 32 32" aria-hidden="true">';
const SVG_CLOSE = '</svg>';

function svg(body) {
  return SVG_OPEN + body + SVG_CLOSE;
}

// A light crisp outline so the shape stays readable on a dark tile and on the HUD pill.
const LINE = ' class="pet-ico-line" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round"';

const ICONS = {
  // Pointed ears, short snout, body, and a tail lifted as if mid-wag.
  'wolf-pup': svg(
    '<path class="ei-body" fill="currentColor" d="M7.2 13.2 10.2 4.6l3.4 6.2-1.6 1.2zM21.6 10.8l3.4-6.2 3 8.6-4.8-1.2z"/>' +
    '<path class="ei-body" fill="currentColor" d="M9.2 14.2c1.6-3.2 4-4.6 6.8-4.6s5.2 1.4 6.8 4.6c.6 1.2.4 2.4-.4 3.2-1.6 4.6-3.6 6.4-6.4 6.4s-4.8-1.8-6.4-6.4c-.8-.8-1-2-.4-3.2z"/>' +
    '<path class="ei-lid" fill="currentColor" d="M13.2 17.6c.6 1.4 1.6 2.2 2.8 2.2s2.2-.8 2.8-2.2c-1 .6-1.8.8-2.8.8s-1.8-.2-2.8-.8z"/>' +
    '<path class="ei-body" fill="currentColor" d="M22.4 16.4c2.4.2 4.6-.6 6.2-2.4.6 2.2-.2 4-2.2 5.2-2.2 1.2-4 1-5.4.2.6-1 .9-2 1.4-3z"/>' +
    '<circle fill="currentColor" cx="12.4" cy="15.2" r="0.8"/><circle fill="currentColor" cx="19.6" cy="15.2" r="0.8"/>' +
    `<path${LINE} d="M7.2 13.2 10.2 4.6l3.4 6.2M21.6 10.8l3.4-6.2L28 13.2M9.2 14.2c1.6-3.2 4-4.6 6.8-4.6s5.2 1.4 6.8 4.6c1.4 6.2-1.2 10-6.8 10s-8.2-3.8-6.8-10zM22.6 16.2c2.2.4 4.4-.4 6-2.2"/>`,
  ),
  // Tall ears with black tips, a small hopping body and a tucked hind foot.
  jackrabbit: svg(
    '<path class="ei-body" fill="currentColor" d="M11.2 3.2c.8 0 1.6.8 1.8 2.2.4 2.6.2 6.2-.4 8.2-.4-3.2-1-6.6-1.4-8.2-.2-1.2 0-2.2 0-2.2z"/>' +
    '<path class="ei-body" fill="currentColor" d="M18.6 3.2c.8 0 1.6.8 1.8 2.2.4 2.6.2 6.2-.4 8.2-.4-3.2-1-6.6-1.4-8.2-.2-1.2 0-2.2 0-2.2z"/>' +
    '<path class="pet-ico-ink" fill="currentColor" d="M11.4 3.4c.5 0 1 .5 1.1 1.4.2 1.2.1 2.2-.1 3-.4-1.4-.8-3.2-1-4.4zM18.8 3.4c.5 0 1 .5 1.1 1.4.2 1.2.1 2.2-.1 3-.4-1.4-.8-3.2-1-4.4z"/>' +
    '<path class="ei-body" fill="currentColor" d="M8.4 22.4c.2-4.6 3.2-8.2 7.6-8.2 3.6 0 6.4 2.2 7.4 5.4 1.2.2 2.6 1 3.2 2.2-1.6 1.6-3.6 2-5.4 1.6-1.2 2.4-3.4 3.8-6 3.8-4.2 0-7.2-2.2-7.2-4.8z"/>' +
    '<path class="ei-lid" fill="currentColor" d="M7.2 24.6c1.2 1.2 2.2.6 3.2-.4-.8 1.6-2.4 2.2-3.8 1.4-.6-.4-.2-1.2.6-1z"/>' +
    `<path${LINE} d="M11.2 3.2c.6 4.8.2 8.4-.2 10.2M20.2 3.2c.6 4.8.2 8.4-.2 10.2M10 18.4c2.4-2.6 8.8-3.2 12.2.4 1.6.4 3.6 1.4 4.6 2.8M8.6 22.2c.8 3.6 3.6 6.2 7.4 6.2 3.2 0 5.6-1.6 6.8-4"/>`,
  ),
  // Plump body, a bright neck ruff, and a fan of tail feathers.
  'sage-grouse': svg(
    '<path class="ei-lid" fill="currentColor" d="M4.2 16.2c1.6-3.2 3.4-4.6 5.2-4.2 1.2-2.2 2.6-3.2 4.2-2.4-1.6 2.4-2.2 4.4-1.8 6.2-2.4.2-4.8.8-7.6.4z"/>' +
    '<path class="ei-body" fill="currentColor" d="M12.4 14.6c2.2-3.4 6.4-4.6 9.2-2.4 2.4 1.8 3.2 4.4 2.4 7.2.8 1.6.6 3.4-.6 4.6-2.4 2.4-6.4 3.2-9.6 1.6-2.8-1.4-4-4-3.6-6.8-.2-1.4.6-2.8 2.2-4.2z"/>' +
    '<path class="ei-lid" fill="currentColor" d="M16.8 12.2c2.6.2 4.4 1.4 5.2 3.2-1.6.6-3.4.6-5.2.2-.8-1.4-.8-2.4 0-3.4z"/>' +
    '<circle class="ei-body" fill="currentColor" cx="22.6" cy="15.2" r="1.5"/>' +
    '<path class="pet-ico-ink" fill="currentColor" d="M23.6 15.6 27.2 16.4 23.8 17.2z"/>' +
    `<path${LINE} d="M6.2 16.4c2-2.8 4.2-3.8 6.4-3.2M12.8 15.2c2-2.6 6-3.6 9-1.6 2.6 1.8 3.4 5 1.6 8.2-2.6 2.8-7.4 3.4-10.4 1.2-2.4-1.6-3.6-4.2-3-7M18.4 12.4c1.8 1 3.6 1.6 5.4 1.4"/>`,
  ),
  // A round glass bowl with a trout curved inside it.
  'tahoe-trout': svg(
    '<circle class="ei-lid" fill="currentColor" opacity="0.28" cx="16" cy="16.2" r="10.2"/>' +
    '<path class="ei-body" fill="currentColor" d="M8.4 17.2c1.2-2.6 3.4-4 6.2-3.6 1.6.2 2.8 0 4.2-.8 1.6 1.4 2.6 2.2 4.6 2.2-1.2 1.6-2.4 2.2-4.2 2.4-1.2 1.6-2.8 2.6-4.8 2.6-2.4 0-4.4-1.2-6-2.8z"/>' +
    '<path class="ei-lid" fill="currentColor" d="M9.2 16.4c1.4-.8 2.6-.6 3.6.2-1.2.8-2.4.8-3.6-.2z"/>' +
    '<circle fill="currentColor" cx="18.6" cy="15.2" r="0.7"/>' +
    `<circle${LINE} cx="16" cy="16.2" r="10.2"/>` +
    `<path${LINE} d="M8.6 17.4c2.2-3.2 5.4-4.2 8.6-2.6 2.2 1 4 1 6.2.2"/>`,
  ),
  // Spread wings, a sharp beak, and a short tail: a raven gliding.
  raven: svg(
    '<path class="ei-body" fill="currentColor" d="M3.2 15.6c3.2-3.6 6.4-4.8 9.2-3.6-.8 1.6-1 3.2-.4 4.6-2.8.2-5.6-.2-8.8-1z"/>' +
    '<path class="ei-body" fill="currentColor" d="M19.2 12.2c3.2-1.2 6.4-.2 9.6 2.6-3.2.6-6 .4-8.6-.6-.4-.8-.6-1.4-1-2z"/>' +
    '<path class="ei-body" fill="currentColor" d="M12.2 13.4c2.4-2.2 5.2-2.4 7.4-.6 1.2 2.4.6 5.2-1.6 7.2-1.6-1.2-2.4-3.2-2.2-5.4-1.4.8-2.6 2-3.2 3.6-1.4-1.4-1.8-3.2-.4-4.8z"/>' +
    '<path class="pet-ico-ink" fill="currentColor" d="M19.2 14.2 24.6 15.4 19.4 16.6z"/>' +
    '<path class="ei-lid" fill="currentColor" d="M11.2 18.4c-1.6.8-2.8 2-3.4 3.4 1.6-.2 3-.8 4-1.8.2-.6.2-1.2-.6-1.6z"/>' +
    `<path${LINE} d="M3.2 15.6c3.4-3.2 6.8-4.2 9.6-2.8M28.8 14.8c-3.2-2.4-6.6-2.8-9.4-1.2M13.2 13.6c2.2-1.8 4.8-1.6 6.6.2 1.4 3 .2 6-2.4 7.4M11.4 18.2c-1.4 1.4-2.6 2.6-3.6 3.6"/>`,
  ),
  // A mountain lamb with a pair of curved horns.
  'bighorn-lamb': svg(
    '<path class="pet-ico-gold" d="M10.4 11.2c-.2-3.2 1.6-6.2 3.4-7.2-.6 2.6-.4 4.8.6 6.4-1.6.2-3.2.4-4 .8z"/>' +
    '<path class="pet-ico-gold" d="M21.6 11.2c.2-3.2-1.6-6.2-3.4-7.2.6 2.6.4 4.8-.6 6.4 1.6.2 3.2.4 4 .8z"/>' +
    '<path class="ei-body" fill="currentColor" d="M11.2 13.6c1.4-2.4 3.2-3.4 4.8-3.4s3.4 1 4.8 3.4c1.6 2.6 1.4 5.2-.2 7.2 1.8.8 3.4 2.2 4 3.8-2 .8-4 .4-5.6-.4-1.2 2.2-3 3.4-5.2 3.4s-4-1.2-5.2-3.4c-1.6.8-3.6 1.2-5.6.4.6-1.6 2.2-3 4-3.8-1.6-2-.8-4.6-.8-7.2z"/>' +
    '<circle class="ei-lid" fill="currentColor" cx="13.4" cy="15.4" r="0.7"/>' +
    '<circle class="ei-lid" fill="currentColor" cx="18.6" cy="15.4" r="0.7"/>' +
    `<path${LINE} d="M10.6 11.2C10 7.6 12.2 4.8 14 4.2M21.4 11.2C22 7.6 19.8 4.8 18 4.2M11.4 14.2c1.2-2.2 3-3.2 4.6-3.2s3.4 1 4.6 3.2c1.8 4.6-.4 9.2-4.6 10.6-4.2-1.4-6.4-6-4.6-10.6z"/>`,
  ),
};

const PAW = svg(
  '<circle class="ei-body" fill="currentColor" cx="8.2" cy="11.2" r="2.3"/>' +
  '<circle class="ei-body" fill="currentColor" cx="13.4" cy="7.6" r="2.3"/>' +
  '<circle class="ei-body" fill="currentColor" cx="18.6" cy="7.6" r="2.3"/>' +
  '<circle class="ei-body" fill="currentColor" cx="23.8" cy="11.2" r="2.3"/>' +
  '<path class="ei-body" fill="currentColor" d="M10.2 16.2c.8-1.6 2.4-2.6 5.8-2.6s5 .1 5.8 2.6c1 2.8.6 6.2-1.6 8.2-2 1.8-6.4 1.8-8.4 0-2.2-2-2.6-5.4-1.6-8.2z"/>' +
  `<path${LINE} d="M8.2 8.8a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM13.4 5.3a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM18.6 5.3a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM23.8 8.8a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM11.2 16.4c1.2-1.2 3-1.8 4.8-1.8s3.6.6 4.8 1.8c1.6 3.4.4 6.8-2.2 8.2-2.4 1.2-5.2.6-7.4-1.4-1.6-1.6-2-4.2 0-6.8z"/>`,
);

/**
 * Inline SVG for a species id ('wolf-pup') or an item kind ('pet.wolf-pup').
 * Unknown species get a paw. The string is safe to assign to innerHTML (no user text).
 */
function speciesKey(speciesOrKind) {
  if (speciesOrKind && typeof speciesOrKind === 'object') {
    return speciesKey(speciesOrKind.species || speciesOrKind.kind);
  }
  const spec = petBySpecies(speciesOrKind) || petByKind(speciesOrKind);
  return spec?.species || '';
}

export function petIconSvg(speciesOrKind) {
  const key = speciesKey(speciesOrKind);
  return (key && ICONS[key]) || PAW;
}

/** True when `petIconSvg` drew a real species and not the paw fallback. */
export function petIconIsSpecies(speciesOrKind) {
  const spec = petBySpecies(speciesOrKind) || petByKind(speciesOrKind);
  return !!(spec && ICONS[spec.species]);
}
