// The presence seam (Milestone 1) now delegates to the client presence layer in src/net (docs/PROTOCOL.md).
// With no server URL the net object stays in state 'off' and the game is the offline single-player game.
import { createNet } from '../net/index.js';

export function createPresence(ctx, { url, look, tabId } = {}) {
  const net = createNet(ctx, { url: url || null, look, tabId });
  return net;
}
