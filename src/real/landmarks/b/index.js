// Lane T3b entry (docs/real/CONTRACT.md): the modern landmarks, rebuilt from photographs for the `real` look.
import { createT3bLandmarks } from './landmarks.js';

export function register(ctx) {
  return { landmarks: createT3bLandmarks(ctx?.real?.materials || null) };
}
