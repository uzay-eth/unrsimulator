#!/usr/bin/env node
// Moderation tool. Works on the same SQLite file as the running server (DATA_DIR, default server/data).
// The server polls the settings table every CHAT_SETTINGS_POLL_MS (default 2 s): switches and bans take effect
// without a restart. Usage: node server/admin/cli.js help
import { openStore, loadSecret, makeHasher, dataDir, PERMANENT, PID_RE } from '../chat/store.js';
import { safeForTerminal as clean } from '../chat/text.js';
import { chatConfig } from '../chat/config.js';
import { canonIp } from '../core/ip.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openHuntStore, HOLDER_TABLES } from '../hunt/store.js';
import { seasonConfig } from '../hunt/index.js';
import { accountReport, pickupPath } from '../hunt/report.js';
import { huntEligibility, chatBanCheck } from '../hunt/eligibility.js';
import { renoStamp } from '../hunt/time.js';
import { openYearStore } from '../year/store.js';
import { openEconStore } from '../econ/store.js';
import { accountHolderId, holderRefBeyondEcon, liveHolderRef, adjust as econAdjust, econSchema, hasEconTables, marketSection, report as econReport, unrChestReport as econUnrChestReport, setMarketMode, PENDING_MERGES_MSG, NOT_LAUNCHED_MSG } from '../econ/admin.js';
import { openPetStore } from '../pets/store.js';
import { clearPetName, grantPet, hasPetTables, petSchema } from '../pets/admin.js';
import { golemReport, golemSchema, requestSpawn } from '../golem/admin.js';
import { forgetSnowPerkIfPresent, listSnowPerks, setSnowPerk, snowPerkSchema } from '../snow/admin.js';
import { openStatsStore, KEEP_DAYS_DEFAULT } from '../stats/store.js';
import { buildCliPayload, buildFunnelPayload, formatFunnelTable, formatStatsTable } from '../stats/report.js';
import { dayBefore as statsDayBefore, renoParts as statsRenoParts } from '../stats/time.js';

const HELP = `UNR Simulator chat admin (DATA_DIR=${dataDir()})

  status                              switches (env default / override / effective), counts
  chat on|off|default                 turn free-text chat on/off for everyone now ("default" = back to CHAT_ENABLED)
  pm on|off|default                   same for private messages (PM_ENABLED)
  stream on|off|default               ambient players' chat lines (AMBIENT_CHAT, default on)
  reports [--all] [--limit N]         open reports (--all: also resolved)
  show <reportId>                     one report with its context lines
  resolve <reportId> [note]           mark a report handled
  log [--ch campus|near|pm] [--pid P] [--ambient|--real] [--limit N]    recent chat log ([ambient] = simulated player)
  account <pid>                       account record (no e-mail is stored: only its hash)
  mute <pid> <10m|2h|7d|perm> [reason]    no free text from this account until then
  unmute <pid>
  ban <pid> <10m|2h|7d|perm> [reason]     account ban: kicked within 2 s, sign-in refused, sessions deleted
  unban <pid>
  ban-ip <ip | --pid P | --report R> <10m|2h|7d|perm> [reason]   ban the hash of an IP (IPv6: its /64)
  unban-ip <ip | --hash H | --pid P>
  bans                                active mutes and bans
  delete-account <pid> --yes          delete an account (sessions, blocks, its chat lines and messages, the row; signed out
                                      within 2 s) and its hunt record (hunt.sqlite). A mute, ban or hunt exclusion
                                      survives: the row stays as a mark (docs/SAFETY.md §12)
  purge [days]                        delete chat log and reports older than days (default CHAT_RETENTION_DAYS); the hunt
                                      records of deleted accounts go too

econ (DATA_DIR/year.sqlite; works with the server running or stopped):
  econ report [--days N]              Wolf Bucks minted/burned per Reno day (default 14 days), top 10 balances, market trades
                                      between holders that shared an IP hash that day, invariant status
  econ unr-chest report [--json]      UNR Verification Chest rollout counts (verified accounts, got chest, opened, pending)
  econ adjust <pid> silver <+-n> <reason>          add or take Wolf Bucks (ledger kind admin)
  econ adjust <pid> item <kind> <+-qty> <reason>   add or take items of one kind (taken from the bag and Pending)
  econ market readonly|on             market mode the market server reads (econ_meta market_mode)

pets (DATA_DIR/year.sqlite; works with the server running or stopped):
  pets grant <pid> <kind> [level]     grant 1 bound pet seal (ledger kind admin) and set level 1..10
  pets clear-name <pid> <kind>        clear a pet's custom name for moderation

snow golem (DATA_DIR/year.sqlite; never creates the golem tables, the server does on its first start with SNOW_GOLEM=1):
  golem spawn-now [--warn <seconds>] [--force]   ask the running server for a Golem now (it reads the request within
                                      1 s; the request expires after 60 s); --warn: a countdown first (default 0);
                                      --force: abort an event already warning or fighting
  golem report [--days N] [--json]    events by outcome, players, rewards granted, recent events, invariants (default 14 days)

snow (DATA_DIR/year.sqlite; never creates the snow_perks table, the server does on its first start with SNOW_ENABLED=1
and YEAR_ENABLED=1; the running server applies a change within 2 s):
  snow perk <pid> on                  unlimited snowballs for this account (it must be a live account in chat.sqlite)
  snow perk <pid> off                 take the perk back (also for a deleted or unknown account, to clean a stale row)
  snow perk list [--json]             every account holding the perk: pid, name, granted at, granted by

hunt (DATA_DIR/hunt.sqlite; the season from this shell's SEASON_* variables, so load the server's env files, or
--season ID for a season the server has stored; bans from DATA_DIR/chat.sqlite):
  hunt-spots [--season ID]            every find's spot (HUNT_SEED, else the season's stored seed): id, kind, position, place
  hunt-report --pid <pid>             one account's pickups with their paths and review flags (any account; INELIGIBLE marked)
  hunt-report --all-top N             the same for the top N eligible ranked accounts of the season standing (season required)
  hunt-report --pickup <id>           one pickup with its stored path polyline
  hunt-standing [--limit N]           the season standing exactly as the server computes it (season required)
  hunt-exclude <pid> [reason]         take an account out of the standing (its pickups stay logged)
  hunt-include <pid>                  undo hunt-exclude

stats (DATA_DIR/stats.sqlite; works with the server running or stopped; off unless STATS_ENABLED=1):
  stats [--days N] [--json]           daily aggregate real-player counts in Reno time (default 14 days, max 400)
  stats funnel [--days N] [--device phone|desktop] [--json]
                                      anonymous first-session funnel (FUNNEL_STATS=1): drop-off per milestone, last
                                      milestone before leaving, 3D world load time, load failures (default 14 days)
`;

function parseDuration(s) {
  if (s === 'perm' || s === 'permanent') return PERMANENT;
  const m = /^(\d{1,6})(m|h|d)$/.exec(s || '');
  if (!m) return null;
  return Date.now() + Number(m[1]) * { m: 60000, h: 3600000, d: 86400000 }[m[2]];
}
const fmtTime = (t) => (t == null ? '-' : Number(t) >= PERMANENT ? 'permanent' : new Date(Number(t)).toISOString().replace('.000', ''));
function flag(args, name) { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v ?? ''; }
/** --limit N: a whole number 1..1000; absent -> 50; anything else -> null (usage error). */
function limitArg(args) {
  const v = flag(args, '--limit');
  if (v === null) return 50;
  if (!/^\d{1,4}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 1000 ? n : null;
}
function bool(args, name) { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; }

/**
 * The season a hunt command works on: `--season ID` (the row the server stored on its first start with that season)
 * or the SEASON_* variables of this shell (load the server's env files: deploy/README.md). -> {season} | {error}
 */
// The STORED season definition (written by the server on start) is the only one a finalist query uses: a shell whose
// SEASON_* disagree with it cannot change who ranks (launch re-review, Codex H1). Unknown ids and contradictions are refused.
function huntSeason(H, env, args) {
  const id = flag(args, '--season');
  if (id === '') return { error: '--season needs an id' };
  const envId = String(env.SEASON_ID || '').trim();
  if (id && envId && envId !== id) return { error: `--season ${clean(id)} differs from SEASON_ID=${clean(envId)} in the environment` };
  const want = id || envId;
  if (!want) return { season: null };
  const row = H().seasonGet(want);
  if (!row) return { error: `no stored season ${clean(want)} (the server stores a season on its first start with it)` };
  // every SEASON_* this shell sets, each on its own, must match the stored season (Codex confirm: a lone SEASON_START)
  const bad = [];
  const set = (k) => env[k] !== undefined && String(env[k]).trim() !== '';
  if (set('SEASON_RULE') && (env.SEASON_RULE === 'first' ? 'first' : 'points') !== row.rule) bad.push(`SEASON_RULE=${clean(env.SEASON_RULE)} (stored: ${row.rule})`);
  if (set('SEASON_START') && Date.parse(env.SEASON_START) !== row.start) bad.push('SEASON_START');
  if (set('SEASON_END') && Date.parse(env.SEASON_END) !== row.end) bad.push('SEASON_END');
  if (bad.length) return { error: `this shell's ${bad.join(', ')} contradict the stored season ${clean(row.id)}; unset them or load the server's env files` };
  return { season: row };
}
const NEED_SEASON = 'finalist selection needs an explicit season: run with the server\'s env files (SEASON_ID, SEASON_START, SEASON_END) or pass --season ID';

export async function runHunt(cmd, args, { env = process.env, out = console.log, huntStore, chatStore } = {}) {
  const fail = (m) => { out(`error: ${m}`); return 2; };
  // opened only when a command needs it (hunt-spots without a season never touches DATA_DIR)
  let hs = huntStore || null;
  const H = () => (hs ||= openHuntStore({ env }));
  let cs = chatStore || null;
  // bans live in the chat store of the same DATA_DIR; ranks are produced only through store.standing() with this check
  const isBanned = () => { if (!cs) cs = openStore({ env }); return chatBanCheck(cs); };
  // for hunt-include: the chat store if there is one (injected, or chat.sqlite exists; never created here, and never
  // the default DATA_DIR's when only a hunt store was injected)
  const chatOf = () => cs || (huntStore ? null : existsSync(join(dataDir(env), 'chat.sqlite')) ? (cs = openStore({ env })) : null);
  try {
    const sz = huntSeason(H, env, args);
    if (sz.error) return fail(sz.error);
    const season = sz.season;
    switch (cmd) {
      case 'hunt-spots': {
        const { buildSpots, DEFAULT_SEED } = await import('../hunt/spots.js');
        // the same seed the server uses: HUNT_SEED, else the season's stored private seed, else the free-hunt default
        const seed = env.HUNT_SEED || (season ? (H().seasonGet(season.id)?.seed || H().seasonPut(season).seed) : DEFAULT_SEED);
        const T = buildSpots({ seed });
        out(`seed: ${env.HUNT_SEED ? 'HUNT_SEED' : season ? `season ${season.id} (stored in hunt.sqlite)` : 'default (no season)'}  ${T.spots.length} spots: ${Object.entries(T.counts).map(([k, n]) => `${k}=${n}`).join(' ')}`);
        out('id             kind         tier    set     piece        x        y        z  nearest named place (m)');
        for (const s of T.spots) out(`${s.id.padEnd(14)} ${s.kind.padEnd(12)} ${s.tier.padEnd(7)} ${(s.set || '-').padEnd(7)} ${String(s.piece ?? '-').padStart(5)} ${s.x.toFixed(1).padStart(8)} ${s.y.toFixed(1).padStart(8)} ${s.z.toFixed(1).padStart(8)}  ${clean(s.place)} (${Math.round(s.placeDist)})`);
        return 0;
      }
      case 'hunt-report': {
        const pid = flag(args, '--pid'), top = flag(args, '--all-top'), pick = flag(args, '--pickup');
        if (pick) {
          const r = pickupPath(H(), Number(pick));
          if (!r) return fail('no such pickup');
          out(JSON.stringify(r, null, 1));
          return 0;
        }
        let list = [];
        if (pid) {
          // any account's history, eligible or not (investigation); the rank only from the shared standing
          if (!PID_RE.test(pid)) return fail('hunt-report --pid <pid>');
          const h = H().q.byPid.get(pid);
          if (!h) return fail('no hunt record for that account');
          const ban = isBanned();
          const rank = season ? H().standing(season.id, season.rule, { limit: 1e6, isBanned: ban }).all.find((r) => r.pid === pid)?.rank ?? null : null;
          list = [[h, rank, huntEligibility(h, ban)]];
        } else if (top) {
          const n = Number(top);
          if (!Number.isInteger(n) || n < 1 || n > 1000) return fail('--all-top N (1..1000)');
          if (!season) return fail(NEED_SEASON);
          const ban = isBanned();
          // finalists are ranked accounts only (an unfinished account under the first rule has no rank; Codex re-review)
          list = H().standing(season.id, season.rule, { limit: 1e6, isBanned: ban }).all.filter((r) => r.rank != null).slice(0, n).map((r) => { const h = H().q.byPid.get(r.pid); return [h, r.rank, huntEligibility(h, ban)]; });
          out(`season ${season.id} (${season.rule}): top ${n} eligible ranked accounts${season.rule === 'first' ? ' (only accounts that completed everything are ranked and listed here; see hunt-standing for the rest)' : ''}`);
        } else return fail('hunt-report --pid <pid> | --all-top N | --pickup <id>  [--season ID]');
        if (!list.length) out('no accounts');
        for (const [h, rank, elig] of list) { const { lines } = accountReport(H(), h, { season, rank, elig }); lines.forEach((l) => out(clean(l))); out(''); }
        return 0;
      }
      case 'hunt-standing': {
        if (!season) return fail(NEED_SEASON);
        const limit = limitArg(args); if (limit === null) return fail('--limit must be a whole number from 1 to 1000');
        out(`season ${season.id} (${season.rule}) ${renoStamp(season.start)} .. ${renoStamp(season.end)} Reno`);
        const rows = H().standing(season.id, season.rule, { limit, isBanned: isBanned() }).top;
        if (!rows.length) out('nobody yet');
        for (const r of rows) out(`${r.rank == null ? '  -' : String(r.rank).padStart(3)}. ${clean(r.name).padEnd(24)} ${r.pid} ${String(r.points).padStart(5)} pts  ${r.sets} sets  at ${renoStamp(r.at)}${r.complete ? `  complete ${renoStamp(r.complete)}` : season.rule === 'first' ? '  (not complete: unranked)' : ''}`);
        return 0;
      }
      case 'hunt-exclude': case 'hunt-include': {
        const pid = args.shift();
        if (!PID_RE.test(pid || '')) return fail(`${cmd} <pid>`);
        const reason = cmd === 'hunt-exclude' ? (args.join(' ') || 'excluded') : null;
        const r = H().db.prepare("UPDATE holders SET excluded = ? WHERE kind = 'account' AND pid = ?").run(reason, pid);
        if (!Number(r.changes)) return fail('no hunt record for that account');
        // a deleted account kept as a mark for this exclusion: the mark retires on the next purge (docs/SAFETY.md §12)
        if (cmd === 'hunt-include') { const c = chatOf(); if (c && c.releaseMark(pid)) out(`${pid} is a deleted account: its mark and this record go on the next purge`); }
        out(`${pid} ${cmd === 'hunt-exclude' ? 'excluded from' : 'back in'} the standing (the running server sees it within 2 s)`);
        return 0;
      }
      default: return fail(`unknown command ${clean(cmd)}`);
    }
  } finally {
    if (hs && !huntStore) hs.close();
    if (cs && !chatStore) cs.close?.();
  }
}

export function runStats(argv, { env = process.env, out = console.log, statsStore, nowMs } = {}) {
  const args = [...argv];
  const fail = (m) => { out(`error: ${m}`); return 2; };
  if (args[0] === 'funnel') return runStatsFunnel(args.slice(1), { env, out, statsStore, nowMs });
  const asJson = bool(args, '--json');
  const rawDays = flag(args, '--days');
  let days = 14;
  if (rawDays !== null) {
    if (!/^\d{1,4}$/.test(rawDays)) return fail(`--days must be a whole number from 1 to ${KEEP_DAYS_DEFAULT}`);
    days = Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > KEEP_DAYS_DEFAULT) {
      return fail(`--days must be a whole number from 1 to ${KEEP_DAYS_DEFAULT}`);
    }
  }
  if (args.length) return fail(`unexpected argument: ${clean(args[0])}`);
  let store = null;
  try {
    store = statsStore || openStatsStore({ env, readOnly: true });
    const rows = store ? store.listRecent(days) : [];
    if (asJson) out(JSON.stringify(buildCliPayload({ rows, daysRequested: days }), null, 2));
    else out(formatStatsTable({ rows, daysRequested: days }));
    return 0;
  } catch (e) {
    return fail(`could not read stats database: ${clean(String(e?.message || e))}`);
  } finally {
    if (store && !statsStore) store.close();
  }
}

/** `stats funnel [--days N] [--device phone|desktop] [--json]`: never creates or changes the database. */
export function runStatsFunnel(argv, { env = process.env, out = console.log, statsStore, nowMs } = {}) {
  const args = [...argv];
  const fail = (m) => { out(`error: ${m}`); return 2; };
  const asJson = bool(args, '--json');
  const rawDays = flag(args, '--days');
  let days = 14;
  if (rawDays !== null) {
    if (!/^\d{1,4}$/.test(rawDays)) return fail(`--days must be a whole number from 1 to ${KEEP_DAYS_DEFAULT}`);
    days = Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > KEEP_DAYS_DEFAULT) return fail(`--days must be a whole number from 1 to ${KEEP_DAYS_DEFAULT}`);
  }
  const device = flag(args, '--device');
  if (device !== null && device !== 'phone' && device !== 'desktop') return fail('--device must be phone or desktop');
  if (args.length) return fail(`unexpected argument: ${clean(args[0])}`);
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  const today = statsRenoParts(t).day;
  const minDay = statsDayBefore(today, days - 1);
  let store = null;
  try {
    store = statsStore || openStatsStore({ env, readOnly: true });
    const win = store ? store.readFunnelWindow({ minDay, device }) : null;
    const payload = buildFunnelPayload({ window: win, daysRequested: days, device, nowMs: t });
    if (asJson) out(JSON.stringify(payload, null, 2));
    else out(formatFunnelTable(payload));
    return 0;
  } catch (e) {
    return fail(`could not read stats database: ${clean(String(e?.message || e))}`);
  } finally {
    if (store && !statsStore) store.close();
  }
}

export function run(argv, { env = process.env, out = console.log, store: injected, huntStore, yearStore, statsStore, nowMs } = {}) {
  const args = [...argv];
  const cmd = args.shift();
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { out(HELP); return 0; }
  if (cmd === 'stats') return runStats(args, { env, out, statsStore, nowMs });
  if (cmd.startsWith('hunt-')) return runHunt(cmd, args, { env, out, huntStore, chatStore: injected });
  const store = injected || openStore({ env });
  const actor = env.USER || 'admin';
  // the hunt record of the same DATA_DIR (delete-account, purge): the injected one; none when only a chat store was
  // injected; else hunt.sqlite if it exists (never created here)
  let hs = huntStore || null, ownHunt = false;
  const hunt = () => {
    if (!hs && !injected && existsSync(join(dataDir(env), 'hunt.sqlite'))) { hs = openHuntStore({ env }); ownHunt = true; }
    return hs;
  };
  // year.sqlite of the same DATA_DIR, for the econ commands only: the injected one; none when only a chat store was
  // injected; else year.sqlite if it exists (never created here).
  let ys = yearStore || null, ownYear = false, es = null;
  const year = () => {
    if (!ys && !injected && existsSync(join(dataDir(env), 'year.sqlite'))) { ys = openYearStore({ env }); ownYear = true; }
    return ys;
  };
  const econ = () => {
    const Y = year();
    if (!Y || !hasEconTables(Y.db)) return null;
    // Never launches (round 23, J1): ECON launches at the server's first attach that completes. Round 25 (Codex r24
    // non-gating): a YEAR store that already carries transaction hooks (an attached ECON in this process) is used as it
    // is: the CLI's store registers no hooks there (nor clears any) and finishes its own transactions itself.
    if (!es) es = openEconStore({ yearStore: Y, launch: false, txHooks: !(typeof Y.hasTxHooks === 'function' && Y.hasTxHooks()) });
    return es;
  };
  const fail = (m) => { out(`error: ${m}`); return 2; };
  const needPid = (p) => (PID_RE.test(p || '') ? p : null);
  try {
    switch (cmd) {
      case 'status': {
        const cfg = chatConfig(env);
        const ov = (k) => store.getSetting(k);
        const eff = (o, d) => (o === '1' ? true : o === '0' ? false : d);
        out(`chat: env=${cfg.chatEnabled ? 'on' : 'off'} override=${ov('chat_override') ?? '-'} effective=${eff(ov('chat_override'), cfg.chatEnabled) ? 'ON' : 'off'}`);
        out(`pm:   env=${cfg.pmEnabled ? 'on' : 'off'} override=${ov('pm_override') ?? '-'} effective=${eff(ov('pm_override'), cfg.pmEnabled) ? 'ON' : 'off'}`);
        out(`stream: env=${cfg.streamEnabled ? 'on' : 'off'} override=${ov('stream_override') ?? '-'} effective=${eff(ov('stream_override'), cfg.streamEnabled) ? 'ON' : 'off'} (only while ambient players run)`);
        out('(env values above are this shell\'s; the server uses its own environment for the default)');
        const c = (sql) => Number(store.db.prepare(sql).get().n);
        out(`accounts=${c('SELECT COUNT(*) n FROM accounts')} messages=${c('SELECT COUNT(*) n FROM messages WHERE ambient = 0')} ambient_lines=${c('SELECT COUNT(*) n FROM messages WHERE ambient = 1')} open_reports=${c("SELECT COUNT(*) n FROM reports WHERE status='open'")} active_sanctions=${Number(store.db.prepare('SELECT COUNT(*) n FROM sanctions WHERE lifted IS NULL AND until > ?').get(Date.now()).n)}`);
        return 0;
      }
      case 'chat': case 'pm': case 'stream': {
        const v = args[0];
        const key = `${cmd}_override`;
        if (v === 'on') store.setSetting(key, '1');
        else if (v === 'off') store.setSetting(key, '0');
        else if (v === 'default') store.setSetting(key, null);
        else return fail(`${cmd} on|off|default`);
        store.audit(actor, `${cmd}_${v}`);
        out(`${cmd} ${v}: the running server applies it within ${chatConfig(env).pollMs / 1000} s`);
        return 0;
      }
      case 'reports': {
        const all = bool(args, '--all');
        const limit = limitArg(args); if (limit === null) return fail('--limit must be a whole number from 1 to 1000');
        const rows = store.db.prepare(`SELECT id, ts, reason, status, reporter_pid, target_pid, target_name, msg_id, note, ambient FROM reports ${all ? '' : "WHERE status = 'open'"} ORDER BY id DESC LIMIT ?`).all(limit);
        if (!rows.length) out('no reports');
        for (const r of rows) out(`#${r.id} ${fmtTime(r.ts)} [${r.status}]${r.ambient ? ' [ambient]' : ''} ${r.reason} target=${r.target_pid ?? '-'} (${clean(r.target_name ?? '?')}) by=${r.reporter_pid ?? 'guest'}${r.msg_id ? ` msg=${r.msg_id}` : ''}${r.note ? ` note="${clean(r.note)}"` : ''}`);
        return 0;
      }
      case 'show': {
        const r = store.db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(args[0]));
        if (!r) return fail('no such report');
        out(`report #${r.id} ${fmtTime(r.ts)} [${r.status}] reason=${r.reason}${r.note ? ` note="${clean(r.note)}"` : ''}`);
        if (r.ambient) out('target is an ambient (server-simulated) player: nothing to sanction; check the line against the corpus (server/ambient/corpus)');
        out(`target pid=${r.target_pid ?? '-'} name=${clean(r.target_name ?? '?')} ipHash=${r.target_ip_hash ?? '-'} msg=${r.msg_id ?? '-'}`);
        out(`reporter pid=${r.reporter_pid ?? 'guest'} ipHash=${r.reporter_ip_hash ?? '-'}`);
        const ctx = JSON.parse(r.context || '{}');
        const line = (l) => `  ${l.id === r.msg_id ? '>>' : '  '} #${l.id} ${fmtTime(l.ts)} ${l.ch}${l.to ? `->${l.to}` : ''} ${clean(l.name)} (${l.from}): ${clean(l.text)}`;
        if (ctx.around?.length) { out('conversation up to the reported message:'); ctx.around.forEach((l) => out(line(l))); }
        out(`last ${ctx.seen?.length || 0} lines the reporter saw:`);
        (ctx.seen || []).forEach((l) => out(line(l)));
        if (r.resolution) out(`resolution: ${clean(r.resolution)} (${fmtTime(r.resolved_ts)})`);
        return 0;
      }
      case 'resolve': {
        const id = Number(args.shift());
        const res = store.db.prepare("UPDATE reports SET status = 'resolved', resolved_ts = ?, resolution = ? WHERE id = ?").run(Date.now(), args.join(' ') || 'resolved', id);
        if (!Number(res.changes)) return fail('no such report');
        store.audit(actor, 'resolve', { id });
        out(`report #${id} resolved`);
        return 0;
      }
      case 'log': {
        const ch = flag(args, '--ch'); const pid = flag(args, '--pid');
        const onlyAmb = bool(args, '--ambient'); const onlyReal = bool(args, '--real');
        const limit = limitArg(args); if (limit === null) return fail('--limit must be a whole number from 1 to 1000');
        const where = []; const p = [];
        if (ch) { where.push('ch = ?'); p.push(ch); }
        if (pid) { where.push('(from_pid = ? OR to_pid = ?)'); p.push(pid, pid); }
        if (onlyAmb) where.push('ambient = 1'); else if (onlyReal) where.push('ambient = 0');
        const rows = store.db.prepare(`SELECT * FROM messages ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...p, limit).reverse();
        for (const l of rows) out(`#${l.id} ${fmtTime(l.ts)} ${l.ch}${l.to_pid ? `->${l.to_pid}` : ''} ${clean(l.from_name)} (${l.from_pid}): ${clean(l.text)}${l.flags ? ` [${l.flags}]` : ''}`);
        if (!rows.length) out('no messages');
        return 0;
      }
      case 'account': {
        const pid = needPid(args[0]); if (!pid) return fail('account <pid>');
        const a = store.q.accByPid.get(pid);
        if (!a) return fail('no such account');
        out(`pid=${a.pid} name=${clean(a.name)} created=${fmtTime(a.created)} last_seen=${fmtTime(a.last_seen)} pm=${a.pm_pref} self_muted=${!!a.self_muted} last_ip_hash=${a.last_ip_hash ?? '-'} terms=${clean(a.terms_version ?? '-')}${a.deleted ? ` deleted=${fmtTime(a.deleted)} (kept as a mark: sanction active)` : ''}`);
        for (const k of ['mute', 'ban']) { const s = store.activeSanction(k, pid); if (s) out(`${k} until ${fmtTime(s.until)} (${clean(s.reason ?? '')})`); }
        out(`messages=${Number(store.db.prepare('SELECT COUNT(*) n FROM messages WHERE from_pid = ?').get(pid).n)} reports_against=${Number(store.db.prepare('SELECT COUNT(*) n FROM reports WHERE target_pid = ?').get(pid).n)}`);
        return 0;
      }
      case 'mute': case 'ban': {
        const pid = needPid(args.shift()); if (!pid) return fail(`${cmd} <pid> <duration> [reason]`);
        const until = parseDuration(args.shift()); if (!until) return fail('duration: 10m, 2h, 7d or perm');
        if (!store.q.accByPid.get(pid)) out(`warning: no account ${pid} (sanction stored anyway)`);
        store.addSanction(cmd, pid, until, args.join(' ') || null);
        if (cmd === 'ban') store.q.sessDelPid.run(pid);
        store.audit(actor, cmd, { pid, until });
        out(`${cmd} ${pid} until ${fmtTime(until)}`);
        return 0;
      }
      case 'unmute': case 'unban': {
        const kind = cmd === 'unmute' ? 'mute' : 'ban';
        const pid = needPid(args[0]); if (!pid) return fail(`${cmd} <pid>`);
        const n = store.liftSanction(kind, pid);
        store.audit(actor, cmd, { pid });
        out(n ? `${cmd} ${pid}` : `nothing to lift for ${pid}`);
        return 0;
      }
      case 'ban-ip': case 'unban-ip': {
        const byPid = flag(args, '--pid'); const byReport = flag(args, '--report'); const byHash = flag(args, '--hash');
        let hash = null;
        if (byPid) hash = store.q.accByPid.get(byPid)?.last_ip_hash;
        else if (byReport) hash = store.db.prepare('SELECT target_ip_hash h FROM reports WHERE id = ?').get(Number(byReport))?.h;
        else if (byHash) hash = /^[0-9a-f]{32}$/.test(byHash) ? byHash : null;
        else {
          const ip = args.shift();
          if (!ip || canonIp(ip) === 'unknown') return fail(`${cmd} <ip | --pid P | --report R${cmd === 'unban-ip' ? ' | --hash H' : ''}>`);
          hash = makeHasher(loadSecret(env)).ip(ip);
        }
        if (!hash) return fail('no IP hash known for that account/report');
        if (cmd === 'unban-ip') { const n = store.liftSanction('ipban', hash); store.audit(actor, cmd, { hash }); out(n ? `unbanned ${hash}` : `nothing to lift for ${hash}`); return 0; }
        const until = parseDuration(args.shift()); if (!until) return fail('duration: 10m, 2h, 7d or perm');
        store.addSanction('ipban', hash, until, args.join(' ') || null);
        store.audit(actor, cmd, { hash, until });
        out(`ip ban ${hash} until ${fmtTime(until)}`);
        return 0;
      }
      case 'bans': {
        const rows = store.db.prepare('SELECT * FROM sanctions WHERE lifted IS NULL AND until > ? ORDER BY id').all(Date.now());
        if (!rows.length) out('no active mutes or bans');
        for (const r of rows) out(`${r.kind.padEnd(5)} ${r.key} until ${fmtTime(r.until)}${r.reason ? ` (${clean(r.reason)})` : ''}`);
        return 0;
      }
      case 'delete-account': {
        const yes = bool(args, '--yes');
        const pid = needPid(args[0]); if (!pid || !yes) return fail('delete-account <pid> --yes');
        // the owner snow perk goes with the account (never creates snow_perks; a refused schema is left alone)
        const snowForget = (deletedNow) => {
          const Y = year();
          if (!Y) return '';
          try {
            if (!deletedNow && store.accountStatus(pid) === 'live') return '';
            const r = forgetSnowPerkIfPresent(Y, pid);
            if (!r.ok) return `; snow perk: snow_perks not the released schema (${clean(r.found || r.code)}), left alone`;
            return r.removed ? `; snow perk: removed ${r.removed}` : '';
          } catch (err) { return `; snow perk: not removed (${clean(String(err?.code || err?.message || err))}), run snow perk ${pid} off`; }
        };
        const H = hunt();
        // chat first (the authority; a hunt exclusion keeps the row as a mark like a mute), then the hunt record.
        // Snapshot the pre-deletion hunt row under chat.sqlite's write lock (before any concurrent sign-in can revive
        // a mark), so a deletion already acted on and revived by the live server (new AUTOINCREMENT holder id) is
        // never wiped a second time, while a pre-deletion record not yet forgotten is still removed (#267).
        let beforeHunt = null, holdRead = false;
        const res = store.deleteAccount(pid, actor, {
          hold: H ? (p) => { beforeHunt = H.q.byPid.get(p) || null; holdRead = true; return beforeHunt?.excluded != null; } : null,
        });
        let hr = null;
        let wasStrippedHeld = false;
        if (H) {
          if (res && holdRead) {
            wasStrippedHeld = !!beforeHunt && !!res.held && beforeHunt.name == null && Number(beforeHunt.points) === 0 &&
              Number(beforeHunt.last_seen) === Number(beforeHunt.created) && beforeHunt.merged_into == null && beforeHunt.merged_at == null;
            // if there was no pre-deletion hunt row (or only an already-stripped held mark), nothing from before
            // this deletion needs forgetting; avoid any post-commit status read that could race with a revival (#267)
            if (beforeHunt && !wasStrippedHeld) {
              hr = H.forgetAccount(pid, { keepExcluded: !!res.held, maxId: Number(beforeHunt.id) });
            }
          } else {
            const st = store.accountStatus(pid);
            if (st !== 'live') hr = H.forgetAccount(pid, { keepExcluded: st === 'held' });
          }
        }
        const hadHunt = !!hr && (hr.holders > 0 || hr.stripped > 1 || HOLDER_TABLES.some((tb) => hr[tb] > 0));
        const snowText = snowForget(!!res);
        if (!res && !hadHunt) { if (snowText) out(`no chat account ${pid}${snowText}`); return fail('no such account'); }
        if (!res) store.audit(actor, 'hunt_forget', { pid }); // a hunt record left by an earlier deletion
        const huntText = hr ? `hunt: holders=${hr.holders} ${HOLDER_TABLES.map((tb) => `${tb}=${hr[tb]}`).join(' ')}${hr.stripped ? ' (the hunt exclusion holds: only the stripped hunt row with it stays)' : ''}`
          : wasStrippedHeld ? 'hunt: already stripped (the hunt exclusion holds: only the stripped hunt row with it stays)'
          : H ? 'hunt: no record' : 'hunt: no hunt.sqlite here';
        if (!res) { out(`no chat account ${pid}; its leftover hunt record is deleted: ${huntText}${snowText}`); return 0; }
        out(`deleted ${pid}: sessions=${res.sessions} blocks=${res.blocks} messages=${res.messages} reports_filed_unlinked=${res.reportsFiled}${res.kept ? ` (${res.held ? 'a hunt exclusion' : 'a mute or ban'} is active: the row stays as a mark so it holds)` : ''}; ${huntText}${snowText}; the running server signs it out within ${chatConfig(env).pollMs / 1000} s`);
        return 0;
      }
      case 'purge': {
        const days = Number(args[0] || chatConfig(env).retentionDays);
        if (!(days >= 0)) return fail('purge [days]');
        const H = hunt();
        if (H) for (const p of store.heldMarks()) { const h = H.q.byPid.get(p); if (!h || h.excluded == null) store.releaseMark(p); }
        const res = store.purge(days);
        // the hunt records of deleted accounts (also after a crash between the two files): docs/SAFETY.md §12
        if (H) { const r = H.reconcileWithChat(store); res.hunt_accounts = r.forgotten.length; res.hunt_orphans = r.orphans; }
        store.audit(actor, 'purge', { days, ...res });
        out(`purged (older than ${days} d): ${Object.entries(res).map(([k, v]) => `${k}=${v}`).join(' ')}`);
        return 0;
      }
      case 'econ': {
        const sub = args.shift();
        // The ECON change has committed (its ledger row, or econ_meta, is the record): chat.sqlite's audit line comes
        // after, and a failure there never makes the command look failed, so it is never retried (Codex r14 finding 8).
        const econAudit = (what, data) => {
          try { store.audit(actor, what, data); } catch (err) { out(`applied; audit log not written: ${clean(String(err?.code || err?.message || err))}`); }
        };
        // A read that fails (a busy database) is reported, never taken for a refused schema (J3).
        let E;
        try { E = econ(); } catch (err) { return fail(`could not read the ECON tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
        if (!E) {
          if (!year()) return fail('no year.sqlite here');
          let st;
          try { st = econSchema(year().db); } catch (err) { return fail(`could not read the ECON tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
          return fail(st.state === 'refused'
            ? `the ECON tables in year.sqlite are not the released schema (${clean(st.found)}); ECON stays off until an operator drops them (spec 10)`
            : 'no ECON tables in year.sqlite (the server creates them on its first start with ECON_ENABLED=1)');
        }
        const Y = year();
        if (sub === 'report') {
          const d = flag(args, '--days');
          const days = d === null ? 14 : /^\d{1,3}$/.test(d) && Number(d) >= 1 ? Number(d) : null;
          if (days === null) return fail('econ report [--days N] (1..999)');
          const nameRow = store.db.prepare('SELECT name FROM accounts WHERE pid = ?');
          const r = econReport(Y, E, { days, nameOfPid: (pid) => nameRow.get(pid)?.name ?? null, sections: [marketSection] });
          for (const l of r.lines) out(clean(l));
          return 0;
        }
        if (sub === 'unr-chest') {
          const action = args.shift();
          const asJson = bool(args, '--json');
          if (action !== 'report' || args.length) return fail('econ unr-chest report [--json]');
          const r = econUnrChestReport(store, Y, E);
          if (asJson) out(JSON.stringify({ ...r.counts, invariantsClean: r.problems.length === 0, problems: r.problems.length }));
          else for (const l of r.lines) out(clean(l));
          return 0;
        }
        if (sub === 'market') {
          const mode = args[0];
          const m = setMarketMode(Y, mode, E);
          if (!m) return fail('econ market readonly|on');
          if (m.code === 'pending_merges') return fail(PENDING_MERGES_MSG);
          if (m.code === 'not_launched') return fail(NOT_LAUNCHED_MSG);
          out(`econ market ${mode}: stored in econ_meta (the market server reads it)`);
          econAudit('econ_market', { mode });
          return 0;
        }
        if (sub === 'adjust') {
          const usage = 'econ adjust <pid|holder=<id>> silver <+-n> <reason> | econ adjust <pid|holder=<id>> item <kind> <+-qty> <reason>';
          // The target: an account pid, or `holder=<id>` exactly as `econ report` prints it (a guest too; round 20, F7).
          const target = args.shift();
          const byHolder = /^holder=/.test(target || '');
          const pid = byHolder ? null : needPid(target);
          const what = args.shift();
          if ((!pid && !byHolder) || (what !== 'silver' && what !== 'item')) return fail(usage);
          const kind = what === 'item' ? args.shift() : null;
          const nStr = args.shift();
          const reason = args.join(' ').trim();
          if (!/^[+-]?\d{1,9}$/.test(nStr || '') || Number(nStr) === 0 || !reason) return fail(usage);
          // Any SQLite rowid parses (round 21); one above 2^53 - 1 is never an ECON holder (ECON holds ids as numbers).
          if (byHolder && holderRefBeyondEcon(target)) return fail(`${clean(target)} is beyond the holder ids ECON handles (up to ${Number.MAX_SAFE_INTEGER}); nothing written`);
          const holderId = byHolder ? liveHolderRef(Y, target) : accountHolderId(Y, pid);
          if (!holderId) return fail(byHolder ? `no live year holder ${clean(target)}` : `no year record for account ${pid}`);
          const who = pid ?? `holder=${holderId}`;
          const n = Number(nStr);
          let r;
          // The adjust settles the holder first (round 20); a settle that fails throws and writes nothing, and a refusal
          // rolls the settle back with it (round 21).
          try { r = econAdjust(Y, E, holderId, what === 'silver' ? { silver: n } : { kind, qty: n }, `${actor}: ${reason}`); }
          catch (err) { return fail(`adjust refused: the holder's settle failed, nothing written (${clean(String(err?.message || err))}); run it again`); }
          if (r.code === 'pending_merges') return fail(PENDING_MERGES_MSG);
          if (r.code === 'not_launched') return fail(NOT_LAUNCHED_MSG);
          if (!r.ok) return fail(`adjust refused: ${r.code}${r.have != null ? ` (holds ${r.have})` : ''}${r.silver != null ? ` (silver ${r.silver})` : ''}`);
          // Committed: the reads for the summary line never turn it into a failure (it would be retried).
          let line;
          try {
            const st = E.stateOf(holderId);
            line = `adjusted ${who} (holder ${holderId}): ${what === 'silver' ? `silver ${n > 0 ? '+' : ''}${n} -> ${st.silver}` : `${clean(kind)} ${n > 0 ? '+' : ''}${n}`}; invariants ${E.checkInvariants().length ? 'NOT clean (run econ report)' : 'clean'}`;
          } catch (err) {
            line = `adjusted ${who} (holder ${holderId}): applied; the summary could not be read (${clean(String(err?.message || err))}), run econ report`;
          }
          out(line);
          // A `holder=<id>` target has no pid: the audit row leaves the key out (Neon r20 non-gating).
          econAudit('econ_adjust', { ...(pid ? { pid } : {}), holder: holderId, what, kind, n });
          return 0;
        }
        return fail('econ report | econ unr-chest report | econ adjust ... | econ market readonly|on');
      }
      case 'pets': {
        const sub = args.shift();
        const petAudit = (what, data) => {
          try { store.audit(actor, what, data); } catch (err) { out(`applied; audit log not written: ${clean(String(err?.code || err?.message || err))}`); }
        };
        const Y = year();
        if (!Y) return fail('no year.sqlite here');
        if (sub === 'grant') {
          const usage = 'pets grant <pid|holder=<id>> <kind> [level]';
          const target = args.shift();
          const kind = args.shift();
          const lvStr = args.shift();
          if (!target || !kind || args.length) return fail(usage);
          const byHolder = /^holder=/.test(target);
          const pid = byHolder ? null : needPid(target);
          if (!pid && !byHolder) return fail(usage);
          let level = 1;
          if (lvStr !== undefined) {
            if (!/^\d{1,2}$/.test(lvStr)) return fail('level must be a whole number from 1 to 10');
            level = Number(lvStr);
            if (level < 1 || level > 10) return fail('level must be a whole number from 1 to 10');
          }
          let E;
          try { E = econ(); } catch (err) { return fail(`could not read the ECON tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
          if (!E) {
            let st;
            try { st = econSchema(Y.db); } catch (err) { return fail(`could not read the ECON tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
            return fail(st.state === 'refused'
              ? `the ECON tables in year.sqlite are not the released schema (${clean(st.found)}); ECON stays off until an operator drops them`
              : 'no ECON tables in year.sqlite (the server creates them on its first start with ECON_ENABLED=1)');
          }
          let ps;
          try { ps = petSchema(Y.db); } catch (err) { return fail(`could not read the pet tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
          if (ps.state === 'other') return fail(`the pet tables in year.sqlite are not the pets-1 schema (${clean(ps.found || 'unknown')}); nothing written`);
          if (byHolder && holderRefBeyondEcon(target)) return fail(`${clean(target)} is beyond the holder ids ECON handles (up to ${Number.MAX_SAFE_INTEGER}); nothing written`);
          const holderId = byHolder ? liveHolderRef(Y, target) : accountHolderId(Y, pid);
          if (!holderId) return fail(byHolder ? `no live year holder ${clean(target)}` : `no year record for account ${pid}`);
          const who = pid ?? `holder=${holderId}`;
          const P = openPetStore({ yearStore: Y });
          let r;
          try { r = grantPet(Y, E, P, holderId, { kind, level, reason: `${actor}: pets grant ${kind} lv${level}` }); }
          catch (err) { return fail(`pets grant failed: ${clean(String(err?.message || err))}`); }
          if (r.code === 'pending_merges') return fail(PENDING_MERGES_MSG);
          if (r.code === 'not_launched') return fail(NOT_LAUNCHED_MSG);
          if (!r.ok) return fail(`pets grant refused: ${r.code}`);
          out(`granted ${who} (holder ${holderId}): ${clean(r.kind)} lv${r.level} (xp=${r.xp}${r.pending ? ', pending' : ''}); invariants ${r.invariantsClean ? 'clean' : 'NOT clean (run econ report)'}`);
          petAudit('pets_grant', { ...(pid ? { pid } : {}), holder: holderId, kind: r.kind, level: r.level });
          return 0;
        }
        if (sub === 'clear-name') {
          const usage = 'pets clear-name <pid|holder=<id>> <kind>';
          const target = args.shift();
          const kind = args.shift();
          if (!target || !kind || args.length) return fail(usage);
          const byHolder = /^holder=/.test(target);
          const pid = byHolder ? null : needPid(target);
          if (!pid && !byHolder) return fail(usage);
          if (!hasPetTables(Y.db)) return fail('no pet tables in year.sqlite');
          if (byHolder && holderRefBeyondEcon(target)) return fail(`${clean(target)} is beyond the holder ids ECON handles (up to ${Number.MAX_SAFE_INTEGER}); nothing written`);
          const holderId = byHolder ? liveHolderRef(Y, target) : accountHolderId(Y, pid);
          if (!holderId) return fail(byHolder ? `no live year holder ${clean(target)}` : `no year record for account ${pid}`);
          const who = pid ?? `holder=${holderId}`;
          const P = openPetStore({ yearStore: Y });
          const r = clearPetName(Y, P, holderId, { kind });
          if (!r.ok) return fail(`pets clear-name refused: ${r.code}`);
          out(`cleared pet name for ${who} (holder ${holderId}): ${clean(r.kind)}`);
          petAudit('pets_clear_name', { ...(pid ? { pid } : {}), holder: holderId, kind: r.kind });
          return 0;
        }
        return fail('pets grant <pid|holder=<id>> <kind> [level] | pets clear-name <pid|holder=<id>> <kind>');
      }
      case 'golem': {
        const sub = args.shift();
        const Y = year();
        if (!Y) return fail('no year.sqlite here');
        let gs;
        try { gs = golemSchema(Y.db); } catch (err) { return fail(`could not read the golem tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
        if (gs.state === 'none') return fail('no golem tables in year.sqlite (the server creates them on its first start with SNOW_GOLEM=1); nothing written');
        if (gs.state !== 'ok') return fail(`the golem tables in year.sqlite are not the golem-1 schema (${clean(gs.found || 'unknown')}); nothing written`);
        if (sub === 'spawn-now') {
          const usage = 'golem spawn-now [--warn <seconds>] [--force]';
          const w = flag(args, '--warn');
          const force = bool(args, '--force');
          if (args.length) return fail(usage);
          const warnSec = w === null ? 0 : /^\d{1,4}$/.test(w) && Number(w) <= 3600 ? Number(w) : null;
          if (warnSec === null) return fail('--warn takes whole seconds from 0 to 3600');
          let r;
          try { r = requestSpawn(Y.db, { warnSec, force, by: actor }); } catch (err) { return fail(`golem spawn-now failed: ${clean(String(err?.message || err))}; nothing written, run it again`); }
          if (!r.ok) return fail(`golem spawn-now refused: ${r.code}`);
          out(`spawn requested (${r.id}): ${warnSec ? `lands ${warnSec} s after the server reads it` : 'lands within 1 s'}${force ? ', --force' : ''}; the server must run with SNOW_GOLEM=1; the request expires in 60 s`);
          try { store.audit(actor, 'golem_spawn_now', { id: r.id, warnSec, force }); } catch (err) { out(`applied; audit log not written: ${clean(String(err?.code || err?.message || err))}`); }
          return 0;
        }
        if (sub === 'report') {
          const d = flag(args, '--days');
          const asJson = bool(args, '--json');
          if (args.length) return fail('golem report [--days N] [--json]');
          const days = d === null ? 14 : /^\d{1,3}$/.test(d) && Number(d) >= 1 && Number(d) <= 400 ? Number(d) : null;
          if (days === null) return fail('golem report [--days N] (1..400) [--json]');
          let E = null;
          try { E = econ(); } catch { E = null; }
          const r = golemReport(Y, E, { days });
          if (!r.ok) return fail(`golem report refused: ${r.code}`);
          if (asJson) {
            out(JSON.stringify({
              ...r.report, invariants: { golem: r.golemProblems.length === 0, econ: r.econProblems == null ? null : r.econProblems.length === 0 },
              golemProblems: r.golemProblems.length, econProblems: r.econProblems == null ? null : r.econProblems.length,
            }));
          } else for (const l of r.lines) out(clean(l));
          return 0;
        }
        return fail('golem spawn-now [--warn <seconds>] [--force] | golem report [--days N] [--json]');
      }
      case 'snow': {
        const usage = 'snow perk <pid> on|off | snow perk list [--json]';
        const sub = args.shift();
        if (sub !== 'perk') return fail(usage);
        const target = args.shift();
        const isList = target === 'list';
        const asJson = isList ? bool(args, '--json') : false;
        const pid = isList ? null : needPid(target);
        const mode = isList ? null : args.shift();
        if (args.length || (!isList && (!pid || (mode !== 'on' && mode !== 'off')))) return fail(usage);
        const Y = year();
        if (!Y) return fail('no year.sqlite here (the server creates it with YEAR_ENABLED=1); nothing written');
        let ss;
        try { ss = snowPerkSchema(Y.db); } catch (err) { return fail(`could not read the snow tables in year.sqlite (${clean(String(err?.code || err?.message || err))}); nothing written, run it again`); }
        if (ss.state === 'none') return fail('no snow_perks table in year.sqlite (the server creates it on its first start with SNOW_ENABLED=1 and YEAR_ENABLED=1); nothing written');
        if (ss.state !== 'ok') return fail(`the snow tables in year.sqlite are not the snow-perk-1 schema (${clean(ss.found || 'unknown')}); nothing written`);
        if (isList) {
          let r;
          try { r = listSnowPerks(Y); } catch (err) { return fail(`could not read snow_perks (${clean(String(err?.code || err?.message || err))}); run it again`); }
          if (!r.ok) return fail(`snow perk list refused: ${r.code}`);
          const nameRow = store.db.prepare('SELECT name, deleted FROM accounts WHERE pid = ?');
          const rows = r.rows.map((p) => {
            const a = nameRow.get(p.pid);
            return { pid: p.pid, perk: p.perk, name: a && !a.deleted ? a.name : null, account: !a ? 'none' : a.deleted ? 'deleted' : 'live', grantedAt: p.grantedAt, grantedBy: p.grantedBy };
          });
          if (asJson) out(JSON.stringify(rows.map((p) => ({ ...p, name: p.name == null ? null : clean(p.name), grantedBy: clean(p.grantedBy) }))));
          else {
            if (!rows.length) out('no snow perks granted');
            for (const p of rows) out(`${p.pid} ${p.perk} ${p.name == null ? `(${p.account === 'none' ? 'no account' : 'deleted account'})` : clean(p.name)} granted ${fmtTime(p.grantedAt)} by ${clean(p.grantedBy)}`);
          }
          return 0;
        }
        if (mode === 'on' && store.accountStatus(pid) !== 'live') return fail(`no live account ${pid}; nothing written`);
        let r;
        try { r = setSnowPerk(Y, pid, mode === 'on', { by: actor, at: Date.now() }); } catch (err) { return fail(`snow perk ${mode} failed: ${clean(String(err?.code || err?.message || err))}; nothing written, run it again`); }
        if (!r.ok) return fail(`snow perk ${mode} refused: ${r.code}`);
        // The row has committed: the audit line comes after, and a failure there never makes the command look failed.
        if (mode === 'on') out(r.changed ? `snow perk on for ${pid}: unlimited snowballs (the running server applies it within 2 s)` : `snow perk already on for ${pid}`);
        else out(r.changed ? `snow perk off for ${pid}: row removed (the running server applies it within 2 s)` : `snow perk was not on for ${pid}: no row removed`);
        try { store.audit(actor, `snow_perk_${mode}`, { pid, changed: r.changed }); } catch (err) { out(`applied; audit log not written: ${clean(String(err?.code || err?.message || err))}`); }
        return 0;
      }
      default:
        out(HELP);
        return fail(`unknown command ${clean(cmd)}`);
    }
  } finally {
    // Round 24 (Neon r23): the econ store put its transaction hooks on the YEAR store; an injected one outlives this run.
    if (es) { try { es.detach(); } catch { /* ignore */ } }
    if (!injected) store.close();
    if (ownHunt) hs.close();
    if (ownYear) ys.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('server/admin/cli.js')) {
  Promise.resolve(run(process.argv.slice(2))).then((code) => { process.exitCode = code; });
}
