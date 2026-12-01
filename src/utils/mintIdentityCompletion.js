/**
 * Post-mint verification + identity persistence for MintIdentity.
 *
 * Distinguishes on-chain UserOp confirmation from canonical identity verification.
 * Never synthesizes alreadyMinted — persistence requires authoritative resolve.
 * Mutations are gated by the same freshness primitive as Join / IdentityAaRestore.
 */

import { ethers } from "ethers";
import { resolveIdentity as defaultResolveIdentity } from "../api/aa.js";
import { normalizeEvmAddress } from "./evmAddress.js";
import { resolveIndicatesMintedIdentity } from "./aaResolvePayload.js";
import { shouldApplyWalletConnectIdentityMutation } from "./walletConnectIdentityFreshness.js";
import {
  commitVerifiedWalletIdentitySnapshot,
  identitySnapshotMatchesCommit,
} from "./verifiedWalletIdentityCommit.js";
import { loadIdentityState } from "./aaIdentity.js";

/**
 * Smart-account identity aliases in /aa/identity/resolve(‑v2) payloads.
 * Excludes `tokenHolder` — for v1 that field is the owner EOA, not the AA.
 */
const SMART_ACCOUNT_ALIAS_KEYS = [
  "smartAccount",
  "smartAccountAddress",
  "identityAddress",
  "account",
];

/**
 * @param {{ signal?: AbortSignal, isOperationFresh?: () => boolean }} opts
 * @returns {'ok' | 'stale' | 'aborted'}
 */
export function evaluateMintFreshness({ signal, isOperationFresh } = {}) {
  if (signal?.aborted) return "aborted";
  if (typeof isOperationFresh === "function" && !isOperationFresh()) return "stale";
  return "ok";
}

/**
 * Build the Join/Restore-compatible freshness predicate for a mint operation.
 *
 * @param {{
 *   operationId: number,
 *   getCurrentOperationId: () => number,
 *   requestOwner: string,
 *   getLiveOwner: () => string|null|undefined,
 *   requestOidcAuthenticated?: boolean,
 *   getLiveOidcAuthenticated?: () => boolean,
 *   getLiveHasActiveSocialAa?: () => boolean,
 *   requireLiveOwner?: boolean,
 * }} args
 * @returns {() => boolean}
 */
export function createMintOperationFreshnessPredicate({
  operationId,
  getCurrentOperationId,
  requestOwner,
  getLiveOwner,
  requestOidcAuthenticated = false,
  getLiveOidcAuthenticated = () => false,
  getLiveHasActiveSocialAa = () => false,
  requireLiveOwner = true,
} = {}) {
  return () =>
    shouldApplyWalletConnectIdentityMutation({
      operationId,
      currentOperationId: getCurrentOperationId(),
      requestOwner,
      liveOwner: getLiveOwner?.() ?? null,
      requestOidcAuthenticated,
      liveOidcAuthenticated: Boolean(getLiveOidcAuthenticated?.()),
      liveHasActiveSocialAa: Boolean(getLiveHasActiveSocialAa?.()),
      requireLiveOwner,
    });
}

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function checksumOwner(addr) {
  if (!addr || typeof addr !== "string") return addr ?? null;
  try {
    return ethers.getAddress(addr);
  } catch {
    return addr;
  }
}

/**
 * Retry resolve until minted confirmation, respecting abort/freshness.
 * Does not invent a successful minted payload.
 *
 * @returns {Promise<{
 *   status: 'verified' | 'unverified' | 'stale' | 'aborted',
 *   resolved: object|null,
 *   attempts: number,
 * }>}
 */
export async function resolveIdentityAfterMintWithRetry({
  anchor,
  owner,
  resolveIdentity = defaultResolveIdentity,
  signal,
  isOperationFresh,
  maxAttempts = 6,
  delayMs = 1000,
  sleep = defaultSleep,
} = {}) {
  const anchorNorm = normalizeEvmAddress(anchor);
  if (!anchorNorm) {
    return { status: "unverified", resolved: null, attempts: 0 };
  }

  let resolved = null;
  let attempts = 0;

  while (attempts < maxAttempts) {
    {
      const gate = evaluateMintFreshness({ signal, isOperationFresh });
      if (gate !== "ok") return { status: gate, resolved, attempts };
    }

    try {
      resolved = await resolveIdentity({
        address: anchorNorm,
        owner,
        includeOwnerWithAddress: true,
        signal,
      });

      if (resolveIndicatesMintedIdentity(resolved)) {
        const gate = evaluateMintFreshness({ signal, isOperationFresh });
        if (gate !== "ok") return { status: gate, resolved, attempts: attempts + 1 };
        return { status: "verified", resolved, attempts: attempts + 1 };
      }
    } catch (e) {
      if (e?.name === "AbortError" || signal?.aborted) {
        return { status: "aborted", resolved, attempts };
      }
      /* indexing or transient API error — retry */
    }

    attempts += 1;
    if (attempts >= maxAttempts) break;

    await sleep(delayMs);
    {
      const gate = evaluateMintFreshness({ signal, isOperationFresh });
      if (gate !== "ok") return { status: gate, resolved, attempts };
    }
  }

  return { status: "unverified", resolved, attempts };
}

/**
 * Collect normalized smart-account aliases from a resolve payload.
 * Present-but-invalid values are recorded as null so callers can reject them.
 *
 * @returns {{ present: boolean, values: Array<string|null>, agreed: string|null, conflict: boolean, invalid: boolean }}
 */
export function collectResolvedSmartAccountAliases(resolved) {
  if (!resolved || typeof resolved !== "object") {
    return {
      present: false,
      values: [],
      agreed: null,
      conflict: false,
      invalid: false,
    };
  }

  const values = [];
  for (const key of SMART_ACCOUNT_ALIAS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(resolved, key)) continue;
    const raw = resolved[key];
    if (raw == null || raw === "") continue;
    values.push(normalizeEvmAddress(typeof raw === "string" ? raw : String(raw)));
  }

  if (values.length === 0) {
    return {
      present: false,
      values,
      agreed: null,
      conflict: false,
      invalid: false,
    };
  }

  const invalid = values.some((v) => !v);
  const unique = new Set(values.filter(Boolean));
  const conflict = unique.size > 1 || (invalid && unique.size >= 1);
  const agreed = !invalid && unique.size === 1 ? [...unique][0] : null;

  return {
    present: true,
    values,
    agreed,
    conflict,
    invalid,
  };
}

/**
 * Bind resolve smart-account evidence to the expected mint anchor.
 *
 * Backend contract (/aa/identity/resolve-v2 address path): returned smartAccount
 * is always the requested address. Owner-based /resolve always returns factory
 * counterfactual smartAccount. Neither path omits smartAccount or legitimately
 * returns a different account for an address-bound mint check.
 *
 * @returns {{
 *   ok: boolean,
 *   smartAccount: string|null,
 *   reason:
 *     | 'bound'
 *     | 'missing_expected_anchor'
 *     | 'missing_smart_account'
 *     | 'invalid_smart_account'
 *     | 'alias_conflict'
 *     | 'anchor_mismatch',
 * }}
 */
export function bindResolvedSmartAccountToMintAnchor(resolved, expectedAnchor) {
  const expected = normalizeEvmAddress(expectedAnchor);
  if (!expected) {
    return {
      ok: false,
      smartAccount: null,
      reason: "missing_expected_anchor",
    };
  }

  const aliases = collectResolvedSmartAccountAliases(resolved);
  if (!aliases.present) {
    return {
      ok: false,
      smartAccount: null,
      reason: "missing_smart_account",
    };
  }
  if (aliases.invalid && !aliases.agreed) {
    return {
      ok: false,
      smartAccount: null,
      reason: "invalid_smart_account",
    };
  }
  if (aliases.conflict || !aliases.agreed) {
    return {
      ok: false,
      smartAccount: null,
      reason: "alias_conflict",
    };
  }
  if (aliases.agreed !== expected) {
    return {
      ok: false,
      smartAccount: aliases.agreed,
      reason: "anchor_mismatch",
    };
  }

  return {
    ok: true,
    smartAccount: aliases.agreed,
    reason: "bound",
  };
}

/**
 * Build a persistable minted identity patch only from verified resolve data.
 * Requires response smart-account evidence bound to the mint anchor — never
 * silently substitutes the expected anchor for missing/invalid response fields.
 *
 * @param {{
 *   owner?: string|null,
 *   buildOwner?: string|null,
 *   signerType?: string,
 *   resolved?: object|null,
 *   expectedAnchor?: string|null,
 *   anchorFallback?: string|null,
 * }} [args] `anchorFallback` is accepted as a deprecated alias of `expectedAnchor`
 *   (comparison target only — not a storage substitute).
 * @returns {object|null}
 */
export function buildVerifiedMintIdentityPatch({
  owner,
  buildOwner = null,
  signerType = "eoa",
  resolved,
  expectedAnchor = null,
  anchorFallback = null,
} = {}) {
  if (!resolveIndicatesMintedIdentity(resolved)) return null;

  const binding = bindResolvedSmartAccountToMintAnchor(
    resolved,
    expectedAnchor ?? anchorFallback
  );
  if (!binding.ok) return null;

  const ownerRaw = buildOwner ?? owner;
  return {
    owner: checksumOwner(ownerRaw),
    smartAccount: binding.smartAccount,
    hasIdentity: true,
    version: resolved?.version ?? "aa",
    tokenId: resolved?.tokenId ?? resolved?.token_id ?? null,
    alreadyMinted: true,
    signerType,
  };
}

/**
 * Verify post-mint identity and persist only while the mint operation is fresh.
 *
 * @returns {Promise<{
 *   status: 'persisted' | 'unverified' | 'stale' | 'aborted' | 'invalid_anchor',
 *   resolved: object|null,
 *   patch: object|null,
 *   attempts?: number,
 * }>}
 */
export async function persistVerifiedMintIdentity({
  anchor,
  owner,
  buildOwner = null,
  signerType = "eoa",
  commitVerifiedWalletIdentity,
  resolveIdentity = defaultResolveIdentity,
  signal,
  isOperationFresh,
  maxAttempts = 6,
  delayMs = 1000,
  sleep = defaultSleep,
} = {}) {
  const anchorNorm = normalizeEvmAddress(anchor);
  if (!anchorNorm) {
    return { status: "invalid_anchor", resolved: null, patch: null };
  }

  {
    const gate = evaluateMintFreshness({ signal, isOperationFresh });
    if (gate !== "ok") return { status: gate, resolved: null, patch: null };
  }

  const verification = await resolveIdentityAfterMintWithRetry({
    anchor: anchorNorm,
    owner,
    resolveIdentity,
    signal,
    isOperationFresh,
    maxAttempts,
    delayMs,
    sleep,
  });

  if (verification.status !== "verified") {
    return {
      status: verification.status,
      resolved: verification.resolved,
      patch: null,
      attempts: verification.attempts,
    };
  }

  const patch = buildVerifiedMintIdentityPatch({
    owner,
    buildOwner,
    signerType,
    resolved: verification.resolved,
    expectedAnchor: anchorNorm,
  });

  if (!patch) {
    return {
      status: "unverified",
      resolved: verification.resolved,
      patch: null,
      attempts: verification.attempts,
    };
  }

  {
    const gate = evaluateMintFreshness({ signal, isOperationFresh });
    if (gate !== "ok") {
      return {
        status: gate,
        resolved: verification.resolved,
        patch: null,
        attempts: verification.attempts,
      };
    }
  }

  if (typeof commitVerifiedWalletIdentity !== "function") {
    return {
      status: "unverified",
      resolved: verification.resolved,
      patch: null,
      attempts: verification.attempts,
      persistenceCommitted: false,
    };
  }

  /**
   * Explicit commit path — never acknowledge via setIdentity + opportunistic
   * localStorage peek (React scheduling / old AA snapshots caused false results).
   */
  const persistence = commitVerifiedWalletIdentity(patch, {
    signal,
    isOperationFresh,
  });

  if (
    persistence?.acknowledgement === "stale" ||
    persistence?.acknowledgement === "aborted" ||
    persistence?.acknowledgement === "social_canonical"
  ) {
    return {
      status:
        persistence.acknowledgement === "social_canonical"
          ? "stale"
          : persistence.acknowledgement,
      resolved: verification.resolved,
      patch: null,
      attempts: verification.attempts,
      persistenceCommitted: false,
      persistence,
    };
  }

  if (!persistence?.committed) {
    return {
      status: "unverified",
      resolved: verification.resolved,
      patch,
      attempts: verification.attempts,
      persistenceCommitted: false,
      persistence,
    };
  }

  return {
    status: "persisted",
    resolved: verification.resolved,
    patch: persistence.snapshot ?? patch,
    attempts: verification.attempts,
    persistenceCommitted: true,
    persistence,
  };
}

/**
 * Confirm that a minted identity patch matches durable storage for THIS operation
 * (smartAccount + owner + tokenId), not merely an already-minted AA.
 *
 * @returns {{ committed: boolean, acknowledgement: 'verified_load'|'mismatch'|'no_window', stored: object|null }}
 */
export function verifyMintIdentityPersistence(
  patch,
  { loadIdentityState: loadStored = loadIdentityState } = {}
) {
  if (!patch || typeof patch !== "object") {
    return { committed: false, acknowledgement: "mismatch", stored: null };
  }

  if (typeof globalThis.window === "undefined") {
    return { committed: false, acknowledgement: "no_window", stored: null };
  }

  if (typeof loadStored !== "function") {
    return { committed: false, acknowledgement: "mismatch", stored: null };
  }

  let stored = null;
  try {
    stored = loadStored();
  } catch {
    stored = null;
  }

  if (identitySnapshotMatchesCommit(patch, stored)) {
    return { committed: true, acknowledgement: "verified_load", stored };
  }

  return { committed: false, acknowledgement: "mismatch", stored };
}

/** @deprecated Use commitVerifiedWalletIdentity from IdentityContext in production. */
export { commitVerifiedWalletIdentitySnapshot };

/**
 * Complete mint onboarding: verify → persist → navigate, or report pending/stale.
 * Does not submit UserOps.
 *
 * Persistence outcome is distinct from navigation authorization:
 * - `completed`: persisted + navigation allowed for current context
 * - `persisted_navigation_blocked`: identity mutation committed; do not navigate; not discarded
 *
 * @returns {Promise<{
 *   status:
 *     | 'completed'
 *     | 'persisted_navigation_blocked'
 *     | 'pending_verification'
 *     | 'stale'
 *     | 'aborted'
 *     | 'invalid_anchor',
 *   resolved: object|null,
 *   patch: object|null,
 *   persistenceCommitted?: boolean,
 *   navigationAuthorized?: boolean,
 * }>}
 */
export async function completeMintOnboardingAfterConfirmation({
  anchor,
  owner,
  buildOwner = null,
  signerType = "eoa",
  commitVerifiedWalletIdentity,
  navigateOnSuccess,
  resolveIdentity = defaultResolveIdentity,
  signal,
  isOperationFresh,
  maxAttempts = 6,
  delayMs = 1000,
  sleep = defaultSleep,
} = {}) {
  const result = await persistVerifiedMintIdentity({
    anchor,
    owner,
    buildOwner,
    signerType,
    commitVerifiedWalletIdentity,
    resolveIdentity,
    signal,
    isOperationFresh,
    maxAttempts,
    delayMs,
    sleep,
  });

  if (result.status === "persisted") {
    const gate = evaluateMintFreshness({ signal, isOperationFresh });
    if (gate !== "ok") {
      // Identity was committed — never classify as discarded/stale.
      return {
        status: "persisted_navigation_blocked",
        resolved: result.resolved,
        patch: result.patch,
        persistenceCommitted: true,
        navigationAuthorized: false,
        contextGate: gate,
      };
    }
    navigateOnSuccess?.();
    return {
      status: "completed",
      resolved: result.resolved,
      patch: result.patch,
      persistenceCommitted: true,
      navigationAuthorized: true,
    };
  }

  if (result.status === "unverified" || result.status === "invalid_anchor") {
    return {
      status: result.status === "invalid_anchor" ? "invalid_anchor" : "pending_verification",
      resolved: result.resolved,
      patch: null,
      persistenceCommitted: false,
      navigationAuthorized: false,
    };
  }

  return {
    status: result.status,
    resolved: result.resolved,
    patch: null,
    persistenceCommitted: false,
    navigationAuthorized: false,
  };
}
