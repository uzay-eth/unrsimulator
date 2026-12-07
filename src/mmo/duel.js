// The duel is a snowball fight and nothing else. It runs in src/snow (SNOW-API: `api.snow.canDuel`,
// `api.snow.startDuel`, the `duel` event and the DuelHandle); against a presence player (a real person or a simulated
// player) the server starts it, counts it and ends it. This file only adapts the handle to what the duel panel
// reads and holds the words for how a duel ended. There is no stand-in: without snow there is no duel.

// what an invite says; the server starts an accepted duel with the same numbers (server/mmo DUEL_FIRST_TO, DUEL_SECONDS)
export const DUEL = { firstTo: 3, seconds: 60 };

// Can a duel be offered now? SNOW-API.md section 3: canDuel(opponentId?) -> boolean.
export function snowDuelAvailable(api, person = null) {
  if (typeof api.snow?.canDuel !== 'function') return false;
  try { return !!api.snow.canDuel(person?.key); } catch { return false; }
}

// Start a duel with a campus character (a person this client simulates). -> a handle in this module's shape or null.
// A duel with a presence player is never started from here: it begins when the server's start frame reaches
// src/snow, which then fires its `duel` event (see `activeDuel`).
export function startDuel(api, person, opts = DUEL) {
  if (typeof api.snow?.startDuel !== 'function') return null;
  let real = null;
  try { real = api.snow.startDuel({ opponentId: person.key, firstTo: opts.firstTo, seconds: opts.seconds, opponentName: person.name }); } catch (e) { console.error('[mmo] startDuel', e); }
  return real ? adapt(real) : null;
}

// The duel src/snow is running now (started here or by the server), adapted; null when there is none.
export function activeDuel(api) {
  let real = null;
  try { real = api.snow?.activeDuel || null; } catch { real = null; }
  return real ? adapt(real) : null;
}

// lane S's DuelHandle reports {self, opponent}; the duel panel reads {me, them}
export function adapt(real) {
  const score = { me: 0, them: 0 };
  const sync = (s) => { if (s) { score.me = s.self ?? s.me ?? score.me; score.them = s.opponent ?? s.them ?? score.them; } return { ...score }; };
  sync(real.score);
  return {
    id: real.id, opponentId: real.opponentId, score, firstTo: real.firstTo, seconds: real.seconds,
    get active() { return real.active !== false; },
    get countdown() { return Math.max(0, Number(real.countdown) || 0); },
    get remainingSeconds() { return Math.max(0, Number(real.remainingSeconds) || 0); },
    // how many snowballs the opponent holds now, 0..maxSnowballs; null when it is not known (then no dots are shown)
    maxSnowballs: Number.isInteger(real.maxSnowballs) && real.maxSnowballs > 0 ? real.maxSnowballs : 5,
    get opponentSnowballs() { const n = real.opponentSnowballs; return Number.isInteger(n) && n >= 0 ? n : null; },
    read() { return sync(real.score); },
    on(ev, fn) { return real.on(ev, (d) => fn({ ...d, ...sync(d?.score) })); },
    abort() { real.abort?.('aborted'); },
  };
}

// What the row of dots under the opponent's name says, in words (for a screen reader and the hover text).
export function ballsWords(name, n) {
  return name + (n > 0 ? ' holds ' + n + (n === 1 ? ' snowball' : ' snowballs') : ' has no snowballs');
}

// m:ss for the duel clock
export function clockText(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// How a duel ended, in words. event: 'win' | 'lose' | 'abort'; reason as SNOW-API.md section 3.
// -> { title, line, tone: 'win' | 'lose' | 'draw' | 'off' }
export function endWords(event, reason, score, name) {
  const s = (score?.me ?? 0) + ' – ' + (score?.them ?? 0);
  if (event === 'win') return { title: 'You won', line: (reason === 'time' ? 'Time. ' : '') + s + ' against ' + name, tone: 'win' };
  if (event === 'lose') return { title: name + ' won', line: (reason === 'time' ? 'Time. ' : '') + s, tone: 'lose' };
  if (reason === 'tie') return { title: 'A draw', line: 'Time. ' + s + ' against ' + name, tone: 'draw' };
  if (reason === 'left') return { title: name + ' left the duel', line: 'It ended at ' + s + '.', tone: 'off' };
  if (reason === 'aborted') return { title: 'You left the duel', line: 'It ended at ' + s + '.', tone: 'off' };
  if (reason === 'offline') return { title: 'The duel ended', line: 'The connection to the campus dropped.', tone: 'off' };
  if (reason === 'no_start') return { title: 'The duel could not start', line: 'Try again in a moment.', tone: 'off' };
  if (reason === 'broom') return { title: 'The duel ended', line: 'Nobody duels from a broom.', tone: 'off' };
  if (reason === 'blocked') return { title: 'The duel ended', line: 'You blocked ' + name + '.', tone: 'off' };
  if (reason === 'opted_out') return { title: 'The duel ended', line: 'Snowball fights were switched off.', tone: 'off' };
  if (reason === 'season_off') return { title: 'The duel ended', line: 'The snow is gone.', tone: 'off' };
  return { title: 'The duel ended', line: 'It ended at ' + s + '.', tone: 'off' };
}

// Where the opponent marker goes. `p`: the opponent's head projected to the screen ({x, y, visible} or null when it
// is behind the camera), `w`/`h`: the viewport, `dir`: the opponent's bearing relative to the view in radians
// (0 = straight ahead, positive = to the right), used when the head is not on screen.
// -> { x, y, edge: bool, angle } (angle: which way the edge arrow points, radians clockwise from up)
export function markerPlace(p, w, h, dir = 0, pad = 56) {
  if (p && p.visible && p.x >= pad * 0.4 && p.x <= w - pad * 0.4 && p.y >= pad && p.y <= h - pad) return { x: p.x, y: p.y, edge: false, angle: Math.PI };
  // off screen: sit on the left or right edge (behind the camera: the side it is nearer to), arrow pointing out
  const right = p && Number.isFinite(p.x) && p.visible !== undefined && !p.behind ? p.x > w / 2 : dir >= 0;
  const y = p && Number.isFinite(p.y) && !p.behind ? Math.max(pad * 2, Math.min(h - pad * 2, p.y)) : h * 0.42;
  return { x: right ? w - pad : pad, y, edge: true, angle: right ? Math.PI / 2 : -Math.PI / 2 };
}
