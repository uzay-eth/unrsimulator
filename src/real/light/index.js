// Lane T6 (light and sky) entry for the `real` skin, per docs/real/CONTRACT.md: register(ctx) returns createAtmosphere().
// The classic lamp posts stay (no createLamps hook); the night light finds their heads and lights the ground under them.
import { createRealLight } from './rig.js';

export function register(ctx) {
  return {
    createAtmosphere() { return createRealLight(ctx); },
  };
}
