// Should tools/fix/play.mjs step the game logic between drawn frames ("turbo")? Pure; issue #187.
// Turbo exists for software GL (a frame every one to several seconds): it steps the game 25 times a second so walking
// and the people simulation move. On a real GPU the frame loop already steps at full rate and turbo adds a second set
// of steps on top: the client's duel clock then runs about twice as fast. So turbo is on only when the browser draws
// in software, unless the run says otherwise.
export const SOFTWARE_RE = /swiftshader|llvmpipe|lavapipe|softpipe|swrast|software|basic render/i; // (the last: Windows' WARP)
// A renderer string that names nothing: empty, a stringified null, or the masked name a browser gives when the
// unmasked one is withheld. Such a string is "could not be read", not "a GPU".
export const UNREADABLE_RE = /^\s*(|null|undefined|webkit webgl|mozilla|webgl)\s*$/i;
export const FAST_FPS = 20; // at or above this the engine's own 0.05 s step keeps game time with the clock

// arg: the --turbo value ('0' | '1' | 'auto' or undefined); gpu: the run was started with --gpu; renderer: the page's
// UNMASKED_RENDERER string (null when it could not be read); fps: the frame rate enterPlay measured.
// -> { turbo: boolean, why: string }
export function chooseTurbo({ arg, gpu = false, renderer = null, fps = null }) {
  if (arg === '1') return { turbo: true, why: '--turbo 1 given' };
  if (arg === '0') return { turbo: false, why: '--turbo 0 given' };
  if (typeof renderer !== 'string' || UNREADABLE_RE.test(renderer)) renderer = null;
  const soft = renderer == null ? null : SOFTWARE_RE.test(renderer);
  const fast = Number.isFinite(fps) && fps >= FAST_FPS;
  if (gpu) return { turbo: false, why: '--gpu: turbo off by default' + (soft ? ' (but the renderer reads as software: "' + renderer + '"; pass --turbo 1 if this machine has no GPU)' : '') };
  if (fast) return { turbo: false, why: 'measured ' + fps + ' fps (>= ' + FAST_FPS + '): the frame loop keeps game time by itself' + (soft ? ', although the renderer reads as software' : '') };
  if (soft) return { turbo: true, why: 'the renderer draws in software ("' + renderer + '") at ' + fps + ' fps' };
  if (soft === false) return { turbo: false, why: 'the renderer is a GPU ("' + renderer + '"), ' + fps + ' fps' };
  return { turbo: true, why: 'the renderer could not be read and the frame rate is low (' + fps + ' fps)' };
}
