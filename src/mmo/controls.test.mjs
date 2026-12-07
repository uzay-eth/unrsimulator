// Desktop mouse and Ctrl controls: right-drag turns the camera, a left click walks or opens a person's menu, Ctrl
// scoops and dives beside X. The rules are in src/engine/mouse.js; this file also drives the real Input class, the
// follow camera and the snow system with a scripted page, and checks the wiring in the engine and the MMO shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { DRAG_PX, CLICK_MAX_MS, dragTurnsCamera, isWorldClick, isShortRightClick, ctrlComboToStop, ctrlDives, pressStart, trackPress, stillHeld, CTRL_GAME_KEYS, CTRL_UNSTOPPABLE } from '../engine/mouse.js';
import { personGestures } from './gestures.js';
import { Input } from '../engine/input.js';
import { FollowCamera } from '../player/camera.js';
import { emptyHandsHint } from '../snow/state.js';
import { installSnowSocketHook } from '../snow/net.js';
import { createSnowSystem } from '../snow/system.js';
import { isolateKeys } from '../ui/util.js';

// A page's listeners with their phase, and a text field of the game on it: the field is wrapped by the real
// isolateKeys, so a key event that starts in it reaches the window's capture listeners and then stops.
function listeners() {
  const map = new Map();
  return {
    map,
    add(ev, fn, opt) { if (!map.has(ev)) map.set(ev, []); map.get(ev).push({ fn, capture: opt === true || !!opt?.capture }); },
    remove(ev, fn, opt) { const c = opt === true || !!opt?.capture; const l = map.get(ev) || []; const i = l.findIndex((x) => x.fn === fn && x.capture === c); if (i >= 0) l.splice(i, 1); },
    run(ev, e, phase) { for (const l of [...(map.get(ev) || [])]) if (phase === undefined || l.capture === (phase === 'capture')) l.fn(e); },
  };
}
function textField(win) {
  const own = listeners();
  const el = { tagName: 'INPUT', addEventListener: own.add };
  isolateKeys(el);
  // an event that starts in the field: down through the window (capture), the field itself, then up again unless stopped
  const dispatch = (ev, e) => {
    let stopped = false;
    const full = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, target: el, ...e, type: ev };
    win.run(ev, full, 'capture');
    own.run(ev, full);
    if (!stopped) win.run(ev, full, 'bubble');
    return full;
  };
  return { el, dispatch };
}

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('mouse rules: only a right-drag turns the camera; a left click is a world click; a drag, a long press and Ctrl+click are not', () => {
  const press = (button, moved = 0, ctrl = false) => ({ button, moved, ctrl });
  // camera
  assert.equal(dragTurnsCamera(press(2, DRAG_PX)), true);
  assert.equal(dragTurnsCamera(press(2, 400)), true);
  assert.equal(dragTurnsCamera(press(2, DRAG_PX - 1)), false, 'inside the deadzone a right press is still a click');
  assert.equal(dragTurnsCamera(press(0, 400)), false, 'a left drag does not turn the camera');
  assert.equal(dragTurnsCamera(press(1, 400)), false, 'nor the middle button');
  assert.equal(dragTurnsCamera(null), false);
  // world click
  assert.equal(isWorldClick(press(0, 0), 80), true);
  assert.equal(isWorldClick(press(0, DRAG_PX - 1), 300), true);
  assert.equal(isWorldClick(press(0, DRAG_PX), 80), false, 'a left press that drags does not walk');
  assert.equal(isWorldClick(press(0, 0), CLICK_MAX_MS), false, 'a press held without moving is not a click');
  assert.equal(isWorldClick(press(0, 0, true), 80), false, 'Ctrl + left click (a right click on a Mac) does nothing');
  assert.equal(isWorldClick(press(2, 0), 80), false, 'a right click never walks');
  // the person menu by right click: a short click, never the end of a drag
  assert.equal(isShortRightClick(press(2, 0)), true);
  assert.equal(isShortRightClick(press(2, DRAG_PX)), false);
  assert.equal(isShortRightClick({ button: 2, moved: 0, ctrl: true }), false, 'Ctrl + click on a Mac may come as the right button');
  // a press that began over a window or dialog is that window's; one that began with a small menu open still counts
  assert.equal(isWorldClick({ button: 0, moved: 0, ui: 'panel' }, 80), false);
  assert.equal(isWorldClick({ button: 0, moved: 0, ui: 'menu' }, 80), true);
  // one measure of movement for the camera and for the menu: the sum of every step, not the distance from the start
  const pr = pressStart({ pointerId: 1, clientX: 500, clientY: 400, button: 2, ctrlKey: false });
  assert.equal(trackPress(pr, 505, 400), 5);
  assert.equal(trackPress(pr, 500, 400), 10, 'there and back is a drag');
  assert.equal(dragTurnsCamera(pr), true);
  assert.equal(isShortRightClick(pr), false);
  // a button let go where the page did not hear of it
  assert.equal(stillHeld({ button: 2 }, 2), true);
  assert.equal(stillHeld({ button: 2 }, 0), false);
  assert.equal(stillHeld({ button: 2 }, 1), false, 'only the left button is down now');
  assert.equal(stillHeld({ button: 0 }, 1), true);
  assert.equal(stillHeld({ button: 0 }, undefined), true, 'an event that does not say is not a release');
  assert.equal(isShortRightClick(press(0, 0)), false);
  // one press is never both a camera drag and a click
  for (let moved = 0; moved < 20; moved++) for (const b of [0, 2]) {
    const p = press(b, moved);
    assert.ok(!(dragTurnsCamera(p) && (isWorldClick(p, 50) || isShortRightClick(p))), `button ${b}, moved ${moved}`);
  }
});

test('Ctrl with a game key is kept from the browser where a page can; what cannot be stopped is listed', () => {
  const e = (code, extra = {}) => ({ code, ctrlKey: true, metaKey: false, altKey: false, ...extra });
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyX', 'KeyQ', 'KeyE', 'Space']) assert.equal(ctrlComboToStop(e(k), true), true, k);
  assert.equal(ctrlComboToStop(e('KeyS'), false), false, 'not on the title screen: there Ctrl+S is the browser\'s');
  assert.equal(ctrlComboToStop(e('KeyL'), true), false, 'a key the game does not use is left alone (the address bar)');
  assert.equal(ctrlComboToStop(e('KeyV'), true), false);
  assert.equal(ctrlComboToStop(e('KeyR'), true), false, 'reload stays the browser\'s');
  assert.equal(ctrlComboToStop(e('KeyC'), true), false, 'and so does copy');
  assert.equal(ctrlComboToStop({ code: 'KeyS', ctrlKey: false }, true), false);
  assert.equal(ctrlComboToStop(e('KeyS', { altKey: true }), true), false, 'AltGr combinations are for typing');
  assert.equal(ctrlComboToStop(e('KeyS', { metaKey: true }), true), false);
  // with Shift as well: the movement keys only (Shift is run); Ctrl+Shift+I and J are the developer tools
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) assert.equal(ctrlComboToStop(e(k, { shiftKey: true }), true), true, 'Ctrl+Shift+' + k);
  for (const k of ['KeyI', 'KeyJ', 'KeyB', 'KeyM', 'KeyP', 'Digit1']) assert.equal(ctrlComboToStop(e(k, { shiftKey: true }), true), false, 'Ctrl+Shift+' + k);
  assert.equal(ctrlComboToStop(e('KeyP'), true), true, 'P is the photo key: no print dialog');
  // the broom's dive: Ctrl, but not with Alt (AltGr on a Windows keyboard is Ctrl + Alt)
  assert.equal(ctrlDives(new Set(['ControlLeft'])), true);
  assert.equal(ctrlDives(new Set(['ControlRight', 'KeyW'])), true);
  assert.equal(ctrlDives(new Set(['ControlLeft', 'AltRight'])), false);
  assert.equal(ctrlDives(new Set(['KeyW'])), false);
  assert.equal(ctrlDives(undefined), false);
  assert.ok(CTRL_GAME_KEYS.has('KeyW'));
  assert.deepEqual(CTRL_UNSTOPPABLE.slice(0, 4), ['Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Ctrl+Tab']);
});

// ---- the real Input class on a scripted page ----
function page() {
  const prev = { addEventListener: globalThis.addEventListener, document: globalThis.document };
  const win = listeners(), can = listeners();
  const field = textField(win);
  globalThis.addEventListener = win.add;
  // what the page "contains": document.querySelector matches when any part of its selector list is in here
  const present = new Set();
  const cam = new Set();
  globalThis.document = {
    activeElement: null,
    visibilityState: 'visible',
    documentElement: { classList: { toggle(name, on) { if (on) cam.add(name); else cam.delete(name); }, contains: (n) => cam.has(n) } },
    querySelector: (sel) => (String(sel).split(',').some((q) => present.has(q.trim())) ? {} : null),
    addEventListener(ev, fn) { win.add(ev, fn); },
  };
  const canvas = { addEventListener: can.add, setPointerCapture() {} };
  const input = new Input(canvas);
  let playing = true, ui = '';
  input.playing = () => playing;
  input.uiOpen = () => ui;
  const fire = (map, ev, e) => { const full = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, ctrlKey: false, ...e, type: ev }; map.run(ev, full, 'capture'); map.run(ev, full, 'bubble'); return full; };
  return {
    input, canvasEl: canvas, present, cam, setPlaying(v) { playing = v; }, setUi(v) { ui = v; },
    canvas: (ev, e) => fire(can, ev, e), window: (ev, e) => fire(win, ev, e),
    // a key event in a text field of the game (chat, search): focus() puts the caret there, blurField() takes it out
    field: (ev, e) => field.dispatch(ev, { ctrlKey: false, ...e }),
    focusField() { globalThis.document.activeElement = field.el; }, blurField() { globalThis.document.activeElement = null; },
    // press at (x, y), move through the points, release at the last
    gesture(button, pts, { ctrlKey = false, pointerType = 'mouse' } = {}) {
      const [x0, y0] = pts[0];
      fire(win, 'pointerdown', { button, clientX: x0, clientY: y0, ctrlKey, pointerType }); // the window hears it first (capture)
      fire(can, 'pointerdown', { button, clientX: x0, clientY: y0, ctrlKey, pointerType });
      for (const [x, y] of pts.slice(1)) fire(can, 'pointermove', { button, clientX: x, clientY: y, pointerType });
      const [x1, y1] = pts.at(-1);
      fire(can, 'pointerup', { button, clientX: x1, clientY: y1, ctrlKey, pointerType });
    },
    restore() { globalThis.addEventListener = prev.addEventListener; globalThis.document = prev.document; },
  };
}

test('right button shows the camera cursor until release, blur, or a hidden tab', () => {
  const p = page();
  try {
    p.canvas('pointerdown', { button: 2, clientX: 10, clientY: 10 });
    assert.equal(p.cam.has('unr-cam-look'), true, 'cursor changes as soon as the right button is held');
    assert.equal(p.input.cameraDrag, false, 'a press with no movement is not a camera turn yet');
    p.canvas('pointermove', { button: 2, clientX: 40, clientY: 12, buttons: 2 });
    assert.equal(p.input.cameraDrag, true);
    p.input.consumeLook();
    assert.equal(p.input.sawLook, true, 'the frame that follows still knows the mouse turned the view');
    p.window('blur', {});
    assert.equal(p.cam.has('unr-cam-look'), false);
    assert.equal(p.input.cameraHeld, false, 'Alt-Tab does not leave the cursor stuck');
    p.canvas('pointerdown', { button: 2, clientX: 8, clientY: 8 });
    globalThis.document.visibilityState = 'hidden';
    p.window('visibilitychange', {});
    assert.equal(p.cam.has('unr-cam-look'), false, 'a hidden tab clears it');
    globalThis.document.visibilityState = 'visible';
    p.canvas('pointerdown', { button: 2, clientX: 8, clientY: 8 });
    p.window('pointerup', { button: 2 });
    assert.equal(p.cam.has('unr-cam-look'), false, 'releasing outside the canvas clears it');
    p.canvas('pointerdown', { button: 2, clientX: 8, clientY: 8 });
    p.window('pointercancel', { button: 2 });
    assert.equal(p.cam.has('unr-cam-look'), false, 'a cancelled pointer clears it');
  } finally { p.restore(); }
});

test('Input: a right-drag turns the camera by what the mouse moved and queues no click; a left drag does neither', () => {
  const p = page();
  try {
    p.gesture(2, [[500, 400], [520, 400], [620, 410], [900, 380]]);
    const [dx, dy] = p.input.consumeLook();
    assert.ok(dx > 250 && dx <= 400, 'dx ' + dx);
    assert.ok(Math.abs(dy) <= 30, 'dy ' + dy);
    assert.ok(!p.input.consumeClick(), 'a right-drag is no click');
    // the same movement with the left button: the view stays, and nobody walks
    p.gesture(0, [[500, 400], [520, 400], [620, 410], [900, 380]]);
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    assert.ok(!p.input.consumeClick(), 'a left press that drags does not walk');
    // a right click without a drag turns nothing either (src/mmo opens the person menu on it)
    p.gesture(2, [[500, 400], [501, 401]]);
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    assert.ok(!p.input.consumeClick());
  } finally { p.restore(); }
});

test('Input: a left click queues one world click from the mouse; Ctrl+click, touch and a disabled input queue none', () => {
  const p = page();
  try {
    p.gesture(0, [[640, 480], [641, 480]]);
    assert.deepEqual(p.input.consumeClick(), { x: 641, y: 480, mouse: true });
    assert.ok(!p.input.consumeClick(), 'once');
    p.gesture(0, [[640, 480]], { ctrlKey: true });
    assert.ok(!p.input.consumeClick(), 'Ctrl + left click: a Mac\'s right click neither walks nor picks');
    p.gesture(0, [[640, 480]], { pointerType: 'touch' });
    assert.ok(!p.input.consumeClick(), 'touch does not come through the canvas listeners (src/ui feeds it)');
    // a click is timed by when the mouse acted, not by when the page handled it (a slow frame may lie between)
    p.canvas('pointerdown', { clientX: 640, clientY: 480, timeStamp: 5000 });
    p.canvas('pointerup', { clientX: 640, clientY: 480, timeStamp: 5120 });
    assert.deepEqual(p.input.consumeClick(), { x: 640, y: 480, mouse: true });
    p.canvas('pointerdown', { clientX: 640, clientY: 480, timeStamp: 6000 });
    p.canvas('pointerup', { clientX: 640, clientY: 480, timeStamp: 6000 + CLICK_MAX_MS });
    assert.ok(!p.input.consumeClick(), 'a long press is not a click');
    p.input.enabled = false; // photo mode
    p.gesture(0, [[640, 480]]);
    assert.ok(!p.input.consumeClick());
    p.input.enabled = true;
    // a tap sent by the touch layer is not marked as a mouse click (the engine walks on it only with the older controls)
    p.input.api().tapAt(10, 20);
    assert.deepEqual(p.input.consumeClick(), { x: 10, y: 20 });
  } finally { p.restore(); }
});

test('Input: no browser menu on the canvas, nor where a right-drag ends; a menu elsewhere is left alone', () => {
  const p = page();
  try {
    assert.equal(p.canvas('contextmenu', {}).defaultPrevented, true);
    // during and just after a right press that began on the canvas, wherever the pointer is
    p.canvas('pointerdown', { button: 2, clientX: 5, clientY: 5 });
    assert.equal(p.window('contextmenu', {}).defaultPrevented, true);
    p.canvas('pointerup', { button: 2, clientX: 900, clientY: 5 });
    assert.equal(p.window('contextmenu', {}).defaultPrevented, true);
  } finally { p.restore(); }
  const q = page();
  try {
    assert.equal(q.window('contextmenu', {}).defaultPrevented, false, 'a right click on a text field far from any drag keeps its menu');
  } finally { q.restore(); }
});

test('Input: Ctrl held with a game key is stopped while playing; leaving the page with Ctrl held asks first', () => {
  const p = page();
  try {
    p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
    assert.equal(p.input.keys.has('ControlLeft'), true, 'the broom reads Ctrl from here');
    assert.equal(p.window('keydown', { code: 'KeyS', ctrlKey: true }).defaultPrevented, true, 'Ctrl+S does not open the save dialog');
    assert.equal(p.window('keydown', { code: 'KeyD', ctrlKey: true }).defaultPrevented, true);
    assert.ok(p.input.move().x > 0.5, 'and the key still moves the player');
    assert.equal(p.window('keydown', { code: 'KeyL', ctrlKey: true }).defaultPrevented, false);
    // Ctrl+W cannot be stopped by any page: the browser is at least made to ask
    const leave = p.window('beforeunload', {});
    assert.equal(leave.defaultPrevented, true);
    assert.equal(leave.returnValue, '');
    assert.equal(p.input.keys.size, 0, 'no key stays down behind the browser\'s question');
    // without Ctrl held, closing or reloading is as always
    assert.equal(p.window('beforeunload', {}).defaultPrevented, false);
    // a reload by the keyboard is a reload: no question, though Ctrl is down (Ctrl+R, Ctrl+Shift+R, Ctrl+F5)
    for (const [code, extra] of [['KeyR', {}], ['KeyR', { shiftKey: true }], ['F5', {}]]) {
      p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
      assert.equal(p.window('keydown', { code, ctrlKey: true, ...extra }).defaultPrevented, false, 'Ctrl+' + code);
      assert.equal(p.window('beforeunload', {}).defaultPrevented, false, 'Ctrl+' + code + ' reloads without a question');
      p.window('keyup', { code }); p.window('keyup', { code: 'ControlLeft' });
    }
    assert.ok(!p.input.consumeHorse?.(), 'and Ctrl+R is not the old ride key');
    // Ctrl went down in the game, then a window came up or a text field took the keys, Ctrl still down: the reload
    // that follows is not questioned either
    for (const cover of ['window', 'field']) {
      p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
      assert.equal(p.input.keys.has('ControlLeft'), true);
      if (cover === 'window') p.setUi('panel'); else globalThis.document.activeElement = { tagName: 'INPUT' };
      for (const code of ['KeyR', 'F5']) {
        p.window('keydown', { code: 'ControlLeft', ctrlKey: true, repeat: true }); // the held key repeats
        assert.equal(p.window('keydown', { code, ctrlKey: true }).defaultPrevented, false);
        assert.equal(p.window('beforeunload', {}).defaultPrevented, false, 'Ctrl+' + code + ' with a ' + cover + ' open reloads without a question');
      }
      p.setUi(''); globalThis.document.activeElement = null;
      p.window('keyup', { code: 'ControlLeft' });
    }
    // The chat and the search field keep their key events from the game (the real isolateKeys). Ctrl went down in
    // the game, the player clicked into the field: a reload from there is not questioned...
    for (const code of ['KeyR', 'F5']) {
      p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
      p.focusField();
      p.field('keydown', { code, ctrlKey: true });
      assert.equal(p.window('beforeunload', {}).defaultPrevented, false, 'Ctrl+' + code + ' typed in the chat field reloads without a question');
      p.field('keyup', { code }); p.field('keyup', { code: 'ControlLeft' }); p.blurField();
    }
    // ...and a key let go in the field is let go for the game: no Ctrl stays down (a later F5 would be questioned,
    // the broom would dive), and nobody keeps walking
    p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
    p.window('keydown', { code: 'KeyW' });
    assert.ok(p.input.move().analog > 0);
    p.focusField();
    p.field('keyup', { code: 'KeyW' });
    p.field('keyup', { code: 'ControlLeft' });
    assert.equal(p.input.keys.size, 0, 'keys let go inside a text field are not held');
    assert.equal(p.input.move().analog, 0);
    assert.equal(p.window('beforeunload', {}).defaultPrevented, false);
    // what is typed in the field is still the field's alone
    p.field('keydown', { code: 'KeyD' }); p.field('keydown', { code: 'ControlLeft', ctrlKey: true });
    assert.equal(p.input.keys.size, 0, 'typing moves nobody');
    p.field('keyup', { code: 'KeyD' }); p.field('keyup', { code: 'ControlLeft' });
    p.blurField();
    // the developer tools stay reachable
    p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
    assert.equal(p.window('keydown', { code: 'KeyI', ctrlKey: true, shiftKey: true }).defaultPrevented, false);
    assert.equal(p.window('keydown', { code: 'KeyJ', ctrlKey: true, shiftKey: true }).defaultPrevented, false);
    p.window('keyup', { code: 'KeyI' }); p.window('keyup', { code: 'KeyJ' }); p.window('keyup', { code: 'ControlLeft' });
    // a window or dialog open: Ctrl with a key is the browser's (find in Help), and nobody walks or dives behind it
    p.setUi('panel');
    p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
    assert.equal(p.window('keydown', { code: 'KeyF', ctrlKey: true }).defaultPrevented, false, 'Ctrl+F finds in the open panel');
    assert.equal(p.window('keydown', { code: 'KeyD', ctrlKey: true }).defaultPrevented, false);
    assert.equal(p.input.move().analog, 0, 'Ctrl+D behind a window moves nobody');
    assert.equal(p.input.keys.has('ControlLeft'), false, 'and nobody dives');
    assert.equal(p.window('beforeunload', {}).defaultPrevented, false);
    p.setUi('');
    // and on the title screen nothing is taken from the browser
    p.setPlaying(false);
    p.window('keydown', { code: 'ControlLeft', ctrlKey: true });
    assert.equal(p.window('keydown', { code: 'KeyS', ctrlKey: true }).defaultPrevented, false);
    assert.equal(p.window('beforeunload', {}).defaultPrevented, false);
  } finally { p.restore(); }
});

test('Input: what was open when the press began decides the click: a window takes it, a small menu lets it pick but not walk', () => {
  const p = page();
  try {
    p.setUi('panel');
    p.gesture(0, [[640, 480]]);
    assert.ok(!p.input.consumeClick(), 'a click beside an open window is not a click on the world');
    // a menu was open when the button went down; the page closes it on that same press (its own listener, after ours)
    p.setUi('menu');
    p.window('pointerdown', { clientX: 640, clientY: 480 });
    p.setUi('');
    p.canvas('pointerdown', { clientX: 640, clientY: 480 });
    p.canvas('pointerup', { clientX: 640, clientY: 480 });
    assert.deepEqual(p.input.consumeClick(), { x: 640, y: 480, mouse: true, noWalk: true });
    // the very next click, however soon, is an ordinary one
    p.gesture(0, [[640, 480]]);
    assert.deepEqual(p.input.consumeClick(), { x: 640, y: 480, mouse: true });
    // a right-drag with a window open still turns the camera
    p.setUi('panel');
    p.gesture(2, [[500, 400], [600, 400]]);
    assert.equal(p.input.consumeLook()[0], 100);
  } finally { p.restore(); }
});

test('Input: a drag the page lost track of ends there: focus lost, capture lost, or the button let go where the page did not hear', () => {
  const realNow = performance.now.bind(performance);
  const p = page();
  try {
    const rightDown = () => { p.window('pointerdown', { button: 2, clientX: 100, clientY: 100 }); p.canvas('pointerdown', { button: 2, clientX: 100, clientY: 100 }); p.canvas('pointermove', { clientX: 150, clientY: 100, buttons: 2 }); };
    // the window loses focus in the middle of a right-drag (Alt+Tab, a system dialog)
    rightDown();
    assert.equal(p.input.consumeLook()[0], 50);
    p.window('blur', {});
    p.canvas('pointermove', { clientX: 250, clientY: 100, buttons: 0 });
    assert.deepEqual(p.input.consumeLook(), [0, 0], 'the mouse coming back with no button down turns nothing');
    // the pointer capture is lost
    rightDown(); p.input.consumeLook();
    p.canvas('lostpointercapture', {});
    p.canvas('pointermove', { clientX: 400, clientY: 100 });
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    // right down, left down, right up: the browser sends no pointerup, only moves with another `buttons`
    rightDown(); p.input.consumeLook();
    p.canvas('pointermove', { clientX: 200, clientY: 100, buttons: 1 });
    p.canvas('pointermove', { clientX: 300, clientY: 100, buttons: 1 });
    assert.deepEqual(p.input.consumeLook(), [0, 0], 'the left button alone does not go on turning the camera');
    p.canvas('pointerup', { clientX: 300, clientY: 100 });
    assert.ok(!p.input.consumeClick(), 'and its release is no click');
    // and the browser's own menu is not kept away for good: a moment later, elsewhere on the page, it is the browser's
    assert.equal(p.window('contextmenu', {}).defaultPrevented, true, 'right after the drag: still ours');
    performance.now = () => realNow() + 1000;
    assert.equal(p.window('contextmenu', {}).defaultPrevented, false);
  } finally { performance.now = realNow; p.restore(); }
});

test('camera: turns all the way round with a right-drag, keeps its pitch limits, and holds still while a click walks the player', () => {
  const cam = { position: new THREE.Vector3(), lookAt() {} };
  const f = new FollowCamera(cam, { heightAt: () => 0 }, { solidAt: () => false });
  let look = [0, 0], lastLookTime = -1e9;
  const input = { consumeLook: () => { const d = look; look = [0, 0]; return d; }, camTurn: () => 0, consumeZoom: () => 0, get lastLookTime() { return lastLookTime; } };
  const player = { x: 0, y: 0, z: 0, heading: 0, speed: 0, grounded: true };
  // drag right in steps: the yaw passes through every quarter and comes back to where it began
  const yaw0 = f.yaw; let turned = 0, prev = f.yaw; const seen = new Set();
  for (let i = 0; i < 400 && turned < 2 * Math.PI; i++) {
    look = [10, 0]; f.update(0.016, input, player);
    let d = prev - f.yaw; while (d < 0) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI;
    turned += Math.abs(d); prev = f.yaw;
    seen.add(Math.floor(((f.yaw + Math.PI) / (2 * Math.PI)) * 8) % 8);
  }
  assert.ok(turned >= 2 * Math.PI, 'a full turn');
  assert.equal(seen.size, 8, 'through every direction');
  assert.ok(Math.abs(Math.atan2(Math.sin(f.yaw - yaw0), Math.cos(f.yaw - yaw0))) < 0.06, 'and round to the start');
  // pitch: above the chest, and not straight overhead. ?cam=old keeps the old limits.
  look = [0, 100000]; f.update(0.016, input, player); assert.equal(f.pitch, 1.02);
  look = [0, -100000]; f.update(0.016, input, player); assert.equal(f.pitch, 0.08);
  f.legacy = true;
  look = [0, 100000]; f.update(0.016, input, player); assert.equal(f.pitch, 1.4);
  look = [0, -100000]; f.update(0.016, input, player); assert.equal(f.pitch, -0.25);
  f.legacy = false;
  // walking with no hand on the camera: it swings behind the player (as before) ...
  f.yaw = 1; player.heading = 2.5; player.speed = 5;
  for (let i = 0; i < 120; i++) f.update(0.016, input, player);
  assert.ok(f.yaw > 1.2, 'auto-follow turned it: ' + f.yaw);
  // ... but not while a click-to-walk is on
  f.yaw = 1; f.holdYaw = true;
  for (let i = 0; i < 120; i++) f.update(0.016, input, player);
  assert.equal(f.yaw, 1);
});

// ---- the engine's step and click, with the real Input and the real path finder, on a flat lawn ----
async function lawn() {
  const { Engine, uiOpen } = await import('../engine/engine.js');
  const { Autopilot } = await import('../engine/autopilot.js');
  const p = page();
  p.input.uiOpen = uiOpen; // as the engine wires it: asks the page (p.present)
  const prev = { w: globalThis.innerWidth, h: globalThis.innerHeight };
  globalThis.innerWidth = 62; globalThis.innerHeight = 94;
  // the camera looks at (8, 0, 0) through the middle of the screen, (31, 47)
  const camera = new THREE.PerspectiveCamera(55, 62 / 94, 0.1, 100);
  camera.position.set(0, 10, 20); camera.lookAt(8, 0, 0); camera.updateMatrixWorld();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2));
  const ctx = { scene: new THREE.Scene(), heightAt: () => 0, waterAt: () => false, events: new EventTarget(), world: { meta: { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } } } };
  const autopilot = new Autopilot(ctx, { solidAt: () => false });
  const update = () => {};
  const asked = [];
  const engine = Object.assign(Object.create(Engine.prototype), {
    look: { style: 'student' }, playing: true, settings: { clickToMove: true, targetSelect: true }, input: p.input, camera, autopilot,
    player: { x: 0, y: 0, z: 0, heading: 0, mode: 'walk', state: () => ({}), update() {} },
    avatar: { object: { position: { set() {} }, rotation: {} }, update },
    terrain: { update, meshes: () => [ground] }, trees: { update }, labels: { update }, follow: { update, yaw: 0 },
    buildings: { nightUniform: {}, mesh: new THREE.Mesh() }, atmosphere: { update, getState: () => ({}) },
    person: false, // is somebody under the pointer?
    worldClick(x, y) { asked.push([x, y]); return this.person; },
  });
  const click = () => p.gesture(0, [[31, 47]]);
  const step = () => engine.step(1 / 60);
  return { p, engine, autopilot, asked, click, step, restore() { p.restore(); globalThis.innerWidth = prev.w; globalThis.innerHeight = prev.h; } };
}

test('engine: in every look a left click walks to the spot under it; a person under it gets the menu instead; W takes over', async () => {
  const h = await lawn();
  try {
    const { engine, autopilot, asked, p } = h;
    h.click(); h.step();
    assert.deepEqual(asked, [[31, 47]], 'the person menu is asked first');
    assert.equal(autopilot.active, true, 'the Student look walks by click');
    assert.ok(Math.hypot(autopilot.goal[0] - 8, autopilot.goal[1]) < 0.01, 'to the spot under the pointer');
    assert.equal(autopilot.marker.visible, true);
    assert.equal(engine.follow.holdYaw, true, 'the camera holds still while the click walks the player');
    p.window('keydown', { code: 'KeyW' }); h.step();
    assert.equal(autopilot.active, false, 'W takes over');
    assert.equal(engine.follow.holdYaw, false);
    p.window('keyup', { code: 'KeyW' });
    // somebody under the pointer: their menu, and no walk
    engine.person = true;
    h.click(); h.step();
    assert.equal(asked.length, 2);
    assert.equal(autopilot.active, false);
    engine.person = false;
    // on the broom a click starts no walk, and hopping on ends one
    engine.player.mode = 'broom';
    h.click(); h.step();
    assert.equal(autopilot.active, false);
    engine.player.mode = 'walk';
    h.click(); h.step();
    assert.equal(autopilot.active, true);
    engine.player.mode = 'broom'; h.step();
    assert.equal(autopilot.active, false);
    engine.player.mode = 'walk';
    // click-to-walk switched off in the settings: the click walks nowhere
    engine.settings.clickToMove = false;
    h.click(); h.step();
    assert.equal(autopilot.active, false);
    engine.settings.clickToMove = true;
  } finally { h.restore(); }
});

test('engine: a click beside an open window, dialog or chapter screen walks nowhere; the press that closes a small menu does not walk either', async () => {
  const h = await lawn();
  try {
    const { autopilot, asked, p } = h;
    for (const panel of ['.ui-hud.has-modal', '.ui-hud.has-dlg', '.ui-hud.chat-typing', '.ui-hud.mmo-has-win', '.ui-hud.yr-has-modal']) {
      p.present.add(panel);
      h.click(); h.step();
      assert.equal(autopilot.active, false, panel + ': no walk');
      assert.equal(asked.length, 0, panel + ': and no person menu from under it');
      p.present.delete(panel);
    }
    // a window that opened between the press and the frame that handles it
    h.click(); p.present.add('.ui-hud.mmo-has-win'); h.step();
    assert.equal(autopilot.active, false);
    assert.equal(asked.length, 0);
    p.present.delete('.ui-hud.mmo-has-win');
    // a person's menu (or the tools menu) is open; the press closes it, as the page does, before the button comes up
    for (const menu of ['.mmo-pmenu', '.calm-menu-open']) {
      p.present.add(menu);
      p.window('pointerdown', { clientX: 31, clientY: 47 });
      p.present.delete(menu);
      p.canvas('pointerdown', { clientX: 31, clientY: 47 }); p.canvas('pointerup', { clientX: 31, clientY: 47 });
      const before = asked.length;
      h.step();
      assert.equal(asked.length, before + 1, menu + ': the click may still open the menu of a person under it');
      assert.equal(autopilot.active, false, menu + ': it does not walk');
      // the next click walks, however soon it comes
      h.click(); h.step();
      assert.equal(autopilot.active, true, menu + ': the click after it walks');
      autopilot.cancel();
    }
  } finally { h.restore(); }
});

test('engine: a tap from the touch layer is as before: nothing in the Student look, a walk with the Adventurer controls', async () => {
  const h = await lawn();
  try {
    const { engine, autopilot, asked, p } = h;
    p.input.api().tapAt(31, 47); h.step();
    assert.equal(autopilot.active, false, 'Student look on a phone: a tap walks nowhere');
    assert.equal(asked.length, 0, 'and opens no menu (the long press does, src/mmo/gestures.js)');
    engine.look = { style: 'adventurer' };
    p.input.api().tapAt(31, 47); h.step();
    assert.equal(autopilot.active, true, 'Adventurer controls: tap to walk');
    assert.equal(asked.length, 0, 'a tap is not a mouse click: the engine does not ask for the person menu');
    autopilot.cancel();
    let taps = 0;
    engine.storyNpcTap = () => { taps += 1; return true; };
    p.input.api().tapAt(31, 47); h.step();
    assert.equal(taps, 1, 'Adventurer: a tap on a story NPC talks instead of selecting');
    assert.equal(autopilot.active, false, 'and that tap does not also walk the ground');
    engine.look = { style: 'student' };
    p.input.api().tapAt(31, 47); h.step();
    assert.equal(taps, 2, 'Student look: the same tap talks');
    // the touch layer itself still decides when to send a tap, and was not changed
    assert.match(read('../ui/touch.js'), /\(adv\(\) \|\| api\.attachSocial\) && api\.input\.tapAt\) api\.input\.tapAt\(e\.clientX, e\.clientY\);/);
  } finally { h.restore(); }
});

// ---- the person menu's own gestures (src/mmo/gestures.js) on the same canvas as the real Input ----
test('person menu: a short right click opens it; any right-drag that turns the camera opens nothing; Ctrl + click opens nothing', () => {
  const p = page();
  try {
    const opened = [];
    personGestures(p.canvasEl, { tryOpen: (x, y) => { opened.push([x, y]); return true; } });
    p.gesture(2, [[500, 400]]);
    assert.deepEqual(opened, [[500, 400]]);
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    // the hand shakes a little: still a click, and the view does not turn
    p.gesture(2, [[500, 400], [502, 401]]);
    assert.equal(opened.length, 2);
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    // short drags: diagonal, exactly at the threshold, there and back, and a long one
    for (const pts of [[[500, 400], [504, 404]], [[500, 400], [506, 400]], [[500, 400], [505, 400], [500, 400]], [[500, 400], [503, 400], [500, 400], [497, 400]], [[500, 400], [760, 380]]]) {
      p.gesture(2, pts);
      const [dx, dy] = p.input.consumeLook();
      assert.ok(dx !== 0 || dy !== 0, JSON.stringify(pts) + ' turns the camera');
      assert.equal(opened.length, 2, JSON.stringify(pts) + ' opens no menu');
    }
    // Ctrl + click, as either button (a Mac's right click): nothing
    p.gesture(2, [[500, 400]], { ctrlKey: true });
    p.gesture(0, [[500, 400]], { ctrlKey: true });
    assert.equal(opened.length, 2);
    assert.ok(!p.input.consumeClick());
    // a left click is not this module's: the engine asks for the menu when it handles the click
    p.gesture(0, [[500, 400]]);
    assert.equal(opened.length, 2);
    assert.deepEqual(p.input.consumeClick(), { x: 500, y: 400, mouse: true });
    // a press whose capture is lost opens nothing when the button comes up
    p.canvas('pointerdown', { button: 2, clientX: 500, clientY: 400 });
    p.canvas('lostpointercapture', {});
    p.canvas('pointerup', { button: 2, clientX: 500, clientY: 400 });
    assert.equal(opened.length, 2);
    // two buttons at once: right down, left down, right up, left up, the mouse still. The right button came up where
    // the page heard only a move; the left button's release opens nothing, turns nothing, walks nowhere
    p.window('pointerdown', { button: 2, clientX: 500, clientY: 400 });
    p.canvas('pointerdown', { button: 2, buttons: 2, clientX: 500, clientY: 400 });
    p.canvas('pointermove', { button: 0, buttons: 3, clientX: 500, clientY: 400 });
    p.canvas('pointermove', { button: 2, buttons: 1, clientX: 500, clientY: 400 });
    p.canvas('pointerup', { button: 0, buttons: 0, clientX: 500, clientY: 400 });
    assert.equal(opened.length, 2, 'the left button coming up is not a right click');
    assert.ok(!p.input.consumeClick());
    assert.deepEqual(p.input.consumeLook(), [0, 0]);
    // the right button comes up last instead: that is its click
    p.canvas('pointerdown', { button: 2, buttons: 2, clientX: 500, clientY: 400 });
    p.canvas('pointermove', { button: 0, buttons: 3, clientX: 500, clientY: 400 });
    p.canvas('pointermove', { button: 0, buttons: 2, clientX: 500, clientY: 400 });
    p.canvas('pointerup', { button: 2, buttons: 0, clientX: 500, clientY: 400 });
    assert.equal(opened.length, 3);
    // the window loses focus with the button down (another program comes to the front): the release opens nothing
    p.canvas('pointerdown', { button: 2, buttons: 2, clientX: 500, clientY: 400 });
    p.window('blur', {});
    p.canvas('pointerup', { button: 2, buttons: 0, clientX: 500, clientY: 400 });
    assert.equal(opened.length, 3);
    // and a plain right click after all that is a right click
    p.gesture(2, [[500, 400]]);
    assert.equal(opened.length, 4);
  } finally { p.restore(); }
});

test('person menu on a phone: the long press opens it as before, a finger that moves does not', async () => {
  const p = page();
  try {
    const opened = [], held = [];
    personGestures(p.canvasEl, { tryOpen: (x, y) => { opened.push([x, y]); return true; }, onHeld: (x, y) => held.push([x, y]), holdMs: 15 });
    p.canvas('pointerdown', { pointerType: 'touch', clientX: 200, clientY: 300 });
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(opened, [[200, 300]]);
    assert.deepEqual(held, [[200, 300]], 'the caller is told, to swallow the click that follows the lift');
    p.canvas('pointerup', { pointerType: 'touch', clientX: 200, clientY: 300 });
    assert.equal(opened.length, 1, 'lifting the finger opens nothing more');
    p.canvas('pointerdown', { pointerType: 'touch', clientX: 200, clientY: 300 });
    p.canvas('pointermove', { pointerType: 'touch', clientX: 212, clientY: 300 });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(opened.length, 1, 'a finger that drags (looking around) opens nothing');
    // a short tap opens nothing
    p.canvas('pointerdown', { pointerType: 'touch', clientX: 200, clientY: 300 });
    p.canvas('pointerup', { pointerType: 'touch', clientX: 200, clientY: 300 });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(opened.length, 1);
    assert.ok(!p.input.consumeClick(), 'and touch never queues a mouse click');
  } finally { p.restore(); }
});

test('mmo shell: a player keeps the person menu; a story NPC is walked to, and a right click on them is not a menu', () => {
  const src = read('./index.js');
  const g = src.slice(src.indexOf('function canvasGestures()'), src.indexOf('// ---------- keyboard ----------'));
  assert.match(g, /rightClickPlan\(p\) === 'camera'/);
  assert.match(g, /leftClickPlan\(p\) === 'approach'/);
  assert.match(g, /personGestures\(s, \{ tryOpen/);
  assert.doesNotMatch(src, /menuDismissedAt|CLICK_AFTER_DISMISS_MS/, 'no timer decides whether a click walks');
});

// ---- Ctrl scoops (the snow system against a scripted page) ----
function snowPage() {
  const prev = { window: globalThis.window, document: globalThis.document, WebSocket: globalThis.WebSocket };
  const sent = [], netListeners = new Map(), win = listeners();
  const field = textField(win);
  globalThis.window = { addEventListener: win.add, removeEventListener: win.remove };
  // the classes on the HUD (which window is open); without any, the page has no HUD, as before
  const hud = new Set();
  globalThis.document = { activeElement: null, querySelector: (sel) => (sel === '.ui-hud' && hud.size ? { classList: { contains: (c) => hud.has(c) } } : null) };
  const wsUrl = 'ws://test-controls-' + Math.random().toString(36).slice(2) + '.local/ws';
  class FakeWS { constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; } addEventListener() {} send(str) { sent.push(JSON.parse(str)); } }
  globalThis.WebSocket = FakeWS;
  installSnowSocketHook();
  new globalThis.WebSocket(wsUrl);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(140, 20, 500); camera.lookAt(140, 19, 520); camera.updateMatrixWorld(true);
  const avatar = new THREE.Group(); scene.add(avatar);
  const emit = (ev, payload) => { for (const fn of [...(netListeners.get(ev) || [])]) fn(payload); };
  const target = () => ({ addEventListener() {}, removeEventListener() {} });
  const engine = {
    playing: true, params: new URLSearchParams('snowmonth=12'), scene, camera,
    renderer: { domElement: target() }, events: new EventTarget(),
    player: { x: 136.6, y: 18, z: 510.8, heading: -Math.PI / 2, speed: 0, mode: 'walk' }, // at the spawn drift
    avatar: { object: avatar }, adventurer: () => false,
    atmosphere: { getState: () => ({ weather: { code: 0 } }) },
    _netUrl: wsUrl,
    net: { selfId: 10, state: 'online', players: new Map(), on(ev, fn) { if (!netListeners.has(ev)) netListeners.set(ev, new Set()); netListeners.get(ev).add(fn); return () => netListeners.get(ev)?.delete(fn); } },
    npcs: { driveTalkable: () => true },
    ctx: { THREE, scene, quality: 'low', heightAt: () => 18, normalAt: () => new THREE.Vector3(0, 1, 0), renoNow: () => new Date('2026-12-03T18:00:00Z'), events: new EventTarget() },
  };
  const sys = createSnowSystem(engine, {});
  emit('message', { t: 'snow_cfg', on: true, opt: false, carry: 0, maxCarry: 5, piles: [] });
  const opt = sent.find((f) => f.t === 'snow_opt');
  emit('message', { t: 'snow_opt', id: 10, on: true, seq: opt.seq });
  sent.length = 0;
  const keyEvent = (code, extra) => ({ code, repeat: false, ctrlKey: code.startsWith('Control'), metaKey: false, altKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, getModifierState: () => false, ...extra });
  const key = (ev, code, extra = {}) => { const e = keyEvent(code, extra); win.run(ev, e, 'capture'); win.run(ev, e, 'bubble'); return e; };
  // the same key event with the caret in a text field of the game (the chat, the search field)
  const fieldKey = (ev, code, extra = {}) => field.dispatch(ev, keyEvent(code, extra));
  return { sys, engine, sent, key, fieldKey, hud, listenerCount: () => [...win.map.values()].reduce((n, l) => n + l.length, 0), gathers: () => sent.filter((f) => f.t === 'snow_gather').map((f) => f.op),
    restore() { sys.dispose(); globalThis.window = prev.window; globalThis.document = prev.document; globalThis.WebSocket = prev.WebSocket; } };
}

test('snow: Ctrl by itself scoops like X, on either side of the keyboard; letting go stops; X still works', () => {
  for (const code of ['ControlLeft', 'ControlRight', 'KeyX']) {
    const h = snowPage();
    try {
      const down = h.key('keydown', code);
      assert.deepEqual(h.gathers(), ['start'], code + ' starts a scoop on the snow');
      assert.equal(down.defaultPrevented, true, code);
      h.key('keyup', code, { ctrlKey: false });
      assert.deepEqual(h.gathers(), ['start', 'cancel'], code + ' released: the scoop stops');
    } finally { h.restore(); }
  }
});

test('snow: Ctrl with another key, AltGr, and Ctrl on the broom or away from snow scoop nothing', () => {
  const h = snowPage();
  try {
    h.key('keydown', 'KeyC', { ctrlKey: true });          // Ctrl+C
    h.key('keydown', 'KeyX', { ctrlKey: true });          // Ctrl+X is the browser's cut, not a scoop
    h.key('keydown', 'KeyF', { ctrlKey: true });          // Ctrl+F does not aim
    h.key('keydown', 'ControlLeft', { altKey: true });    // AltGr on Windows arrives as Ctrl+Alt
    h.key('keydown', 'ControlLeft', { getModifierState: (m) => m === 'AltGraph' });
    h.key('keydown', 'ControlLeft', { repeat: true });    // the key repeating is not a new press
    assert.deepEqual(h.gathers(), []);
    h.engine.player.mode = 'broom';
    h.key('keydown', 'ControlLeft');
    assert.deepEqual(h.gathers(), [], 'on the broom Ctrl is the dive');
    h.engine.player.mode = 'walk'; h.engine.player.x = 400; h.engine.player.z = 900; // no snow here
    assert.equal(h.key('keydown', 'ControlLeft').defaultPrevented, false);
    assert.deepEqual(h.gathers(), []);
  } finally { h.restore(); }
});

test('snow: a key pressed while Ctrl is down ends the scoop Ctrl began; Shift+Ctrl starts none; leaving the page ends it', () => {
  // the order a real keyboard sends: Ctrl goes down first, then the other key with ctrlKey set
  for (const [code, extra] of [['KeyC', {}], ['KeyF', {}], ['KeyW', {}], ['AltRight', { altKey: true }]]) {
    const h = snowPage();
    try {
      h.key('keydown', 'ControlLeft');
      assert.deepEqual(h.gathers(), ['start']);
      h.key('keydown', code, { ctrlKey: true, ...extra });
      assert.deepEqual(h.gathers(), ['start', 'cancel'], 'Ctrl then ' + code + ': the scoop ends');
      h.key('keydown', code, { ctrlKey: true, repeat: true, ...extra });
      assert.deepEqual(h.gathers(), ['start', 'cancel']);
    } finally { h.restore(); }
  }
  const h = snowPage();
  try {
    h.key('keydown', 'ShiftLeft', { shiftKey: true });
    h.key('keydown', 'ControlLeft', { shiftKey: true });
    assert.deepEqual(h.gathers(), [], 'Shift+Ctrl is the start of a browser shortcut, not a scoop');
    h.key('keyup', 'ControlLeft', { ctrlKey: false }); h.key('keyup', 'ShiftLeft');
    // the browser asks "Leave site?" (Ctrl+W): the key-up is lost behind the question, so the scoop is ended here
    h.key('keydown', 'ControlLeft');
    assert.deepEqual(h.gathers(), ['start']);
    h.key('beforeunload', '');
    assert.deepEqual(h.gathers(), ['start', 'cancel']);
  } finally { h.restore(); }
});

test('snow: Ctrl scoops nothing behind an open window of the game or a chapter screen; X there is as it was', () => {
  for (const cls of ['mmo-has-win', 'yr-has-modal']) {
    const h = snowPage();
    try {
      h.hud.add(cls);
      // Ctrl there begins a browser shortcut (find in Help, copy from the letter): it is not taken, nobody crouches
      assert.equal(h.key('keydown', 'ControlLeft').defaultPrevented, false, cls);
      h.key('keydown', 'KeyF', { ctrlKey: true });
      h.key('keyup', 'KeyF', { ctrlKey: true }); h.key('keyup', 'ControlLeft', { ctrlKey: false });
      h.key('keydown', 'ControlRight'); h.key('keyup', 'ControlRight', { ctrlKey: false });
      assert.deepEqual(h.gathers(), [], 'Ctrl behind ' + cls + ' sends nothing to the server');
      // X is the key it was before this change
      h.key('keydown', 'KeyX');
      assert.deepEqual(h.gathers(), ['start'], 'X behind ' + cls);
      h.key('keyup', 'KeyX');
      assert.deepEqual(h.gathers(), ['start', 'cancel']);
      // the window closed: Ctrl scoops again
      h.hud.clear();
      h.key('keydown', 'ControlLeft');
      assert.deepEqual(h.gathers(), ['start', 'cancel', 'start']);
    } finally { h.restore(); }
  }
  // a dialog or the chat field stops every snow key, as it always did
  const h = snowPage();
  try {
    h.hud.add('has-modal');
    h.key('keydown', 'ControlLeft'); h.key('keydown', 'KeyX');
    assert.deepEqual(h.gathers(), []);
  } finally { h.restore(); }
});

test('snow: with two scoop keys down the scoop ends when the last is let go; a shortcut on Ctrl leaves X scooping', () => {
  let h = snowPage();
  try {
    // X holds the scoop; Ctrl pressed and let go beside it changes nothing
    h.key('keydown', 'KeyX');
    h.key('keydown', 'ControlLeft');
    h.key('keyup', 'ControlLeft', { ctrlKey: false });
    assert.deepEqual(h.gathers(), ['start'], 'X is still down: the scoop goes on');
    h.key('keyup', 'KeyX');
    assert.deepEqual(h.gathers(), ['start', 'cancel']);
    // the other way round: Ctrl holds it, X comes and goes
    h.key('keydown', 'ControlRight');
    h.key('keydown', 'KeyX', { ctrlKey: true }); // X with Ctrl down is the browser's cut: it ends what Ctrl began
    assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel']);
    h.key('keyup', 'KeyX', { ctrlKey: true }); h.key('keyup', 'ControlRight', { ctrlKey: false });
    assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel']);
  } finally { h.restore(); }
  h = snowPage();
  try {
    // X holds the scoop and the player presses Ctrl+C (or AltGr): Ctrl holds nothing any more, X still does
    h.key('keydown', 'KeyX');
    h.key('keydown', 'ControlLeft');
    h.key('keydown', 'KeyC', { ctrlKey: true });
    assert.deepEqual(h.gathers(), ['start'], 'the scoop X holds goes on through Ctrl+C');
    h.key('keyup', 'KeyC', { ctrlKey: true }); h.key('keyup', 'ControlLeft', { ctrlKey: false });
    assert.deepEqual(h.gathers(), ['start']);
    h.key('keyup', 'KeyX');
    assert.deepEqual(h.gathers(), ['start', 'cancel']);
    // focus lost with both down: nothing stays held when the player comes back
    h.key('keydown', 'KeyX'); h.key('keydown', 'ControlLeft');
    h.key('blur', '');
    assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel']);
    h.key('keydown', 'ControlLeft');
    h.key('keyup', 'ControlLeft', { ctrlKey: false });
    assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel', 'start', 'cancel'], 'one key, one scoop: the X of before the blur holds nothing');
  } finally { h.restore(); }
});

test('snow: a scoop key let go inside the chat or search field ends the scoop; no key of an ended hold keeps a later scoop going', () => {
  // the key-up arrives in a text field (the player clicked into the chat while scooping): the game still hears it
  for (const [first, other] of [['KeyX', 'ControlLeft'], ['ControlLeft', 'KeyX']]) {
    const h = snowPage();
    try {
      h.key('keydown', first);
      assert.deepEqual(h.gathers(), ['start']);
      h.fieldKey('keyup', first, { ctrlKey: false });
      assert.deepEqual(h.gathers(), ['start', 'cancel'], first + ' let go in the chat field: the scoop ends');
      h.key('keydown', other); h.key('keyup', other, { ctrlKey: false });
      assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel'], 'and ' + other + ' afterwards is one scoop, begun and ended');
    } finally { h.restore(); }
  }
  // the hold ends by something else (walking off, the broom) and its key-up never arrives at all: the next scoop,
  // on the other key, still ends when that key is let go
  const ends = {
    'walking off': (h) => { h.engine.player.speed = 3.6; h.sys.update(0.016); h.engine.player.speed = 0; },
    'the broom': (h) => {
      h.engine.player.mode = 'broom'; h.engine.events.dispatchEvent(Object.assign(new Event('modechange'), { detail: { mode: 'broom' } }));
      h.engine.player.mode = 'walk'; h.engine.events.dispatchEvent(Object.assign(new Event('modechange'), { detail: { mode: 'walk' } }));
    },
  };
  for (const [how, end] of Object.entries(ends)) for (const [first, other] of [['KeyX', 'ControlLeft'], ['ControlLeft', 'KeyX']]) {
    const h = snowPage();
    try {
      h.key('keydown', first);
      assert.deepEqual(h.gathers(), ['start']);
      end(h);
      assert.deepEqual(h.gathers(), ['start', 'cancel'], how + ' ends the scoop ' + first + ' held');
      h.key('keydown', other);
      assert.deepEqual(h.gathers(), ['start', 'cancel', 'start']);
      h.key('keyup', other, { ctrlKey: false });
      assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel'], how + ', then ' + other + ': letting go ends it though ' + first + ' never came up');
    } finally { h.restore(); }
  }
  // The Scoop button on the screen holds a scoop that no key holds. Keys do not end it: an x typed in a text field,
  // X or Ctrl let go anywhere, Ctrl+C. The button's own release ends it.
  {
    const h = snowPage();
    try {
      assert.equal(h.sys.api.startGather(), true);
      assert.deepEqual(h.gathers(), ['start']);
      assert.equal(h.fieldKey('keyup', 'KeyX').defaultPrevented, false, 'the x typed in a field is left alone');
      h.fieldKey('keyup', 'ControlLeft', { ctrlKey: false });
      h.key('keyup', 'KeyX'); h.key('keyup', 'ControlRight', { ctrlKey: false });
      h.key('keydown', 'KeyC', { ctrlKey: true }); h.key('keyup', 'KeyC', { ctrlKey: true });
      assert.deepEqual(h.gathers(), ['start'], 'the button still holds the scoop');
      // a key joins and leaves: the scoop ends with the last holder that is a key, as before
      h.key('keydown', 'KeyX'); h.key('keyup', 'KeyX');
      assert.deepEqual(h.gathers(), ['start', 'cancel']);
      h.sys.api.startGather();
      h.sys.api.stopGather();
      assert.deepEqual(h.gathers(), ['start', 'cancel', 'start', 'cancel'], 'the button let go ends its scoop');
    } finally { h.restore(); }
  }
  // closing the system takes every listener off the window again, the capture one too
  const h = snowPage();
  assert.ok(h.listenerCount() > 0);
  h.restore();
  assert.equal(h.listenerCount(), 0);
});

test('the broom dives on Ctrl as on X, and the texts name the new controls', () => {
  // the rule itself (ctrlDives) is tested above; here only that the broom uses it, beside X and Z
  assert.match(read('../fly/index.js'), /const dive = Boolean\(ctrlDives\(keys\) \|\| keys\?\.has\('KeyX'\) \|\| keys\?\.has\('KeyZ'\) \|\| touchDive\);/);
  assert.match(read('../fly/ui.js'), /<kbd>Ctrl<\/kbd> dive/);
  // the key hint bar and the title screen: left click, right drag
  for (const f of ['../ui/hud.js', '../ui/title.js']) assert.match(read(f), /<b>Left click<\/b> walk there<\/span><span><b>Right drag<\/b> camera/, f);
  assert.match(read('../snow/ui.js'), /<kbd>Ctrl<\/kbd> scoop snow/);
  assert.match(emptyHandsHint({ near: { dist: 4 }, dx: 0, dz: -4, fx: 0, fz: -1 }), /hold Ctrl$/);
  assert.match(emptyHandsHint({ near: { dist: 4 }, dx: 0, dz: -4, fx: 0, fz: -1, mobile: true }), /hold Scoop$/, 'a phone is told what it was told');
  // the Help panel: the three new rows, and the warning about Ctrl and W where the dive is explained
  const help = read('../ui/help.js');
  assert.match(help, /'Right mouse button, held'\), 'Turn the camera'/);
  assert.match(help, /'Left click'\), 'Walk there, or open a person\\'s menu'/);
  assert.match(help, /keys\('Ctrl'\), 'Scoop snow'/);
  assert.match(help, /keys\('Ctrl'\), 'Dive', 'X dives too\. Let go of Ctrl before you press W: Ctrl and W together close the browser tab\./);
  assert.doesNotMatch(help, /'Mouse drag'\), 'Look around'/);
  // nothing on the touch side changed its words
  assert.match(help, /'Drag the screen'\), 'Look around'\]/);
});

// ---- the walk a click starts (src/engine/autopilot.js), on a small scripted campus: a building and a pond ----
test('click-to-walk: goes round a building, never onto water, ends at its marker, and a key takes over', async () => {
  const { Autopilot } = await import('../engine/autopilot.js');
  const building = (x, z) => x > 18 && x < 30 && z > -10 && z < 10;
  const pond = (x, z) => Math.hypot(x - 60, z) < 9;
  const deepIn = (x, z) => (x > 19.5 && x < 28.5 && z > -8.5 && z < 8.5) || Math.hypot(x - 60, z) < 7.5;
  const events = new EventTarget();
  const ctx = { scene: new THREE.Scene(), heightAt: () => 0, waterAt: pond, events, world: { meta: { bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 } } } };
  const ap = new Autopilot(ctx, { solidAt: (x, y, z) => building(x, z) });
  const idle = { move: () => ({ x: 0, y: 0, analog: 0 }), running: () => false, consumeJump: () => false, consumeBike: () => false };
  const player = { x: 0, z: 0, mode: 'walk' };
  const camYaw = 0.7;
  // walk the virtual stick the way the controller does: camera-relative, here at 5 m/s
  const walk = (seconds) => {
    for (let t = 0; t < seconds; t += 0.05) {
      const proxy = ap.input(0.05, idle, player, camYaw, null);
      if (!proxy) return true;
      const m = proxy.move();
      const fx = Math.cos(camYaw), fz = -Math.sin(camYaw), rx = Math.sin(camYaw), rz = Math.cos(camYaw);
      player.x += (m.x * rx + m.y * fx) * 5 * 0.05; player.z += (m.x * rz + m.y * fz) * 5 * 0.05;
      // the path is planned on 2 m cells, so it may graze an edge by a part of a cell (in the game the controller's
      // own walls and shore stop the player there, as when walking by keys); it never goes through
      assert.ok(!deepIn(player.x, player.z), `through the building or the pond at ${player.x.toFixed(1)}, ${player.z.toFixed(1)}`);
    }
    return false;
  };
  // 1. a click behind the building: the path leaves it on one side
  assert.equal(ap.moveTo(42, 0, player), true);
  assert.equal(ap.active, true);
  assert.equal(ap.marker.visible, true, 'the marker shows where the click landed');
  assert.deepEqual([ap.marker.position.x, ap.marker.position.z], ap.goal);
  assert.ok(ap.path.length > 1, 'more than one leg: the straight line is blocked');
  assert.equal(walk(40), true, 'arrives');
  assert.ok(Math.hypot(player.x - 42, player.z) < 1.5);
  assert.equal(ap.active, false);
  assert.equal(ap.marker.visible, false, 'the marker goes when the walk ends');
  // 2. a click on the building itself and one on the water: the walk ends beside them
  assert.equal(ap.moveTo(24, 0, player), true);
  assert.ok(!building(...ap.goal), 'the goal is beside the building, not in it');
  assert.equal(walk(40), true);
  assert.ok(!building(player.x, player.z));
  assert.equal(ap.moveTo(60, 0, player), true);
  assert.ok(!pond(...ap.goal), 'the goal is on the shore');
  assert.equal(walk(40), true);
  assert.ok(Math.hypot(player.x - 60, player.z) >= 9);
  // 3. W A S D takes over at once
  assert.equal(ap.moveTo(-40, 30, player), true);
  const pressed = { ...idle, move: () => ({ x: 0, y: 1, analog: 1 }) };
  assert.equal(ap.input(0.05, pressed, player, camYaw, null), null, 'the keys steer, not the walk');
  assert.equal(ap.active, false);
  assert.equal(ap.marker.visible, false);
});
