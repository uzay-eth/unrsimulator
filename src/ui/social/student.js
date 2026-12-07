// Student or visitor (wave 3B CHATON, Can 2026-12-05: "okula baslayabilmek icin unr emailini zorunlu tutalim, digerleri
// visitor olarak girsin gezsin supurgeyle ama okul okumasin ona gorev gelmesin").
// The server decides (server/chat/verified.js, STUDENT_GATE=1) and sends the player only {t:'student', gate, student}
// (net.student, net.on('student')). This file shows it, and only with VITE_STUDENT_GATE=1:
//   - a visitor (a guest, or signed in with another address) gets a "Visitor" chip with "Enroll with your UNR e-mail",
//     which opens the sign-in dialog;
//   - a student gets nothing extra (the UNR verified badge is src/ui/social/verified.js).
// Other client code (src/mmo, src/year, the guide) asks canStudy(net) / isVisitor(net) before offering quests, classes,
// credits or Declare. The server refuses visitors on its own; these only keep the page from offering what it refuses.
// Kept out of src/config.js on purpose (as src/ui/social/chat-box.js), so other lanes' edits there do not collide.
import { h, noStickyFocus } from '../util.js';
import { createNetWatch } from '../netutil.js';

export const STUDENT_GATE = !!(import.meta.env && import.meta.env.VITE_STUDENT_GATE === '1');
export const OPEN_SIGNUP = !!(import.meta.env && import.meta.env.VITE_OPEN_SIGNUP === '1');
export const VISITOR_LABEL = 'Visitor';
export const ENROLL_LABEL = 'Enroll with your UNR e-mail';
export const OPEN_ENROLL_LABEL = 'Sign up / sign in';
export const VISITOR_TITLE = 'Visitors can walk, fly the broom and use quick phrases. Classes, quests and credits are for students: sign in with your UNR e-mail.';
export const OPEN_VISITOR_TITLE = 'Visitors can walk, fly the broom and explore campus. Sign up with any email for classes, quests, credits and chat (@unr.edu unlocks UNR Verified, an exclusive outfit & Wolf Bucks).';

let built = STUDENT_GATE;
let builtOpen = OPEN_SIGNUP;
/** tests only: the build switch as if VITE_STUDENT_GATE were set (node has no import.meta.env) */
export function _setStudentGateForTests(on) { built = !!on; }
/** tests only: the build switch as if VITE_OPEN_SIGNUP were set */
export function _setOpenSignupForTests(on) { builtOpen = !!on; }

/** true when the bundle was built with VITE_OPEN_SIGNUP=1 (or enabled in tests) */
export function openSignupBuilt() { return builtOpen; }
/** open sign-up (any non-disposable e-mail) is on when BOTH the build switch and server feature are on */
export function openSignupOn(net, on = builtOpen) {
  if (!on) return false;
  if (net && net.features && typeof net.features === 'object') return net.features.openSignup === true;
  return true;
}
export function enrollLabel(net) { return openSignupOn(net) ? OPEN_ENROLL_LABEL : ENROLL_LABEL; }
export function visitorTitle(net) { return openSignupOn(net) ? OPEN_VISITOR_TITLE : VISITOR_TITLE; }

/** the gate is on for this page: built with the switch and the server says its gate is on */
export function gateOn(net, on = built) { return !!on && net?.student?.gate === true; }
/** a visitor while the gate is on; false while it is off or the server has not said (the server still decides) */
export function isVisitor(net, on = built) { return gateOn(net, on) && net.student.student !== true; }
/** may this page offer quests, classes, credits and Declare? */
export function canStudy(net, on = built) { return !isVisitor(net, on); }
/** open the sign-in dialog (the chat box owns it); false when sign-in is not available here */
export function openEnroll(api, hud) {
  const net = api?.net;
  if (!net?.features?.auth || net?.auth?.account) return false;
  const chat = hud?.chat;
  if (!chat || typeof chat._openSignIn !== 'function') return false;
  chat._openSignIn();
  return true;
}

/**
 * The HUD chip: hidden unless isVisitor. With sign-in available it is a button that opens sign-in;
 * without it, a plain "Visitor" chip. Call update() every frame (cheap: compares a key).
 */
export function createVisitorChip(api, { openSignIn } = {}) {
  const el = h('button', 'chip chip-btn chip-visitor'); el.type = 'button'; noStickyFocus(el);
  const tag = h('span', 'chip-visitor-tag', VISITOR_LABEL);
  const cta = h('span', 'chip-visitor-cta', enrollLabel(api.net));
  el.append(tag, cta);
  el.title = visitorTitle(api.net);
  el.hidden = true;
  el.addEventListener('click', () => { if (canEnroll()) openSignIn?.(); });
  const watch = createNetWatch(api);
  let key = '';
  const canEnroll = () => !!api.net?.features?.auth && !api.net?.auth?.account;
  function update() {
    watch.check();
    const net = api.net;
    const show = isVisitor(net);
    const enroll = show && canEnroll();
    const open = openSignupOn(net);
    const k = show + '|' + enroll + '|' + open;
    if (k === key) return;
    key = k;
    const lbl = open ? OPEN_ENROLL_LABEL : ENROLL_LABEL;
    cta.textContent = lbl;
    el.title = open ? OPEN_VISITOR_TITLE : VISITOR_TITLE;
    el.hidden = !show;
    cta.hidden = !enroll;
    el.disabled = !enroll;
    el.classList.toggle('can-enroll', enroll);
    el.setAttribute('aria-label', enroll ? `${VISITOR_LABEL}. ${lbl}` : VISITOR_LABEL);
  }
  for (const ev of ['student', 'auth', 'features', 'state']) watch.on(ev, () => update());
  update();
  return { el, update };
}
