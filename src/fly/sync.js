// Broom toggle debounce & authoritative server sync state machine (src/fly).
// Pure JS (no DOM/Three.js) so it can be unit- and integration-tested directly in Node.
// Handles:
//   1. Toggle debounce (520 ms) + outbound send spacing so rapid T / button mashing never exceeds
//      the server's 2/s broom rate limit or accumulates violation points.
//   2. Authoritative ack timer on every sent toggle so untagged connection-wide rate drops
//      ({ t: 'err', code: 'rate' } without `m`) or dropped error replies still retry and converge,
//      with a bounded retry cap that safely dismounts if confirmation never arrives.
//   3. Pre-broom server fallback: recognizes both `{ code: 'invalid', m: 'broom' }` and
//      `{ code: 'invalid', m: 'unknown' }` while a broom ack is pending without tripping on
//      unrelated invalid errors.
//   4. Immediate local dismount + lockout on `{ code: 'disabled', m: 'broom' }` (`BROOM_ENABLED=0`).
import { BROOM_TYPE } from '../../shared/protocol.js';

export const SYNC_DEFAULTS = Object.freeze({
  toggleDebounceMs: 520, // < 2.0 toggles/s so continuous mashing stays under server broom: [2, 5]
  minSendGapMs: 520,
  retryMs: 600,
  ackTimeoutMs: 800,
  unknownWindowMs: 1500,
  maxAckRetries: 3,
});

export function createBroomSync(opts = {}) {
  const {
    send,                     // (on: boolean) => boolean
    isOnline,                 // () => boolean
    getSelfId,                // () => number | null
    getLocalFlying,           // () => boolean
    onForceDismount,          // (reason: 'disabled' | 'unconfirmed') => void
    now = () => performance.now(),
    toggleDebounceMs = SYNC_DEFAULTS.toggleDebounceMs,
    minSendGapMs = SYNC_DEFAULTS.minSendGapMs,
    retryMs = SYNC_DEFAULTS.retryMs,
    ackTimeoutMs = SYNC_DEFAULTS.ackTimeoutMs,
    unknownWindowMs = SYNC_DEFAULTS.unknownWindowMs,
    maxAckRetries = SYNC_DEFAULTS.maxAckRetries,
  } = opts;

  let disposed = false;
  let serverRejectsBroom = false;
  let serverDisabledBroom = false;
  let serverAckBroom = null;
  let pendingAck = false;
  let ackAttempts = 0;
  let lastToggleMs = -1e9;
  let lastSendMs = -1e9;
  let retryTimer = null;
  let ackTimer = null;

  function clearRetry() {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function clearAckTimer() {
    if (ackTimer !== null) {
      clearTimeout(ackTimer);
      ackTimer = null;
    }
  }

  function clearTimers() {
    clearRetry();
    clearAckTimer();
  }

  function scheduleRetry(delayMs = retryMs, force = false) {
    if (disposed || serverRejectsBroom || serverDisabledBroom) return;
    if (!isOnline()) return;
    if (retryTimer !== null) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (disposed || serverRejectsBroom || serverDisabledBroom || !isOnline()) return;
      const want = Boolean(getLocalFlying());
      if (force || pendingAck || serverAckBroom !== want) {
        sendNow(want, { isRetry: true });
      }
    }, Math.max(0, delayMs));
  }

  function armAckTimer() {
    clearAckTimer();
    ackTimer = setTimeout(() => {
      ackTimer = null;
      if (disposed || !pendingAck || serverRejectsBroom || serverDisabledBroom || !isOnline()) return;
      const want = Boolean(getLocalFlying());
      const limit = want ? maxAckRetries : maxAckRetries * 2;
      ackAttempts++;
      if (ackAttempts <= limit) {
        sendNow(want, { isRetry: true });
      } else {
        // Confirmation never arrived after bounded retries: settle safely on the ground
        pendingAck = false;
        ackAttempts = 0;
        clearRetry();
        if (want) {
          onForceDismount?.('unconfirmed');
        }
      }
    }, ackTimeoutMs);
  }

  function sendNow(want, { isRetry = false, immediate = false } = {}) {
    if (disposed || serverRejectsBroom || serverDisabledBroom) return false;
    if (!isOnline()) return false;

    const t = now();
    const elapsed = t - lastSendMs;
    if (!immediate && !isRetry && elapsed < minSendGapMs) {
      // Coalesce rapid programmatic transitions without exceeding server rate limits
      pendingAck = true;
      scheduleRetry(minSendGapMs - elapsed, true);
      return false;
    }

    lastSendMs = t;
    const ok = Boolean(send(Boolean(want)));
    if (!ok) {
      pendingAck = true;
      scheduleRetry(retryMs, true);
      return false;
    }

    pendingAck = true;
    if (!isRetry) ackAttempts = 0;
    armAckTimer();
    return true;
  }

  /**
   * User-initiated toggle gate (KeyT, toolbar button, phone Broom button).
   * Returns true if allowed (recording timestamp), false if debounced.
   */
  function tryUserToggle() {
    if (disposed) return false;
    const t = now();
    if (t - lastToggleMs < toggleDebounceMs) return false;
    lastToggleMs = t;
    return true;
  }

  function onLocalChange(want, { immediate = false } = {}) {
    if (disposed) return false;
    clearRetry();
    if (!isOnline()) {
      pendingAck = false;
      clearAckTimer();
      return false;
    }
    return sendNow(Boolean(want), { immediate });
  }

  function onMessage(m) {
    if (disposed || !m || m.t !== BROOM_TYPE) return false;
    if (!Number.isInteger(m.id) || typeof m.on !== 'boolean') return false;
    if (m.id !== getSelfId()) return false;

    serverAckBroom = m.on;
    pendingAck = false;
    ackAttempts = 0;
    clearAckTimer();

    const want = Boolean(getLocalFlying());
    if (serverAckBroom === want) {
      clearRetry();
    } else {
      scheduleRetry(minSendGapMs, true);
    }
    return true;
  }

  function onErr(e) {
    if (disposed || !e || typeof e.code !== 'string') return;
    const m = typeof e.m === 'string' ? e.m : '';

    if (e.code === 'disabled' && m === BROOM_TYPE) {
      serverDisabledBroom = true;
      pendingAck = false;
      ackAttempts = 0;
      clearTimers();
      if (getLocalFlying()) onForceDismount?.('disabled');
      return;
    }

    // Pre-broom servers (origin/main) answer unknown message types with { code: 'invalid', m: 'unknown' }.
    // Match strictly `m === 'broom'`, or `m === 'unknown'` ONLY while a broom ack is actively pending.
    if (e.code === 'invalid') {
      const isBroomInvalid = m === BROOM_TYPE;
      const isOldServerUnknown = m === 'unknown' && pendingAck && (now() - lastSendMs <= unknownWindowMs);
      if (isBroomInvalid || isOldServerUnknown) {
        serverRejectsBroom = true;
        pendingAck = false;
        ackAttempts = 0;
        clearTimers();
      }
      return;
    }

    // Rate-limit drop: either tagged `m === 'broom'`, or untagged connection-wide drop (`!m`) while awaiting ack
    if (e.code === 'rate' && (m === BROOM_TYPE || (!m && pendingAck))) {
      if (retryTimer !== null) return;
      clearAckTimer();
      const want = Boolean(getLocalFlying());
      const limit = want ? maxAckRetries : maxAckRetries * 2;
      ackAttempts++;
      if (ackAttempts <= limit) {
        const delay = Math.max(retryMs, (Number(e.retryS) || 0) * 1000);
        scheduleRetry(delay, true);
      } else {
        pendingAck = false;
        ackAttempts = 0;
        clearRetry();
        if (want) onForceDismount?.('unconfirmed');
      }
    }
  }

  function onNetState(st) {
    if (disposed) return;
    if (st === 'online') {
      serverRejectsBroom = false;
      serverDisabledBroom = false;
      serverAckBroom = null;
      pendingAck = false;
      ackAttempts = 0;
      clearTimers();
      if (getLocalFlying()) sendNow(true, { immediate: true });
    } else if (st !== 'connecting') {
      clearTimers();
      serverAckBroom = null;
      pendingAck = false;
      ackAttempts = 0;
    }
  }

  function dispose() {
    disposed = true;
    clearTimers();
    pendingAck = false;
  }

  return {
    tryUserToggle,
    onLocalChange,
    onMessage,
    onErr,
    onNetState,
    dispose,
    get serverRejectsBroom() { return serverRejectsBroom; },
    get serverDisabledBroom() { return serverDisabledBroom; },
    get serverAckBroom() { return serverAckBroom; },
    get pendingAck() { return pendingAck; },
    get ackAttempts() { return ackAttempts; },
  };
}
