// Is this end card the card of the duel a QA step is watching? (tools/fix/play.mjs, watchDuel; issue #187.)
// Pure: no page, no browser. The card's words are the game's own (src/mmo/duel.js endWords), so the card the watched
// duel should show is computed from that duel's terminal event and compared with what was on the screen.
import { endWords } from '../../src/mmo/duel.js';

// The way a duel ended, in the four words the QA logs use: win / lose / abort-left (either side left) / time-draw.
// Anything else (offline, no_start, broom...) is 'abort-<reason>'.
export function endingKind(term) {
  if (!term) return null;
  if (term.state === 'win' || term.state === 'lose') return term.state;
  if (term.state === 'abort' && term.reason === 'tie') return 'time-draw';
  if (term.state === 'abort' && (term.reason === 'left' || term.reason === 'aborted')) return 'abort-left';
  return 'abort-' + (term.reason ?? 'unknown');
}

// The card text play.mjs reads is the card's children joined: "<title> | <line> | Snowball duel".
export const cardText = (words) => words.title + ' | ' + words.line + ' | Snowball duel';

// The words the watched duel's own card must show. `term`: the src/snow `duel` event that ended it
// ({ state, reason, score: { self, opponent } }); `name`: the watched opponent's name as the game shows it.
export function expectedCard(term, name) {
  const s = term?.score ? { me: term.score.self ?? term.score.me ?? 0, them: term.score.opponent ?? term.score.them ?? 0 } : { me: 0, them: 0 };
  return endWords(term?.state, term?.reason, s, name);
}

// -> { ours: boolean, kind, why, expected }
// `watched`: { duelId, opponentName } of the duel the step follows; `term`: its terminal event (must carry the same
// duelId); `card`: { text, duelId?, state? } as recorded in the page when the card appeared, where duelId/state are
// those of the last duel event the page had seen at that moment (the card is put up in the same call that ends the
// duel, so it is that duel's).
export function judgeDuelCard({ watched, term, card }) {
  const kind = endingKind(term);
  const no = (why, expected = null) => ({ ours: false, kind, why, expected });
  if (!watched || watched.duelId == null) return no('no watched duel');
  if (!term) return no('the watched duel has no terminal event');
  if (term.duelId !== watched.duelId) return no('the terminal event is of duel ' + term.duelId + ', not of the watched duel ' + watched.duelId);
  if (!['win', 'lose', 'abort'].includes(term.state)) return no('the event "' + term.state + '" does not end a duel');
  const want = expectedCard(term, watched.opponentName);
  const expected = cardText(want);
  if (!card || !card.text) return no('no end card was shown', expected);
  if (card.duelId != null && card.duelId !== watched.duelId) return no('the card came up after an event of duel ' + card.duelId + ', not of the watched duel ' + watched.duelId, expected);
  if (card.state != null && card.state !== term.state) return no('the card came up after a "' + card.state + '" event, the watched duel ended "' + term.state + '"', expected);
  const [title = '', line = ''] = card.text.split(' | ');
  // the opponent's name, wherever the game's words carry it, must be the watched opponent's
  const namesIt = (s) => !!watched.opponentName && s.includes(watched.opponentName);
  if ((namesIt(want.title) || namesIt(want.line)) && !namesIt(title + ' ' + line)) return no('the card does not name the watched opponent "' + watched.opponentName + '": ' + card.text, expected);
  if (title !== want.title) return no('the card says "' + title + '", the watched duel\'s ending (' + kind + ') says "' + want.title + '"', expected);
  // the score is part of the line; when the event carries no score only the words around it are compared
  const blank = (s) => s.replace(/\d+ – \d+/g, '# – #');
  if (term.score ? line !== want.line : blank(line) !== blank(want.line)) return no('the card\'s line "' + line + '" is not the watched duel\'s "' + want.line + '"', expected);
  return { ours: true, kind, why: 'the card is the watched duel\'s (' + kind + ')', expected };
}
