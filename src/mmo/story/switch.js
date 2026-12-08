// Wave 3B STORY lane build switch (off by default): quest givers you walk back to, and a story told through them.
// Pure build-time flag with zero imports so Vite folds it away when off. Server side: STORY_ENABLED=1 (server/hunt).
export const STORY = import.meta.env?.VITE_STORY === '1';
// The page is built with the year client (src/main.js imports src/year/academics lazily under VITE_YEAR_LABELS=1): until it
// is in (or if its import failed) a story hand-in the campus server pays waits (src/mmo/index.js yearMissing).
export const YEAR_CLIENT = import.meta.env?.VITE_YEAR_LABELS === '1';
