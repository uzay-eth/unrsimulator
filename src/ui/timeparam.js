// Whether the address fixes the time of day. src/engine/engine.js reads ?time= as Number(params.get('time')) (line 63)
// and treats any value that is not null as fixed (renoHours(), line 97): a number fixes that hour, and a value that is
// not a number (NaN, Infinity) still fixes the sky, through the light's own fallback hour. So the address fixes the time
// whenever it has `time` at all. The engine applies it straight to the sky, without the 'timeoverride' event the HUD
// listens to, so the HUD asks here once at start; otherwise the clock panel said "Following the real Reno clock" with
// Live lit under a fixed sky (issue #35). Pressing Live sends setTimeOverride(null), which clears it in every case.
export function timeFixedByAddress(search) {
  try { return new URLSearchParams(search || '').has('time'); } catch { return false; }
}
