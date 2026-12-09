// Entry point of the Broom Master on the client, loaded lazily from src/main.js ONLY in a VITE_BROOM_UPGRADES=1 build with
// broom flight on (with the switch off, not one byte of this chunk is built or fetched).
// Spec: docs/designs/broom-master.md.
import './broom.css';
import './slot.css';
import './hud.css';
import { installBroom as install } from './install.js';
import { createBroomMaster } from './npc.js';

export function installBroom(engine, api, ui, opts = {}) {
  return install(engine, api, ui, { createMaster: createBroomMaster, ...opts });
}
