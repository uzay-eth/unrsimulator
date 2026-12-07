// node --test src/ui/calm/time.test.mjs : the HUD's clock knows a time fixed by the address (src/ui/timeparam.js; #35)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { timeFixedByAddress } from '../timeparam.js';

test('time fixed by the address: any ?time= fixes the sky, as in the engine', () => {
  assert.equal(timeFixedByAddress('?time=12'), true);
  assert.equal(timeFixedByAddress('?play&time=17.5&quality=low'), true);
  assert.equal(timeFixedByAddress('?time='), true, 'Number("") is 0: the engine fixes midnight');
  // engine.js:63 keeps Number('noon') = NaN and engine.js:97 treats it as fixed (NaN != null); the light then uses its
  // fallback hour (src/real/light/rig.js currentHours: 13.5), so the sky is fixed, not live
  assert.equal(timeFixedByAddress('?time=noon'), true);
  // Infinity is not null either: the atmosphere's wrap gives NaN and the sun sits at 0:00, fixed
  assert.equal(timeFixedByAddress('?time=Infinity'), true);
  assert.equal(timeFixedByAddress('?play'), false);
  assert.equal(timeFixedByAddress(''), false);
  assert.equal(timeFixedByAddress(undefined), false);
});

test('the HUD starts its time state from the address (src/ui/hud.js), and Live clears it', () => {
  const src = fs.readFileSync(new URL('../hud.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ timeFixedByAddress \} from '\.\/timeparam\.js';/);
  // the declaration of the HUD's flag takes its first value from the address, not a plain false (main had `= false`)
  const decl = src.match(/let timeOverridden = ([^,]+),/);
  assert.ok(decl, 'timeOverridden is declared');
  assert.match(decl[1], /^timeFixedByAddress\(/, 'starts from the address');
  // the panel reads that flag for its note and Live's state, and Live clears it and the override
  assert.match(src, /live\.classList\.toggle\('is-on', !timeOverridden\)/);
  assert.match(src, /timeOverridden \? 'Fixed time\. Press Live to follow the real Reno clock\.' : 'Following the real Reno clock\.'/);
  assert.match(src, /live\.addEventListener\('click', \(\) => \{[^}]*timeOverridden = false; api\.setTimeOverride\(null\);/);
});
