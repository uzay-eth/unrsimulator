// SMTP client against a fake SMTP server on 127.0.0.1 (no real mail is sent anywhere).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { smtpSend, createSmtpMailer, createDevMailer, createMailer, maskEmail, smtpConfigFromEnv, SMTP_RETRY_DELAYS_MS, SMTP_TOTAL_MS } from './mail.js';

/** Fake SMTP server. opts: {starttls: {key, cert} | null, auth: bool}. Records the session. */
function fakeSmtp({ starttls = null, auth = true } = {}) {
  const sessions = [];
  const server = net.createServer((raw) => {
    const s = { lines: [], data: '', tls: false, authed: null };
    sessions.push(s);
    let sock = raw;
    let inData = false;
    let buf = '';
    const w = (l) => sock.write(l + '\r\n');
    const caps = () => ['250-fake.local', ...(starttls && !s.tls ? ['250-STARTTLS'] : []), ...(auth ? ['250-AUTH PLAIN LOGIN'] : []), '250 8BITMIME'];
    let loginStep = 0;
    const onLine = (line) => {
      if (inData) {
        if (line === '.') { inData = false; w('250 queued'); return; }
        s.data += line + '\n'; return;
      }
      s.lines.push(line);
      const up = line.toUpperCase();
      if (loginStep === 1) { s.authed = Buffer.from(line, 'base64').toString(); loginStep = 2; return w('334 UGFzc3dvcmQ6'); }
      if (loginStep === 2) { loginStep = 0; return w('235 ok'); }
      if (up.startsWith('EHLO')) return w(caps().join('\r\n'));
      if (up === 'STARTTLS') {
        w('220 go');
        sock.removeAllListeners('data');
        const t = new tls.TLSSocket(sock, { isServer: true, key: starttls.key, cert: starttls.cert });
        s.tls = true; sock = t; buf = '';
        t.on('data', onData);
        t.on('error', () => {});
        return;
      }
      if (up.startsWith('AUTH PLAIN')) { s.authed = Buffer.from(line.slice(11), 'base64').toString().split('\0')[1]; return w('235 ok'); }
      if (up === 'AUTH LOGIN') { loginStep = 1; return w('334 VXNlcm5hbWU6'); }
      if (up.startsWith('MAIL FROM') || up.startsWith('RCPT TO')) return w('250 ok');
      if (up === 'DATA') { inData = true; return w('354 go'); }
      if (up === 'QUIT') { w('221 bye'); return sock.end(); }
      w('500 what');
    };
    const onData = (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(l); }
    };
    raw.on('data', onData);
    raw.on('error', () => {});
    w('220 fake.local ESMTP');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, sessions, port: server.address().port })));
}

const base = (port, over = {}) => ({ host: '127.0.0.1', port, secure: false, requireTls: true, user: 'u', pass: 'p', from: 'noreply@example.edu', helo: 'test', timeoutMs: 3000, retryDelaysMs: [5, 5], subject: 'Your sign-in code', rejectUnauthorized: false, ...over });

test('smtp: plain relay without STARTTLS is refused while SMTP_REQUIRE_TLS is on', async () => {
  const f = await fakeSmtp();
  try {
    await assert.rejects(smtpSend(base(f.port), 'a@unr.edu', 'Subject: x\r\n\r\nhi'), /STARTTLS/);
    assert.ok(!f.sessions[0].lines.some((l) => l.startsWith('AUTH')), 'no credentials sent in clear');
  } finally { f.server.close(); }
});

test('smtp: local test relay without TLS (REQUIRE_TLS=0) delivers, dot-stuffs, AUTH PLAIN', async () => {
  const f = await fakeSmtp();
  try {
    const m = createSmtpMailer(base(f.port, { requireTls: false }), () => {});
    await m.sendCode('jane@unr.edu', '042917');
    const s = f.sessions[0];
    assert.equal(s.authed, 'u');
    assert.ok(s.lines.includes('MAIL FROM:<noreply@example.edu>'));
    assert.ok(s.lines.includes('RCPT TO:<jane@unr.edu>'));
    assert.match(s.data, /Your sign-in code is 042917/);
    assert.match(s.data, /^To: jane@unr.edu$/m);
    await assert.rejects(m.sendCode('x@unr.edu>\r\nRCPT TO:<evil@x', '1'), /bad recipient/);
  } finally { f.server.close(); }
});

let cert = null;
try {
  const dir = mkdtempSync(join(tmpdir(), 's2-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  cert = { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
  rmSync(dir, { recursive: true, force: true });
} catch { cert = null; }

test('smtp: STARTTLS upgrade, then AUTH and DATA inside TLS', { skip: cert ? false : 'openssl not available' }, async () => {
  const f = await fakeSmtp({ starttls: cert });
  try {
    await smtpSend(base(f.port), 'b@unr.edu', 'Subject: t\r\n\r\n.leading dot\r\nok');
    const s = f.sessions[0];
    assert.equal(s.tls, true);
    assert.equal(s.authed, 'u');
    assert.match(s.data, /^\.\.leading dot$/m, 'dot-stuffed on the wire');
    // certificate check on by default: self-signed is rejected
    const f2 = await fakeSmtp({ starttls: cert });
    await assert.rejects(smtpSend(base(f2.port, { rejectUnauthorized: true }), 'b@unr.edu', 'x'));
    f2.server.close();
  } finally { f.server.close(); }
});

test('smtp: unreachable server fails fast with an error, no secrets in the message', async () => {
  const srv = net.createServer(); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port; srv.close();
  const e = await smtpSend(base(port, { pass: 'SUPERSECRET' }), 'a@unr.edu', 'x').catch((x) => x);
  assert.ok(e instanceof Error);
  assert.ok(!String(e.message).includes('SUPERSECRET'));
});

test('mail: dev sender logs a masked address and the code; env selection', async () => {
  const lines = [];
  await createDevMailer((l) => lines.push(l)).sendCode('jane.doe@unr.edu', '123456');
  assert.match(lines[0], /j\*\*\*@unr\.edu: 123456/);
  assert.ok(!lines[0].includes('jane.doe'));
  assert.equal(maskEmail('x@y.z'), 'x***@y.z');
  assert.equal(createMailer({}).kind, 'dev');
  assert.throws(() => createMailer({ MAIL_MODE: 'smtp' }), /SMTP_HOST/);
  assert.throws(() => createMailer({ MAIL_MODE: 'carrier-pigeon' }));
  assert.equal(smtpConfigFromEnv({ SMTP_HOST: 'h', SMTP_FROM: 'a@b.c' }).port, 587);
  assert.equal(smtpConfigFromEnv({ SMTP_HOST: 'h', SMTP_FROM: 'a@b.c', SMTP_SECURE: '1' }).port, 465);
});

// ---------------------------------------------------------------------------------------------------------------
// A scripted server that behaves like a provider's submission port: greeting, EHLO, STARTTLS offered (not AUTH
// before TLS), AUTH required after TLS, then MAIL / RCPT / DATA. `script(attempt, step)` may answer a step with
// a reply line instead (`'451 4.3.0 try again later'`), 'DROP' (close the connection without a word) or 'SILENT'
// (say nothing). Steps: greeting, ehlo, starttls, ehlo-tls, auth, mail, rcpt, data, end. `attempt` counts
// connections from 1. Only a message that got its 250 after the end of the data is recorded in `delivered`.
const REAL_STEPS = ['greeting', 'ehlo', 'starttls', 'ehlo-tls', 'auth', 'mail', 'rcpt', 'data', 'end'];
function providerSmtp(script = () => null, { authMethods = 'PLAIN LOGIN', password = 'Sup3rS3cret!pw', dropAfterEnd = false } = {}) {
  const st = { attempts: 0, delivered: [], seen: [] };
  const server = net.createServer((raw) => {
    const attempt = ++st.attempts;
    let sock = raw;
    let tlsOn = false, authed = false, inData = false, loginStep = 0, user = null;
    let rcpt = null, from = null, wire = [], buf = '';
    const w = (l) => sock.write(l + '\r\n');
    const hit = (step, ok) => {
      const r = script(attempt, step);
      if (r === null || r === undefined) { ok(); return; }
      if (r === 'DROP') { sock.destroy(); return; }
      if (r === 'SILENT') return;
      w(r);
      if (/^421/.test(r)) sock.end();
    };
    const caps = () => ['250-provider.test', ...(tlsOn ? [] : ['250-STARTTLS']), ...(tlsOn ? [`250-AUTH ${authMethods}`] : []), '250 8BITMIME'].join('\r\n');
    const onLine = (line) => {
      if (inData) {
        if (line !== '.') { wire.push(line); return; }
        inData = false;
        hit('end', () => {
          st.delivered.push({ from, rcpt, wire: wire.join('\n'), message: wire.map((l) => (l.startsWith('..') ? l.slice(1) : l)).join('\n') });
          w('250 2.0.0 queued as ABC123');
          if (dropAfterEnd) sock.destroy();
        });
        return;
      }
      st.seen.push(line.toUpperCase().startsWith('AUTH PLAIN') ? 'AUTH PLAIN <token>' : line);
      const up = line.toUpperCase();
      if (loginStep === 1) { user = Buffer.from(line, 'base64').toString(); loginStep = 2; return w('334 UGFzc3dvcmQ6'); }
      if (loginStep === 2) {
        loginStep = 0;
        const okPw = Buffer.from(line, 'base64').toString() === password;
        return hit('auth', () => { if (okPw) { authed = true; w('235 2.7.0 Authentication successful'); } else w('535 5.7.8 Authentication credentials invalid'); });
      }
      if (up.startsWith('EHLO')) return hit(tlsOn ? 'ehlo-tls' : 'ehlo', () => w(caps()));
      if (up === 'STARTTLS') {
        return hit('starttls', () => {
          w('220 2.0.0 Ready to start TLS');
          sock.removeAllListeners('data');
          const t = new tls.TLSSocket(sock, { isServer: true, key: cert.key, cert: cert.cert });
          tlsOn = true; sock = t; buf = '';
          t.on('data', onData); t.on('error', () => {});
        });
      }
      if (up.startsWith('AUTH PLAIN')) {
        const parts = Buffer.from(line.slice(11), 'base64').toString().split('\0');
        return hit('auth', () => { if (tlsOn && parts[2] === password) { authed = true; w('235 2.7.0 Authentication successful'); } else w('535 5.7.8 Authentication credentials invalid'); });
      }
      if (up === 'AUTH LOGIN') { loginStep = 1; return w('334 VXNlcm5hbWU6'); }
      if (up.startsWith('MAIL FROM')) return hit('mail', () => { if (!authed) return w('530 5.7.0 Authentication required'); from = line.slice(10); w('250 2.1.0 Ok'); });
      if (up.startsWith('RCPT TO')) return hit('rcpt', () => { rcpt = line.slice(8); w('250 2.1.5 Ok'); });
      if (up === 'DATA') return hit('data', () => { inData = true; wire = []; w('354 End data with <CR><LF>.<CR><LF>'); });
      if (up === 'QUIT') { w('221 2.0.0 Bye'); return sock.end(); }
      w('500 5.5.2 Error: command not recognized');
    };
    const onData = (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(l); }
    };
    raw.on('data', onData);
    raw.on('error', () => {});
    hit('greeting', () => w('220 provider.test ESMTP ready'));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, st, port: server.address().port, close: () => server.close() })));
}

const PW = 'Sup3rS3cret!pw';
const b64 = (x) => Buffer.from(x).toString('base64');
const secretsIn = (text, cfg) => [cfg.pass, b64(cfg.pass), b64(`\0${cfg.user}\0${cfg.pass}`), b64(cfg.user)].filter((x) => text.includes(x));
const provCfg = (port, over = {}) => base(port, { user: 'login@smtp.example', pass: PW, ...over });
const skipTls = cert ? false : 'openssl not available';

test('provider smtp: plain success; From, To, Subject, code in the body; dot-stuffing; AUTH PLAIN after TLS', { skip: skipTls }, async () => {
  const f = await providerSmtp();
  try {
    const logs = [];
    const m = createSmtpMailer(provCfg(f.port, { subject: 'Your sign-in code' }), (l) => logs.push(l));
    await m.sendCode('jane@unr.edu', '042917');
    assert.equal(f.st.attempts, 1);
    assert.equal(f.st.delivered.length, 1);
    const d = f.st.delivered[0];
    assert.equal(d.from, '<noreply@example.edu>');
    assert.equal(d.rcpt, '<jane@unr.edu>');
    assert.match(d.message, /^From: noreply@example\.edu$/m);
    assert.match(d.message, /^To: jane@unr\.edu$/m);
    assert.match(d.message, /^Subject: Your sign-in code$/m);
    assert.match(d.message, /^Your sign-in code is 042917$/m);
    assert.deepEqual(f.st.seen.filter((l) => /^AUTH/.test(l)), ['AUTH PLAIN <token>']);
    assert.equal(f.st.seen.indexOf('STARTTLS') < f.st.seen.indexOf('AUTH PLAIN <token>'), true, 'AUTH only after STARTTLS');
    assert.equal(logs.length, 1);
    assert.match(logs[0], /sent to j\*\*\*@unr\.edu/);
    assert.ok(!logs[0].includes('042917') && !logs[0].includes('jane'), 'neither the code nor the address in the log');
    // dot-stuffing: a body line that starts with a dot goes out with a second dot and arrives with one
    await smtpSend(provCfg(f.port), 'b@unr.edu', 'Subject: t\r\n\r\n.leading dot\r\n..two\r\nok');
    const d2 = f.st.delivered[1];
    assert.match(d2.wire, /^\.\.leading dot$/m);
    assert.match(d2.wire, /^\.\.\.two$/m);
    assert.match(d2.message, /^\.leading dot$/m);
    assert.match(d2.message, /^\.\.two$/m);
  } finally { f.close(); }
});

test('provider smtp: AUTH LOGIN works when the server offers only LOGIN', { skip: skipTls }, async () => {
  const f = await providerSmtp(() => null, { authMethods: 'LOGIN' });
  try {
    await createSmtpMailer(provCfg(f.port), () => {}).sendCode('jane@unr.edu', '111222');
    assert.equal(f.st.delivered.length, 1);
    assert.ok(f.st.seen.includes('AUTH LOGIN'));
  } finally { f.close(); }
});

// a 4xx at every step of the dialogue, on the first attempt only, then success: one message, two attempts
const TRANSIENT_AT = [
  ['greeting', '421 4.3.2 service not available, try later'],
  ['ehlo', '421 4.7.0 too busy'],
  ['starttls', '454 4.7.0 TLS not available due to temporary reason'],
  ['ehlo-tls', '421 4.7.0 too busy'],
  ['auth', '454 4.7.0 temporary authentication failure'],
  ['mail', '451 4.3.0 try again later'],
  ['rcpt', '451 4.3.0 try again later'],
  ['rcpt', '452 4.2.2 mailbox full'],
  ['data', '451 4.3.0 try again later'],
  ['end', '451 4.3.0 queue full, try again later'],
];
for (const [step, reply] of TRANSIENT_AT) {
  test(`provider smtp: ${reply.slice(0, 3)} at ${step} on the first attempt, then success: one message delivered`, { skip: skipTls }, async () => {
    const f = await providerSmtp((n, s) => (n === 1 && s === step ? reply : null));
    try {
      const retries = [];
      await smtpSend(provCfg(f.port), 'jane@unr.edu', 'Subject: x\r\n\r\nYour sign-in code is 123456', (n, e) => retries.push([n, e.message]));
      assert.equal(f.st.attempts, 2);
      assert.equal(f.st.delivered.length, 1);
      assert.match(f.st.delivered[0].message, /123456/);
      assert.equal(retries.length, 1);
      assert.equal(retries[0][0], 1);
      assert.match(retries[0][1], new RegExp(`^smtp .* -> ${reply.slice(0, 3)}$`));
    } finally { f.close(); }
  });
}

test('provider smtp: the connection drops before the message is accepted: retried, one message delivered', { skip: skipTls }, async () => {
  for (const step of ['ehlo-tls', 'rcpt', 'end']) {
    const f = await providerSmtp((n, s) => (n === 1 && s === step ? 'DROP' : null));
    try {
      await smtpSend(provCfg(f.port), 'jane@unr.edu', 'Subject: x\r\n\r\nhi');
      assert.equal(f.st.attempts, 2, step);
      assert.equal(f.st.delivered.length, 1, step);
    } finally { f.close(); }
  }
});

test('provider smtp: a silent server times the attempt out, the next attempt succeeds', { skip: skipTls }, async () => {
  const f = await providerSmtp((n, s) => (n === 1 && s === 'greeting' ? 'SILENT' : null));
  try {
    // timeoutMs bounds a whole attempt (connect, STARTTLS, AUTH, data), so it must also fit the second, good attempt:
    // 150 ms went red at load 45+ with nothing wrong. 3000 ms is what every other smtp test here gives an attempt; the
    // silent first attempt still has to end by the timeout, or there is no second attempt and the test never ends
    await smtpSend(provCfg(f.port, { timeoutMs: 3000 }), 'jane@unr.edu', 'Subject: x\r\n\r\nhi');
    assert.equal(f.st.attempts, 2);
    assert.equal(f.st.delivered.length, 1);
  } finally { f.close(); }
});

test('provider smtp: once the end of the data got 250 the message counts as sent: no second attempt', { skip: skipTls }, async () => {
  const f = await providerSmtp(() => null, { dropAfterEnd: true }); // server hangs up right after the 250
  try {
    await smtpSend(provCfg(f.port), 'jane@unr.edu', 'Subject: x\r\n\r\nhi');
    assert.equal(f.st.attempts, 1);
    assert.equal(f.st.delivered.length, 1);
  } finally { f.close(); }
});

test('provider smtp: 5xx at RCPT TO is final: one attempt, the error names step and code', { skip: skipTls }, async () => {
  const f = await providerSmtp((n, s) => (s === 'rcpt' ? '550 5.1.1 <jane@unr.edu> no such user' : null));
  try {
    const cfg = provCfg(f.port);
    const e = await createSmtpMailer(cfg, () => {}).sendCode('jane@unr.edu', '654321').catch((x) => x);
    assert.ok(e instanceof Error);
    assert.match(e.message, /^smtp RCPT TO -> 550$/);
    assert.equal(f.st.attempts, 1);
    assert.equal(f.st.delivered.length, 0);
    assert.deepEqual(secretsIn(e.message, cfg), []);
    assert.ok(!e.message.includes('654321') && !e.message.includes('jane'));
  } finally { f.close(); }
});

for (const [name, methods, label] of [['AUTH PLAIN', 'PLAIN LOGIN', 'AUTH PLAIN'], ['AUTH LOGIN password', 'LOGIN', 'AUTH LOGIN password']]) {
  test(`provider smtp: 535 5.7.8 at ${name} is final: one attempt, no password and no base64 of it in the error`, { skip: skipTls }, async () => {
    const f = await providerSmtp(() => null, { authMethods: methods });
    try {
      const cfg = provCfg(f.port, { pass: 'wrong-' + PW });
      const e = await smtpSend(cfg, 'jane@unr.edu', 'Subject: x\r\n\r\nhi').catch((x) => x);
      assert.ok(e instanceof Error);
      assert.equal(e.message, `smtp ${label} -> 535`);
      assert.equal(f.st.attempts, 1);
      assert.equal(f.st.delivered.length, 0);
      assert.deepEqual(secretsIn(e.message, cfg), []);
      assert.ok(!e.message.includes(cfg.user));
    } finally { f.close(); }
  });
}

test('provider smtp: a 5xx after a 4xx stops at once (no third attempt)', { skip: skipTls }, async () => {
  const f = await providerSmtp((n, s) => (s === 'rcpt' ? (n === 1 ? '451 4.3.0 try again later' : '550 5.1.1 no such user') : null));
  try {
    const e = await smtpSend(provCfg(f.port), 'jane@unr.edu', 'x').catch((x) => x);
    assert.match(e.message, /^smtp RCPT TO -> 550 \(after 2 attempts\)$/);
    assert.equal(f.st.attempts, 2);
    assert.equal(f.st.delivered.length, 0);
  } finally { f.close(); }
});

test('provider smtp: three 4xx attempts in a row: gives up after 3 attempts with an error', { skip: skipTls }, async () => {
  const f = await providerSmtp((n, s) => (s === 'rcpt' ? '451 4.3.0 try again later' : null));
  try {
    const cfg = provCfg(f.port);
    const retries = [];
    const e = await smtpSend(cfg, 'jane@unr.edu', 'x', (n) => retries.push(n)).catch((x) => x);
    assert.ok(e instanceof Error);
    assert.match(e.message, /^smtp RCPT TO -> 451 \(after 3 attempts\)$/);
    assert.equal(f.st.attempts, 3);
    assert.equal(f.st.delivered.length, 0);
    assert.deepEqual(retries, [1, 2]);
    assert.deepEqual(secretsIn(e.message, cfg), []);
    assert.ok(e.message.length <= 120, 'fits the 120 characters auth.js logs');
  } finally { f.close(); }
});

test('provider smtp: 421 at greeting three times in a row: gives up after 3 attempts', { skip: skipTls }, async () => {
  const f = await providerSmtp((n, s) => (s === 'greeting' ? '421 4.3.2 service not available' : null));
  try {
    const e = await smtpSend(provCfg(f.port), 'jane@unr.edu', 'x').catch((x) => x);
    assert.match(e.message, /^smtp greeting -> 421 \(after 3 attempts\)$/);
    assert.equal(f.st.attempts, 3);
  } finally { f.close(); }
});

test('smtp retry: the whole send stays inside the budget; the defaults fit under 20 seconds', async () => {
  assert.deepEqual(SMTP_RETRY_DELAYS_MS, [2000, 5000]);
  assert.ok(SMTP_TOTAL_MS <= 20000);
  // server that never answers: first attempt times out at 400 ms, the 600 ms budget cannot hold a pause and another try
  const srv = net.createServer(() => {}); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const t0 = Date.now();
  const e = await smtpSend(base(srv.address().port, { timeoutMs: 400, totalMs: 600, retryDelaysMs: [100, 100] }), 'a@unr.edu', 'x').catch((x) => x);
  assert.match(e.message, /smtp timeout/);
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  srv.close(); srv.closeAllConnections?.();
});

test('smtp retry: a refused certificate is final (no retry), nothing but the handshake reason in the error', { skip: skipTls }, async () => {
  const f = await providerSmtp();
  try {
    const e = await smtpSend(provCfg(f.port, { rejectUnauthorized: true }), 'a@unr.edu', 'x').catch((x) => x);
    assert.ok(e instanceof Error);
    assert.equal(f.st.attempts, 1);
    assert.equal(f.st.seen.some((l) => l.startsWith('AUTH') || l.startsWith('MAIL')), false);
  } finally { f.close(); }
});

test('smtp retry: an early transient failure, then a timeout: the cap holds (review of #171, Astra)', async () => {
  // first connection: 421 at once; later connections: silent until the attempt times out
  let n = 0;
  const srv = net.createServer((s) => { n++; if (n === 1) s.end('421 4.3.2 try later\r\n'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const t0 = Date.now();
  const e = await smtpSend(base(srv.address().port, { timeoutMs: 1500, totalMs: 1800, retryDelaysMs: [100, 100] }), 'a@unr.edu', 'x').catch((x) => x);
  const took = Date.now() - t0;
  assert.match(e.message, /smtp timeout/);
  assert.equal(n, 2, 'no third attempt past the budget');
  assert.ok(took < 1800 + 150, `took ${took} ms against an 1800 ms cap`);
  srv.close(); srv.closeAllConnections?.();
});
