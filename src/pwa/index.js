// Home-screen app, page side (docs/night/pwa/RESULT.md). Loaded lazily by src/main.js.
//
// One switch, read once from src/config.js (PWA.app; build with VITE_PWA=0 to turn off; default on): the About panel
// gets one quiet "Add to Home Screen" line on phones, never inside the installed app; a page opened from the home
// screen gets the class `pwa-standalone`. No push, no install prompt of our own, no network requests.
import * as config from '../config.js';
import './pwa.css';

const APP_ON = config.PWA ? config.PWA.app !== false : true;

export function isStandalone() {
  try {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
  } catch { return false; }
}

function platform() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

// ------------------------------------------------------------------------------------------------ About hint
// One section at the end of the About panel's text, before "Controls". The panel is built by src/ui/about.js, which is
// not ours: we look for its controls list and add our lines next to it, whenever a panel appears.
let installEvent = null; // Chromium's beforeinstallprompt, kept so a tap on our button can open the browser's own dialog

function hintSection() {
  const kind = platform();
  if (kind === 'other' && !installEvent) return null; // desktop browsers without an install dialog: say nothing
  const box = el('div', 'pwa-hint');
  box.append(el('h3', 'about-h', 'Home screen'));
  if (kind === 'ios') {
    box.append(el('p', 'about-p', 'To open the campus like an app: tap the Share button in your browser, then "Add to Home Screen".'));
  } else {
    box.append(el('p', 'about-p', 'To open the campus like an app: open your browser\'s menu and choose "Add to Home screen" or "Install app".'));
  }
  if (installEvent) {
    const b = el('button', 'btn btn-sm pwa-install', 'Add to Home Screen');
    b.type = 'button';
    b.addEventListener('click', () => {
      const ev = installEvent;
      if (!ev) return;
      installEvent = null;
      for (const other of document.querySelectorAll('.pwa-install')) other.remove(); // the same button in the other About panel
      try { ev.prompt(); } catch { /* the browser no longer offers it */ }
    });
    box.append(b);
  }
  return box;
}

function placeHints(root) {
  if (!APP_ON) return;
  for (const old of root.querySelectorAll('.pwa-hint')) old.remove();
  if (isStandalone()) return;
  for (const list of root.querySelectorAll('.about-controls')) {
    const section = hintSection();
    if (!section) return;
    const heading = list.previousElementSibling;
    (heading && heading.tagName === 'H3' ? heading : list).before(section);
  }
}

/** Called once by src/main.js at start-up. */
export function initPwa(root) {
  const standalone = APP_ON && isStandalone();
  document.documentElement.classList.toggle('pwa-standalone', standalone);
  if (APP_ON) {
    addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; placeHints(root); }); // no banner of the browser's either
    addEventListener('appinstalled', () => { installEvent = null; placeHints(root); });
    placeHints(root);
    // screens and panels are appended to the UI root as they are first needed
    try { new MutationObserver(() => placeHints(root)).observe(root, { childList: true }); } catch { /* no hint */ }
  }
  return { standalone, app: APP_ON };
}
