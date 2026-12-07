// Address handling shared by the hub and the HTTP upgrade path (launch review, Grok: one canonical form everywhere).
import { isIP, isIPv4, isIPv6 } from 'node:net';

// Canonical text form: trimmed, lowercase, no zone id, IPv4-mapped IPv6 (dotted `::ffff:1.2.3.4` or hex `::ffff:102:304`)
// as plain IPv4. Anything that is not an IP address becomes 'unknown'.
export function canonIp(ip) {
  if (typeof ip !== 'string') return 'unknown';
  let s = ip.trim().toLowerCase();
  const pct = s.indexOf('%'); if (pct > 0) s = s.slice(0, pct);
  if (!isIP(s)) return 'unknown';
  if (isIPv6(s)) {
    const full = expand6(s);
    // ::ffff:0:0/96 (IPv4-mapped)
    if (full.slice(0, 5).every((g) => g === '0000') && full[5] === 'ffff') {
      const hi = parseInt(full[6], 16), lo = parseInt(full[7], 16);
      return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    }
  }
  return s;
}

// eight 4-digit groups (an embedded dotted IPv4 tail is converted to two groups)
function expand6(s) {
  let tail4 = null;
  const m = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m && isIPv4(m[1])) { tail4 = m[1].split('.').map(Number); s = s.slice(0, -m[1].length) + '0:0'; }
  const [head, tail = ''] = s.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const g = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  const out = g.map((x) => x.padStart(4, '0'));
  if (tail4) { out[6] = ((tail4[0] << 8) | tail4[1]).toString(16).padStart(4, '0'); out[7] = ((tail4[2] << 8) | tail4[3]).toString(16).padStart(4, '0'); }
  return out;
}

export function isLoopback(ip) {
  const s = canonIp(ip);
  if (isIPv4(s)) return s.startsWith('127.');
  return isIPv6(s) && expand6(s).join(':') === '0000:0000:0000:0000:0000:0000:0000:0001';
}

// loopback, unspecified or link-local: never a believable visitor address in a forwarded header
export function isSpecialIp(ip) {
  const s = canonIp(ip);
  if (s === 'unknown') return true;
  if (isLoopback(s)) return true;
  if (isIPv4(s)) return s === '0.0.0.0' || s.startsWith('169.254.');
  const g = expand6(s);
  return g.every((x) => x === '0000') || /^fe[89ab]/.test(g[0]);
}

// Key for the per-address cap and the upgrade-attempt bucket: IPv4 as is, IPv6 folded to its /64 (a host can pick any
// interface id inside its /64, so per-address limits on raw IPv6 would not limit anything). Same fold as bans
// (server/chat/store.js normalizeIp).
export function capKey(ip) {
  const s = canonIp(ip);
  if (!isIPv6(s)) return s;
  return expand6(s).slice(0, 4).join(':') + '::/64';
}
export const isV6Key = (key) => key.endsWith('::/64');
