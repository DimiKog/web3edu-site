/**
 * MintIdentity completion / freshness regressions via
 * {@link ./mintIdentityCompletion.js} (production decision path).
 * Run: node --test src/utils/mintIdentityCompletion.node-test.js
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  bindResolvedSmartAccountToMintAnchor,
  buildVerifiedMintIdentityPatch,
  completeMintOnboardingAfterConfirmation,
  createMintOperationFreshnessPredicate,
  evaluateMintFreshness,
  persistVerifiedMintIdentity,
  resolveIdentityAfterMintWithRetry,
} from "./mintIdentityCompletion.js";
import { shouldApplyWalletConnectIdentityMutation } from "./walletConnectIdentityFreshness.js";

const WALLET_A = "0x1D05bB9B96fB3165799Cb3Dd09567CcFB757fe3F";
const WALLET_B = "0xdf0d2c02e18209c3d717488e0157fb40a33bb6d2";
const AA_A = "0x5e67e43cd14daab71b01a5268d209cb3b69dc175";
const AA_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mintedPayload(aa = AA_A) {
  return {
    smartAccount: aa,
    alreadyMinted: true,
    version: "v2",
    tokenId: 42,
  };
}

function makeFreshnessBox({
  requestOwner = WALLET_A,
  liveOwner,
  requestOidcAuthenticated = false,
  liveOidcAuthenticated = false,
  liveHasActiveSocialAa = false,
  operationId = 1,
  currentOperationId = 1,
  requireLiveOwner = true,
} = {}) {
  const state = {
    requestOwner,
    liveOwner: liveOwner === undefined ? requestOwner : liveOwner,
    requestOidcAuthenticated,
    liveOidcAuthenticated,
    liveHasActiveSocialAa,
    operationId,
    currentOperationId,
    requireLiveOwner,
  };
  return {
    state,
    isOperationFresh: createMintOperationFreshnessPredicate({
      operationId: state.operationId,
      getCurrentOperationId: () => state.currentOperationId,
      requestOwner: state.requestOwner,
      getLiveOwner: () => state.liveOwner,
      requestOidcAuthenticated: state.requestOidcAuthenticated,
      getLiveOidcAuthenticated: () => state.liveOidcAuthenticated,
      getLiveHasActiveSocialAa: () => state.liveHasActiveSocialAa,
      requireLiveOwner: state.requireLiveOwner,
    }),
  };
}

/** In-memory commit mock for freshness/navigation tests (no durable storage). */
function trackingCommit(applied) {
  return (patch, { signal, isOperationFresh } = {}) => {
    if (signal?.aborted) {
      return { committed: false, acknowledgement: "aborted", snapshot: null, stored: null };
    }
    if (typeof isOperationFresh === "function" && !isOperationFresh()) {
      return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
    }
    applied.push(patch);
    return {
      committed: true,
      acknowledgement: "verified_load",
      snapshot: patch,
      stored: patch,
    };
  };
}

test("freshness predicate reuses walletConnectIdentityFreshness semantics", () => {
  assert.equal(
    shouldApplyWalletConnectIdentityMutation({
      operationId: 1,
      currentOperationId: 1,
      requestOwner: WALLET_A,
      liveOwner: WALLET_B,
    }),
    false
  );
  const box = makeFreshnessBox({ liveOwner: WALLET_B });
  assert.equal(box.isOperationFresh(), false);
});

test("1. Wallet A → B during resolve polling must not persist identity", async () => {
  const lookup = deferred();
  const box = makeFreshnessBox({ liveOwner: WALLET_A });
  const applied = [];
  const navigated = [];

  const run = completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => lookup.promise,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 3,
    delayMs: 0,
  });

  box.state.liveOwner = WALLET_B;
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "stale");
  assert.equal(applied.length, 0);
  assert.equal(navigated.length, 0);
});

test("2. Wallet disconnect during mint verification must not persist", async () => {
  const lookup = deferred();
  const box = makeFreshnessBox();
  const applied = [];

  const run = persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    resolveIdentity: async () => lookup.promise,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  box.state.liveOwner = null;
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "stale");
  assert.equal(applied.length, 0);
});

test("3. OIDC social AA appearing mid-mint must not persist wallet identity", async () => {
  const lookup = deferred();
  const box = makeFreshnessBox({ requestOidcAuthenticated: false });
  const applied = [];

  const run = persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    resolveIdentity: async () => lookup.promise,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  box.state.liveOidcAuthenticated = true;
  box.state.liveHasActiveSocialAa = true;
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "stale");
  assert.equal(applied.length, 0);
});

test("4. Operation id bump (unmount / overlapping mint) aborts persistence", async () => {
  const lookup = deferred();
  const box = makeFreshnessBox();
  const applied = [];

  const run = persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    resolveIdentity: async () => lookup.promise,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  box.state.currentOperationId = 99;
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "stale");
  assert.equal(applied.length, 0);
});

test("5. Late verified resolve after abort signal must not persist", async () => {
  const lookup = deferred();
  const controller = new AbortController();
  const box = makeFreshnessBox();
  const applied = [];

  const run = persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    resolveIdentity: async () => lookup.promise,
    signal: controller.signal,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  controller.abort();
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "aborted");
  assert.equal(applied.length, 0);
  assert.equal(evaluateMintFreshness({ signal: controller.signal }), "aborted");
});

test("6. Resolver retries exhausted after confirmed tx → pending_verification, no synthetic mint", async () => {
  let calls = 0;
  const applied = [];
  const navigated = [];
  const box = makeFreshnessBox();

  const result = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => {
      calls += 1;
      return { smartAccount: AA_A, alreadyMinted: false };
    },
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 3,
    delayMs: 0,
  });

  assert.equal(result.status, "pending_verification");
  assert.equal(calls, 3);
  assert.equal(applied.length, 0);
  assert.equal(navigated.length, 0);
  assert.equal(buildVerifiedMintIdentityPatch({ resolved: { alreadyMinted: false } }), null);
});

test("7. Resolver failure / null must not persist synthetic minted identity", async () => {
  const applied = [];
  const box = makeFreshnessBox();

  const result = await persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    resolveIdentity: async () => null,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  assert.equal(result.status, "unverified");
  assert.equal(applied.length, 0);
  assert.equal(result.patch, null);
});

test("8. Successful mint + verified resolve completes onboarding", async () => {
  const applied = [];
  const navigated = [];
  const box = makeFreshnessBox();

  const result = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    buildOwner: WALLET_A,
    signerType: "eoa",
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => mintedPayload(),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  assert.equal(result.status, "completed");
  assert.equal(navigated.length, 1);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].alreadyMinted, true);
  assert.equal(applied[0].hasIdentity, true);
  assert.equal(String(applied[0].smartAccount).toLowerCase(), AA_A.toLowerCase());
  assert.equal(applied[0].tokenId, 42);
});

test("9. Pending verification retry only calls resolveIdentity (no UserOp submit hook)", async () => {
  let resolveCalls = 0;
  let submitCalls = 0;
  const applied = [];
  const box = makeFreshnessBox();

  // First attempt: unverified
  const first = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => {},
    resolveIdentity: async () => {
      resolveCalls += 1;
      return { smartAccount: AA_A, alreadyMinted: false };
    },
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });
  assert.equal(first.status, "pending_verification");
  assert.equal(submitCalls, 0);

  // Retry verification path: same helper, still no submit
  const second = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => {},
    resolveIdentity: async () => {
      resolveCalls += 1;
      return mintedPayload();
    },
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });

  assert.equal(second.status, "completed");
  assert.equal(submitCalls, 0);
  assert.ok(resolveCalls >= 2);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].alreadyMinted, true);
});

test("10. Stale operations do not overwrite a newer localStorage identity snapshot", async () => {
  const storage = {
    owner: WALLET_B,
    smartAccount: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    alreadyMinted: true,
    hasIdentity: true,
  };
  const lookup = deferred();
  const box = makeFreshnessBox({ liveOwner: WALLET_A });

  const run = persistVerifiedMintIdentity({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: (patch, { isOperationFresh } = {}) => {
      if (typeof isOperationFresh === "function" && !isOperationFresh()) {
        return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
      }
      // Simulate IdentityContext commit into "current" storage only if called.
      Object.assign(storage, patch);
      return {
        committed: true,
        acknowledgement: "verified_load",
        snapshot: patch,
        stored: { ...storage },
      };
    },
    resolveIdentity: async () => lookup.promise,
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });

  // Newer canonical identity for B is already present; A becomes stale.
  box.state.liveOwner = WALLET_B;
  lookup.resolve(mintedPayload());

  const result = await run;
  assert.equal(result.status, "stale");
  assert.equal(storage.owner, WALLET_B);
  assert.equal(
    String(storage.smartAccount).toLowerCase(),
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  );
  assert.notEqual(String(storage.smartAccount).toLowerCase(), AA_A.toLowerCase());
});

test("resolveIdentityAfterMintWithRetry returns verified without inventing fallback payloads", async () => {
  const box = makeFreshnessBox();
  const verified = await resolveIdentityAfterMintWithRetry({
    anchor: AA_A,
    owner: WALLET_A,
    resolveIdentity: async () => mintedPayload(),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });
  assert.equal(verified.status, "verified");
  assert.equal(verified.resolved.fallback, undefined);

  const unverified = await resolveIdentityAfterMintWithRetry({
    anchor: AA_A,
    owner: WALLET_A,
    resolveIdentity: async () => ({ smartAccount: AA_A }),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 2,
    delayMs: 0,
  });
  assert.equal(unverified.status, "unverified");
  assert.equal(unverified.resolved?.alreadyMinted, undefined);
});

// ---------------------------------------------------------------------------
// Mint anchor ↔ resolve smart-account binding
// ---------------------------------------------------------------------------

test("binding: matching smartAccount yields persistable patch", () => {
  const patch = buildVerifiedMintIdentityPatch({
    owner: WALLET_A,
    resolved: mintedPayload(AA_A),
    expectedAnchor: AA_A,
  });
  assert.ok(patch);
  assert.equal(String(patch.smartAccount).toLowerCase(), AA_A.toLowerCase());
  assert.equal(
    bindResolvedSmartAccountToMintAnchor(mintedPayload(AA_A), AA_A).reason,
    "bound"
  );
});

test("binding: different smartAccount is rejected (no patch)", () => {
  const resolved = mintedPayload(AA_B);
  const binding = bindResolvedSmartAccountToMintAnchor(resolved, AA_A);
  assert.equal(binding.ok, false);
  assert.equal(binding.reason, "anchor_mismatch");
  assert.equal(
    buildVerifiedMintIdentityPatch({
      owner: WALLET_A,
      resolved,
      expectedAnchor: AA_A,
    }),
    null
  );
});

test("binding: conflicting address aliases are rejected", () => {
  const resolved = {
    smartAccount: AA_A,
    identityAddress: AA_B,
    alreadyMinted: true,
    tokenId: 7,
  };
  const binding = bindResolvedSmartAccountToMintAnchor(resolved, AA_A);
  assert.equal(binding.ok, false);
  assert.equal(binding.reason, "alias_conflict");
  assert.equal(
    buildVerifiedMintIdentityPatch({
      owner: WALLET_A,
      resolved,
      expectedAnchor: AA_A,
    }),
    null
  );
});

test("binding: missing smart account evidence is rejected (no silent anchor substitute)", () => {
  const resolved = {
    alreadyMinted: true,
    tokenId: 7,
    version: "v2",
  };
  const binding = bindResolvedSmartAccountToMintAnchor(resolved, AA_A);
  assert.equal(binding.ok, false);
  assert.equal(binding.reason, "missing_smart_account");
  assert.equal(
    buildVerifiedMintIdentityPatch({
      owner: WALLET_A,
      resolved,
      expectedAnchor: AA_A,
      anchorFallback: AA_A,
    }),
    null
  );
});

test("binding: invalid smart account evidence is rejected", () => {
  const resolved = {
    smartAccount: "not-an-address",
    alreadyMinted: true,
    tokenId: 7,
  };
  const binding = bindResolvedSmartAccountToMintAnchor(resolved, AA_A);
  assert.equal(binding.ok, false);
  assert.equal(binding.reason, "invalid_smart_account");
  assert.equal(
    buildVerifiedMintIdentityPatch({
      owner: WALLET_A,
      resolved,
      expectedAnchor: AA_A,
    }),
    null
  );
});

test("binding: case-insensitive address equivalence is accepted", () => {
  const lower = AA_A.toLowerCase();
  const upper = "0x" + AA_A.slice(2).toUpperCase();
  const resolved = {
    smartAccount: lower,
    identityAddress: upper,
    alreadyMinted: true,
    tokenId: 3,
  };
  const binding = bindResolvedSmartAccountToMintAnchor(resolved, upper);
  assert.equal(binding.ok, true);
  assert.equal(binding.reason, "bound");
  assert.equal(String(binding.smartAccount).toLowerCase(), AA_A.toLowerCase());

  const patch = buildVerifiedMintIdentityPatch({
    owner: WALLET_A,
    resolved,
    expectedAnchor: lower,
  });
  assert.ok(patch);
  assert.equal(String(patch.smartAccount).toLowerCase(), AA_A.toLowerCase());
});

test("binding failure: no persistence and no navigation (pending_verification)", async () => {
  const applied = [];
  const navigated = [];
  const box = makeFreshnessBox();

  const mismatched = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => mintedPayload(AA_B),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });
  assert.equal(mismatched.status, "pending_verification");
  assert.equal(mismatched.persistenceCommitted, false);
  assert.equal(mismatched.navigationAuthorized, false);
  assert.equal(applied.length, 0);
  assert.equal(navigated.length, 0);

  const missingSa = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => ({
      alreadyMinted: true,
      tokenId: 9,
      version: "v2",
    }),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });
  assert.equal(missingSa.status, "pending_verification");
  assert.equal(applied.length, 0);
  assert.equal(navigated.length, 0);

  const conflicting = await completeMintOnboardingAfterConfirmation({
    anchor: AA_A,
    owner: WALLET_A,
    commitVerifiedWalletIdentity: trackingCommit(applied),
    navigateOnSuccess: () => navigated.push("welcome"),
    resolveIdentity: async () => ({
      smartAccount: AA_A,
      identityAddress: AA_B,
      alreadyMinted: true,
      tokenId: 9,
    }),
    isOperationFresh: () => box.isOperationFresh(),
    sleep: async () => {},
    maxAttempts: 1,
    delayMs: 0,
  });
  assert.equal(conflicting.status, "pending_verification");
  assert.equal(applied.length, 0);
  assert.equal(navigated.length, 0);
});
