// Entry point for ECON on the client, loaded lazily from src/main.js ONLY when VITE_ECON=1 (with it off, not one byte
// of src/econ is built or fetched). Spec: docs/designs/econ-books-market.md.
import './econ.css';
import { MARKET_PLACE } from '../../shared/econ.js';
export { installEcon } from './install.js';

/**
 * The Market board's row in the game's place list (map and search), from the one shared entry for the place
 * (shared/econ.js MARKET_PLACE): src/main.js adds it in a VITE_ECON_MARKET=1 build. null in a build without the market,
 * so none of it is built there.
 */
export const marketPlace = typeof import.meta.env === 'object' && import.meta.env.VITE_ECON_MARKET === '1'
  ? () => ({ name: MARKET_PLACE.name, kind: 'poi', x: MARKET_PLACE.x, z: MARKET_PLACE.z, aka: ['Market', 'Player market', 'Trade Skill Books', 'Buy Skill Books'] })
  : null;
