/**
 * SEC-CODING02-02C — Coding02 evidence hydration, display, errors, completion.
 * Run: node --test src/utils/coding02Evidence.node-test.js
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  buildCoding02VerifyPayloadFields,
  coding02CompletionEligible,
  getCoding02DisplayTxHash,
  getCoding02FinalValue,
  getCoding02ObservedValue,
  hydrateCoding02Session,
  isCoding02EvidenceUpgradeRequired,
  isCoding02VerifySuccess,
  mapCoding02EvidenceError,
} from "./coding02Evidence.js";
import {
  prepareCoding02WriteRequest,
  postCoding02RestartInteraction,
  postCoding02StartInteraction,
  postCoding02VerifyIncrement,
} from "./labWriteApi.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const SOCIAL_AA = "0x00000000000000000000000000000000000000aa";
const SOCIAL_OWNER = "0x00000000000000000000000000000000000000e3";
const LINKED_EOA = "0x00000000000000000000000000000000000000e1";
const UNRELATED_EOA = "0x00000000000000000000000000000000000000e9";
const TOKEN = "test-keycloak-id-token";
const SESSION_ID = "11111111-2222-4333-8444-555555555555";
const TX_HASH = `0x${"ab".repeat(32)}`;
const LOCAL_TX_HASH = `0x${"cd".repeat(32)}`;
const PERSISTED_TX_HASH = `0x${"ef".repeat(32)}`;

const social = {
  aaAddress: SOCIAL_AA,
  ownerAddress: SOCIAL_OWNER,
  walletAddress: LINKED_EOA,
};

function socialArgs(overrides = {}) {
  return {
    apiBase: "http://127.0.0.1:9",
    isOidcAuthenticated: true,
    socialIdentity: social,
    socialIdentityLoading: false,
    oidcAuthLoading: false,
    address: UNRELATED_EOA,
    owner: UNRELATED_EOA,
    smartAccount: null,
    idToken: TOKEN,
    ...overrides,
  };
}

function withMockedFetch(handler, run) {
  const previous = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const entry = {
      url: String(url),
      method: init?.method || "GET",
      headers: init?.headers || {},
      body: init?.body ? JSON.parse(init.body) : null,
    };
    calls.push(entry);
    return handler(entry);
  };
  return Promise.resolve()
    .then(run)
    .finally(() => {
      globalThis.fetch = previous;
    })
    .then((result) => ({ result, calls }));
}

test("hydrateCoding02Session restores new v2 session baseline and sessionId", () => {
  const hydrated = hydrateCoding02Session({
    ok: true,
    evidenceVersion: 2,
    sessionId: SESSION_ID,
    contractAddress: SOCIAL_AA,
    initialValue: "4",
    startBlockNumber: 12,
    startBlockHash: `0x${"11".repeat(32)}`,
    stateChangeVerified: false,
  });

  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.sessionId, SESSION_ID);
  assert.equal(hydrated.evidenceVersion, 2);
  assert.equal(hydrated.contractAddress, SOCIAL_AA);
  assert.equal(hydrated.initialValue, "4");
  assert.equal(hydrated.stateChangeVerified, false);
  assert.equal(hydrated.evidenceUpgradeRequired, false);
  assert.equal(hydrated.persistedTxHash, null);
  assert.equal(hydrated.verifyResult, null);
});

test("hydrateCoding02Session restores verified v2 evidence after refresh", () => {
  const hydrated = hydrateCoding02Session({
    ok: true,
    evidenceVersion: 2,
    sessionId: SESSION_ID,
    contractAddress: SOCIAL_AA,
    initialValue: "4",
    observedValue: "5",
    finalValue: "5",
    txHash: PERSISTED_TX_HASH,
    stateChangeVerified: true,
  });

  assert.equal(hydrated.stateChangeVerified, true);
  assert.equal(hydrated.sessionId, SESSION_ID);
  assert.equal(hydrated.persistedTxHash, PERSISTED_TX_HASH);
  assert.equal(hydrated.observedValue, "5");
  assert.equal(hydrated.finalValue, "5");
  assert.equal(hydrated.verifyResult?.txHash, PERSISTED_TX_HASH);
});

test("persisted transaction hash takes precedence over local hash", () => {
  assert.equal(
    getCoding02DisplayTxHash({
      stateChangeVerified: true,
      persistedTxHash: PERSISTED_TX_HASH,
      verifyResult: { txHash: PERSISTED_TX_HASH },
      localTxHash: LOCAL_TX_HASH,
    }),
    PERSISTED_TX_HASH
  );

  assert.equal(
    getCoding02DisplayTxHash({
      stateChangeVerified: true,
      persistedTxHash: null,
      verifyResult: { txHash: PERSISTED_TX_HASH },
      localTxHash: LOCAL_TX_HASH,
    }),
    PERSISTED_TX_HASH
  );

  assert.equal(
    getCoding02DisplayTxHash({
      stateChangeVerified: true,
      persistedTxHash: null,
      verifyResult: null,
      localTxHash: LOCAL_TX_HASH,
    }),
    null
  );
});

test("buildCoding02VerifyPayloadFields and prepare include sessionId + txHash", () => {
  assert.deepEqual(
    buildCoding02VerifyPayloadFields({
      sessionId: SESSION_ID,
      txHash: TX_HASH,
    }),
    { sessionId: SESSION_ID, txHash: TX_HASH }
  );

  const prepared = prepareCoding02WriteRequest(
    socialArgs({ sessionId: SESSION_ID, txHash: TX_HASH })
  );
  assert.equal(prepared.error, undefined);
  assert.equal(prepared.payload.sessionId, SESSION_ID);
  assert.equal(prepared.payload.txHash, TX_HASH);
  assert.equal(prepared.payload.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
});

test("postCoding02VerifyIncrement sends sessionId and txHash with Bearer", async () => {
  const { result, calls } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        stateChangeVerified: true,
        evidenceVersion: 2,
        sessionId: SESSION_ID,
        initialValue: "4",
        observedValue: "5",
        finalValue: "5",
        txHash: TX_HASH,
      }),
    }),
    () =>
      postCoding02VerifyIncrement(
        socialArgs({ txHash: TX_HASH, sessionId: SESSION_ID })
      )
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/labs\/coding02\/verify-increment$/);
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].body.sessionId, SESSION_ID);
  assert.equal(calls[0].body.txHash, TX_HASH);
  assert.equal(calls[0].body.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
});

test("legacy evidence upgrade is detected and restart is explicit", async () => {
  assert.equal(
    isCoding02EvidenceUpgradeRequired({
      evidenceUpgradeRequired: true,
      stateChangeVerified: true,
    }),
    true
  );
  assert.equal(
    isCoding02EvidenceUpgradeRequired({ error: "evidence_upgrade_required" }),
    true
  );

  const { result, calls } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        evidenceVersion: 2,
        sessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        contractAddress: SOCIAL_AA,
        initialValue: "7",
        stateChangeVerified: false,
      }),
    }),
    () =>
      postCoding02RestartInteraction(socialArgs({ sessionId: SESSION_ID }))
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/labs\/coding02\/restart-interaction$/);
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].body.sessionId, SESSION_ID);
  assert.equal(Object.hasOwn(calls[0].body, "txHash"), false);
});

test("stale session errors map in English and Greek", () => {
  assert.match(mapCoding02EvidenceError("stale_session", "en"), /stale/i);
  assert.match(mapCoding02EvidenceError("stale_session", "gr"), /παλιά|συνεδρία/i);
  assert.match(
    mapCoding02EvidenceError("evidence_upgrade_required", "en"),
    /restart/i
  );
  assert.match(
    mapCoding02EvidenceError("cannot_restart_completed", "en"),
    /already completed/i
  );
  assert.match(
    mapCoding02EvidenceError("cannot_restart_verified_v2", "gr"),
    /επαληθευμένα|επανεκκινούνται/i
  );
  assert.match(mapCoding02EvidenceError("rpc_error", "en"), /RPC failed/i);
  assert.match(
    mapCoding02EvidenceError("interaction_not_verified", "en"),
    /verify/i
  );
});

test("completion eligibility requires verified v2 evidence and checkpoint", () => {
  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: false,
      checkpointCorrect: true,
      evidenceVersion: 2,
    }),
    true
  );

  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: true,
      checkpointCorrect: true,
      evidenceVersion: 1,
    }),
    false
  );

  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: false,
      checkpointCorrect: true,
      evidenceVersion: 1,
    }),
    false
  );

  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: false,
      checkpointCorrect: false,
      evidenceVersion: 2,
    }),
    false
  );
});

test("missing evidenceVersion cannot unlock verify success or completion claim", async () => {
  assert.equal(
    isCoding02VerifySuccess(
      { ok: true, status: 200 },
      { stateChangeVerified: true, initialValue: "1", finalValue: "2" }
    ),
    false
  );
  assert.equal(
    isCoding02VerifySuccess(
      { ok: true, status: 200 },
      {
        stateChangeVerified: true,
        evidenceVersion: 2,
        initialValue: "1",
        finalValue: "2",
      }
    ),
    true
  );

  const { result: legacyVerify } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        stateChangeVerified: true,
        initialValue: "4",
        finalValue: "5",
        // intentionally omit evidenceVersion
      }),
    }),
    () =>
      postCoding02VerifyIncrement(
        socialArgs({ txHash: TX_HASH, sessionId: SESSION_ID })
      )
  );
  assert.equal(legacyVerify.ok, false);
  assert.equal(legacyVerify.data.stateChangeVerified, true);
  assert.equal(legacyVerify.data.evidenceVersion, undefined);

  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: false,
      checkpointCorrect: true,
      evidenceVersion: null,
    }),
    false
  );
  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: true,
      evidenceUpgradeRequired: false,
      checkpointCorrect: true,
      // omitted evidenceVersion
    }),
    false
  );

  const hydrated = hydrateCoding02Session({
    ok: true,
    stateChangeVerified: true,
    contractAddress: SOCIAL_AA,
    initialValue: "4",
    observedValue: "5",
    txHash: PERSISTED_TX_HASH,
  });
  assert.equal(hydrated.stateChangeVerified, true);
  assert.equal(hydrated.evidenceVersion, null);
  assert.equal(
    coding02CompletionEligible({
      sessionLoaded: true,
      stateChangeVerified: hydrated.stateChangeVerified,
      evidenceUpgradeRequired: false,
      checkpointCorrect: true,
      evidenceVersion: hydrated.evidenceVersion,
    }),
    false
  );
});

test("CodingLabInteraction2 does not default missing evidenceVersion to 2", () => {
  const page = readFileSync(
    join(__dirname, "../pages/labs/CodingLabInteraction2.jsx"),
    "utf8"
  );
  assert.equal(page.includes("evidenceVersion ?? 2"), false);
  assert.equal(page.includes("stateChangeVerified ? 2 : null"), false);
  assert.match(
    page,
    /coding02CompletionEligible\(\{[\s\S]*?evidenceVersion,[\s\S]*?\}\)/
  );
});

test("rejected verify and start preserve failure semantics", async () => {
  assert.equal(
    isCoding02VerifySuccess(
      { ok: false, status: 409 },
      { stateChangeVerified: true, error: "stale_session" }
    ),
    false
  );

  const { result } = await withMockedFetch(
    () => ({
      ok: false,
      status: 409,
      json: async () => ({
        ok: false,
        error: "stale_session",
        stateChangeVerified: false,
      }),
    }),
    () =>
      postCoding02VerifyIncrement(
        socialArgs({ txHash: TX_HASH, sessionId: SESSION_ID })
      )
  );
  assert.equal(result.ok, false);
  assert.equal(result.data.error, "stale_session");

  const start = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        evidenceVersion: 2,
        sessionId: SESSION_ID,
        contractAddress: SOCIAL_AA,
        initialValue: "2",
        stateChangeVerified: false,
      }),
    }),
    () => postCoding02StartInteraction(socialArgs())
  );
  assert.equal(start.result.ok, true);
  assert.equal(start.calls[0].body.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.equal(Object.hasOwn(start.calls[0].body, "sessionId"), false);
});

test("observed and final value helpers prefer server fields", () => {
  assert.equal(
    getCoding02ObservedValue({ observedValue: "9", currentValue: "1" }),
    "9"
  );
  assert.equal(getCoding02FinalValue({ finalValue: "10", observedValue: "9" }), "10");
  assert.equal(getCoding02FinalValue({ observedValue: "9" }), "9");
});

test("CodingLabInteraction2 wires sessionId, restart, and display helpers", () => {
  const page = readFileSync(
    join(__dirname, "../pages/labs/CodingLabInteraction2.jsx"),
    "utf8"
  );
  assert.match(page, /hydrateCoding02Session/);
  assert.match(page, /postCoding02RestartInteraction/);
  assert.match(page, /sessionId/);
  assert.match(page, /evidenceUpgradeRequired/);
  assert.match(page, /getCoding02DisplayTxHash/);
  assert.match(page, /coding02CompletionEligible/);
  assert.match(page, /mapCoding02EvidenceError/);
  assert.match(page, /handleRestartInteraction/);
});

test("LabCompletionClaim maps coding02 completion rejection without false success", () => {
  const src = readFileSync(
    join(__dirname, "../components/LabCompletionClaim.jsx"),
    "utf8"
  );
  assert.match(src, /import \{ mapCoding02EvidenceError \} from "\.\.\/utils\/coding02Evidence\.js"/);
  assert.match(
    src,
    /if \(labId === "coding02" && code\) \{\s*throw new Error\(mapCoding02EvidenceError\(code, language\)\);/s
  );
  assert.match(src, /if \(!ok\) \{[\s\S]*?throw new Error\([\s\S]*?\}\s*setClaimed\(true\)/);
});
