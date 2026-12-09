/**
 * SEC-CODING02-01 — Coding02 write auth + identity assertion contract.
 * Run: node --test src/utils/coding02WriteAuthorization.node-test.js
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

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

test("prepareCoding02WriteRequest requires bearer and established canonical wallet", () => {
  const missing = prepareCoding02WriteRequest(socialArgs({ idToken: null }));
  assert.equal(missing.error?.data?.error, "missing_bearer_token");

  const ready = prepareCoding02WriteRequest(socialArgs());
  assert.equal(ready.error, undefined);
  assert.equal(ready.payload.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.equal(Object.hasOwn(ready.payload, "owner"), false);
  assert.equal(Object.hasOwn(ready.payload, "address"), false);
  assert.equal(ready.token, TOKEN);
});

test("social AA with unrelated connected EOA omits non-canonical owner", () => {
  const prepared = prepareCoding02WriteRequest(socialArgs());
  assert.equal(prepared.payload.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.notEqual(
    prepared.payload.wallet.toLowerCase(),
    UNRELATED_EOA.toLowerCase()
  );
  assert.equal(prepared.payload.owner, undefined);
});

test("postCoding02StartInteraction sends Bearer and compatibility wallet only", async () => {
  const { result, calls } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        contractAddress: SOCIAL_AA,
        initialValue: "4",
        progressAddress: SOCIAL_AA,
      }),
    }),
    () => postCoding02StartInteraction(socialArgs())
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/labs\/coding02\/start-interaction$/);
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].headers["Content-Type"], "application/json");
  assert.equal(calls[0].body.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.equal(Object.hasOwn(calls[0].body, "owner"), false);
  assert.deepEqual(Object.keys(calls[0].body), ["wallet"]);
});

test("postCoding02VerifyIncrement sends Bearer, wallet, sessionId, and txHash without owner", async () => {
  const txHash = `0x${"ab".repeat(32)}`;
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const { result, calls } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        stateChangeVerified: true,
        initialValue: "4",
        finalValue: "5",
        sessionId,
        evidenceVersion: 2,
        txHash,
      }),
    }),
    () => postCoding02VerifyIncrement(socialArgs({ txHash, sessionId }))
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/labs\/coding02\/verify-increment$/);
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].body.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.equal(calls[0].body.txHash, txHash);
  assert.equal(calls[0].body.sessionId, sessionId);
  assert.equal(Object.hasOwn(calls[0].body, "owner"), false);
});

test("postCoding02RestartInteraction sends Bearer, wallet, and sessionId", async () => {
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const { result, calls } = await withMockedFetch(
    () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        evidenceVersion: 2,
        sessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        contractAddress: SOCIAL_AA,
        initialValue: "8",
        stateChangeVerified: false,
      }),
    }),
    () => postCoding02RestartInteraction(socialArgs({ sessionId }))
  );

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/labs\/coding02\/restart-interaction$/);
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].body.wallet.toLowerCase(), SOCIAL_AA.toLowerCase());
  assert.equal(calls[0].body.sessionId, sessionId);
  assert.equal(Object.hasOwn(calls[0].body, "owner"), false);
});

test("missing token prevents Coding02 network requests", async () => {
  const { result: start, calls: startCalls } = await withMockedFetch(
    () => {
      throw new Error("network must not run");
    },
    () => postCoding02StartInteraction(socialArgs({ idToken: "   " }))
  );
  assert.equal(start.ok, false);
  assert.equal(start.data.error, "missing_bearer_token");
  assert.equal(startCalls.length, 0);

  const { result: verify, calls: verifyCalls } = await withMockedFetch(
    () => {
      throw new Error("network must not run");
    },
    () =>
      postCoding02VerifyIncrement(
        socialArgs({ idToken: null, txHash: `0x${"cd".repeat(32)}` })
      )
  );
  assert.equal(verify.ok, false);
  assert.equal(verify.data.error, "missing_bearer_token");
  assert.equal(verifyCalls.length, 0);
});

test("authentication failure is not treated as successful verification", async () => {
  const { result } = await withMockedFetch(
    () => ({
      ok: false,
      status: 401,
      json: async () => ({
        ok: false,
        error: "invalid_token",
        // Poison fields that must not flip verify success.
        initialValue: "1",
        finalValue: "9",
        stateChangeVerified: true,
      }),
    }),
    () =>
      postCoding02VerifyIncrement(
        socialArgs({ txHash: `0x${"11".repeat(32)}` })
      )
  );
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.data.error, "invalid_token");
});

test("unrelated connected EOA alone is not a canonical Coding02 wallet", () => {
  const prepared = prepareCoding02WriteRequest(
    socialArgs({
      socialIdentity: null,
      address: UNRELATED_EOA,
      owner: UNRELATED_EOA,
    })
  );
  assert.equal(prepared.error?.data?.error, "canonical_identity_required");
});

test("CodingLabInteraction2 passes idToken and maps auth failures", () => {
  const page = readFileSync(
    join(__dirname, "../pages/labs/CodingLabInteraction2.jsx"),
    "utf8"
  );
  assert.match(page, /identityArgs\.idToken/);
  assert.match(page, /isCoding02AuthError/);
  assert.match(page, /postCoding02StartInteraction\(\{/);
  assert.match(page, /\.\.\.identityArgs/);
  assert.match(page, /postCoding02VerifyIncrement\(\{/);
  assert.match(page, /postCoding02RestartInteraction\(\{/);
  assert.match(page, /sessionId/);
  assert.equal(page.includes("Authorization"), false);
});

test("labWriteApi Coding02 helpers use buildLabWriteAuthHeaders", () => {
  const src = readFileSync(join(__dirname, "labWriteApi.js"), "utf8");
  const prep = src.indexOf("export function prepareCoding02WriteRequest");
  const start = src.indexOf("export async function postCoding02StartInteraction");
  const verify = src.indexOf("export async function postCoding02VerifyIncrement");
  const restart = src.indexOf("export async function postCoding02RestartInteraction");
  const after = src.indexOf("export async function fetchLm08ContractInspectionChallenge");
  const prepFn = src.slice(prep, start);
  const startFn = src.slice(start, verify);
  const verifyFn = src.slice(verify, restart);
  const restartFn = src.slice(restart, after);
  assert.match(prepFn, /missing_bearer_token/);
  assert.match(prepFn, /sessionId/);
  assert.match(src, /owner: intentionally omitted/);
  assert.match(startFn, /buildLabWriteAuthHeaders\(prepared\.token\)/);
  assert.match(verifyFn, /buildLabWriteAuthHeaders\(prepared\.token\)/);
  assert.match(restartFn, /buildLabWriteAuthHeaders\(prepared\.token\)/);
  assert.match(restartFn, /\/labs\/coding02\/restart-interaction/);
  assert.equal(startFn.includes('headers: { "Content-Type": "application/json" }'), false);
  assert.equal(verifyFn.includes('headers: { "Content-Type": "application/json" }'), false);
  assert.equal(restartFn.includes('headers: { "Content-Type": "application/json" }'), false);
  assert.match(src, /prepareCoding02WriteRequest/);
});
