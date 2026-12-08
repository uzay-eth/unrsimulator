// Entry point of the Market (spec 7, 11), loaded lazily from install.js ONLY in a VITE_ECON_MARKET=1 build (which also
// needs VITE_ECON=1). With the switch off, not one byte of the market is built or fetched.
import './market.css';
export { installMarket } from './market-install.js';
