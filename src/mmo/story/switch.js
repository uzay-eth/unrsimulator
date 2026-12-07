// Wave 3B STORY lane build switch (off by default): quest givers you walk back to, and a story told through them.
// Pure build-time flag with zero imports so Vite folds it away when off. Server side: STORY_ENABLED=1 (server/hunt).
export const STORY = import.meta.env?.VITE_STORY === '1';
