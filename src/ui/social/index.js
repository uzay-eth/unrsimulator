import { Mesh, MeshBasicMaterial, RingGeometry, Vector3 } from 'three';
import { h, cssHex } from '../util.js';
import { button, command, whispers } from './whispers.js';
import './menu.css';

export function install(engine, api, ui, hud) {
  const { net } = api;
  const dock = h('aside', 'sw-dock');
  const target = h('section', 'sw-target');
  const list = h('section', 'sw-list allow-scroll'); list.hidden = true;
  const nearby = button('People nearby', () => {
    list.hidden = !list.hidden;
    nearby.setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden) renderList();
  });
  nearby.className = 'sw-nearby';
  nearby.setAttribute('aria-expanded', 'false');
  const deck = h('div', 'sw-deck allow-scroll');
  dock.append(nearby, list, target, deck); hud.el.append(dock);
  hud.el.classList.add('sw-active');
  const signIn = () => hud.chat._openSignIn();
  // src/mmo: a person blocked in the MMO block list (pid or display name) is hidden from whispers too
  const pm = whispers(net, deck, ui.showToast, signIn, peer => !!api.mmo && (api.mmo.blocks.has(peer.pid || '') || api.mmo.blocks.has(peer.name || '')));
  // src/mmo's person menu whispers through this deck: same addresses, same server path, same switch
  api.socialWhisperable = player => !!pm.presencePeer(player);
  api.socialWhisper = player => {
    const peer = pm.presencePeer(player);
    if (!peer || !net?.features.pm) return false;
    if (!net.auth.account) { signIn(); return true; }
    pm.open(peer)?.input.focus();
    return true;
  };
  const ring = new Mesh(new RingGeometry(.60, .74, 48), new MeshBasicMaterial({ color: 0xffda80, depthWrite: false }));
  ring.name = 'social-selection-ring';
  ring.rotation.x = -Math.PI / 2; ring.visible = false; engine.scene.add(ring);
  let selected = engine.selected || null;
  let targetSignature = '';
  let expanded = false;
  function showActions(on) { expanded = on; render(); }
  function people() {
    const rows = [];
    function add(kind, p) {
      const d = Math.hypot(p.x - engine.player.x, p.z - engine.player.z);
      if (d <= 80) rows.push({ kind, id: p.id ?? p.name, name: p.name || 'Player', level: p.level ?? 1,
        banner: p.look?.banner ?? -1, role: p.role, d, p });
    }
    for (const p of net?.players.values() || []) add('player', p);
    for (const p of (engine.npcs?.talkables() || [])) add('npc', p);
    return rows.sort((a, b) => a.d - b.d);
  }
  let rosterSignature = '';
  function renderList() {
    const rows = people();
    const signature = JSON.stringify(rows.map(r => [r.kind, r.id, r.name, Math.round(r.d)]));
    if (signature === rosterSignature) return;
    rosterSignature = signature;
    list.replaceChildren();
    for (const row of rows) list.append(button(row.name + ' · ' + Math.round(row.d) + ' m', () => {
      list.hidden = true; nearby.setAttribute('aria-expanded', 'false'); engine.select(row); showActions(true);
    }));
    if (!rows.length) list.append(h('p', '', 'Nobody within 80 m.'));
  }
  function current() {
    if (!selected) return null;
    return selected.kind === 'player' ? net?.players.get(selected.id) :
      (engine.npcs?.talkables() || []).find(n => (n.id ?? n.name) === selected.id);
  }
  function render() {
    const p = current();
    target.hidden = !p;
    if (!p) { targetSignature = ''; return; }
    const f = net?.features || {};
    const peer = selected.kind === 'player' && pm.presencePeer(p);
    const blocked = net?.chat.blocked.has(p.pid);
    const following = engine.autopilot.followId === selected.kind + ':' + selected.id;
    const signature = JSON.stringify([selected.kind, selected.id, p.name, p.level, p.look?.banner, p.role,
      expanded, peer?.whisperTarget, peer?.pid, peer?.name, f.pm, f.chat, f.stream, !!net?.auth.account, blocked, following, engine.adventurer()]);
    if (signature === targetSignature) return;
    targetSignature = signature;
    const banner = api.banners[p.look?.banner];
    const head = h('header');
    const identity = h('div', 'sw-identity');
    const toggle = button('Actions', () => showActions(!expanded));
    toggle.setAttribute('aria-expanded', String(expanded));
    const close = button('×', () => engine.select(null));
    close.setAttribute('aria-label', 'Deselect character');
    head.append(h('span', 'sw-level', 'Lv ' + (p.level ?? 1)), identity, toggle, close);
    const subtitle = h('small', '', p.role || banner?.short || 'No banner');
    if (banner) subtitle.style.color = cssHex(banner.color);
    const actions = h('div', 'sw-actions');
    if (selected.kind === 'player' && f.pm && !net.auth.account) {
      actions.append(button('Sign in', signIn));
    } else if (peer && f.pm) {
      actions.append(button('Whisper', () => pm.open(peer)?.input.focus()));
    }
    actions.append(button('Wave', () => {
      engine.player.heading = Math.atan2(engine.player.z - p.z, p.x - engine.player.x);
      api.emote('wave');
    }));
    if (engine.adventurer()) actions.append(button(following ? 'Stop' : 'Follow',
      () => api.follow(following ? null : selected)));
    if (selected.kind === 'player' && (f.pm || f.chat || f.stream)) {
      if ((net.auth.account || f.stream) && !(p.pid && net.chat.blocked.has(p.pid))) {
        actions.append(button('Block', () => {
          if (hud.chat.blockPlayer(p.id, p.name, true)) ui.showToast('Block requested for ' + p.name + '.');
        }));
      }
      actions.append(button('Report', () => hud.chat.reportPlayer(p.id, p.name, true)));
    }
    identity.append(h('strong', '', p.name), subtitle);
    actions.hidden = !expanded;
    target.replaceChildren(head, actions);
  }
  engine.events.addEventListener('select', e => { selected = e.detail; expanded = false; render(); });
  engine.events.addEventListener('follow', render);
  for (const event of ['auth', 'chat', 'features', 'pm', 'history', 'blocked', 'join', 'leave']) net?.on(event, render);
  render();
  let listTime = 0;
  function update() {
    if (!list.hidden && performance.now() >= listTime) {
      listTime = performance.now() + 1000;
      renderList();
    }
    const p = current();
    ring.visible = !!p;
    if (p) ring.position.set(p.x, (selected.kind === 'npc' ? engine.ctx.heightAt(p.x, p.z) : p.y) + .06, p.z);
  }
  api.updateSocial = update;

  // Context gestures belong exclusively to the world surface. Moving a camera finger
  // or adding a second finger cancels a hold, including native pointer cancellation.
  const surfaces = [engine.renderer.domElement, hud.el.querySelector('.touch-look')].filter(Boolean);
  const projected = new Vector3();
  // A held finger can now be directly above a newly opened Block or Report button.
  // Consume the compatibility click belonging to that hold, including retargeted clicks.
  let heldPoint = null;
  window.addEventListener('pointerdown', () => { heldPoint = null; }, true);
  window.addEventListener('click', e => {
    if (!heldPoint || !e.detail) return;
    const { x, y } = heldPoint;
    heldPoint = null;
    if (Math.hypot(e.clientX - x, e.clientY - y) > 12) return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  for (const surface of surfaces) {
    let press = null, timer;
    function cancel() { clearTimeout(timer); press = null; }
    function choose(x, y, menu) {
      if (api.mmo || !engine.playing || !engine.settings.targetSelect || hud.el.classList.contains('has-modal')) return; // src/mmo owns right-click and long-press while it is on
      let nearest, radius = 44;
      for (const row of people()) {
        const p = row.p;
        projected.set(p.x, p.y + (row.kind === 'npc' ? -.8 : 1.2), p.z).project(engine.camera);
        if (Math.abs(projected.z) > 1) continue;
        const d = Math.hypot((projected.x + 1) * innerWidth / 2 - x, (1 - projected.y) * innerHeight / 2 - y);
        if (d < radius) { nearest = row; radius = d; }
      }
      if (nearest) { list.hidden = true; nearby.setAttribute('aria-expanded', 'false'); engine.select(nearest); if (menu) showActions(true); }
    }
    surface.addEventListener('pointerdown', e => {
      cancel();
      if (!engine.playing || !e.isPrimary || (e.button !== 0 && e.button !== 2)) return;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button };
      if (e.pointerType === 'touch') timer = setTimeout(() => {
        heldPoint = { x: press.x, y: press.y };
        choose(press.x, press.y, true);
        cancel();
      }, 470);
    });
    surface.addEventListener('pointermove', e => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) cancel();
    });
    surface.addEventListener('pointerup', e => {
      if (press?.id === e.pointerId && press.button === 2) choose(e.clientX, e.clientY, true);
      cancel();
    });
    surface.addEventListener('pointercancel', cancel);
    surface.addEventListener('lostpointercapture', cancel);
  }

  api.sendWhisperCommand = text => {
    const parsed = command(text, pm.recipients());
    if (!parsed || !net?.features.pm) {
      ui.showToast('No available whisper recipient with that name.');
      return false;
    }
    return !!pm.open(parsed.peer) && net.chat.pm(parsed.peer.whisperTarget || parsed.peer.pid, parsed.text);
  };
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.repeat || hud.el.hidden || hud.el.matches('.has-modal,.has-dlg') ||
        e.target.closest?.('input,textarea,select,[contenteditable]')) return;
    if (e.key === 'Escape' && pm.closeActive()) {
      e.preventDefault(); e.stopImmediatePropagation();
    } else if (e.code === 'KeyV' && !e.ctrlKey && !e.altKey && !e.metaKey && pm.reply()) {
      e.preventDefault(); e.stopPropagation();
    }
  }, true);
}
