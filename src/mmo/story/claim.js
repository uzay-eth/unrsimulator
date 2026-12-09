// Wave 3B STORY: what the campus server says before the page counts an arrival or a hand-in (server/year/index.js).
//  - arrive(id): the player reached an errand's place; the server checks it as a claim there and records it
//    (year_arrive -> year_arrive_ok, or year_err with step 'arrive');
//  - handIn(id): the player hands a quest in to its giver; the server pays it (year_reward), knew it was paid
//    (year_quest_done, or the id in its questsDone), or refuses it (year_err). Only then does the page finish the quest
//    and give the finds away.
// Each resolves to { ok: true } or { ok: false, code, ...the server's fields }; code 'timeout' when no answer came in
// time, 'offline' when nothing could be sent. One request per id at a time: a second call shares the first's answer.
// A hand-in the server could not record just now is asked once more by itself, half a second later, before the player
// hears of it: the server's 'internal' (it comes without a quest id: a write failed and was rolled back, for one the
// course reward that goes with the quest; nothing was paid and nothing taken) and a collect's 'try_again'. The server
// pays a quest once however often it is asked (an id it already paid answers year_quest_done), so asking again cannot
// pay twice. If the second try fails the same way the answer is { ok: false, code: 'internal' | 'try_again' } at once,
// with no wait, and the player can talk to the giver again straight away.
// Every request and every watch belongs to the account that made it (net.auth.account, null for a guest). After a
// sign-in or sign-out the ones still open are answered 'offline' and the watches are dropped: nothing is sent again
// for the account that left, and what the server then says to the new account is not taken as the old one's answer.
// A hand-in whose wait ran out (sent, no answer) is still watched: when the server's word that it paid comes later (the
// reward frame, year_quest_done, or the id in its state after a reconnect), onLatePaid(id) says so, once; its refusal
// coming late goes to onLateRefused(id, { ok: false, code, ... }), once (the page asks for the objective again); a new
// request for the id that is actually sent ends the watch (one that cannot be sent keeps it).
// The frames are year_* frames on the page's own socket (net.sendExt / net.on('message')): src/year/academics ignores
// the ones it does not know.

export const CLAIM_TIMEOUT_MS = 8000;
// a hand-in: the player stands at the giver waiting, so its wait is shorter; an answer that comes after it still counts
// (onLatePaid / onLateRefused below)
export const HAND_TIMEOUT_MS = 4000;
export const HAND_RETRY_MS = 500;
const RETRY_CODES = new Set(['internal', 'try_again']);
// a refusal sent without a quest id (the student/visitor gate, the major) answers every request still waiting
const NO_ID_REFUSALS = new Set(['visitor', 'must_declare_major']);

export function createServerClaims({ net, academics = null, timeoutMs = CLAIM_TIMEOUT_MS, handTimeoutMs = Math.min(timeoutMs, HAND_TIMEOUT_MS), retryMs = HAND_RETRY_MS, setTimer = setTimeout, clearTimer = clearTimeout, onLatePaid = () => {}, onLateRefused = () => {}, onRetry = () => {} } = {}) {
  const waiting = new Map(); // `${kind}:${id}` -> { kind, id, promise, resolve, timer }
  const late = new Set(); // hand-in ids whose wait ran out with no answer
  function latePaid(id) {
    if (!late.delete(id)) return;
    try { onLatePaid(id); } catch { /* ignore */ }
  }
  // academics: the client, or a function that returns it (it is made after the quest line)
  const acad = () => { try { return typeof academics === 'function' ? academics() : academics; } catch { return null; } };
  let acadBound = null;
  // whose page this is: the signed-in account's id, null for a guest (src/net/link.js keeps it in net.auth.account)
  const who = () => { try { const a = net?.auth?.account; return a ? String(a.pid ?? '') : null; } catch { return null; } };
  let owner = who();
  // Called before anything is read or sent: has the page's account changed since the last look?
  function checkOwner() {
    const now = who();
    if (now === owner) return;
    owner = now;
    late.clear();
    for (const w of [...waiting.values()]) settle(w, { ok: false, code: 'offline' });
  }

  function settle(w, result) {
    if (!waiting.has(`${w.kind}:${w.id}`)) return;
    waiting.delete(`${w.kind}:${w.id}`);
    if (w.timer !== null) clearTimer(w.timer);
    if (w.retryTimer != null) clearTimer(w.retryTimer);
    w.resolve(result);
  }
  // The server could not record a hand-in just now (RETRY_CODES). The first time: the same frame again in retryMs, the
  // wait started afresh. The second time: the answer, at once. It stays watched either way: if the server did pay
  // (this refusal belonged to another message of the page), its word still settles the quest.
  function retryOrSettle(w, fields) {
    if (w.kind !== 'hand') { settle(w, { ok: false, ...fields }); return; }
    if (w.retried || w.retryTimer != null) {
      if (w.retryTimer != null) return; // the second try is not sent yet: this refusal is the first one's echo
      late.add(w.id);
      settle(w, { ok: false, ...fields });
      return;
    }
    w.retried = true;
    // the first wait ends here, so it cannot run out in the half second before the second try
    if (w.timer !== null) { clearTimer(w.timer); w.timer = null; }
    try { onRetry(w.id, fields.code); } catch { /* ignore */ }
    w.retryTimer = setTimer(() => {
      w.retryTimer = null;
      checkOwner(); // another account's page now: not its hand-in (answered 'offline' there)
      if (!waiting.has(`${w.kind}:${w.id}`)) return;
      let sent = false;
      try { sent = !!net?.sendExt?.(w.frame); } catch { sent = false; }
      if (!sent) { late.add(w.id); settle(w, { ok: false, code: 'offline' }); return; }
      w.timer = setTimer(() => expire(w), handTimeoutMs);
    }, retryMs);
  }
  function expire(w) {
    if (!waiting.has(`${w.kind}:${w.id}`)) return;
    if (w.kind === 'hand') late.add(w.id);
    settle(w, { ok: false, code: 'timeout' });
  }
  const find = (kind, id) => waiting.get(`${kind}:${id}`) || null;

  function onMessage(m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('year_')) return;
    checkOwner();
    const id = typeof m.id === 'string' ? m.id : null;
    if (m.t === 'year_arrive_ok') { const w = id && find('arrive', id); if (w) settle(w, { ok: true, done: m.done === true }); return; }
    if (m.t === 'year_reward' || m.t === 'year_quest_done') {
      const w = id && find('hand', id);
      if (w) settle(w, { ok: true }); else if (id) latePaid(id);
      return;
    }
    if (m.t !== 'year_err' || typeof m.code !== 'string') return;
    const fields = { ...m };
    delete fields.t;
    if (id) {
      const wasLate = m.step !== 'arrive' && late.delete(id);
      const w = find(m.step === 'arrive' ? 'arrive' : 'hand', id);
      if (w) { if (RETRY_CODES.has(m.code)) retryOrSettle(w, fields); else settle(w, { ok: false, ...fields }); }
      else if (wasLate) { try { onLateRefused(id, { ok: false, ...fields }); } catch { /* ignore */ } }
      return;
    }
    if (NO_ID_REFUSALS.has(m.code)) { for (const w of [...waiting.values()]) settle(w, { ok: false, ...fields }); return; }
    // 'internal' names no quest: it answers the hand-ins still waiting (an arrival is checked again by itself)
    if (m.code === 'internal') for (const w of [...waiting.values()]) if (w.kind === 'hand') retryOrSettle(w, fields);
  }
  // the server's state already lists the quest (paid by another tab, or the reward frame was missed)
  function onState(state) {
    checkOwner();
    const done = Array.isArray(state?.questsDone) ? state.questsDone : null;
    if (!done) return;
    for (const w of [...waiting.values()]) if (w.kind === 'hand' && done.includes(w.id)) settle(w, { ok: true });
    for (const id of [...late]) if (done.includes(id)) latePaid(id);
  }

  const offs = [];
  if (net?.on) { offs.push(net.on('message', onMessage)); offs.push(net.on('auth', checkOwner)); }
  function bindAcademics() {
    const a = acad();
    if (!a?.on || acadBound === a) return;
    acadBound = a;
    offs.push(a.on('change', ({ state } = {}) => onState(state)));
  }

  function request(kind, id, frame) {
    bindAcademics();
    checkOwner();
    const have = find(kind, id);
    if (have) return have.promise;
    if (kind === 'hand') {
      const st = acad()?.getState?.();
      if (Array.isArray(st?.questsDone) && st.questsDone.includes(id)) return Promise.resolve({ ok: true });
    }
    const w = { kind, id, frame, timer: null, retryTimer: null, retried: false, resolve: null, promise: null };
    w.promise = new Promise((resolve) => { w.resolve = resolve; });
    waiting.set(`${kind}:${id}`, w);
    let sent = false;
    try { sent = !!net?.sendExt?.(frame); } catch { sent = false; }
    if (!sent) { settle(w, { ok: false, code: 'offline' }); return w.promise; }
    if (kind === 'hand') late.delete(id); // this request's answer settles it now
    w.timer = setTimer(() => expire(w), kind === 'hand' ? handTimeoutMs : timeoutMs);
    return w.promise;
  }

  return {
    arrive: (id) => request('arrive', id, { t: 'year_arrive', id }),
    // handIn: the server takes a collect's finds with the hand-in (server/year/index.js); a claim without it takes none
    handIn: (id) => request('hand', id, { t: 'year_quest', id, handIn: true }),
    pending: (id) => !!(find('arrive', id) || find('hand', id)),
    dispose() { for (const off of offs) { try { off?.(); } catch { /* ignore */ } } late.clear(); for (const w of [...waiting.values()]) settle(w, { ok: false, code: 'offline' }); },
  };
}
