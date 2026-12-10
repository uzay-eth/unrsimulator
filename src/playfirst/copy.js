// PLAY_FIRST (docs/designs/play-first.md): every word a play-first visitor reads instead of today's walls, in one place.
// Used only while visitorPlays(net) (src/playfirst/flag.js); with the switch off or unknown the callers keep today's
// strings untouched. No DOM, no CSS: node --test loads it.
//
// The rule for every line here: never say that play is not saved or does not count. A visitor's play is kept in this
// browser and goes into the account at sign-up (src/onboard/owner.js, the server's guest merge).
import { openSignupOn, enrollLabel } from '../ui/social/student.js';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { NEVADAFIT_QUEST_ID, NEVADAFIT_STARTER_WB, MONEY_NAME } from '../../shared/econ.js';

// ---- the save card (src/playfirst/prompt.js) ----
export const SAVE_TITLE = 'Save your student & progress';
export const SAVE_LABEL = 'Save my progress';
export const KEEP_PLAYING_LABEL = 'Keep playing';
export const SAVE_REGION_LABEL = 'Save your progress';
export const SAVE_BODY_OPEN = `Sign up free to keep your level, ${MONEY_NAME} and NevadaFIT credit on any device, and to unlock classes, chat and the market.`;
export const SAVE_BODY_CLOSED = `Sign in with your UNR email to keep your level, ${MONEY_NAME} and NevadaFIT credit on any device, and to unlock classes, chat and the market.`;

// ---- the Quests window and the tracker (src/mmo) ----
export const NEXT_OPEN = 'Next: classes, credits and more quests. Sign up free to keep going. Your progress comes with you.';
export const NEXT_CLOSED = 'Next: classes, credits and more quests. Sign in with your UNR email to keep going. Your progress comes with you.';
export const TRACKER_OPEN = 'Sign up to keep going';
export const TRACKER_CLOSED = 'Sign in to keep going';
/** the Quest Complete card's last page when the first chapter is all done (instead of "attend classes", a student's) */
export const COMPLETE_NEXT_OPEN = 'Next: sign up free for classes, credits and more quests. Your progress comes with you.';
export const COMPLETE_NEXT_CLOSED = 'Next: sign in with your UNR email for classes, credits and more quests. Your progress comes with you.';

// ---- chat (src/ui/chat.js) ----
export const CHAT_GUEST_OPEN = 'You can read campus chat. Sign up to join in.';
export const CHAT_GUEST_CLOSED = 'You can read campus chat. Sign in with your UNR email to join in.';
export const CHAT_GUEST_MOBA_OPEN = 'Sign up to chat.';
export const CHAT_GUEST_MOBA_CLOSED = 'Sign in with UNR email to chat.'; // today's words: they never said play does not count
/** a server that shows guests no campus lines (no stream): reading comes with the account too */
export const CHAT_GUEST_UNREAD_OPEN = 'Sign up to read and join campus chat.';
export const CHAT_GUEST_UNREAD_CLOSED = 'Sign in with your UNR email to read and join campus chat.';
export const CHAT_EMPTY_OPEN = 'Campus chat opens when you sign up.';
export const CHAT_EMPTY_CLOSED = 'Campus chat opens when you sign in with your UNR email.';
export const CHAT_EMPTY_LINE = 'Emotes and quick phrases (G) work right now.';
export const CHAT_PM_TITLE = 'Private messages come with an account.';
export const CHAT_PM_TITLE_MOBA = 'Whispers come with an account.';

// ---- the Quad attractions (src/quadfun), the server's `visitor` answer to a spend ----
export const SPEND_WITH_ACCOUNT = `Spending ${MONEY_NAME} comes with an account. Yours are kept for it.`;

/** Wording that must never reach a play-first visitor (tests check every string here against it). */
export const NEVER_SAY = Object.freeze([/not saved/i, /no saved progress/i, /does not count/i, /doesn't count/i, /won't be saved/i, /will not be saved/i, /lost/i]);

const open = (net) => openSignupOn(net);

/** the primary button of the save card and the Quests window: "Save my progress", or the UNR sign-in label */
export function saveLabel(net) { return open(net) ? SAVE_LABEL : enrollLabel(net); }
export function nextLine(net) { return open(net) ? NEXT_OPEN : NEXT_CLOSED; }
export function trackerLine(net) { return open(net) ? TRACKER_OPEN : TRACKER_CLOSED; }
export function completeNextLine(net) { return open(net) ? COMPLETE_NEXT_OPEN : COMPLETE_NEXT_CLOSED; }

/** "NevadaFIT orientation: done" */
export function questDoneLine(q) {
  const title = (q && QUEST_REWARDS[q.id]?.title) || q?.title || 'Quest';
  return `${title}: done`;
}

/**
 * What the first chapter's quest paid, as the server pays it: "+80 XP · +1 credit · +30 Wolf Bucks".
 * withMoney: the page has ECON (the Wolf Bucks are paid only there).
 */
export function rewardLine(q, { withMoney = true } = {}) {
  const r = q ? QUEST_REWARDS[q.id] : null;
  const parts = [];
  const xp = Number(r?.xp ?? q?.xp);
  if (Number.isFinite(xp) && xp > 0) parts.push(`+${Math.round(xp)} XP`);
  const credits = Number(r?.credits);
  if (Number.isFinite(credits) && credits > 0) parts.push(`+${credits} credit${credits === 1 ? '' : 's'}`);
  if (withMoney && q?.id === NEVADAFIT_QUEST_ID) parts.push(`+${NEVADAFIT_STARTER_WB} ${MONEY_NAME}`);
  return parts.join(' · ');
}

/**
 * The save card's sentence. With the real numbers when they are known (level from the year state, Wolf Bucks from the
 * econ state): "Sign up free to keep Level 2, 30 Wolf Bucks and your NevadaFIT credit on any device, ...". Otherwise
 * the generic sentence.
 */
export function saveBody(net, { level = null, silver = null, money = null, credit = true } = {}) {
  const lead = open(net) ? 'Sign up free to keep' : 'Sign in with your UNR email to keep';
  const tail = 'on any device, and to unlock classes, chat and the market.';
  const parts = [];
  if (Number.isInteger(level) && level >= 1) parts.push(`Level ${level}`);
  const wb = Number(silver);
  if (silver != null && Number.isFinite(wb) && wb > 0) parts.push(typeof money === 'function' ? money(wb) : `${Math.trunc(wb)} ${MONEY_NAME}`);
  if (!parts.length) return open(net) ? SAVE_BODY_OPEN : SAVE_BODY_CLOSED;
  if (credit) parts.push('your NevadaFIT credit');
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${lead} ${list} ${tail}`;
}

/** the Bag's one line for a play-first visitor (src/econ/install.js visitorNote); moneyName from src/econ/money.js */
export function bagNote(net, moneyName = MONEY_NAME) {
  return open(net)
    ? `Your ${moneyName} and items are saved in this browser. Sign up to keep them on any device and to trade at the market.`
    : `Your ${moneyName} and items are saved in this browser. Sign in with your UNR e-mail to keep them on any device and to trade at the market.`;
}

/** chat's guest bar. canRead: the server shows guests the campus lines (features.stream) */
export function chatGuestLine(net, { moba = false, canRead = true } = {}) {
  const o = open(net);
  if (moba) return o ? CHAT_GUEST_MOBA_OPEN : CHAT_GUEST_MOBA_CLOSED;
  if (!canRead) return o ? CHAT_GUEST_UNREAD_OPEN : CHAT_GUEST_UNREAD_CLOSED;
  return o ? CHAT_GUEST_OPEN : CHAT_GUEST_CLOSED;
}

/** chat's "nothing to read" state for a visitor: { title, line } */
export function chatEmpty(net) {
  return { title: open(net) ? CHAT_EMPTY_OPEN : CHAT_EMPTY_CLOSED, line: CHAT_EMPTY_LINE };
}

/** the Messages tab's title for a visitor (the sign-in line under it stays today's) */
export function chatPmTitle({ moba = false } = {}) { return moba ? CHAT_PM_TITLE_MOBA : CHAT_PM_TITLE; }
