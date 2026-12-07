// The QA play script's duel watch (tools/fix/play.mjs, issue #187) credits an end card to the watched duel only when
// the card is that duel's: shown right after that duel's own terminal event, naming the watched opponent, and saying
// what that event says (the game's own words, src/mmo/duel.js endWords). Also: when the script turns on "turbo".
import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeDuelCard, endingKind, expectedCard, cardText } from '../../tools/fix/duelcard.mjs';
import { chooseTurbo } from '../../tools/fix/turbo.mjs';
import { endWords } from './duel.js';

const watched = { duelId: 4, opponentName: 'Rapid Magpie 67' };
// a card as the page records it: its words, and the duel event the page had seen last when it came up
const card = (words, duelId = 4, state = null) => ({ text: cardText(words), duelId, state });

test('the reviewer\'s case: the watched duel with player:7 ended as a loss, then a card "You beat Clara" comes up: not ours', () => {
  const w = { duelId: 9, opponentName: 'Sage Quail 32' }; // player:7's name
  const term = { duelId: 9, state: 'lose', reason: 'score', score: { self: 1, opponent: 3 }, opponentId: 'player:7' };
  const r = judgeDuelCard({ watched: w, term, card: { text: 'You beat Clara | 3 – 0 | Snowball duel', duelId: 9, state: 'lose' } });
  assert.equal(r.ours, false);
  assert.match(r.why, /does not name the watched opponent/);
  // and the real words of a won duel against Clara (another duel's card that came up after the watched one ended)
  const clara = cardText(endWords('win', 'score', { me: 3, them: 0 }, 'Clara'));
  const r2 = judgeDuelCard({ watched: w, term, card: { text: clara, duelId: 11, state: 'win' } });
  assert.equal(r2.ours, false);
  assert.match(r2.why, /duel 11, not of the watched duel 9/);
  // the same card with no event recorded beside it is still refused, by its words
  assert.equal(judgeDuelCard({ watched: w, term, card: { text: clara } }).ours, false);
});

test('the four real endings: the card the game shows for the watched duel is credited', () => {
  const cases = [
    ['win', { state: 'win', reason: 'score', score: { self: 3, opponent: 1 } }, 'You won | 3 – 1 against Rapid Magpie 67 | Snowball duel'],
    ['lose', { state: 'lose', reason: 'time', score: { self: 0, opponent: 1 } }, 'Rapid Magpie 67 won | Time. 0 – 1 | Snowball duel'],
    ['abort-left', { state: 'abort', reason: 'left', score: { self: 1, opponent: 0 } }, 'Rapid Magpie 67 left the duel | It ended at 1 – 0. | Snowball duel'],
    ['time-draw', { state: 'abort', reason: 'tie', score: { self: 1, opponent: 1 } }, 'A draw | Time. 1 – 1 against Rapid Magpie 67 | Snowball duel'],
  ];
  for (const [kind, ev, text] of cases) {
    const term = { duelId: 4, ...ev };
    assert.equal(endingKind(term), kind);
    assert.equal(cardText(expectedCard(term, watched.opponentName)), text, kind + ': the expected words are the game\'s');
    const r = judgeDuelCard({ watched, term, card: { text, duelId: 4, state: ev.state } });
    assert.equal(r.ours, true, kind + ': ' + r.why);
    assert.equal(r.kind, kind);
  }
  // the player's own Leave: "You left the duel" carries no name and is still this duel's
  const left = { duelId: 4, state: 'abort', reason: 'aborted', score: { self: 0, opponent: 0 } };
  assert.equal(judgeDuelCard({ watched, term: left, card: card(endWords('abort', 'aborted', { me: 0, them: 0 }, 'x'), 4, 'abort') }).ours, true);
});

test('a card that disagrees with the watched duel\'s ending, score or id is refused', () => {
  const term = { duelId: 4, state: 'lose', reason: 'score', score: { self: 0, opponent: 3 } };
  // another ending with the right name
  assert.equal(judgeDuelCard({ watched, term, card: card(endWords('win', 'score', { me: 3, them: 0 }, watched.opponentName), 4) }).ours, false);
  // the right ending and name, another score
  const r = judgeDuelCard({ watched, term, card: card(endWords('lose', 'score', { me: 1, them: 3 }, watched.opponentName), 4) });
  assert.equal(r.ours, false); assert.match(r.why, /line/);
  // the right words, but the card came up after another duel's event
  assert.equal(judgeDuelCard({ watched, term, card: card(endWords('lose', 'score', { me: 0, them: 3 }, watched.opponentName), 5) }).ours, false);
  // the right words, after another kind of event of the same duel
  assert.equal(judgeDuelCard({ watched, term, card: card(endWords('lose', 'score', { me: 0, them: 3 }, watched.opponentName), 4, 'win') }).ours, false);
  // a terminal event of another duel is never the watched duel's end
  assert.match(judgeDuelCard({ watched, term: { ...term, duelId: 3 }, card: card(endWords('lose', 'score', { me: 0, them: 3 }, watched.opponentName), 3) }).why, /not of the watched duel/);
  // no card
  assert.equal(judgeDuelCard({ watched, term, card: null }).ours, false);
});

test('turbo: on only when the browser draws in software; an explicit --turbo wins; --gpu defaults to off', () => {
  const swift = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
  const apple = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Ultra, Unspecified Version)';
  assert.equal(chooseTurbo({ arg: 'auto', renderer: swift, fps: 0.7 }).turbo, true);
  assert.equal(chooseTurbo({ renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)', fps: 1.2 }).turbo, true);
  for (const r of ['lavapipe (LLVM 17.0.6)', 'swrast', 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)']) assert.equal(chooseTurbo({ renderer: r, fps: 0.4 }).turbo, true, r);
  for (const r of ['Apple GPU', 'Mali-G78', 'NVIDIA GeForce RTX 4090/PCIe/SSE2']) assert.equal(chooseTurbo({ renderer: r, fps: 0.4 }).turbo, false, r + ' is a GPU also when slow');
  assert.equal(chooseTurbo({ renderer: apple, fps: 60 }).turbo, false);
  assert.equal(chooseTurbo({ renderer: apple, fps: 8 }).turbo, false, 'a GPU at a low rate still runs the clock by itself');
  assert.equal(chooseTurbo({ renderer: swift, fps: 45 }).turbo, false, 'a high measured rate means no turbo');
  assert.equal(chooseTurbo({ renderer: null, fps: 0.5 }).turbo, true);
  assert.equal(chooseTurbo({ renderer: null, fps: 60 }).turbo, false);
  assert.equal(chooseTurbo({ arg: '1', renderer: apple, fps: 60 }).turbo, true);
  assert.equal(chooseTurbo({ arg: '0', renderer: swift, fps: 0.5 }).turbo, false);
  assert.equal(chooseTurbo({ gpu: true, renderer: apple, fps: 60 }).turbo, false);
  assert.equal(chooseTurbo({ gpu: true, arg: '1', renderer: apple, fps: 60 }).turbo, true);
  assert.match(chooseTurbo({ gpu: true, renderer: swift, fps: 0.5 }).why, /reads as software/);
  // a renderer string that names nothing is "not read", never "a GPU": slow means software, so turbo on
  for (const r of ['WebKit WebGL', 'null', 'undefined', '', '  ', 'Mozilla', undefined, 0, {}]) {
    const c = chooseTurbo({ renderer: r, fps: 0.4 });
    assert.equal(c.turbo, true, 'unreadable renderer ' + JSON.stringify(r) + ' at 0.4 fps: ' + c.why);
    assert.match(c.why, /could not be read/);
    assert.equal(chooseTurbo({ renderer: r, fps: 60 }).turbo, false, 'and a fast one needs none');
  }
});
