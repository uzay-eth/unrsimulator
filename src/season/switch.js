// The build switch of Santa's sleigh (docs/designs/santa-sleigh.md). VITE_SEASON_SANTA=1 at build time makes the page
// fetch the season's chunk; without it the page holds no reference to src/season, fetches nothing of it and sends no
// season frame (the bundler may still write the chunk's file to the output folder, where nothing points at it).
// Whether Santa flies today is the server's answer (season_cfg.phase), never the browser's clock.
// ?santa=0|off|false switches the whole thing off for one page (before/after frames); it cannot switch it on.

function readParam(params) {
  if (!params) return null;
  if (typeof params === 'string') return new URLSearchParams(params.startsWith('?') ? params.slice(1) : params).get('santa');
  if (typeof params.get === 'function') return params.get('santa');
  return null;
}

export function santaOn({ buildOn = import.meta.env?.VITE_SEASON_SANTA === '1', params = null } = {}) {
  if (!buildOn) return false;
  const raw = readParam(params);
  if (raw != null) {
    const v = String(raw).trim().toLowerCase();
    if (v === '0' || v === 'off' || v === 'false') return false;
  }
  return true;
}
