// Launch review (Grok): one canonical address form for caps, buckets and the proxy rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonIp, capKey, isLoopback, isSpecialIp } from './ip.js';
import { clientIp } from './server.js';
import { createHub } from './hub.js';
import { testConfig, LOOK, FakeWS, startServer, rawWs } from './testkit.js';

test('canonIp: case, zone ids and IPv4-mapped forms (dotted and hex) fold to one form', () => {
  assert.equal(canonIp('::FFFF:127.0.0.1'), '127.0.0.1');
  assert.equal(canonIp('::ffff:7f00:1'), '127.0.0.1');
  assert.equal(canonIp('::ffff:c633:6404'), '198.51.100.4');
  assert.equal(canonIp(' 2001:DB8::1 '), '2001:db8::1');
  assert.equal(canonIp('fe80::1%eth0'), 'fe80::1');
  assert.equal(canonIp('not an ip'), 'unknown');
  assert.equal(canonIp(undefined), 'unknown');
  for (const lo of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1', '::FFFF:7F00:1', '0:0:0:0:0:0:0:1']) assert.ok(isLoopback(lo), lo);
  for (const no of ['198.51.100.4', '::ffff:198.51.100.4', '2001:db8::1', '128.0.0.1']) assert.ok(!isLoopback(no), no);
  for (const sp of ['0.0.0.0', '::', '169.254.1.1', 'fe80::1', 'febf::1', '127.0.0.1', '::1', 'junk']) assert.ok(isSpecialIp(sp), sp);
  for (const ok of ['198.51.100.4', '2001:db8::1', 'fec0::1']) assert.ok(!isSpecialIp(ok), ok);
});

test('capKey: IPv4 as is, every IPv6 address in one /64 shares a key', () => {
  assert.equal(capKey('198.51.100.4'), '198.51.100.4');
  assert.equal(capKey('::ffff:198.51.100.4'), '198.51.100.4');
  const a = capKey('2001:db8:1:2:aaaa::1'), b = capKey('2001:DB8:1:2:ffff:ffff:ffff:ffff');
  assert.equal(a, '2001:0db8:0001:0002::/64'); assert.equal(a, b);
  assert.notEqual(capKey('2001:db8:1:3::1'), a);
});

test('proxy: a forwarded loopback, unspecified or link-local address is never believed', () => {
  const req = (peer, headers) => ({ socket: { remoteAddress: peer }, headers });
  for (const bad of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::FFFF:7f00:1', '0.0.0.0', '::', '169.254.3.3', 'fe80::2']) {
    assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': bad }), true), 'unknown', 'x-real-ip ' + bad);
    assert.equal(clientIp(req('::1', { 'x-forwarded-for': `203.0.113.9, ${bad}` }), true), 'unknown', 'xff ' + bad);
  }
  assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': '2001:DB8::7' }), true), '2001:db8::7');
  assert.equal(clientIp(req('::ffff:127.0.0.1', { 'x-real-ip': '198.51.100.4' }), true), '198.51.100.4');
  assert.equal(clientIp(req('198.51.100.9', { 'x-real-ip': '198.51.100.4' }), true), '198.51.100.9', 'remote peer cannot choose');
});

test('per-address cap: one IPv6 host cannot take more than its /64 allowance with fresh interface ids', () => {
  const hub = createHub(testConfig({ maxConnections: 500, maxPerIp: 3, maxPerV6Prefix: 5 }));
  const O = 'http://127.0.0.1:5173';
  let admitted = 0;
  for (let i = 1; i <= 20; i++) {
    const ip = `2001:db8:1:2::${i.toString(16)}`;
    if (hub.admit(ip, O)) continue;
    hub.accept(new FakeWS(), { ip, origin: O }); admitted++;
  }
  assert.equal(admitted, 5, 'five per /64');
  assert.equal(hub.admit('2001:db8:1:3::1', O), null, 'another /64 is not affected');
  let v4 = 0;
  for (let i = 0; i < 6; i++) { if (!hub.admit('198.51.100.4', O)) { hub.accept(new FakeWS(), { ip: '198.51.100.4', origin: O }); v4++; } }
  assert.equal(v4, 3, 'IPv4 keeps MAX_PER_IP');
  assert.ok(hub.admit('::ffff:198.51.100.4', O), 'the mapped form counts as the same address');
  void LOOK;
});

// Neon M2: TRUST_PROXY=1 behind a loopback peer. A forwarded header that is present but unusable is a non-local
// visitor ('unknown'), never the loopback peer; no forwarded header at all from loopback stays local.
test('proxy: a present but invalid or special forwarded header fails closed (no Origin exemption, no /stats reset, one shared cap)', async (t) => {
  const req = (peer, headers) => ({ socket: { remoteAddress: peer }, headers });
  for (const h of [{ 'x-real-ip': 'not-an-ip' }, { 'x-real-ip': '' }, { 'x-real-ip': '127.0.0.1' }, { 'x-real-ip': 'junk', 'x-forwarded-for': '203.0.113.9' },
    { 'x-forwarded-for': 'not-an-ip' }, { 'x-forwarded-for': '' }, { 'x-forwarded-for': '203.0.113.9, ::1' }, { 'x-forwarded-for': '198.51.100.1, 169.254.0.1' }]) {
    assert.equal(clientIp(req('127.0.0.1', h), true), 'unknown', JSON.stringify(h));
    assert.ok(!isLoopback(clientIp(req('::1', h), true)), JSON.stringify(h));
  }
  assert.equal(clientIp(req('127.0.0.1', {}), true), '127.0.0.1', 'no forwarded header: local');
  assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': 'junk' }), false), '127.0.0.1', 'TRUST_PROXY off: headers ignored');

  const srv = await startServer(t, { trustProxy: true, maxPerIp: 2 });
  // no Origin: refused (only this machine may connect without one)
  for (const h of [{ 'X-Real-IP': 'not-an-ip' }, { 'X-Real-IP': '127.0.0.1' }, { 'X-Forwarded-For': 'nope' }]) {
    const r = await rawWs(srv, h);
    assert.equal(r.status, 403, JSON.stringify(h)); r.destroy();
  }
  const plain = await rawWs(srv, {}); // the load test / tools: no header at all, no Origin
  assert.equal(plain.status, 101); plain.destroy();
  // every unusable header shares one cap key
  const O = { Origin: 'http://127.0.0.1:5173' };
  const a = await rawWs(srv, { ...O, 'X-Real-IP': 'junk-1' }), b = await rawWs(srv, { ...O, 'X-Forwarded-For': '10.0.0.1, ::1' });
  const c = await rawWs(srv, { ...O, 'X-Real-IP': '0.0.0.0' });
  assert.deepEqual([a.status, b.status, c.status], [101, 101, 503]);
  // /stats?reset=1 with an unusable header does not reset
  const base = `http://127.0.0.1:${srv.port}/stats`;
  srv.hub.stats.msgsIn = 7;
  await (await fetch(`${base}?reset=1`, { headers: { 'x-real-ip': 'bogus' } })).json();
  assert.equal(srv.hub.stats.msgsIn, 7, 'reset with an invalid forwarded header is ignored');
  await (await fetch(`${base}?reset=1`, { headers: { 'x-forwarded-for': '::1' } })).json();
  assert.equal(srv.hub.stats.msgsIn, 7, 'reset with a forwarded loopback is ignored');
  await (await fetch(`${base}?reset=1`)).json();
  assert.equal(srv.hub.stats.msgsIn, 0, 'reset from this machine without a forwarded header works');
  for (const r of [a, b, c]) r.destroy();
});

test('bans use the same canonical form (re-review, Neon N1)', async () => {
  const { normalizeIp } = await import('../chat/store.js');
  for (const v of ['198.51.100.4', '::ffff:198.51.100.4', '::FFFF:c633:6404', '0:0:0:0:0:ffff:198.51.100.4']) assert.equal(normalizeIp(v), '198.51.100.4', v);
  assert.equal(normalizeIp('2001:DB8:1:2::9'), '2001:0db8:0001:0002::/64');
  assert.equal(normalizeIp('::1'), '0000:0000:0000:0000::/64');
});
