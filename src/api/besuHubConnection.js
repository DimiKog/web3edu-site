/**
 * Native Web3Edu Besu Hub connection API.
 * Uses the existing Web3Edu Account ID token. Never sends integration secrets
 * or caller-supplied identity selectors.
 */

import { getWeb3eduBackendUrl } from "../lib/web3eduBackend.js";

const NATIVE_STATUS_PATH = "/web3edu/integration/connection/native-status";
const GRANT_PATH = "/web3edu/integration/connection/grant";
const REVOKE_PATH = "/web3edu/integration/connection/revoke";

function buildAuthHeaders(idToken) {
  if (!idToken || typeof idToken !== "string") {
    const err = new Error("ID token is required");
    err.reasonCode = "missing_bearer_token";
    err.status = 401;
    throw err;
  }
  return {
    Authorization: `Bearer ${idToken}`,
    Accept: "application/json",
  };
}

function throwApiError(res, payload) {
  const code =
    payload?.error ||
    payload?.reasonCode ||
    payload?.message ||
    `Request failed (HTTP ${res.status})`;
  const err = new Error(String(code));
  err.status = res.status;
  err.payload = payload && typeof payload === "object" ? payload : {};
  err.reasonCode = payload?.error || payload?.reasonCode || null;
  throw err;
}

async function fetchNativeJson(path, { method = "GET", idToken, signal } = {}) {
  const base = getWeb3eduBackendUrl();
  const res = await fetch(`${base}${path}`, {
    method,
    headers: buildAuthHeaders(idToken),
    signal,
    cache: "no-store",
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throwApiError(res, payload);
  }
  return payload;
}

export function sanitizeNativeConnectionPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const connectionState = payload.connectionState;
  if (connectionState !== "none" && connectionState !== "active" && connectionState !== "revoked") {
    return null;
  }
  return {
    ok: payload.ok === true,
    connected: payload.connected === true,
    connectionState,
    permission: typeof payload.permission === "string" ? payload.permission : null,
  };
}

export async function getNativeBesuHubConnectionStatus(idToken, { signal } = {}) {
  const payload = await fetchNativeJson(NATIVE_STATUS_PATH, { idToken, signal });
  const sanitized = sanitizeNativeConnectionPayload(payload);
  if (!sanitized) {
    const err = new Error("invalid_connection_status");
    err.reasonCode = "invalid_connection_status";
    throw err;
  }
  return sanitized;
}

export async function grantBesuHubConnection(idToken, { signal } = {}) {
  return await fetchNativeJson(GRANT_PATH, { method: "POST", idToken, signal });
}

export async function revokeBesuHubConnection(idToken, { signal } = {}) {
  return await fetchNativeJson(REVOKE_PATH, { method: "POST", idToken, signal });
}
