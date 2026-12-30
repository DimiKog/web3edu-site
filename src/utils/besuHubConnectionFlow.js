export const NATIVE_CONNECTION_STATES = Object.freeze({
  loading: "loading",
  unauthenticated: "unauthenticated",
  expired: "expired",
  ineligible: "ineligible",
  unresolved: "unresolved",
  conflict: "conflict",
  none: "none",
  active: "active",
  revoked: "revoked",
  error: "error",
});

const UNRESOLVED_REASONS = new Set([
  "identity_unresolved",
  "identity_not_ready",
]);

const CONFLICT_REASONS = new Set([
  "identity_ambiguous",
  "identity_changed",
]);

const EXPIRED_REASONS = new Set([
  "invalid_token",
  "expired_token",
  "missing_bearer_token",
]);

export function classifyNativeConnectionError(error) {
  const status = Number(error?.status) || 0;
  const reason = String(error?.reasonCode || error?.message || "");
  if (status === 401 || EXPIRED_REASONS.has(reason)) {
    return NATIVE_CONNECTION_STATES.expired;
  }
  if (UNRESOLVED_REASONS.has(reason)) {
    return NATIVE_CONNECTION_STATES.unresolved;
  }
  if (status === 403) {
    return NATIVE_CONNECTION_STATES.ineligible;
  }
  if (CONFLICT_REASONS.has(reason) || status === 409) {
    return NATIVE_CONNECTION_STATES.conflict;
  }
  return NATIVE_CONNECTION_STATES.error;
}

export function statusFromServerPayload(payload) {
  const state = payload?.connectionState;
  if (state === "active") return NATIVE_CONNECTION_STATES.active;
  if (state === "revoked") return NATIVE_CONNECTION_STATES.revoked;
  if (state === "none") return NATIVE_CONNECTION_STATES.none;
  return NATIVE_CONNECTION_STATES.error;
}

export function canApprove(uiState) {
  return uiState === NATIVE_CONNECTION_STATES.none || uiState === NATIVE_CONNECTION_STATES.revoked;
}

export function canDisconnect(uiState) {
  return (
    uiState === NATIVE_CONNECTION_STATES.active ||
    uiState === NATIVE_CONNECTION_STATES.unresolved
  );
}

export function isPendingAction(pendingAction) {
  return pendingAction === "approve" || pendingAction === "disconnect";
}

export function isServerConfirmedRevocation(payload) {
  return (
    payload?.ok === true &&
    payload?.connected === false &&
    payload?.connectionState === "revoked"
  );
}

export function shouldShowUnresolvedRevocationConfirmation({
  revokePayload,
  statusError,
} = {}) {
  return (
    isServerConfirmedRevocation(revokePayload) &&
    classifyNativeConnectionError(statusError) === NATIVE_CONNECTION_STATES.unresolved
  );
}
