// The Bag's broom slot (docs/designs/broom-master.md section 8): the broom the player rides, as one row that opens the
// list of owned brooms (picker.js). Mounted into an element another window gives (api.broom.mountBagSlot). The host
// is hidden while there is nothing to choose from: the Master closed, a guest, or no state yet.
import { glowTier, woodById } from '../../shared/broom.js';
import { broomIn } from './client.js';
import { broomIconSvg } from './panel-model.js';
import { createBroomPicker } from './picker.js';

export function createBagSlot({ client, host, doc = document } = {}) {
  if (!client || !host) return { refresh() {}, dispose() {} };
  const h = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let disposed = false;
  let open = false;

  const el = h('section', 'broom-bag-slot');
  el.setAttribute('aria-label', 'Broom');
  const btn = h('button', 'broom-bag-btn');
  btn.type = 'button';
  btn.setAttribute('aria-expanded', 'false');
  const ico = h('span', 'broom-bag-ico');
  const label = h('span', 'broom-bag-label');
  const kicker = h('span', 'broom-bag-kicker', 'Broom');
  const name = h('span', 'broom-bag-name');
  label.append(kicker, name);
  const lv = h('span', 'broom-lv');
  const caret = h('span', 'broom-bag-caret', '▾');
  caret.setAttribute('aria-hidden', 'true');
  btn.append(ico, label, lv, caret);
  const drawer = h('div', 'broom-bag-drawer');
  drawer.hidden = true;
  const picker = createBroomPicker({ client });
  drawer.append(picker.el);
  el.append(btn, drawer);
  host.append(el);

  function setOpen(on) {
    open = !!on;
    drawer.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    el.classList.toggle('is-open', open);
    if (open) picker.refresh();
  }
  const onClick = () => setOpen(!open);
  btn.addEventListener('click', onClick);

  function refresh() {
    if (disposed) return;
    const st = client.state;
    const b = client.cfg?.on && st?.ok ? broomIn(st, st.eq) : null;
    if (!b) {
      host.hidden = true;
      if (open) setOpen(false);
      return;
    }
    host.hidden = false;
    const tier = glowTier(b.lv);
    ico.innerHTML = broomIconSvg(st.eq, tier);
    name.textContent = woodById(st.eq)?.name || 'Broom';
    lv.textContent = `+${b.lv}`;
    lv.className = `broom-lv is-glow-${tier}`;
    btn.setAttribute('aria-label', `Broom: ${name.textContent} +${b.lv}. Choose a broom to ride`);
    if (open) picker.refresh();
  }

  const offs = [client.on('state', refresh), client.on('cfg', refresh)];
  refresh();

  return {
    el,
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      btn.removeEventListener('click', onClick);
      picker.dispose();
      el.remove();
      host.hidden = true;
    },
  };
}
