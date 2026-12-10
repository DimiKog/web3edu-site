/**
 * SEC-CODING01-02 — pure Coding01 interaction session controller.
 * Request-generation / identity guards for status, verify, attribute, and reset.
 */

import {
  buildCoding01PostResetLocalState,
  readCoding01AuthoritativeStatus,
} from "./coding01Eligibility.js";
import { applyCoding01Hydration } from "./coding01HydrationView.js";

function normalizeAddress(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(trimmed)) return null;
  return trimmed;
}

export function createCoding01SessionState(overrides = {}) {
  return {
    identityKey: null,
    statusGeneration: 0,
    statusSeq: 0,
    verifyOpId: 0,
    attributeOpId: 0,
    resetOpId: 0,
    activeVerifyOpId: null,
    activeAttributeOpId: null,
    activeResetOpId: null,
    tasks: { createFile: false, compile: false, deploy: false },
    contractAddressInput: "",
    contractVerified: false,
    verificationResult: null,
    verificationError: null,
    verifying: false,
    deploymentAttributed: false,
    deploymentAttributionResult: null,
    deploymentAttributionError: null,
    attributingDeployment: false,
    labCompleted: false,
    completionRequirementsMet: false,
    verificationResetEligible: false,
    checkpointAnswer: null,
    checkpointSubmitted: false,
    checkpointCorrect: false,
    resetConfirmOpen: false,
    resettingVerification: false,
    resetError: null,
    resetNotice: null,
    statusRefreshError: null,
    attributionStatusRetryAvailable: false,
    ...overrides,
  };
}

export function bindCoding01Identity(state, identityKey) {
  const key =
    identityKey == null || identityKey === ""
      ? null
      : String(identityKey);
  if (key === state.identityKey) {
    return state;
  }
  // New authenticated learner: invalidate all in-flight ops and clear session UI.
  return createCoding01SessionState({
    identityKey: key,
    statusGeneration: state.statusGeneration + 1,
  });
}

export function beginCoding01StatusFetch(state) {
  const statusSeq = state.statusSeq + 1;
  return {
    state: {
      ...state,
      statusSeq,
      statusRefreshError: null,
    },
    meta: {
      identityKey: state.identityKey,
      statusGeneration: state.statusGeneration,
      statusSeq,
    },
  };
}

export function beginCoding01Verify(state) {
  const verifyOpId = state.verifyOpId + 1;
  return {
    state: {
      ...state,
      verifyOpId,
      activeVerifyOpId: verifyOpId,
      verifying: true,
      verificationError: null,
      verificationResult: null,
      contractVerified: false,
      resetNotice: null,
      statusRefreshError: null,
      attributionStatusRetryAvailable: false,
    },
    meta: {
      identityKey: state.identityKey,
      statusGeneration: state.statusGeneration,
      verifyOpId,
    },
  };
}

export function finishCoding01Verify(state, verifyOpId) {
  if (state.activeVerifyOpId !== verifyOpId) {
    return state;
  }
  return {
    ...state,
    verifying: false,
    activeVerifyOpId: null,
  };
}

export function beginCoding01Attribute(state) {
  const attributeOpId = state.attributeOpId + 1;
  return {
    state: {
      ...state,
      attributeOpId,
      activeAttributeOpId: attributeOpId,
      attributingDeployment: true,
      deploymentAttributionError: null,
      statusRefreshError: null,
      attributionStatusRetryAvailable: false,
    },
    meta: {
      identityKey: state.identityKey,
      statusGeneration: state.statusGeneration,
      attributeOpId,
      preservedVerified: state.contractVerified,
      preservedResult: state.verificationResult,
      preservedAddress: state.contractAddressInput,
    },
  };
}

export function finishCoding01Attribute(state, attributeOpId) {
  if (state.activeAttributeOpId !== attributeOpId) {
    return state;
  }
  return {
    ...state,
    attributingDeployment: false,
    activeAttributeOpId: null,
  };
}

export function beginCoding01Reset(state) {
  const resetOpId = state.resetOpId + 1;
  return {
    state: {
      ...state,
      resetOpId,
      activeResetOpId: resetOpId,
      resettingVerification: true,
      resetError: null,
    },
    meta: {
      identityKey: state.identityKey,
      statusGeneration: state.statusGeneration,
      resetOpId,
    },
  };
}

export function finishCoding01Reset(state, resetOpId) {
  if (state.activeResetOpId !== resetOpId) {
    return state;
  }
  return {
    ...state,
    resettingVerification: false,
    activeResetOpId: null,
  };
}

function isMetaCurrent(state, meta = {}) {
  if (meta.identityKey !== state.identityKey) return false;
  if (meta.statusGeneration !== state.statusGeneration) return false;
  return true;
}

function applyHydratedFields(state, status) {
  const authoritative = readCoding01AuthoritativeStatus(status);
  const previousAddress = normalizeAddress(
    state.verificationResult?.contractAddress || state.contractAddressInput
  );
  const nextAddress = normalizeAddress(authoritative.contractAddress);
  const contractChanged =
    Boolean(previousAddress) &&
    Boolean(nextAddress) &&
    previousAddress !== nextAddress;

  let next = {
    ...state,
    labCompleted: authoritative.labCompleted,
    completionRequirementsMet: authoritative.completionRequirementsMet,
    verificationResetEligible: authoritative.verificationResetEligible,
    statusRefreshError: null,
    attributionStatusRetryAvailable: false,
  };

  if (contractChanged) {
    next = {
      ...next,
      checkpointAnswer: null,
      checkpointSubmitted: false,
      checkpointCorrect: false,
    };
  }

  const hydrated = applyCoding01Hydration(status);
  if (!hydrated) {
    if (authoritative.verified !== true && authoritative.labCompleted !== true) {
      next = {
        ...next,
        contractVerified: false,
        verificationResult: null,
        deploymentAttributed: false,
        deploymentAttributionResult: null,
      };
    }
    return next;
  }

  if (hydrated.contractVerified) {
    next = {
      ...next,
      contractAddressInput: hydrated.contractAddressInput,
      contractVerified: true,
      verificationResult: hydrated.verificationResult,
      verificationError: null,
    };
  }

  if (hydrated.deploymentAttributed) {
    next = {
      ...next,
      deploymentAttributed: true,
      deploymentAttributionResult: hydrated.deploymentAttributionResult,
      deploymentAttributionError: null,
    };
  } else if (hydrated.contractVerified) {
    next = {
      ...next,
      deploymentAttributed: false,
      deploymentAttributionResult: null,
    };
  }

  return next;
}

/**
 * Apply a status payload only when identity + generation match and the
 * response is not older than the latest begun status fetch.
 */
export function applyCoding01StatusResult(state, meta, result) {
  if (!isMetaCurrent(state, meta)) {
    return { state, applied: false, reason: "stale_identity_or_generation" };
  }
  if (meta.statusSeq !== state.statusSeq) {
    return { state, applied: false, reason: "older_status" };
  }

  if (!result || result.ok !== true) {
    return {
      state: {
        ...state,
        // Fail closed: do not leave a misleading claimable backend eligibility.
        completionRequirementsMet: false,
        statusRefreshError: result?.data?.error || "status_refresh_failed",
        attributionStatusRetryAvailable: state.deploymentAttributed === true,
      },
      applied: true,
      reason: "failed_refresh",
    };
  }

  return {
    state: applyHydratedFields(state, result.data),
    applied: true,
    reason: "ok",
  };
}

export function applyCoding01VerifySuccess(state, meta, data) {
  if (!isMetaCurrent(state, meta)) {
    return { state, applied: false };
  }
  if (meta.verifyOpId !== state.activeVerifyOpId) {
    return { state, applied: false };
  }
  const address = data?.contractAddress || state.contractAddressInput;
  return {
    state: {
      ...state,
      contractVerified: true,
      verificationResult: data,
      contractAddressInput: address,
      deploymentAttributed: false,
      deploymentAttributionResult: null,
      deploymentAttributionError: null,
      completionRequirementsMet: false,
      verificationError: null,
    },
    applied: true,
  };
}

export function applyCoding01AttributeSuccess(state, meta, data) {
  if (!isMetaCurrent(state, meta)) {
    return { state, applied: false };
  }
  if (meta.attributeOpId !== state.activeAttributeOpId) {
    return { state, applied: false };
  }
  return {
    state: {
      ...state,
      contractVerified: meta.preservedVerified,
      verificationResult: meta.preservedResult,
      contractAddressInput: meta.preservedAddress,
      deploymentAttributed: true,
      deploymentAttributionResult: data,
      deploymentAttributionError: null,
      // Backend eligibility still requires a successful status refresh.
      completionRequirementsMet: false,
      attributionStatusRetryAvailable: false,
      statusRefreshError: null,
    },
    applied: true,
  };
}

export function applyCoding01AttributeFailure(state, meta, message) {
  if (!isMetaCurrent(state, meta)) {
    return { state, applied: false };
  }
  if (meta.attributeOpId !== state.activeAttributeOpId) {
    return { state, applied: false };
  }
  return {
    state: {
      ...state,
      contractVerified: meta.preservedVerified,
      verificationResult: meta.preservedResult,
      contractAddressInput: meta.preservedAddress,
      deploymentAttributed: false,
      deploymentAttributionResult: null,
      deploymentAttributionError: message,
      completionRequirementsMet: false,
    },
    applied: true,
  };
}

/**
 * Local educational reset only — preserves authoritative verification state.
 */
export function resetCoding01LocalChecklist(state) {
  return {
    ...state,
    tasks: {
      createFile: false,
      compile: false,
      deploy: false,
    },
    checkpointAnswer: null,
    checkpointSubmitted: false,
    checkpointCorrect: false,
  };
}

/**
 * Successful backend verification reset: invalidate earlier ops and clear
 * contract-dependent UI, including the local deploy checklist item.
 */
export function applyCoding01BackendResetSuccess(state, meta, notice = null) {
  if (!isMetaCurrent(state, meta)) {
    return { state, applied: false };
  }
  if (meta.resetOpId !== state.activeResetOpId) {
    return { state, applied: false };
  }

  const cleared = buildCoding01PostResetLocalState();
  return {
    state: {
      ...state,
      statusGeneration: state.statusGeneration + 1,
      statusSeq: state.statusSeq + 1,
      verifyOpId: state.verifyOpId + 1,
      attributeOpId: state.attributeOpId + 1,
      activeVerifyOpId: null,
      activeAttributeOpId: null,
      verifying: false,
      attributingDeployment: false,
      tasks: {
        ...state.tasks,
        deploy: false,
      },
      contractAddressInput: cleared.contractAddressInput,
      contractVerified: cleared.contractVerified,
      verificationResult: cleared.verificationResult,
      verificationError: cleared.verificationError,
      deploymentAttributed: cleared.deploymentAttributed,
      deploymentAttributionResult: cleared.deploymentAttributionResult,
      deploymentAttributionError: cleared.deploymentAttributionError,
      checkpointAnswer: cleared.checkpointAnswer,
      checkpointSubmitted: cleared.checkpointSubmitted,
      checkpointCorrect: cleared.checkpointCorrect,
      completionRequirementsMet: cleared.completionRequirementsMet,
      verificationResetEligible: cleared.verificationResetEligible,
      resetConfirmOpen: false,
      resetNotice: notice,
      resetError: null,
      statusRefreshError: null,
      attributionStatusRetryAvailable: false,
    },
    applied: true,
  };
}

export function coding01ProgressFlags(state) {
  const labCompleted = state.labCompleted === true;
  const verificationStepComplete =
    labCompleted ||
    (state.contractVerified &&
      (state.deploymentAttributed || state.completionRequirementsMet === true));
  return {
    createFile: labCompleted || state.tasks.createFile === true,
    compile: labCompleted || state.tasks.compile === true,
    deploy: labCompleted || state.tasks.deploy === true,
    verification: verificationStepComplete,
    checkpoint: labCompleted || state.checkpointCorrect === true,
  };
}

export function coding01CompletionPresentation(state) {
  const labCompleted = state.labCompleted === true;
  if (labCompleted) {
    return {
      showSection: true,
      initiallyCompleted: true,
      firstTimeClaimEligible: false,
    };
  }

  const firstTimeClaimEligible =
    state.completionRequirementsMet === true &&
    state.contractVerified === true &&
    state.deploymentAttributed === true &&
    state.tasks.createFile === true &&
    state.tasks.compile === true &&
    state.tasks.deploy === true &&
    state.checkpointCorrect === true &&
    state.statusRefreshError == null;

  return {
    showSection: firstTimeClaimEligible,
    initiallyCompleted: false,
    firstTimeClaimEligible,
  };
}
