/**
 * SEC-CODING02-02C — pure Coding02 evidence hydration helpers (no React / network).
 */

export function getCoding02ObservedValue(data) {
  if (!data || typeof data !== "object") return null;
  if (data.observedValue != null) return String(data.observedValue);
  if (data.finalValue != null) return String(data.finalValue);
  if (data.currentValue != null) return String(data.currentValue);
  return null;
}

export function getCoding02FinalValue(data) {
  if (!data || typeof data !== "object") return null;
  if (data.finalValue != null) return String(data.finalValue);
  if (data.observedValue != null) return String(data.observedValue);
  return null;
}

/**
 * Prefer the server-persisted evidence transaction hash over any local wallet hash.
 */
export function getCoding02DisplayTxHash({
  stateChangeVerified = false,
  persistedTxHash = null,
  verifyResult = null,
  localTxHash = null,
} = {}) {
  if (stateChangeVerified) {
    if (persistedTxHash) return String(persistedTxHash);
    if (verifyResult?.txHash) return String(verifyResult.txHash);
    return null;
  }
  return localTxHash ? String(localTxHash) : null;
}

export function isCoding02EvidenceUpgradeRequired(data) {
  if (!data || typeof data !== "object") return false;
  if (data.evidenceUpgradeRequired === true) return true;
  return data.error === "evidence_upgrade_required";
}

export function isCoding02VerifySuccess(result, data) {
  if (!result || result.ok !== true || !data) return false;
  if (result.status === 401 || result.status === 403) return false;
  // Successful v2 verification requires an explicit evidenceVersion === 2.
  // Missing or legacy versions must not unlock first-time completion.
  return data.stateChangeVerified === true && Number(data.evidenceVersion) === 2;
}

export function hydrateCoding02Session(data) {
  if (!data || typeof data !== "object") {
    return {
      ok: false,
      sessionId: null,
      evidenceVersion: null,
      contractAddress: null,
      initialValue: null,
      startBlockNumber: null,
      startBlockHash: null,
      stateChangeVerified: false,
      evidenceUpgradeRequired: false,
      persistedTxHash: null,
      observedValue: null,
      finalValue: null,
      verifyResult: null,
    };
  }

  const stateChangeVerified = data.stateChangeVerified === true;
  const observedValue = getCoding02ObservedValue(data);
  const finalValue = getCoding02FinalValue(data);
  return {
    ok: data.ok !== false,
    sessionId: data.sessionId != null ? String(data.sessionId) : null,
    evidenceVersion:
      data.evidenceVersion != null ? Number(data.evidenceVersion) : null,
    contractAddress: data.contractAddress ?? null,
    initialValue:
      data.initialValue != null ? String(data.initialValue) : null,
    startBlockNumber:
      data.startBlockNumber != null ? data.startBlockNumber : null,
    startBlockHash: data.startBlockHash ?? null,
    stateChangeVerified,
    evidenceUpgradeRequired: isCoding02EvidenceUpgradeRequired(data),
    persistedTxHash:
      stateChangeVerified && data.txHash != null ? String(data.txHash) : null,
    observedValue,
    finalValue,
    verifyResult: stateChangeVerified ? data : null,
  };
}

export function buildCoding02VerifyPayloadFields({ sessionId, txHash } = {}) {
  const payload = {};
  const sid = String(sessionId ?? "").trim();
  if (sid) payload.sessionId = sid;
  const hash = String(txHash ?? "").trim();
  if (hash) payload.txHash = hash;
  return payload;
}

export function mapCoding02EvidenceError(codeOrMessage, lang = "en") {
  const code = String(codeOrMessage ?? "").trim();
  const gr = lang === "gr";
  const table = {
    evidence_upgrade_required: gr
      ? "Απαιτείται αναβάθμιση αποδεικτικών. Κάνε ρητή επανεκκίνηση της συνεδρίας Coding Lab 02 και επαλήθευσε ξανά."
      : "Evidence upgrade required. Explicitly restart the Coding Lab 02 session, then verify again.",
    stale_session: gr
      ? "Η συνεδρία είναι παλιά ή μη έγκυρη. Φόρτωσε ξανά τη συνεδρία και δοκίμασε πάλι."
      : "This session is stale or invalid. Reload the session and try again.",
    invalid_tx_hash: gr
      ? "Απαιτείται έγκυρο transaction hash για επαλήθευση."
      : "A valid transaction hash is required for verification.",
    invalid_session_id: gr
      ? "Μη έγκυρο sessionId."
      : "Invalid sessionId.",
    invalid_v2_evidence: gr
      ? "Τα αποθηκευμένα αποδεικτικά Coding Lab 02 δεν είναι πλήρη ή συνεπή."
      : "Stored Coding Lab 02 evidence is incomplete or inconsistent.",
    cannot_restart_completed: gr
      ? "Η ολοκλήρωση Coding Lab 02 έχει ήδη καταγραφεί. Δεν επιτρέπεται επανεκκίνηση."
      : "Coding Lab 02 is already completed. Restart is not allowed.",
    cannot_restart_verified_v2: gr
      ? "Τα επαληθευμένα v2 αποδεικτικά δεν επανεκκινούνται."
      : "Verified v2 evidence cannot be restarted.",
    no_authorized_signer: gr
      ? "Δεν υπάρχει ενεργό δεσμευμένο πορτοφόλι για υπογραφή της συναλλαγής."
      : "No ACTIVE bound wallet is available to authorize the transaction sender.",
    unauthorized_signer: gr
      ? "Ο αποστολέας της συναλλαγής δεν ανήκει στα ενεργά δεσμευμένα πορτοφόλια σου."
      : "Transaction sender is not an ACTIVE learner-controlled wallet binding.",
    rpc_unavailable: gr
      ? "Το Besu Edu-Net RPC δεν είναι διαθέσιμο αυτή τη στιγμή. Δοκίμασε ξανά."
      : "Besu Edu-Net RPC is unavailable right now. Try again.",
    rpc_error: gr
      ? "Αποτυχία κλήσης RPC κατά την επαλήθευση. Η πρόοδός σου δεν άλλαξε."
      : "RPC failed during verification. Your progress was not changed.",
    interaction_not_verified: gr
      ? "Ολοκλήρωσε και επαλήθευσε το increment πριν δηλώσεις ολοκλήρωση."
      : "Complete and verify the Counter increment before claiming completion.",
    lab_already_completed: gr
      ? "Το Coding Lab 02 έχει ήδη ολοκληρωθεί."
      : "Coding Lab 02 is already completed.",
  };
  if (table[code]) return table[code];
  if (/RPC|connect|configured/i.test(code)) {
    return table.rpc_error;
  }
  return code || (gr ? "Αποτυχία αιτήματος Coding Lab 02." : "Coding Lab 02 request failed.");
}

export function coding02CompletionEligible({
  sessionLoaded,
  stateChangeVerified,
  evidenceUpgradeRequired,
  checkpointCorrect,
  evidenceVersion,
} = {}) {
  if (!sessionLoaded || !stateChangeVerified || !checkpointCorrect) return false;
  if (evidenceUpgradeRequired) return false;
  // Explicit v2 only — missing evidenceVersion cannot unlock a new claim.
  if (Number(evidenceVersion) !== 2) return false;
  return true;
}
