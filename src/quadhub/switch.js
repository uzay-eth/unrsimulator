// The Quad market's switch. The module is compiled only while VITE_QUADHUB=1; a build without it has no file and no
// string of the square (vite.config.js cuts the marked lines of src/main.js). `?hub=0` turns the square off for one
// page, for side-by-side comparisons.
export const HUB_BUILD_ON = import.meta.env?.VITE_QUADHUB === '1';

/** Is the square on for this page? */
export function hubOn(params, buildOn = HUB_BUILD_ON) {
  if (!buildOn) return false;
  const raw = params && typeof params.get === 'function' ? params.get('hub') : null;
  if (raw == null) return true;
  const v = String(raw).trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
}
