// PLAY_FIRST (docs/designs/play-first.md): the switch is advertised as features.playFirst in welcome / features frames
// and as playFirst in GET /health (which also gains openSignup when open sign-up is on), only while PLAY_FIRST=1 and
// STUDENT_GATE=1. Off (the default, or without the gate): every frame and /health exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPlayFirstOn, loadConfig } from './config.js';
import { startServer, client } from './testkit.js';

const health = async (srv) => (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
const BASE = { chat: false, pm: false, stream: false, auth: false };

test('isPlayFirstOn / loadConfig: PLAY_FIRST=1 needs STUDENT_GATE=1; default off', () => {
  assert.equal(isPlayFirstOn({}), false);
  assert.equal(isPlayFirstOn({ PLAY_FIRST: '1' }), false, 'without the gate nobody is a visitor');
  assert.equal(isPlayFirstOn({ STUDENT_GATE: '1' }), false);
  assert.equal(isPlayFirstOn({ PLAY_FIRST: '1', STUDENT_GATE: '1' }), true);
  assert.equal(isPlayFirstOn({ PLAY_FIRST: '0', STUDENT_GATE: '1' }), false);
  assert.equal(loadConfig({}).playFirst, false);
  assert.equal(loadConfig({ PLAY_FIRST: 'yes', STUDENT_GATE: 'on' }).playFirst, true);
});

test('off: welcome features, features frames and /health carry no playFirst (or openSignup) key', async (t) => {
  for (const env of [{}, { PLAY_FIRST: '1' }, { STUDENT_GATE: '1' }]) {
    const srv = await startServer(t, { env });
    const c = client(srv);
    const w = await c.welcome;
    assert.deepEqual(w.features, BASE, JSON.stringify(env));
    const h = await health(srv);
    assert.equal('playFirst' in h, false);
    assert.equal('openSignup' in h, false);
    assert.deepEqual(Object.keys(h).sort(), ['chat', 'ok', 'players', 'pm', 'protocol', 'stream', 'uptimeS', 'version']);
    srv.hub.setFeatures({ chat: true, pm: false });
    const f = await c.next((m) => m.t === 'features');
    assert.deepEqual({ ...f }, { t: 'features', chat: true, pm: false, stream: false, auth: false });
    c.ws.close();
  }
});

test('on (PLAY_FIRST=1, STUDENT_GATE=1): playFirst in welcome, every features frame and /health; survives setFeatures and attachChat', async (t) => {
  const srv = await startServer(t, { env: { PLAY_FIRST: '1', STUDENT_GATE: '1' } });
  const c = client(srv);
  const w = await c.welcome;
  assert.deepEqual(w.features, { ...BASE, playFirst: true }, 'present with no chat module attached');
  let h = await health(srv);
  assert.equal(h.playFirst, true);
  assert.equal('openSignup' in h, false, 'openSignup only while open sign-up is on');
  // a source cannot turn it off (the server's own switch), and openSignup follows its source as before
  srv.hub.setFeatures({ chat: true, pm: true, openSignup: true, playFirst: false });
  const f = await c.next((m) => m.t === 'features');
  assert.deepEqual({ ...f }, { t: 'features', chat: true, pm: true, stream: false, auth: false, openSignup: true, playFirst: true });
  h = await health(srv);
  assert.equal(h.openSignup, true);
  assert.equal(h.playFirst, true);
  srv.hub.attachChat({ handles: [], features: () => ({ chat: false, pm: false, auth: true, openSignup: false }), close() {} });
  assert.deepEqual(srv.hub.features, { chat: false, pm: false, stream: false, auth: true, playFirst: true });
  h = await health(srv);
  assert.equal('openSignup' in h, false);
  assert.equal(h.playFirst, true);
  const c2 = client(srv);
  assert.equal((await c2.welcome).features.playFirst, true);
  c.ws.close(); c2.ws.close();
});

test('cfg.playFirst (loadConfig) decides over the raw environment', async (t) => {
  const srv = await startServer(t, { playFirst: true, env: {} });
  assert.equal((await client(srv).welcome).features.playFirst, true);
  const off = await startServer(t, { playFirst: false, env: { PLAY_FIRST: '1', STUDENT_GATE: '1' } });
  assert.equal('playFirst' in (await client(off).welcome).features, false);
});

test('off with open sign-up on: /health still carries no openSignup key (off = as before)', async (t) => {
  const srv = await startServer(t, { env: { STUDENT_GATE: '1' } });
  srv.hub.setFeatures({ chat: true, pm: true, openSignup: true });
  const h = await health(srv);
  assert.equal('playFirst' in h, false);
  assert.equal('openSignup' in h, false);
});
