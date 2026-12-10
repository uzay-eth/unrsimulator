// The compact consent step's words (docs/designs/signup-compact-COPY.md). The full Terms of use and Privacy notice stay
// one tap away and are what the player accepts; this is a summary of them. The code ships variant B, the owner's
// choice: to go back to A, change the one `SHOWN` line below. Nothing here is shown unless the server advertises
// `signupCompact: true`.

const LEAD = 'The short version. The full text is one tap away, and it is what you agree to.';

/** not shown: the alternative the owner did not choose, kept so switching back is one line */
export const SUMMARY_VARIANT_A = Object.freeze({
  lead: LEAD,
  bullets: Object.freeze([
    'You must be 18 or older to sign in and use chat.',
    'Everything you write in chat and whispers is logged. The people who run the game can read it, and a moderator can mute or ban you for breaking the rules.',
    'The game is free. Wolf Bucks are an in-game reward only: they have no real-world cash value and cannot be bought, sold, transferred or exchanged for real money or anything of monetary value.',
  ]),
  check: "I'm 18 or older and I accept the Terms of use and the Privacy notice.",
});

export const SUMMARY_VARIANT_B = Object.freeze({
  lead: LEAD,
  bullets: Object.freeze([
    'Adults only: you confirm you are 18 or older.',
    'Chat is logged and moderated, whispers included. Break the rules and a moderator can mute or ban you, for a while or for good.',
    'Nothing in the game has cash value. The game is free, and Wolf Bucks are in-game rewards only: they cannot be bought, sold, transferred or exchanged for real money or anything of monetary value.',
  ]),
  check: "I'm 18+ and I agree to the Terms & Privacy.",
});

const SHOWN = SUMMARY_VARIANT_B;

export const SUMMARY_LEAD = SHOWN.lead;
export const SUMMARY_BULLETS = SHOWN.bullets;
export const SUMMARY_CHECK = SHOWN.check;
export const SUMMARY_OPEN_LABEL = 'Read full Terms & Privacy';
export const SUMMARY_CLOSE_LABEL = 'Hide full Terms & Privacy';

/** the server's switch (SIGNUP_COMPACT=1 -> features.signupCompact === true); anything else is off */
export function signupCompactOn(net) {
  return !!(net && net.features && net.features.signupCompact === true);
}
