// Entry point for ECON on the client, loaded lazily from src/main.js ONLY when VITE_ECON=1 (with it off, not one byte
// of src/econ is built or fetched). Spec: docs/designs/econ-books-market.md.
import './econ.css';
export { installEcon } from './install.js';
