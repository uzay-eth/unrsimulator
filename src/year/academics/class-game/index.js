// Lazy entry point for wave 3B CLASS mini-games (loaded ONLY when VITE_CLASS_GAMES=1).
import './class-game.css';
import { createClassGameUI } from './ui.js';

export function mountClassGame({ engine, api, ui, client, root } = {}) {
  return createClassGameUI({ engine, api, ui, client, root });
}
