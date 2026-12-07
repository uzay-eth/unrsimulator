// The one switch for the campus wildlife (src/life). `LIFE` in src/config.js is the default; `?life=0` or `?life=1`
// in the address overrides it for one visit. Off means the wildlife code is never downloaded and the game is as before.
import * as config from '../config.js';

export function lifeOn(params) {
  const p = params?.get?.('life');
  if (p === '0' || p === 'off') return false;
  if (p === '1' || p === 'on') return true;
  return config.LIFE === true;
}
