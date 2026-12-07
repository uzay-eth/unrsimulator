// Paint the N: what src/main.js needs before the lazy chunk is there (so this file stays tiny).
// The map and search entry of the trailhead, the switch, and the boot call. The coordinates are
// server/paintn/rules.js TRAILHEAD (a test keeps the two equal).
export const TRAILHEAD_PLACE = { name: 'Trail to the N', kind: 'poi', x: -1138, z: -1496, aka: ['The N', 'Paint the N', 'Hillside N'] };

// on = the build switch (config.PAINT_N), unless the address says ?paintn=0
export function paintNOn(configSwitch, params) { return !!configSwitch && params?.get?.('paintn') !== '0'; }

// Called right after engine.run(ui), before the HUD exists. Two things cannot wait for the lazy chunk:
//  - the server's first 'paintn' frame carries this connection's ticket and may arrive before the chunk does
//    (?play, a quick tap on Play, a slow network): it is kept here and handed over;
//  - the key gate must be registered before the HUD's own window listener (same phase, order of registration), or the
//    map, bag and emote keys would still work behind the climb and the painting.
export function bootPaintN(engine, ui, api, load = () => import('./index.js')) {
  const boot = { ticket: null, last: null, busy: false, onEscape: null };
  const off = engine.net?.on?.('message', (m) => { if (!m || m.t !== 'paintn') return; if (typeof m.k === 'string') boot.ticket = m; boot.last = m; });
  addEventListener('keydown', (e) => {
    if (!boot.busy) return;
    e.stopImmediatePropagation(); // listeners only: a focused button of the game still answers Enter and Space
    if (e.key === 'Escape') boot.onEscape?.();
  }, true);
  const attach = () => { // @october
  return load().then((m) => { off?.(); return m.attachPaintN(engine, ui, api, boot); }).catch((e) => { console.error('paintn', e); return null; });
  }; // @october
  engine.paintNReady = attach(); // @october
  return engine.paintNReady; // @october
}
