// The characters that exist only at the Quad market (shared/quad-hub.js) have ids that start with "hub-". A talk
// with one of them is not a campus deed: nothing is sent to the server for it and no XP is paid. This test lives in
// its own file so the code that asks it does not pull the market's plan into a build that has no market.
export const HUB_LOCAL_PREFIX = 'hub-';

/** True for the id of a character that exists only at the Quad market. */
export function isHubLocalId(id) {
  return typeof id === 'string' && id.length > HUB_LOCAL_PREFIX.length && id.startsWith(HUB_LOCAL_PREFIX);
}
