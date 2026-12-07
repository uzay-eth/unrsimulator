// Sending the block list to the server (MMO-API.md section 6). Pure, so node --test can drive it with fake timers.
// The whole list goes on every join and after every change, as hello parts; the server answers a complete list with
// {t:'mmo_blocks', n, sync}. Two timers, never shared: the edit timer gathers several taps into one list, the ack
// timer resends a list that was not answered. An answer to an older list never cancels a newer edit.
const REAL = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };

export function createBlockSync({ send, keys, parts, isOnline, timers = REAL, editMs = 300, retryMs = 3000, maxTries = 6 }) {
  let syncNo = 0, expectN = -1, editTimer = null, ackTimer = null, tries = 0;
  const clear = (t) => { if (t != null) timers.clearTimeout(t); return null; };
  function sendNow() {
    ackTimer = clear(ackTimer);
    if (!isOnline()) return false;
    const list = keys();
    const ps = parts(list);
    if (!ps) return false; // cannot happen with a list the block store accepted (it refuses what would not fit)
    const sync = ++syncNo;
    expectN = list.length;
    ps.forEach((p, i) => send({ t: 'mmo_hello', blocks: p, part: i, of: ps.length, sync }));
    ackTimer = timers.setTimeout(() => { ackTimer = null; if (tries++ < maxTries) sendNow(); }, retryMs + tries * 2000);
    return true;
  }
  return {
    // the server announced itself (join, reconnect): send at once
    connected() { tries = 0; editTimer = clear(editTimer); return sendNow(); },
    // the list changed: send after a short pause
    changed() { tries = 0; editTimer = clear(editTimer); editTimer = timers.setTimeout(() => { editTimer = null; sendNow(); }, editMs); },
    // the server's answer: only the newest list's answer counts, and it only stops the resend
    ack(m) { if (m?.sync === syncNo && m.n === expectN) { ackTimer = clear(ackTimer); tries = 0; } },
    get pending() { return { edit: editTimer != null, ack: ackTimer != null, sync: syncNo, expectN }; },
  };
}
