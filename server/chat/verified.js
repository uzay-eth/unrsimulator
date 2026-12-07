// Student status (wave 3B CHATON): one rule for the "UNR verified" badge and the student/visitor gate.
// A student is a live signed-in account whose sign-in code went to a UNR address (unr.edu, nevada.unr.edu). Everyone
// else (guests, simulated people, deleted accounts, sign-ins on another allowed domain) is a visitor. The server
// decides; frames only ever carry booleans (`verified: true` on a player/speaker/account, {t:'student', gate, student}
// to the player itself). Never the e-mail address, its domain or anything derived from it.
//
// The account row's `unr` column (server/chat/store.js) records the domain class of the last code sign-in. An account
// from before that column (unr NULL) counts as a student only while every allowed sign-in domain is a UNR one: then it
// can only have been made with a UNR address. Add another domain and such old accounts become visitors until they sign
// in with a code again (fail closed).
//
// Switches: VERIFIED_BADGE=1 (badge frames), STUDENT_GATE=1 (hub.auth.canStudy refuses visitors). Both off by default.
export const UNR_DOMAINS = Object.freeze(['unr.edu', 'nevada.unr.edu']);

/** cfg: chatConfig() -> {unrOnly, badge, gate} */
export function studentPolicy(cfg) {
  const list = Array.isArray(cfg?.allowedDomains) ? cfg.allowedDomains : [];
  const unrOnly = !cfg?.openSignup && list.length > 0 && list.every((d) => UNR_DOMAINS.includes(d));
  return { unrOnly, badge: !!cfg?.verifiedBadge, gate: !!cfg?.studentGate };
}

/** an accounts row -> is it a student (live, signed in with a UNR address)? */
export function isUnrRow(row, policy) {
  if (!row || row.deleted) return false;
  if (row.unr === 1) return true;
  if (row.unr === 0) return false;
  return !!policy?.unrOnly; // an account from before the unr column
}

/**
 * The outgoing-frame decorator used by server/chat/index.js send() while VERIFIED_BADGE=1. isStudentPid(pid) says
 * whether pid is a student. Returns the frame itself when nothing changes, otherwise a copy with `verified: true` on:
 *   chat     from (a real speaker; ambient players are not accounts)
 *   pm       from and to
 *   history  every item, as above
 *   auth     account, when signed_in
 * One frame object sent to many players is decorated once (WeakMap).
 */
export function createBadger(isStudentPid) {
  const done = new WeakMap();
  const who = (p) => (p && typeof p.pid === 'string' && isStudentPid(p.pid) ? { ...p, verified: true } : p);
  function line(m) {
    if (!m || typeof m !== 'object') return m;
    if (m.t === 'chat') { const f = who(m.from); return f === m.from ? m : { ...m, from: f }; }
    if (m.t === 'pm') {
      const f = who(m.from), to = who(m.to);
      return f === m.from && to === m.to ? m : { ...m, from: f, to };
    }
    return m;
  }
  return function badge(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    if (obj.t !== 'chat' && obj.t !== 'pm' && obj.t !== 'history' && obj.t !== 'auth') return obj;
    const hit = done.get(obj);
    if (hit) return hit;
    let out = obj;
    if (obj.t === 'history' && Array.isArray(obj.items)) {
      let changed = false;
      const items = obj.items.map((it) => { const x = line(it); if (x !== it) changed = true; return x; });
      if (changed) out = { ...obj, items };
    } else if (obj.t === 'auth') {
      if (obj.state === 'signed_in' && obj.account && typeof obj.account.pid === 'string' && isStudentPid(obj.account.pid)) out = { ...obj, account: { ...obj.account, verified: true } };
    } else out = line(obj);
    done.set(obj, out);
    return out;
  };
}
