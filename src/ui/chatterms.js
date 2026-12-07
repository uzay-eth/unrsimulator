// The chat terms of use and privacy notice as the sign-in dialog shows them (lazy chunk: loaded only when the dialog's
// consent step opens, which needs chat, PMs or sign-in switched on). The final texts (wave 3B) are docs/chat/TERMS.md and
// docs/chat/PRIVACY.md (the older *-DRAFT.md files are superseded); their version is shared/chat-terms.js. Rendered with
// textContent only (no HTML from the files).
import terms from '../../docs/chat/TERMS.md?raw';
import privacy from '../../docs/chat/PRIVACY.md?raw';
export const TEXTS = { terms, privacy };
