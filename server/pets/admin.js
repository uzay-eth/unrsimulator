// Pet admin operations for server/admin/cli.js (`pets grant`, `pets clear-name`; docs/designs/pets.md section 5.4).
// They work on DATA_DIR/year.sqlite through the YEAR store's handle and tx(), with the server running or stopped. A
// grant writes one `admin` ledger row for the bound Bag seal and raises the pet's XP in the same transaction, and keeps
// every economy and pet invariant.
import { PET_MAX_LEVEL, PET_XP_TABLE, isPetKind, petLevelOfXp } from '../../shared/pets.js';
import { writeRefusal } from '../econ/admin.js';
import { petSchemaStatus } from './store.js';

const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });
const isHolder = (n) => Number.isSafeInteger(n) && n > 0;

/** True only for the pets-1 schema (its marker and exact object set, as openPetStore checks it). */
export function hasPetTables(db) {
  return petSchemaStatus(db).state === 'ok';
}

/** 'none' | 'ok' | 'other' plus what was found (the CLI says why it will not touch other tables). */
export function petSchema(db) {
  return petSchemaStatus(db);
}

/** A refused grant, thrown inside its transaction so nothing of it commits (the settle included). */
class PetAdminRefused extends Error {
  constructor(r) { super(`pets admin refused: ${r?.code}`); this.result = r; }
}

/**
 * Grant one bound pet seal of `kind` to a holder and raise that pet to at least `level` (its XP becomes
 * max(current, PET_XP_TABLE[level])). Refuses, writing nothing, before the economy has launched or while a merge is
 * pending (the same rule as `econ adjust`).
 * -> { ok: true, kind, level, xp, pending, ledgerId, invariantsClean } | { ok: false, code }
 */
export function grantPet(yearStore, econStore, petStore, holderId, { kind, level = 1, reason = '' } = {}, at = Date.now()) {
  if (!isHolder(holderId)) return fail('bad_args');
  if (!isPetKind(kind)) return fail('bad_kind');
  if (!Number.isInteger(level) || level < 1 || level > PET_MAX_LEVEL) return fail('bad_level');
  if (typeof econStore?.petAdminGrantInTx !== 'function' || typeof econStore?.settleInTx !== 'function') return fail('econ_missing');
  const note = String(reason || `pets grant ${kind} lv${level}`).slice(0, 200);
  let r;
  try {
    r = (econStore.tx || yearStore.tx)(() => {
      const no = writeRefusal(econStore);
      if (no) throw new PetAdminRefused(no);
      // An admin grant is a grant: the holder's debt is settled first in the same transaction (as econ adjust does).
      econStore.settleInTx(holderId);
      const g = econStore.petAdminGrantInTx(holderId, kind, note);
      if (!g?.ok) throw new PetAdminRefused(g || fail('internal'));
      petStore.ensureOwnedInTx(holderId, kind, at);
      const xp = petStore.setMinXpInTx(holderId, kind, PET_XP_TABLE[level], at);
      return { ok: true, kind, level: petLevelOfXp(xp).level, xp, pending: Number(g.pending) || 0, ledgerId: g.ledgerId ?? null };
    });
  } catch (err) {
    if (err instanceof PetAdminRefused) return err.result;
    throw err;
  }
  let clean = false;
  try { clean = econStore.checkInvariants().length === 0 && petStore.checkPetInvariants().length === 0; } catch { clean = false; }
  return { ...r, invariantsClean: clean };
}

/** Clear a pet's custom name for moderation (it shows the species name again). -> { ok: true, kind, cleared: true } | { ok: false, code } */
export function clearPetName(yearStore, petStore, holderId, { kind } = {}, at = Date.now()) {
  if (!isHolder(holderId)) return fail('bad_args');
  if (!isPetKind(kind)) return fail('bad_kind');
  return yearStore.tx(() => {
    if (!petStore.ownedRow(holderId, kind)) return fail('not_owned');
    petStore.setNameInTx(holderId, kind, '', at);
    return { ok: true, kind, cleared: true };
  });
}
