// What the Broom Master burned, read from the economy's ledger (docs/designs/broom-master.md sections 3.4 and 5).
//
//   node server/broom/report.js <path to year.sqlite> [--weeks 8]
//
// The database is opened read-only. Per week (UTC, from Monday 00:00): Wolf Bucks burned, presses by result,
// purchases, how many players spent, and what one such player burned (mean, median, most). Then the brooms as they
// stand: how many at each level, per wood. Counts only: no holder id, name or address is printed.
// The Master never grants Wolf Bucks; `minted` is the sum of positive ledger rows of kind broom and must be 0.
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const DAY = 86_400_000, WEEK = 7 * DAY;
const MONDAY = 4 * DAY; // 1970-01-05 00:00 UTC was a Monday
export const weekStart = (at) => Math.floor((at - MONDAY) / WEEK) * WEEK + MONDAY;
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** db: an open database with the economy's ledger. Returns plain data. */
export function buildReport(db, { now = Date.now(), weeks = 8 } = {}) {
  const n = Math.max(1, Math.min(520, Math.floor(Number(weeks)) || 8));
  const from = weekStart(now) - (n - 1) * WEEK;
  const has = (name) => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?").get(name).n > 0;
  const out = { from: new Date(from).toISOString().slice(0, 10), weeks: [], minted: 0, brooms: {} };
  if (!has('econ_ledger')) return out;
  const byWeek = new Map();
  for (let w = from; w <= weekStart(now); w += WEEK) byWeek.set(w, { week: new Date(w).toISOString().slice(0, 10), burned: 0, presses: 0, up: 0, stay: 0, drop: 0, buys: 0, per: new Map() });
  const rows = db.prepare("SELECT holder, at, silver_delta AS s, note FROM econ_ledger WHERE kind = 'broom' AND at >= ? ORDER BY id").all(from);
  for (const r of rows) {
    const s = Number(r.s), wk = byWeek.get(weekStart(Number(r.at)));
    if (s > 0) { out.minted += s; continue; }
    if (!wk) continue;
    wk.burned += -s;
    wk.per.set(r.holder, (wk.per.get(r.holder) || 0) - s);
    const note = String(r.note || '').split(' ');
    if (note[0] === 'buy') wk.buys++;
    else if (note[0] === 'up') { wk.presses++; if (note[3] === 'up' || note[3] === 'stay' || note[3] === 'drop') wk[note[3]]++; }
  }
  for (const wk of byWeek.values()) {
    const per = [...wk.per.values()];
    out.weeks.push({
      week: wk.week, burned: wk.burned, presses: wk.presses, up: wk.up, stay: wk.stay, drop: wk.drop, buys: wk.buys, players: per.length,
      perPlayerMean: per.length ? Math.round(wk.burned / per.length) : 0, perPlayerMedian: median(per), perPlayerMost: per.length ? Math.max(...per) : 0,
    });
  }
  if (has('broom_owned')) {
    for (const r of db.prepare('SELECT wood, level, COUNT(*) AS n FROM broom_owned GROUP BY wood, level ORDER BY wood, level').all()) {
      (out.brooms[r.wood] ||= {})[`+${Number(r.level)}`] = Number(r.n);
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const wi = args.indexOf('--weeks');
  if (!file) { console.error('usage: node server/broom/report.js <path to year.sqlite> [--weeks 8]'); process.exit(2); }
  const db = new DatabaseSync(file, { readOnly: true });
  try { console.log(JSON.stringify(buildReport(db, { weeks: wi >= 0 ? args[wi + 1] : 8 }), null, 2)); } finally { db.close(); }
}
