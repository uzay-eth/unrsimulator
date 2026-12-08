// CI2-3: a seeded fuzz over event orders around the wait after an auth change. Each run plays a random sequence of:
// auth frames (server signed_in to A or B, server signed_out, the link's local sign-out sent or unsent); a socket
// closing with a state event, or with only the link's 'socket' event (no state change); a socket opening; year_state
// with each HOLDER_REASON, with a holder-kind change or with no reason, to a guest or to account A or B; econ_state
// frames of the holder YEAR has bound on the socket at that moment (a guest or an account, whatever the link's auth
// says: the socket is ordered, so a frame is always of the holder of the last year_state before it); and the clock. Then the socket goes stable the way the link and the server make it (an unanswered
// sent sign-out is force-closed after the link's OUT_WAIT_MS; the next hello carries the link's auth; YEAR binds that
// holder; the server answers each hello with its state). Two properties:
//  (i) once the socket is stable, the wait ends and the holder's state shows within REBIND_FALLBACK_MS + OUT_WAIT_MS;
//  (ii) no econ_state applies, and canAct is never true, while YEAR's holder kind disagrees with the link's auth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, REBIND_FALLBACK_MS, HOLDER_REASONS } from './client.js';
import { fakeNet, fakeYear, econState, clock } from './testkit.mjs';

const OUT_WAIT_MS = 4000; // src/net/link.js: an unanswered sign-out's socket is replaced after this
const RUNS = Number(process.env.CI2_FUZZ_RUNS || 3000);
const STEPS = Number(process.env.CI2_FUZZ_STEPS || 40);
const REASONS = [...HOLDER_REASONS];
const SILVER = { guest: 1, A: 2, B: 3 }; // each holder's state is tagged by its silver

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function run(seed) {
  const r = rng(seed); const pick = (a) => a[Math.floor(r() * a.length)];
  const net = fakeNet();
  const year = fakeYear({ holderKind: 'guest' });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  const log = [];
  let rev = 0, yHolder = 'guest', outUnanswered = false;
  const linkKind = () => (net.auth.account ? 'account' : 'guest');
  const yearKnown = () => { const ys = year.getState(); return ys.online && ys.serverAuthoritative && ys.holderKind; };
  const disagree = () => { const k = yearKnown(); return !!k && k !== linkKind(); };
  const fail = (what) => { throw new Error(`seed ${seed}: ${what}\n  ${log.join('\n  ')}`); };
  // (ii) at every applied state (recorded: the client catches a listener's throw) and after every step
  const bad = [];
  client.on('state', () => { if (disagree()) bad.push(`a state applied while YEAR holds ${year.getState().holderKind} and the link is ${linkKind()}`); });
  const check = () => { if (bad.length) fail(bad[0]); if (client.canAct && disagree()) fail('canAct while the kinds disagree'); };
  const setYear = (holder, reason) => { yHolder = holder; year.set({ online: true, serverAuthoritative: true, holderKind: holder === 'guest' ? 'guest' : 'account' }, reason); };
  const state = (holder) => net.recv(econState({ rev: ++rev, silver: SILVER[holder] }));
  // the server answers every hello on an online socket with the state of the holder YEAR has bound (not locked)
  let seen = 0;
  const answer = (holder) => { const n = net.of('econ_hello').length; if (n > seen) { seen = n; if (net.state === 'online') state(holder); } };
  net.recv({ t: 'econ_cfg', on: true });
  state('guest');

  for (let i = 0; i < STEPS; i++) {
    const online = net.state === 'online';
    const ev = pick(['in', 'out', 'local-sent', 'local-unsent', 'close-state', 'close-socket', 'open', 'year', 'year', 'state', 'state', 'clock', 'clock']);
    log.push(`${ev}${online ? '' : ' (offline)'}`);
    switch (ev) {
      case 'in': { if (!online) break; const who = pick(['A', 'B']); log.push(`  -> ${who}`); outUnanswered = false; net.auth.account = { pid: who, name: who }; net.emit('auth', { t: 'auth', state: 'signed_in' }); break; }
      case 'out': { if (!online) break; outUnanswered = false; net.auth.account = null; net.emit('auth', { t: 'auth', state: 'signed_out' }); break; }
      case 'local-sent': { if (!online || !net.auth.account) break; outUnanswered = true; net.auth.account = null; net.emit('auth', { t: 'auth', state: 'signed_out', local: true, sent: true }); break; }
      case 'local-unsent': { if (online || !net.auth.account) break; net.auth.account = null; net.emit('auth', { t: 'auth', state: 'signed_out', local: true, sent: false }); break; }
      case 'close-state': { if (!online) break; outUnanswered = false; net.state = 'retrying'; net.emit('socket', { open: false }); net.emit('state', 'retrying'); year.set({ online: false, holderKind: null }, 'offline'); break; }
      case 'close-socket': { if (online) break; outUnanswered = false; net.emit('socket', { open: false }); break; } // dies before welcome: no state event
      case 'open': { if (online) break; net.state = 'online'; net.emit('state', 'online'); setYear(net.auth.account ? net.auth.account.pid : 'guest', null); break; }
      case 'year': {
        if (!online) break;
        const holder = pick(['guest', 'A', 'B']);
        // YEAR re-binds one account to another only with a reason (account_merged; server/year checkAccountTransition)
        const reason = holder !== 'guest' && yHolder !== 'guest' && holder !== yHolder ? pick(REASONS) : pick([null, null, ...REASONS]); log.push(`  -> ${holder} ${reason}`); setYear(holder, reason); break; }
      case 'state': { if (!online) break; state(yHolder); break; }
      case 'clock': c.run(Math.floor(r() * 3000)); break;
    }
    answer(yHolder);
    check();
  }

  // the socket goes stable: the link's force close of an unanswered sign-out, a socket online, YEAR bound to the
  // link's holder, every hello answered with that holder's state
  log.push(`-- stable (link ${net.auth.account?.pid || 'guest'}, YEAR ${yHolder}, ${net.state}, shown ${client.state?.silver})`);
  const forced = outUnanswered && net.state === 'online';
  if (forced) { c.run(OUT_WAIT_MS); net.state = 'retrying'; net.emit('socket', { open: false }); net.emit('state', 'retrying'); year.set({ online: false, holderKind: null }, 'offline'); }
  const target = net.auth.account ? net.auth.account.pid : 'guest';
  if (net.state !== 'online') { net.state = 'online'; net.emit('state', 'online'); setYear(target, null); }
  else if (yHolder !== target) setYear(target, target === 'guest' ? 'signed_out' : 'account_merged');
  const t0 = Date.now(); let waited = forced ? OUT_WAIT_MS : 0; // from the moment the socket went stable
  answer(target);
  const BOUND = REBIND_FALLBACK_MS + OUT_WAIT_MS;
  while (!(client.state && client.state.silver === SILVER[target] && client.canAct) && waited <= BOUND) { c.run(50); waited += 50; answer(target); check(); }
  check();
  if (!(client.state && client.state.silver === SILVER[target] && client.canAct)) fail(`(i) not served within ${BOUND} ms of stable: state ${JSON.stringify(client.state && client.state.silver)} canAct ${client.canAct}`);
  client.dispose();
  return { waited, ms: Date.now() - t0 };
}

test(`CI2 fuzz: ${RUNS} seeded event orders; (i) the wait ends within REBIND_FALLBACK_MS + OUT_WAIT_MS of a stable socket; (ii) no state applies and no action goes while the holder kinds disagree`, () => {
  let worst = 0;
  for (let seed = 1; seed <= RUNS; seed++) { const { waited } = run(seed); worst = Math.max(worst, waited); }
  assert.ok(worst <= REBIND_FALLBACK_MS + OUT_WAIT_MS);
  console.log(`ci2-fuzz: ${RUNS} runs x ${STEPS} events, worst time to the holder's state once stable: ${worst} ms (bound ${REBIND_FALLBACK_MS + OUT_WAIT_MS})`);
});
