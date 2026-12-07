// Finalist review: one human-readable report per account from the pickup log (server/admin/cli.js hunt-report).
// Flags are prompts for a person to look closer, never verdicts.
import { renoStamp, renoHour } from './time.js';

export const LIMITS = {
  controllerTopMs: 17,     // fastest the controller goes (downhill coast); accepted positions above this over >= 1 s are flagged
  sustainedMs: 13.5,       // bike sprint: a mean above this between two pickups is flagged
  afterJumpMs: 30000,      // a pickup this soon after a teleport or a (re)connect
  ipHashes: 3,             // distinct IP hashes across the account's pickups
  sessionHours: 6,         // one connection collecting for longer than this
  nightFrom: 1, nightTo: 5, // Reno hours counted as night
  gapMs: 13.5,             // straight distance between two pickups faster than this with no jump between them
  bldgM: 4,                // accepted travel inside building footprints (sampled every metre) before a pickup
  overModeMs: 5000,        // time in >= 1 s windows faster than the reported mode allows (path.js MODE_TOP x MODE_SLACK)
  airMs: 1600,             // time more than AIR_M (2.5 m) above the surface before a pickup (hopping down the whole stand at a run: 1.4 s, vertical.test.js)
  aboveM: 4,               // any accepted state this high above the surface (a running jump down the stand peaks at ~2.7 m)
  sessionGapMs: 600000,    // intervals between pickups are judged per session: a gap longer than this starts a new one
  hopSumM: 25,             // reconnects that together started this far (3D) from where the account was (path.js RECONNECT_HOP_M)
};

// Severity, for the reader's order (fix/hunt-flags): 3 = something no honest client produces (positions inside a solid,
// a speed or a straight-line gap the controller cannot make); 2 = a path the checks could not explain (jump-arc
// physics, air time, long steps, reconnect hops: honest play with bad timing can show these); 1 = context.
export const SEVERITY = {
  'inside-solid': 3, underground: 3, speed: 3, 'impossible-gap': 3,
  'unsupported-rise': 2, 'fast-fall': 2, airborne: 2, 'through-building': 2, leap: 2, 'teleport-gap': 2, 'path-shorter-than-gap': 2,
  'reconnect-hop': 2, 'over-mode-speed': 2, 'fast-mean': 2, 'unverified-detour': 2,
};
const sev = (k) => SEVERITY[k.toLowerCase()] || 1;
/** flag names most severe first (stable within a level) */
export const bySeverity = (names) => [...names].sort((a, b) => sev(b) - sev(a));
const PT = { 1: 'teleport', 2: 'spawn', 3: 'pickup', 4: 'handoff', 5: 'air landing', 6: 'refused check', 7: 'flagged check' };
// the stored polyline (path.js poly: [ms since start, x, y, z, kind]) as a line a person can read: at most n points,
// every marked point (a jump or a flagged check) kept first
export function pathText(p, n = 16) {
  const poly = p.poly || [];
  if (!poly.length) return '-';
  let keep = poly;
  if (poly.length > n) {
    const marked = poly.map((q, i) => (i > 0 && i < poly.length - 1 && q[4] ? i : -1)).filter((i) => i >= 0);
    const idx = [0, poly.length - 1, ...marked].slice(0, n);
    for (let k = 1; idx.length < n && k < n; k++) idx.push(Math.round((k * (poly.length - 1)) / n));
    keep = [...new Set(idx)].sort((a, b) => a - b).map((i) => poly[i]);
  }
  return keep.map((q) => `${(q[0] / 1000).toFixed(1)}s (${q[1]}, ${q[2]}, ${q[3]})${q[4] && q[4] !== 3 ? ` [${PT[q[4]] || q[4]}]` : ''}`).join(' -> ') + (poly.length > keep.length ? `  (${keep.length} of ${poly.length} stored points)` : '');
}

const fmtMs = (ms) => (ms == null ? '-' : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : ms < 3600000 ? `${(ms / 60000).toFixed(1)}m` : `${(ms / 3600000).toFixed(2)}h`);

/** -> {lines:[...], flags:{name: count}} for one account holder row. elig: huntEligibility() of that row (shown; an
 * ineligible account is reported in full but marked INELIGIBLE and never carries a rank) */
export function accountReport(store, holder, { season = null, rank = null, elig = null, out = [] } = {}) {
  const rows = store.db.prepare('SELECT * FROM pickups WHERE holder = ? ORDER BY ts, id').all(holder.id);
  const flags = {};
  const flag = (k, n = 1) => { flags[k] = (flags[k] || 0) + n; };
  const L = (s) => out.push(s);
  const ips = new Set(rows.map((r) => r.ip_hash).filter(Boolean));
  const sessions = new Set(rows.map((r) => r.session).filter(Boolean));
  const sc = season ? store.q.score.get(season.id, holder.id) : null;
  L(`=== account ${holder.pid}  "${holder.name || '?'}"  created ${renoStamp(Number(holder.created))} Reno, last seen ${renoStamp(Number(holder.last_seen))}${holder.excluded ? `  EXCLUDED (${holder.excluded})` : ''}`);
  if (elig && !elig.ok) L(`    INELIGIBLE: ${elig.why} (not in the standing, never a finalist)`);
  L(`    bag points ${holder.points}; ${season ? `season ${season.id}: ${sc ? sc.points : 0} points, ${sc ? sc.sets : 0} sets${sc?.complete_at ? `, completed ${renoStamp(Number(sc.complete_at))}` : ''}${rank ? `, rank ${rank}` : elig?.ok && season.rule === 'first' && sc && !sc.complete_at ? ', unranked (not complete)' : ''}` : 'no season given'}`);
  L(`    pickups ${rows.length} (signed in ${rows.filter((r) => r.signed_in).length}, scored ${rows.filter((r) => r.scored).length}, merged from guest bags ${rows.filter((r) => r.merged_from != null).length}); IP hashes ${ips.size}; sessions ${sessions.size}`);
  if (ips.size >= LIMITS.ipHashes) flag('many-ip-hashes');

  // per connection: how long it collected, night pickups
  const byConn = new Map();
  for (const r of rows) { const a = byConn.get(r.conn) || []; a.push(r); byConn.set(r.conn, a); }
  for (const [conn, a] of byConn) {
    const span = Number(a[a.length - 1].ts) - Number(a[0].ts);
    if (span > LIMITS.sessionHours * 3600000) { flag('long-session'); L(`    ! connection ${conn} collected for ${fmtMs(span)} (${a.length} pickups)`); }
  }
  const night = rows.filter((r) => { const h = renoHour(Number(r.ts)); return h >= LIMITS.nightFrom && h < LIMITS.nightTo; });
  if (night.length) flag('night', night.length);

  // intervals between pickups, per play session (split at gaps over sessionGapMs, so a night's sleep does not hide a
  // metronome): very regular timing is a hint of a script
  const sessionsIv = [];
  let cur = [];
  for (let i = 1; i < rows.length; i++) {
    const d = Number(rows[i].ts) - Number(rows[i - 1].ts);
    if (d > LIMITS.sessionGapMs) { if (cur.length) sessionsIv.push(cur); cur = []; } else cur.push(d);
  }
  if (cur.length) sessionsIv.push(cur);
  for (const [si, iv] of sessionsIv.entries()) {
    if (iv.length < 5) continue;
    const m = iv.reduce((x, y) => x + y, 0) / iv.length;
    const sd = Math.sqrt(iv.reduce((x, y) => x + (y - m) ** 2, 0) / iv.length);
    L(`    session ${si + 1} intervals (${iv.length}): mean ${fmtMs(m)}, sd ${fmtMs(sd)} (cv ${(sd / (m || 1)).toFixed(2)}; a small cv over many pickups looks scripted)`);
    if (iv.length >= 20 && sd / (m || 1) < 0.15) flag('regular-timing');
  }

  L('    time (Reno)          spot          kind        pts  scored  path: walked  time     max m/s mean m/s  tp spawn since-jump  straight-from-prev  conn          ip-hash   flags');
  let prev = null;
  for (const r of rows) {
    let p = {};
    try { p = JSON.parse(r.path); } catch { /* old row */ }
    const f = [];
    if (p.maxSpeed > LIMITS.controllerTopMs) f.push('SPEED');
    if (p.meanSpeed > LIMITS.sustainedMs && p.ms > 5000) f.push('FAST-MEAN');
    if (p.sinceJumpMs != null && p.sinceJumpMs < LIMITS.afterJumpMs) f.push(p.lastJump === 'spawn' ? 'AFTER-CONNECT' : p.lastJump === 'handoff' ? 'AFTER-HANDOFF' : 'AFTER-TELEPORT');
    if (p.bldgM >= LIMITS.bldgM || p.underM >= LIMITS.bldgM) f.push('THROUGH-BUILDING');
    if (p.overModeMs >= LIMITS.overModeMs) f.push('OVER-MODE-SPEED');
    if (p.leaps > 0) f.push('LEAP');
    // real air time only: a failed path check on the ground is its own flag below, not AIRBORNE (review N4-8; rows
    // stored before HF5 counted those as air jumps)
    if (p.airMs >= LIMITS.airMs || p.airJumps > 0 || p.maxAboveM > LIMITS.aboveM) f.push('AIRBORNE');
    if (p.hops > 0 || p.hopSumM > LIMITS.hopSumM) f.push('RECONNECT-HOP');
    // the path checks (server/hunt/vertical.js): each one failed made the connection start over (finds withdrawn,
    // travel again); a pickup after one is still a prompt to look at the path
    // under the flag policy (index.js verdictAction) a failed check with no season running is only counted (p.checks):
    // the same flags, the reader decides
    const fo = p.fouls || {}, ch = p.checks || {};
    if (ch.air > 0 && !f.includes('AIRBORNE')) f.push('AIRBORNE');
    if (fo.inside > 0 || ch.inside > 0) f.push('INSIDE-SOLID');
    if (fo.under > 0 || ch.under > 0) f.push('UNDERGROUND');
    if (fo.rise > 0 || ch.rise > 0) f.push('UNSUPPORTED-RISE');
    if (fo.fall > 0 || ch.fall > 0) f.push('FAST-FALL');
    // a segment through a solid after a reporting gap whose way round the bounded search could not settle (HF6)
    if (p.unsure > 0) f.push('UNVERIFIED-DETOUR');
    if (prev) {
      const dt = Number(r.ts) - Number(prev.ts);
      const straight = Math.hypot(Number(r.x) - Number(prev.x), Number(r.z) - Number(prev.z));
      // the straight distance from the previous pickup of this account, whatever connection made it: faster than the
      // controller can go is IMPOSSIBLE-GAP unless the path holds a teleport since then (TELEPORT-GAP: look at it). A
      // teleport is a search, or a reconnect that started farther from where the holder was than legal travel covers
      // (server/hunt/index.js counts it as one). A plain (re)connect, a handoff between tabs or a landing excuses
      // nothing, neither here nor for a path shorter than the gap: an honest reconnect resumes where the player was
      // (review N4: a 279 m reconnect hop in 31.5 s showed no flag).
      // A respawn at The Quad after a reload (review R5) is the client's normal behaviour: it excuses the gap like a
      // teleport, with the note below instead of a flag.
      const fast = dt <= 0 ? straight > 5 : straight / (dt / 1000) > LIMITS.gapMs;
      // a respawn excuses the gap when it was the holder's teleport (beyond legal travel); within it, its distance is
      // on the path (rows stored before HF5 have no farRespawns: every respawn there was beyond legal travel)
      const jumped = (p.teleports || 0) > 0 || (p.farRespawns ?? p.respawns ?? 0) > 0;
      if (fast && (p.teleports || 0) > 0) f.push('TELEPORT-GAP');
      else if (fast && !jumped) f.push('IMPOSSIBLE-GAP');
      if (!jumped && p.distM + 5 < straight * 0.9) f.push('PATH-SHORTER-THAN-GAP');
      if (r.ip_hash && prev.ip_hash && r.ip_hash !== prev.ip_hash && dt < 600000) f.push('IP-CHANGE');
    }
    f.splice(0, f.length, ...bySeverity(f));
    for (const x of f) flag(x.toLowerCase());
    const sp = p.sincePrev ? `${p.sincePrev.straightM}m/${fmtMs(p.sincePrev.ms)}` : '-';
    L(`    ${renoStamp(Number(r.ts))}  ${String(r.spot).padEnd(13)} ${String(r.kind).padEnd(11)} ${String(r.points).padStart(3)}  ${r.scored ? 'yes' : r.merged_from != null ? 'guest' : r.signed_in ? 'no ' : 'guest'}     ${String(p.distM ?? '-').padStart(7)}m ${fmtMs(p.ms).padStart(7)} ${String(p.maxSpeed ?? '-').padStart(7)} ${String(p.meanSpeed ?? '-').padStart(8)}  ${String(p.teleports ?? '-').padStart(2)} ${String(p.spawns ?? '-').padStart(5)} ${fmtMs(p.sinceJumpMs).padStart(10)}  ${sp.padEnd(18)}  ${String(r.conn).padEnd(13)} ${String(r.ip_hash || '-').slice(0, 8)}  ${f.join(' ')}`);
    if (p.bldgM >= LIMITS.bldgM || p.underM > 0 || p.overModeMs >= LIMITS.overModeMs || p.leaps > 0 || p.airMs > 0 || p.maxAboveM > LIMITS.aboveM) L(`      (inside building footprints ${p.bldgM} m, under the walkable surface ${p.underM ?? 0} m; over the reported mode's top speed ${fmtMs(p.overModeMs)}, up to x${p.overModeMax ?? '-'}; leaps ${p.leaps ?? '-'} (longest step ${p.maxStepM ?? '-'} m${p.maxStepMs != null ? ` in ${p.maxStepMs} ms` : ''}, highest rise ${p.maxUpM ?? '-'} m in a state, ${p.maxRiseM ?? '-'} m unexplained in 1 s, fastest drop ${p.maxFallM ?? '-'} m); in the air ${fmtMs(p.airMs)}, up to ${p.maxAboveM ?? '-'} m)`);
    // single steps kept raw (path.js): a LEAP is too long for the time it took; a SAMPLING-GAP is a long step the
    // claimed mode covers in its elapsed time (a client that skipped sends), shown for the reviewer, never a flag
    const MODES = ['walk', 'run', 'bike', 'horse'];
    const stepTxt = (k) => (p.steps || []).filter((q) => q[4] === k).map((q) => `${q[1]} m in ${q[2]} ms (${MODES[q[3]] || q[3]})`).join(', ');
    if (p.leaps > 0 && stepTxt('leap')) L(`      (LEAP steps, too long for their elapsed time: ${stepTxt('leap')})`);
    if (p.gaps > 0) L(`      (SAMPLING-GAP x${p.gaps}, not a flag: long steps the claimed mode covers in their elapsed time: ${stepTxt('gap') || '-'})`);
    if (p.hops > 0 || p.hopSumM > LIMITS.hopSumM) L(`      (reconnected ${p.hops} time(s) away from where the account was, up to ${p.hopMaxM} m, ${p.hopSumM ?? '-'} m in all, measured with the height${p.teleports > 0 ? '; farther than legal travel counts as a teleport' : ''})`);
    if (p.respawns > 0) L(`      (note, not a flag: respawned at The Quad after a reload ${p.respawns} time(s), up to ${p.respawnMaxM} m from where the account was; beyond legal travel (${p.farRespawns ?? p.respawns}) the holder's teleport for the cooldown, which excuses the gap from the previous pickup; within it, on the path)`);
    if (p.heldRespawns > 0) L(`      (note, not a flag: ${p.heldRespawns} reload(s) at The Quad held back where the account was, inside its teleport cooldown: no hop, no respawn)`);
    if (p.unsure > 0) L(`      (${p.unsure} segment(s) through a solid after a reporting gap whose way round was not settled within the search budget: not a foul, look at the path)`);
    if (p.tabTps > 0) L(`      (another tab of the account landed ${p.tabTps} teleport(s) since the previous pickup)`);
        if (fo.inside || fo.under || fo.rise || fo.fall) L(`      (path checks failed since the previous pickup, each one a new start: inside a solid ${fo.inside || 0}${p.starved > 0 ? ` (${p.starved} of the segments through a solid after a reporting gap had no way-round search: the server's detour budget was spent, so the straight line stood; look at the path)` : ''}, underground ${fo.under || 0}, rise no jump explains ${fo.rise || 0}, faster than a fall ${fo.fall || 0})`);
    const chN = Object.values(ch).reduce((a, b) => a + b, 0);
    if (chN > 0) L(`      (path checks failed and only flagged, no season running: rise no jump explains ${ch.rise || 0}, faster than a fall ${ch.fall || 0}, too long in the air ${ch.air || 0}, inside a solid with no way-round search ${ch.inside || 0}, underground ${ch.under || 0}; first ones at ${(p.checkAt || []).map((c) => `${c[1]} ${(c[0] / 1000).toFixed(1)}s (${c[2]}, ${c[3]}, ${c[4]})`).join(', ') || '-'})`);
    // every flagged pickup shows its path, so the person reading can decide
    if (f.some((x) => sev(x) >= 2)) L(`      path: ${pathText(p)}`);
    prev = r;
  }
  const names = bySeverity(Object.keys(flags)).map((k) => `${k}=${flags[k]}`);
  L(`    FLAGS${names.length ? ' (most severe first)' : ''}: ${names.length ? names.join(' ') : 'none'}`);
  L('    (not caught by any flag: a scripted client walking at legal speed on walkable ground; a second account behind another address; see docs/SAFETY.md §11.5)');
  return { lines: out, flags };
}

/** the stored polyline of one pickup, for a closer look (cli hunt-report --pickup <id>) */
export function pickupPath(store, id) {
  const r = store.db.prepare('SELECT * FROM pickups WHERE id = ?').get(id);
  if (!r) return null;
  return { ...r, path: JSON.parse(r.path || '{}') };
}
