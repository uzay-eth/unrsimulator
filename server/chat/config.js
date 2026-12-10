// Environment configuration for chat, PMs, sign-in and safety. Every variable is documented in docs/SAFETY.md.
const num = (v, d, min = -Infinity, max = Infinity) => {
  const n = Number(v);
  return v === undefined || v === '' || !Number.isFinite(n) ? d : Math.min(max, Math.max(min, n));
};
const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

export const DEFAULT_DOMAINS = 'unr.edu,nevada.unr.edu';
export const DEFAULT_ALIASES = 'nevada.unr.edu=unr.edu';

export function chatConfig(env = process.env) {
  return {
    chatEnabled: bool(env.CHAT_ENABLED),
    pmEnabled: bool(env.PM_ENABLED),
    // sign-in without chat or PMs (hunt: the standing needs accounts while free text stays off)
    authEnabled: bool(env.AUTH_ENABLED),
    streamEnabled: bool(env.AMBIENT_CHAT, true), // ambient players' lines (launch); needs server/ambient loaded
    allowedDomains: String(env.AUTH_ALLOWED_DOMAINS || DEFAULT_DOMAINS).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    domainAliases: String(env.AUTH_DOMAIN_ALIASES ?? DEFAULT_ALIASES),
    codeTtlMs: num(env.AUTH_CODE_TTL_S, 600, 60, 3600) * 1000,
    resendMs: num(env.AUTH_RESEND_S, 60, 10, 3600) * 1000,
    maxSendsPerEmailHour: num(env.AUTH_MAX_SENDS_EMAIL_H, 5, 1),
    maxSendsPerIpHour: num(env.AUTH_MAX_SENDS_IP_H, 20, 1),
    maxAttemptsPerCode: num(env.AUTH_MAX_ATTEMPTS_CODE, 5, 1, 20),
    maxFailsPerEmailHour: num(env.AUTH_MAX_FAILS_EMAIL_H, 10, 1),
    // higher per-email ceiling across all IPs: invalidates the active code (forces resend) without locking the address
    maxFailsPerEmailInvalidate: num(env.AUTH_MAX_FAILS_EMAIL_INVALIDATE_H, 25, 1),
    maxFailsPerIpHour: num(env.AUTH_MAX_FAILS_IP_H, 30, 1),
    sessionMs: num(env.SESSION_DAYS, 30, 1, 365) * 86400000,
    devEcho: bool(env.AUTH_DEV_ECHO),
    retentionDays: num(env.CHAT_RETENTION_DAYS, 30, 1, 3650),
    rateBurst: num(env.CHAT_RATE_BURST, 5, 1, 50),
    ratePerS: num(env.CHAT_RATE_PER_S, 0.5, 0.01, 20),
    dupWindowMs: num(env.CHAT_DUP_WINDOW_S, 30, 0, 3600) * 1000,
    floodMuteAfter: num(env.CHAT_FLOOD_MUTE_AFTER, 10, 2), // rate refusals in one minute before an automatic mute
    floodMuteMs: num(env.CHAT_FLOOD_MUTE_MIN, 10, 1) * 60000,
    historyLen: num(env.CHAT_HISTORY, 50, 0, 200),
    pollMs: num(env.CHAT_SETTINGS_POLL_MS, 2000, 200, 60000),
    listFile: env.CHAT_WORDLIST || undefined,
    maxBlocks: 500,
    reportsPerHour: num(env.CHAT_REPORTS_PER_HOUR, 10, 1),
    // "UNR verified" badge on UNR accounts (server/chat/verified.js)
    verifiedBadge: bool(env.VERIFIED_BADGE),
    // student/visitor gate: under OPEN_SIGNUP=1 any signed-in player may study; otherwise UNR accounts only (hub.auth.canStudy)
    studentGate: bool(env.STUDENT_GATE),
    // open sign-up (any non-disposable e-mail): OFF by default until terms & privacy updates are approved
    openSignup: bool(env.OPEN_SIGNUP),
    // compact sign-up consent presentation: OFF by default until the owner has read the summary wording
    signupCompact: bool(env.SIGNUP_COMPACT),
    // new non-UNR accounts wait this many minutes before sending PMs (public chat works immediately; 0 disables)
    pmNewAccountMs: num(env.CHAT_PM_NEW_ACCOUNT_MIN, 30, 0, 1440) * 60000,
  };
}
