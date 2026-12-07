// The one open duel invite to a presence player, and which server replies belong to it. Pure, for node --test.
// Each invite carries a request number (`req`) that the server echoes in `mmo_sent` and in early refusals; once
// `mmo_sent` gives the invite id, results are matched on that id. A reply for anything else is dropped, so a late
// answer can never resolve the next invite. An invite cancelled (or given up by a timeout) before its `mmo_sent`
// arrived is remembered, and the cancel is sent the moment that `mmo_sent` comes.
const MAX_REMEMBERED = 16;

export function createInviteTracker() {
  let seq = 0;
  let open = null;              // { req, person, inv }
  const abandoned = new Map();  // req -> true: given up before the server's mmo_sent
  const IGNORE = { type: 'ignore' };
  function abandon(o) {
    if (o.inv) return { t: 'mmo_cancel', inv: o.inv };
    abandoned.set(o.req, true); // never evicted: start() refuses a new invite while this list is full
    return null;
  }
  return {
    get open() { return open; },
    // too many invites were given up before the server acknowledged them: no new one until one of them resolved
    // (its mmo_sent, its early refusal, or the connection dropping). An entry is never thrown away to make room:
    // the cancel it stands for would be lost and its duel could start.
    get full() { return abandoned.size >= MAX_REMEMBERED; },
    // -> the request number to send, or null while another invite is open or the list above is full
    start(person) { if (open || abandoned.size >= MAX_REMEMBERED) return null; open = { req: ++seq, person, inv: null }; return open.req; },
    // the request never left this client (the socket refused it): nothing to remember
    discard() { open = null; },
    // mmo_sent -> { type: 'sent', ttl } | { type: 'cancel', send } (an abandoned request) | IGNORE
    sent(m) {
      if (Number.isInteger(m?.req) && abandoned.has(m.req)) { abandoned.delete(m.req); return { type: 'cancel', send: { t: 'mmo_cancel', inv: m.inv } }; }
      if (!open || open.inv || !Number.isInteger(m?.req) || m.req !== open.req) return IGNORE;
      open.inv = m.inv;
      return { type: 'sent', ttl: m.ttl };
    },
    // mmo_result -> { type: 'end', state, person } | IGNORE
    result(m) {
      // an early refusal of a request that was given up before its mmo_sent: that request is over, forget it
      if (m && m.inv == null && Number.isInteger(m.req) && abandoned.has(m.req)) { abandoned.delete(m.req); return IGNORE; }
      if (!open || !m) return IGNORE;
      const mine = m.inv != null ? (open.inv != null && m.inv === open.inv) : (Number.isInteger(m.req) && m.req === open.req && open.inv == null);
      if (!mine) return IGNORE;
      const o = open; open = null;
      return { type: 'end', state: m.state, person: o.person };
    },
    // the player cancelled, or a fallback timer gave up -> the frame to send now (or null: sent when mmo_sent comes)
    cancel() { if (!open) return { had: false, send: null }; const o = open; open = null; return { had: true, person: o.person, req: o.req, inv: o.inv, send: abandon(o) }; },
    // the connection dropped: the server cancels everything of this socket itself
    reset() { open = null; abandoned.clear(); },
  };
}

// A cancelled invite can still be accepted over there before the cancel arrives, and the server then starts the
// duel. This remembers every invite this side cancelled until the server says how that very invite ended (its
// result carries the invite id, or the request number when it never got an id), so a duel that begins with that
// person meanwhile is left at once, however late the start is processed (a tab that was busy). There is no time
// limit: a record goes when its own invite resolves or when the connection drops (the server cancels everything of a
// closed socket). Accepting an invite FROM that person does not remove it: that is another invite with another id,
// and the cancelled one's start must still be left if it comes (`wanted` below covers a server that names no id).
// Pure, for node --test.
export function createCancelRace({ max = 32 } = {}) {
  const recs = []; // { key, req, inv }
  const drop = (i) => recs.splice(i, 1);
  return {
    // this side cancelled its invite `req` (with id `inv` once the server gave one) to the person `key`
    // (no record is thrown away to make room: `full` says when the caller must not send another invite yet)
    note(key, req = null, inv = null) { recs.push({ key, req, inv }); },
    get full() { return recs.length >= max; },
    // the server's mmo_sent for a request that was cancelled before it had an id
    bind(req, inv) { for (const r of recs) if (r.req === req && r.inv == null) r.inv = inv; },
    // the server's mmo_result: that invite is over, whatever way (m.inv, or m.req for one refused before it had an id)
    resolved(m) {
      if (!m) return false;
      const i = recs.findIndex((r) => (m.inv != null ? r.inv === m.inv : Number.isInteger(m.req) && r.req === m.req && r.inv == null));
      if (i < 0) return false;
      drop(i);
      return true;
    },
    clear() { recs.length = 0; },
    get size() { return recs.length; },
    has(key) { return recs.some((r) => r.key === key); },
    // a duel with `key` just began: leave it? Yes when an invite to them that this side cancelled is still
    // unresolved, unless this side wants a duel with them anyway (`wanted`: it accepted their invite, or has a new
    // invite out to them).
    // When the start says which invite it comes from (`inv`, server/mmo through the snow start frame), that decides
    // alone: the start of an invite this side cancelled is left even while a NEW invite to the same person is out
    // (the new one has another id and gets its own start); a start of any other invite is not this record's business.
    shouldLeave(key, wanted = false, inv = null) {
      if (inv != null) return recs.some((r) => r.inv === inv);
      if (!recs.some((r) => r.key === key)) return false;
      return !wanted;
    },
  };
}

// A duel just began with `key`, started from the invite `inviteId` (null when the server names none, or for a duel
// with a campus character). Is it the open outgoing invite's own duel? If not, that invite must be cancelled: it
// would stay open behind the fight with no panel to cancel it from, and accepted later it would start another duel.
// `out`: { personKey, simulated, openInv } of the open invite (openInv: its server id, null before mmo_sent).
export function duelIsOfOpenInvite(out, key, inviteId = null) {
  if (out.personKey !== key) return false;          // a duel with someone else
  if (out.simulated || inviteId == null) return true; // a campus character's own answer, or a server that names no invite
  return out.openInv != null && out.openInv === inviteId; // the same person: only the start of this very invite
}
