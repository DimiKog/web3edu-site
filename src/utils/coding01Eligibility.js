/**
 * SEC-CODING01-02 — pure Coding01 eligibility / status / error helpers.
 * Backend fields are authoritative; missing eligibility fields fail closed.
 */

/**
 * Read authoritative Coding01 status fields with fail-closed booleans.
 * @param {object|null|undefined} status
 */
export function readCoding01AuthoritativeStatus(status) {
  if (!status || status.ok !== true) {
    return {
      ok: false,
      verified: false,
      labCompleted: false,
      completionRequirementsMet: false,
      verificationResetEligible: false,
      verificationResetBlockReason: null,
      contractAddress: null,
      verifiedAt: null,
      deploymentAttributed: false,
      deployerAddress: null,
      deploymentTxHash: null,
    };
  }

  const labCompleted = status.labCompleted === true;
  return {
    ok: true,
    verified: status.verified === true,
    labCompleted,
    completionRequirementsMet: status.completionRequirementsMet === true,
    // Never expose reset for completed Coding01 records on the client.
    verificationResetEligible:
      status.verificationResetEligible === true && labCompleted !== true,
    verificationResetBlockReason:
      status.verificationResetBlockReason != null
        ? String(status.verificationResetBlockReason)
        : null,
    contractAddress: status.contractAddress ?? null,
    verifiedAt: status.verifiedAt ?? null,
    deploymentAttributed: status.deploymentAttributed === true,
    deployerAddress: status.deployerAddress ?? null,
    deploymentTxHash: status.deploymentTxHash ?? null,
  };
}

/**
 * Whether a *new* claim button may unlock for first-time completion.
 * Legacy completed learners must use initiallyCompleted presentation instead.
 * Missing/malformed backend eligibility fields never unlock a new claim.
 */
export function coding01ClaimUnlockEligible({
  labCompleted,
  completionRequirementsMet,
  contractVerified,
  deploymentAttributed,
  checkpointCorrect,
  createFile,
  compile,
  deploy,
  statusRefreshError = null,
} = {}) {
  if (labCompleted === true) {
    return false;
  }

  if (completionRequirementsMet !== true) {
    return false;
  }
  if (contractVerified !== true) {
    return false;
  }
  if (deploymentAttributed !== true) {
    return false;
  }
  if (statusRefreshError) {
    return false;
  }
  if (!createFile || !compile || !deploy || !checkpointCorrect) {
    return false;
  }
  return true;
}

/**
 * Classify attribution failures for distinct learner messaging.
 * Temporary infrastructure failures must not be treated as ownership mismatch.
 *
 * @returns {"unrelated_deployer"|"temporary_infrastructure"|"invalid_attribution"|"generic"|null}
 */
export function classifyCoding01AttributionError(code) {
  const error = String(code ?? "").trim();
  if (!error) return null;
  if (error === "deployer_not_bound") return "unrelated_deployer";
  if (
    error === "explorer_unavailable" ||
    error === "explorer_no_creation_data" ||
    error === "explorer_invalid_response" ||
    error === "explorer_http_error" ||
    error === "rpc_confirmation_failed"
  ) {
    return "temporary_infrastructure";
  }
  if (
    error === "invalid_existing_attribution" ||
    error === "attribution_conflict"
  ) {
    return "invalid_attribution";
  }
  return "generic";
}

export function mapCoding01AttributionError(codeOrMessage, lang = "en") {
  const code = String(codeOrMessage ?? "").trim();
  const gr = lang === "gr";
  const kind = classifyCoding01AttributionError(code);
  const table = {
    unrelated_deployer: gr
      ? "Αυτό το contract φαίνεται να έγινε deploy από άλλο πορτοφόλι. Κάνε deploy με ένα ενεργά συνδεδεμένο wallet σου και επαλήθευσε ξανά την ιδιοκτησία. Η επαλήθευση bytecode παραπάνω παραμένει έγκυρη."
      : "This contract appears to have been deployed by a different wallet. Deploy using one of your actively linked wallets, then verify ownership again. Your bytecode verification above remains valid.",
    temporary_infrastructure: gr
      ? "Προσωρινό πρόβλημα με το Blockscout ή το Besu Edu-Net RPC. Δοκίμασε ξανά χωρίς να χάσεις την επαληθευμένη contract address."
      : "Temporary Blockscout or Besu Edu-Net RPC issue. Retry without losing your verified contract address.",
    invalid_attribution: gr
      ? "Η αποθηκευμένη απόδοση deployment δεν είναι έγκυρη. Επαλήθευσε ξανά την ιδιοκτησία ή χρησιμοποίησε διαφορετικό contract αν επιτρέπεται."
      : "Stored deployment attribution is invalid. Verify ownership again, or use a different contract when reset is allowed.",
    generic: gr
      ? "Η ιδιοκτησία του deployment δεν μπόρεσε να επιβεβαιωθεί αυτή τη στιγμή."
      : "Deployment ownership could not be verified right now.",
  };
  if (kind && table[kind]) return table[kind];
  return table.generic;
}

export function mapCoding01CompletionError(codeOrMessage, lang = "en") {
  const code = String(codeOrMessage ?? "").trim();
  const gr = lang === "gr";
  const table = {
    coding01_verification_required: gr
      ? "Επαλήθευσε πρώτα το deployed Counter contract πριν δηλώσεις ολοκλήρωση."
      : "Verify your deployed Counter contract before claiming completion.",
    deployment_attribution_required: gr
      ? "Επαλήθευσε την ιδιοκτησία deployment με ενεργά συνδεδεμένο wallet πριν δηλώσεις ολοκλήρωση."
      : "Verify deployment ownership with an actively linked wallet before claiming completion.",
    invalid_existing_attribution: gr
      ? "Η αποθηκευμένη απόδοση deployment δεν είναι έγκυρη. Επαλήθευσε ξανά την ιδιοκτησία."
      : "Stored deployment attribution is invalid. Verify ownership again.",
    lab_already_completed: gr
      ? "Το Coding Lab 01 έχει ήδη ολοκληρωθεί."
      : "Coding Lab 01 is already completed.",
  };
  if (table[code]) return table[code];
  return (
    code ||
    (gr
      ? "Αποτυχία καταγραφής ολοκλήρωσης Coding Lab 01."
      : "Coding Lab 01 completion request failed.")
  );
}

export function mapCoding01ResetError(codeOrMessage, lang = "en") {
  const code = String(codeOrMessage ?? "").trim();
  const gr = lang === "gr";
  const table = {
    coding01_already_completed: gr
      ? "Το Coding Lab 01 έχει ήδη ολοκληρωθεί. Δεν επιτρέπεται εκκαθάριση επαλήθευσης."
      : "Coding Lab 01 is already completed. Verification reset is not allowed.",
    coding01_reset_blocked: gr
      ? "Η εκκαθάριση επαλήθευσης αποκλείεται επειδή υπάρχει μεταγενέστερη πρόοδος ή μη έγκυρη κατάσταση."
      : "Verification reset is blocked because later progress or an invalid state is present.",
    coding01_reset_conflict: gr
      ? "Η κατάσταση επαλήθευσης άλλαξε. Ανανεώθηκε η επίσημη κατάσταση — έλεγξε ξανά πριν συνεχίσεις."
      : "Verification state changed. Authoritative status was refreshed — review before continuing.",
    invalid_expected_contract: gr
      ? "Η αναμενόμενη contract address δεν είναι έγκυρη."
      : "The expected contract address is not valid.",
    coding01_not_verified: gr
      ? "Δεν υπάρχει ενεργή επαλήθευση Coding Lab 01 για εκκαθάριση."
      : "There is no active Coding Lab 01 verification to reset.",
    coding01_verification_required: gr
      ? "Δεν υπάρχει ενεργή επαλήθευση Coding Lab 01 για εκκαθάριση."
      : "There is no active Coding Lab 01 verification to reset.",
  };
  if (table[code]) return table[code];
  return (
    code ||
    (gr
      ? "Αποτυχία εκκαθάρισης επαλήθευσης Coding Lab 01."
      : "Coding Lab 01 verification reset failed.")
  );
}

/**
 * Whether local contract-dependent UI state should clear after a successful reset.
 * Pure helper for tests and callers.
 */
export function buildCoding01PostResetLocalState() {
  return {
    contractAddressInput: "",
    contractVerified: false,
    verificationResult: null,
    verificationError: null,
    deploymentAttributed: false,
    deploymentAttributionResult: null,
    deploymentAttributionError: null,
    checkpointAnswer: null,
    checkpointSubmitted: false,
    checkpointCorrect: false,
    completionRequirementsMet: false,
    verificationResetEligible: false,
    verificationResetBlockReason: null,
    resetConfirmOpen: false,
    // A new deployment is required after backend verification reset.
    tasksDeploy: false,
  };
}
