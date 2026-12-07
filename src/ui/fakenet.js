// Fake api.net for the UI sandbox only: simulated players, features switching on later, chat traffic, sign-in with code 123456.
// Mirrors the shape of src/net (state, count, features, players, on, chat, auth) and the S2 message payloads.
import { PHRASES } from '../../shared/protocol.js';
import { STARTER_NAMES, allStudentNames } from '../../shared/student-names.js';
const SELF_NAME = STARTER_NAMES[0];
const OTHER_NAMES = (() => {
  const seen = new Set([SELF_NAME]);
  const list = [];
  for (const n of STARTER_NAMES) if (!seen.has(n)) { seen.add(n); list.push(n); }
  for (const n of allStudentNames()) if (!seen.has(n)) { seen.add(n); list.push(n); }
  return list;
})();
const LINES = [
  'anyone know where the Knowledge Center elevators are?', 'broom race to the lake?', 'the quad is so pretty right now', 'late for my 10am, send help',
  'who is up for study group at the union', 'go nevada!', 'is the snow still on the hill', 'lol that goose is chasing someone', 'just found the secret path behind Mackay',
  'meet me at the Morrill steps in 5', 'this campus map is wild', 'brb coffee',
];
const NEAR = ['hey, nice broom!', 'follow me, I know a shortcut', 'wait up', 'love your hat'];

export function createFakeNet(o) {
  const handlers = new Map();
  const on = (ev, cb) => { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(cb); return () => handlers.get(ev).delete(cb); };
  const emit = (ev, p) => { const s = handlers.get(ev); if (s) for (const cb of [...s]) cb(p); };
  const net = {
    state: o.mode === 'off' ? 'off' : o.mode === 'retry' ? 'retrying' : 'online',
    selfId: 1, name: SELF_NAME, count: 1, features: { chat: false, pm: false, stream: false, auth: !!o.signin }, players: new Map(), on,
    emote(n) { (window.__netEmotes = window.__netEmotes || []).push(n); }, phrase(i) { (window.__netPhrases = window.__netPhrases || []).push(i); }, setLook() {}, update() {}, sendState() {}, teleport() {}, connect() {}, close() {},
  };
  const blocked = new Set();
  let account = o.signed ? { pid: 'pid-me', name: SELF_NAME, pmPref: 'everyone', selfMuted: false } : null;
  let msgId = 100;
  const people = [];
  const mk = (i) => ({ id: 10 + i, pid: 'pid-' + i, name: OTHER_NAMES[i % OTHER_NAMES.length], a: i * 0.7, r: 30 + (i * 13) % 150, sp: 0.15 + (i % 5) * 0.05 });
  if (o.mode === 'online' || o.mode === 'alone') {
    const n = o.mode === 'alone' ? 0 : Math.max(0, o.players | 0);
    net.count = n + 1;
    for (let i = 0; i < n; i++) { const p = mk(i); people.push(p); net.players.set(p.id, { id: p.id, name: p.name, look: null, x: 0, y: 0, z: 0, heading: 0, mode: 'walk', speed: 1.4, lastSeen: 0 }); }
  }
  let t = 0;
  const center = o.center || { x: 0, z: 0 };
  const tick = () => {
    t += 0.05;
    for (const p of people) {
      const q = net.players.get(p.id); if (!q) continue;
      const a = p.a + t * p.sp; q.x = center.x + Math.cos(a) * p.r; q.z = center.z + Math.sin(a * 1.1) * p.r; q.heading = -a;
    }
  };
  setInterval(tick, 50); tick();
  if (o.mode === 'online' && people.length) setTimeout(() => emit('count', { n: net.count, banners: { 3: 4, 5: 3, 1: 2, 0: 2, 8: 1, 12: 1 } }), 600);

  // ---- chat
  const say = (ch, p, text) => (account || o.stream) && emit('chat', { ch, id: ++msgId, from: { id: p.id, pid: p.pid, name: p.name }, text, ts: Date.now() });
  net.chat = {
    get enabled() { return net.features.chat; }, get streamEnabled() { return net.features.stream; }, get pmEnabled() { return net.features.pm; }, get blocked() { return blocked; },
    send(ch, text) { window.__sent = (window.__sent || []).concat([[ch, text]]); emit('chat', { ch, id: ++msgId, from: { id: 1, pid: account && account.pid, name: account ? account.name : net.name }, text, ts: Date.now() }); return true; },
    pm(to, text) {
      window.__sent = (window.__sent || []).concat([['pm', to, text]]);
      const pp = people.find((x) => x.pid === to);
      emit('pm', { id: ++msgId, from: { pid: account.pid, name: account.name }, to: { pid: to, name: pp ? pp.name : 'Player' }, text, ts: Date.now() });
      const p = people.find((x) => x.pid === to);
      if (p) setTimeout(() => emit('pm', { id: ++msgId, from: { pid: p.pid, name: p.name }, to: { pid: account.pid, name: account.name }, text: 'ha, thanks for the message!', ts: Date.now() }), 900);
      return true;
    },
    block(id) { blocked.add(id); window.__blocked = [...blocked]; setTimeout(() => emit('blocked', { ids: [...blocked] }), 50); return true; },
    unblock(id) { blocked.delete(id); window.__blocked = [...blocked]; setTimeout(() => emit('blocked', { ids: [...blocked] }), 50); return true; },
    report(r) { window.__reports = (window.__reports || []).concat([r]); return true; },
    setPmPref(v) { window.__pmPref = v; return true; },
    history(ch) { if (ch === 'campus' && (net.features.chat || net.features.stream)) setTimeout(backlog, 60); window.__history = (window.__history || 0) + 1; return true; },
  };
  net.auth = {
    get account() { return account; }, get signedIn() { return !!account; }, domains: ['unr.edu', 'nevada.unr.edu'],
    start(email) {
      window.__authStart = email;
      setTimeout(() => emit('auth', /@(nevada\.)?unr\.edu$/i.test(email) ? { state: 'code_sent' } : { state: 'error', error: 'domain' }), 350);
      return true;
    },
    code(email, code) {
      window.__authCode = code;
      setTimeout(() => {
        if (code === '123456') { account = { pid: 'pid-me', name: SELF_NAME, pmPref: 'everyone', selfMuted: false }; emit('auth', { state: 'signed_in', token: 'tok', account }); emit('sys', { text: 'Chat is logged; abuse gets you banned.' }); backlog(); }
        else emit('auth', { state: 'error', error: 'bad_code', attemptsLeft: 4 });
      }, 350);
      return true;
    },
    logout() { account = null; emit('auth', { state: 'signed_out' }); return true; },
  };

  function backlog() {
    if (o.traffic === false) return;
    emit('history', { ch: 'campus', items: people.slice(0, 5).map((p, i) => ({ t: 'chat', ch: 'campus', id: 50 + i, from: { id: null, pid: p.pid, name: p.name }, text: LINES[i], ts: Date.now() - (6 - i) * 60000 })) });
  }
  function turnOn() {
    net.features = { chat: !!o.chat, pm: !!o.pm, stream: !!o.stream, auth: !!o.signin }; emit('features', net.features);
    if (o.chat || o.pm) emit('sys', { text: 'Chat is logged. Abuse gets you banned.' });
    if (o.traffic !== false) {
      // a short backlog, then a message every few seconds
      if (account || o.stream) backlog();
      if (account || o.stream) { if (people[1]) say('near', people[1], NEAR[0]); if (people[2]) say('near', people[2], NEAR[1]); }
      // players nearby using quick phrases
      let pk = 0;
      if (!o.quiet) setInterval(() => { const p = people[(pk + 2) % Math.max(1, people.length)]; if (p) emit('phrase', { id: p.id, i: pk % PHRASES.length, text: PHRASES[pk % PHRASES.length], player: net.players.get(p.id) }); pk += 5; }, 6000);
      let k = 5;
      if (!o.quiet) setInterval(() => { const p = people[k % Math.max(1, people.length)]; if (p) say('campus', p, LINES[k % LINES.length]); k++; }, 4500);
      if (o.pm && people[3] && account) setTimeout(() => emit('pm', { id: ++msgId, from: { pid: people[3].pid, name: people[3].name }, to: { pid: account.pid, name: account.name }, text: 'hey! are you the one on the broom by the lake?', ts: Date.now() }), 1200);
    }
  }
  if (o.chat || o.pm || o.stream) { if (o.later) setTimeout(turnOn, 2500); else { net.features = { chat: !!o.chat, pm: !!o.pm, stream: !!o.stream, auth: !!o.signin }; setTimeout(turnOn, 1200); } }
  net.stop = (code, until) => emit('stopped', { code, close: null, until });
  return net;
}
