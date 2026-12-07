// The shared campus stopped for good on this page ('stopped' event from the net layer: {code, close, until?}).
// A calm panel per reason; none of them retries, and the game stays playable on your own in every case.
//   banned: until = ms epoch, or null = no end date; absent when unknown
//   kicked | version | replaced (the campus was opened in another tab or window with this session)
import { h } from './util.js';
import { createModal } from './modal.js';
import { createNetWatch } from './netutil.js';

function untilText(until) {
  if (!Number.isFinite(until)) return '';
  try { return ' This ends ' + new Date(until).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.'; } catch { return ''; }
}

export function stoppedCopy(code, until) {
  switch (code) {
    case 'banned': return { title: 'Shared campus unavailable', text: "You can't join the shared campus right now." + untilText(until) + ' You can keep exploring on your own.', reload: false, chip: 'Shared campus unavailable' };
    case 'replaced': return { title: 'Opened somewhere else', text: 'You opened the campus somewhere else, so this window went offline. You can keep exploring here on your own, or reload to play with others from this window.', reload: true, chip: 'Open in another window' };
    case 'version': return { title: 'New version available', text: 'A new version of the game is out. Reload the page to rejoin the shared campus. You can keep exploring on your own until then.', reload: true, chip: 'Reload to rejoin' };
    default: return { title: 'Disconnected', text: 'You were disconnected from the shared campus. You can keep exploring on your own, or reload the page to try again.', reload: true, chip: 'Disconnected' };
  }
}

export function createStopNote(api, { onChange, onStopped }) {
  const modal = createModal('Shared campus', 'modal-stopped', onChange);
  const msg = h('p', 'about-p');
  const row = h('div', 'si-row');
  const keep = h('button', 'btn btn-primary', 'Keep exploring'); keep.type = 'button';
  const reload = h('button', 'btn', 'Reload the page'); reload.type = 'button';
  row.append(keep, reload);
  modal.body.append(msg, row);
  keep.addEventListener('click', () => modal.close());
  reload.addEventListener('click', () => { try { location.reload(); } catch { /* ignore */ } });

  const watch = createNetWatch(api);
  let shown = null;
  function show(d) {
    const code = d && (d.code || d.reason) ? String(d.code || d.reason) : 'kicked';
    if (code === 'session_replaced' || code === 'replaced') return; // handled by full-screen hard stop (src/ui/index.js)
    const c = stoppedCopy(code, d && d.until);
    shown = code;
    modal.titleEl.textContent = c.title;
    msg.textContent = c.text; reload.hidden = !c.reload;
    if (onStopped) onStopped(code, c.chip);
    modal.open();
  }
  watch.on('stopped', show);
  watch.on('state', (s) => { if (s === 'online' && shown) { shown = null; if (onStopped) onStopped(null, ''); } }); // a manual reconnect worked
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    close() { modal.close(); },
    update() { watch.check(); },
    get code() { return shown; },
    _show: show,
  };
}
