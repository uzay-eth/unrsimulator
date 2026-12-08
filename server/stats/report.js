// Formatting and atomic JSON snapshot writer for owner daily statistics.
// Outputs aggregate counts only (never IPs, emails, names, IDs, or chat content).
import { chmodSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { TZ, dayBefore } from './time.js';
import { publicDayRow, summarizeDays } from './store.js';

export const STATS_JSON_VERSION = 1;

let tmpSeq = 0;

/** Build the JSON payload written hourly to DATA_DIR/stats/latest.json. */
export function buildLatestPayload({ rows, today, nowMs = Date.now(), onlineReal = 0, onlineAmbient = 0 }) {
  const list = Array.isArray(rows) ? rows : [];
  const byDay = new Map(list.map((r) => [r.day, r]));
  const yesterday = dayBefore(today, 1);
  const min7 = dayBefore(today, 6);
  const min30 = dayBefore(today, 29);

  const todayRow = byDay.get(today) || null;
  const yesterdayRow = byDay.get(yesterday) || null;
  const rows7 = list.filter((r) => r.day >= min7 && r.day <= today);
  const rows30 = list.filter((r) => r.day >= min30 && r.day <= today);

  return {
    version: STATS_JSON_VERSION,
    tz: TZ,
    generatedAt: new Date(nowMs).toISOString(),
    today,
    onlineNow: {
      real: Math.max(0, Math.floor(Number(onlineReal) || 0)),
      ambient: Math.max(0, Math.floor(Number(onlineAmbient) || 0)),
    },
    summary: {
      today: todayRow ? publicDayRow(todayRow) : null,
      yesterday: yesterdayRow ? publicDayRow(yesterdayRow) : null,
      last7Days: summarizeDays(rows7),
      last30Days: summarizeDays(rows30),
    },
    days: rows30.map(publicDayRow),
  };
}

/** Atomically write `latest.json` (0700 parent dir, 0600 file). */
export function writeLatestJson(filePath, payload) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
  const tmp = `${filePath}.tmp.${process.pid}.${++tmpSeq}`;
  const body = JSON.stringify(payload, null, 2) + '\n';
  try {
    writeFileSync(tmp, body, { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch {}
    renameSync(tmp, filePath);
  } catch (e) {
    try { unlinkSync(tmp); } catch {}
    throw e;
  }
}

/** Build the JSON payload printed by `node server/admin/cli.js stats --json`. */
export function buildCliPayload({ rows, daysRequested, nowMs = Date.now() }) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    version: STATS_JSON_VERSION,
    tz: TZ,
    generatedAt: new Date(nowMs).toISOString(),
    daysRequested,
    days: list.map(publicDayRow),
    totals: summarizeDays(list),
  };
}

function fmtPeak(peak, hour) {
  if (!peak) return '0';
  const h = Number.isInteger(hour) ? `@${String(hour).padStart(2, '0')}h` : '';
  return `${peak}${h}`;
}

function fmtMinutes(min) {
  return Number.isInteger(min) ? String(min) : min.toFixed(1);
}

/** Format a compact, human-readable ASCII table for `node server/admin/cli.js stats`. */
export function formatStatsTable({ rows, daysRequested }) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    return 'no stats recorded yet (enable STATS_ENABLED=1 on the server)';
  }
  const lines = [];
  lines.push(`Owner daily stats (${TZ}, showing ${list.length} of last ${daysRequested} days)`);
  lines.push(
    'day         real (vis/stu/unr)   ret  newA(n/u)  newG  peak@hr   playMin  cls(s/f)   quest  chat   pm   repl    wb(+/-)   chest',
  );
  lines.push('-'.repeat(127));

  for (const raw of list) {
    const r = publicDayRow(raw);
    const split = `${r.distinctPlayers} (${r.visitors}/${r.students}/${r.unrVerified})`;
    const newA = `${r.newAccountsNonUnr}/${r.newAccountsUnr}`;
    const cls = `${r.classesStarted}/${r.classesFinished}`;
    const wb = `${r.wbMinted}/${r.wbSpent}`;
    lines.push(
      `${r.day.padEnd(11)} ${split.padEnd(19)} ${String(r.returningPlayers).padStart(4)}  ${newA.padStart(9)}  ${String(r.newGuestSaves).padStart(4)}  ${fmtPeak(r.peakConcurrent, r.peakHour).padStart(7)}  ${fmtMinutes(r.playMinutes).padStart(8)}  ${cls.padStart(9)}  ${String(r.questDeeds).padStart(5)}  ${String(r.chatMessages).padStart(4)}  ${String(r.pmMessages).padStart(3)}  ${String(r.sessionReplaced).padStart(4)}  ${wb.padStart(10)}  ${String(r.chestsOpened).padStart(5)}`,
    );
  }

  const tot = summarizeDays(list);
  lines.push('-'.repeat(127));
  const totSplit = `${tot.distinctPlayerDays} (${tot.visitorDays}/${tot.studentDays}/${tot.unrVerifiedDays})`;
  const totNewA = `${tot.newAccountsNonUnr}/${tot.newAccountsUnr}`;
  const totCls = `${tot.classesStarted}/${tot.classesFinished}`;
  const totWb = `${tot.wbMinted}/${tot.wbSpent}`;
  lines.push(
    `${'TOTAL'.padEnd(11)} ${totSplit.padEnd(19)} ${String(tot.returningPlayerDays).padStart(4)}  ${totNewA.padStart(9)}  ${String(tot.newGuestSaves).padStart(4)}  ${fmtPeak(tot.peakConcurrent, tot.peakHour).padStart(7)}  ${fmtMinutes(tot.playMinutes).padStart(8)}  ${totCls.padStart(9)}  ${String(tot.questDeeds).padStart(5)}  ${String(tot.chatMessages).padStart(4)}  ${String(tot.pmMessages).padStart(3)}  ${String(tot.sessionReplaced).padStart(4)}  ${totWb.padStart(10)}  ${String(tot.chestsOpened).padStart(5)}`,
  );
  lines.push('note: TOTAL real/ret are daily sums; peak@hr is the max concurrent real players across the window.');
  return lines.join('\n');
}
