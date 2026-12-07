// Full-screen hard stop shown when the session was opened in another tab or device (newest-wins single-session).
// Kept CSS-free so Node tests can import and verify it directly with a fake DOM.
import { SESSION_REPLACED_TEXT } from '../net/single-tab.js';
import { h } from './util.js';

export function renderSessionReplaced(root, error, { title = 'UNR Simulator', onReload, onHideSiblings } = {}) {
  root.classList.add('is-replaced');
  onHideSiblings?.();
  for (const ch of [...root.children]) {
    if (ch !== error) ch.hidden = true;
  }
  root.style.display = '';
  try { document.activeElement?.blur?.(); } catch { /* ignore */ }
  error.hidden = false;
  error.className = 'ui-error ui-replaced';
  error.textContent = '';
  const card = h('div', 'err-card replaced-card');
  card.setAttribute('role', 'alertdialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', title);
  const head = h('h1', 'err-title', title);
  const msg = h('p', 'err-body replaced-msg', SESSION_REPLACED_TEXT);
  const btn = h('button', 'btn btn-primary replaced-btn', 'Play here');
  btn.type = 'button';
  btn.addEventListener('click', () => {
    if (typeof onReload === 'function') { onReload(); return; }
    try { location.reload(); } catch { /* ignore */ }
  });
  card.append(head, msg, btn);
  error.append(card);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !error._keyBlocker) {
    error._keyBlocker = (e) => {
      if (e.target === btn && (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab')) return;
      if (e.key === 'Tab') return;
      e.preventDefault();
      e.stopImmediatePropagation?.();
      e.stopPropagation?.();
    };
    window.addEventListener('keydown', error._keyBlocker, true);
  }
  try { btn.focus?.(); } catch { /* ignore */ }
  return { card, head, msg, btn };
}
