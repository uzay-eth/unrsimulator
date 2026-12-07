import { mountDoors } from './screens/index.js';
import { installYearCore } from './runtime.js';

export function installYear(engine, api) {
  return installYearCore(engine, api, { mountDoors });
}
