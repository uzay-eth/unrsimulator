import { h } from '../util.js';

export function button(label, action) {
  const b = h('button', '', label);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

// Match display names only for /w. A live address or an established PM correspondent identifies the thread.
export function command(text, peers) {
  const body = text.replace(/^\/w\s*/i, '').trim();
  const matches = peers.filter(p => body.toLowerCase().startsWith(p.name.toLowerCase() + ' '));
  matches.sort((a, b) => b.name.length - a.name.length);
  if (!matches.length || matches[0].name.length === matches[1]?.name.length) return null;
  return { peer: matches[0], text: body.slice(matches[0].name.length).trim() };
}

export function whispers(net, deck, toast, signIn, isBlocked = null) {
  const conversations = new Map();
  const accounts = new Map();
  const logs = new Map();
  let confirmed = new WeakMap(); // live player -> address and correspondent from a delivered PM
  let lastSender = null;
  let activePid = null;
  let owner = net?.auth.account?.pid;
  function clear() {
    conversations.clear(); accounts.clear(); confirmed = new WeakMap(); logs.clear(); deck.replaceChildren(); lastSender = null; activePid = null;
  }
  net?.on('state', state => { if (state !== 'online') clear(); });
  net?.on('auth', msg => {
    const pid = net.auth.account?.pid;
    if (msg.state === 'signed_out' || pid !== owner) clear();
    owner = pid;
  });
  net?.on('features', f => { if (!f.pm) clear(); });
  net?.on('blocked', ({ ids }) => {
    for (const pid of ids) {
      conversations.get(pid)?.el.remove(); conversations.delete(pid); accounts.delete(pid); logs.delete(pid);
      if (pid === lastSender?.pid) lastSender = null;
    }
  });
  function presencePeer(player) {
    const address = player?.whisperTarget;
    if (!address || player.id === net?.selfId) return null;
    const receipt = confirmed.get(player);
    const pid = receipt?.address === address ? receipt.pid : null;
    if (pid && (net.chat.blocked.has(pid) || pid === net.auth.account?.pid)) return null;
    return { name: player.name, whisperTarget: address, pid };
  }
  function recipients() {
    const peers = new Map(accounts);
    const unavailableNames = new Set();
    for (const p of net?.players?.values() || []) {
      const peer = presencePeer(p);
      if (peer) peers.set(peer.pid || peer.whisperTarget, peer);
      else if (p.name) unavailableNames.add(p.name.toLowerCase());
    }
    // A guest, bot or opted-out player may have a former correspondent's display name.
    return [...peers.values()].filter(p => !unavailableNames.has(p.name.toLowerCase()));
  }
  function open(peer, folded = false) {
    const key = peer.pid || peer.whisperTarget;
    if (!net?.features.pm || !key || net.chat.blocked.has(key)) return null;
    if (!net.auth.account) { signIn(); return null; }
    if (!folded) activePid = key;
    let c = conversations.get(key);
    if (c) { if (!folded) c.fold(false); return c; }
    const el = h('section', 'sw-thread');
    const head = h('header');
    const log = h('div', 'sw-log allow-scroll');
    log.setAttribute('role', 'log');
    const form = h('form');
    const input = h('input'); input.maxLength = 200;
    input.placeholder = 'Whisper…'; input.setAttribute('aria-label', 'Whisper to ' + peer.name);
    const send = h('button', '', 'Send'); send.type = 'submit';
    form.append(input, send);
    for (const line of logs.get(key) || []) log.append(h('p', '', line.label));
    const title = button(peer.name, () => c.fold(!c.folded));
    const close = () => { el.remove(); conversations.delete(c.key); if (activePid === c.key) activePid = null; };
    const x = button('×', close); x.setAttribute('aria-label', 'Close whisper with ' + peer.name);
    head.append(title, x); el.append(head, log, form); deck.append(el);
    el.addEventListener('focusin', () => { activePid = c.key; });
    c = { key, el, input, log, close, folded, unread: 0, fold(v) {
      c.folded = v; if (!v) c.unread = 0;
      log.hidden = form.hidden = v;
      title.textContent = (v ? '▸ ' : '▾ ') + peer.name + (c.unread ? ' (' + c.unread + ')' : '');
      title.setAttribute('aria-expanded', String(!v));
    } };
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (input.value.trim() && net.chat.pm(c.key, input.value)) input.value = '';
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    conversations.set(key, c); c.fold(folded);
    return c;
  }
  function receive(m, history) {
    const me = net.auth.account?.pid;
    if (!me || !net.features.pm || !m.from || !m.to || (m.from.pid !== me && m.to.pid !== me)) return;
    const incoming = m.to.pid === me;
    const peer = incoming ? m.from : m.to;
    if (!peer.pid || net.chat.blocked.has(peer.pid) || isBlocked?.(peer)) return;
    // Only a delivered PM associates a live address with its correspondent.
    if (m.whisperTarget) {
      const address = m.whisperTarget;
      for (const p of net.players?.values() || []) {
        if (p.whisperTarget === address) { confirmed.set(p, { address, pid: peer.pid }); break; }
      }
      const pending = conversations.get(address);
      if (pending) {
        const established = conversations.get(peer.pid);
        if (established) {
          const active = activePid === address, focused = document.activeElement === pending.input;
          pending.close();
          if (!pending.folded) established.fold(false);
          if (active) activePid = peer.pid;
          if (focused) established.input.focus();
        } else {
          conversations.delete(address);
          pending.key = peer.pid; conversations.set(peer.pid, pending);
          if (activePid === address) activePid = peer.pid;
          for (const line of logs.get(peer.pid) || []) pending.log.append(h('p', '', line.label));
        }
      }
    }
    accounts.set(peer.pid, peer);
    const lines = logs.get(peer.pid) || [];
    if (lines.some(line => line.id === m.id)) return;
    const label = (incoming ? peer.name : 'You') + ' · ' + m.text;
    lines.push({ id: m.id, label });
    if (lines.length > 100) lines.shift();
    logs.set(peer.pid, lines);
    const existing = conversations.get(peer.pid);
    if (existing) {
      existing.log.append(h('p', '', label));
      if (existing.log.children.length > 100) existing.log.firstChild.remove();
    }
    if (history) return;
    if (incoming) lastSender = peer;
    const c = open(peer, true);
    if (!c) return;
    if (c.folded && incoming) { c.unread++; c.fold(true); }
    c.log.scrollTop = c.log.scrollHeight;
  }
  net?.on('pm', m => receive(m, false));
  net?.on('history', m => { if (m.ch === 'pm') for (const line of m.items || []) receive(line, true); });
  if (net?.state === 'online' && net.auth.account && net.features.pm) net.chat.history('pm');
  // Refusals carry a reference and a code, but no recipient. Show them globally.
  net?.on('err', m => { if (m.ref === 'pm') toast('Whisper: ' + m.code); });
  return { accounts, presencePeer, recipients, open, closeActive() {
    const c = conversations.get(activePid) || [...conversations.values()].reverse().find(c => !c.folded);
    if (!c) return false;
    c.close(); return true;
  }, reply() {
    const thread = lastSender && open(lastSender);
    if (!thread) return false;
    thread.input.focus();
    return true;
  } };
}
