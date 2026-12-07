// Tiny fake presence server for developing and testing src/net without S1's real server (server/).
// Speaks docs/PROTOCOL.md: hello/welcome, join/leave, binary snapshots (near 10 Hz, far 1 Hz), em/ph relay, tp + state clamping with
// {t:'you'} corrections, count, and (with CHAT=1 PM=1) a fake chat/auth just good enough to exercise the client events.
//   node src/net/devserver.mjs [--port 8511] [--bots 20] [--center x,z] [--chat] [--pm]
// Bots walk and bike around CENTER (default 0,0); their y copies the first human's y (the dev server knows no terrain).
import { WebSocketServer } from 'ws';
import {
  PROTOCOL_VERSION, TICK_HZ, FAR_EVERY, NEAR_RADIUS, NEAR_MAX, MAX_FRAME_BYTES, MAX_SPEED, SPEED_SLACK, TELEPORT_COOLDOWN_MS,
  EMOTES, PHRASES, guestName, validLook, validState, validLevel, encodeSnapshot, MODE, BANNERS, BODIES,
} from '../../shared/protocol.js';
import { bodyGender } from '../../shared/bodies.js';

export function startDevServer({ port = 8511, host = '127.0.0.1', bots = 0, chat = false, pm = false, center = [0, 0], log = () => {} } = {}) {
  const wss = new WebSocketServer({ host, port, path: '/ws', maxPayload: MAX_FRAME_BYTES });
  const conns = new Map();         // id -> conn
  const resumes = new Map();       // token -> id
  const features = { chat, pm };
  let nextId = 1, tick = 0;
  const t0 = Date.now();
  const stats = { framesIn: 0, bytesOut: 0, snapshots: 0, corrections: 0 };

  const send = (c, o) => { if (c.ws && c.ws.readyState === 1) { c.ws.send(JSON.stringify(o)); } };
  const humans = () => [...conns.values()].filter((c) => !c.bot);

  function addConn(c) { conns.set(c.id, c); }
  function uniqueGuestName(look) {
    const taken = new Set([...conns.values()].map((o) => o.name));
    const g = bodyGender(look);
    for (let k = 0; k < 60; k++) {
      const n = guestName(Math.random, g);
      if (!taken.has(n)) return n;
    }
    return guestName(Math.random, g);
  }
  function broadcastCount() {
    const banners = {};
    for (const c of conns.values()) { const b = c.look?.banner; if (Number.isInteger(b) && b >= 0) banners[b] = (banners[b] || 0) + 1; }
    for (const c of humans()) send(c, { t: 'count', n: conns.size, banners });
  }

  wss.on('connection', (ws, req) => {
    const c = { id: 0, ws, bot: false, name: '', look: null, x: 0, y: 0, z: 0, heading: 0, speed: 0, state: 0, lastS: Date.now(), tpTo: null, tpAt: 0, known: new Set(), welcomed: false, vio: 0 };
    ws.on('message', (data, isBinary) => {
      stats.framesIn++;
      if (isBinary || data.length > MAX_FRAME_BYTES) { ws.close(1009); return; }
      let m; try { m = JSON.parse(data.toString()); } catch { if (++c.vio > 3) ws.close(1008); return; }
      if (!m || typeof m.t !== 'string') return;
      if (!c.welcomed) {
        if (m.t !== 'hello' || m.v !== PROTOCOL_VERSION) { send(c, { t: 'err', code: 'invalid' }); ws.close(1008); return; }
        const look = validLook(m.look);
        if (!look) { send(c, { t: 'err', code: 'invalid' }); ws.close(1008); return; }
        if (conns.size >= (Number(process.env.MAX_CONNECTIONS) || 400)) { send(c, { t: 'err', code: 'full' }); ws.close(1013); return; }
        const prev = typeof m.resume === 'string' ? resumes.get(m.resume) : null;
        c.id = prev && !conns.has(prev) ? prev : nextId++;
        c.look = look; c.level = validLevel(m.level) || 1; c.name = uniqueGuestName(look); c.welcomed = true; c.resume = 'r' + Math.random().toString(36).slice(2) + c.id;
        resumes.set(c.resume, c.id);
        addConn(c);
        send(c, { t: 'welcome', id: c.id, name: c.name, resume: c.resume, features, tick: TICK_HZ, serverTime: Date.now(), count: conns.size });
        log('join', c.id, c.name);
        broadcastCount();
        return;
      }
      switch (m.t) {
        case 's': {
          const s = validState(m);
          if (!s) return;
          const now = Date.now(), dt = Math.max(0.02, (now - c.lastS) / 1000);
          const dist = Math.hypot(s.x - c.x, s.z - c.z);
          let ok = dist <= MAX_SPEED * dt + SPEED_SLACK || (c.x === 0 && c.z === 0 && !c.hasPos);
          if (!ok && c.tpTo && Math.hypot(s.x - c.tpTo[0], s.z - c.tpTo[1]) <= 30) { ok = true; c.tpTo = null; }
          c.lastS = now;
          if (!ok) { stats.corrections++; send(c, { t: 'you', p: [c.x, c.y, c.z] }); return; }
          c.hasPos = true; c.x = s.x; c.y = s.y; c.z = s.z; c.heading = s.heading; c.speed = s.speed; c.state = s.state;
          return;
        }
        case 'tp': {
          const to = m.to;
          if (!Array.isArray(to) || to.length !== 2 || !to.every(Number.isFinite)) return;
          const now = Date.now();
          if (now - c.tpAt < TELEPORT_COOLDOWN_MS) { send(c, { t: 'err', code: 'rate' }); return; }
          c.tpAt = now; c.tpTo = to; return;
        }
        case 'look': { const look = validLook(m.look); if (look) { c.look = look; for (const o of conns.values()) o.known.delete(c.id); } return; }
        case 'lv': { const lv = validLevel(m.level); if (lv === (c.level || 1) + 1) { c.level = lv; for (const o of humans()) if (o !== c && o.known.has(c.id)) send(o, { t: 'lv', id: c.id, level: lv }); } return; }
        case 'em': if (EMOTES.includes(m.e)) for (const o of humans()) if (o !== c) send(o, { t: 'em', id: c.id, e: m.e }); return;
        case 'ph': if (Number.isInteger(m.i) && PHRASES[m.i]) for (const o of humans()) if (o !== c) send(o, { t: 'ph', id: c.id, i: m.i }); return;
        case 'chat': case 'pm': case 'block': case 'unblock': case 'report': case 'auth_start': case 'auth_code': case 'auth_logout': case 'pm_pref': case 'history':
          return fakeChat(c, m);
        default: send(c, { t: 'err', code: 'invalid' });
      }
    });
    ws.on('close', () => {
      if (!c.welcomed) return;
      conns.delete(c.id);
      for (const o of humans()) if (o.known.delete(c.id)) send(o, { t: 'leave', id: c.id });
      broadcastCount();
      log('leave', c.id);
    });
    ws.on('error', () => {});
  });

  function fakeChat(c, m) {
    if (m.t === 'auth_start' && (chat || pm)) { send(c, { t: 'auth', state: 'code_sent' }); return; }
    if (m.t === 'auth_code' && (chat || pm)) { c.account = { pid: 'p' + c.id, name: 'Test ' + c.id }; send(c, { t: 'auth', state: 'signed_in', token: 'tok' + c.id, account: c.account }); return; }
    if (m.t === 'auth_logout') { c.account = null; send(c, { t: 'auth', state: 'signed_out' }); return; }
    if (m.t === 'chat' && chat) {
      if (!c.account) { send(c, { t: 'err', code: 'auth' }); return; }
      const out = { t: 'chat', ch: m.ch, id: Date.now(), from: { id: c.id, pid: c.account.pid, name: c.account.name }, text: String(m.text).slice(0, 200), ts: Date.now() };
      for (const o of humans()) if (m.ch === 'campus' || Math.hypot(o.x - c.x, o.z - c.z) < 40) send(o, out);
      return;
    }
    send(c, { t: 'err', code: 'disabled' });
  }

  // ---------- bots ----------
  const botList = [];
  for (let i = 0; i < bots; i++) {
    const a = Math.random() * Math.PI * 2, r = 10 + Math.random() * 120;
    const body = BODIES[i % BODIES.length];
    const look = validLook({ skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: [0x0b1e33, 0xa63a2b, 0x2f684e, 0xd99b38, 0x5d4777][i % 5], bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none', banner: i % (BANNERS.length + 1) - 1, body });
    const b = { id: nextId++, bot: true, name: uniqueGuestName(look), look, x: center[0] + Math.cos(a) * r, y: 0, z: center[1] + Math.sin(a) * r, heading: Math.random() * 6.28, speed: 0, state: 0, known: new Set(),
      bike: Math.random() < 0.25, run: Math.random() < 0.25, turn: 0, pause: 0, level: 1 + Math.floor(Math.random() * 30) };
    botList.push(b); addConn(b);
  }
  function stepBots(dt) {
    const ground = humans().find((h) => h.hasPos);
    for (const b of botList) {
      if (b.pause > 0) { b.pause -= dt; b.speed = 0; }
      else {
        if (Math.random() < dt * 0.4) b.turn = (Math.random() - 0.5) * 2.4;
        if (Math.random() < dt * 0.03) b.pause = 2 + Math.random() * 5;
        const cx = center[0] - b.x, cz = center[1] - b.z;
        if (Math.hypot(cx, cz) > 180) { const want = Math.atan2(-cz, cx); b.heading += Math.max(-2 * dt, Math.min(2 * dt, Math.atan2(Math.sin(want - b.heading), Math.cos(want - b.heading)))); }
        b.heading += b.turn * dt;
        b.speed = b.bike ? 8.5 : b.run ? 6.5 : 3.4;
        b.x += Math.cos(b.heading) * b.speed * dt; b.z -= Math.sin(b.heading) * b.speed * dt;
      }
      if (ground) b.y = ground.y;
      b.state = (b.bike ? MODE.bike : b.run ? MODE.run : MODE.walk) | 0x04;
    }
  }

  // ---------- tick ----------
  const timer = setInterval(() => {
    tick++;
    stepBots(1 / TICK_HZ);
    const far = tick % FAR_EVERY === 0;
    const all = [...conns.values()];
    for (const c of humans()) {
      if (!c.ws || c.ws.readyState !== 1) continue;
      const near = [], farL = [];
      for (const o of all) {
        if (o === c || !o.welcomed && !o.bot) continue;
        const d = Math.hypot(o.x - c.x, o.z - c.z);
        (d <= NEAR_RADIUS ? near : farL).push({ o, d });
      }
      near.sort((a, b) => a.d - b.d);
      const list = near.slice(0, NEAR_MAX).map((e) => e.o);
      if (far) list.push(...farL.map((e) => e.o), ...near.slice(NEAR_MAX).map((e) => e.o));
      if (!list.length) continue;
      for (const o of list) if (!c.known.has(o.id)) { c.known.add(o.id); send(c, { t: 'join', id: o.id, name: o.name, look: o.look, level: o.level || 1 }); }
      const buf = encodeSnapshot(list.map((o) => ({ id: o.id, x: o.x, y: o.y, z: o.z, heading: o.heading, speed: o.speed, state: o.state })), (Date.now() - t0 + 1e9) >>> 0);
      c.ws.send(buf); stats.snapshots++; stats.bytesOut += buf.byteLength;
    }
  }, 1000 / TICK_HZ);
  const countTimer = setInterval(broadcastCount, 2000);

  return {
    port: wss.options.port, conns, stats, features,
    kick(id, code = 'banned') { const c = conns.get(id); if (c) { send(c, { t: 'err', code }); c.ws.close(1008); } },
    setFeatures(f) { Object.assign(features, f); for (const c of humans()) send(c, { t: 'features', ...features }); },
    close() { clearInterval(timer); clearInterval(countTimer); for (const c of humans()) c.ws.terminate(); return new Promise((r) => wss.close(() => r())); },
  };
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
  const srv = startDevServer({
    port: Number(arg('port', 8511)), bots: Number(arg('bots', 0)), center: arg('center', '0,0').split(',').map(Number), chat: process.argv.includes('--chat'), pm: process.argv.includes('--pm'),
    log: (...a) => console.log(new Date().toISOString().slice(11, 19), ...a),
  });
  console.log(`[devserver] ws://127.0.0.1:${srv.port}/ws  bots=${arg('bots', 0)} chat=${srv.features.chat} pm=${srv.features.pm}`);
}
