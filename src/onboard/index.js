// Onboarding entry point (VITE_ONBOARD=1, or ?onboard=1):
// Loaded lazily by src/main.js inside boot() only when the switch is on; with it off not one byte of src/onboard is fetched.
import './onboard.css';
export { installOnboard } from './controller.js';
