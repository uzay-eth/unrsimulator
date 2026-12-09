// Entry point for the wardrobe on the client: the wear slots at the top of the Bag and the season's stall. Loaded
// lazily from src/main.js ONLY when VITE_WARDROBE=1 (and VITE_ECON=1); with it off, not one byte of src/wardrobe is
// built or fetched. Spec: docs/designs/wardrobe-christmas.md.
import './wardrobe.css';
import './shop.css';
import { setAccessoryDresser } from '../real/people/avatar.js';
import { mountAccessories, setAccessoryLod } from './mount.js';
import { renderAvatarStill } from './preview.js';
import { installWardrobe as install } from './install.js';

export function installWardrobe(engine, api, ui, opts = {}) {
  const wd = install(engine, api, ui, { setAccessoryDresser, mountAccessories, setAccessoryLod, renderAvatarStill, ...opts });
  // QA only (a VITE_WARDROBE_QA=1 build, which deploy/pack.sh does not allow in a release): dress the local avatar in
  // any pieces without owning them (it draws on this screen only; nothing is sent), and let tools/qa/wardrobe-qa.mjs
  // read what the page knows (the Bag's state, the stall's sale state).
  if (wd && import.meta.env.VITE_WARDROBE_QA === '1') {
    window.__wardrobeQA = {
      dress: (acc = [], colours = {}) => engine?.avatar?.setWear?.({ ...colours, acc }),
      clear: () => wd._.applyWear(true),
      econ: api.econ,
      wardrobe: wd,
    };
  }
  return wd;
}
