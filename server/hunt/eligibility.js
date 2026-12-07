// Who may hold a rank in a season standing. ONE predicate for every place a rank or a top list is produced: the public
// standing (server/hunt/index.js), `cli.js hunt-standing`, `hunt-report --all-top` and the rank shown by
// `hunt-report --pid` all go through store.standing(), which calls this for every row (docs/SAFETY.md §11.2).
//
// A holder is eligible when it is an account (never a guest bag; ambient players have no holder at all), it is not
// excluded (`cli.js hunt-exclude`) and the chat store has no active ban on its pid. A ban check that fails counts as
// banned: the standing leaves a real account out for two seconds rather than show a banned one.

/** row: a holders row ({kind, pid, excluded, merged_into}); isBanned(pid) -> falsy | reason string
 * -> {ok: true} | {ok: false, why} */
export function huntEligibility(row, isBanned) {
  if (!row || row.kind !== 'account' || !row.pid) return { ok: false, why: 'not an account' };
  if (row.excluded != null) return { ok: false, why: `excluded (${row.excluded})` };
  if (typeof isBanned !== 'function') return { ok: false, why: 'no ban check' };
  let b;
  try { b = isBanned(row.pid); } catch { b = 'ban check failed'; }
  if (b) return { ok: false, why: typeof b === 'string' ? b : 'banned' };
  return { ok: true };
}

/** the ban check over the chat store (server/chat/store.js). No chat store (the chat module failed to load, or a tool
 * runs without it) -> eligibility cannot be checked, so every account counts as ineligible: the standing ranks nobody
 * rather than a possibly banned account (launch re-review, Codex H2). Scores stay stored; they rank again once the
 * store is back. */
export function chatBanCheck(chatStore) {
  if (!chatStore) return () => 'ban check unavailable (no chat store)';
  return (pid) => {
    const s = chatStore.activeSanction('ban', pid);
    return s ? `banned until ${new Date(Number(s.until)).toISOString().slice(0, 10)}${s.reason ? ` (${s.reason})` : ''}` : null;
  };
}
