// A browser profile for node --test: several tabs over one localStorage, as Chromium does it. Every tab reads its own
// copy of the storage (a tab in another process sees a write only when the message about it arrives), a write reaches
// the other tabs as a `storage` event, later and in order, and Web Locks are shared by all tabs. Tests decide when the
// events arrive (`deliver`), so they can put two saves in the same instant.
// One thing is stricter than a browser: a write of the value that is already stored also sends an event (a browser
// sends none), so tabs that keep writing to each other are caught even when they write the same thing.
export function createProfile({ locks = true } = {}) {
  const global = new Map();
  const held = new Map(); // lock name -> tab
  const tabs = new Set();
  let seq = 0, writes = 0;
  const writesByKey = new Map();
  const profile = {
    get writes() { return writes; },
    /** How often the tabs wrote one key. */
    writesTo: (key) => writesByKey.get(key) || 0,
    raw: (key) => global.get(key) ?? null,
    json: (key) => { const v = global.get(key); return v == null ? null : JSON.parse(v); },
    set(key, value) { global.set(key, String(value)); for (const t of tabs) t.cache.set(key, String(value)); },
    /** Hand over every waiting `storage` event, including those the handlers cause, until none is left. */
    deliver(max = 5000) {
      let n = 0;
      for (;;) {
        const tab = [...tabs].find((t) => t.queue.length);
        if (!tab) return n;
        if (++n > max) throw new Error('storage events never settle: the tabs keep writing to each other');
        const ev = tab.queue.shift();
        // a tab that wrote the key after this event was sent keeps its own value (Chromium ignores the older message)
        if ((tab.lastWrite.get(ev.key) || 0) < ev.seq) { if (ev.newValue == null) tab.cache.delete(ev.key); else tab.cache.set(ev.key, ev.newValue); }
        for (const cb of tab.listeners.get('storage') || []) cb({ key: ev.key, newValue: ev.newValue });
      }
    },
    /** Let the promises of the lock requests run. */
    async settle() { for (let i = 0; i < 40; i++) await Promise.resolve(); },
    open() {
      const tab = {
        cache: new Map(global), queue: [], listeners: new Map(), lastWrite: new Map(), hidden: false, closed: false,
        fire(type, ev = {}) { for (const cb of tab.listeners.get(type) || []) cb(ev); },
        /** The page goes away: `pagehide` runs, then its locks are free. */
        close() {
          if (tab.closed) return;
          tab.fire('pagehide'); tab.closed = true; tabs.delete(tab); tab.queue.length = 0;
          for (const [name, owner] of held) if (owner === tab) { held.delete(name); tab.releases.get(name)?.(); }
        },
        releases: new Map(),
      };
      const write = (key, value) => {
        writes++; writesByKey.set(key, (writesByKey.get(key) || 0) + 1);
        const s = ++seq;
        if (value == null) { global.delete(key); tab.cache.delete(key); } else { global.set(key, value); tab.cache.set(key, value); }
        tab.lastWrite.set(key, s);
        for (const t of tabs) if (t !== tab) t.queue.push({ key, newValue: value, seq: s });
      };
      tab.storage = {
        getItem: (k) => tab.cache.get(k) ?? null,
        setItem: (k, v) => write(k, String(v)),
        removeItem: (k) => write(k, null),
      };
      tab.env = {
        storage: tab.storage,
        locks: locks ? {
          // as in a browser, the answer never comes inside the call: it comes later (here: in a microtask)
          request(name, opts, cb) {
            return Promise.resolve().then(() => {
              if (tab.closed) return undefined;
              if (held.has(name)) return cb(null);
              held.set(name, tab);
              let out;
              try { out = cb({ name }); } catch (e) { held.delete(name); throw e; }
              return new Promise((resolve) => {
                tab.releases.set(name, () => resolve(undefined));
                Promise.resolve(out).then((v) => { if (held.get(name) === tab) held.delete(name); resolve(v); });
              });
            });
          },
        } : null,
        on: (type, cb) => { if (!tab.listeners.has(type)) tab.listeners.set(type, []); tab.listeners.get(type).push(cb); },
        hidden: () => tab.hidden,
      };
      tabs.add(tab);
      return tab;
    },
    heldLocks: () => [...held.keys()].sort(),
  };
  return profile;
}
