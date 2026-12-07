// About panel: what this is, who it is not, what is simulated, privacy, data credits (licence texts and links), controls.
// Reachable from the title screen and from the game (the info button). Plain DOM, text nodes only; links are plain navigations
// (rel noopener noreferrer), nothing is requested until someone taps one.
import { h, creditInfo, externalLink } from './util.js';
import { GITHUB_REPO_URL, GITHUB_REPO_LABEL } from '../../shared/links.js';
import { createModal, controlsRows } from './modal.js';
import { createNetWatch } from './netutil.js';
import { docEls } from './chatmodals.js';
import { openSignupBuilt, openSignupOn } from './social/student.js';

// What the multiplayer server keeps in guest-only mode (auth & chat both off).
// matches server/README.md "What the server keeps about a guest"
export const SERVER_KEEPS = 'The multiplayer server keeps your random guest name, position and look while you are connected, and your name for ten minutes after you leave so a quick reconnect keeps it. Its logs hold only a scrambled (hashed) network address. If you report someone, the report is kept for 30 days for moderation. Nothing is sold or shared.';

export const PRIVACY_OPEN_LEAD = 'Accounts and chat are for people 18 or older — sign up with any valid, non-disposable email address (used once per sign-in to send a six-digit code via Brevo; we keep only a keyed hash, never the address). You can also explore campus as a Visitor without an account (anonymous treasure-hunt finds stay under a random browser token for up to 60 days and move to your account if you sign in).';
export const PRIVACY_OPEN_SUB = 'For signed-in accounts, we keep your saved character, game progress, session hash (30 days), and chat or reports (30 days for moderation); you can delete your account anytime in the chat menu. No ads, no tracking, and nothing is sold or shared.';

export const PRIVACY_UNR_LEAD = 'Accounts and chat are for people 18 or older with a @unr.edu or @nevada.unr.edu email address (used once per sign-in to send a six-digit code via Brevo; we keep only a keyed hash, never the address). You can also explore campus as a Visitor without an account (anonymous treasure-hunt finds stay under a random browser token for up to 60 days).';
export const PRIVACY_UNR_SUB = PRIVACY_OPEN_SUB;

export const SIMULATED_LINE = 'Some of the people you meet on campus are simulated.';

const L = {
  osm: 'https://www.openstreetmap.org/copyright',
  odbl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  usgs: 'https://www.usgs.gov/3d-elevation-program',
  meteo: 'https://open-meteo.com/',
  ccby: 'https://creativecommons.org/licenses/by/4.0/',
  three: 'https://threejs.org/',
};

/** a paragraph or list item built from plain strings and [text, href] pairs */
function rich(tag, cls, parts) {
  const el = h(tag, cls);
  for (const p of parts) {
    if (typeof p === 'string') el.append(document.createTextNode(p));
    else el.append(externalLink(p[0], p[1], 'about-link'));
  }
  return el;
}

/** Fill `body` with the About content. Returns { refresh() } (re-reads what depends on the server's switches). */
export function fillAbout(body, api, { loadTexts = () => import('./chatterms.js').then((m) => m.TEXTS) } = {}) {
  const info = creditInfo(api);
  body.append(h('h3', 'about-h', 'About'));
  body.append(h('p', 'about-p', 'A walkable, stylised version of the University of Nevada, Reno campus, built from public map and elevation data. Walk, run, fly a broom, and see who else is around.'));
  body.append(h('p', 'about-p about-strong', info.disclaimer));
  body.append(h('p', 'about-p', SIMULATED_LINE));
  body.append(rich('p', 'about-p about-oss', [
    'UNR Simulator is open source (MIT). Code, issues and contributions: ',
    [GITHUB_REPO_LABEL, GITHUB_REPO_URL],
  ]));

  body.append(h('h3', 'about-h', 'Privacy'));
  const privacy = h('p', 'about-p');
  const privacySub = h('p', 'about-p about-sub');
  const legalRow = h('p', 'about-p about-sub about-legal-links');
  const privacyBtn = h('button', 'about-link about-link-btn', 'Privacy notice');
  privacyBtn.type = 'button'; privacyBtn.setAttribute('aria-expanded', 'false');
  const termsBtn = h('button', 'about-link about-link-btn', 'Terms of use');
  termsBtn.type = 'button'; termsBtn.setAttribute('aria-expanded', 'false');
  legalRow.append(
    document.createTextNode('Read the full '),
    privacyBtn,
    document.createTextNode(' and '),
    termsBtn,
    document.createTextNode('.'),
  );
  const legalBox = h('div', 'about-legal-box'); legalBox.hidden = true;
  const legalBar = h('div', 'about-legal-bar');
  const legalTitle = h('span', 'about-legal-title');
  const legalHide = h('button', 'about-link about-link-btn', 'Hide'); legalHide.type = 'button';
  legalBar.append(legalTitle, legalHide);
  const legalDoc = h('div', 'si-doc allow-scroll'); legalDoc.tabIndex = 0;
  legalBox.append(legalBar, legalDoc);
  body.append(privacy, privacySub, legalRow, legalBox);

  let openDoc = null; // null | 'privacy' | 'terms'
  let cachedTexts = null;
  let loadSeq = 0;
  function closeLegal() {
    openDoc = null;
    legalBox.hidden = true;
    privacyBtn.setAttribute('aria-expanded', 'false');
    termsBtn.setAttribute('aria-expanded', 'false');
  }
  function showLegal(which) {
    if (openDoc === which) { closeLegal(); return; }
    openDoc = which;
    const isPriv = which === 'privacy';
    privacyBtn.setAttribute('aria-expanded', String(isPriv));
    termsBtn.setAttribute('aria-expanded', String(!isPriv));
    legalTitle.textContent = isPriv ? 'Privacy notice' : 'Terms of use';
    legalDoc.setAttribute('aria-label', legalTitle.textContent);
    legalBox.hidden = false;
    if (cachedTexts) {
      legalDoc.textContent = '';
      for (const el of docEls(isPriv ? cachedTexts.privacy : cachedTexts.terms)) legalDoc.append(el);
      legalDoc.scrollTop = 0;
      return;
    }
    const seq = ++loadSeq;
    legalDoc.textContent = '';
    legalDoc.append(h('p', 'si-doc-p', 'Loading...'));
    Promise.resolve().then(loadTexts).then((t) => {
      cachedTexts = t;
      if (seq !== loadSeq || openDoc !== which) return;
      legalDoc.textContent = '';
      for (const el of docEls(isPriv ? t.privacy : t.terms)) legalDoc.append(el);
      legalDoc.scrollTop = 0;
    }).catch(() => {
      if (seq !== loadSeq || openDoc !== which) return;
      legalDoc.textContent = '';
      legalDoc.append(h('p', 'si-doc-p', 'Could not load the text. Try again.'));
    });
  }
  privacyBtn.addEventListener('click', () => showLegal('privacy'));
  termsBtn.addEventListener('click', () => showLegal('terms'));
  legalHide.addEventListener('click', closeLegal);

  body.append(h('h3', 'about-h', 'Data and credits'));
  const ul = h('ul', 'about-credits');
  ul.append(
    rich('li', null, ['Map data © ', ['OpenStreetMap contributors', L.osm], ', available under the Open Database License (', ['ODbL', L.odbl], '). The campus map in this game is a database derived from it and stays under the ODbL.']),
    rich('li', null, ['Elevation, building heights and trees: ', ['U.S. Geological Survey 3D Elevation Program (3DEP)', L.usgs], ' lidar and bare-earth elevation, public domain.']),
    rich('li', null, ['Weather: ', ['Open-Meteo.com', L.meteo], ', ', ['CC BY 4.0', L.ccby], '.']),
    rich('li', null, ['Rendering: ', ['three.js', L.three], ' (MIT).']),
    rich('li', null, ['Multiplayer server: ws and Node.js (MIT). Built with Vite (MIT).']),
    rich('li', null, ['Map and elevation processing: NumPy, SciPy, laspy, pyproj, Shapely, pyosmium, tifffile and imagecodecs (BSD, MIT or Apache-2.0); lazrs (MIT or Apache-2.0). Screenshot tooling: Playwright (Apache-2.0).']),
    h('li', null, 'No official University logos, seals or wordmarks are used; building names are plain text from OpenStreetMap.'),
  );
  body.append(ul);

  body.append(h('h3', 'about-h', 'Controls'));
  const dl = h('dl', 'about-controls');
  for (const [k, v] of controlsRows(!!api.isMobile)) { const dt = h('dt'); dt.append(h('kbd', null, k)); dl.append(dt, h('dd', null, v)); }
  body.append(dl);

  const watch = createNetWatch(api);
  let last = null;
  function modeNow() {
    const net = api && api.net;
    const f = (net && net.features) || {};
    const open = openSignupOn(net) || (openSignupBuilt() && (!net || net.state !== 'online') && f.openSignup !== false);
    if (open) return 'open';
    const signIn = !!(f.auth || f.chat || f.pm);
    return signIn ? 'unr' : 'guest';
  }
  function refresh() {
    watch.check();
    const mode = modeNow();
    if (mode === last) return;
    last = mode;
    if (mode === 'open') {
      privacy.textContent = PRIVACY_OPEN_LEAD;
      privacySub.textContent = PRIVACY_OPEN_SUB;
      legalRow.hidden = false;
    } else if (mode === 'unr') {
      privacy.textContent = PRIVACY_UNR_LEAD;
      privacySub.textContent = PRIVACY_UNR_SUB;
      legalRow.hidden = false;
    } else {
      privacy.textContent = 'No accounts, no cookies, no tracking.';
      privacySub.textContent = SERVER_KEEPS;
      legalRow.hidden = true;
      closeLegal();
    }
  }
  watch.on('features', refresh);
  watch.on('state', refresh);
  refresh();
  return { refresh, closeLegal };
}

export function createAboutModal(api, onChange, opts) {
  const modal = createModal(api.title || 'About', 'modal-about', onChange);
  const parts = fillAbout(modal.body, api, opts);
  const open = modal.open;
  modal.open = () => { parts.closeLegal(); parts.refresh(); open(); };
  return modal;
}
