// Mail senders for sign-in codes. Interface: { kind, sendCode(to, code) -> Promise<void> }.
//  - dev  (default): prints the code to the server log. Sends nothing.
//  - smtp: a minimal SMTP client over node:net / node:tls (EHLO, STARTTLS, AUTH PLAIN/LOGIN, MAIL, RCPT, DATA).
//          Configured only by environment variables (MAIL_MODE=smtp, SMTP_*; see docs/SAFETY.md, docs/chat/MAIL-SETUP.md).
//          A transient failure (4xx reply, dropped or timed-out connection before the message was accepted) is
//          retried: at most 2 more attempts, after 2 s and 5 s, 20 s in total. A 5xx reply is final.
// The address is used only inside sendCode and is never stored or logged in full.
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

const sni = (host) => (net.isIP(host) ? {} : { servername: host });

export function maskEmail(e) {
  const [l, d] = String(e).split('@');
  return `${(l || '').slice(0, 1)}***@${d || '?'}`;
}

export function createMailer(env = process.env, log = (...a) => console.log(...a)) {
  const mode = (env.MAIL_MODE || 'dev').toLowerCase();
  if (mode === 'dev') return createDevMailer(log);
  if (mode === 'smtp') return createSmtpMailer(smtpConfigFromEnv(env), log);
  throw new Error(`MAIL_MODE must be dev or smtp, got ${mode}`);
}

export function createDevMailer(log = console.log) {
  return {
    kind: 'dev',
    async sendCode(to, code) { log(`[mail:dev] sign-in code for ${maskEmail(to)}: ${code} (dev sender, nothing was mailed)`); },
  };
}

export function smtpConfigFromEnv(env) {
  const cfg = {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || (env.SMTP_SECURE === '1' ? 465 : 587)),
    secure: env.SMTP_SECURE === '1', // implicit TLS (port 465)
    requireTls: env.SMTP_REQUIRE_TLS !== '0', // STARTTLS must succeed before AUTH/DATA (default on)
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM,
    helo: env.SMTP_HELO || 'localhost',
    timeoutMs: Number(env.SMTP_TIMEOUT_MS || 15000),
    subject: env.MAIL_SUBJECT || 'Your sign-in code',
    rejectUnauthorized: env.SMTP_TLS_INSECURE !== '1',
  };
  if (!cfg.host || !cfg.from) throw new Error('MAIL_MODE=smtp needs SMTP_HOST and SMTP_FROM');
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(cfg.from)) throw new Error('SMTP_FROM must be a bare address like noreply@example.edu');
  return cfg;
}

export function buildMessage({ from, to, subject, code, date = new Date(), id = randomBytes(12).toString('hex') }) {
  const domain = from.split('@')[1];
  const body = [
    `Your sign-in code is ${code}`,
    '',
    'It expires in 10 minutes. If you did not ask for it, ignore this mail.',
  ].join('\r\n');
  return [
    `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@${domain}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 7bit', 'Auto-Submitted: auto-generated', '', body,
  ].join('\r\n');
}

export function createSmtpMailer(cfg, log = console.log) {
  return {
    kind: 'smtp',
    async sendCode(to, code) {
      if (/[\r\n<>]/.test(to)) throw new Error('bad recipient');
      // the retry log line carries the error text only (step and reply code), never the address or the code
      await smtpSend(cfg, to, buildMessage({ from: cfg.from, to, subject: cfg.subject, code }),
        (n, e) => log(`[mail:smtp] attempt ${n} failed (${e.message}), trying again`));
      log(`[mail:smtp] sign-in code sent to ${maskEmail(to)}`);
    },
  };
}

// Retry policy. The player waits for the answer, so the whole send (all attempts and pauses) is capped.
export const SMTP_RETRY_DELAYS_MS = [2000, 5000]; // pause before attempt 2 and attempt 3
export const SMTP_TOTAL_MS = 20000;
// Network errors worth another try. Certificate and handshake-policy errors are not on the list: they will not heal.
const TRANSIENT_NET = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ECONNABORTED']);
const transientErr = (msg) => Object.assign(new Error(msg), { transient: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Send one message. Resolves once the server answered 250 to the end of the data (from then on the message
 * counts as sent and is never sent again). Rejects with an Error (no secrets in the message). A transient
 * failure (4xx reply, closed or timed-out connection before that 250) is retried over a fresh connection after
 * `cfg.retryDelaysMs` (default 2 s, 5 s), at most `cfg.totalMs` (default 20 s) in all. A 5xx reply, a refused
 * certificate and every protocol error are final at once. `onRetry(n, err)` is told about each failed attempt
 * that will be repeated (n = number of the failed attempt).
 */
export async function smtpSend(cfg, to, message, onRetry = () => {}) {
  const delays = cfg.retryDelaysMs ?? SMTP_RETRY_DELAYS_MS;
  const totalMs = cfg.totalMs ?? SMTP_TOTAL_MS;
  const t0 = Date.now();
  for (let attempt = 1; ; attempt++) {
    const left = totalMs - (Date.now() - t0);
    if (left <= 0) throw transientErr('smtp timeout (time budget used up)');
    try {
      return await smtpAttempt({ ...cfg, timeoutMs: Math.max(1, Math.min(cfg.timeoutMs, left)) }, to, message);
    } catch (e) {
      const delay = delays[attempt - 1];
      // retry only when the failure is transient, a retry is allowed, and the budget left NOW (after this attempt)
      // still holds the pause plus a meaningful attempt (review of #171, Astra: the budget was read before the attempt)
      const leftNow = totalMs - (Date.now() - t0);
      const again = e && e.transient && delay !== undefined && leftNow - delay >= Math.min(1000, cfg.timeoutMs);
      if (!again) {
        if (attempt > 1 && e instanceof Error) e.message += ` (after ${attempt} attempts)`;
        throw e;
      }
      try { onRetry(attempt, e); } catch {}
      await sleep(delay);
    }
  }
}

/** One attempt: connect, talk, resolve on 250 after DATA. Errors carry `transient` (true: worth a retry). */
function smtpAttempt(cfg, to, message) {
  return new Promise((resolveP, rejectP) => {
    let sock = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, ...sni(cfg.host), rejectUnauthorized: cfg.rejectUnauthorized })
      : net.connect({ host: cfg.host, port: cfg.port });
    let buf = '';
    let waiter = null;
    const queue = [];
    let done = false;
    let tlsOn = !!cfg.secure;
    const finish = (err) => {
      if (done) return; done = true;
      clearTimeout(timer);
      try { sock.end(); } catch {}
      try { sock.destroy(); } catch {}
      err ? rejectP(err) : resolveP();
    };
    const timer = setTimeout(() => finish(transientErr('smtp timeout')), cfg.timeoutMs);
    const onData = (d) => {
      buf += d.toString('utf8');
      // a reply is complete when its last line is "NNN text" (not "NNN-text")
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
          const reply = lines.slice(0, i + 1);
          buf = lines.slice(i + 1).join('\r\n');
          const rep = { code: Number(reply[i].slice(0, 3)), lines: reply };
          const w = waiter; waiter = null;
          if (w) w(rep); else queue.push(rep);
          return onData(Buffer.alloc(0));
        }
      }
    };
    const attach = (s) => { s.on('data', onData); s.on('error', (e) => finish(Object.assign(new Error(`smtp socket: ${e.code || e.message}`), { transient: TRANSIENT_NET.has(e.code) }))); s.on('close', () => finish(transientErr('smtp closed early'))); };
    attach(sock);
    const read = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => { waiter = r; }));
    // `label` names the step in errors. Every line that carries a credential (AUTH PLAIN token, AUTH LOGIN
    // user/password) passes a fixed label: the line itself must never reach an Error, a log or a reply.
    const cmd = async (line, expect, label) => {
      if (line !== null) sock.write(line + '\r\n');
      const rep = await read();
      const ok = Array.isArray(expect) ? expect.includes(rep.code) : rep.code === expect;
      if (!ok) {
        // 4xx = the server asks us to try later (transient); anything else unexpected is final
        throw Object.assign(new Error(`smtp ${label || (line === null ? 'greeting' : line.split(' ')[0])} -> ${rep.code}`), { transient: rep.code >= 400 && rep.code < 500 });
      }
      return rep;
    };
    (async () => {
      await cmd(null, 220);
      let ehlo = await cmd(`EHLO ${cfg.helo}`, 250);
      const has = (cap) => ehlo.lines.some((l) => l.slice(4).toUpperCase().startsWith(cap));
      if (!tlsOn && has('STARTTLS')) {
        await cmd('STARTTLS', 220);
        // anything the server (or a man in the middle) sent after "220" and before the handshake would be read
        // as if it came over TLS (STARTTLS command injection, CVE-2011-0411 class): refuse instead
        if (buf !== '' || queue.length) throw new Error('smtp data after STARTTLS reply (refused)');
        sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
        sock = await new Promise((r, j) => {
          const t = tls.connect({ socket: sock, ...sni(cfg.host), rejectUnauthorized: cfg.rejectUnauthorized }, () => r(t));
          t.once('error', (e) => j(Object.assign(new Error(`smtp STARTTLS handshake: ${e.code || e.message}`), { transient: TRANSIENT_NET.has(e.code) })));
        });
        buf = ''; queue.length = 0; // read nothing from before the handshake
        attach(sock);
        tlsOn = true;
        ehlo = await cmd(`EHLO ${cfg.helo}`, 250);
      }
      if (!tlsOn && cfg.requireTls) throw new Error('smtp server offers no STARTTLS and SMTP_REQUIRE_TLS is on');
      if (cfg.user) {
        if (has('AUTH') && ehlo.lines.some((l) => /AUTH.*PLAIN/i.test(l))) {
          const tok = Buffer.from(`\0${cfg.user}\0${cfg.pass}`, 'utf8').toString('base64');
          await cmd(`AUTH PLAIN ${tok}`, 235, 'AUTH PLAIN');
        } else {
          await cmd('AUTH LOGIN', 334, 'AUTH LOGIN');
          await cmd(Buffer.from(cfg.user).toString('base64'), 334, 'AUTH LOGIN user');
          await cmd(Buffer.from(cfg.pass).toString('base64'), 235, 'AUTH LOGIN password');
        }
      }
      await cmd(`MAIL FROM:<${cfg.from}>`, 250, 'MAIL FROM');
      await cmd(`RCPT TO:<${to}>`, [250, 251], 'RCPT TO');
      await cmd('DATA', 354);
      const data = message.replace(/\r?\n/g, '\r\n').split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
      await cmd(`${data}\r\n.`, 250, 'DATA end');
      try { sock.write('QUIT\r\n'); } catch {}
      finish();
    })().catch((e) => finish(e));
  });
}
