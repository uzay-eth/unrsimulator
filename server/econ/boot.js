// The YEAR + ECON start-up sequence of server/index.js, in one synchronous function so a test can run it as is.
// Order matters: ECON registers its YEAR store hooks and, after its attach's final commit, runs YEAR's first guest
// prune (year.pruneNow()) before chat's start-up reconcile can forget a YEAR account, so every boot-time
// forget goes through ECON's forgetInTx and leaves no ECON rows behind. Nothing here awaits.
import { attachYear } from '../year/index.js';
import { attachEcon } from './index.js';

/**
 * attachYear, then attachEcon (null unless ECON_ENABLED), then `chat.reconcileYear('start')`.
 * opts: { yearOpts, econOpts, chat } (chat defaults to hub.chat; tests pass their own). -> { year, econ }
 */
export function bootYearEcon(hub, env, { yearOpts, econOpts, chat } = {}) {
  const year = attachYear(hub, env, yearOpts);
  const econ = year ? attachEcon(hub, env, econOpts) : null;
  // ECON off, held or refused: YEAR runs the start-up guest prune it deferred for ECON (a no-op once one committed),
  // as main does at start.
  if (year && !econ) year.econHooks(null);
  if (year) (chat === undefined ? hub.chat : chat)?.reconcileYear?.('start');
  return { year, econ };
}
