/**
 * In-session mint recovery after UserOp submit.
 *
 * Bound to the initiating owner/AA context. Never applies Wallet A's recovery
 * as Wallet B's canonical identity. Does not claim durable cross-refresh
 * duplicate-mint protection (in-memory only).
 */

import { normalizeEvmAddress } from "./evmAddress.js";

export const MINT_RECOVERY_PHASE = {
  /** UserOp submitted; inclusion / success not yet known. */
  SUBMITTED_UNCONFIRMED: "submitted_unconfirmed",
  /** On-chain confirmation observed (or already-minted path); resolve still pending. */
  CONFIRMED_PENDING_VERIFICATION: "confirmed_pending_verification",
};

/**
 * @returns {object|null}
 */
export function createMintRecoveryRecord({
  phase,
  requestOwner,
  anchor = null,
  submittedHash = null,
  signerType = "eoa",
  buildOwner = null,
  successPath = null,
  requestOidcAuthenticated = false,
  requireLiveOwner = true,
} = {}) {
  const owner = normalizeEvmAddress(requestOwner);
  if (!owner) return null;
  if (
    phase !== MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED &&
    phase !== MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION
  ) {
    return null;
  }

  return {
    phase,
    requestOwner: owner,
    anchor: normalizeEvmAddress(anchor),
    submittedHash:
      typeof submittedHash === "string" && submittedHash.startsWith("0x")
        ? submittedHash
        : null,
    signerType: signerType || "eoa",
    buildOwner: normalizeEvmAddress(buildOwner) ?? owner,
    successPath: typeof successPath === "string" ? successPath : null,
    requestOidcAuthenticated: Boolean(requestOidcAuthenticated),
    requireLiveOwner: Boolean(requireLiveOwner),
    /** Explicit: must never be treated as minted identity. */
    alreadyMinted: false,
    createdAt: Date.now(),
  };
}

export function upgradeMintRecoveryToConfirmedPending(recovery, { anchor = null } = {}) {
  if (!recovery || typeof recovery !== "object") return null;
  const nextAnchor = normalizeEvmAddress(anchor) ?? recovery.anchor ?? null;
  return {
    ...recovery,
    phase: MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION,
    anchor: nextAnchor,
    alreadyMinted: false,
  };
}

/**
 * Active recovery must block a blind new Create / submit.
 */
export function mintRecoveryBlocksNewCreate(recovery) {
  if (!recovery || typeof recovery !== "object") return false;
  return (
    recovery.phase === MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED ||
    recovery.phase === MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION
  );
}

/**
 * True when live wallet/OIDC context is allowed to resume this recovery
 * (same initiating owner; no social-AA takeover).
 */
export function mintRecoveryMatchesLiveContext(
  recovery,
  {
    liveOwner = null,
    liveOidcAuthenticated = false,
    liveHasActiveSocialAa = false,
  } = {}
) {
  if (!recovery?.requestOwner) return false;

  // Social/OIDC canonical AA must never inherit wallet mint recovery.
  if (liveOidcAuthenticated && liveHasActiveSocialAa) return false;

  const live = normalizeEvmAddress(liveOwner);
  if (recovery.requireLiveOwner) {
    return Boolean(live) && live === recovery.requestOwner;
  }

  // Ephemeral mint: reject only when a different wallet is now connected.
  if (live && live !== recovery.requestOwner) return false;
  return true;
}

/**
 * Classify UI / control action for an in-session recovery record.
 *
 * @returns {{
 *   action:
 *     | 'allow_create'
 *     | 'retry_verification'
 *     | 'reconcile_submitted'
 *     | 'reconnect_required'
 *     | 'block_create_social_takeover',
 *   applyIdentity: false,
 *   blocksNewCreate: boolean,
 * }}
 */
export function classifyMintRecoveryAction(
  recovery,
  {
    liveOwner = null,
    liveOidcAuthenticated = false,
    liveHasActiveSocialAa = false,
  } = {}
) {
  if (!mintRecoveryBlocksNewCreate(recovery)) {
    return { action: "allow_create", applyIdentity: false, blocksNewCreate: false };
  }

  if (liveOidcAuthenticated && liveHasActiveSocialAa) {
    return {
      action: "block_create_social_takeover",
      applyIdentity: false,
      blocksNewCreate: true,
    };
  }

  const matches = mintRecoveryMatchesLiveContext(recovery, {
    liveOwner,
    liveOidcAuthenticated,
    liveHasActiveSocialAa,
  });

  if (!matches) {
    return {
      action: "reconnect_required",
      applyIdentity: false,
      blocksNewCreate: true,
    };
  }

  if (recovery.phase === MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION) {
    return {
      action: "retry_verification",
      applyIdentity: false,
      blocksNewCreate: true,
    };
  }

  return {
    action: "reconcile_submitted",
    applyIdentity: false,
    blocksNewCreate: true,
  };
}

/**
 * Guard: recovery must never be classified as a minted identity patch.
 */
export function mintRecoveryImpliesMintedIdentity(recovery) {
  if (!recovery || typeof recovery !== "object") return false;
  if (recovery.alreadyMinted === true) return true;
  if (recovery.phase === MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED) return false;
  if (recovery.phase === MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION) return false;
  return false;
}
