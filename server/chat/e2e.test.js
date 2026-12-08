// End to end: S1's real presence server (server/core) with this chat module over real WebSockets on 127.0.0.1,
// and the admin CLI as a separate process on the same DATA_DIR (switch flip and ban without restart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
const TERMS = { terms: TERMS_VERSION, age: true };

const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const HAVE_CORE = existsSync(CORE);
const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));
const CLI = fileURLToPath(new URL('../admin/cli.js', import.meta.url));

async function boot(t, env) {
  const { startServer, client, sleep } = await import(CORE);
  const dir = mkdtempSync(join(tmpdir(), 's2-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fullEnv = { DATA_DIR: dir, CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', ...env };
  const srv = await startServer(t, { env: fullEnv, chatEnabled: env.CHAT_ENABLED === '1', pmEnabled: env.PM_ENABLED === '1' }, { chatModule: CHAT });
  const cli = (...args) => execFileSync(process.execPath, [CLI, ...args], { env: { ...process.env, ...fullEnv }, encoding: 'utf8' });
  const connect = async (extra = {}) => {
    const c = client(srv, { hello: false });
    await c.open;
    c.send({ t: 'hello', v: 1, look: { skin: 1, hair: 1, top: 1, bottom: 1, shoes: 1, hairStyle: 'short', hat: 'none' }, ...extra });
    c.w = await c.type('welcome');
    return c;
  };
  return { srv, dir, cli, connect, sleep, client };
}

async function signIn(c, email) {
  c.send({ t: 'auth_start', ...TERMS, email });
  const st = await c.next((f) => f.t === 'auth' && f.state === 'code_sent');
  assert.match(st.code, /^\d{6}$/, 'AUTH_DEV_ECHO returns the code in tests');
  c.send({ t: 'auth_code', ...TERMS, email, code: st.code });
  return c.next((f) => f.t === 'auth' && f.state === 'signed_in');
}

test('e2e: default server has chat and pm off; S2 messages answer disabled', { skip: !HAVE_CORE && 'server/core not present' }, async (t) => {
  const { srv, connect } = await boot(t, {});
  const c = await connect();
  assert.deepEqual(c.w.features, { chat: false, pm: false, stream: false, auth: false }, 'no server/ambient loaded in this test');
  const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
  assert.equal(h.chat, false); assert.equal(h.pm, false);
  c.send({ t: 'auth_start', ...TERMS, email: 'a@unr.edu' });
  assert.equal((await c.type('err')).code, 'disabled');
  c.close();
});

test('e2e: sign-in, campus chat between two sockets, HTML stays text, admin CLI flips chat off and bans without restart',
  { skip: !HAVE_CORE && 'server/core not present', timeout: 20000 }, async (t) => {
    const { srv, connect, cli, sleep, dir } = await boot(t, { CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_DEV_ECHO: '1' });
    const a = await connect(); const b = await connect();
    assert.deepEqual(a.w.features, { chat: true, pm: true, stream: false, auth: true });
    const ra = await signIn(a, 'alice@unr.edu');
    const rb = await signIn(b, 'bob@nevada.unr.edu');
    await a.next((f) => f.t === 'sys' && /logged/.test(f.text));
    a.send({ t: 'chat', ch: 'campus', text: '<script>alert(1)</script> hi' });
    const got = await b.next((f) => f.t === 'chat');
    assert.equal(got.text, '<script>alert(1)</script> hi');
    assert.equal(got.from.pid, ra.account.pid);
    a.send({ t: 'pm', to: rb.account.pid, text: 'psst' });
    assert.equal((await b.next((f) => f.t === 'pm')).text, 'psst');
    assert.equal(statSync(join(dir, 'secret.key')).mode & 0o777, 0o600);

    // reconnect with the token on a new tab: signed in again without a new code; older tab is replaced (4001)
    const a2 = await connect({ auth: ra.token });
    const back = await a2.next((f) => f.t === 'auth');
    assert.equal(back.state, 'signed_in');
    // #365 round 7: every sign-in says when its session ends, on the server's clock (30 days by default)
    for (const f of [ra, back]) {
      assert.ok(Number.isFinite(f.sessionEnds) && Number.isFinite(f.serverNow), 'sessionEnds and serverNow');
      assert.ok(Math.abs(f.sessionEnds - f.serverNow - 30 * 86400000) < 60000, 'the session ends 30 days after the sign-in');
    }
    assert.deepEqual(await a.next((f) => f.t === 'session_replaced'), { t: 'session_replaced' });
    assert.equal(await a.closedP, 4001);

    // report, then the moderator sees it
    b.send({ t: 'report', msgId: got.id, reason: 'spam', note: 'test' });
    const rep = await b.type('reported');
    assert.match(cli('reports'), new RegExp(`#${rep.id} .* spam target=${ra.account.pid.replace(/[-_]/g, '.')}`));
    assert.match(cli('show', String(rep.id)), />> #\d+ .*<script>alert\(1\)<\/script> hi/);

    // chat off for everyone, no restart
    cli('chat', 'off');
    const f = await b.next((x) => x.t === 'features' && x.chat === false, 3000);
    assert.deepEqual({ chat: f.chat, pm: f.pm }, { chat: false, pm: true });
    b.send({ t: 'chat', ch: 'campus', text: 'still?' });
    assert.equal((await b.next((x) => x.t === 'err' && x.code === 'disabled')).code, 'disabled');
    cli('chat', 'on');
    await b.next((x) => x.t === 'features' && x.chat === true, 3000);

    // account ban: live socket of that account is closed within the poll interval, token refused afterwards
    assert.match(cli('ban', ra.account.pid, '1h', 'test'), /ban .* until/);
    const code = await a2.closedP;
    assert.equal(code, 4002);
    assert.match(cli('bans'), /ban\s+\S+ until/);
    assert.match(cli('unban', ra.account.pid), /unban/);
    await sleep(300);
    const a3 = await connect({ auth: ra.token });
    assert.equal((await a3.next((x) => x.t === 'auth')).state, 'signed_out', 'ban deleted the sessions');
    assert.match(cli('status'), /chat: .* effective=ON/);
    assert.match(cli('purge', '30'), /purged/);
    // IP ban (hash of 127.0.0.1): live sockets kicked, new hello refused with 'banned'
    assert.match(cli('ban-ip', '127.0.0.1', '10m', 'e2e'), /ip ban [0-9a-f]{32} until/);
    assert.equal(await b.closedP, 4002);
    const { client } = await import(CORE);
    const c = client(srv, { hello: false }); await c.open;
    c.send({ t: 'hello', v: 1, look: { skin: 1, hair: 1, top: 1, bottom: 1, shoes: 1, hairStyle: 'short', hat: 'none' } });
    assert.equal(await c.closedP, 4002);
    assert.ok(!c.frames.some((x) => x.t === 'welcome'));
    assert.match(cli('unban-ip', '127.0.0.1'), /unbanned/);
    a3.close();
  });

test('e2e (mmo2): signing in mid-session renames the player for everyone; whisper by player id; delete my account over the wire',
  { skip: !HAVE_CORE && 'server/core not present', timeout: 20000 }, async (t) => {
    const { connect, cli } = await boot(t, { CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_DEV_ECHO: '1' });
    const a = await connect(); const b = await connect();
    // both stand on the campus (state frames: x,y,z,heading,speed,flags), so each knows the other
    const st = (x, z) => ({ t: 's', p: [x, 0, z, 0, 3, 4], seq: 1 });
    a.send(st(0, 0)); b.send(st(1, 1));
    await b.next((f) => f.t === 'join' && f.id === a.w.id, 3000);
    // the sign-in needs the terms first
    a.send({ t: 'auth_start', email: 'carol@unr.edu' });
    assert.equal((await a.next((f) => f.t === 'auth' && f.state === 'error')).error, 'terms');
    const ra = await signIn(a, 'carol@unr.edu');
    // b sees a under the account's name (the name over the avatar)
    const j = await b.next((f) => f.t === 'join' && f.id === a.w.id && f.name === ra.account.name, 3000);
    assert.equal(j.name, ra.account.name);
    const rb = await signIn(b, 'dave@unr.edu');
    await a.next((f) => f.t === 'join' && f.id === b.w.id && f.name === rb.account.name, 3000);
    // whisper from the person menu: by live player id; the echo names the account
    a.send({ t: 'pm', playerId: b.w.id, text: 'hi by id', ref: 'req_1' });
    const got = await b.next((f) => f.t === 'pm' && f.text === 'hi by id', 3000);
    assert.equal(got.from.pid, ra.account.pid);
    assert.equal(got.ref, undefined, 'the request id goes to the sending socket only');
    const echo = await a.next((f) => f.t === 'pm' && f.text === 'hi by id', 3000);
    assert.equal(echo.to.pid, rb.account.pid);
    assert.equal(echo.ref, 'req_1');
    // delete my account
    a.send({ t: 'account_delete', confirm: 'delete' });
    const out = await a.next((f) => f.t === 'auth' && f.state === 'signed_out', 3000);
    assert.equal(out.reason, 'deleted');
    assert.throws(() => cli('account', ra.account.pid), (e) => e.status === 2 && /no such account/.test(e.stdout), 'the tool finds no account');
    b.send({ t: 'pm', to: ra.account.pid, text: 'still there?' });
    assert.equal((await b.next((f) => f.t === 'err', 3000)).code, 'pm_refused');
    a.close(); b.close();
  });
