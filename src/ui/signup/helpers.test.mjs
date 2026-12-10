// The pending sign-up store and the countdown helpers (src/ui/signup/pending.js, resend.js), and the summary's words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pending from './pending.js';
import { secondsLeft, fmtMSS, resendLabel, positiveS } from './resend.js';
import {
  SUMMARY_LEAD, SUMMARY_BULLETS, SUMMARY_CHECK, SUMMARY_OPEN_LABEL, SUMMARY_CLOSE_LABEL, SUMMARY_VARIANT_A, signupCompactOn,
} from './summary.js';

const words = (a) => a.join(' ').split(/\s+/).filter(Boolean).length;

test('pending: one sign-up, memory only, gone once its code expired', () => {
  pending.clear();
  assert.equal(pending.get(0), null);
  const consent = { terms: 'v', age: true };
  pending.set({ email: 'me@x.org', consent, sentAt: 1000, resendAt: 61000, expiresAt: 601000 });
  consent.age = false; // the store keeps its own copy
  assert.deepEqual(pending.get(600999), { email: 'me@x.org', consent: { terms: 'v', age: true }, sentAt: 1000, resendAt: 61000, expiresAt: 601000 });
  pending.get(600999).consent.terms = 'changed'; // and hands out copies
  assert.equal(pending.get(600999).consent.terms, 'v');
  assert.equal(pending.get(601000), null, 'expired at its deadline');
  assert.equal(pending.get(0), null, 'and dropped for good');
  pending.set({ email: 'a@b.co', consent: { terms: 'v', age: true }, sentAt: 0, resendAt: 0, expiresAt: 10 });
  assert.notEqual(pending.get(0), null);
  pending.clear();
  assert.equal(pending.get(0), null);
  pending.set({ email: 'a@b.co' }); // no deadline: nothing is kept
  assert.equal(pending.get(0), null);
  // no address, or no valid consent: nothing is kept, and what was there is dropped
  const ok = { email: 'a@b.co', consent: { terms: 'v', age: true }, sentAt: 0, resendAt: 0, expiresAt: 10 };
  for (const bad of [
    { consent: null }, { consent: undefined }, { email: '' }, { email: null },
    { consent: { terms: 'v', age: false } }, { consent: { terms: 'v', age: 'true' } }, { consent: { terms: 'v' } },
    { consent: { terms: '', age: true } }, { consent: { age: true } },
  ]) {
    pending.set(ok);
    assert.notEqual(pending.get(0), null);
    pending.set({ ...ok, ...bad });
    assert.equal(pending.get(0), null, JSON.stringify(bad));
  }
  // never written to the page's storage
  const src = readFileSync(new URL('./pending.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/);
});

test('countdown helpers: seconds left from the clock, m:ss, the label, the server number fallback', () => {
  assert.equal(secondsLeft(61000, 1000), 60);
  assert.equal(secondsLeft(61000, 1001), 60, 'rounded up');
  assert.equal(secondsLeft(61000, 60001), 1);
  assert.equal(secondsLeft(61000, 61000), 0);
  assert.equal(secondsLeft(61000, 99000), 0);
  assert.equal(secondsLeft(NaN, 0), 0);
  assert.equal(fmtMSS(42), '0:42'); assert.equal(fmtMSS(60), '1:00'); assert.equal(fmtMSS(75), '1:15'); assert.equal(fmtMSS(5), '0:05'); assert.equal(fmtMSS(-3), '0:00');
  assert.equal(resendLabel(42), 'Resend code in 0:42');
  assert.equal(resendLabel(0), 'Resend code');
  assert.equal(positiveS(45, 60), 45);
  for (const bad of [undefined, null, 0, -5, NaN, Infinity, '45', {}]) assert.equal(positiveS(bad, 60), 60, String(bad));
});

test('summary: variant B shown, A kept, 60 to 80 words in the bullets, the switch reads only signupCompact === true', () => {
  assert.equal(SUMMARY_LEAD, 'The short version. The full text is one tap away, and it is what you agree to.');
  assert.deepEqual([...SUMMARY_BULLETS], [
    'Adults only: you confirm you are 18 or older.',
    'Chat is logged and moderated, whispers included. Break the rules and a moderator can mute or ban you, for a while or for good.',
    'Nothing in the game has cash value. The game is free, and Wolf Bucks are in-game rewards only: they cannot be bought, sold, transferred or exchanged for real money or anything of monetary value.',
  ]);
  assert.equal(SUMMARY_CHECK, "I'm 18+ and I agree to the Terms & Privacy.");
  assert.equal(SUMMARY_OPEN_LABEL, 'Read full Terms & Privacy');
  assert.equal(SUMMARY_CLOSE_LABEL, 'Hide full Terms & Privacy');
  const n = words(SUMMARY_BULLETS);
  assert.ok(n >= 60 && n <= 80, n + ' words');
  assert.equal(SUMMARY_VARIANT_A.bullets.length, 3);
  assert.equal(SUMMARY_VARIANT_A.check, "I'm 18 or older and I accept the Terms of use and the Privacy notice.");
  assert.equal(signupCompactOn({ features: { signupCompact: true } }), true);
  for (const net of [null, {}, { features: null }, { features: {} }, { features: { signupCompact: 1 } }, { features: { signupCompact: 'true' } }, { features: { signupCompact: false } }]) {
    assert.equal(signupCompactOn(net), false, JSON.stringify(net));
  }
});
