// Helpers for server/core/*.test.js (not a test file itself).
import { EventEmitter } from 'node:events';
import net from 'node:net';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { createPresenceServer } from './server.js';

export const LOOK = { skin: 0xc08060, hair: 0x202020, top: 0x3355aa, bottom: 0x222222, shoes: 0x111111, hairStyle: 'short', hat: 'none' };

export function testConfig(over = {}) {
  return {
    host: '127.0.0.1', port: 0, allowedOrigins: ['http://127.0.0.1:5173'], maxConnections: 50, maxPerIp: 20,
    chatEnabled: false, pmEnabled: false, adminToken: null, allowPublicBind: false, trustProxy: false, statsEnabled: true,
    quiet: true, env: {}, ...over,
  };
}

export async function startServer(t, cfgOver = {}, opts = {}) {
  // ambient players off unless a test asks for them (opts.ambientModule)
  // the hunt module too (it opens DATA_DIR/hunt.sqlite): server/hunt tests pass their own huntModule/huntOpts
  const srv = await createPresenceServer(testConfig(cfgOver), { chatModule: false, ambientModule: false, huntModule: false, ...opts });
  t.after(() => srv.stop());
  return srv;
}

// A client that records every frame. await c.next(pred) resolves with the first matching frame (past or future).
export function client(srv, { origin, hello = true, look = LOOK, resume } = {}) {
  const ws = new WebSocket(srv.url, origin ? { origin } : {});
  const c = { ws, frames: [], waiters: [], closed: null };
  c.closedP = new Promise((r) => ws.on('close', (code) => { c.closed = code; r(code); }));
  ws.on('error', () => {});
  ws.on('message', (d, bin) => {
    const f = bin ? { bin: true, data: new Uint8Array(d).buffer.slice(0) } : JSON.parse(String(d));
    c.frames.push(f);
    c.waiters = c.waiters.filter((w) => !(w.pred(f) && (w.res(f), true)));
  });
  c.open = new Promise((r, j) => { ws.once('open', r); ws.once('close', () => r()); });
  c.send = (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o));
  // The deadline only decides how long a broken test hangs: a frame that comes resolves at once. It is generous because a
  // loaded machine (many agents, many test files at once) runs the server's timers and sockets late (issue #44).
  c.next = (pred, ms = WAIT_MS) => {
    const hit = c.frames.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        c.waiters = c.waiters.filter((x) => x !== w);
        rej(new Error('timeout waiting for frame; got ' + JSON.stringify(c.frames.filter((f) => !f.bin)).slice(0, 400)));
      }, ms);
      timer.unref?.(); // a wait nobody is waiting on any more (the test failed elsewhere) must not hold the run open
      const w = { pred, res: (f) => { clearTimeout(timer); res(f); } };
      c.waiters.push(w);
    });
  };
  c.type = (t, ms) => c.next((f) => f.t === t, ms);
  c.welcome = hello ? c.open.then(() => { c.send({ t: 'hello', v: 1, look, ...(resume ? { resume } : {}) }); return c.type('welcome'); }) : null;
  c.close = () => { ws.close(); return c.closedP; };
  return c;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// How long a test waits for something that must happen. Only a failing test ever waits this long.
export const WAIT_MS = 15_000;

// Wait for a condition, not for a fixed time: on a loaded machine timers fire late and intervals coalesce, so "sleep
// 120 ms, then it has happened" is a race (issue #44). Resolves with fn()'s first truthy value.
export async function until(fn, what = 'condition', ms = WAIT_MS) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
    await sleep(10);
  }
}

// Minimal stand-in for a ws socket, for driving hub.accept directly.
export class FakeWS extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.sent = []; this.bufferedAmount = 0; this.closeCode = null; }
  send(d) { this.sent.push(d); }
  close(code) { this.closeCode = code; this.readyState = 3; queueMicrotask(() => this.emit('close', code)); }
  terminate() { this.close(1006); }
  ping() {}
  json() { return this.sent.filter((d) => typeof d === 'string').map((d) => JSON.parse(d)); }
}

// A raw WebSocket client over TCP that never answers a Close frame (a misbehaving peer). Resolves with
// {status, frames, closed, send(obj), destroy()}; status is the HTTP status of the upgrade answer.
export function rawWs(srv, headers = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(srv.port, '127.0.0.1');
    const out = { status: 0, frames: [], closeCodes: [], ended: false, sock };
    out.endedP = new Promise((r) => sock.on('close', () => { out.ended = true; r(); }));
    sock.on('error', () => {});
    sock.on('connect', () => {
      let req = `GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n`;
      for (const [k, v] of Object.entries(headers)) req += `${k}: ${v}\r\n`;
      sock.write(req + '\r\n');
    });
    let rx = Buffer.alloc(0), head = true;
    sock.on('data', (d) => {
      rx = Buffer.concat([rx, d]);
      if (head) {
        const i = rx.indexOf('\r\n\r\n');
        if (i < 0) return;
        out.status = Number(rx.subarray(0, i).toString('latin1').split(' ')[1]);
        rx = rx.subarray(i + 4); head = false;
        resolve(out);
      }
      while (rx.length >= 2) {
        const op = rx[0] & 0x0f; let len = rx[1] & 0x7f, h = 2;
        if (len === 126) { if (rx.length < 4) return; len = rx.readUInt16BE(2); h = 4; }
        else if (len === 127) { if (rx.length < 10) return; len = Number(rx.readBigUInt64BE(2)); h = 10; }
        if (rx.length < h + len) return;
        const p = rx.subarray(h, h + len);
        if (op === 1) out.frames.push(JSON.parse(p.toString('utf8')));
        if (op === 8) out.closeCodes.push(p.length >= 2 ? p.readUInt16BE(0) : null);
        rx = rx.subarray(h + len);
      }
    });
    sock.on('close', () => { if (head) resolve(out); });
    setTimeout(() => reject(new Error('rawWs: no upgrade answer')), WAIT_MS).unref();
    out.send = (obj) => {
      const b = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj));
      const mask = crypto.randomBytes(4);
      const hdr = b.length < 126 ? Buffer.from([0x81, 0x80 | b.length]) : Buffer.from([0x81, 0x80 | 126, b.length >> 8, b.length & 255]);
      for (let i = 0; i < b.length; i++) b[i] ^= mask[i & 3];
      if (!sock.destroyed) sock.write(Buffer.concat([hdr, mask, b]));
    };
    out.destroy = () => sock.destroy();
  });
}
