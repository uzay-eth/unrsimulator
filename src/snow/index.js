// Lazy entry point for the snowball system (loaded ONLY when VITE_SNOWBALL=1 or ?snow=1).
import './snow.css';
export { installSnowSocketHook, createSnowSystem } from './system.js';
