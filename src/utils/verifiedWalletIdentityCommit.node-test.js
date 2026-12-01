/**
 * Verified wallet-AA identity commit / persistence acknowledgement regressions.
 * Exercises real replaceIdentityState + loadIdentityState (not mocked sync setters).
 * Run: node --test src/utils/verifiedWalletIdentityCommit.node-test.js
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  clearIdentityState,
  loadIdentityState,
  replaceIdentityState,
  saveIdentityState,
} from "./aaIdentity.js";
import {
  completeMintOnboardingAfterConfirmation,
  createMintOperationFreshnessPredicate,
  persistVerifiedMintIdentity,
  verifyMintIdentityPersistence,
} from "./mintIdentityCompletion.js";
import {
  commitVerifiedWalletIdentitySnapshot,
  identitySnapshotMatchesCommit,
} from "./verifiedWalletIdentityCommit.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WALLET_A = "0x1D05bB9B96fB3165799Cb3Dd09567CcFB757fe3F";
const WALLET_B = "0xdf0d2c02e18209c3d717488e0157fb40a33bb6d2";
const AA_A = "0x5e67e43cd14daab71b01a5268d209cb3b69dc175";
const AA_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function createMemoryStorage({ failSetItem = false } = {}) {
  const store = Object.create(null);
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      if (failSetItem) throw new Error("QuotaExceededError");
      store[key] = String(value);
    },
    removeItem(key) {
      delete store[key];
    },
  };
}

async function withBrowserStorage(fn, storageOpts) {
  const previous = {
    window: globalThis.window,
    localStorage: globalThis.localStorage,
  };
  const localStorage = createMemoryStorage(storageOpts);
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

function mintedPayload({ smartAccount = AA_A, tokenId = 7 } = {}) {
  return {
    smartAccount,
    alreadyMinted: true,
    version: "v2",
    tokenId,
  };
}

function makeFreshBox(overrides = {}) {
  const state = {
    requestOwner: WALLET_A,
    liveOwner: WALLET_A,
    liveOidcAuthenticated: false,
    liveHasActiveSocialAa: false,
    operationId: 1,
    currentOperationId: 1,
    ...overrides,
  };
  return {
    state,
    isOperationFresh: createMintOperationFreshnessPredicate({
      operationId: state.operationId,
      getCurrentOperationId: () => state.currentOperationId,
      requestOwner: state.requestOwner,
      getLiveOwner: () => state.liveOwner,
      getLiveOidcAuthenticated: () => state.liveOidcAuthenticated,
      getLiveHasActiveSocialAa: () => state.liveHasActiveSocialAa,
      requireLiveOwner: true,
    }),
  };
}

/**
 * Mirrors IdentityContext commit + write-epoch semantics without mounting React.
 */
function createCommitHarness({
  isOidcAuthenticated = false,
  socialAa = null,
  onAfterWrite = null,
} = {}) {
  let epoch = 0;
  let reactIdentity = null;
  const deferredSetIdentityWrites = [];

  function commitVerifiedWalletIdentity(patch, { signal, isOperationFresh } = {}) {
    if (signal?.aborted) {
      return { committed: false, acknowledgement: "aborted", snapshot: null, stored: null };
    }
    if (typeof isOperationFresh === "function" && !isOperationFresh()) {
      return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
    }
    if (isOidcAuthenticated && socialAa) {
      return {
        committed: false,
        acknowledgement: "social_canonical",
        snapshot: null,
        stored: null,
      };
    }

    const commitEpoch = ++epoch;
    const result = commitVerifiedWalletIdentitySnapshot(patch);
    if (!result.committed) return result;

    if (typeof onAfterWrite === "function") onAfterWrite(result);

    if (epoch !== commitEpoch) {
      return {
        committed: false,
        acknowledgement: "superseded",
        snapshot: result.snapshot,
        stored: loadIdentityState(),
      };
    }

    if (typeof isOperationFresh === "function" && !isOperationFresh()) {
      if (epoch === commitEpoch) {
        reactIdentity = { ...result.snapshot };
      }
      return { ...result, contextStaleAfterCommit: true };
    }

    if (epoch === commitEpoch) {
      reactIdentity = { ...result.snapshot };
    }

    if (epoch !== commitEpoch) {
      return {
        committed: false,
        acknowledgement: "superseded",
        snapshot: result.snapshot,
        stored: loadIdentityState(),
      };
    }

    const storedAfter = loadIdentityState();
    if (!identitySnapshotMatchesCommit(result.snapshot, storedAfter)) {
      return {
        committed: false,
        acknowledgement: "superseded",
        snapshot: result.snapshot,
        stored: storedAfter,
      };
    }
    return result;
  }

  /** Simulates IdentityContext.setIdentity with epoch guard + saveIdentityState side effect. */
  function scheduleSetIdentity(patch) {
    const epochAtSchedule = epoch;
    deferredSetIdentityWrites.push(() => {
      if (epoch !== epochAtSchedule) return false;
      const base = reactIdentity && typeof reactIdentity === "object" ? reactIdentity : {};
      const merged = { ...base, ...patch };
      saveIdentityState(merged);
      reactIdentity = merged;
      return true;
    });
  }

  function flushDeferredSetIdentity() {
    return deferredSetIdentityWrites.splice(0).map((fn) => fn());
  }

  function clearIdentity() {
    epoch += 1;
    clearIdentityState();
    reactIdentity = {
      owner: null,
      smartAccount: null,
      version: null,
      tokenId: null,
      hasIdentity: false,
      alreadyMinted: false,
    };
  }

  return {
    get epoch() {
      return epoch;
    },
    get reactIdentity() {
      return reactIdentity;
    },
    commitVerifiedWalletIdentity,
    scheduleSetIdentity,
    flushDeferredSetIdentity,
    clearIdentity,
  };
}

// ---------------------------------------------------------------------------
// 1. Deferred React updater — no false persistence acknowledgement
// ---------------------------------------------------------------------------

test("1. Deferred setIdentity updater alone must not yield persistence acknowledgement", async () => {
  await withBrowserStorage(async () => {
    const harness = createCommitHarness();
    const patch = {
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 99,
    };

    // Schedule a merge-path write that has not flushed yet.
    harness.scheduleSetIdentity(patch);

    // Peeking storage before flush must not look committed for this operation.
    const premature = verifyMintIdentityPersistence(patch, { loadIdentityState });
    assert.equal(premature.committed, false);
    assert.equal(premature.acknowledgement, "mismatch");

    // Explicit commit is required for acknowledgement.
    const commit = harness.commitVerifiedWalletIdentity(patch);
    assert.equal(commit.committed, true);
    assert.equal(commit.acknowledgement, "verified_load");
    assert.equal(loadIdentityState().tokenId, 99);
  });
});

// ---------------------------------------------------------------------------
// 2. Old matching AA/minted + different tokenId — no false positive
// ---------------------------------------------------------------------------

test("2. Old storage matching smartAccount/minted but different tokenId is not current persistence", async () => {
  await withBrowserStorage(() => {
    saveIdentityState({
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 1,
    });

    const currentPatch = {
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 99,
    };

    const peek = verifyMintIdentityPersistence(currentPatch, { loadIdentityState });
    assert.equal(peek.committed, false);
    assert.equal(peek.acknowledgement, "mismatch");
    assert.equal(peek.stored.tokenId, 1);

    assert.equal(
      identitySnapshotMatchesCommit(currentPatch, loadIdentityState()),
      false
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Current operation successfully writes — correct acknowledgement
// ---------------------------------------------------------------------------

test("3. Current operation replace-write yields verified acknowledgement", async () => {
  await withBrowserStorage(async () => {
    // Poison storage with a foreign leftover field that merge would keep.
    saveIdentityState({
      owner: WALLET_B,
      smartAccount: AA_B,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 1,
      foreignLeak: "stale",
    });

    const box = makeFreshBox();
    const harness = createCommitHarness();
    const result = await persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: harness.commitVerifiedWalletIdentity,
      resolveIdentity: async () => mintedPayload({ tokenId: 7 }),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });

    assert.equal(result.status, "persisted");
    assert.equal(result.persistenceCommitted, true);
    assert.equal(result.persistence.acknowledgement, "verified_load");
    assert.equal(loadIdentityState().tokenId, 7);
    assert.equal(loadIdentityState().foreignLeak, undefined);
    assert.equal(String(loadIdentityState().owner).toLowerCase(), WALLET_A.toLowerCase());
    assert.equal(
      String(harness.reactIdentity.smartAccount).toLowerCase(),
      AA_A.toLowerCase()
    );
  });
});

// ---------------------------------------------------------------------------
// 4. Storage write failure — no success acknowledgement
// ---------------------------------------------------------------------------

test("4. Storage write failure yields no success acknowledgement", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const result = await persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: (patch, { isOperationFresh } = {}) => {
        if (typeof isOperationFresh === "function" && !isOperationFresh()) {
          return { committed: false, acknowledgement: "stale", snapshot: null, stored: null };
        }
        return commitVerifiedWalletIdentitySnapshot(patch, {
          replaceIdentityState: () => {
            throw new Error("QuotaExceededError");
          },
        });
      },
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });

    assert.equal(result.status, "unverified");
    assert.equal(result.persistenceCommitted, false);
    assert.equal(result.persistence.acknowledgement, "write_failed");
  }, { failSetItem: false });
});

test("4b. replaceIdentityState returning nothing is write_failed", async () => {
  await withBrowserStorage(() => {
    const result = commitVerifiedWalletIdentitySnapshot(
      {
        owner: WALLET_A,
        smartAccount: AA_A,
        alreadyMinted: true,
        tokenId: 3,
      },
      {
        replaceIdentityState: () => undefined,
        loadIdentityState: () => null,
      }
    );
    assert.equal(result.committed, false);
    assert.equal(result.acknowledgement, "write_failed");
  });
});

test("4c. replaceIdentityState throw is write_failed", async () => {
  await withBrowserStorage(() => {
    const result = commitVerifiedWalletIdentitySnapshot(
      {
        owner: WALLET_A,
        smartAccount: AA_A,
        alreadyMinted: true,
        tokenId: 3,
      },
      {
        replaceIdentityState: () => {
          throw new Error("fail");
        },
      }
    );
    assert.equal(result.committed, false);
    assert.equal(result.acknowledgement, "write_failed");
  });
});

// ---------------------------------------------------------------------------
// 5. Wallet switch before commit — no foreign identity persistence
// ---------------------------------------------------------------------------

test("5. Wallet switch before commit does not persist foreign identity", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const harness = createCommitHarness();
    let resolveLookup;
    const resolvePromise = new Promise((resolve) => {
      resolveLookup = resolve;
    });

    const run = persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: harness.commitVerifiedWalletIdentity,
      resolveIdentity: async () => resolvePromise,
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 2,
      delayMs: 0,
    });

    box.state.liveOwner = WALLET_B;
    resolveLookup(mintedPayload());
    const result = await run;

    assert.equal(result.status, "stale");
    assert.equal(result.persistenceCommitted ?? false, false);
    assert.equal(loadIdentityState(), null);
    assert.equal(harness.reactIdentity, null);
  });
});

// ---------------------------------------------------------------------------
// 6. Wallet switch after commit — no unauthorized navigation
// ---------------------------------------------------------------------------

test("6. Wallet switch after commit blocks navigation", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const navigated = [];
    const harness = createCommitHarness({
      onAfterWrite: () => {
        box.state.liveOwner = WALLET_B;
      },
    });

    const result = await completeMintOnboardingAfterConfirmation({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: harness.commitVerifiedWalletIdentity,
      navigateOnSuccess: () => navigated.push("welcome"),
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });

    assert.equal(result.status, "persisted_navigation_blocked");
    assert.equal(result.persistenceCommitted, true);
    assert.equal(result.navigationAuthorized, false);
    assert.equal(navigated.length, 0);
    assert.equal(loadIdentityState().tokenId, 7);
  });
});

// ---------------------------------------------------------------------------
// 7. Concurrent clear and mint — stale identity cannot overwrite newer context
// ---------------------------------------------------------------------------

test("7. Deferred setIdentity after clear/commit cannot overwrite newer context", async () => {
  await withBrowserStorage(() => {
    const harness = createCommitHarness();
    const stalePatch = {
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 1,
    };

    // Stale merge-path update scheduled (React deferred).
    harness.scheduleSetIdentity(stalePatch);

    // Newer clear wins the epoch.
    harness.clearIdentity();
    assert.equal(loadIdentityState(), null);

    const flushed = harness.flushDeferredSetIdentity();
    assert.deepEqual(flushed, [false]);
    assert.equal(loadIdentityState(), null);
    assert.equal(harness.reactIdentity.alreadyMinted, false);
  });
});

test("7b. Deferred setIdentity after newer commit cannot restore stale snapshot", async () => {
  await withBrowserStorage(() => {
    const harness = createCommitHarness();

    harness.scheduleSetIdentity({
      owner: WALLET_B,
      smartAccount: AA_B,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 1,
      foreignLeak: "old",
    });

    const commit = harness.commitVerifiedWalletIdentity({
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 9,
    });
    assert.equal(commit.committed, true);
    assert.equal(loadIdentityState().tokenId, 9);
    assert.equal(loadIdentityState().foreignLeak, undefined);

    const flushed = harness.flushDeferredSetIdentity();
    assert.deepEqual(flushed, [false]);
    assert.equal(loadIdentityState().tokenId, 9);
    assert.equal(String(loadIdentityState().smartAccount).toLowerCase(), AA_A.toLowerCase());
    assert.equal(loadIdentityState().foreignLeak, undefined);
  });
});

// ---------------------------------------------------------------------------
// 8. Join/Restore persistence path remains setIdentity (unchanged contract)
// ---------------------------------------------------------------------------

test("8. Join/Restore provision path still uses setIdentity (not mint commit API)", () => {
  const provisionSrc = readFileSync(
    join(__dirname, "provisionWalletIdentityFromOwner.js"),
    "utf8"
  );
  assert.match(provisionSrc, /setIdentity\(\{/);
  assert.doesNotMatch(provisionSrc, /commitVerifiedWalletIdentity/);
  assert.doesNotMatch(provisionSrc, /replaceIdentityState/);
});

test("8b. replaceIdentityState does not merge prior foreign fields", () => {
  withBrowserStorage(() => {
    saveIdentityState({
      owner: WALLET_B,
      smartAccount: AA_B,
      alreadyMinted: true,
      foreignLeak: "keep-me-if-merged",
    });
    replaceIdentityState({
      owner: WALLET_A,
      smartAccount: AA_A,
      alreadyMinted: true,
      hasIdentity: true,
      tokenId: 2,
    });
    const stored = loadIdentityState();
    assert.equal(stored.foreignLeak, undefined);
    assert.equal(stored.tokenId, 2);
  });
});

// ---------------------------------------------------------------------------
// 9. Social/OIDC identity precedence remains intact
// ---------------------------------------------------------------------------

test("9. Social/OIDC canonical session blocks wallet mint commit", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox();
    const harness = createCommitHarness({
      isOidcAuthenticated: true,
      socialAa: AA_B,
    });

    const result = await persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: harness.commitVerifiedWalletIdentity,
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });

    assert.equal(result.status, "stale");
    assert.equal(result.persistenceCommitted, false);
    assert.equal(result.persistence.acknowledgement, "social_canonical");
    assert.equal(loadIdentityState(), null);
  });
});

test("9b. Mint freshness still rejects live social-AA takeover before commit", async () => {
  await withBrowserStorage(async () => {
    const box = makeFreshBox({
      liveOidcAuthenticated: true,
      liveHasActiveSocialAa: true,
    });
    const harness = createCommitHarness();
    const result = await persistVerifiedMintIdentity({
      anchor: AA_A,
      owner: WALLET_A,
      commitVerifiedWalletIdentity: harness.commitVerifiedWalletIdentity,
      resolveIdentity: async () => mintedPayload(),
      isOperationFresh: () => box.isOperationFresh(),
      sleep: async () => {},
      maxAttempts: 1,
      delayMs: 0,
    });
    assert.equal(result.status, "stale");
    assert.equal(loadIdentityState(), null);
  });
});
