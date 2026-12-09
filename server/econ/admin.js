// ECON admin operations for server/admin/cli.js (`econ report`, `econ adjust`, `econ market`). They work on
// DATA_DIR/year.sqlite through the YEAR store's handle and tx(), with the server running or stopped.
// The adjustments write ledger kind `admin` (spec 8.1) and keep every 8.1 invariant: wallet Silver, item rows and
// passes always move together with their ledger row, inside one BEGIN IMMEDIATE.
import { COURSES, DEPARTMENTS, renoDayKey } from '../../shared/academics.js';
import { COURSE_REWARD, MAX_SILVER, PASS_CAP, STARTER_GRANT, itemById } from '../../shared/econ.js';
import { UNR_CHEST_ID, UNR_WEAR } from '../../shared/econ-unr.js';
import { econSchemaStatus } from './store.js';

/** Ledger kinds that move Silver between two holders (not minted, not burned). */
const TRANSFER_KINDS = new Set(['buy', 'sale']);
export const MARKET_MODES = Object.freeze(['on', 'readonly']);

/** True only for the released ECON schema (its marker and exact object set, as openEconStore checks it). */
export function hasEconTables(db) {
  return econSchemaStatus(db).state === 'released';
}

/** 'none' | 'released' | 'refused' plus what was found (the CLI says why it will not touch refused tables). */
export function econSchema(db) {
  return econSchemaStatus(db);
}

/**
 * A live YEAR holder named the way `econ report` prints it, `holder=<id>` (an account or a guest), or
 * null when there is none (unknown, merged away, or not that form).
 */
export function liveHolderRef(yearStore, ref) {
  const id = parseHolderRef(ref);
  if (id === null || id > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const r = yearStore.db.prepare('SELECT id FROM holders WHERE id = ? AND merged_into IS NULL').get(Number(id));
  return r ? Number(r.id) : null;
}

const INT64_MAX = 9223372036854775807n;

/**
 * `holder=<id>` as `econ report` prints it: any SQLite rowid, 1 to 2^63 - 1, parsed exactly (BigInt). -> the
 * id as a BigInt, or null when it is not one. ECON holds ids as JavaScript numbers, so an id above 2^53 - 1 is never
 * an ECON holder: liveHolderRef returns null for it and the CLI says why (holderRefBeyondEcon).
 */
export function parseHolderRef(ref) {
  const m = /^holder=([1-9]\d{0,18})$/.exec(String(ref ?? ''));
  if (!m) return null;
  const id = BigInt(m[1]);
  return id <= INT64_MAX ? id : null;
}

/** True when `holder=<id>` is a valid rowid that ECON cannot address (above Number.MAX_SAFE_INTEGER). */
export function holderRefBeyondEcon(ref) {
  const id = parseHolderRef(ref);
  return id !== null && id > BigInt(Number.MAX_SAFE_INTEGER);
}

/** A refused adjust, thrown inside its transaction so nothing of it commits (the settle included). */
class AdjustRefused extends Error {
  constructor(r) { super(`adjust refused: ${r?.code}`); this.result = r; }
}

/** The live YEAR account holder of a pid, or null. */
export function accountHolderId(yearStore, pid) {
  const r = yearStore.db.prepare("SELECT id FROM holders WHERE kind = 'account' AND pid = ? AND merged_into IS NULL").get(pid);
  return r ? Number(r.id) : null;
}

/**
 * An admin write never runs ahead of ECON's own reconciliation. With a merge pending (YEAR made it while
 * ECON was off or held; the server replays it at its next attach) or before ECON has launched, every admin write
 * refuses and writes nothing: the result would depend on whether the replay ran first. Checked inside the write's
 * transaction. -> null, or the refusal
 */
export const PENDING_MERGES_MSG = 'pending merges: start the server so ECON can reconcile';
export const NOT_LAUNCHED_MSG = 'ECON has not launched: start the server with ECON_ENABLED=1 first';
export function writeRefusal(econ) {
  if (!econ.launched()) return { ok: false, code: 'not_launched' };
  if (econ.pendingMerges().length) return { ok: false, code: 'pending_merges' };
  return null;
}

/**
 * Silver ±delta or items ±qty of one kind for a holder, ledger kind `admin` with the reason as note.
 * -> { ok: true, ... } | { ok: false, code } (pending_merges and not_launched: J2)
 */
export function adjust(yearStore, econ, holderId, { silver = 0, kind = null, qty = 0 } = {}, reason = '', at = Date.now()) {
  const db = yearStore.db;
  const note = String(reason || '').slice(0, 200) || null;
  if (!Number.isInteger(holderId) || holderId <= 0) return { ok: false, code: 'bad_args' };
  // Arguments first: a refused adjust writes nothing (not even an empty wallet row).
  if (kind == null ? !Number.isInteger(silver) || silver === 0 : !itemById(kind) || !Number.isInteger(qty) || qty === 0) {
    return { ok: false, code: 'bad_args' };
  }
  // PROF_ERRANDS: a quest parcel exists only as an active errand's (server/errands); an admin grant would be an orphan.
  if (kind != null && qty > 0 && itemById(kind)?.category === 'quest') return { ok: false, code: 'quest_item' };
  // A refusal rolls the whole transaction back, the settle included: the
  // body throws it as AdjustRefused and it is returned here.
  try {
    return (econ.tx || yearStore.tx)(() => {
      const r = adjustBody(db, econ, holderId, { silver, kind, qty }, note, at);
      if (!r?.ok) throw new AdjustRefused(r || { ok: false, code: 'internal' });
      return r;
    });
  } catch (err) {
    if (err instanceof AdjustRefused) return err.result;
    throw err;
  }
}

function adjustBody(db, econ, holderId, { silver, kind, qty }, note, at) {
  {
    const no = writeRefusal(econ);
    if (no) return no;
    // An admin grant is a grant: the holder's debt (its launch welcome and starter, enrolment hygiene)
    // is settled first in the same transaction, so the ledger order never depends on whether a frame settled it
    // earlier. A settle that fails throws: nothing is written and the operator runs the command again. The
    // settle runs debt or not, so it always ends with the refill check (run before the commit, H1).
    econ.settleInTx(holderId);
    if (kind == null) {
      const held = db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(holderId);
      const cur = held ? Number(held.silver) : 0;
      if (cur + silver < 0) return { ok: false, code: 'not_enough_silver', silver: cur };
      if (cur + silver > MAX_SILVER) return { ok: false, code: 'silver_cap', silver: cur };
    } else if (qty < 0) {
      const have = Number(db.prepare(`SELECT COALESCE(SUM(qty), 0) AS n FROM econ_items WHERE holder = ? AND kind = ?
        AND place IN ('bag', 'pending')`).get(holderId, kind).n);
      if (have < -qty) return { ok: false, code: 'no_item', have };
    }
    const w0 = econ.ensureWalletInTx(holderId);
    if (!w0?.ok) return w0 || { ok: false, code: 'retired' };
    if (kind == null) {
      const w = db.prepare('SELECT silver FROM econ_wallet WHERE holder = ?').get(holderId);
      const next = Number(w.silver) + silver;
      if (next < 0) return { ok: false, code: 'not_enough_silver', silver: Number(w.silver) };
      if (next > MAX_SILVER) return { ok: false, code: 'silver_cap', silver: Number(w.silver) };
      const r = db.prepare('UPDATE econ_wallet SET silver = silver + ?, rev = rev + 1 WHERE holder = ? AND silver + ? >= 0')
        .run(silver, holderId, silver);
      if (Number(r.changes) !== 1) throw new Error('econ admin: wallet race');
      db.prepare(`INSERT INTO econ_ledger (holder, at, kind, silver_delta, note) VALUES (?, ?, 'admin', ?, ?)`)
        .run(holderId, at, silver, note);
      return { ok: true, silver: next };
    }
    if (qty > 0) {
      const g = econ.grantInTx(holderId, kind, qty, { ledgerKind: 'admin', note, system: true, at });
      return g.ok ? { ok: true, kind, qty, pending: g.pending } : g;
    }
    // Take |qty| from the bag and Pending (never worn or listed rows), smallest stacks first.
    const want = -qty;
    const rows = db.prepare(`SELECT id, qty FROM econ_items WHERE holder = ? AND kind = ? AND place IN ('bag', 'pending')
      ORDER BY qty ASC, id ASC`).all(holderId, kind);
    const have = rows.reduce((s, r) => s + Number(r.qty), 0);
    if (have < want) return { ok: false, code: 'no_item', have };
    let left = want;
    for (const r of rows) {
      if (left <= 0) break;
      const n = Math.min(left, Number(r.qty));
      if (n === Number(r.qty)) db.prepare('DELETE FROM econ_items WHERE id = ?').run(r.id);
      else db.prepare('UPDATE econ_items SET qty = qty - ? WHERE id = ?').run(n, r.id);
      left -= n;
    }
    db.prepare(`INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, note) VALUES (?, ?, 'admin', ?, ?, ?)`)
      .run(holderId, at, kind, qty, note);
    db.prepare('UPDATE econ_wallet SET rev = rev + 1 WHERE holder = ?').run(holderId);
    return { ok: true, kind, qty };
  }
}

/** -> true, false (not a mode), or { ok: false, code } (J2: a pending merge, or ECON not launched; nothing written). */
export function setMarketMode(yearStore, mode, econ = null) {
  if (!MARKET_MODES.includes(mode)) return false;
  let refusal = null;
  (econ?.tx || yearStore.tx)(() => {
    if (econ) { refusal = writeRefusal(econ); if (refusal) return; }
    yearStore.db.prepare("INSERT OR REPLACE INTO econ_meta (k, v) VALUES ('market_mode', ?)").run(mode);
    // the market: every admin step moves the sequence, so `econ market on` after an invariant problem lifts the market's
    // read-only flag (once its sweep finds the invariants clean).
    yearStore.db.prepare(`INSERT INTO econ_meta (k, v) VALUES ('market_mode_seq', '1')
      ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`).run();
  });
  return refusal || true;
}

/**
 * The admin report (spec 9 / 10.4): invariant status, Silver minted and burned per Reno day, top balances, market
 * trades between holders that shared an IP hash on the same Reno day. Holders appear as `holder=<id> <kind>` plus the
 * display name when `nameOfPid` knows it: never a pid, an IP or an IP hash (spec 12).
 * opts: { days, now, nameOfPid(pid) -> name|null, sections: extra section functions (the market's) }. -> { lines, problems }
 * A section is `(ctx) => string[]` with ctx = { db, econ, days, now, since, problems, label(holderId) }.
 */
export function report(yearStore, econ, { days = 14, now = Date.now(), nameOfPid = null, sections = [] } = {}) {
  const db = yearStore.db;
  const holderRow = db.prepare('SELECT kind, pid FROM holders WHERE id = ?');
  const label = (holderId) => {
    const h = holderRow.get(holderId);
    if (!h) return `holder=${holderId} (gone)`;
    let name = null;
    if (h.kind === 'account' && h.pid && typeof nameOfPid === 'function') {
      try { name = nameOfPid(h.pid); } catch { name = null; }
    }
    return `holder=${holderId} ${h.kind}${typeof name === 'string' && name ? ` "${name}"` : ''}`;
  };
  const ctx = { db, econ, days, now, since: now - days * 86400000, problems: econ.checkInvariants(), label };
  const lines = [];
  for (const section of [...REPORT_SECTIONS, ...sections]) lines.push(...section(ctx));
  return { lines, problems: ctx.problems };
}

function invariantSection({ econ, problems }) {
  return [
    problems.length ? `invariants: ${problems.length} problem(s): ${JSON.stringify(problems.slice(0, 5))}` : 'invariants: clean',
    `market_mode: ${econ.meta('market_mode') ?? 'unset (the server switch decides)'}  gate_on_at: ${econ.meta('gate_on_at') ?? '-'}  econ_launch_at: ${econ.meta('econ_launch_at') ?? '-'}`,
    // The server's own read-only hold (an invariant problem or a refused reconcile) is held in its memory, not stored
    // (spec 8.1): this tool cannot see it; the running server logs it.
    'read-only hold (invariant or reconcile), if any: held in the running server\'s memory; see its econ_market_mode and econ_reconcile_refused log lines',
  ];
}

function silverSection({ db, days, since }) {
  const lines = [];
  const byDay = new Map();
  const byKind = new Map();
  for (const r of db.prepare('SELECT at, kind, silver_delta FROM econ_ledger WHERE at >= ? AND silver_delta != 0').iterate(since)) {
    const kind = r.kind;
    const d = Number(r.silver_delta);
    const k = byKind.get(kind) || { plus: 0, minus: 0 };
    if (d > 0) k.plus += d; else k.minus -= d;
    byKind.set(kind, k);
    if (TRANSFER_KINDS.has(kind)) continue;
    const day = renoDayKey(Number(r.at));
    const e = byDay.get(day) || { minted: 0, burned: 0 };
    if (d > 0) e.minted += d; else e.burned -= d;
    byDay.set(day, e);
  }
  lines.push(`Wolf Bucks per Reno day, last ${days} days (market buy/sale are transfers, not counted):`);
  lines.push('  day          minted    burned       net');
  const daysSorted = [...byDay.keys()].sort();
  if (!daysSorted.length) lines.push('  (none)');
  for (const day of daysSorted) {
    const e = byDay.get(day);
    lines.push(`  ${day} ${String(e.minted).padStart(9)} ${String(e.burned).padStart(9)} ${String(e.minted - e.burned).padStart(9)}`);
  }
  lines.push('by ledger kind (same window): ' + ([...byKind.entries()].sort()
    .map(([k, v]) => `${k}=+${v.plus}/-${v.minus}`).join(' ') || '(none)'));
  return lines;
}

/**
 * ECON pays only for what it sees. Completions and declarations after launch that got no grant
 * (made while ECON was off or refused, or brought by a merge) are listed here, read-only, so an operator can compensate
 * with `econ adjust`. Launch-snapshot starters (`launch`) are still owed and are paid by the holder's next settle.
 */
function ungrantedSection({ econ, label }) {
  const lines = ['no grant (done while ECON was off or refused, or brought by a merge; compensate with econ adjust if wanted):'];
  let u;
  try { u = econ.ungranted(); } catch (err) { return [...lines, `  (unreadable: ${String(err?.message || err)})`]; }
  const held = u.held || { windows: [] };
  if (!u.courses.length && !u.starters.length && !held.windows.length) lines.push('  (none)');
  for (const c of u.courses) lines.push(`  ${label(c.holder)} course ${c.courseId} completed ${Number.isFinite(c.at) && Math.abs(c.at) <= 8.64e15 ? new Date(c.at).toISOString() : '?'}: no course reward (${COURSE_REWARD.silver} Wolf Bucks + ${COURSE_REWARD.boxes} Clothing Box)`);
  for (const s of u.starters) {
    lines.push(`  ${label(s.holder)} major ${s.department}: ${s.launch ? 'launch starter owed, paid at its next settle' : `no starter (${STARTER_GRANT.silver} Wolf Bucks + ${STARTER_GRANT.chests} Book Chests)`}`);
  }
  // The held windows only (start, end, reason). Nothing was paid in a window; whether and how to
  // compensate is the operator's decision (spec 10).
  const iso = (t) => (Number.isFinite(t) && Math.abs(t) <= 8.64e15 ? new Date(t).toISOString() : '?');
  for (const w of held.windows) {
    lines.push(`  ECON held ${iso(w.from)} to ${w.to == null ? 'now (still held)' : iso(w.to)} (${w.reason ?? 'reason not recorded'}): nothing was paid in this window; compensation is the operator's decision`);
  }
  return lines;
}

function topSection({ db, label }) {
  const lines = ['top 10 balances:'];
  const top = db.prepare('SELECT holder, silver FROM econ_wallet WHERE silver > 0 ORDER BY silver DESC, holder ASC LIMIT 10').all();
  if (!top.length) lines.push('  (none)');
  for (const r of top) lines.push(`  ${label(Number(r.holder))} silver=${r.silver}`);
  return lines;
}

function ipSharedSection({ db, label }) {
  const lines = ['market trades between holders that shared an IP hash on the same Reno day:'];
  const flagged = ipSharedTrades(db);
  if (!flagged.length) lines.push('  (none)');
  for (const r of flagged) lines.push(`  buyer ${label(r.buyer)} seller ${label(r.seller)} trades=${r.n} silver=${r.silver}`);
  return lines;
}

/**
 * The market section: listing totals, trades, fees and taxes in the window, and the trades flagged at purchase time
 * because buyer and seller logged the same IP hash on the same or the previous Reno day (ledger note `ip_shared` on
 * the buy row). Counts and display names only (index.js's label(), plus the name on the holder's latest listing when chat
 * has none): never a pid, an IP or an IP hash. The CLI passes it through opts.sections.
 */
export function marketSection({ db, days, since, label }) {
  const lines = [];
  const states = db.prepare('SELECT state, COUNT(*) AS n, COALESCE(SUM(qty_left), 0) AS q FROM econ_listings GROUP BY state').all();
  const by = Object.fromEntries(states.map((r) => [r.state, { n: Number(r.n), q: Number(r.q) }]));
  const st = (k) => by[k]?.n || 0;
  lines.push(`market listings (all time): open=${st('open')} (qty ${by.open?.q || 0}) sold=${st('sold')} cancelled=${st('cancelled')} expired=${st('expired')} removed=${st('removed')}`);
  const w = db.prepare(`SELECT
      SUM(CASE WHEN kind = 'buy' THEN 1 ELSE 0 END) AS trades,
      COALESCE(SUM(CASE WHEN kind = 'buy' THEN qty_delta ELSE 0 END), 0) AS qty,
      COALESCE(-SUM(CASE WHEN kind = 'buy' THEN silver_delta ELSE 0 END), 0) AS volume,
      COALESCE(-SUM(CASE WHEN kind = 'list_fee' THEN silver_delta ELSE 0 END), 0) AS fees,
      COALESCE(-SUM(CASE WHEN kind = 'sale_tax' THEN silver_delta ELSE 0 END), 0) AS taxes,
      SUM(CASE WHEN kind = 'list' THEN 1 ELSE 0 END) AS listed
    FROM econ_ledger WHERE at >= ? AND kind IN ('buy', 'list_fee', 'sale_tax', 'list')`).get(since);
  lines.push(`market, last ${days} days: listed=${Number(w.listed || 0)} trades=${Number(w.trades || 0)} items=${Number(w.qty)} volume=${Number(w.volume)} fees=${Number(w.fees)} taxes=${Number(w.taxes)}`);
  lines.push(`market trades between holders that shared an IP hash within a day (flagged at purchase), last ${days} days:`);
  const rows = db.prepare(`SELECT g.holder AS buyer, g.counterparty AS seller, COUNT(*) AS n, -SUM(g.silver_delta) AS silver
    FROM econ_ledger g WHERE g.kind = 'buy' AND g.note = 'ip_shared' AND g.at >= ?
    GROUP BY g.holder, g.counterparty ORDER BY n DESC, silver DESC LIMIT 50`).all(since);
  if (!rows.length) lines.push('  (none)');
  const lastName = db.prepare('SELECT seller_name FROM econ_listings WHERE seller = ? ORDER BY id DESC LIMIT 1');
  const who = (id) => {
    const l = label(id);
    const listed = lastName.get(id)?.seller_name;
    return l.includes('"') || !listed ? l : `${l} "${String(listed).replace(/"/g, '')}"`;
  };
  for (const r of rows) lines.push(`  buyer ${who(Number(r.buyer))} seller ${who(Number(r.seller))} trades=${Number(r.n)} silver=${Number(r.silver || 0)}`);
  return lines;
}

/** Ledger kinds that grant Book Chests, in the order the chest section prints them. */
const CHEST_KINDS = ['session_chest', 'task_reward', 'starter', 'admin', 'merge_in'];

/**
 * Book Chests granted per Reno day by source (spec D3: `session_chest` is one per counted class session), and the
 * catalogue the course money comes from (spec D6: never a literal 36).
 */
function chestSection({ db, days, since }) {
  const lines = [];
  const byDay = new Map();
  const rows = db.prepare(`SELECT at, kind, qty_delta FROM econ_ledger
    WHERE at >= ? AND item_kind = 'chest.book' AND qty_delta > 0`).iterate(since);
  for (const r of rows) {
    const day = renoDayKey(Number(r.at));
    const e = byDay.get(day) || {};
    const k = CHEST_KINDS.includes(r.kind) ? r.kind : 'other';
    e[k] = (e[k] || 0) + Number(r.qty_delta);
    byDay.set(day, e);
  }
  const cols = [...CHEST_KINDS, 'other'];
  lines.push(`Book Chests granted per Reno day, last ${days} days:`);
  lines.push('  day        ' + cols.map((c) => c.padStart(14)).join(''));
  const daysSorted = [...byDay.keys()].sort();
  if (!daysSorted.length) lines.push('  (none)');
  for (const day of daysSorted) {
    const e = byDay.get(day);
    lines.push(`  ${day} ${cols.map((c) => String(e[c] || 0).padStart(14)).join('')}`);
  }
  lines.push(`catalogue: ${COURSES.length} courses in ${DEPARTMENTS.length} departments, pass cap ${PASS_CAP}, `
    + `lifetime course money ${COURSE_REWARD.silver * COURSES.length} WB per holder`);
  return lines;
}

/** The report's built-in sections, in order (the market appends its sections through opts.sections). */
export const REPORT_SECTIONS = Object.freeze([invariantSection, silverSection, chestSection, topSection, ipSharedSection, ungrantedSection]);

/** Buyer/seller holder pairs whose `buy` ledger rows join an econ_ip hash both logged on the same Reno day. */
export function ipSharedTrades(db, limit = 50) {
  return db.prepare(`
    SELECT l.holder AS buyer, l.counterparty AS seller, COUNT(*) AS n, -SUM(l.silver_delta) AS silver
    FROM econ_ledger l
    WHERE l.kind = 'buy' AND l.counterparty IS NOT NULL AND EXISTS (
      SELECT 1 FROM econ_ip a JOIN econ_ip b ON a.ip_hash = b.ip_hash AND a.day_key = b.day_key
      WHERE a.holder = l.holder AND b.holder = l.counterparty)
    GROUP BY l.holder, l.counterparty ORDER BY n DESC, silver DESC LIMIT ?`).all(limit)
    .map((r) => ({ buyer: Number(r.buyer), seller: Number(r.seller), n: Number(r.n), silver: Number(r.silver || 0) }));
}

const UNR_WEAR_KINDS = Object.freeze(UNR_WEAR.map((w) => w.id));

/**
 * UNR Verification Chest rollout report (`econ unr-chest report`): counts only (no pids, emails, or IP hashes — spec 12).
 * Reads live UNR-verified accounts from chat.sqlite and ECON ledger/items from year.sqlite.
 * -> { counts, lines, problems }
 */
export function unrChestReport(chatStore, yearStore, econ) {
  const chatDb = chatStore.db;
  const db = yearStore.db;
  const verifiedRows = chatDb.prepare(
    'SELECT pid, unr_chest_pending FROM accounts WHERE deleted IS NULL AND unr = 1',
  ).all();
  const verifiedByPid = new Map(verifiedRows.map((r) => [r.pid, Number(r.unr_chest_pending || 0) === 1]));
  const claims = Number(chatDb.prepare('SELECT COUNT(*) AS n FROM unr_chest_claims').get()?.n || 0);

  const holderByPid = new Map();
  const pidByHolder = new Map();
  for (const h of db.prepare("SELECT id, pid FROM holders WHERE kind = 'account' AND merged_into IS NULL").all()) {
    if (h.pid && verifiedByPid.has(h.pid)) {
      const id = Number(h.id);
      holderByPid.set(h.pid, id);
      pidByHolder.set(id, h.pid);
    }
  }

  const gotHolders = new Set();
  for (const r of db.prepare(
    "SELECT DISTINCT holder FROM econ_ledger WHERE kind = 'unr_chest' AND item_kind = ? AND qty_delta > 0",
  ).all(UNR_CHEST_ID)) {
    const id = Number(r.holder);
    if (pidByHolder.has(id)) gotHolders.add(id);
  }

  const openedHolders = new Set();
  for (const r of db.prepare(
    "SELECT DISTINCT holder FROM econ_ledger WHERE kind = 'chest_open' AND item_kind = ? AND qty_delta < 0",
  ).all(UNR_CHEST_ID)) {
    const id = Number(r.holder);
    if (pidByHolder.has(id)) openedHolders.add(id);
  }

  const unopenedHolders = new Set();
  for (const r of db.prepare(
    "SELECT DISTINCT holder FROM econ_items WHERE kind = ? AND place IN ('bag', 'pending') AND qty > 0",
  ).all(UNR_CHEST_ID)) {
    const id = Number(r.holder);
    if (pidByHolder.has(id)) unopenedHolders.add(id);
  }

  const wearSet = new Set(UNR_WEAR_KINDS);
  const ownedWear = new Map(); // holderId -> Set(kind)
  const wearingHolders = new Set();
  const placeholders = UNR_WEAR_KINDS.map(() => '?').join(', ');
  for (const r of db.prepare(
    `SELECT holder, kind, place FROM econ_items WHERE kind IN (${placeholders}) AND place IN ('bag', 'pending', 'worn') AND qty > 0`,
  ).all(...UNR_WEAR_KINDS)) {
    const id = Number(r.holder);
    if (!pidByHolder.has(id) || !wearSet.has(r.kind)) continue;
    let s = ownedWear.get(id);
    if (!s) { s = new Set(); ownedWear.set(id, s); }
    s.add(r.kind);
    if (r.place === 'worn') wearingHolders.add(id);
  }
  let complete = 0;
  for (const s of ownedWear.values()) if (s.size === UNR_WEAR_KINDS.length) complete++;

  let pending = 0;
  for (const [pid, isPending] of verifiedByPid.entries()) {
    const hid = holderByPid.get(pid);
    if (hid != null && gotHolders.has(hid)) continue;
    if (isPending) pending++;
  }

  const problems = econ.checkInvariants();
  const counts = {
    verified: verifiedByPid.size,
    gotChest: gotHolders.size,
    opened: openedHolders.size,
    unopened: unopenedHolders.size,
    pending,
    claims,
    completeOutfit: complete,
    wearing: wearingHolders.size,
  };
  const lines = [
    `unr-chest: verified=${counts.verified} got_chest=${counts.gotChest} opened=${counts.opened} unopened=${counts.unopened} pending=${counts.pending} claims=${counts.claims}`,
    `unr-outfit: complete=${counts.completeOutfit} wearing=${counts.wearing}`,
    problems.length ? `invariants: ${problems.length} problem(s): ${JSON.stringify(problems.slice(0, 5))}` : 'invariants: clean',
  ];
  return { counts, lines, problems };
}
