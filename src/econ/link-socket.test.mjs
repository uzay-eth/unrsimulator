// CI2-2's link side: src/net/link.js says 'socket' { open: false } for every socket that closes, also one that dies
// before welcome while the link is already 'retrying' (no 'state' event then). ECON's client clears a sent sign-out
// on it. (Here, not in net.test.mjs: npm test runs the src/econ glob.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink } from '../net/link.js';

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(d) { this.sent.push(d); }
  close() { this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1006 })); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };

test('a socket that dies before welcome while the link is retrying: no state event, one socket event', async () => {
  FakeWS.all.length = 0;
  const link = createLink({ url: 'ws://campus.test:8510/ws', getLook: () => LOOK, WS: FakeWS, rand: () => 0.5 });
  const states = [], sockets = [];
  link.on('state', (s) => states.push(s));
  link.on('socket', (e) => sockets.push(e));
  link.connect();
  await tick();
  FakeWS.all[0].close(); // socket 1 dies before welcome: connecting -> retrying
  await tick();
  assert.deepEqual(sockets, [{ open: false, code: 1006 }]);
  assert.equal(link.state, 'retrying');
  const before = states.length;
  await new Promise((r) => setTimeout(r, 1200)); // the retry timer opens socket 2 (BACKOFF_MIN 1 s, rand 0.5)
  assert.ok(FakeWS.all.length >= 2, 'socket 2 opened');
  FakeWS.all[1].close(); // socket 2 dies before welcome as well
  await tick();
  assert.equal(states.slice(before).filter((s) => s !== 'retrying').length, 0, 'no state change but retrying');
  assert.equal(sockets.length, 2, 'its close is said all the same');
  link.close();
});
