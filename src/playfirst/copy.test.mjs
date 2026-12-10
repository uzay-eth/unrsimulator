// PLAY_FIRST copy (src/playfirst/copy.js): every visitor string, open vs closed sign-up, and none of them says that play
// is not saved or does not count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as copy from './copy.js';
import { visitorPlays } from './flag.js';
import { _setOpenSignupForTests, _setStudentGateForTests, ENROLL_LABEL } from '../ui/social/student.js';
import { NEVADAFIT_QUEST } from '../mmo/guide/nevadafit.js';

const openNet = { selfId: 1, features: { playFirst: true, auth: true, openSignup: true }, student: { gate: true, student: false } };
const closedNet = { selfId: 1, features: { playFirst: true, auth: true, openSignup: false }, student: { gate: true, student: false } };

function withOpen(fn) {
  _setOpenSignupForTests(true); _setStudentGateForTests(true);
  try { return fn(); } finally { _setOpenSignupForTests(false); _setStudentGateForTests(false); }
}

/** every string the module can produce, for both kinds of server */
function everyString() {
  return withOpen(() => {
    const out = [];
    for (const [k, v] of Object.entries(copy)) if (typeof v === 'string') out.push([k, v]);
    for (const net of [openNet, closedNet]) {
      out.push(['saveLabel', copy.saveLabel(net)], ['nextLine', copy.nextLine(net)], ['trackerLine', copy.trackerLine(net)],
        ['completeNextLine', copy.completeNextLine(net)], ['bagNote', copy.bagNote(net, 'Wolf Bucks')],
        ['saveBody', copy.saveBody(net)], ['saveBody nums', copy.saveBody(net, { level: 2, silver: 30 })],
        ['chatEmpty', copy.chatEmpty(net).title], ['chatEmpty line', copy.chatEmpty(net).line]);
      for (const moba of [false, true]) for (const canRead of [false, true]) out.push(['chatGuestLine', copy.chatGuestLine(net, { moba, canRead })]);
    }
    out.push(['chatPmTitle', copy.chatPmTitle()], ['chatPmTitle moba', copy.chatPmTitle({ moba: true })]);
    out.push(['questDoneLine', copy.questDoneLine(NEVADAFIT_QUEST)], ['rewardLine', copy.rewardLine(NEVADAFIT_QUEST)]);
    return out;
  });
}

test('no play-first string says that play is not saved or does not count', () => {
  const all = everyString();
  assert.ok(all.length > 30);
  for (const [k, s] of all) {
    for (const re of copy.NEVER_SAY) assert.doesNotMatch(s, re, `${k}: ${s}`);
    assert.doesNotMatch(s, /visitors have/i, k);
  }
});

test('the save card: title, buttons, body (open and closed sign-up)', () => {
  withOpen(() => {
    assert.equal(copy.SAVE_TITLE, 'Save your student & progress');
    assert.equal(copy.KEEP_PLAYING_LABEL, 'Keep playing');
    assert.equal(copy.saveLabel(openNet), 'Save my progress');
    assert.equal(copy.saveLabel(closedNet), ENROLL_LABEL, 'closed sign-up: the existing enrollLabel(net)');
    assert.equal(copy.saveBody(openNet), 'Sign up free to keep your level, Wolf Bucks and NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    assert.equal(copy.saveBody(closedNet), 'Sign in with your UNR email to keep your level, Wolf Bucks and NevadaFIT credit on any device, and to unlock classes, chat and the market.');
  });
});

test('the save card uses the real numbers when they are known, the generic sentence when not', () => {
  withOpen(() => {
    assert.equal(copy.saveBody(openNet, { level: 2, silver: 30 }), 'Sign up free to keep Level 2, 30 Wolf Bucks and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    assert.equal(copy.saveBody(openNet, { level: 2 }), 'Sign up free to keep Level 2 and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    assert.equal(copy.saveBody(openNet, { silver: 30 }), 'Sign up free to keep 30 Wolf Bucks and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    assert.equal(copy.saveBody(openNet, { level: 2, silver: 1240, money: (n) => `${n.toLocaleString('en-US')} Wolf Bucks` }), 'Sign up free to keep Level 2, 1,240 Wolf Bucks and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    assert.equal(copy.saveBody(closedNet, { level: 3, silver: 30 }), 'Sign in with your UNR email to keep Level 3, 30 Wolf Bucks and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    // unknown or nothing to name: the generic sentence (never "0 Wolf Bucks", never "Level NaN")
    assert.equal(copy.saveBody(openNet, { level: null, silver: 0 }), copy.SAVE_BODY_OPEN);
    assert.equal(copy.saveBody(openNet, { level: NaN, silver: 'x' }), copy.SAVE_BODY_OPEN);
  });
});

test('the Quests window and the tracker (open and closed sign-up)', () => {
  withOpen(() => {
    assert.equal(copy.nextLine(openNet), 'Next: classes, credits and more quests. Sign up free to keep going. Your progress comes with you.');
    assert.equal(copy.nextLine(closedNet), 'Next: classes, credits and more quests. Sign in with your UNR email to keep going. Your progress comes with you.');
    assert.equal(copy.trackerLine(openNet), 'Sign up to keep going');
    assert.equal(copy.trackerLine(closedNet), 'Sign in to keep going');
    assert.equal(copy.questDoneLine(NEVADAFIT_QUEST), 'NevadaFIT orientation: done');
    assert.equal(copy.rewardLine(NEVADAFIT_QUEST), '+80 XP · +1 credit · +30 Wolf Bucks', 'the server reward (QUEST_REWARDS, the starter Wolf Bucks)');
    assert.equal(copy.rewardLine(NEVADAFIT_QUEST, { withMoney: false }), '+80 XP · +1 credit');
    assert.match(copy.completeNextLine(openNet), /^Next: sign up free/);
    assert.match(copy.completeNextLine(closedNet), /UNR email/);
  });
});

test('a spend the server answers `visitor`: the Wolf Bucks are kept for the account (the Quad attractions show it)', () => {
  assert.equal(copy.SPEND_WITH_ACCOUNT, 'Spending Wolf Bucks comes with an account. Yours are kept for it.');
  for (const f of ['truck-ui.js', 'claw-ui.js', 'busker-ui.js']) {
    const src = readFileSync(new URL(`../quadfun/${f}`, import.meta.url), 'utf8');
    assert.match(src, /if \(code === 'visitor'\) return SPEND_WITH_ACCOUNT;/, f);
  }
});

test('visitorPlays: PLAY_FIRST on, a visitor by the gate, and no account signed in', () => {
  withOpen(() => {
    assert.equal(visitorPlays(openNet), true);
    assert.equal(visitorPlays({ ...openNet, auth: { account: null } }), true);
    assert.equal(visitorPlays({ ...openNet, auth: { account: { pid: 'p1' } } }), false, 'a signed-in account the gate holds back keeps today\'s words');
    assert.equal(visitorPlays({ ...openNet, student: { gate: true, student: true } }), false);
    assert.equal(visitorPlays({ ...openNet, features: { ...openNet.features, playFirst: false } }), false);
  });
});

test('the Bag note keeps the money name it is given', () => {
  withOpen(() => {
    assert.equal(copy.bagNote(openNet, 'Wolf Bucks'), 'Your Wolf Bucks and items are saved in this browser. Sign up to keep them on any device and to trade at the market.');
    assert.equal(copy.bagNote(closedNet, 'Wolf Bucks'), 'Your Wolf Bucks and items are saved in this browser. Sign in with your UNR e-mail to keep them on any device and to trade at the market.');
    assert.equal(copy.bagNote(openNet, 'Pack Coins'), 'Your Pack Coins and items are saved in this browser. Sign up to keep them on any device and to trade at the market.');
  });
});

test('chat: guest bar (full, moba, closed, no stream), empty state, private messages', () => {
  withOpen(() => {
    assert.equal(copy.chatGuestLine(openNet), 'You can read campus chat. Sign up to join in.');
    assert.equal(copy.chatGuestLine(openNet, { moba: true }), 'Sign up to chat.');
    assert.equal(copy.chatGuestLine(closedNet), 'You can read campus chat. Sign in with your UNR email to join in.');
    assert.equal(copy.chatGuestLine(closedNet, { moba: true }), 'Sign in with UNR email to chat.');
    assert.equal(copy.chatGuestLine(openNet, { canRead: false }), 'Sign up to read and join campus chat.', 'never "you can read" where guests read nothing');
    assert.deepEqual(copy.chatEmpty(openNet), { title: 'Campus chat opens when you sign up.', line: 'Emotes and quick phrases (G) work right now.' });
    assert.equal(copy.chatEmpty(closedNet).title, 'Campus chat opens when you sign in with your UNR email.');
    assert.equal(copy.chatPmTitle(), 'Private messages come with an account.');
    assert.equal(copy.chatPmTitle({ moba: true }), 'Whispers come with an account.');
  });
});
