// Chat panel (docs/PROTOCOL.md "S2 chat messages", docs/LAUNCH.md "Chat that moves"): tabs Campus / Nearby / Messages, sign-in, block, report, PM preference.
// Hidden completely while api.net.features.chat, .pm and .stream are all false; appears live when the `features` event turns one on.
//   stream: the ambient stream (Campus and Nearby lines for everybody, guests included, history on join).
//   chat:   free typing for signed-in players. Without it the text field is replaced by a row of quick phrases and emotes.
//   pm:     the Messages tab.
// Every name and text is set with textContent, never innerHTML.
// Always on screen (Can, 2026-12-04: incoming lines are always visible, never hidden) comes with the chat switch: while
// features.chat is on (the server's CHAT_ENABLED) the desktop panel is always open and cannot be folded, a phone rests as
// a strip with the last three lines (a tap opens the full panel), nothing is remembered as "closed", and the Campus view
// carries the Nearby lines too (marked), so a new line never needs a click. While features.chat is off the chat folds to
// its bar with a one-line preview and remembers open/closed, exactly as before (`always` below is the one switch).
import { h, isolateKeys, storageGet, storageSet, noStickyFocus } from './util.js';
import { ICONS } from './icons.js';
import { createNetWatch } from './netutil.js';
import { signinAvailable } from './huntutil.js';
import { createSignIn, createReport, createUnrVerifyModal, authErrorText } from './chatmodals.js';
import { openSignupOn } from './social/student.js';
import { visitorPlays } from '../playfirst/flag.js';
import { chatGuestLine, chatEmpty, chatPmTitle } from '../playfirst/copy.js';
import {
  CHAT_BOX, FADE_TOTAL_MS, PASSIVE_MAX_DESKTOP, PASSIVE_MAX_MOBILE, MUTE_ICON, MUTED_ICON,
  passiveLines, tabLabel, mobaChannelTag, nextChannelTab, mobaPlaceholder, composerChannelBadge,
} from './social/chat-box.js';

const KEY = 'unr-sim-chat-v1'; // open/closed, remembered only while the chat is not always on screen
const MAX_LINES = 200;
const MAX_LEN = 200;
const TAB_LABEL = { campus: 'Campus', near: 'Nearby', messages: 'Messages' };
const TAB_TITLE = { campus: 'Everyone on campus', near: 'People within about 40 m', messages: 'Private messages' };
const CAMPUS_TITLE_ALL = 'Everything you hear: everyone on campus, and people nearby (marked). You write to everyone on campus.';
const PLACEHOLDER = { campus: 'Message everyone on campus', near: 'Say something to people nearby' };
// shown once, calmly, while typing is off: no date, no sign-in prompt
const CALM_LINE = 'Typing is off for now. Use quick phrases to say hi.';
const STRIP_LINES = 12; // the phone strip shows three; a few more are rendered so lines hidden by a block leave three behind
const ROW_EMOTES = ['wave', 'cheer', 'laugh', 'dance', 'clap'];
const toFeat = (f) => ({ chat: !!(f && f.chat), pm: !!(f && f.pm), stream: !!(f && f.stream) });
// Campus Guide lines (src/campusguide, docs/designs/campus-guide.md section 3): made on this page from a fixed table,
// never sent, never stored; at most this many per channel are kept. The newest also shows as a card above the chat
// pill for GUIDE_CARD_MS (the passive feed cannot be clicked and fades in 10 s)
const GUIDE_KEEP = 6;
const GUIDE_CARD_MS = 25000;

const ERR_TEXT = {
  rate: 'Slow down a little.', duplicate: 'You just said that.', too_long: 'That message is too long.', empty: 'Nothing to send.',
  invalid: 'That message could not be sent.', muted: 'You are muted for now.', banned: 'This account cannot use chat.',
  disabled: 'That part of chat is switched off.', auth_required: 'Sign in to write in chat.',
  pm_refused: 'That player cannot get messages right now.', you_blocked: 'You blocked that player. Unblock them in the ... menu to write.',
  pm_new_account: 'New accounts can send private messages after 30 minutes. Public campus chat works right away.',
  report_auth: 'Reporting that line needs a signed-in account. You can block the player instead.',
  not_found: 'That player is not around.', limit: 'Your block list is full.', server: 'Something went wrong on the server. Try again.', unknown: 'Something went wrong. Try again.',
};

const hue = (s) => { let x = 2166136261; const t = String(s || ''); for (let i = 0; i < t.length; i++) { x ^= t.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0) % 360; };
const nameColor = (key) => `hsl(${hue(key)} 72% 74%)`;
const when = (ts) => { const n = Number(ts); if (!Number.isFinite(n) || n <= 0) return ''; try { return new Date(n < 1e12 ? n * 1000 : n).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

export function createChat(api, { onTyping, onModalChange, onToast, moba = CHAT_BOX, now = () => performance.now() } = {}) {
  const root = h('div', 'chat'); root.hidden = true;
  if (moba) root.classList.add('is-moba');
  const watch = createNetWatch(api);

  // ---- state
  let feat = { chat: false, pm: false, stream: false };
  // always: on screen all the time (see the top of this file); it follows features.chat in update()
  // collapsed: folded to the bar; while always, that is the phone's strip (last lines only) and never a desktop chat
  const storedCollapsed = () => (storageGet(KEY) ? storageGet(KEY) === 'closed' : !!api.isMobile);
  let always = false;
  let tab = 'campus', collapsed = storedCollapsed();
  let active = false, feedClock = 0, lastFeedKey = ''; // MOBA chat box state (when moba is true)
  const stamp = () => now();
  const logs = { campus: [], near: [], all: [] }; // all: campus and nearby in arrival order (the Campus view and the strip)
  const convs = new Map();                 // pid -> { pid, name, items: [], unread }
  let convView = null;                      // pid of the open thread
  const unread = { campus: 0, near: 0 };
  let blocked = new Set();
  const blockedIds = new Set();             // live player ids blocked before their account pid was known
  const names = new Map();                  // pid -> last seen name
  const idToPid = new Map();                // online player id -> account pid, learned from chat lines
  let selected = null;                      // { m, ch } message whose action bar is open
  let confirmDelete = false;               // the menu's "Delete my account" asks once more
  let menuOpen = false, pmPref = 'everyone', selfMuted = false, guestMuted = false, lastAuthAccount = null, lastSend = 0, lastPreview = '', rafId = 0, typing = false, logSeq = 0;

  // ---- DOM
  // MOBA passive layer (used only when moba is true): fading recent lines (pointer-events: none) + tiny corner trigger
  const feed = h('div', 'chat-feed'); feed.setAttribute('aria-live', 'polite'); feed.setAttribute('aria-atomic', 'false'); feed.hidden = true;
  const mobaBtn = h('button', 'chat-moba-btn'); mobaBtn.type = 'button'; mobaBtn.setAttribute('aria-label', 'Open chat'); mobaBtn.hidden = !moba;
  const mobaIcon = h('span', 'chat-moba-ic'); mobaIcon.innerHTML = ICONS.chat;
  const mobaLbl = h('span', 'chat-moba-lbl', api.isMobile ? 'Chat' : 'Enter');
  const mobaMuteTag = h('span', 'chat-moba-muted', 'Muted'); mobaMuteTag.hidden = true;
  const mobaBadge = h('span', 'badge'); mobaBadge.hidden = true;
  mobaBtn.append(mobaIcon, mobaLbl, mobaMuteTag, mobaBadge);
  noStickyFocus(mobaBtn);

  // the folded bar: "Chat" and a one-line preview; while always on screen it is the phone's strip instead: the last lines
  // (same .chat-line markup as the log). One tap opens the full panel either way.
  const bar = h('button', 'chat-bar'); bar.type = 'button'; bar.setAttribute('aria-label', 'Open chat');
  const barIcon = h('span', 'chat-bar-ic'); barIcon.innerHTML = ICONS.chat;
  const barTitle = h('span', 'chat-bar-t', 'Chat');
  const barBadge = h('span', 'badge'); barBadge.hidden = true;
  const barPrev = h('span', 'chat-bar-prev');
  const strip = h('span', 'chat-strip'); strip.setAttribute('aria-hidden', 'true'); strip.hidden = true; // the log (role=log) announces the lines
  const barChev = h('span', 'chat-bar-chev'); barChev.innerHTML = ICONS.chevUp;
  bar.append(barIcon, barTitle, strip, barBadge, barPrev, barChev);
  noStickyFocus(bar);

  const panel = h('div', 'chat-panel');
  const head = h('div', 'chat-head');
  const tabsEl = h('div', 'chat-tabs'); tabsEl.setAttribute('role', 'tablist');
  const tabBtns = {};
  for (const k of ['campus', 'near', 'messages']) {
    const b = h('button', 'chat-tab'); b.type = 'button'; b.setAttribute('role', 'tab'); b.title = TAB_TITLE[k];
    b.append(h('span', null, tabLabel(k, moba)), Object.assign(h('span', 'badge'), { hidden: true }));
    b.addEventListener('click', () => setTab(k));
    tabBtns[k] = b; tabsEl.append(b);
  }
  const muteBtn = h('button', 'icon-btn chat-ico chat-mute-btn'); muteBtn.type = 'button'; muteBtn.innerHTML = MUTE_ICON; muteBtn.setAttribute('aria-label', 'Mute chat'); muteBtn.title = 'Mute public chat'; muteBtn.hidden = !moba;
  const menuBtn = h('button', 'icon-btn chat-ico'); menuBtn.type = 'button'; menuBtn.innerHTML = ICONS.more; menuBtn.setAttribute('aria-label', 'Chat settings, blocked players');
  // folds the chat to its bar; while always on screen: phones only, back to the strip (a desktop chat has no fold)
  const foldBtn = h('button', 'icon-btn chat-ico'); foldBtn.type = 'button'; foldBtn.innerHTML = moba ? ICONS.close : ICONS.chevDown; foldBtn.setAttribute('aria-label', moba ? 'Close chat (Esc)' : 'Collapse chat');
  noStickyFocus(muteBtn); noStickyFocus(menuBtn); noStickyFocus(foldBtn);
  const chTag = h('span', 'chat-ch', 'CH1'); chTag.title = 'Channel 1: the one shared campus'; // shown in the Adventurer interface tone only
  head.append(chTag, tabsEl, muteBtn, menuBtn, foldBtn);

  const notice = h('div', 'chat-notice');
  const noticeIc = h('span', 'chat-notice-ic'); noticeIc.innerHTML = ICONS.info;
  notice.append(noticeIc, h('span', null, moba ? 'Chat is logged · Abuse gets you banned.' : 'Chat is logged. Abuse gets you banned. Be kind.'));

  const body = h('div', 'chat-body');
  const log = h('div', 'chat-log allow-scroll'); log.setAttribute('role', 'log'); log.setAttribute('aria-live', 'polite');
  const menu = h('div', 'chat-menu allow-scroll'); menu.hidden = true;
  body.append(log, menu);

  const foot = h('div', 'chat-foot');
  const form = h('form', 'chat-form'); form.noValidate = true;
  const chPill = h('button', 'chat-ch-pill', 'All'); chPill.type = 'button'; chPill.title = 'Switch channel (Tab)'; chPill.hidden = !moba;
  noStickyFocus(chPill);
  const input = h('input', 'chat-input'); input.type = 'text'; input.maxLength = MAX_LEN; input.autocomplete = 'off'; input.spellcheck = true;
  input.setAttribute('autocapitalize', 'sentences'); input.enterKeyHint = 'send'; input.setAttribute('aria-label', 'Chat message');
  const sendBtn = h('button', 'icon-btn chat-send'); sendBtn.type = 'submit'; sendBtn.innerHTML = ICONS.send; sendBtn.setAttribute('aria-label', 'Send');
  form.append(chPill, input, sendBtn);
  const guestBar = h('div', 'chat-guest');
  const guestTxt = h('span', 'chat-guest-t', moba ? 'Sign in with UNR email to chat.' : 'Real people write here. Sign in with your UNR email.');
  const guestBtn = h('button', 'btn btn-primary btn-sm chat-signin', moba ? 'Sign in' : 'Sign in to write'); guestBtn.type = 'button';
  guestBar.append(guestTxt, guestBtn);
  const actions = h('div', 'chat-actions');
  // quick phrases and emotes: how guests (and everyone while typing is off) take part
  const quick = h('div', 'chat-quick');
  const calm = h('div', 'chat-calm', CALM_LINE);
  const quickRow = h('div', 'chat-quick-row allow-scroll'); quickRow.setAttribute('role', 'group'); quickRow.setAttribute('aria-label', 'Quick phrases and emotes');
  quick.append(calm, quickRow);
  foot.append(form, guestBar, quick, actions);
  isolateKeys(input);

  panel.append(head, notice, body, foot);
  root.append(feed, mobaBtn, bar, panel);
  // Campus Guide reply card: one stable element (never rebuilt by the feed), above the pill / the strip
  const guideCard = h('div', 'chat-guide-card'); guideCard.hidden = true; guideCard.setAttribute('role', 'status');
  let guideCardM = null, guideCardUntil = 0;

  const signIn = createSignIn(api, { onChange: () => modalChanged(), onDone: (msg) => { onSignedIn(msg); }, keepPlaying: true, onToast: (t, o) => { if (onToast) onToast(t, o); } });
  const unrChestCopy = import.meta?.env?.VITE_UNR_CHEST === '1'
    ? 'UNR email verified! UNR Verification Chest added to your Bag.'
    : 'UNR email verified! Nevada Navy & Silver outfit unlocked.';
  const unrVerify = createUnrVerifyModal(api, { onChange: () => modalChanged(), onDone: () => { if (onToast) onToast(unrChestCopy); render(); } });
  const report = createReport(api, { onChange: () => modalChanged(), onSent: () => { selected = null; render(); if (onToast) onToast('Report sent. A moderator will look at it.'); } });

  // ---- helpers
  const net = () => watch.net || api.net || null;
  const account = () => { const n = net(); return (n && n.auth && n.auth.account) || lastAuthAccount || null; };
  const signedIn = () => !!account();
  const canSignIn = () => !!(feat.chat || feat.pm || signinAvailable(api));
  const chatOn = () => !!feat.chat, pmOn = () => !!feat.pm, readOn = () => !!(feat.chat || feat.stream);
  const availTabs = () => [...(readOn() ? ['campus', 'near'] : []), ...(pmOn() ? ['messages'] : [])];
  const isSelf = (from) => { if (!from) return false; const n = net(), a = account(); return (n && n.selfId != null && from.id === n.selfId) || (a && from.pid && from.pid === a.pid); };
  const online = () => { const n = net(); return !!n && n.state === 'online'; };
  const totalUnread = () => unread.campus + unread.near + [...convs.values()].reduce((s, c) => s + c.unread, 0);
  const msgUnread = () => [...convs.values()].reduce((s, c) => s + c.unread, 0);
  const isMuted = () => (signedIn() ? selfMuted : guestMuted);
  function setMuted(on, { quiet = false } = {}) {
    on = !!on;
    if (signedIn()) {
      const fn = net()?.chat?.setSelfMute;
      let ok = false;
      try { ok = typeof fn === 'function' ? fn.call(net().chat, on) !== false : false; } catch { ok = false; }
      if (!ok) { if (!quiet) sendBlocked('unknown'); return false; }
      selfMuted = on;
    } else {
      guestMuted = on;
    }
    if (!quiet) showNoticeLine(on ? 'Chat muted. Public chat is hidden until you unmute.' : 'Chat unmuted.');
    render();
    return true;
  }
  function modalChanged() { if (onModalChange) onModalChange(); }
  function sysLine(text, ch) { const l = { sys: true, text, ts: Date.now(), _seq: ++logSeq, _seenAt: stamp() }; (ch ? [ch] : ['campus', 'near']).forEach((c) => pushLog(c, l)); }
  const trim = (a) => { if (a.length > MAX_LINES) a.splice(0, a.length - MAX_LINES); };
  function cmpMsg(a, b) {
    const ta = Number(a.ts) || 0, tb = Number(b.ts) || 0;
    if (ta !== tb) return ta - tb;
    const ha = Number.isInteger(a.id) ? 0 : 1, hb = Number.isInteger(b.id) ? 0 : 1;
    if (ha !== hb) return ha - hb;
    if (ha === 0 && a.id !== b.id) return a.id - b.id;
    return (a._seq || 0) - (b._seq || 0);
  }
  function mergeLog(existing, incoming) {
    const have = new Set(existing.map((x) => x.id).filter((x) => x != null));
    const fresh = [];
    for (const x of incoming) {
      if (x.id != null) {
        if (have.has(x.id)) continue;
        have.add(x.id);
      }
      fresh.push(x);
    }
    if (!fresh.length) return existing;
    const combined = [...existing, ...fresh];
    combined.sort(cmpMsg);
    return combined.slice(-MAX_LINES);
  }
  function pushLog(ch, m) {
    const a = logs[ch]; if (!a || ch === 'all') return;
    if (!m._seq) m._seq = ++logSeq;
    a.push(m); trim(a);
    if (logs.all[logs.all.length - 1] !== m) { if (!m.sys) m.ch = ch; logs.all.push(m); trim(logs.all); } // a system line for both channels shows once
  }
  // is a new line of this channel on screen right now? Then it is not unread. Always on screen: the strip shows both
  // channels and the Campus view carries Nearby; MOBA passive feed floats both channels too.
  const onScreen = (ch) => (moba ? (!active || tab === ch || (tab === 'campus' && ch === 'near')) : (always ? collapsed || tab === ch || (tab === 'campus' && ch === 'near') : !collapsed && tab === ch));
  const shown = (m) => m.sys || m.guide || ((!m.pmPid || !blocked.has(m.pmPid)) && (!m.from.pid || !blocked.has(m.from.pid)) && (m.from.pid || !Number.isInteger(m.from.id) || !blockedIds.has(m.from.id)));
  function schedule() { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; render(); }); }
  function showNoticeLine(text) {
    if (tab === 'messages' && convView && convs.has(convView)) convs.get(convView).items.push({ sys: true, text, ts: Date.now(), _seq: ++logSeq, _seenAt: stamp() });
    else sysLine(text, tab === 'near' ? 'near' : 'campus');
    schedule();
  }
  function sendBlocked(code) { showNoticeLine(ERR_TEXT[code] || ERR_TEXT.unknown); }

  // ---- state changes
  function setActive(v) {
    if (!moba) { setCollapsed(!v); return; }
    const next = !!v;
    if (active === next && !next) return;
    active = next;
    if (!active) {
      selected = null; menuOpen = false; confirmDelete = false;
      if (typing) input.blur();
      lastFeedKey = '';
    } else {
      if (tab !== 'messages') { unread[tab] = 0; if (tab === 'campus') unread.near = 0; }
      else if (convView && convs.get(convView)) convs.get(convView).unread = 0;
    }
    render();
    if (active) scrollEnd();
  }
  function setCollapsed(v) {
    if (moba) { setActive(!v); return; }
    if (always && !api.isMobile) v = false; // always on screen: a desktop chat stays open
    collapsed = !!v; if (!always) storageSet(KEY, v ? 'closed' : 'open');
    if (!v) { if (tab !== 'messages') unread[tab] = 0; else if (convView && convs.get(convView)) convs.get(convView).unread = 0; }
    if (v && typing) input.blur();
    render(); if (!v) scrollEnd();
  }
  function setTab(k) {
    if (!availTabs().includes(k)) return;
    tab = k; selected = null; menuOpen = false;
    if (k !== 'messages') { unread[k] = 0; if (moba && k === 'campus') unread.near = 0; }
    else if (convView && convs.get(convView)) convs.get(convView).unread = 0;
    render(); scrollEnd();
  }
  function openConv(pid, name, { focus = true } = {}) {
    if (!pid) return;
    if (name && !String(pid).startsWith('id:')) names.set(pid, name);
    if (!convs.has(pid)) convs.set(pid, { pid, name: name || names.get(pid) || 'Player', items: [], unread: 0 });
    convView = pid; tab = 'messages'; selected = null; menuOpen = false;
    if (moba) active = true;
    else { collapsed = false; if (!always) storageSet(KEY, 'open'); }
    convs.get(pid).unread = 0;
    render(); scrollEnd(); if (focus) setTimeout(() => input.focus({ preventScroll: true }), 40);
  }
  function onSignedIn(msg) {
    const a = (msg && msg.account) || (net() && net().auth && net().auth.account) || null;
    if (a) {
      lastAuthAccount = a;
      if (a.pmPref === 'everyone' || a.pmPref === 'nobody') pmPref = a.pmPref;
      if (typeof a.selfMuted === 'boolean') selfMuted = a.selfMuted;
    }
    if (onToast) onToast(a && a.name ? 'Signed in as ' + clip(a.name, 30) : 'Signed in');
    render();
  }

  // ---- incoming
  function addChat(msg) {
    if (!msg || (msg.ch !== 'campus' && msg.ch !== 'near') || typeof msg.text !== 'string') return;
    const from = msg.from || {};
    if (from.pid && from.name) names.set(from.pid, from.name);
    if (from.pid && Number.isInteger(from.id)) idToPid.set(from.id, from.pid);
    if (from.pid && blocked.has(from.pid)) return;
    const self = isSelf(from);
    if (!self && isMuted()) return;
    const m = { id: msg.id, from: { id: from.id, pid: from.pid, name: clip(from.name || 'Player', 40), verified: from.verified === true }, text: clip(msg.text, 400), ts: msg.ts || Date.now(), self, _seq: ++logSeq, _seenAt: stamp() };
    pushLog(msg.ch, m);
    if (!m.self && !onScreen(msg.ch)) unread[msg.ch]++;
    lastPreview = m.from.name + ': ' + m.text;
    schedule();
  }
  function addPM(msg, fromHistory) {
    if (!msg || typeof msg.text !== 'string') return;
    const a = account(), me = a && a.pid;
    const from = msg.from || {}, to = msg.to || {};
    const mine = !!me && from.pid === me;
    const other = mine ? to.pid : from.pid;
    if (!other) return;
    if (!mine && blocked.has(other)) return;
    if (!mine && from.name) names.set(other, from.name); else if (mine && to.name) names.set(other, to.name);
    let c = convs.get(other);
    // our message to a player by live id: the server's echo to this socket carries our request id and names the
    // account; that thread moves to it, or merges into the thread we already have with that account
    if (mine && typeof msg.ref === 'string') {
      const pend = [...convs.values()].find((x) => x.playerId != null && x.ref === msg.ref);
      if (pend) {
        const oldKey = pend.pid;
        convs.delete(oldKey);
        names.delete(oldKey);
        if (c) { for (const it of pend.items) if (!c.items.some((x) => x.id != null && x.id === it.id)) c.items.push(it); }
        else { pend.pid = other; delete pend.playerId; delete pend.ref; c = pend; convs.set(other, c); }
        c.name = clip(to.name || c.name, 40); // the name the server gives the account now
        if (convView === oldKey) convView = other;
      }
    }
    if (!c) { c = { pid: other, name: mine ? clip(to.name || names.get(other) || 'Player', 40) : clip(from.name || names.get(other) || 'Player', 40), items: [], unread: 0 }; convs.set(other, c); }
    if (!mine && from.name) c.name = clip(from.name, 40); else if (mine && to.name) c.name = clip(to.name, 40);
    if (c.items.some((x) => x.id != null && x.id === msg.id)) return;
    const pmItem = { id: msg.id, from: { pid: from.pid, name: clip(from.name || c.name, 40), verified: from.verified === true }, text: clip(msg.text, 400), ts: msg.ts || Date.now(), self: mine, _seq: ++logSeq };
    c.items.push(pmItem);
    if (fromHistory) c.items.sort(cmpMsg);
    if (c.items.length > MAX_LINES) c.items.splice(0, c.items.length - MAX_LINES);
    const closed = moba ? !active : collapsed;
    if (!mine && !fromHistory && (closed || tab !== 'messages' || convView !== other)) c.unread++;
    if (!mine && !fromHistory) lastPreview = c.name + ' (private): ' + clip(msg.text, 60);
    if (moba && !fromHistory) {
      logs.all.push({
        id: 'pm:' + (msg.id != null ? msg.id : ++logSeq),
        ch: 'pm',
        pmPid: other,
        pmName: c.name,
        from: { pid: mine ? me : other, name: mine ? 'To ' + c.name : c.name, verified: !mine && from.verified === true },
        text: clip(msg.text, 400),
        ts: pmItem.ts,
        self: mine,
        _seq: ++logSeq,
        _seenAt: stamp(),
      });
      trim(logs.all);
    }
    schedule();
  }
  // quick phrases: players nearby (net 'phrase') show as lines in Nearby; our own phrase is echoed locally under our name
  function addPhraseLine(m, ch) {
    if (m._seenAt == null) m._seenAt = stamp();
    pushLog(ch, m);
    if (!m.self && !onScreen(ch)) unread[ch]++;
    lastPreview = m.from.name + ': ' + m.text;
    schedule();
  }
  watch.on('phrase', (d) => {
    if (!d || typeof d.text !== 'string' || !d.text) return;
    const n = net(); if (n && d.id != null && d.id === n.selfId) return; // our own phrase is echoed in echoPhrase()
    const p = d.player || {};
    const pid = p.pid || (Number.isInteger(d.id) && idToPid.get(d.id)) || null;
    if (pid && blocked.has(pid)) return;
    if (Number.isInteger(d.id) && blockedIds.has(d.id)) return;
    if (isMuted()) return;
    addPhraseLine({ id: null, from: { id: Number.isInteger(d.id) ? d.id : null, pid, name: clip(p.name || 'Player', 40) }, text: clip(d.text, 120), ts: Date.now(), self: false, phrase: true }, 'near');
  });
  watch.on('leave', (p) => {
    const id = p && Number.isInteger(p.id) ? p.id : null;
    if (id == null) return;
    idToPid.delete(id);
    blockedIds.delete(id);
  });
  let lastEcho = 0;
  function echoPhrase(i) {
    if (!readOn() || !Number.isInteger(i) || !api.phrases || !api.phrases[i]) return;
    const t = performance.now(); if (t - lastEcho < 250) return; lastEcho = t; // the net layer drops faster repeats too
    const n = net(); const a = account();
    const ch = tab === 'campus' ? 'campus' : 'near';
    addPhraseLine({ id: null, from: { id: n ? n.selfId : null, pid: a ? a.pid : null, name: clip((a && a.name) || (n && n.name) || 'You', 40) }, text: clip(api.phrases[i], 120), ts: Date.now(), self: true, phrase: true }, ch);
    if (!collapsed && !root.hidden) scrollEnd();
  }
  // every way of saying a phrase (this row, the wheel, the quick bar) goes through api.phrase: echo it from there
  function hookPhrase() {
    if (typeof api.phrase !== 'function' || api.phrase.__chatHook) return;
    const orig = api.phrase;
    const f = function (i) { const r = orig.apply(this, arguments); echoPhrase(i); return r; };
    f.__chatHook = true; api.phrase = f;
  }
  hookPhrase();
  watch.on('chat', addChat);
  watch.on('pm', (m) => addPM(m, false));
  watch.on('sys', (m) => { if (m && typeof m.text === 'string' && !/chat is logged/i.test(m.text)) { sysLine(clip(m.text, 300)); schedule(); } });
  watch.on('blocked', (m) => { blocked = new Set((m && Array.isArray(m.ids) ? m.ids : []).filter((x) => x != null)); for (const ch of ['campus', 'near', 'all']) logs[ch] = logs[ch].filter((x) => x.sys || ((!x.pmPid || !blocked.has(x.pmPid)) && (!x.from.pid || !blocked.has(x.from.pid)))); for (const pid of blocked) convs.delete(pid); if (convView && blocked.has(convView)) convView = null; if (selected && selected.m && selected.m.from && selected.m.from.pid && blocked.has(selected.m.from.pid)) selected = null; lastFeedKey = ''; schedule(); });
  watch.on('history', (m) => {
    if (!m || !Array.isArray(m.items)) return;
    if (m.ch === 'campus' || m.ch === 'near') {
      const add = [];
      for (const it of m.items) {
        if (!it || typeof it.text !== 'string') continue;
        const f = it.from || {}; if (f.pid && blocked.has(f.pid)) continue;
        if (f.pid && f.name) names.set(f.pid, f.name);
        const self = isSelf(f);
        if (!self && isMuted()) continue;
        add.push({ id: it.id, ch: m.ch, from: { id: f.id, pid: f.pid, name: clip(f.name || 'Player', 40), verified: f.verified === true }, text: clip(it.text, 400), ts: it.ts || Date.now(), self, _seq: ++logSeq });
      }
      if (moba && add.length) {
        const s = stamp();
        for (const it of add.slice(-3)) it._seenAt = s;
      }
      logs[m.ch] = mergeLog(logs[m.ch], add);
      logs.all = mergeLog(logs.all, add);
      if (!lastPreview && logs.all.length) { const l = logs.all[logs.all.length - 1]; if (!l.sys) lastPreview = l.from.name + ': ' + l.text; }
    } else for (const it of m.items) addPM(it, true);
    schedule();
  });
  // Nothing of an account stays on a page that left it (sign-out here or anywhere, a revoked session, deletion). Safe to
  // run twice.
  function forgetAccount() {
    lastAuthAccount = null; convView = null; convs.clear(); confirmDelete = false; pmPref = 'everyone'; selfMuted = false; guestMuted = false; if (tab === 'messages') tab = availTabs()[0] || 'campus';
    if (moba) active = false;
    // what this account was shown (real people's free text) is not a guest's to keep: start again from guest history
    logs.campus = []; logs.near = []; logs.all = []; lastPreview = ''; selected = null; idToPid.clear(); unread.campus = unread.near = 0; askedHistory = '';
    strip.textContent = ''; log.textContent = ''; menu.textContent = ''; barPrev.textContent = ''; actions.textContent = ''; feed.textContent = ''; feed.hidden = true; lastFeedKey = '';
    // and nothing else of the account: an open report about a line it saw, the composer, names and its block list (the
    // guest's own blocks come back from the server in the 'blocked' message that follows its signed_out)
    report.reset(); input.value = ''; names.clear(); blocked = new Set(); blockedIds.clear(); menuOpen = false;
    if (typing) input.blur();
    if (guideCardM) hideGuideCard(); // the Campus Guide card answered this account's question
  }
  watch.on('auth', (m) => {
    if (!m) return;
    if (m.state === 'signed_in') {
      if (m.account) lastAuthAccount = m.account;
      if (m.account && (m.account.pmPref === 'everyone' || m.account.pmPref === 'nobody')) pmPref = m.account.pmPref;
      if (m.account && typeof m.account.selfMuted === 'boolean') selfMuted = m.account.selfMuted;
    }
    if (m.state === 'signed_out') {
      // Every signed_out forgets (it is safe to run twice): Sign out on this page (link.logout: local, at once, also
      // while disconnected), and again the server's answer to it. What the server sent in between was the account's
      // and never got here (link.js drops it); the guest's history is asked for afresh (issue #176; review, Opus)
      forgetAccount();
      unrVerify.close();
      if (m.reason === 'deleted') { menuOpen = false; if (onToast) onToast('Your account is deleted. You are playing as a guest.'); }
    }
    if (m.state === 'error' && !signIn.isOpen) sysLine(authErrorText(m), 'campus');
    signIn.onAuth(m);
    schedule();
  });
  watch.on('unr_verify', (m) => { unrVerify.onUnrVerify(m); });
  // always on screen follows the chat switch, wherever the features arrive (the link's event or the frame's look):
  // on -> a desktop chat opens for good and a phone rests as the strip; off -> back to the remembered open/closed.
  // It is set in the same step as `feat`: a render or a _collapse() between the two never sees chat on with `always`
  // still off, so nothing is stored as "closed" in between (review of #163, Neon, wave 2). -> true when it changed
  function syncAlways(on) {
    if (always === !!on) return false;
    always = !!on; collapsed = always ? !!api.isMobile : storedCollapsed();
    if (typing && collapsed) input.blur();
    return true;
  }
  watch.on('features', (f) => { const n = net(); const ff = (n && n.features) || f; if (ff) { feat = toFeat(ff); syncAlways(feat.chat); } schedule(); });
  watch.on('student', () => schedule()); // PLAY_FIRST: a visitor's words follow the server's student frame
  watch.on('err', (m) => {
    // errand_* errors belong to the errands client (its disabled marker / code toast) — never a chat line, so a
    // PROF_ERRANDS=0 server's { code: 'disabled', m: 'errand_hello' } never flashes "That part of chat is switched off."
    if (typeof m?.m === 'string' && m.m.startsWith('errand_')) return;
    const code = m && m.code ? String(m.code) : '';
    // report first: a guest's refused report says what to do instead (launch review, Neon L2), not "sign in to write"
    if (code === 'auth_required' && m && m.ref === 'report') { sendBlocked('report_auth'); return; }
    if (code === 'auth_required' && !signedIn()) { sendBlocked(code); return; }
    // the account has not accepted the current terms yet: show them, and accept for this account
    if (code === 'terms_required') { if (!signIn.isOpen) signIn.openAccept((c) => { try { net() && net().auth && net().auth.acceptTerms(c); } catch { /* offline */ } }); return; }
    if (code === 'pm_new_account') {
      const minsLeft = Number.isFinite(m?.retryS) ? Math.max(1, Math.ceil(m.retryS / 60)) : 30;
      showNoticeLine(`New accounts can send private messages after 30 minutes (about ${minsLeft} ${minsLeft === 1 ? 'minute' : 'minutes'} left). Public campus chat works right away.`);
      return;
    }
    if (ERR_TEXT[code] && code !== 'unknown') sendBlocked(code);
  });
  // pref / reported may arrive as 'pref' or 'message'
  const onPref = (m) => {
    if (!m || !signedIn()) return;
    let changed = false;
    if (m.pmPref === 'everyone' || m.pmPref === 'nobody') { pmPref = m.pmPref; changed = true; }
    if (typeof m.selfMuted === 'boolean') { selfMuted = m.selfMuted; changed = true; }
    if (changed) schedule();
  };
  watch.on('pref', onPref);
  watch.on('message', (m) => { if (m && m.t === 'pref') onPref(m); });

  // ---- actions
  function whisperCandidates(n) {
    const me = account()?.pid || null;
    const byKey = new Map();
    const liveNames = new Set();
    const seenPids = new Set();
    // Live online players are always addressed by { playerId } + ref (never via cached idToPid), so socket ID reuse
    // or an account switch on that socket can never misdirect a private message to a previous account (matches messagePlayer).
    if (n && n.players && typeof n.players.values === 'function') {
      for (const p of n.players.values()) {
        if (!p || p.id === n.selfId) continue;
        if (p.pid && me && p.pid === me) continue;
        const name = clip(p.name || '', 40).trim();
        if (!name) continue;
        liveNames.add(name.toLowerCase());
        byKey.set('id:' + p.id, { pid: null, playerId: p.id, name, blocked: blockedIds.has(p.id) || !!(p.pid && blocked.has(p.pid)) });
      }
    }
    for (const c of convs.values()) {
      if (!c || c.playerId != null || !c.pid || c.pid === me || seenPids.has(c.pid)) continue;
      const name = clip(c.name || '', 40).trim();
      if (!name || liveNames.has(name.toLowerCase())) continue;
      seenPids.add(c.pid);
      byKey.set('pid:' + c.pid, { pid: c.pid, playerId: null, name, blocked: blocked.has(c.pid) });
    }
    for (const [pid, nm] of names.entries()) {
      if (!pid || String(pid).startsWith('id:') || pid === me || seenPids.has(pid)) continue;
      const name = clip(nm || '', 40).trim();
      if (!name || liveNames.has(name.toLowerCase())) continue;
      seenPids.add(pid);
      byKey.set('pid:' + pid, { pid, playerId: null, name, blocked: blocked.has(pid) });
    }
    return [...byKey.values()];
  }
  function sendSlashWhisper(arg, n) {
    if (!pmOn()) { sendBlocked('disabled'); return false; }
    if (!signedIn()) { sendBlocked('auth_required'); return false; }
    if (!arg) { showNoticeLine('Usage: /w <name> <message>'); return false; }
    const low = arg.toLowerCase();
    const matches = whisperCandidates(n).filter((c) => low.startsWith(c.name.toLowerCase() + ' '));
    matches.sort((a, b) => b.name.length - a.name.length);
    if (!matches.length) { showNoticeLine('No player found with that name. Use /w <name> <message>.'); return false; }
    if (matches.length > 1 && matches[0].name.length === matches[1].name.length) {
      showNoticeLine('More than one player has that name. Click their message or avatar to whisper.'); return false;
    }
    const target = matches[0];
    if (target.blocked) { sendBlocked('you_blocked'); return false; }
    const body = arg.slice(target.name.length).trim().slice(0, MAX_LEN);
    if (!body) { sendBlocked('empty'); return false; }
    if (target.playerId != null) {
      const live = n.players && n.players.get ? n.players.get(target.playerId) : null;
      if (!live || clip(live.name || '', 40).trim() !== target.name) { sendBlocked('not_found'); return false; }
      const now = performance.now(); if (now - lastSend < 600) { sendBlocked('rate'); return false; } lastSend = now;
      let c = [...convs.values()].find((x) => x.playerId === target.playerId && x.name === target.name);
      const created = !c;
      if (!c) {
        const ref = 'w' + Math.random().toString(36).slice(2, 12);
        c = { pid: 'id:' + target.playerId + ':' + ref, playerId: target.playerId, ref, name: target.name, items: [], unread: 0 };
      }
      try {
        const ok = n.chat.pm({ playerId: c.playerId }, body, c.ref);
        if (ok === false) { sendBlocked('unknown'); return false; }
        if (created) convs.set(c.pid, c);
        openConv(c.pid, c.name);
        return true;
      } catch { sendBlocked('unknown'); return false; }
    }
    const now = performance.now(); if (now - lastSend < 600) { sendBlocked('rate'); return false; } lastSend = now;
    try {
      const ok = n.chat.pm(target.pid, body);
      if (ok === false) { sendBlocked('unknown'); return false; }
      openConv(target.pid, target.name);
      return true;
    } catch { sendBlocked('unknown'); return false; }
  }
  function doSend(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return false;
    if (/^\/(?:w|whisper)(?:\s|$)/i.test(raw) && typeof api.sendWhisperCommand === 'function') return !!api.sendWhisperCommand(raw.replace(/^\/whisper(?=\s|$)/i, '/w'));
    const n = net(); if (!n || !n.chat) return false;
    const slash = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(raw);
    if (slash) {
      const cmd = slash[1].toLowerCase(), arg = (slash[2] || '').trim();
      if (cmd === 'w' || cmd === 'whisper') return sendSlashWhisper(arg, n);
      if (cmd === 'mute') { if (!readOn()) { sendBlocked('disabled'); return false; } return setMuted(!isMuted()) ? 'keep' : false; }
      if (cmd === 'all' || cmd === 'campus' || cmd === 'near' || cmd === 'nearby') {
        const targetCh = (cmd === 'near' || cmd === 'nearby') ? 'near' : 'campus';
        if (availTabs().includes(targetCh) && tab !== targetCh) setTab(targetCh);
        if (!arg) return 'keep';
        if (!chatOn()) { sendBlocked('disabled'); return false; }
        if (!signedIn()) { sendBlocked('auth_required'); return false; }
        const now = performance.now(); if (now - lastSend < 600) { sendBlocked('rate'); return false; } lastSend = now;
        try { const ok = n.chat.send(targetCh, arg.slice(0, MAX_LEN)); if (ok === false) { sendBlocked('unknown'); return false; } return true; }
        catch { sendBlocked('unknown'); return false; }
      }
    }
    const t = raw.slice(0, MAX_LEN);
    const now = performance.now(); if (now - lastSend < 600) { sendBlocked('rate'); return false; } lastSend = now;
    try {
      const cv = convView && convs.get(convView);
      if (tab === 'messages' && cv && cv.playerId != null) {
        // a thread by live id: only while that same player (id and name) is still here; an id can be reused later
        const live = n.players && n.players.get ? n.players.get(cv.playerId) : null;
        if (!live || clip(live.name || '', 40).trim() !== cv.name) { sendBlocked('not_found'); return false; }
      }
      const ok = tab === 'messages' ? (cv ? (cv.playerId != null ? n.chat.pm({ playerId: cv.playerId }, t, cv.ref) : n.chat.pm(convView, t)) : false) : n.chat.send(tab, t);
      if (ok === false) { sendBlocked('unknown'); return false; }
    } catch { sendBlocked('unknown'); return false; }
    return true;
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (moba) {
      if (!input.value.trim()) { setActive(false); return; }
      const res = doSend(input.value);
      if (res === true) { input.value = ''; setActive(false); return; }
      if (res === 'keep') input.value = '';
      input.focus({ preventScroll: true });
      return;
    }
    if (doSend(input.value)) input.value = '';
    input.focus({ preventScroll: true });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (moba) setActive(false); else input.blur(); return; }
    if (moba && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !input.value && tab !== 'messages') {
      const next = nextChannelTab(tab, availTabs());
      if (next !== tab) { e.preventDefault(); setTab(next); input.focus({ preventScroll: true }); }
    }
  });
  input.addEventListener('focus', () => { typing = true; root.classList.add('is-typing'); if (onTyping) onTyping(true); });
  input.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement === input) return; typing = false; root.classList.remove('is-typing'); if (onTyping) onTyping(false); }, 60); });
  guestBtn.addEventListener('click', () => signIn.open());
  mobaBtn.addEventListener('click', () => {
    setActive(true);
    if (signedIn() && (chatOn() || pmOn()) && !form.hidden && !api.isMobile) input.focus({ preventScroll: true });
  });
  muteBtn.addEventListener('click', () => { setMuted(!isMuted()); });
  chPill.addEventListener('click', () => {
    if (tab === 'messages') { convView = null; selected = null; render(); return; }
    const next = nextChannelTab(tab, availTabs());
    if (next !== tab) setTab(next);
    if (!form.hidden) input.focus({ preventScroll: true });
  });
  bar.addEventListener('click', () => setCollapsed(false));
  foldBtn.addEventListener('click', () => { if (moba) setActive(false); else setCollapsed(true); });
  menuBtn.addEventListener('click', () => { menuOpen = !menuOpen; selected = null; confirmDelete = false; render(); });
  log.addEventListener('pointerdown', (e) => e.stopPropagation());
  if (moba && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('pointerdown', (e) => {
      if (!active || signIn.isOpen || report.isOpen) return;
      const t = e && e.target;
      if (t && root.contains && root.contains(t)) return;
      setActive(false);
    });
  }

  // viewport for the on-screen keyboard (phones): lift the sheet above it
  const vv = window.visualViewport;
  function syncVV() { if (!vv) return; const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop); root.style.setProperty('--kb', kb.toFixed(0) + 'px'); root.style.setProperty('--vvh', vv.height.toFixed(0) + 'px'); }
  if (vv) { vv.addEventListener('resize', syncVV); vv.addEventListener('scroll', syncVV); syncVV(); }

  // ---- rendering
  function scrollEnd() { requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; }); }
  function badge(el, n) { el.hidden = !n; el.textContent = n > 99 ? '99+' : String(n || ''); }

  // a Campus Guide line: "GUIDE", the sender, the text, and a real button that runs its action (no Block/Report bar).
  // bare: no action (inside the strip, which is itself the button that opens the panel)
  function runGuide(m) { if (guideCardM === m) hideGuideCard(); try { m.action?.run?.(); } catch (e) { console.error('[chat] guide action', e); } }
  function goBtn(m) {
    const b = h('button', 'chat-guide-go', m.action.label); b.type = 'button';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); b.blur(); runGuide(m); });
    return b;
  }
  function guideEl(m, tag = 'div', bare = false) {
    const d = h(tag, 'chat-line is-guide');
    if (!bare) { const t = when(m.ts); if (t) d.append(h('span', 'chat-time', t)); }
    d.append(h('span', 'chat-guide-tag', 'GUIDE'), h('span', 'chat-name chat-guide-name', m.name), h('span', 'chat-colon', ': '), h('span', 'chat-text', m.text));
    if (m.action && !bare) d.append(goBtn(m));
    return d;
  }
  function hideGuideCard() { guideCardM = null; guideCard.hidden = true; guideCard.textContent = ''; guideCard.remove(); }
  function showGuideCard(m) {
    guideCardM = m; guideCardUntil = stamp() + GUIDE_CARD_MS;
    guideCard.textContent = '';
    const hd = h('div', 'chat-guide-card-head');
    hd.append(h('span', 'chat-guide-tag', 'GUIDE'), h('span', 'chat-name chat-guide-name', m.name));
    const x = h('button', 'chat-guide-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss');
    x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); hideGuideCard(); });
    guideCard.append(hd, x);
    for (const l of m.lines) guideCard.append(h('div', 'chat-guide-card-l', l));
    if (m.action) guideCard.append(goBtn(m));
    if (guideCard.parentNode !== root) root.insertBefore(guideCard, mobaBtn); // in the page only while it shows
    guideCard.hidden = false;
  }
  function lineEl(m, ch) {
    if (m.sys) { const d = h('div', 'chat-line is-sys'); d.append(h('span', 'chat-text', m.text)); return d; }
    if (m.guide) return guideEl(m);
    const isPmLine = moba && m.ch === 'pm';
    const d = h('div', 'chat-line' + (m.self ? ' is-self' : '') + (m.phrase ? ' is-phrase' : '') + (isPmLine ? ' is-pm' : '') + (selected && selected.m === m ? ' is-selected' : ''));
    if (m.from.pid) d.setAttribute('data-pid', String(m.from.pid)); // the MMO shell hides a blocked pid's lines (also after a rename)
    const t = when(m.ts); if (t) d.append(h('span', 'chat-time', t));
    const tag = moba ? mobaChannelTag(m, ch) : (always && ch === 'campus' && m.ch === 'near' ? 'Nearby' : '');
    if (tag) d.append(h('span', 'chat-chtag' + (tag === 'Whisper' ? ' is-pm' : ''), tag));
    const nm = h('span', 'chat-name', m.from.name); nm.style.color = isPmLine ? '#d5b8ff' : (m.self ? '#9fd0ff' : nameColor(m.from.pid || m.from.name));
    d.append(nm, h('span', 'chat-colon', ': '), h('span', 'chat-text', m.text));
    // No UNR verified check here. Only signed-in players can type, so a missing check would mark
    // every other line as a simulated person. The check stays on the name plate, the person menu
    // and the Character page, still behind VITE_VERIFIED.
    if (isPmLine && m.pmPid) {
      d.classList.add('is-tap'); d.tabIndex = 0;
      const openW = () => openConv(m.pmPid, m.pmName || m.from.name);
      d.addEventListener('click', openW);
      d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openW(); } });
    } else if (!m.self) {
      d.classList.add('is-tap'); d.tabIndex = 0;
      const pick = () => { selected = selected && selected.m === m ? null : { m, ch }; render(); };
      d.addEventListener('click', pick);
      d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pick(); } });
    }
    return d;
  }
  function renderLog() {
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    const prevTop = log.scrollTop;
    log.textContent = '';
    if (tab === 'messages') {
      if (!signedIn()) { log.append(emptyEl(visitorPlays(net()) ? chatPmTitle({ moba }) : moba ? 'Whispers need an account.' : 'Private messages need an account.', openSignupOn(net()) ? 'Sign in with your email to send and receive messages.' : 'Sign in with your UNR email to send and receive messages.')); }
      else if (!convView) {
        const list = [...convs.values()].filter((c) => !blocked.has(c.pid)).sort((a, b) => ((b.items[b.items.length - 1] || {}).ts || 0) - ((a.items[a.items.length - 1] || {}).ts || 0));
        if (!list.length) log.append(emptyEl(moba ? 'No whispers yet.' : 'No private messages yet.', moba ? 'Click a name in chat or type /w name message.' : 'Tap a name in Campus or Nearby chat, then choose Message.'));
        for (const c of list) {
          const r = h('button', 'conv-row'); r.type = 'button'; r.setAttribute('data-pid', String(c.pid));
          const av = h('span', 'conv-av', (c.name || '?').trim().charAt(0).toUpperCase() || '?'); av.style.background = nameColor(c.pid);
          const mid = h('span', 'conv-mid'); const last = c.items[c.items.length - 1];
          mid.append(h('span', 'conv-name', c.name), h('span', 'conv-prev', last ? (last.sys ? last.text : (last.self ? 'You: ' : '') + last.text) : 'No messages yet'));
          const b = h('span', 'badge'); badge(b, c.unread);
          r.append(av, mid, b);
          r.addEventListener('click', () => { convView = c.pid; c.unread = 0; render(); scrollEnd(); });
          log.append(r);
        }
      } else {
        const c = convs.get(convView);
        if (!c) { convView = null; renderLog(); return; }
        const hd = h('div', 'conv-head');
        const back = h('button', 'icon-btn chat-ico'); back.type = 'button'; back.innerHTML = ICONS.back; back.setAttribute('aria-label', moba ? 'Back to whispers' : 'Back to messages');
        back.addEventListener('click', () => { convView = null; selected = null; render(); });
        hd.append(back, h('span', 'conv-title', c.name));
        log.append(hd);
        if (!c.items.length) log.append(emptyEl('Say hello to ' + c.name + '.', ''));
        for (const m of c.items) log.append(lineEl(m, 'pm'));
      }
    } else if (!signedIn() && !feat.stream) {
      const pf = visitorPlays(net()) ? chatEmpty(net()) : null; // PLAY_FIRST (src/playfirst/copy.js)
      const e = pf ? emptyEl(pf.title, pf.line) : emptyEl('Campus chat is for signed-in players.', openSignupOn(net()) ? 'Sign in with your email to read and write. Emotes and quick phrases (G) work for everyone.' : 'Sign in with your UNR email to read and write. Emotes and quick phrases (G) work for everyone.');
      const b = h('button', 'btn btn-primary btn-sm', 'Sign in'); b.type = 'button'; b.addEventListener('click', () => signIn.open()); e.append(b);
      log.append(e);
    } else {
      const list = ((moba || always) && tab === 'campus' ? logs.all : logs[tab]).filter(shown);
      if (!list.length) log.append(emptyEl(tab === 'near' ? 'Nobody has said anything nearby.' : 'It is quiet right now.', tab === 'near' ? 'Quick phrases and chat from people within about 40 m show up here and over their heads.' : (chatOn() && signedIn() ? 'Say hi!' : 'Say hi with a quick phrase below.')));
      for (const m of list) log.append(lineEl(m, tab));
    }
    if (atBottom) log.scrollTop = log.scrollHeight; else log.scrollTop = prevTop;
  }
  function renderFeed() {
    if (!moba || active || root.hidden) { feed.hidden = true; return; }
    if (!signedIn() && !feat.stream) { feed.hidden = true; feed.textContent = ''; lastFeedKey = ''; return; }
    const items = passiveLines(logs.all, stamp(), { max: api.isMobile ? PASSIVE_MAX_MOBILE : PASSIVE_MAX_DESKTOP, filter: (m) => shown(m) && !m.guide }); // guide lines are the card above the pill
    const key = items.map((x) => x.item._seq + ':' + Math.round(x.opacity * 20)).join('|');
    if (key === lastFeedKey) { feed.hidden = !items.length; return; }
    lastFeedKey = key;
    feed.textContent = '';
    for (const { item: m, opacity } of items) {
      const isPmLine = m.ch === 'pm';
      const d = h('div', 'chat-line' + (m.sys ? ' is-sys' : '') + (m.self ? ' is-self' : '') + (m.phrase ? ' is-phrase' : '') + (isPmLine ? ' is-pm' : ''));
      d.style.opacity = opacity.toFixed(2);
      if (!m.sys && m.from.pid) d.setAttribute('data-pid', String(m.from.pid));
      if (!m.sys) {
        const tag = mobaChannelTag(m, 'campus');
        if (tag) d.append(h('span', 'chat-chtag' + (tag === 'Whisper' ? ' is-pm' : ''), tag));
        const nm = h('span', 'chat-name', m.from.name); nm.style.color = isPmLine ? '#d5b8ff' : (m.self ? '#9fd0ff' : nameColor(m.from.pid || m.from.name));
        d.append(nm, h('span', 'chat-colon', ': '));
      }
      d.append(h('span', 'chat-text', m.text));
      feed.append(d);
    }
    feed.hidden = !items.length;
  }
  // the phone's strip: the last lines of Campus and Nearby, one line each, the same markup as the log (so every rule that
  // hides a blocked person's line hides it here too), never interactive (the whole strip is the button that opens the panel)
  function renderStrip() {
    strip.textContent = '';
    // lines are for signed-in players only (chat on, the stream off): a guest's strip shows none, as its log does
    if (!signedIn() && !feat.stream) { strip.append(h('span', 'chat-line chat-strip-empty', 'Chat')); return; }
    for (const m of logs.all.filter(shown).slice(-STRIP_LINES)) {
      if (m.guide) { strip.append(guideEl(m, 'span', true)); continue; }
      const d = h('span', 'chat-line' + (m.sys ? ' is-sys' : '') + (m.self ? ' is-self' : '') + (m.phrase ? ' is-phrase' : ''));
      if (!m.sys && m.from.pid) d.setAttribute('data-pid', String(m.from.pid));
      if (!m.sys) {
        if (m.ch === 'near') d.append(h('span', 'chat-chtag', 'Nearby'));
        const nm = h('span', 'chat-name', m.from.name); nm.style.color = m.self ? '#9fd0ff' : nameColor(m.from.pid || m.from.name);
        d.append(nm, h('span', 'chat-colon', ': '));
      }
      d.append(h('span', 'chat-text', m.text));
      strip.append(d);
    }
    if (!strip.firstChild) strip.append(h('span', 'chat-line chat-strip-empty', 'Chat'));
  }
  function emptyEl(a, b) { const d = h('div', 'chat-empty'); d.append(h('div', 'chat-empty-a', a)); if (b) d.append(h('div', 'chat-empty-b', b)); return d; }

  function renderMenu() {
    menu.hidden = !menuOpen; if (!menuOpen) { menu.textContent = ''; return; } // a closed menu keeps nothing (no account name, no blocked names)
    menu.textContent = '';
    const a = account();
    const sec = (t) => h('div', 'chat-menu-h', t);
    const row = h('div', 'chat-menu-row');
    // the account section only where signing in exists (chat, PMs or sign-in on): no entry that leads nowhere
    if (a || canSignIn()) menu.append(sec('Account'));
    if (a) {
      row.append(h('span', null, 'Signed in as ' + clip(a.name || 'you', 40)));
      const so = h('button', 'btn btn-sm', 'Sign out'); so.type = 'button'; so.addEventListener('click', () => { try { net() && net().auth && net().auth.logout(); } catch { /* ignore */ } menuOpen = false; render(); });
      row.append(so);
      menu.append(row);
      // "Delete my account": asks once more, then the server deletes it and signs every tab out (docs/SAFETY.md §12)
      const del = h('div', 'chat-menu-row chat-del');
      if (!confirmDelete) {
        const db = h('button', 'btn btn-sm btn-danger', 'Delete my account'); db.type = 'button';
        db.addEventListener('click', () => { confirmDelete = true; renderMenu(); });
        del.append(h('span', 'chat-menu-none', 'Removes your account, your messages and your blocks.'), db);
      } else {
        const yes = h('button', 'btn btn-sm btn-danger', 'Delete for good'); yes.type = 'button';
        const no = h('button', 'btn btn-sm', 'Keep it'); no.type = 'button';
        yes.addEventListener('click', () => { let ok = false; try { ok = !!(net() && net().auth && net().auth.deleteAccount && net().auth.deleteAccount() !== false); } catch { ok = false; } confirmDelete = false; if (!ok && onToast) onToast('Could not reach the server. Try again in a moment.'); renderMenu(); });
        no.addEventListener('click', () => { confirmDelete = false; renderMenu(); });
        del.append(h('span', 'chat-menu-none', 'Delete your account? This cannot be undone.'), yes, no);
      }
      menu.append(del);
    } else if (canSignIn()) {
      row.append(h('span', null, 'Not signed in'));
      const si = h('button', 'btn btn-sm btn-primary', 'Sign in'); si.type = 'button'; si.addEventListener('click', () => { menuOpen = false; render(); signIn.open(); });
      row.append(si);
      menu.append(row);
    }
    if (a && pmOn()) {
      menu.append(sec('Private messages from'));
      const seg = h('div', 'chat-seg');
      for (const [v, t] of [['everyone', 'Everyone'], ['nobody', 'Nobody']]) {
        const b = h('button', 'btn btn-sm' + (pmPref === v ? ' is-on' : ''), t); b.type = 'button'; b.setAttribute('aria-pressed', String(pmPref === v));
        b.addEventListener('click', () => { pmPref = v; try { net() && net().chat && net().chat.setPmPref(v); } catch { /* ignore */ } renderMenu(); });
        seg.append(b);
      }
      menu.append(seg);
    }
    if (readOn()) {
      menu.append(sec('Public chat'));
      const mr = h('div', 'chat-menu-row');
      const muted = isMuted();
      mr.append(h('span', null, muted ? 'Muted (public lines hidden)' : 'Showing public chat'));
      const mb = h('button', 'btn btn-sm' + (muted ? ' is-on' : ''), muted ? 'Unmute chat' : 'Mute chat');
      mb.type = 'button'; mb.setAttribute('aria-pressed', String(muted));
      mb.addEventListener('click', () => { setMuted(!isMuted()); });
      mr.append(mb);
      menu.append(mr);
    }
    menu.append(sec('Blocked players'));
    if (!blocked.size) menu.append(h('div', 'chat-menu-none', 'No one. Tap a name in chat to block someone.'));
    for (const pid of blocked) {
      const r = h('div', 'chat-menu-row');
      r.append(h('span', null, names.get(pid) || 'Player ' + String(pid).slice(0, 6)));
      const ub = h('button', 'btn btn-sm', 'Unblock'); ub.type = 'button'; ub.addEventListener('click', () => { try { net() && net().chat && net().chat.unblock(pid); } catch { /* ignore */ } blocked.delete(pid); render(); });
      r.append(ub);
      menu.append(r);
    }
    menu.append(h('p', 'chat-menu-fine', 'Chat is logged. Abuse gets you banned. A report sends the last lines of chat to a moderator.'));
  }

  // quick phrases and emotes (how guests take part, and everyone while typing is off)
  let quickKey = '';
  function buildQuick() {
    const em = Array.isArray(api.emotes) ? api.emotes : [], ph = Array.isArray(api.phrases) ? api.phrases : [];
    const key = em.join(',') + '|' + ph.join('|'); if (key === quickKey) return; quickKey = key;
    quickRow.textContent = '';
    const labels = api.emoteLabels || {};
    const chip = (cls, label, fn, icon) => {
      const b = h('button', 'chat-chip ' + cls); b.type = 'button';
      if (icon) { const ic = h('span', 'chat-chip-ic'); ic.innerHTML = icon; b.append(ic); }
      b.append(h('span', null, label)); noStickyFocus(b); b.addEventListener('click', fn); quickRow.append(b); return b;
    };
    for (const name of ROW_EMOTES) if (em.includes(name)) chip('is-emote', labels[name] || name, () => { if (typeof api.emote === 'function') api.emote(name); else if (net() && net().emote) net().emote(name); }, ICONS['e_' + name] || ICONS.smile);
    if (ph.length && quickRow.firstChild) quickRow.append(h('span', 'chat-quick-sep'));
    ph.forEach((txt, i) => chip('is-phrase', txt, () => { if (typeof api.phrase === 'function') api.phrase(i); else if (net() && net().phrase) { net().phrase(i); echoPhrase(i); } }));
  }
  quickRow.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { quickRow.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  quickRow.addEventListener('pointerdown', (e) => e.stopPropagation());

  function renderFoot() {
    actions.hidden = true; form.hidden = true; guestBar.hidden = true; quick.hidden = true;
    if (tab === 'messages' && !convView && signedIn()) { foot.hidden = true; return; }
    foot.hidden = false;
    if (selected) {
      actions.hidden = false; actions.textContent = '';
      const { m } = selected;
      actions.append(h('span', 'chat-actions-who', m.from.name));
      const add = (label, icon, fn, cls) => { const b = h('button', 'btn btn-sm ' + (cls || ''), label); b.type = 'button'; b.addEventListener('click', fn); actions.append(b); return b; };
      if (pmOn() && signedIn() && m.from.pid && tab !== 'messages') add(moba ? 'Whisper' : 'Message', '', () => openConv(m.from.pid, m.from.name));
      if (m.from.pid) add('Block', '', () => { try { net().chat.block(m.from.pid); } catch { /* ignore */ } blocked.add(m.from.pid); selected = null; if (convView === m.from.pid) convView = null; lastFeedKey = ''; render(); if (onToast) onToast(m.from.name + ' is blocked. You can undo it in the ⋯ menu.'); });
      else if (Number.isInteger(m.from.id)) add('Block', '', () => { chatApi.blockPlayer(m.from.id, m.from.name); selected = null; lastFeedKey = ''; render(); if (onToast) onToast(m.from.name + ' is blocked.'); });
      add('Report', '', () => {
        const live = Number.isInteger(m.from.id) ? m.from.id : null;
        // a guest reports a line it was shown (msgId, allowed while the stream is on) or a live player (playerId); an
        // account id (pid) is only sent by a signed-in reporter (server: SAFETY.md section 3; launch review, Grok)
        report.open({ name: m.from.name, text: m.text, msgId: Number.isInteger(m.id) ? m.id : null, playerId: live, pid: signedIn() && m.from.pid != null ? m.from.pid : null });
      });
      const x = h('button', 'icon-btn chat-ico chat-x'); x.type = 'button'; x.innerHTML = ICONS.close; x.setAttribute('aria-label', 'Cancel'); x.addEventListener('click', () => { selected = null; render(); }); actions.append(x);
      return;
    }
    const showForm = () => {
      form.hidden = false;
      const ok = online();
      input.disabled = !ok; sendBtn.disabled = !ok;
      if (moba) {
        const cv = convView && convs.get(convView);
        chPill.hidden = false;
        chPill.textContent = composerChannelBadge(tab);
        chPill.className = 'chat-ch-pill is-' + tab;
        input.placeholder = mobaPlaceholder(tab, { online: ok, convName: cv ? cv.name : '', mobile: !!api.isMobile });
      } else {
        input.placeholder = !ok ? 'Reconnecting...' : tab === 'messages' ? 'Write a private message' : PLACEHOLDER[tab];
      }
    };
    const open = openSignupOn(net());
    guestTxt.textContent = visitorPlays(net()) ? chatGuestLine(net(), { moba, canRead: !!feat.stream }) : open
      ? (moba ? 'Sign in to chat.' : 'Real people write here. Sign in with your email.')
      : (moba ? 'Sign in with UNR email to chat.' : 'Real people write here. Sign in with your UNR email.');
    if (tab === 'messages') { if (!signedIn()) guestBar.hidden = false; else showForm(); return; }
    if (chatOn() && signedIn()) { showForm(); return; }
    // guests, and everyone while typing is off: quick phrases and emotes, one calm line, no input that does nothing
    buildQuick();
    quick.hidden = false; calm.hidden = chatOn();
    if (chatOn()) guestBar.hidden = false; // typing exists, it just needs a sign-in
  }

  let lastLayoutKey = '';
  function render() {
    const tabs = availTabs();
    const show = tabs.length > 0;
    root.hidden = !show;
    root.classList.toggle('is-muted', isMuted());
    if (moba) {
      root.classList.toggle('is-moba', true);
      root.classList.toggle('is-active', active);
      root.classList.toggle('is-collapsed', !active);
      root.classList.toggle('is-always', false);
      bar.hidden = true;
      mobaBtn.hidden = active;
      tabsEl.classList.toggle('allow-scroll', !!api.isMobile);
      root.classList.toggle('no-typing', !chatOn());
      notice.hidden = !(chatOn() || (pmOn() && signedIn()));
      if (!show) { typing && input.blur(); feed.hidden = true; return; }
      if (!tabs.includes(tab)) { tab = tabs[0]; }
      const muted = isMuted();
      muteBtn.hidden = !readOn();
      muteBtn.innerHTML = muted ? MUTED_ICON : MUTE_ICON;
      muteBtn.classList.toggle('is-muted', muted);
      muteBtn.setAttribute('aria-pressed', String(muted));
      muteBtn.setAttribute('aria-label', muted ? 'Unmute chat' : 'Mute chat');
      muteBtn.title = muted ? 'Unmute public chat' : 'Mute public chat';
      mobaMuteTag.hidden = !muted;
      mobaBtn.classList.toggle('is-muted', muted);
      const mu = msgUnread();
      badge(mobaBadge, mu);
      mobaBtn.classList.toggle('has-unread', mu > 0);
      tabBtns.campus.title = CAMPUS_TITLE_ALL;
      foldBtn.hidden = false;
      foldBtn.setAttribute('aria-label', 'Close chat (Esc)');
      if (!active) {
        unread.campus = unread.near = 0;
        renderFeed();
        // the foot follows the account while the box is closed too: a sign-out or deletion closes the box, and nothing of
        // the account's composer may stay for whatever shows the box next (wave 3B CHATON audit)
        renderFoot();
        return;
      }
      feed.hidden = true;
      if (tab !== 'messages') { unread[tab] = 0; if (tab === 'campus') unread.near = 0; }
      else if (convView && convs.get(convView)) { convs.get(convView).unread = 0; }
      for (const k of Object.keys(tabBtns)) {
        const b = tabBtns[k]; b.hidden = !tabs.includes(k);
        b.setAttribute('aria-selected', String(k === tab)); b.classList.toggle('is-active', k === tab);
        badge(b.lastChild, k === 'messages' ? msgUnread() : unread[k]);
      }
      tabsEl.classList.toggle('single', tabs.length === 1);
      renderLog(); renderMenu(); renderFoot();
      const key = tab + '|' + convView; if (key !== lastLayoutKey) { lastLayoutKey = key; scrollEnd(); }
      return;
    }
    root.classList.toggle('is-collapsed', collapsed);
    root.classList.toggle('is-always', always);
    tabsEl.classList.toggle('allow-scroll', always && !!api.isMobile); // a narrow phone scrolls the tab row (social.css) and the touch layer lets it; never a desktop, whose tabs keep their focus ring
    root.classList.toggle('no-typing', !chatOn());
    notice.hidden = !(chatOn() || (pmOn() && signedIn())); // "chat is logged" is about typing: shown whenever typing exists
    if (!show) { typing && input.blur(); return; }
    if (!tabs.includes(tab)) { tab = tabs[0]; }
    // always on screen: what is on screen now is not unread, cleared before any badge is painted (review of #163, Neon)
    if (always) {
      if (collapsed) { unread.campus = unread.near = 0; } // the strip shows both
      else if (tab !== 'messages') { unread[tab] = 0; if (tab === 'campus') unread.near = 0; }
      else if (convView && convs.get(convView)) { convs.get(convView).unread = 0; }
    }
    tabBtns.campus.title = always ? CAMPUS_TITLE_ALL : TAB_TITLE.campus;
    foldBtn.hidden = always && !api.isMobile;
    foldBtn.setAttribute('aria-label', always ? 'Show only the last lines' : 'Collapse chat');
    strip.hidden = !always; barTitle.hidden = barPrev.hidden = always;
    for (const k of Object.keys(tabBtns)) {
      const b = tabBtns[k]; b.hidden = !tabs.includes(k);
      b.setAttribute('aria-selected', String(k === tab)); b.classList.toggle('is-active', k === tab);
      badge(b.lastChild, k === 'messages' ? msgUnread() : unread[k]);
    }
    tabsEl.classList.toggle('single', tabs.length === 1);
    const tu = totalUnread(); badge(barBadge, tu);
    bar.classList.toggle('has-unread', tu > 0);
    if (always) { if (collapsed) { renderStrip(); return; } }
    else {
      barPrev.textContent = lastPreview;
      if (collapsed) return;
      if (tab !== 'messages') unread[tab] = 0; else if (convView && convs.get(convView)) { convs.get(convView).unread = 0; }
    }
    renderLog(); renderMenu(); renderFoot();
    const key = tab + '|' + convView; if (key !== lastLayoutKey) { lastLayoutKey = key; scrollEnd(); }
  }

  let acc = 0, lastFeat = '', lastAcc = '', lastOnline = false, askedHistory = '';
  const chatApi = {
    el: root,
    modals: [signIn.el, report.el, unrVerify.el],
    get isVisible() { return !root.hidden; },
    get isTyping() { return typing; },
    get isMuted() { return isMuted(); },
    setMuted(on) { return setMuted(on); },
    get modalOpen() { return signIn.isOpen || unrVerify.isOpen || report.isOpen; },
    get isActive() { return moba && active; },
    get isOpen() { return !root.hidden && (moba ? active : !collapsed); },
    closeActive() { if (moba && active) setActive(false); },
    closeModals() { signIn.close(); unrVerify.close(); report.close(); },
    /** target frame actions (online players are known by id; chat lines tell us the account id once they have spoken) */
    pidForPlayer(id) { const n = net(); const q = n && n.players && n.players.get ? n.players.get(id) : null; return idToPid.get(id) || (q && q.pid) || null; },
    // a player whose account id is not known yet (it has not spoken): the thread is keyed by the live player id and the
    // first message goes by playerId; the server's echo names the account and the thread moves to it (addPM)
    // always by the live player id (a cached account id can be stale after that player signed out or in again); the
    // server resolves the account on that socket now, and its echo to us names it (ref)
    messagePlayer(id, name) {
      if (!pmOn() || !signedIn() || !Number.isInteger(id) || blockedIds.has(id)) return false;
      const nm = clip(name || 'Player', 40);
      // the thread for this player as named now; an older thread for that id under another name (renamed, or the id
      // was reused) keeps its own guard and is left as it is
      let c = [...convs.values()].find((x) => x.playerId === id && x.name === nm);
      if (!c) {
        const ref = 'w' + Math.random().toString(36).slice(2, 12);
        c = { pid: 'id:' + id + ':' + ref, playerId: id, ref, name: nm, items: [], unread: 0 };
        convs.set(c.pid, c);
      }
      openConv(c.pid, name); return true;
    },
    blockPlayer(id, name, liveOnly = false) {
      const pid = liveOnly ? null : this.pidForPlayer(id); const n = net(); if (!n || !n.chat) return false;
      if (!pid) { // not spoken yet: the server resolves an online signed-in player by id (SAFETY.md §3.1); its 'blocked' reply updates the list
        if (!Number.isInteger(id)) return false;
        let ok = false; try { ok = n.chat.block({ playerId: id }) !== false; } catch { ok = false; }
        if (ok && !liveOnly) { blockedIds.add(id); for (const ch of ['near', 'all']) logs[ch] = logs[ch].filter((x) => x.sys || x.from.pid || x.from.id !== id); render(); }
        return ok;
      }
      try { n.chat.block(pid); } catch { return false; }
      blocked.add(pid); if (name) names.set(pid, name); render(); return true;
    },
    // an account id (pid) only from a signed-in reporter: a guest's report names the live player (server: SAFETY.md section 3)
    reportPlayer(id, name, liveOnly = false) { const pid = !liveOnly && signedIn() ? this.pidForPlayer(id) : null; report.open({ name: name || 'this player', text: '', msgId: null, playerId: Number.isInteger(id) ? id : null, pid }); },
    /** subscribe to net events now (call as soon as api.net exists) */
    bind() { watch.check(); },
    /** Enter key: open the chat and focus the field (or ask to sign in) */
    focusInput() {
      if (root.hidden) return false;
      if (moba) {
        if (!active) setActive(true);
        if (selected || menuOpen) { selected = null; menuOpen = false; render(); }
        if (!chatOn() && !pmOn()) return true;
        if (!signedIn()) { if (!guestBtn.hidden && guestBtn.focus) guestBtn.focus({ preventScroll: true }); return true; }
        if (tab === 'messages' && !convView) { const first = [...convs.values()][0]; if (first) openConv(first.pid, first.name, { focus: false }); else setTab(readOn() ? 'campus' : 'messages'); }
        if (form.hidden) return true;
        input.focus({ preventScroll: true }); return true;
      }
      if (collapsed) setCollapsed(false);
      if (selected || menuOpen) { selected = null; menuOpen = false; render(); }
      if (!chatOn() && !pmOn()) return true; // typing is off: the panel just opens
      if (!signedIn()) { signIn.open(); return true; }
      if (tab === 'messages' && !convView) { const first = [...convs.values()][0]; if (first) openConv(first.pid, first.name); else setTab(readOn() ? 'campus' : 'messages'); }
      if (form.hidden) return true;
      input.focus({ preventScroll: true }); return true;
    },
    /** called every frame from the HUD */
    update(dt) {
      const rebound = watch.check();
      if (guideCardM && stamp() >= guideCardUntil) hideGuideCard();
      if (moba && !active && !root.hidden) {
        feedClock -= dt;
        if (feedClock <= 0) {
          feedClock = 0.12;
          const nowT = stamp();
          if (!feed.hidden || logs.all.some((m) => !m.guide && m._seenAt != null && nowT - m._seenAt < FADE_TOTAL_MS + 300)) renderFeed();
        }
      }
      acc -= dt; if (acc > 0 && !rebound) return;
      acc = 0.25;
      const n = net();
      hookPhrase(); // api.phrase is set after the UI is created in some pages
      const f = toFeat(n && n.features);
      feat = f;
      if (!moba && syncAlways(f.chat)) render();
      const fk = f.chat + '|' + f.pm + '|' + f.stream, ak = (account() && account().pid) + '', ol = online();
      if (fk !== lastFeat || ak !== lastAcc || ol !== lastOnline || rebound) {
        const turnedOn = !lastFeat || lastFeat === 'false|false|false';
        lastFeat = fk; lastAcc = ak; lastOnline = ol; feat = f;
        if (!f.chat && !f.pm && !f.stream) { if (!signinAvailable(api)) signIn.close(); report.close(); } // sign-in can be on while chat is off (the standing)
        if (n && n.auth && n.auth.account && !lastAuthAccount) {
          lastAuthAccount = n.auth.account;
          if (n.auth.account.pmPref === 'everyone' || n.auth.account.pmPref === 'nobody') pmPref = n.auth.account.pmPref;
          if (typeof n.auth.account.selfMuted === 'boolean') selfMuted = n.auth.account.selfMuted;
        }
        if (n && n.chat && n.chat.blocked && n.chat.blocked.size && !blocked.size) blocked = new Set(n.chat.blocked);
        if (!ol) askedHistory = '';
        // history on join: the ambient stream is there from the first second, for guests too (pm history needs an account)
        const hk = ol && (f.chat || f.stream || f.pm) ? f.chat + '|' + f.pm + '|' + f.stream + '|' + (account() ? account().pid : 'guest') : '';
        if (hk && hk !== askedHistory && n.chat && typeof n.chat.history === 'function') {
          askedHistory = hk;
          try { if ((f.chat && account()) || f.stream) n.chat.history('campus'); if (f.pm && account()) n.chat.history('pm'); } catch { /* ignore */ }
        }
        render();
        if (turnedOn && (f.chat || f.pm || f.stream)) scrollEnd();
      }
      if (root.hidden === (availTabs().length > 0)) render(); // self-heal: visibility must always follow the features
    },
    /**
     * Campus Guide (src/campusguide): add a guide line to a channel's log, the passive feed and the strip.
     * { ch: 'campus'|'near', name, lines: [string, string], action?: { label, run() } } -> true when added
     */
    addGuideLine(g) {
      if (!g || (g.ch !== 'campus' && g.ch !== 'near')) return false;
      const text = (Array.isArray(g.lines) ? g.lines : []).filter((s) => typeof s === 'string' && s).map((s) => clip(s, 200)).join(' ');
      if (!text) return false;
      const action = g.action && typeof g.action.run === 'function' ? { label: clip(g.action.label || 'Show me', 60), run: g.action.run } : null;
      const name = clip(g.name || 'Campus Guide', 40);
      // `from` without an id or account: every filter that reads a line's sender (blocks) keeps it, and nothing can act on it
      const lines = (Array.isArray(g.lines) ? g.lines : []).filter((s) => typeof s === 'string' && s).map((s) => clip(s, 200));
      const m = { guide: true, name, from: { id: null, pid: null, name }, text, lines, action, ts: Date.now(), self: false, _seq: ++logSeq, _seenAt: stamp() };
      const mine = logs[g.ch].filter((x) => x.guide);
      for (const old of mine.slice(0, Math.max(0, mine.length - GUIDE_KEEP + 1))) {
        for (const k of ['campus', 'near', 'all']) { const i = logs[k].indexOf(old); if (i >= 0) logs[k].splice(i, 1); }
      }
      pushLog(g.ch, m);
      if (!onScreen(g.ch)) unread[g.ch]++;
      lastPreview = m.name + ': ' + m.text;
      showGuideCard(m);
      schedule();
      return true;
    },
    /** Campus Guide: take the reply card away (the switch went off). The log lines stay. */
    hideGuideCard() { hideGuideCard(); },
    get guideCard() { return guideCardM ? guideCard : null; },
    /** Campus Guide: the desktop pill reads "[Enter] to chat" while on, and pulses while pulse (src/campusguide). */
    setGuideHint(on, { pulse = false } = {}) {
      on = !!on;
      root.classList.toggle('cg-on', on);
      root.classList.toggle('cg-pulse', on && !!pulse);
      mobaLbl.textContent = '';
      if (on && !api.isMobile) mobaLbl.append(h('kbd', 'chat-moba-kbd', 'Enter'), ' to chat');
      else mobaLbl.textContent = api.isMobile ? 'Chat' : 'Enter';
    },
    // test hooks for the sandbox
    _openSignIn() { signIn.open(); },
    _openUnrVerify() { unrVerify.open(); },
    _setTab: setTab,
    _collapse: setCollapsed,
    _setActive: setActive,
    _renderFeed: renderFeed,
    _select(i) { const list = (moba || always) && tab === 'campus' ? logs.all : logs[tab]; const m = list.filter((x) => !x.sys && !x.guide && !x.self)[i]; if (m) { selected = { m, ch: tab }; render(); } },
    _menu(v) { menuOpen = v; render(); },
  };
  return chatApi;
}
