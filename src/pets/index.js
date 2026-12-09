// Companion pets on the client. Loaded from src/main.js when VITE_PETS=1.
// This is the only pets module that imports the stylesheet, so the others stay loadable under node --test.
import './pets.css';
import { createPetRenderer } from './render.js';
import { installPets as install } from './install.js';

export function installPets(engine, api, ui, opts = {}) {
  const pets = install(engine, api, ui, { createPetRenderer, ...opts });
  let qa = false;
  try { qa = import.meta.env?.VITE_PETS_QA === '1'; } catch { qa = false; }
  if (pets && qa && typeof window !== 'undefined') {
    window.__petsQA = {
      client: pets.client,
      panel: pets.panel,
      badge: pets.badge,
      levelup: pets.levelup,
      renderer: pets.renderer,
      pets,
      setPreview: (preview) => { try { pets.renderer?.sync?.(preview); } catch { /* QA only */ } },
    };
  }
  return pets;
}
