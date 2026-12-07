// Keyboard and mouse on desktop (the mouse rules are in ./mouse.js: right-drag turns the camera, a left click walks
// or picks); the UI feeds touch joystick and drag-look through api.input.
import { dragTurnsCamera, isWorldClick, ctrlComboToStop, pressStart, trackPress, stillHeld } from './mouse.js';
export class Input {
  constructor(canvas) {
    this.keys = new Set();
    this.lookDX = 0; this.lookDY = 0; this.zoom = 0;
    this.joy = { x: 0, y: 0 };
    this.jumpQueued = false; this.runToggle = false; this.bikeQueued = false;
    this.lastLookTime = -1e9;
    this.enabled = true;
    // Right button held for the camera: cursor changes immediately, and clears on release, Alt-Tab, or a hidden tab.
    // cameraDrag is set once the drag passes the deadzone, so a short right click still opens a person's menu.
    this.cameraHeld = false;
    this.cameraDrag = false;
    this.sawLook = false;
    const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
    addEventListener('keydown', (e) => {
      const k = e.code;
      if (typing() || !this.enabled) return;
      // Ctrl held while a window or dialog is open: the keys are the browser's (find, select all), and nobody walks
      // or dives behind the window
      if (e.ctrlKey && this.uiOpen?.() === 'panel') return;
      this.keys.add(k);
      if (k === 'Space') { this.jumpQueued = true; e.preventDefault(); }
      if (k === 'KeyB' && !e.repeat) this.bikeQueued = true;
      if (k === 'KeyE' && !e.repeat) this.talkQueued = true;
      if (k === 'KeyR' && !e.repeat && !e.ctrlKey) this.horseQueued = true; // R for ride (hunt: H opens help, I the bag; src/ui)
      if (k.startsWith('Arrow')) e.preventDefault();
      // Ctrl is the scoop and dive key: with it held, a game key must not also save the page, bookmark it, open
      // the find bar... (what the browser lets a page stop; Ctrl+W, Ctrl+T and Ctrl+N it does not)
      if (ctrlComboToStop(e, this.playing?.())) e.preventDefault();
    });
    // Two things are heard in the capture phase, before a text field can keep them to itself (chat, search and the
    // rest stop their key events from reaching the game: isolateKeys in src/ui/util.js). A key that went down in the
    // game may come up while such a field has the focus: it must not stay held. And a reload by the keyboard is a
    // reload wherever the focus is: Ctrl stops counting as held, so the page does not ask (see beforeunload).
    addEventListener('keyup', (e) => { this.keys.delete(e.code); }, true);
    addEventListener('keydown', (e) => {
      if (e.ctrlKey && (e.code === 'KeyR' || e.code === 'F5')) { this.keys.delete('ControlLeft'); this.keys.delete('ControlRight'); }
    }, true);
    // Ctrl+W closes the tab and no page can stop that. While the player holds Ctrl in the game, the browser at
    // least asks before it leaves; without Ctrl held, closing and reloading are as always.
    addEventListener('beforeunload', (e) => {
      if (!this.playing?.() || !(this.keys.has('ControlLeft') || this.keys.has('ControlRight'))) return;
      this.keys.clear(); // the key-up events are lost behind the browser's question
      e.preventDefault(); e.returnValue = '';
    });
    let drag = null, rightAt = -1e9, uiAtPress = '';
    // when the mouse acted, not when a busy page got round to hearing of it: on a slow frame a quick click would
    // otherwise count as a long press
    const at = (e) => (Number.isFinite(e.timeStamp) ? e.timeStamp : performance.now());
    const camCursor = (on) => {
      const root = globalThis.document?.documentElement;
      if (root?.classList?.toggle) root.classList.toggle('unr-cam-look', !!on);
    };
    const releaseCam = () => { this.cameraHeld = false; this.cameraDrag = false; camCursor(false); };
    const drop = () => { if (drag && drag.button === 2) rightAt = performance.now(); drag = null; releaseCam(); };
    addEventListener('blur', () => { this.keys.clear(); drop(); });
    addEventListener('pointerup', (e) => { if (e.button === 2) releaseCam(); });
    addEventListener('pointercancel', () => releaseCam());
    globalThis.document?.addEventListener?.('visibilitychange', () => {
      if (globalThis.document?.visibilityState === 'hidden') releaseCam();
    });
    // What was open when the press began ('panel': a window or dialog; 'menu': a small menu the press closes; '' the
    // world). Asked here, before any other listener of the page closes that menu on the same press.
    addEventListener('pointerdown', () => { uiAtPress = this.uiOpen?.() || ''; }, true);
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return; // UI handles touch
      drag = { ...pressStart(e), t0: at(e), ui: uiAtPress };
      if (e.button === 2) { rightAt = performance.now(); this.cameraHeld = true; camCursor(true); }
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!stillHeld(drag, e.buttons)) { drop(); return; } // let go where the page did not hear of it
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      trackPress(drag, e.clientX, e.clientY);
      // only a right-drag turns the camera (left is click-to-walk and pick); a deadzone keeps a click from turning the view
      if (dragTurnsCamera(drag)) { this.cameraDrag = true; this.look(dx, dy); }
    });
    const end = (e) => {
      if (drag && e.pointerId === drag.id) {
        // a left click without a drag = a click on the world (walk there / pick who is under it). noWalk: it began
        // with a small menu open, which it closed: it may still pick a person, it does not walk
        if (e.type === 'pointerup' && this.enabled && isWorldClick(drag, at(e) - drag.t0)) this.clickQueued = drag.ui === 'menu' ? { x: e.clientX, y: e.clientY, mouse: true, noWalk: true } : { x: e.clientX, y: e.clientY, mouse: true };
        drop();
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    canvas.addEventListener('wheel', (e) => { this.zoom += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // a right-drag that began on the canvas may end over a panel or outside the canvas: no browser menu there either
    addEventListener('contextmenu', (e) => { if ((drag && drag.button === 2) || performance.now() - rightAt < 400) e.preventDefault(); }, true);
  }
  look(dx, dy) { this.lookDX += dx; this.lookDY += dy; this.lastLookTime = performance.now(); }
  // api.input for the UI
  api() {
    return {
      setJoystick: (x, y) => { this.joy.x = x; this.joy.y = y; },
      setLook: (dx, dy) => this.look(dx * 1.4, dy * 1.4),
      jump: () => { this.jumpQueued = true; },
      toggleRun: (on) => { this.runToggle = on === undefined ? !this.runToggle : !!on; },
      toggleBike: () => { this.bikeQueued = true; },
      talk: () => { this.talkQueued = true; },
      toggleHorse: () => { this.horseQueued = true; },
      tapAt: (x, y) => { this.clickQueued = { x, y }; },
      zoom: (d) => { this.zoom += d; },
    };
  }
  // movement intent in camera space: x right, y forward
  move() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    x += this.joy.x; y += this.joy.y;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y, analog: Math.min(1, l) };
  }
  running() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.runToggle || Math.hypot(this.joy.x, this.joy.y) > 0.92; }
  camTurn() { let t = 0; if (this.keys.has('KeyQ')) t -= 1; if (this.keys.has('KeyE') && !this.talkAvailable) t += 1; return t; } // E talks when someone is near
  consumeLook() {
    const d = [this.lookDX, this.lookDY];
    this.lookDX = 0; this.lookDY = 0;
    this.sawLook = d[0] !== 0 || d[1] !== 0;
    return d;
  }
  consumeZoom() { const z = this.zoom; this.zoom = 0; return z; }
  consumeJump() { const j = this.jumpQueued; this.jumpQueued = false; return j; }
  consumeBike() { const b = this.bikeQueued; this.bikeQueued = false; return b; }
  consumeHorse() { const h = this.horseQueued; this.horseQueued = false; return h; }
  consumeClick() { const c = this.clickQueued; this.clickQueued = null; return c; }
  consumeTalk() { const t = this.talkQueued; this.talkQueued = false; return t; }
}
