// The person menu's rows (MMO-API.md section 2). Pure: given a person and what this build and server allow, returns
// the rows to draw. Each row: { id, label, order, enabled: true | 'reason shown greyed', run(person) }.
export const T = {
  whisperOff: 'Whispers between players are off in this version of the game.',
  whisperSignIn: 'Sign in first: whispers are for signed-in players.',
  whisperNoAddress: 'This player is not taking whispers right now.',
  duelOff: 'Duel invites are off on this server.',
  duelListTooLong: 'Your block list is too long to send to the server. Unblock a few people to invite players again.',
  duelNoSnow: 'A snowball duel is not possible right now: you are in one, you are on the broom, or snowball fights are off.',
  reportOff: 'Reports open when chat is on.',
  reportNpc: 'Campus characters say only their scripted lines.',
};

// ctx: { blocked(person) -> bool, friend(person) -> bool, features: { pm, signedIn, mmoServer, report, snow },
//        canWhisper(person) -> true | reason, actions: { whisper, duel, friend, profile, block, unblock, report },
//        extra: [registered rows] }
export function menuRows(person, ctx) {
  const f = ctx.features || {};
  const a = ctx.actions || {};
  const sim = person.simulated === true;
  const rows = [];
  const row = (id, label, order, enabled, run) => rows.push({ id, label, order, enabled, run });
  if (ctx.blocked(person)) {
    row('unblock', 'Unblock', 80, true, a.unblock);
    row('report', 'Report', 90, sim ? T.reportNpc : f.report ? true : T.reportOff, a.report);
    return rows;
  }
  let whisper = true;
  if (!sim) whisper = !f.pm ? T.whisperOff : !f.signedIn ? T.whisperSignIn : (ctx.canWhisper?.(person) ?? true);
  row('whisper', 'Whisper', 10, whisper, a.whisper);
  row('duel', 'Duel invite', 20, !f.snow ? T.duelNoSnow : (!sim && !f.mmoServer) ? T.duelOff : (!sim && f.listTooLong) ? T.duelListTooLong : true, a.duel);
  const friend = ctx.friend(person);
  row('friend', friend ? 'Remove friend' : 'Add friend', 30, true, a.friend);
  row('profile', 'View profile', 40, true, a.profile);
  row('block', 'Block', 80, true, a.block);
  row('report', 'Report', 90, sim ? T.reportNpc : f.report ? true : T.reportOff, a.report);
  for (const r of ctx.extra || []) {
    try {
      if (r.when && !r.when(person)) continue;
      const label = typeof r.label === 'function' ? r.label(person) : r.label;
      const en = r.enabled ? r.enabled(person) : true;
      rows.push({ id: r.id, label: String(label).slice(0, 40), order: Number(r.order) || 50, enabled: en === true ? true : String(en || 'Not available'), run: r.run });
    } catch (e) { console.error('[mmo] menu row', r?.id, e); }
  }
  return rows.sort((x, y) => x.order - y.order);
}
