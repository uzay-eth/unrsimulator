# The conversation box

One box for every character a player can talk to: a portrait, a name, what they say, an optional card, and up to
nine numbered choices. Any module may open it. There is one box per page.

Files: `index.js` (the box on the page), `model.js` (what it does; no DOM, tested with `node --test`),
`actions.js` (named actions), `host.js` (where it mounts and its place in the key order), `portrait.js`,
`npcdialog.css`.

## Open it

```js
import { openNpcDialog, closeNpcDialog, npcDialogOpen } from '../npcdialog/index.js';

openNpcDialog({
  id: 'hub-market',                       // any id; `who` on the handle returns it
  name: 'Rosa',
  title: 'Market keeper',                 // optional second line
  look: { skin: 0xd49c6e, hair: 0x2c1e16, hairStyle: 'bun', top: 0x1f5c3a, hat: 'beanie' },   // optional; draws the portrait
  tint: '#143d28',                        // optional portrait background
  at: { x: 138.8, z: 535.5 },             // optional: where the person stands
  page: {
    text: 'Welcome to the market. What will it be?',
    choices: [
      { label: 'Open the Market', sub: 'Buy from other students', run: () => { openMarketWindow(); return null; } },
      { label: 'Talk', run: () => ({ text: 'The snowmen keep watch for me at night.', choices: [{ label: 'Goodbye' }] }) },
      { label: 'Goodbye' },
    ],
  },
});
```

- A choice's `run()` returns **the next page** to show it, or anything else (`null`, nothing) to **close** the box.
  A choice without `run` closes the box. `run()` may return a promise of the same; the page stays until it settles.
  Only the answer to the last choice made counts: an answer that arrives after the player chose again, went to
  another page or closed the box is dropped.
- A `run()` that throws, or returns something no page can be made of, leaves the page as it is and reports the
  error to the console.
- A page: `{ text, card?, choices }`. A card: `{ kicker?, title?, stars?: 0..5, text?, rows?: [[key, value], ...] }`.
- Choices beyond the ninth are dropped. A page with no usable choice gets one "Goodbye".
- Every string is shown as text. Markup in a string is shown as typed.
- `look.hairStyle`: `short`, `long`, `bun`, `ponytail`, `curly` or `none`. `look.hat`: `none`, `beanie` or `cap`.
  Colours are numbers (`0xrrggbb`).

The box mounts itself the first time it is opened. `src/main.js` tells it where it lives
(`setNpcDialogHost({ root, isMobile, getPlayer })` in `host.js`), so no module has to start it. `npcDialog()`
returns a small handle for tools and tests: `open`, `close`, `choose(i)`, `isOpen`, `who`, `el`, `dispose()`.
A page opened with `?npcdlg` loads the module at start and puts it on `window.__npcdialog`, for layout checks.

## What the player can do

| Input | Result |
| --- | --- |
| Click or tap a choice | Runs it. |
| 1 to 9 | Runs that choice. A number the page does not have is left to the game. |
| Up, Down | Move the focus through the choices. (Up and Down do not walk while the box is open; Left, Right and W A S D do, and walking away closes the box.) |
| Enter, Space | Run the focused choice. Without a focus they are kept and do nothing (no chat line, no jump). |
| Tab, then Enter or Space | Presses the button that has the keyboard focus: a choice, or the close button. |
| A key held down | Its repeats are kept and choose nothing, so one long press cannot answer the next page too. |
| Esc, the close button | Close. |
| E | Kept, does nothing: the Talk key must not start the same talk again. It is read by its place on the keyboard, as the game reads it. |
| Walking more than 7 m from where the player stood, or more than 9 m from `at` | Closes. |

Keys typed into a text field, or with Ctrl, Alt or Meta, are left alone. While the box is open it takes its keys
before the game's own handlers: `src/main.js` imports `host.js` first, so its listener is the first one on
`window`.

While the box is open the interface root carries the class `npcdlg-open`. If another screen hides the box without
closing it (the "session replaced" page hides everything), the conversation ends and its keys are released.

The box is drawn above the HUD and the game's own windows, and below the full-screen pages (the academics pages,
the class game, the "session replaced" page). A choice that opens a game window returns `null`, so the box closes
and the window is not covered.

## Where it sits

The stylesheet keeps the box clear of the controls with two numbers per screen kind, `--npcdlg-bottom` and
`--npcdlg-top`: above the bottom bar on a desktop; above every touch control and below the minimap, the level bar
and the quest tracker on an upright phone; between the stick and the buttons on a phone on its side (on a screen
narrower than 740 px on its side the box keeps the full width and covers the controls while it is open). On a large
screen the box stops growing at 560 px. Longer text scrolls inside the box; a long list of choices scrolls in its
own area, which always leaves room for the head, 44 px of words and the foot line.

On a screen too short for both gaps and a readable box (about 264 px: for example a 1024 x 600 touch screen or a
320 x 480 phone) the bottom gap gives way first, then the top one, down to 8 px each. The box then covers controls
while it is open. If another screen hides the box, the conversation ends; an answer that was still on its way does
not bring the box back. A choice whose promise is rejected after the player has moved on changes nothing on screen;
the error is still written to the console.

## Named actions

A choice can reach a feature built in another module without importing it. The feature registers a handler; the
choice runs the name.

```js
// in the feature
import { registerNpcAction } from '../npcdialog/actions.js';
const off = registerNpcAction('openSeasonShop', (ctx) => { openShopWindow(); return true; });

// in a page
import { runNpcAction } from '../npcdialog/actions.js';
{ label: 'Christmas outfits', run: () => (runNpcAction('openSeasonShop', { npcId: 'hub-outfits' })
    ? null                                                                  // the shop took over: close the box
    : { text: 'The racks are still being unpacked. Come back soon.', choices: [{ label: 'Goodbye' }] }) }
```

- `registerNpcAction(name, fn)` returns a function that removes the handler. One handler per name; registering a
  name again replaces it.
- `runNpcAction(name, ctx)` returns `true` when a handler ran and returned something truthy, else `false`: no
  handler, a falsy return, or a handler that threw. Always give the player a line for the `false` case.
- `hasNpcAction(name)` tells whether a handler is registered; `npcActionHandler(name)` returns it, or null.
- By convention `ctx` is `{ npcId, api, ui, engine }` plus whatever the choice adds.
