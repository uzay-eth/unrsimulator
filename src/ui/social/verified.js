// "UNR verified" badge (wave 3B CHATON): a small check mark next to the name of a player who signed in with a UNR
// e-mail. The server decides (server/chat/verified.js, VERIFIED_BADGE=1) and sends only `verified: true`; this file only
// draws it, and only with VITE_VERIFIED=1. Simulated people and guests never carry it.
// Kept out of src/config.js on purpose (as src/ui/social/chat-box.js), so other lanes' edits there do not collide.
export const VERIFIED = !!(import.meta.env && import.meta.env.VITE_VERIFIED === '1');

export const VERIFIED_LABEL = 'UNR verified';
export const VERIFIED_TITLE = 'UNR verified: signed in with a UNR e-mail';
const FILL = '#2f7de1', CHECK = '#ffffff';
const SVG = `<svg viewBox="0 0 16 16" width="100%" height="100%" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="8" fill="${FILL}"/><path d="M4.4 8.3l2.4 2.4 4.8-5" fill="none" stroke="${CHECK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

let shown = VERIFIED;
/** tests only: the build switch as if VITE_VERIFIED were set (node has no import.meta.env) */
export function _setVerifiedForTests(on) { shown = !!on; }

/** is this player/speaker/account verified (switch on and the server said so)? */
export function isVerified(x, on = shown) {
  return !!on && !!x && x.verified === true;
}

/**
 * The DOM badge: <span class="vbadge" role="img" aria-label="UNR verified" title="...">svg</span>. A sibling of the name
 * element, never inside it (code reads the name's textContent). doc: a document (tests pass a fake one).
 */
export function badgeEl(doc = globalThis.document) {
  const s = doc.createElement('span');
  s.className = 'vbadge';
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', VERIFIED_LABEL);
  s.title = VERIFIED_TITLE;
  s.innerHTML = SVG;
  return s;
}

/** appends the badge after `nameEl` when x is verified; returns true when it did */
export function addBadge(nameEl, x, on = shown) {
  if (!isVerified(x, on) || !nameEl || typeof nameEl.after !== 'function') return false;
  nameEl.after(badgeEl(nameEl.ownerDocument || globalThis.document));
  return true;
}

/**
 * The badge inside the name element, after its text, for a name that is a block or a grid item (the Character window,
 * the sheet), where a sibling would land on its own line. Safe there: the SVG adds no text, so textContent stays the name.
 */
export function appendBadge(nameEl, x, on = shown) {
  if (!isVerified(x, on) || !nameEl || typeof nameEl.append !== 'function') return false;
  nameEl.append(badgeEl(nameEl.ownerDocument || globalThis.document));
  return true;
}

/** the same mark on a 2D canvas (name plates): a filled circle with a check, centred at (cx, cy), radius r */
export function drawMark(g, cx, cy, r) {
  g.fillStyle = FILL;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  const k = r / 8;
  g.strokeStyle = CHECK; g.lineWidth = Math.max(1.2, 2 * k); g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(cx - 3.6 * k, cy + 0.3 * k); g.lineTo(cx - 1.2 * k, cy + 2.7 * k); g.lineTo(cx + 3.6 * k, cy - 2.3 * k); g.stroke();
}
