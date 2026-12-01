/**
 * Mint recovery decision / isolation regressions (H1).
 * Run: node --test src/utils/mintIdentityRecovery.node-test.js
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  MINT_RECOVERY_PHASE,
  classifyMintRecoveryAction,
  createMintRecoveryRecord,
  mintRecoveryBlocksNewCreate,
  mintRecoveryImpliesMintedIdentity,
  mintRecoveryMatchesLiveContext,
  upgradeMintRecoveryToConfirmedPending,
} from "./mintIdentityRecovery.js";
import {
  completeMintOnboardingAfterConfirmation,
  persistVerifiedMintIdentity,
  verifyMintIdentityPersistence,
} from "./mintIdentityCompletion.js";
import { loadIdentityState } from "./aaIdentity.js";
import { commitVerifiedWalletIdentitySnapshot } from "./verifiedWalletIdentityCommit.js";

const WALLET_A = "0x1D05bB9B96fB3165799Cb3Dd09567CcFB757fe3F";
const WALLET_B = "0xdf0d2c02e18209c3d717488e0157fb40a33bb6d2";
const AA_A = "0x5e67e43cd14daab71b01a5268d209cb3b69dc175";
const HASH = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function createMemoryStorage() {
  const store = Object.create(null);
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      store[key] = String(value);
    },
    removeItem(key) {
      delete store[key];
    },
  };
}

async function withBrowserStorage(fn) {
  const previous = {
    window: globalThis.window,
    localStorage: globalThis.localStorage,
  };
  const localStorage = createMemoryStorage();
  globalThis.localStorage = localStorage;
  globalThis.window = { localStorage };
  try {
    return await fn(localStorage);
  } finally {
    if (previous.window === undefined) delete globalThis.window;
    else globalThis.window = previous.window;
    if (previous.localStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous.localStorage;
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function mintedPayload() {
  return {
    smartAccount: AA_A,
    alreadyMinted: true,
    version: "v2",
    tokenId: 7,
  };
}

function makeFreshBox({
  requestOwner = WALLET_A,
  liveOwner,
  liveOidcAuthenticated = false,
  liveHasActiveSocialAa = false,
  operationId = 1,
  currentOperationId = 1,
} = {}) {
  const state = {
    requestOwner,
    liveOwner: liveOwner === undefined ? requestOwner : liveOwner,
    liveOidcAuthenticated,
    liveHasActiveSocialAa,
    operationId,
    currentOperationId,
  };
  return {
    state,
    isOperationFresh() {
      if (state.operationId !== state.currentOperationId) return false;
      if (state.liveOidcAuthenticated && state.liveHasActiveSocialAa) {
        return false;
      }
      const live = state.liveOwner;
      if (!live || String(live).toLowerCase() !== String(state.requestOwner).toLowerCase()) {
        return false;
      }
      return true;
    },
  };
}

test("1. Submitted UserOp recovery A→B: no identity leakage / no apply for B", () => {
  const recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    requestOwner: WALLET_A,
    anchor: AA_A,
    submittedHash: HASH,
  });
  assert.equal(mintRecoveryImpliesMintedIdentity(recovery), false);
  assert.equal(mintRecoveryBlocksNewCreate(recovery), true);

  const forB = classifyMintRecoveryAction(recovery, { liveOwner: WALLET_B });
  assert.equal(forB.action, "reconnect_required");
  assert.equal(forB.applyIdentity, false);
  assert.equal(forB.blocksNewCreate, true);
  assert.equal(
    mintRecoveryMatchesLiveContext(recovery, { liveOwner: WALLET_B }),
    false
  );
});

test("2. Submitted recovery blocks blind duplicate Create", () => {
  const recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    requestOwner: WALLET_A,
    submittedHash: HASH,
  });
  const decision = classifyMintRecoveryAction(recovery, { liveOwner: WALLET_A });
  assert.equal(decision.action, "reconcile_submitted");
  assert.equal(decision.blocksNewCreate, true);
  assert.equal(mintRecoveryImpliesMintedIdentity(recovery), false);
});

test("3. Return to original wallet enables reconcile / verification", () => {
  const submitted = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    requestOwner: WALLET_A,
    anchor: AA_A,
    submittedHash: HASH,
  });
  assert.equal(
    classifyMintRecoveryAction(submitted, { liveOwner: WALLET_B }).action,
    "reconnect_required"
  );
  assert.equal(
    classifyMintRecoveryAction(submitted, { liveOwner: WALLET_A }).action,
    "reconcile_submitted"
  );

  const confirmed = upgradeMintRecoveryToConfirmedPending(submitted, {
    anchor: AA_A,
  });
  assert.equal(
    confirmed.phase,
    MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION
  );
  assert.equal(mintRecoveryImpliesMintedIdentity(confirmed), false);
  assert.equal(
    classifyMintRecoveryAction(confirmed, { liveOwner: WALLET_A }).action,
    "retry_verification"
  );
});

test("4. Submitted-unconfirmed is never classified as minted", () => {
  const recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    requestOwner: WALLET_A,
    anchor: AA_A,
    submittedHash: HASH,
  });
  assert.equal(recovery.alreadyMinted, false);
  assert.equal(mintRecoveryImpliesMintedIdentity(recovery), false);
});

test("5. Confirmed pending → verification-only path (no create)", () => {
  const recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION,
    requestOwner: WALLET_A,
    anchor: AA_A,
  });
  const decision = classifyMintRecoveryAction(recovery, { liveOwner: WALLET_A });
  assert.equal(decision.action, "retry_verification");
  assert.equal(decision.blocksNewCreate, true);
});

test("6. Clearing recovery after definitive failure allows new Create", () => {
  let recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.SUBMITTED_UNCONFIRMED,
    requestOwner: WALLET_A,
    submittedHash: HASH,
  });
  assert.equal(mintRecoveryBlocksNewCreate(recovery), true);
  recovery = null;
  assert.equal(mintRecoveryBlocksNewCreate(recovery), false);
  assert.equal(
    classifyMintRecoveryAction(recovery, { liveOwner: WALLET_A }).action,
    "allow_create"
  );
});

test("7. Persistence then context change → persisted_navigation_blocked (no unauthorized navigate)", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const navigated = [];
    const commitVerifiedWalletIdentity = (patch, { isOperationFresh } = {}) => {
      if (typeof isOperationFresh === "function" && !isOperationFresh()) {
        return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
      }
      const result = commitVerifiedWalletIdentitySnapshot(patch);
      // Simulate wallet switch after durable write, before navigation authorization.
      box.state.liveOwner = WALLET_B;
      return result;
    };

    const result = await completeMintOnboardingAfterConfirmation({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity,
      navigateOnSuccess: () => navigated.push("welcome"),
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 2,
      delayMs: 0,
    });

    assert.equal(result.status, "persisted_navigation_blocked");
    assert.equal(result.persistenceCommitted, true);
    assert.equal(result.navigationAuthorized, false);
    assert.equal(navigated.length, 0);

    const stored = loadIdentityState();
    assert.equal(stored.alreadyMinted, true);
    assert.equal(String(stored.smartAccount).toLowerCase(), AA_A.toLowerCase());
  });
});

test("8. Post-persist status reflects committed localStorage via verifyMintIdentityPersistence", async () => {
  await withBrowserStorage(() => {
    const patch = {
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 7,
    };
    const committed = commitVerifiedWalletIdentitySnapshot(patch);
    assert.equal(committed.committed, true);
    const verified = verifyMintIdentityPersistence(patch, { loadIdentityState });
    assert.equal(verified.committed, true);
    assert.equal(verified.acknowledgement, "verified_load");
  });
});

test("9. Social/OIDC takeover does not receive wallet AA recovery state", () => {
  const recovery = createMintRecoveryRecord({
    phase: MINT_RECOVERY_PHASE.CONFIRMED_PENDING_VERIFICATION,
    requestOwner: WALLET_A,
    anchor: AA_A,
  });
  const decision = classifyMintRecoveryAction(recovery, {
    liveOwner: WALLET_A,
    liveOidcAuthenticated: true,
    liveHasActiveSocialAa: true,
  });
  assert.equal(decision.action, "block_create_social_takeover");
  assert.equal(decision.applyIdentity, false);
  assert.equal(decision.blocksNewCreate, true);
});

test("persistVerifiedMintIdentity writes through commitVerifiedWalletIdentity + loadIdentityState", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const result = await persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: (patch, opts) => {
        if (typeof opts?.isOperationFresh === "function" && !opts.isOperationFresh()) {
          return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
        }
        return commitVerifiedWalletIdentitySnapshot(patch);
      },
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });
    assert.equal(result.status, "persisted");
    assert.equal(result.persistenceCommitted, true);
    assert.equal(result.persistence.acknowledgement, "verified_load");
    assert.equal(loadIdentityState().tokenId, 7);
  });
});
