// Server configuration: environment variables only (docs/PROTOCOL.md "Transport").
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import path from 'node:path';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Hosts the server may bind to without ALLOW_PUBLIC_BIND=1 (loopback by default; add more via EXTRA_SAFE_HOSTS).
export const SAFE_HOSTS = ['127.0.0.1', '::1', 'localhost'];
export const RESERVED_PORTS = [8477]; // reserved preview port: never bind it
export const MIN_PORT = 8501;

const CANONICAL_WILDCARDS = new Set(['0.0.0.0', '::', '::ffff:0:0', '*']);

export function canonicalHost(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s === '*') return '*';
  const bare = s.replace(/^\[|\]$/g, '').split('%')[0];
  try {
    const h = new URL(`http://${net.isIPv6(bare) ? `[${bare}]` : bare}`).hostname;
    return h.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return bare.toLowerCase();
  }
}

export function isWildcardHost(raw) {
  const c = canonicalHost(raw);
  return !c || CANONICAL_WILDCARDS.has(c);
}

const DEFAULT_ORIGINS = 'http://127.0.0.1:5173,http://127.0.0.1:4173';

export function bool(v, dflt = false) {
  if (v === undefined || v === null || v === '') return dflt;
  return ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase());
}

// PLAY_FIRST=1 (docs/designs/play-first.md, default off): a visitor may finish the first chapter's quests and be paid
// for them. It needs STUDENT_GATE=1: without the gate nobody is a visitor, so the switch is off and nothing changes.
export function isPlayFirstOn(env = process.env) {
  return bool(env?.PLAY_FIRST) && bool(env?.STUDENT_GATE);
}

function int(v, dflt, min, max) {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`config: expected an integer in [${min}, ${max}], got "${v}"`);
  return n;
}

export function loadConfig(env = process.env) {
  const dataDir = path.resolve(REPO_ROOT, env.DATA_DIR || 'server/data');
  const cfg = {
    host: (env.HOST || '127.0.0.1').trim(),
    port: int(env.PORT, 8510, 0, 65535),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean),
    maxConnections: int(env.MAX_CONNECTIONS, 400, 1, 20000),
    // per address: high, because a lecture hall or a dormitory often shares one NAT address (server/README.md)
    maxPerIp: int(env.MAX_PER_IP, 120, 1, 20000),
    maxPerV6Prefix: int(env.MAX_PER_V6_PREFIX, 250, 1, 20000), // IPv6 counts per /64 (a campus Wi-Fi VLAN can be one /64)
    connectRate: int(env.CONNECT_RATE, 5, 1, 10000),    // WebSocket upgrade attempts per address per second (refill)
    connectBurst: int(env.CONNECT_BURST, 150, 1, 100000), // ... and the burst one address may use at once
    chatEnabled: bool(env.CHAT_ENABLED),
    pmEnabled: bool(env.PM_ENABLED),
    onboardEnabled: bool(env.ONBOARD_ENABLED),
    dataDir,
    adminToken: env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : null,
    allowPublicBind: bool(env.ALLOW_PUBLIC_BIND),
    // Fall back to process.env.EXTRA_SAFE_HOSTS when a caller passes a literal env object that omits it.
    extraSafeHosts: ((Object.hasOwn(env, 'EXTRA_SAFE_HOSTS') ? env.EXTRA_SAFE_HOSTS : process.env.EXTRA_SAFE_HOSTS) || '')
      .split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: bool(env.TRUST_PROXY),       // believe X-Real-IP / X-Forwarded-For, and only from a loopback peer (our own nginx)
    statsEnabled: bool(env.STATS_ENABLED),   // GET /stats (tick timings, counters) for the load test
    quiet: bool(env.QUIET),                  // only warnings/errors in the log (load test)
    playFirst: isPlayFirstOn(env),           // PLAY_FIRST=1 with STUDENT_GATE=1 (docs/designs/play-first.md)
  };
  // what server/chat receives: the raw environment with DATA_DIR resolved
  cfg.env = { ...env, DATA_DIR: dataDir };
  return cfg;
}

// Throws unless host/port are inside the allowed bind limits.
export function checkBind(host, port, allowPublic = false, extraSafeHosts = []) {
  const canon = canonicalHost(host);
  const extras = (extraSafeHosts || []).map((s) => String(s).trim()).filter((s) => s && !isWildcardHost(s));
  const allowedDisplay = [...SAFE_HOSTS, ...extras];
  const allowedCanon = new Set(allowedDisplay.map(canonicalHost));
  if (!allowPublic && (isWildcardHost(host) || !allowedCanon.has(canon))) {
    throw new Error(`refusing to bind to ${host}: allowed are ${allowedDisplay.join(', ')} (set EXTRA_SAFE_HOSTS or ALLOW_PUBLIC_BIND=1 to override)`);
  }
  if (RESERVED_PORTS.includes(port)) throw new Error(`refusing port ${port}: reserved`);
  if (port !== 0 && port < MIN_PORT) throw new Error(`refusing port ${port}: use a port above 8500`);
}
