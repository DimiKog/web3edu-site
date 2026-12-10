import { getWeb3eduBackendUrl } from "../lib/web3eduBackend.js";
import { normalizeEvmAddress } from "./evmAddress.js";
import { warnIfIdentityNotInitialized } from "./identityReadiness.js";
import {
  IDENTITY_INPUT_SOCIAL_AA,
  IDENTITY_INPUT_SOCIAL_RELATIONSHIP,
  getEducationalIdentityInput,
  getEffectiveLabsWalletIdentity,
} from "./educationalIdentityInput.js";

export {
  getEducationalIdentityInput,
  getEffectiveLabsWalletIdentity,
} from "./educationalIdentityInput.js";

const LAB_START_SESSION_PREFIX = "web3edu:labsStart:v1:";
/** @type {Map<string, Promise<Response>>} */
const inFlightLabStarts = new Map();

function educationalIdentityFields(args = {}) {
  return {
    smartAccount: args.smartAccount,
    address: args.address,
    owner: args.owner,
    isOidcAuthenticated: args.isOidcAuthenticated,
    socialIdentity: args.socialIdentity,
    socialIdentityLoading: args.socialIdentityLoading,
    oidcAuthLoading: args.oidcAuthLoading,
    walletEntryLinkedAlias: args.walletEntryLinkedAlias,
    walletEntryResolvePending: args.walletEntryResolvePending,
  };
}

/** Same Bearer pattern as socialIdentity.js / identityLink.js — not a second auth system. */
export function buildLabWriteAuthHeaders(idToken) {
  if (!idToken || typeof idToken !== "string" || !idToken.trim()) {
    return null;
  }
  return {
    Authorization: `Bearer ${idToken.trim()}`,
    "Content-Type": "application/json",
  };
}

function normalizeIdToken(idToken) {
  return typeof idToken === "string" && idToken.trim() ? idToken.trim() : null;
}

function labStartSessionStorageKey(labId, identityInput) {
  const id = normalizeEvmAddress(identityInput);
  const lid = String(labId ?? "").trim();
  if (!id || !lid) return null;
  return `${LAB_START_SESSION_PREFIX}${lid}:${id}`;
}

/**
 * READ path only — first argument to {@link buildLabsStatusUrl}.
 *
 * Pass the same identity fields as educational writes. The address is an
 * identity *input* for backend canonicalization, not a locally computed
 * progressAddress.
 */
export function getLabsStatusReadIdentity(args = {}) {
  if (Object.prototype.hasOwnProperty.call(args, "identityAddress")) {
    return { identityAddress: normalizeEvmAddress(args.identityAddress) };
  }
  const { identityInput } = getEducationalIdentityInput(args);
  return { identityAddress: identityInput };
}

/**
 * POST /labs/start — Keycloak Bearer required; identity input as `wallet` +
 * optional EOA `owner` (compatibility only; backend ignores for destination).
 *
 * Returns HTTP 204 Response when identity or idToken is not ready (caller should
 * defer / retry). Session dedupe keys on the identity input.
 */
export async function postLabsStart({
  apiBase,
  smartAccount,
  address,
  owner,
  labId,
  isOidcAuthenticated,
  socialIdentity,
  socialIdentityLoading,
  oidcAuthLoading,
  walletEntryLinkedAlias,
  walletEntryResolvePending,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    // Do not fire an unauthenticated write that will 401.
    return new Response(null, { status: 204 });
  }

  const input = getEducationalIdentityInput(
    educationalIdentityFields({
      smartAccount,
      address,
      owner,
      isOidcAuthenticated,
      socialIdentity,
      socialIdentityLoading,
      oidcAuthLoading,
      walletEntryLinkedAlias,
      walletEntryResolvePending,
    })
  );

  if (input.deferred) {
    return new Response(null, { status: 204 });
  }

  const storageKey = labStartSessionStorageKey(labId, input.identityInput);
  if (!storageKey) {
    warnIfIdentityNotInitialized("postLabsStart", {
      smartAccount: input.identityInput,
      owner: input.owner,
    });
    return new Response(
      JSON.stringify({ error: "identity input and labId are required for /labs/start" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  if (typeof sessionStorage !== "undefined") {
    try {
      if (sessionStorage.getItem(storageKey) === "1") {
        return new Response(null, { status: 200 });
      }
    } catch {
      /* private mode / blocked storage */
    }
  }

  const existing = inFlightLabStarts.get(storageKey);
  if (existing) return existing;

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const startedAt = new Date().toISOString();
  const ownerPayload = input.owner;
  const headers = buildLabWriteAuthHeaders(token);

  const promise = (async () => {
    try {
      const body = {
        wallet: input.identityInput,
        labId,
        startedAt,
      };
      if (ownerPayload) {
        body.owner = ownerPayload;
      }
      const res = await fetch(`${base}/labs/start`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (import.meta.env.DEV && data?.identityKey != null) {
        // eslint-disable-next-line no-console -- backend integration diagnostic
        console.log("LAB IDENTITY KEY", data.identityKey);
      }
      if (res.ok && typeof sessionStorage !== "undefined") {
        try {
          sessionStorage.setItem(storageKey, "1");
        } catch {
          /* ignore */
        }
      }
      return res;
    } finally {
      inFlightLabStarts.delete(storageKey);
    }
  })();

  inFlightLabStarts.set(storageKey, promise);
  return promise;
}

/**
 * POST /projects/complete-answer — Keycloak Bearer required.
 * wallet remains for staged compatibility; backend derives destination from token.
 * Does not require an external wallet connection.
 *
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postProjectsCompleteAnswer({
  apiBase,
  projectId,
  answer,
  wallet,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }
  const pid = String(projectId ?? "").trim();
  const ans = answer == null ? "" : String(answer);
  if (!pid || !ans.trim()) {
    return {
      ok: false,
      status: 400,
      data: { error: "missing_fields" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { projectId: pid, answer: ans };
  const walletPayload = normalizeEvmAddress(wallet);
  if (walletPayload) body.wallet = walletPayload;

  try {
    const res = await fetch(`${base}/projects/complete-answer`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /projects/poe/status — optional Bearer for authenticated Web3Edu reconciliation.
 * Without idToken the call is read-only (stored completion only).
 *
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchProjectsPoeStatus({
  apiBase,
  address,
  idToken,
  signal,
} = {}) {
  const addr = normalizeEvmAddress(address);
  if (!addr) {
    return {
      ok: false,
      status: 400,
      data: { error: "missing_address" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const params = new URLSearchParams({ address: addr });
  const headers = buildLabWriteAuthHeaders(idToken) ?? { "Content-Type": "application/json" };

  try {
    const res = await fetch(`${base}/projects/poe/status?${params.toString()}`, {
      method: "GET",
      headers,
      signal,
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok !== false,
      status: res.status,
      data,
    };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw err;
    }
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/complete — Keycloak Bearer required.
 * wallet/owner remain for staged compatibility; backend derives destination from token.
 *
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postLabsComplete({
  apiBase,
  labId,
  wallet,
  owner,
  message,
  signature,
  completedAt,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }
  const lid = String(labId ?? "").trim();
  if (!lid) {
    return {
      ok: false,
      status: 400,
      data: { error: "missing_lab" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { labId: lid };
  const walletPayload = normalizeEvmAddress(wallet);
  if (walletPayload) body.wallet = walletPayload;
  const ownerPayload = normalizeEvmAddress(owner);
  if (ownerPayload) body.owner = ownerPayload;
  if (message != null) body.message = message;
  if (signature != null) body.signature = signature;
  if (completedAt != null) body.completedAt = completedAt;

  try {
    const res = await fetch(`${base}/labs/complete`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (import.meta.env.DEV && data?.identityKey != null) {
      // eslint-disable-next-line no-console -- backend integration diagnostic
      console.log("LAB IDENTITY KEY", data.identityKey);
    }
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /labs/coding01/status — Keycloak Bearer required; read-only self status.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchCoding01Status({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/labs/coding01/status`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/coding01/verify-contract — Keycloak Bearer required.
 * contractAddress is required; wallet/owner are not sent (backend derives learner from token).
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding01VerifyContract({
  apiBase,
  contractAddress,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }
  const addr = normalizeEvmAddress(contractAddress);

  if (!addr) {
    return {
      ok: false,
      status: 400,
      data: {
        error: "contractAddress is required for /labs/coding01/verify-contract",
      },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const payload = {
    contractAddress: addr,
  };

  try {
    const res = await fetch(`${base}/labs/coding01/verify-contract`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (import.meta.env.DEV && data?.identityKey != null) {
      // eslint-disable-next-line no-console -- backend integration diagnostic
      console.log("CODING01 VERIFY IDENTITY KEY", data.identityKey);
    }
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/coding01/attribute-deployment — Keycloak Bearer required.
 * No authority fields in body; backend uses stored canonical Coding01 contract.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding01AttributeDeployment({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/labs/coding01/attribute-deployment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/coding01/reset-verification — Keycloak Bearer required.
 * expectedContractAddress is a stale-request consistency check only.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding01ResetVerification({
  apiBase,
  expectedContractAddress,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }
  const expected = normalizeEvmAddress(expectedContractAddress);
  if (!expected) {
    return {
      ok: false,
      status: 400,
      data: {
        error: "invalid_expected_contract",
        message:
          "expectedContractAddress is required and must be a valid 40-character hex address (0x...).",
      },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const payload = {
    expectedContractAddress: expected,
  };

  try {
    const res = await fetch(`${base}/labs/coding01/reset-verification`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * SEC-CODING02-01 — prepare Coding02 write auth + compatibility body.
 *
 * Payload contract (compatible with production da9f7e4 and corrected 4236584):
 * - Authorization: Bearer <Keycloak idToken> (mandatory; no network without it)
 * - wallet: established canonical learner address only (social AA, or social
 *   owner / linked wallet when AA is not yet usable)
 * - owner: intentionally omitted — getEffectiveLabsWalletIdentity may attach an
 *   unrelated connected EOA, which the corrected backend rejects as a
 *   non-canonical assertion. Production da9f7e4 parses owner but does not use it.
 * - txHash: required for first-time v2 verify (evidence only; never authorization)
 * - sessionId: required for first-time v2 verify / restart when current session is v2
 *
 * Destination authority on the corrected backend is the Keycloak subject.
 * ``wallet`` remains for da9f7e4 destination resolution and as an optional
 * alias assertion on 4236584.
 *
 * @returns {{ token: string, base: string, payload: object } | { error: object }}
 */
export function prepareCoding02WriteRequest({
  apiBase,
  idToken,
  txHash,
  sessionId,
  ...identityArgs
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      error: {
        ok: false,
        status: 0,
        data: { error: "missing_bearer_token" },
      },
    };
  }

  const input = getEducationalIdentityInput(educationalIdentityFields(identityArgs));
  if (input.deferred) {
    return {
      error: {
        ok: false,
        status: 0,
        data: { error: "identity_not_ready" },
      },
    };
  }

  const wallet = normalizeEvmAddress(input.identityInput);
  const establishedCanonical =
    input.source === IDENTITY_INPUT_SOCIAL_AA ||
    input.source === IDENTITY_INPUT_SOCIAL_RELATIONSHIP;

  if (!wallet || !establishedCanonical) {
    return {
      error: {
        ok: false,
        status: 400,
        data: {
          error: wallet
            ? "canonical_identity_required"
            : "wallet is required for Coding02 write",
        },
      },
    };
  }

  const payload = { wallet };
  const normalizedTxHash = String(txHash ?? "").trim();
  if (normalizedTxHash) {
    payload.txHash = normalizedTxHash;
  }
  const normalizedSessionId = String(sessionId ?? "").trim();
  if (normalizedSessionId) {
    payload.sessionId = normalizedSessionId;
  }

  return {
    token,
    base: String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, ""),
    payload,
  };
}

/**
 * POST /labs/coding02/start-interaction — Keycloak Bearer required.
 * Loads the learner's verified Counter from Coding Lab 01.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding02StartInteraction({
  apiBase,
  smartAccount,
  address,
  owner,
  isOidcAuthenticated,
  socialIdentity,
  socialIdentityLoading,
  oidcAuthLoading,
  walletEntryLinkedAlias,
  walletEntryResolvePending,
  idToken,
} = {}) {
  const prepared = prepareCoding02WriteRequest({
    apiBase,
    idToken,
    smartAccount,
    address,
    owner,
    isOidcAuthenticated,
    socialIdentity,
    socialIdentityLoading,
    oidcAuthLoading,
    walletEntryLinkedAlias,
    walletEntryResolvePending,
  });
  if (prepared.error) {
    return prepared.error;
  }

  try {
    const res = await fetch(`${prepared.base}/labs/coding02/start-interaction`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(prepared.token),
      body: JSON.stringify(prepared.payload),
    });
    const data = await res.json().catch(() => ({}));
    if (import.meta.env?.DEV && data?.identityKey != null) {
      // eslint-disable-next-line no-console -- backend integration diagnostic
      console.log("CODING02 START IDENTITY KEY", data.identityKey);
    }
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/coding02/verify-increment — Keycloak Bearer required.
 * Checks that increment() changed on-chain state.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding02VerifyIncrement({
  apiBase,
  smartAccount,
  address,
  owner,
  isOidcAuthenticated,
  socialIdentity,
  socialIdentityLoading,
  oidcAuthLoading,
  walletEntryLinkedAlias,
  walletEntryResolvePending,
  idToken,
  txHash,
  sessionId,
} = {}) {
  const prepared = prepareCoding02WriteRequest({
    apiBase,
    idToken,
    txHash,
    sessionId,
    smartAccount,
    address,
    owner,
    isOidcAuthenticated,
    socialIdentity,
    socialIdentityLoading,
    oidcAuthLoading,
    walletEntryLinkedAlias,
    walletEntryResolvePending,
  });
  if (prepared.error) {
    return prepared.error;
  }

  try {
    const res = await fetch(`${prepared.base}/labs/coding02/verify-increment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(prepared.token),
      body: JSON.stringify(prepared.payload),
    });
    const data = await res.json().catch(() => ({}));
    if (import.meta.env?.DEV && data?.identityKey != null) {
      // eslint-disable-next-line no-console -- backend integration diagnostic
      console.log("CODING02 VERIFY IDENTITY KEY", data.identityKey);
    }
    // Auth / identity / evidence failures must never look like successful verification.
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
      };
    }
    return {
      ok:
        data?.ok === true &&
        data?.stateChangeVerified === true &&
        Number(data?.evidenceVersion) === 2,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /labs/coding02/restart-interaction — Keycloak Bearer required (SEC-CODING02-02 OD-1).
 * Explicit archive + new v2 baseline. Never used as a silent side effect of start.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postCoding02RestartInteraction({
  apiBase,
  smartAccount,
  address,
  owner,
  isOidcAuthenticated,
  socialIdentity,
  socialIdentityLoading,
  oidcAuthLoading,
  walletEntryLinkedAlias,
  walletEntryResolvePending,
  idToken,
  sessionId,
} = {}) {
  const prepared = prepareCoding02WriteRequest({
    apiBase,
    idToken,
    sessionId,
    smartAccount,
    address,
    owner,
    isOidcAuthenticated,
    socialIdentity,
    socialIdentityLoading,
    oidcAuthLoading,
    walletEntryLinkedAlias,
    walletEntryResolvePending,
  });
  if (prepared.error) {
    return prepared.error;
  }

  try {
    const res = await fetch(`${prepared.base}/labs/coding02/restart-interaction`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(prepared.token),
      body: JSON.stringify(prepared.payload),
    });
    const data = await res.json().catch(() => ({}));
    if (import.meta.env?.DEV && data?.identityKey != null) {
      // eslint-disable-next-line no-console -- backend integration diagnostic
      console.log("CODING02 RESTART IDENTITY KEY", data.identityKey);
    }
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm08/contract-inspection — deployment inspection challenge.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchLm08ContractInspectionChallenge({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/learning-modules/lm08/contract-inspection`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm08/contract-inspection — submit inspection answers only.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postLm08ContractInspectionAnswers({
  apiBase,
  idToken,
  answers,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/learning-modules/lm08/contract-inspection`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify({ answers }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm08/source-verification — Keycloak Bearer required.
 * No authority fields in body; backend uses canonical Coding01 contract + Blockscout.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postLm08SourceVerification({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/learning-modules/lm08/source-verification`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/progression — canonical Curriculum v2 learner progression.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchLearningModulesProgression({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/learning-modules/progression`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm01/assessment — challenge skeleton (no answer key).
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchLm01AssessmentChallenge({
  apiBase,
  idToken,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");

  try {
    const res = await fetch(`${base}/learning-modules/lm01/assessment`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm01/assessment — submit answer ids only.
 * Never send score/passed/xp/wallet as authority.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postLm01AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm01/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    // Failed attempts return HTTP 200 with ok:false — surface that as !ok.
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm08/assessment — challenge skeleton (no answer key).
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function fetchLm08AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm08/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm08/assessment — submit answer ids only.
 * Never send score/passed/xp/wallet as authority.
 * Optional lang localizes conceptual feedback only.
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
export async function postLm08AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm08/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm02/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm02AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm02/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm02/assessment — submit answer ids only.
 * Never send score/passed/xp/wallet as authority.
 */
export async function postLm02AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm02/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm03/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm03AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm03/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm03/assessment — submit answer ids only.
 * Never send score/passed/xp/wallet as authority.
 */
export async function postLm03AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm03/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm04/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm04AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm04/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm04/assessment — submit answer ids only.
 * Client must not send grading authority fields.
 */
export async function postLm04AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm04/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm05/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm05AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm05/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm05/assessment — submit answer ids only.
 * Client must not send grading authority fields.
 */
export async function postLm05AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm05/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm06/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm06AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm06/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm06/assessment — submit answer ids only.
 * Client must not send grading authority fields.
 */
export async function postLm06AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm06/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm07/assessment — challenge skeleton (no answer key).
 */
export async function fetchLm07AssessmentChallenge({
  apiBase,
  idToken,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const locale = lang === "gr" ? "gr" : "en";
  const url = `${base}/learning-modules/lm07/assessment?lang=${encodeURIComponent(locale)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm07/assessment — submit answer ids only.
 * Client must not send grading authority fields.
 */
export async function postLm07AssessmentAnswers({
  apiBase,
  idToken,
  answers,
  lang,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!answers || typeof answers !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "answers object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  const body = { answers };
  if (lang === "gr" || lang === "en") {
    body.lang = lang;
  }

  try {
    const res = await fetch(`${base}/learning-modules/lm07/assessment`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm07/execution-trace — scenario fixtures + completion.
 */
export async function fetchLm07ExecutionTrace({ apiBase, idToken } = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/learning-modules/lm07/execution-trace`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm07/execution-trace — scenarios answers only.
 * Zero XP; server-authoritative validation.
 */
export async function postLm07ExecutionTrace({
  apiBase,
  idToken,
  scenarios,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  if (!scenarios || typeof scenarios !== "object") {
    return {
      ok: false,
      status: 400,
      data: { error: "scenarios object is required" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/learning-modules/lm07/execution-trace`, {
      method: "POST",
      headers: buildLabWriteAuthHeaders(token),
      body: JSON.stringify({ scenarios }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true,
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * GET /learning-modules/lm05/educational-ledger — shared educational state + PENDING pool.
 */
export async function fetchLm05EducationalLedger({ apiBase, idToken } = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/learning-modules/lm05/educational-ledger`, {
      method: "GET",
      headers: buildLabWriteAuthHeaders(token),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && Array.isArray(data?.participants) && Array.isArray(data?.assets),
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm05/educational-ledger/transactions
 * Body: assetId + toParticipantId only.
 */
export async function postLm05EducationalLedgerTransfer({
  apiBase,
  idToken,
  assetId,
  toParticipantId,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  try {
    const res = await fetch(
      `${base}/learning-modules/lm05/educational-ledger/transactions`,
      {
        method: "POST",
        headers: buildLabWriteAuthHeaders(token),
        body: JSON.stringify({
          assetId,
          toParticipantId,
        }),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true && Boolean(data?.transaction),
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}

/**
 * POST /learning-modules/lm06/consensus-activity
 * Body: candidateTransactionId only. Zero XP; does not mutate Educational Ledger.
 */
export async function postLm06ConsensusActivity({
  apiBase,
  idToken,
  candidateTransactionId,
} = {}) {
  const token = normalizeIdToken(idToken);
  if (!token) {
    return {
      ok: false,
      status: 0,
      data: { error: "missing_bearer_token" },
    };
  }

  const candidateId = String(candidateTransactionId || "").trim();
  if (!candidateId) {
    return {
      ok: false,
      status: 400,
      data: { error: "missing_candidate_transaction_id" },
    };
  }

  const base = String(apiBase ?? getWeb3eduBackendUrl()).replace(/\/$/, "");
  try {
    const res = await fetch(
      `${base}/learning-modules/lm06/consensus-activity`,
      {
        method: "POST",
        headers: buildLabWriteAuthHeaders(token),
        body: JSON.stringify({
          candidateTransactionId: candidateId,
        }),
      }
    );
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && data?.ok === true && Boolean(data?.consensusActivity),
      status: res.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err?.message || "Network error" },
    };
  }
}
