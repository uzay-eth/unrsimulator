// The professor errands' switch. The module is compiled only while VITE_PROF_ERRANDS=1 (which also needs
// VITE_ECON=1 and VITE_QUADHUB=1); a build without it has no file and no string of the errands (vite.config.js cuts
// the marked lines of src/main.js, and src/net blocks errand_* frames). `?errands=0` turns them off for one page,
// and `?hub=0` does too (the errands live on the Quad market's page). Plain JS: `node --test` runs it without a
// browser, where import.meta.env is undefined and the build switch reads as off.
import { hubOn } from '../quadhub/switch.js';

export const PROF_ERRANDS_BUILD_ON = import.meta.env?.VITE_PROF_ERRANDS === '1' && import.meta.env?.VITE_ECON === '1' && import.meta.env?.VITE_QUADHUB === '1';

/** Is the errands extension on for this page? */
export function errandsOn(params, buildOn = PROF_ERRANDS_BUILD_ON) {
  if (!buildOn) return false;
  if (!hubOn(params, true)) return false;
  const raw = params && typeof params.get === 'function' ? params.get('errands') : null;
  if (raw == null) return true;
  const v = String(raw).trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
}
