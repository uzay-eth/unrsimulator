// What Help says, as plain data (no DOM): the Help panel (src/ui/help.js: its Controls rows are written there, keyboardRows
// and touchRows, in the words #188 gave them), the short controls list of the About panel
// (src/ui/modal.js controlsRows) and the System window's Help (src/mmo/index.js openHelp) all read their rows here, so
// they say the same thing in the same words. Every row about a feature that has a switch is there only while that
// feature is on in the running build: the broom, snow, photo mode, the MMO shell (person menu, quests, quick slots,
// System window) and the calm HUD (one Menu button instead of the top buttons). Typing in chat and whispers between
// players depend on what the server offers (net.features).
import * as config from '../config.js';
import { CHAT_BOX } from './social/chat-box.js';

const urlParams = () => { try { return new URLSearchParams(typeof location !== 'undefined' ? location.search : ''); } catch { return new URLSearchParams(''); } };

/**
 * Which features are on. `api` is the object main.js gives the UI: after the world has loaded, api.snow and api.fly
 * are there exactly when snow and the broom are on (main.js), api.mmo once the MMO shell is installed. Before that the
 * build's switches decide, read the way main.js reads them (with the same URL overrides). `root`: the .unr-ui element
 * (its `calm` class says the calm HUD is on), when there is one.
 */
export function helpFeatures(api = {}, { cfg = config, params = urlParams(), root = null } = {}) {
  const live = !!api.world; // main.js sets api.world when the campus has loaded, before it sets api.snow / api.fly
  const bp = params.get('broom');
  const ui = params.get('ui');
  const f = api.net?.features || {};
  return {
    mobile: !!api.isMobile,
    snow: live ? !!api.snow : (params.has('snow') ? params.get('snow') !== '0' : !!cfg.SNOWBALL),
    broom: live ? !!api.fly : (bp === '0' || bp === 'off' ? false : bp === '1' || bp === 'on' || bp === 'true' ? true : !!cfg.BROOM),
    photo: !!cfg.PHOTO_MODE,
    mmo: !!api.mmo || !!cfg.MMO,
    calm: root ? root.classList.contains('calm') : (ui === 'calm' || (!!cfg.UI_CALM && ui !== 'off')),
    chat: !!f.chat, // typing your own words in chat
    pm: !!f.pm, // whispers between players
    chatPanel: !!(f.chat || f.pm || f.stream), // the chat panel is on screen at all (src/ui/chat.js hides it otherwise)
  };
}

/** The person menu's rows that work for everybody in this build, in the menu's order (src/mmo/menu-model.js). */
export function personMenuWords(f) {
  const w = [];
  if (f.pm) w.push('whisper');
  if (f.snow) w.push('duel invite');
  w.push('friend', 'profile', 'block');
  return w;
}
/** 'a, b and c' */
export const andList = (w) => (w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] : w[0] || '');
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** The quick slots of the MMO bar (src/mmo/hud.js) that do something in this build, each with its own key: slot 1 is
 *  always the snowball, 2 the wave, 3 the broom; a slot whose feature is off only says so when pressed. */
export function quickSlotList(f) { return [f.snow && ['1', 'snowball'], ['2', 'wave'], f.broom && ['3', 'broom']].filter(Boolean); }
export function quickSlotWords(f) { return quickSlotList(f).map(([, w]) => w); }
/** The keys of those slots as Help writes them: '1 2 3', '2 3', '1 2' or '2'. */
export function quickSlotKeys(f) { return quickSlotList(f).map(([k]) => k).join(' '); }
/** 'key 1 snowball, key 2 wave and key 3 broom': which key does what, so no key is promised for a slot that is off. */
export function quickSlotSentence(f) { return andList(quickSlotList(f).map(([k, w]) => `${k} ${w}`)); }

/** The Enter row of the keyboard list: [what, note] or null. Enter does nothing where the chat panel is not on screen
 *  (no chat, no whispers and no stream: playing offline). With whispers but no open chat it opens Messages. */
export function enterRow(f, { chatBox = CHAT_BOX } = {}) {
  const box = typeof f.chatBox === 'boolean' ? f.chatBox : chatBox;
  if (f.chat) return box ? ['Chat', 'Enter opens and sends; Esc closes; Tab switches All / Nearby; /w name whispers.'] : ['Chat', ''];
  if (!f.chatPanel) return null;
  if (f.pm) return ['Open the chat panel', 'Whispers are typed there. Typing in the open chat is off here; G has quick phrases.'];
  return ['Open the chat panel', 'Typing your own words is off here; G has quick phrases.'];
}

/** Where photo mode is opened from on a touch screen (none: photo mode is off). */
export function photoTouchPath(f) {
  if (!f.photo) return '';
  if (!f.calm) return 'the camera button at the top';
  return f.mmo ? 'Menu, then All tools, then Photo mode' : 'Menu, then Photo mode';
}

/** The Help panel's tabs: [id, label]. The Broom tab only while the broom is on. */
export function helpTabs(f) {
  return [['controls', 'Controls'], ['screen', 'The screen'], ['levels', 'Levels'], ['collect', 'Collecting'], ...(f.broom ? [['riding', 'Broom']] : [])];
}

// ---- the About panel's short list (src/ui/modal.js controlsRows): [key, what] pairs, the same words as above
export function shortRows(f) {
  if (f.mobile) {
    const r = [['Left stick', 'Move'], ['Drag the screen', 'Look around'], ['Jump button', 'Jump'], ['Run button', 'Run on / off']];
    if (f.broom) r.push(['Broom button', 'Hop on / off']);
    r.push(['Emote button', 'Emotes and quick phrases']);
    if (f.snow) r.push(['Scoop and Throw buttons', 'Snowballs']);
    if (f.mmo) r.push(['Press and hold a person', 'Their menu']);
    if (f.mmo) r.push(['Quest scrolls', 'New quests']);
    r.push(['Mini-map', 'Open the full map and search']);
    if (f.photo) r.push([cap(photoTouchPath(f)), 'Photo mode']);
    if (f.calm) r.push(['Menu button', f.mmo ? 'The System window: help and all the tools' : 'All the tools and help']);
    else r.push(['Top buttons', 'Character, bag, time and weather, help']);
    return r;
  }
  const r = [['W A S D / arrows', 'Move'], ['Right mouse button, held', 'Turn the camera'], ['Left click', f.mmo ? 'Walk there, or open a person\'s menu' : 'Walk there']];
  if (f.snow) r.push(['Ctrl', f.broom ? 'Scoop snow; dive on the broom' : 'Scoop snow'], ['F', 'Aim and throw a snowball']);
  else if (f.broom) r.push(['Ctrl', 'Dive on the broom']);
  r.push(['Shift', 'Run'], ['Space', 'Jump']);
  if (f.broom) r.push(['T', 'Broom on / off']);
  if (f.photo) r.push(['P', 'Photo mode']);
  r.push(['G', 'Emotes and quick phrases']);
  if (f.mmo) r.push(['J', 'Quests']);
  r.push(['C', 'Character sheet'], ['I', 'Bag'], ['M', 'Map'], ['/', 'Search places'], ['H', 'Help and all the controls'], ['Esc', 'Close panels']);
  return r;
}

// ---- the System window's Help (src/mmo/index.js openHelp): [key, what] pairs. Only built while the MMO shell is on.
export function systemHelpRows(f) {
  const menu = cap(andList([...personMenuWords(f), 'report']));
  if (f.mobile) {
    const r = [['Press and hold a person', menu], ['Quest scrolls on the left', 'New quests. Tap one to read the letter'], ['Quests button', 'All your quests']];
    if (f.snow) r.push(['Scoop and Throw buttons', 'Hold Scoop by snow to pack snowballs; hold Throw to aim, let go to throw']);
    if (f.broom) r.push(['Broom button', 'Hop on or off; while you fly, hold Climb or Dive']);
    if (f.photo) r.push(['Photo mode', photoTouchPath(f)]);
    return r;
  }
  const r = [['Esc', 'Close the top window, or open this system window'], ['Click a person', menu + ' (left or right click)'], ['Click the ground', 'Walk there'], ['Right mouse button, held', 'Turn the camera']];
  if (f.snow) r.push(['Ctrl', f.broom ? 'Scoop snow; dive on the broom' : 'Scoop snow'], ['F', 'Aim and throw a snowball']);
  else if (f.broom) r.push(['Ctrl', 'Dive on the broom']);
  r.push([quickSlotKeys(f).replace(/^1 2 3$/, '1 – 3'), 'Quick slots: ' + quickSlotSentence(f)], ['J', 'Quests'], ['Scrolls on the left', 'New quests. Click one to read the letter']);
  if (f.photo) r.push(['P', 'Photo mode']);
  r.push(['Press and hold a person', 'The same menu on a touch screen']);
  return r;
}
