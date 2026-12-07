// Wave 3 GUIDE lane build switch (off by default).
// Pure build-time flag with zero imports so Vite folds it cleanly without cross-chunk bleed.
export const GUIDE = import.meta.env?.VITE_GUIDE === '1';
