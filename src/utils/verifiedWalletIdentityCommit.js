/**
 * Explicit verified wallet-AA identity commit (mint path).
 *
 * Separate from IdentityContext.setIdentity merge semantics:
 * - Writes synchronously via replace (no localStorage merge).
 * - Acknowledges only when the current operation's snapshot is present.
 * - Does not run inside a React useState updater.
 */

import { normalizeEvmAddress } from "./evmAddress.js";
import {
  loadIdentityState,
  replaceIdentityState,
} from "./aaIdentity.js";

function normalizeTokenId(value) {
  if (value == null) return null;
  return value;
}

/**
 * Build a full replace snapshot for a verified minted wallet identity.
 * @returns {object|null}
 */
export function buildVerifiedWalletIdentitySnapshot(patch) {
  if (!patch || typeof patch !== "object") return null;

  const smartAccount = normalizeEvmAddress(patch.smartAccount);
  if (!smartAccount) return null;

  const minted =
    patch.alreadyMinted === true ||
    (patch.hasIdentity === true &&
      (patch.tokenId != null || patch.token_id != null));
  if (!minted) return null;

  return {
    owner: patch.owner ?? null,
    smartAccount,
    version: patch.version ?? null,
    tokenId: normalizeTokenId(patch.tokenId ?? patch.token_id ?? null),
    hasIdentity: true,
    alreadyMinted: true,
    signerType: patch.signerType ?? "eoa",
  };
}

/**
 * Strict match for the current commit — not merely "some minted AA".
 */
export function identitySnapshotMatchesCommit(expected, stored) {
  if (!expected || !stored || typeof stored !== "object") return false;

  const expSc = normalizeEvmAddress(expected.smartAccount);
  const gotSc = normalizeEvmAddress(stored.smartAccount);
  if (!expSc || !gotSc || expSc !== gotSc) return false;

  const expOwner = normalizeEvmAddress(expected.owner);
  const gotOwner = normalizeEvmAddress(stored.owner);
  if (expOwner) {
    if (!gotOwner || gotOwner !== expOwner) return false;
  } else if (stored.owner != null && stored.owner !== "") {
    return false;
  }

  const expTid = normalizeTokenId(expected.tokenId ?? expected.token_id ?? null);
  const gotTid = normalizeTokenId(stored.tokenId ?? stored.token_id ?? null);
  if (String(expTid) !== String(gotTid)) return false;

  const minted =
    stored.alreadyMinted === true ||
    (stored.hasIdentity === true && gotTid != null);
  if (!minted) return false;

  return true;
}

/**
 * Synchronously replace durable identity and verify this operation's snapshot.
 *
 * @returns {{
 *   committed: boolean,
 *   acknowledgement:
 *     | 'verified_load'
 *     | 'invalid_patch'
 *     | 'no_window'
 *     | 'write_failed'
 *     | 'mismatch',
 *   snapshot: object|null,
 *   stored: object|null,
 * }}
 */
export function commitVerifiedWalletIdentitySnapshot(
  patch,
  {
    replaceIdentityState: replace = replaceIdentityState,
    loadIdentityState: load = loadIdentityState,
  } = {}
) {
  const snapshot = buildVerifiedWalletIdentitySnapshot(patch);
  if (!snapshot) {
    return {
      committed: false,
      acknowledgement: "invalid_patch",
      snapshot: null,
      stored: null,
    };
  }

  if (typeof globalThis.window === "undefined") {
    return {
      committed: false,
      acknowledgement: "no_window",
      snapshot,
      stored: null,
    };
  }

  let written = null;
  try {
    written = replace(snapshot);
  } catch {
    return {
      committed: false,
      acknowledgement: "write_failed",
      snapshot,
      stored: null,
    };
  }

  if (!written || typeof written !== "object") {
    return {
      committed: false,
      acknowledgement: "write_failed",
      snapshot,
      stored: null,
    };
  }

  let stored = null;
  try {
    stored = load();
  } catch {
    stored = null;
  }

  if (!identitySnapshotMatchesCommit(snapshot, stored)) {
    return {
      committed: false,
      acknowledgement: "mismatch",
      snapshot,
      stored,
    };
  }

  return {
    committed: true,
    acknowledgement: "verified_load",
    snapshot,
    stored,
  };
}
