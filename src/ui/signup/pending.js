// The sign-up waiting for its emailed code: { email, consent, sentAt, resendAt, expiresAt } (ms on the page's clock).
// One per page, shared by the in-game sign-in dialog and the Welcome screen's, so a code asked for on one can be entered
// on the other. Memory only, never localStorage or sessionStorage: it dies with the page, and once the code expired.

let cur = null;

/** the pending sign-up, or null when there is none or its code has expired by `now` */
export function get(now = Date.now()) {
  if (!cur) return null;
  if (!(Number(now) < cur.expiresAt)) { cur = null; return null; }
  return { ...cur, consent: { ...cur.consent } };
}

/** stores nothing (and drops what was there) without an address, a consent with terms and the age line, or a deadline */
export function set({ email, consent, sentAt, resendAt, expiresAt } = {}) {
  const consentOk = !!consent && typeof consent === 'object' && typeof consent.terms === 'string' && consent.terms !== '' && consent.age === true;
  if (typeof email !== 'string' || !email || !consentOk || !Number.isFinite(expiresAt)) { cur = null; return; }
  cur = {
    email,
    consent: { ...consent },
    sentAt: Number(sentAt) || 0,
    resendAt: Number(resendAt) || 0,
    expiresAt,
  };
}

export function clear() { cur = null; }
