// The season's file does not outlive its stated lifetime even when the switch is off: from SEASON_PURGE_MS on, the
// server removes DATA_DIR/season.sqlite (and SQLite's two side files) at every start, whether or not SEASON_SANTA is
// set. Before that instant it touches nothing. Uses the file system only: no database is opened here.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../chat/store.js';
import { SEASON_PURGE_MS } from '../../shared/season.js';

/** -> the number of files removed (0 before SEASON_PURGE_MS, or when there is nothing to remove). Throws on a failed delete. */
export function purgeSeasonFile(env = process.env, now = Date.now()) {
  if (!Number.isFinite(now) || now < SEASON_PURGE_MS) return 0;
  const base = join(dataDir(env), 'season.sqlite');
  let n = 0;
  for (const f of [base, `${base}-wal`, `${base}-shm`]) {
    if (!existsSync(f)) continue;
    rmSync(f, { force: true });
    n++;
  }
  return n;
}
