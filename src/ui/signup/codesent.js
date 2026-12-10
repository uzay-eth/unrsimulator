// The one line that says a sign-up is waiting for its emailed code. Shown when the sign-in dialog closes on its code
// step (src/ui/chatmodals.js) and after "Enter it later" on the Welcome screen enters the game (src/onboard/controller.js).
// It passes the first-visit tutorial's toast gate (src/ui/dialogue.js toastGateOpen) with these options.

export const CODE_SENT_TOAST_OPTS = Object.freeze({ force: true });

export function codeSentToast(email) {
  return 'Code sent to ' + email + '. Tap Sign up / sign in when you have it.';
}
