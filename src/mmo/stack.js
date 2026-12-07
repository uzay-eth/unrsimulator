// The MMO window stack: Esc closes the topmost open window; with nothing open, Esc opens the system window.
// Pure logic (no DOM) so node --test can drive it; src/mmo/index.js wires it to the keyboard and to the HUD.
// Windows of the existing HUD (map, bag, help, settings, dialogue) are not on this stack: they have their own Esc
// handler, which runs first and marks the key handled (defaultPrevented). Opening an MMO window closes them first, so
// the two never sit on top of each other.
export function createWindowStack({ openSystem } = {}) {
  const stack = []; // [{ id, close }]
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) { try { fn(stack.length); } catch { /* a listener never breaks the stack */ } } };
  function remove(id) {
    const i = stack.findIndex((w) => w.id === id);
    if (i < 0) return null;
    const [w] = stack.splice(i, 1);
    changed();
    return w;
  }
  return {
    get size() { return stack.length; },
    top() { return stack[stack.length - 1]?.id ?? null; },
    has(id) { return stack.some((w) => w.id === id); },
    ids() { return stack.map((w) => w.id); },
    // open(id, close): the same id again moves it to the top instead of stacking it twice
    open(id, close) {
      const i = stack.findIndex((w) => w.id === id);
      if (i >= 0) stack.splice(i, 1);
      stack.push({ id, close: typeof close === 'function' ? close : () => {} });
      changed();
    },
    // close(id): removes it and runs its close callback once
    close(id) {
      const w = remove(id);
      if (w) { try { w.close(); } catch (e) { console.error('[mmo] close', e); } }
      return !!w;
    },
    // forget(id): the window closed itself (its own × button already ran the close): only drop it
    forget(id) { return !!remove(id); },
    closeAll() { while (stack.length) this.close(this.top()); },
    // The Esc rule. ctx: { handled } = another handler already used the key (an open HUD panel, a typing field, photo
    // mode, the calm menu); { blocked } = a state where the system window must not open (title screen, a modal of the
    // existing HUD, a dialogue). Returns what it did: 'closed' | 'opened' | 'none'.
    escape(ctx = {}) {
      if (stack.length) { this.close(this.top()); return 'closed'; }
      if (ctx.handled || ctx.blocked) return 'none';
      openSystem?.();
      return 'opened';
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
