// Wave 3B STORY: what the campus server says before the page counts an arrival or a hand-in (server/year/index.js).
//  - arrive(id): the player reached an errand's place; the server checks it as a claim there and records it
//    (year_arrive -> year_arrive_ok, or year_err with step 'arrive');
//  - handIn(id): the player hands a quest in to its giver; the server pays it (year_reward), knew it was paid
//    (year_quest_done, or the id in its questsDone), or refuses it (year_err). Only then does the page finish the quest
//    and give the finds away.
// Each resolves to { ok: true } or { ok: false, code, ...the server's fields }; code 'timeout' when no answer came in
// time, 'offline' when nothing could be sent. One request per id at a time: a second call shares the first's answer.
// A hand-in whose wait ran out (sent, no answer) is still watched: when the server's word that it paid comes later (the
// reward frame, year_quest_done, or the id in its state after a reconnect), onLatePaid(id) says so, once; its refusal
// coming late goes to onLateRefused(id, { ok: false, code, ... }), once (the page asks for the objective again); a new
// request for the id that is actually sent ends the watch (one that cannot be sent keeps it).
// The frames are year_* frames on the page's own socket (net.sendExt / net.on('message')): src/year/academics ignores
// the ones it does not know.

export const CLAIM_TIMEOUT_MS = 8000;
// a refusal sent without a quest id (the student/visitor gate, the major) answers every request still waiting
const NO_ID_REFUSALS = new Set(['visitor', 'must_declare_major']);

export function createServerClaims({ net, academics = null, timeoutMs = CLAIM_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout, onLatePaid = () => {}, onLateRefused = () => {} } = {}) {
  const waiting = new Map(); // `${kind}:${id}` -> { kind, id, promise, resolve, timer }
  const late = new Set(); // hand-in ids whose wait ran out with no answer
  function latePaid(id) {
    if (!late.delete(id)) return;
    try { onLatePaid(id); } catch { /* ignore */ }
  }
  // academics: the client, or a function that returns it (it is made after the quest line)
  const acad = () => { try { return typeof academics === 'function' ? academics() : academics; } catch { return null; } };
  let acadBound = null;

  function settle(w, result) {
    if (!waiting.has(`${w.kind}:${w.id}`)) return;
    waiting.delete(`${w.kind}:${w.id}`);
    if (w.timer !== null) clearTimer(w.timer);
    w.resolve(result);
  }
  const find = (kind, id) => waiting.get(`${kind}:${id}`) || null;

  function onMessage(m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('year_')) return;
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
      if (w) settle(w, { ok: false, ...fields });
      else if (wasLate) { try { onLateRefused(id, { ok: false, ...fields }); } catch { /* ignore */ } }
      return;
    }
    if (NO_ID_REFUSALS.has(m.code)) for (const w of [...waiting.values()]) settle(w, { ok: false, ...fields });
  }
  // the server's state already lists the quest (paid by another tab, or the reward frame was missed)
  function onState(state) {
    const done = Array.isArray(state?.questsDone) ? state.questsDone : null;
    if (!done) return;
    for (const w of [...waiting.values()]) if (w.kind === 'hand' && done.includes(w.id)) settle(w, { ok: true });
    for (const id of [...late]) if (done.includes(id)) latePaid(id);
  }

  const offs = [];
  if (net?.on) offs.push(net.on('message', onMessage));
  function bindAcademics() {
    const a = acad();
    if (!a?.on || acadBound === a) return;
    acadBound = a;
    offs.push(a.on('change', ({ state } = {}) => onState(state)));
  }

  function request(kind, id, frame) {
    bindAcademics();
    const have = find(kind, id);
    if (have) return have.promise;
    if (kind === 'hand') {
      const st = acad()?.getState?.();
      if (Array.isArray(st?.questsDone) && st.questsDone.includes(id)) return Promise.resolve({ ok: true });
    }
    const w = { kind, id, timer: null, resolve: null, promise: null };
    w.promise = new Promise((resolve) => { w.resolve = resolve; });
    waiting.set(`${kind}:${id}`, w);
    let sent = false;
    try { sent = !!net?.sendExt?.(frame); } catch { sent = false; }
    if (!sent) { settle(w, { ok: false, code: 'offline' }); return w.promise; }
    if (kind === 'hand') late.delete(id); // this request's answer settles it now
    w.timer = setTimer(() => {
      if (!waiting.has(`${kind}:${id}`)) return;
      if (kind === 'hand') late.add(id);
      settle(w, { ok: false, code: 'timeout' });
    }, timeoutMs);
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
