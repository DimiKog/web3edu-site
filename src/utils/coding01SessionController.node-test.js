/**
 * Behavioral regressions for Coding01 session controller (deferred responses).
 * Run: node --test src/utils/coding01SessionController.node-test.js
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  coding01ClaimUnlockEligible,
} from "./coding01Eligibility.js";
import {
  applyCoding01AttributeSuccess,
  applyCoding01BackendResetSuccess,
  applyCoding01StatusResult,
  applyCoding01VerifySuccess,
  beginCoding01Attribute,
  beginCoding01Reset,
  beginCoding01StatusFetch,
  beginCoding01Verify,
  bindCoding01Identity,
  coding01CompletionPresentation,
  coding01ProgressFlags,
  createCoding01SessionState,
  finishCoding01Attribute,
  finishCoding01Reset,
  finishCoding01Verify,
  resetCoding01LocalChecklist,
} from "./coding01SessionController.js";

const CONTRACT_A = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";
const CONTRACT_B = "0xdefdefdefdefdefdefdefdefdefdefdefdefdefd";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function verifiedStatus(overrides = {}) {
  return {
    ok: true,
    verified: true,
    contractAddress: CONTRACT_A,
    deploymentAttributed: true,
    labCompleted: false,
    completionRequirementsMet: true,
    verificationResetEligible: true,
    ...overrides,
  };
}

async function runStatusFetch(stateRef, fetchImpl) {
  const started = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = started.state;
  const result = await fetchImpl();
  const applied = applyCoding01StatusResult(stateRef.current, started.meta, result);
  stateRef.current = applied.state;
  return applied;
}

test("legacy completed status with failed secondary status request stays completed presentation", () => {
  let state = bindCoding01Identity(createCoding01SessionState(), "token-a");
  const started = beginCoding01StatusFetch(state);
  state = started.state;
  const applied = applyCoding01StatusResult(state, started.meta, {
    ok: true,
    data: {
      ok: true,
      verified: false,
      labCompleted: true,
      completionRequirementsMet: false,
      verificationResetEligible: false,
    },
  });
  state = applied.state;
  const presentation = coding01CompletionPresentation(state);
  assert.equal(presentation.showSection, true);
  assert.equal(presentation.initiallyCompleted, true);
  assert.equal(presentation.firstTimeClaimEligible, false);
  assert.equal(
    coding01ClaimUnlockEligible({
      labCompleted: true,
      completionRequirementsMet: false,
      contractVerified: false,
      deploymentAttributed: false,
      checkpointCorrect: false,
      createFile: false,
      compile: false,
      deploy: false,
    }),
    false
  );
  const progress = coding01ProgressFlags(state);
  assert.equal(progress.createFile, true);
  assert.equal(progress.verification, true);
  assert.equal(progress.checkpoint, true);
});

test("local checklist reset preserves authoritative verification", () => {
  let state = bindCoding01Identity(createCoding01SessionState(), "token-a");
  const started = beginCoding01StatusFetch(state);
  state = applyCoding01StatusResult(started.state, started.meta, {
    ok: true,
    data: verifiedStatus(),
  }).state;
  state = {
    ...state,
    tasks: { createFile: true, compile: true, deploy: true },
    checkpointCorrect: true,
    checkpointSubmitted: true,
    checkpointAnswer: 0,
  };
  state = resetCoding01LocalChecklist(state);
  assert.deepEqual(state.tasks, {
    createFile: false,
    compile: false,
    deploy: false,
  });
  assert.equal(state.checkpointCorrect, false);
  assert.equal(state.contractVerified, true);
  assert.equal(state.deploymentAttributed, true);
  assert.equal(state.completionRequirementsMet, true);
  assert.equal(state.verificationResetEligible, true);
  assert.equal(state.contractAddressInput, CONTRACT_A);
});

test("successful backend reset clears contract-dependent local state and deploy checklist", async () => {
  const stateRef = {
    current: bindCoding01Identity(createCoding01SessionState(), "token-a"),
  };
  const hydrate = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = applyCoding01StatusResult(hydrate.state, hydrate.meta, {
    ok: true,
    data: verifiedStatus(),
  }).state;
  stateRef.current = {
    ...stateRef.current,
    tasks: { createFile: true, compile: true, deploy: true },
    checkpointCorrect: true,
  };

  const started = beginCoding01Reset(stateRef.current);
  stateRef.current = started.state;
  const resetResult = deferred();
  const pending = resetResult.promise.then((result) => {
    const applied = applyCoding01BackendResetSuccess(
      stateRef.current,
      started.meta,
      "cleared"
    );
    assert.equal(applied.applied, true);
    stateRef.current = finishCoding01Reset(applied.state, started.meta.resetOpId);
    return result;
  });
  resetResult.resolve({ ok: true });
  await pending;

  assert.equal(stateRef.current.contractVerified, false);
  assert.equal(stateRef.current.deploymentAttributed, false);
  assert.equal(stateRef.current.contractAddressInput, "");
  assert.equal(stateRef.current.checkpointCorrect, false);
  assert.equal(stateRef.current.completionRequirementsMet, false);
  assert.equal(stateRef.current.tasks.deploy, false);
  assert.equal(stateRef.current.tasks.createFile, true);
  assert.equal(stateRef.current.resetNotice, "cleared");
});

test("delayed pre-reset verify response cannot restore previous verification", async () => {
  const stateRef = {
    current: bindCoding01Identity(createCoding01SessionState(), "token-a"),
  };
  const verifyStarted = beginCoding01Verify(stateRef.current);
  stateRef.current = verifyStarted.state;
  const verifyDeferred = deferred();

  const resetStarted = beginCoding01Reset(stateRef.current);
  stateRef.current = resetStarted.state;
  stateRef.current = applyCoding01BackendResetSuccess(
    stateRef.current,
    resetStarted.meta,
    "cleared"
  ).state;
  stateRef.current = finishCoding01Reset(
    stateRef.current,
    resetStarted.meta.resetOpId
  );

  verifyDeferred.resolve({
    ok: true,
    data: { contractAddress: CONTRACT_A, matchesTemplate: true },
  });
  const verifyPayload = await verifyDeferred.promise;
  const applied = applyCoding01VerifySuccess(
    stateRef.current,
    verifyStarted.meta,
    verifyPayload.data
  );
  assert.equal(applied.applied, false);
  stateRef.current = finishCoding01Verify(
    stateRef.current,
    verifyStarted.meta.verifyOpId
  );
  assert.equal(stateRef.current.contractVerified, false);
  assert.equal(stateRef.current.verifying, false);
});

test("older status response cannot overwrite a newer authoritative status", async () => {
  const stateRef = {
    current: bindCoding01Identity(createCoding01SessionState(), "token-a"),
  };
  const older = deferred();
  const newer = deferred();

  const olderStarted = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = olderStarted.state;
  const newerStarted = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = newerStarted.state;

  const olderTask = older.promise.then((result) =>
    applyCoding01StatusResult(stateRef.current, olderStarted.meta, result)
  );
  const newerTask = newer.promise.then((result) => {
    const applied = applyCoding01StatusResult(
      stateRef.current,
      newerStarted.meta,
      result
    );
    stateRef.current = applied.state;
    return applied;
  });

  newer.resolve({
    ok: true,
    data: verifiedStatus({
      contractAddress: CONTRACT_B,
      completionRequirementsMet: true,
    }),
  });
  await newerTask;

  older.resolve({
    ok: true,
    data: verifiedStatus({
      contractAddress: CONTRACT_A,
      completionRequirementsMet: false,
      deploymentAttributed: false,
    }),
  });
  const olderApplied = await olderTask;
  assert.equal(olderApplied.applied, false);
  assert.equal(stateRef.current.contractAddressInput, CONTRACT_B);
  assert.equal(stateRef.current.completionRequirementsMet, true);
});

test("authenticated identity change invalidates in-flight status for previous learner", async () => {
  const stateRef = {
    current: bindCoding01Identity(createCoding01SessionState(), "token-a"),
  };
  const started = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = started.state;
  const pending = deferred();

  stateRef.current = bindCoding01Identity(stateRef.current, "token-b");
  assert.equal(stateRef.current.identityKey, "token-b");
  assert.equal(stateRef.current.contractVerified, false);

  pending.resolve({
    ok: true,
    data: verifiedStatus({ labCompleted: true }),
  });
  const result = await pending.promise;
  const applied = applyCoding01StatusResult(stateRef.current, started.meta, result);
  assert.equal(applied.applied, false);
  assert.equal(stateRef.current.labCompleted, false);
});

test("successful attribution followed by failed status refresh stays non-claimable with retry", async () => {
  const stateRef = {
    current: bindCoding01Identity(createCoding01SessionState(), "token-a"),
  };
  stateRef.current = {
    ...stateRef.current,
    contractVerified: true,
    contractAddressInput: CONTRACT_A,
    verificationResult: { contractAddress: CONTRACT_A },
    tasks: { createFile: true, compile: true, deploy: true },
    checkpointCorrect: true,
  };

  const attrStarted = beginCoding01Attribute(stateRef.current);
  stateRef.current = attrStarted.state;
  const attrDeferred = deferred();
  const attrPayload = await Promise.resolve().then(async () => {
    attrDeferred.resolve({
      ok: true,
      data: { alreadyAttributed: false, contractAddress: CONTRACT_A },
    });
    return attrDeferred.promise;
  });
  stateRef.current = applyCoding01AttributeSuccess(
    stateRef.current,
    attrStarted.meta,
    attrPayload.data
  ).state;
  stateRef.current = finishCoding01Attribute(
    stateRef.current,
    attrStarted.meta.attributeOpId
  );
  assert.equal(stateRef.current.deploymentAttributed, true);
  assert.equal(stateRef.current.completionRequirementsMet, false);

  const refresh = deferred();
  const refreshTask = runStatusFetch(stateRef, () => refresh.promise);
  refresh.resolve({
    ok: false,
    data: { error: "network_error" },
  });
  await refreshTask;

  assert.equal(stateRef.current.deploymentAttributed, true);
  assert.equal(stateRef.current.completionRequirementsMet, false);
  assert.equal(stateRef.current.attributionStatusRetryAvailable, true);
  assert.ok(stateRef.current.statusRefreshError);
  assert.equal(
    coding01ClaimUnlockEligible({
      labCompleted: false,
      completionRequirementsMet: stateRef.current.completionRequirementsMet,
      contractVerified: true,
      deploymentAttributed: true,
      checkpointCorrect: true,
      createFile: true,
      compile: true,
      deploy: true,
      statusRefreshError: stateRef.current.statusRefreshError,
    }),
    false
  );

  const retry = beginCoding01StatusFetch(stateRef.current);
  stateRef.current = retry.state;
  const recovered = applyCoding01StatusResult(stateRef.current, retry.meta, {
    ok: true,
    data: verifiedStatus(),
  });
  stateRef.current = recovered.state;
  assert.equal(stateRef.current.completionRequirementsMet, true);
  assert.equal(stateRef.current.attributionStatusRetryAvailable, false);
});

test("reset conflict hydration invalidates checkpoint when canonical contract changes", () => {
  let state = bindCoding01Identity(createCoding01SessionState(), "token-a");
  const first = beginCoding01StatusFetch(state);
  state = applyCoding01StatusResult(first.state, first.meta, {
    ok: true,
    data: verifiedStatus({ contractAddress: CONTRACT_A }),
  }).state;
  state = {
    ...state,
    checkpointCorrect: true,
    checkpointSubmitted: true,
    checkpointAnswer: 0,
  };

  const conflict = beginCoding01StatusFetch(state);
  state = applyCoding01StatusResult(conflict.state, conflict.meta, {
    ok: true,
    data: verifiedStatus({
      contractAddress: CONTRACT_B,
      completionRequirementsMet: false,
      deploymentAttributed: false,
    }),
  }).state;

  assert.equal(state.contractAddressInput, CONTRACT_B);
  assert.equal(state.checkpointCorrect, false);
  assert.equal(state.checkpointSubmitted, false);
  assert.equal(state.checkpointAnswer, null);
});

test("stale finally cannot clear loading flags owned by a newer operation", () => {
  let state = bindCoding01Identity(createCoding01SessionState(), "token-a");
  const first = beginCoding01Verify(state);
  state = first.state;
  const second = beginCoding01Verify(state);
  state = second.state;
  assert.equal(state.verifying, true);
  assert.equal(state.activeVerifyOpId, second.meta.verifyOpId);

  state = finishCoding01Verify(state, first.meta.verifyOpId);
  assert.equal(state.verifying, true);
  assert.equal(state.activeVerifyOpId, second.meta.verifyOpId);

  state = finishCoding01Verify(state, second.meta.verifyOpId);
  assert.equal(state.verifying, false);
  assert.equal(state.activeVerifyOpId, null);
});
