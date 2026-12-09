// Named actions: how a choice in the conversation box reaches a feature that is built in another module, without
// either side importing the other. The feature registers a handler under a name; the choice runs the name.
//   registerNpcAction('openSeasonShop', (ctx) => { openTheShop(); return true; })
//   runNpcAction('openSeasonShop', ctx) -> true when a handler ran and returned something truthy
// One handler per name. No DOM here, so this file runs under `node --test`.

const handlers = new Map();
const validName = (name) => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name);

/**
 * Register the handler of an action. Registering a name again replaces its handler.
 * -> a function that removes this handler, if it is still the registered one.
 */
export function registerNpcAction(name, fn) {
  if (!validName(name)) throw new TypeError('registerNpcAction: a name is letters, digits, "_" and "-", starting with a letter');
  if (typeof fn !== 'function') throw new TypeError('registerNpcAction: the handler must be a function');
  const entry = { fn }; // its own object: registering the same function twice gives two registrations
  handlers.set(name, entry);
  return () => { if (handlers.get(name) === entry) handlers.delete(name); };
}

export function hasNpcAction(name) {
  return handlers.has(name);
}

/** The handler registered under a name, or null. For a check that puts a handler aside and back. */
export function npcActionHandler(name) {
  return handlers.get(name)?.fn || null;
}

/**
 * Run an action. ctx is passed to the handler as is (by convention { npcId, api, ui, engine } plus what the choice
 * adds, for example { tab: 'sell' }).
 * -> true when a handler is registered and returned a truthy value (a promise counts: the feature has taken over,
 *    and a later rejection is only reported).
 * -> false when no handler is registered, the handler returned a falsy value, or it threw (the error is reported).
 */
export function runNpcAction(name, ctx = {}) {
  const fn = handlers.get(name)?.fn;
  if (!fn) return false;
  try {
    const out = fn(ctx);
    if (out && typeof out.then === 'function') { out.then(null, (err) => console.error(`[npcdialog] action ${name}`, err)); return true; }
    return !!out;
  } catch (err) {
    console.error(`[npcdialog] action ${name}`, err);
    return false;
  }
}
