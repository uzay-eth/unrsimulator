// Campus Guide switch (docs/designs/campus-guide.md section 1): the small eager part of src/campusguide.
// The server says the Guide is on with {t:'cg_cfg', on:true, v:1} right after every welcome; nothing else turns it on.
// Everything heavy (Sage, the bubble, the conversation, the chat line, the Enter hint) is the lazy chunk ./index.js,
// fetched only once a cg_cfg {on:true} has arrived. No three.js, no DOM, no shared/ import here: this file is in the
// main bundle, and `CFG_T` is checked against shared/campus-guide.js CG_MSG.cfg by src/npc/campus-guide.test.mjs.
//
// How the race is avoided: the cg_cfg frame comes right after welcome, which can be long before src/main.js installs
// the lazy extras (its setTimeout(…, 250) block after the world is ready) or after it. So the frame is not listened
// for by the installer: attachCampusGuideSwitch(net) is called in main.js next to funnelAttachNet(engine.net), right
// after the net is made in engine.load() and before it connects (title screen or Play), so it sees every welcome and
// every cg_cfg of every connection. It only latches the state. installCampusGuide() reads the latch when it runs and
// follows its changes afterwards, so a cg_cfg that came before the install and one that comes after both count.
//
// Per connection: a new welcome means a new connection (or a reconnect), whose own cg_cfg decides. The latch keeps
// what it had for CG_REGRACE_MS after that welcome and turns off if no cg_cfg {on:true} arrives for that connection
// in time (a server without the switch, or an older server). It does not drop to off at the welcome itself: the
// server's cg_cfg follows the welcome within the same tick, and going off and on again would rebuild Sage on every
// reconnect. A cg_cfg {on:false} (or any cg_cfg without on:true) turns it off at once.

export const CFG_T = 'cg_cfg';
export const CG_REGRACE_MS = 3000;

/**
 * The latch, as a plain state machine (tests drive it without a net).
 * -> { get on, welcome(), frame(m), onChange(fn) -> off, onCfg(fn) -> off, dispose() }
 */
export function createCgLatch({ setT = setTimeout, clearT = clearTimeout, graceMs = CG_REGRACE_MS } = {}) {
  let on = false;
  let conn = 0;       // counts welcomes: one per connection
  let cfgConn = -1;   // the connection whose cg_cfg {on:true} we have
  let timer = null;
  const subs = new Set();
  const cfgSubs = new Set(); // every cg_cfg frame, also one that changes nothing (a retry of a failed chunk load)
  const set = (v) => {
    if (on === v) return;
    on = v;
    for (const fn of [...subs]) { try { fn(on); } catch (e) { console.error('[campusguide] switch', e); } }
  };
  const stopTimer = () => { if (timer) { clearT(timer); timer = null; } };
  return {
    get on() { return on; },
    welcome() {
      conn++;
      stopTimer();
      if (!on) return; // off stays off until this connection's cg_cfg
      const mine = conn;
      timer = setT(() => { timer = null; if (conn === mine && cfgConn !== mine) set(false); }, graceMs);
    },
    frame(m) {
      if (!m || typeof m !== 'object' || m.t !== CFG_T) return;
      stopTimer();
      if (m.on === true) { cfgConn = conn; set(true); } else { cfgConn = -1; set(false); }
      for (const fn of [...cfgSubs]) { try { fn(on); } catch (e) { console.error('[campusguide] switch', e); } }
    },
    onChange(fn) { if (typeof fn !== 'function') return () => {}; subs.add(fn); return () => subs.delete(fn); },
    onCfg(fn) { if (typeof fn !== 'function') return () => {}; cfgSubs.add(fn); return () => cfgSubs.delete(fn); },
    dispose() { stopTimer(); subs.clear(); cfgSubs.clear(); },
  };
}

let latch = null;
let detach = null;

/** Called once in src/main.js as soon as engine.net exists, before it connects. Safe without a net (offline page). */
export function attachCampusGuideSwitch(net) {
  if (!net || typeof net.on !== 'function') return () => {};
  if (detach) detach();
  latch = latch || createCgLatch();
  const offs = [
    net.on('welcome', () => latch.welcome()),
    net.on('message', (m) => { if (m && m.t === CFG_T) latch.frame(m); }),
  ];
  detach = () => { for (const off of offs) { try { off?.(); } catch { /* ignore */ } } detach = null; };
  return detach;
}

/** The page's latch (null before attachCampusGuideSwitch). */
export function campusGuideSwitch() { return latch; }

let installed = null;

export const CG_RETRY_MS = Object.freeze([2000, 5000, 15000]);

/**
 * Called once in src/main.js's deferred extras block. Does nothing (no chunk, no DOM, no class) until the latch is on;
 * then loads ./index.js and mounts the Guide; when the latch goes off again, removes all of it. A second call returns
 * the first handle. A load that fails (a network blip) is tried again after CG_RETRY_MS while the latch stays on, then
 * not until the next cg_cfg {on:true} (which also tries at once while nothing is mounted).
 * -> { get mounted, dispose() } | null without a latch
 */
export function installCampusGuide(engine, api, ui, uiRoot, params, { load = () => import('./index.js'), sw = latch, setT = setTimeout, clearT = clearTimeout, retryMs = CG_RETRY_MS } = {}) {
  if (installed) return installed;
  if (!sw) return null;
  let mounted = null, loading = null, disposed = false;
  let retry = null, tries = 0; // the pending retry timer; failed loads since the last cg_cfg or success
  const stopRetry = () => { if (retry) { clearT(retry); retry = null; } };
  const mount = () => {
    if (mounted || loading || disposed) return;
    stopRetry();
    loading = Promise.resolve().then(load).then((m) => {
      loading = null; tries = 0;
      if (disposed || !sw.on || mounted) return;
      mounted = m.mountCampusGuide({ engine, api, ui, uiRoot, params, latch: sw });
    }).catch((e) => {
      loading = null; console.error('campusguide', e);
      if (disposed || !sw.on || mounted || tries >= retryMs.length) return;
      retry = setT(() => { retry = null; if (!disposed && sw.on) mount(); }, retryMs[tries++]);
    });
  };
  const unmount = () => { stopRetry(); const m = mounted; mounted = null; try { m?.dispose(); } catch (e) { console.error('campusguide', e); } };
  const offChange = sw.onChange((on) => (on ? mount() : unmount()));
  const offCfg = sw.onCfg?.((on) => { if (on && !mounted && !loading && !disposed) { tries = 0; mount(); } }) || (() => {});
  if (sw.on) mount();
  installed = {
    get mounted() { return mounted; },
    get loading() { return loading; },
    dispose() { if (disposed) return; disposed = true; offChange(); offCfg(); unmount(); if (installed === this) installed = null; },
  };
  return installed;
}

/** Tests only: forget the page-wide latch and install. */
export function _resetCampusGuideSwitch() { installed?.dispose(); installed = null; detach?.(); latch?.dispose(); latch = null; }
