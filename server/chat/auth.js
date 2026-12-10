// Sign-in by a six-digit code sent to a university e-mail address. Sessions are random tokens stored hashed.
// Stored per account: pid (random), HMAC of the canonical e-mail, generated display name, preferences, last IP hash.
// The e-mail address itself is never stored; it lives in memory only while sendCode runs.
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { guestName } from '../../shared/protocol.js';
import { allStudentNames } from '../../shared/student-names.js';
import { normalizeEmail, domainAllowed, canonicalEmail, parseAliases, newToken } from './store.js';
import { UNR_DOMAINS, studentPolicy } from './verified.js';
import { isDisposableDomain } from './disposable.js';

const HOUR = 3600000;
const cryptoRand = () => randomInt(0, 2 ** 32) / 2 ** 32;

export function createAuth({ store, hasher, cfg, mailer, log = () => {} }) {
  const now = store.now;
  const aliases = parseAliases(cfg.domainAliases);
  const policy = studentPolicy(cfg);

  function isBanned(pid) { return !!store.activeSanction('ban', pid); }
  function emailDomainCheck(domain) {
    if (cfg.openSignup) return isDisposableDomain(domain) ? 'disposable' : null;
    return domainAllowed(domain, cfg.allowedDomains) ? null : 'domain';
  }

  const emailIpFailKey = (eh, ipHash) => `fail:ei:${eh}:${ipHash}`;
  const invalidateCeiling = () => Math.max(cfg.maxFailsPerEmailInvalidate ?? 25, cfg.maxFailsPerEmailHour + 1);

  /** Record a failed code check: lockout is per-(email, IP) and per-IP; a higher per-email ceiling only invalidates the active code. */
  function recordCodeFail(eh, ipHash, error, extra = {}) {
    store.counter(emailIpFailKey(eh, ipHash), HOUR, 1);
    store.counter(`fail:ip:${ipHash}`, HOUR, 1);
    const emailFails = store.counter(`fail:e:${eh}`, HOUR, 1);
    if (emailFails >= invalidateCeiling()) {
      store.q.codeDel.run(eh);
      store.counterReset(`fail:e:${eh}`);
      return { state: 'error', error: 'expired' };
    }
    return { state: 'error', error, ...extra };
  }

  // the client's resend countdown and code lifetime, on every sign-in code_sent (the banned branch too: same shape)
  const codeSent = () => ({ state: 'code_sent', resendS: Math.ceil(cfg.resendMs / 1000), ttlS: Math.ceil(cfg.codeTtlMs / 1000) });

  /** -> {state:'code_sent', resendS, ttlS, code?} | {state:'error', error, retryS?} */
  async function start(rawEmail, ipHash) {
    const n = normalizeEmail(rawEmail);
    if (!n) return { state: 'error', error: 'invalid' };
    const domErr = emailDomainCheck(n.domain);
    if (domErr) return { state: 'error', error: domErr };
    const eh = hasher.email(canonicalEmail(n, aliases));
    if (store.counter(`send:ip:${ipHash}`, HOUR, 0) >= cfg.maxSendsPerIpHour) return { state: 'error', error: 'rate', retryS: 3600 };
    if (store.counter(emailIpFailKey(eh, ipHash), HOUR, 0) >= cfg.maxFailsPerEmailHour) return { state: 'error', error: 'locked', retryS: 3600 };
    const row = store.q.codeGet.get(eh);
    const t = now();
    if (row && t - row.sent_at < cfg.resendMs) return { state: 'error', error: 'cooldown', retryS: Math.ceil((cfg.resendMs - (t - row.sent_at)) / 1000) };
    if (store.counter(`send:e:${eh}`, HOUR, 0) >= cfg.maxSendsPerEmailHour) return { state: 'error', error: 'rate', retryS: 3600 };
    const acc = store.q.accByEmail.get(eh) || store.q.accByUnrEmail.get(eh);
    if (acc && isBanned(acc.pid)) {
      // Do not reveal ban status from auth_start: apply identical counters and resend cooldown, store an unmatchable
      // hash (no email sent, no valid code), and return the same 'code_sent' response as a normal send.
      store.counter(`send:e:${eh}`, HOUR, 1);
      store.counter(`send:ip:${ipHash}`, HOUR, 1);
      store.q.codePut.run(eh, randomBytes(32).toString('hex'), t + cfg.codeTtlMs, t);
      return codeSent();
    }
    store.counter(`send:e:${eh}`, HOUR, 1);
    store.counter(`send:ip:${ipHash}`, HOUR, 1);
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    store.q.codePut.run(eh, hasher.code(eh, code), t + cfg.codeTtlMs, t);
    try {
      await mailer.sendCode(n.email, code);
    } catch (e) {
      store.q.codeDel.run(eh);
      log('auth_mail_error', { error: String(e && e.message).slice(0, 120) });
      return { state: 'error', error: 'mail' };
    }
    const out = codeSent();
    if (cfg.devEcho && mailer.kind === 'dev') out.code = code;
    return out;
  }

  /** -> {state:'signed_in', token, account, isNew} | {state:'error', error, attemptsLeft?} */
  function verify(rawEmail, rawCode, ipHash, terms = null, gender = null, isFree = null) {
    const n = normalizeEmail(rawEmail);
    if (!n || emailDomainCheck(n.domain)) return { state: 'error', error: 'invalid' };
    const eh = hasher.email(canonicalEmail(n, aliases));
    if (store.counter(`fail:ip:${ipHash}`, HOUR, 0) >= cfg.maxFailsPerIpHour) return { state: 'error', error: 'locked', retryS: 3600 };
    if (store.counter(emailIpFailKey(eh, ipHash), HOUR, 0) >= cfg.maxFailsPerEmailHour) return { state: 'error', error: 'locked', retryS: 3600 };
    const fail = (error, extra = {}) => recordCodeFail(eh, ipHash, error, extra);
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!/^\d{6}$/.test(code)) return fail('bad_code');
    const row = store.q.codeGet.get(eh);
    if (!row || row.expires < now() || row.attempts >= cfg.maxAttemptsPerCode) {
      if (row) store.q.codeDel.run(eh);
      return fail('expired');
    }
    const want = Buffer.from(row.code_hash, 'hex');
    const got = Buffer.from(hasher.code(eh, code), 'hex');
    if (want.length !== got.length || !timingSafeEqual(want, got)) {
      store.q.codeAttempt.run(eh);
      const left = cfg.maxAttemptsPerCode - (row.attempts + 1);
      if (left <= 0) store.q.codeDel.run(eh);
      return fail(left <= 0 ? 'expired' : 'bad_code', { attemptsLeft: Math.max(0, left) });
    }
    store.q.codeDel.run(eh);
    store.counterReset(emailIpFailKey(eh, ipHash));
    store.counterReset(`fail:e:${eh}`);
    // one write transaction (store.signIn; issue #176 point 3): the account (new, or a deletion mark revived under a
    // mute or a hunt exclusion, retired once nothing holds it, refused while banned), the terms version accepted with
    // this sign-in (docs/chat/TERMS-DRAFT.md) and the session. A ban written at the same moment is seen or deletes it.
    const token = newToken();
    // unr: this sign-in proved a UNR address (student perks & badge, server/chat/verified.js); never the address itself
    const unr = UNR_DOMAINS.includes(n.domain) ? 1 : 0;
    const g = gender === 'f' || gender === 'm' ? gender : null;
    const res = store.signIn({
      emailHash: eh,
      name: () => guestName(cryptoRand, g),
      isFree,
      fallbackNames: () => allStudentNames(g),
      ipHash,
      terms,
      tokenHash: hasher.token(token),
      sessionMs: cfg.sessionMs,
      unr,
    });
    if (res.state === 'banned') return { state: 'error', error: 'banned' };
    const acc = res.row;
    if (res.event === 'new') log('account_new', { pid: acc.pid });
    else if (res.event === 'revived') log('account_revived', { pid: acc.pid });
    return {
      state: 'signed_in',
      token,
      account: publicAccount(acc, policy),
      row: acc,
      isNew: res.event === 'new' || res.event === 'revived',
      event: res.event,
    };
  }

  /** Late UNR verification for a signed-in non-UNR student: sends 1 six-digit code to @unr.edu / @nevada.unr.edu. */
  async function startUnrVerify(rawEmail, ipHash, currentPid) {
    const n = normalizeEmail(rawEmail);
    if (!n) return { state: 'error', error: 'invalid' };
    if (!UNR_DOMAINS.includes(n.domain)) return { state: 'error', error: 'domain' };
    const eh = hasher.email(canonicalEmail(n, aliases));
    if (store.counter(`send:ip:${ipHash}`, HOUR, 0) >= cfg.maxSendsPerIpHour) return { state: 'error', error: 'rate', retryS: 3600 };
    if (store.counter(emailIpFailKey(eh, ipHash), HOUR, 0) >= cfg.maxFailsPerEmailHour) return { state: 'error', error: 'locked', retryS: 3600 };
    const row = store.q.codeGet.get(eh);
    const t = now();
    if (row && t - row.sent_at < cfg.resendMs) return { state: 'error', error: 'cooldown', retryS: Math.ceil((cfg.resendMs - (t - row.sent_at)) / 1000) };
    if (store.counter(`send:e:${eh}`, HOUR, 0) >= cfg.maxSendsPerEmailHour) return { state: 'error', error: 'rate', retryS: 3600 };
    const existing = store.q.accByEmail.get(eh) || store.q.accByUnrEmail.get(eh);
    if (existing && existing.pid !== currentPid && isBanned(existing.pid)) {
      // Do not reveal ban status or account existence from unr_verify_start
      store.counter(`send:e:${eh}`, HOUR, 1);
      store.counter(`send:ip:${ipHash}`, HOUR, 1);
      store.q.codePut.run(eh, randomBytes(32).toString('hex'), t + cfg.codeTtlMs, t);
      return { state: 'code_sent' };
    }
    // For both unregistered and already-linked live UNR addresses, run the exact same send path (same counters,
    // cooldown, and { state: 'code_sent' } reply) so unr_verify_start never leaks account existence or ban status.
    // Mailbox ownership is proved in verifyUnrCode, which returns 'unr_in_use' if another live account holds it.
    store.counter(`send:e:${eh}`, HOUR, 1);
    store.counter(`send:ip:${ipHash}`, HOUR, 1);
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    store.q.codePut.run(eh, hasher.code(eh, code), t + cfg.codeTtlMs, t);
    try {
      await mailer.sendCode(n.email, code);
    } catch (e) {
      store.q.codeDel.run(eh);
      log('auth_mail_error', { error: String(e && e.message).slice(0, 120) });
      return { state: 'error', error: 'mail' };
    }
    const out = { state: 'code_sent' };
    if (cfg.devEcho && mailer.kind === 'dev') out.code = code;
    return out;
  }

  /** Complete late UNR verification for a live signed-in account. */
  function verifyUnrCode(rawEmail, rawCode, ipHash, currentPid, tokenHash) {
    const n = normalizeEmail(rawEmail);
    if (!n || !UNR_DOMAINS.includes(n.domain)) return { state: 'error', error: 'invalid' };
    const eh = hasher.email(canonicalEmail(n, aliases));
    if (store.counter(`fail:ip:${ipHash}`, HOUR, 0) >= cfg.maxFailsPerIpHour) return { state: 'error', error: 'locked', retryS: 3600 };
    if (store.counter(emailIpFailKey(eh, ipHash), HOUR, 0) >= cfg.maxFailsPerEmailHour) return { state: 'error', error: 'locked', retryS: 3600 };
    const fail = (error, extra = {}) => recordCodeFail(eh, ipHash, error, extra);
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!/^\d{6}$/.test(code)) return fail('bad_code');
    const row = store.q.codeGet.get(eh);
    if (!row || row.expires < now() || row.attempts >= cfg.maxAttemptsPerCode) {
      if (row) store.q.codeDel.run(eh);
      return fail('expired');
    }
    const want = Buffer.from(row.code_hash, 'hex');
    const got = Buffer.from(hasher.code(eh, code), 'hex');
    if (want.length !== got.length || !timingSafeEqual(want, got)) {
      store.q.codeAttempt.run(eh);
      const left = cfg.maxAttemptsPerCode - (row.attempts + 1);
      if (left <= 0) store.q.codeDel.run(eh);
      return fail(left <= 0 ? 'expired' : 'bad_code', { attemptsLeft: Math.max(0, left) });
    }
    store.q.codeDel.run(eh);
    store.counterReset(emailIpFailKey(eh, ipHash));
    store.counterReset(`fail:e:${eh}`);
    const res = store.grantUnrVerification(currentPid, eh, tokenHash);
    if (res.state !== 'verified') return res;
    log('account_unr_verified', { pid: res.row.pid, welcomeGranted: res.welcomeGranted });
    return {
      state: 'verified',
      account: publicAccount(res.row, policy),
      row: res.row,
      welcomeGranted: res.welcomeGranted,
    };
  }

  /** Session token -> account row or null (expired sessions are deleted). */
  function resolve(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
    const th = hasher.token(token);
    const s = store.q.sessGet.get(th);
    if (!s) return null;
    if (s.expires < now()) { store.q.sessDel.run(th); return null; }
    return store.q.accByPid.get(s.pid) || null;
  }

  function logout(token) { if (typeof token === 'string') store.q.sessDel.run(hasher.token(token)); }

  /** When the session of this token ends, with the server's clock now: { ends, now } (ms), or null. */
  function sessionEnds(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
    const s = store.q.sessGet.get(hasher.token(token));
    const t = now();
    return s && Number(s.expires) >= t ? { ends: Number(s.expires), now: t } : null;
  }

  return { start, verify, startUnrVerify, verifyUnrCode, resolve, logout, sessionEnds };
}

export function publicAccount(row, policy = null) {
  const out = {
    pid: row.pid,
    name: row.name,
    pmPref: row.pm_pref,
    selfMuted: !!row.self_muted,
    terms: row.terms_version || null,
  };
  if (row.unr === 1 || (row.unr == null && policy?.unrOnly)) out.unr = true;
  if (row.unr_welcome_pending === 1) out.unrWelcome = true;
  return out;
}
