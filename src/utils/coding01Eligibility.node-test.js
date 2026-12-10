import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCoding01PostResetLocalState,
  classifyCoding01AttributionError,
  coding01ClaimUnlockEligible,
  mapCoding01AttributionError,
  mapCoding01CompletionError,
  mapCoding01ResetError,
  readCoding01AuthoritativeStatus,
} from "./coding01Eligibility.js";
import { applyCoding01Hydration } from "./coding01HydrationView.js";

const here = dirname(fileURLToPath(import.meta.url));
const pageSrc = readFileSync(
  join(here, "../pages/labs/CodingLabInteraction1.jsx"),
  "utf8"
);
const claimSrc = readFileSync(
  join(here, "../components/LabCompletionClaim.jsx"),
  "utf8"
);
const labWriteSrc = readFileSync(join(here, "labWriteApi.js"), "utf8");
const coding02EvidenceSrc = readFileSync(
  join(here, "coding02Evidence.js"),
  "utf8"
);

test("template verification alone cannot unlock first-time claim", () => {
  assert.equal(
    coding01ClaimUnlockEligible({
      labCompleted: false,
      completionRequirementsMet: false,
      contractVerified: true,
      deploymentAttributed: false,
      checkpointCorrect: true,
      createFile: true,
      compile: true,
      deploy: true,
    }),
    false
  );
});

test("valid attribution and checkpoint enable claim when backend requirements met", () => {
  assert.equal(
    coding01ClaimUnlockEligible({
      labCompleted: false,
      completionRequirementsMet: true,
      contractVerified: true,
      deploymentAttributed: true,
      checkpointCorrect: true,
      createFile: true,
      compile: true,
      deploy: true,
    }),
    true
  );
});

test("missing or malformed eligibility fields fail closed", () => {
  assert.equal(
    coding01ClaimUnlockEligible({
      contractVerified: true,
      deploymentAttributed: true,
      checkpointCorrect: true,
      createFile: true,
      compile: true,
      deploy: true,
    }),
    false
  );
  assert.equal(
    coding01ClaimUnlockEligible({
      labCompleted: false,
      completionRequirementsMet: "true",
      contractVerified: true,
      deploymentAttributed: true,
      checkpointCorrect: true,
      createFile: true,
      compile: true,
      deploy: true,
    }),
    false
  );
  const missing = readCoding01AuthoritativeStatus({
    ok: true,
    verified: true,
    contractAddress: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
  });
  assert.equal(missing.completionRequirementsMet, false);
  assert.equal(missing.verificationResetEligible, false);
});

test("unrelated deployer and temporary infrastructure failures produce distinct messages", () => {
  assert.equal(
    classifyCoding01AttributionError("deployer_not_bound"),
    "unrelated_deployer"
  );
  assert.equal(
    classifyCoding01AttributionError("explorer_unavailable"),
    "temporary_infrastructure"
  );
  assert.equal(
    classifyCoding01AttributionError("rpc_confirmation_failed"),
    "temporary_infrastructure"
  );
  const unrelated = mapCoding01AttributionError("deployer_not_bound", "en");
  const temporary = mapCoding01AttributionError("explorer_unavailable", "en");
  assert.match(unrelated, /actively linked wallet/i);
  assert.match(temporary, /Retry without losing/i);
  assert.notEqual(unrelated, temporary);
  assert.match(
    mapCoding01AttributionError("deployer_not_bound", "gr"),
    /ενεργά συνδεδεμένο/
  );
});

test("attribution retry helper preserves verified contract-dependent fields", () => {
  // Pure contract: failed attribution classification never implies verified=false.
  assert.equal(
    classifyCoding01AttributionError("rpc_confirmation_failed"),
    "temporary_infrastructure"
  );
  assert.match(pageSrc, /applyCoding01AttributeFailure/);
  const controllerSrc = readFileSync(join(here, "coding01SessionController.js"), "utf8");
  assert.match(controllerSrc, /preservedVerified/);
  assert.match(controllerSrc, /applyCoding01AttributeFailure/);
});

test("valid attribution is restored after refresh/hydration", () => {
  const hydrated = applyCoding01Hydration({
    ok: true,
    verified: true,
    contractAddress: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    deploymentAttributed: true,
    deployerAddress: "0xdefdefdefdefdefdefdefdefdefdefdefdefdefde",
    deploymentTxHash:
      "0x1234567890123456789012345678901234567890123456789012345678901234",
    labCompleted: false,
    completionRequirementsMet: true,
    verificationResetEligible: true,
  });
  assert.equal(hydrated.deploymentAttributed, true);
  assert.equal(hydrated.completionRequirementsMet, true);
  assert.equal(hydrated.verificationResetEligible, true);
});

test("legacy completed learners remain completed without attribution", () => {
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
  const hydrated = applyCoding01Hydration({
    ok: true,
    verified: false,
    labCompleted: true,
    completionRequirementsMet: false,
    verificationResetEligible: false,
  });
  assert.equal(hydrated.labCompleted, true);
  assert.equal(hydrated.contractVerified, false);
  assert.equal(hydrated.verificationResetEligible, false);
  assert.match(pageSrc, /initiallyCompleted=\{labCompleted === true\}/);
});

test("reset visibility follows backend eligibility and never for completed labs", () => {
  const eligible = readCoding01AuthoritativeStatus({
    ok: true,
    verified: true,
    contractAddress: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    labCompleted: false,
    verificationResetEligible: true,
  });
  assert.equal(eligible.verificationResetEligible, true);

  const completed = readCoding01AuthoritativeStatus({
    ok: true,
    verified: true,
    contractAddress: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    labCompleted: true,
    verificationResetEligible: true,
  });
  assert.equal(completed.verificationResetEligible, false);
  assert.match(pageSrc, /verificationResetEligible && !labCompleted/);
});

test("reset requires explicit confirmation UI", () => {
  assert.match(pageSrc, /resetConfirmOpen/);
  assert.match(pageSrc, /useDifferentContractConfirmTitle/);
  assert.match(pageSrc, /useDifferentContractConfirmBody/);
  assert.match(pageSrc, /resetConfirmOpen:\s*true/);
});

test("successful reset clears previous contract-dependent local state", () => {
  const cleared = buildCoding01PostResetLocalState();
  assert.equal(cleared.contractAddressInput, "");
  assert.equal(cleared.contractVerified, false);
  assert.equal(cleared.deploymentAttributed, false);
  assert.equal(cleared.checkpointCorrect, false);
  assert.equal(cleared.completionRequirementsMet, false);
  assert.equal(cleared.tasksDeploy, false);
  assert.match(pageSrc, /applyCoding01BackendResetSuccess/);
  assert.match(pageSrc, /resetCoding01LocalChecklist/);
});

test("failed reset preserves recoverable state wiring", () => {
  assert.match(pageSrc, /mapCoding01ResetError/);
  assert.match(pageSrc, /coding01_reset_conflict/);
  assert.match(pageSrc, /applyCoding01BackendResetSuccess/);
  assert.match(pageSrc, /shouldRefreshConflict/);
});

test("stale reset conflict refreshes authoritative status", () => {
  assert.equal(
    mapCoding01ResetError("coding01_reset_conflict", "en").includes("refreshed"),
    true
  );
  assert.match(pageSrc, /coding01_reset_conflict/);
  assert.match(pageSrc, /await refreshCoding01Status\(\)/);
});

test("stale asynchronous responses cannot restore previous verification", () => {
  assert.match(pageSrc, /coding01SessionController/);
  assert.match(pageSrc, /statusGeneration/);
  assert.match(pageSrc, /applyCoding01VerifySuccess/);
  assert.match(pageSrc, /bindCoding01Identity/);
});

test("completion rejection maps Coding01 errors without false success path", () => {
  assert.match(
    mapCoding01CompletionError("deployment_attribution_required", "en"),
    /deployment ownership/i
  );
  assert.match(
    mapCoding01CompletionError("coding01_verification_required", "gr"),
    /Επαλήθευσε/
  );
  assert.match(claimSrc, /mapCoding01CompletionError/);
  assert.match(claimSrc, /labId === "coding01"/);
  assert.match(claimSrc, /if \(!ok\)/);
  assert.match(claimSrc, /setClaimed\(true\)/);
  const claimHandler = claimSrc.slice(
    claimSrc.indexOf("const handleClaimCompletion")
  );
  const rejectIdx = claimHandler.indexOf("mapCoding01CompletionError");
  const successIdx = claimHandler.indexOf("setClaimed(true)");
  assert.ok(rejectIdx > -1 && successIdx > rejectIdx);
});

test("existing Coding02 v2 behavior remains unchanged", () => {
  assert.match(coding02EvidenceSrc, /export function coding02CompletionEligible/);
  assert.match(coding02EvidenceSrc, /Number\(evidenceVersion\) !== 2/);
  assert.match(coding02EvidenceSrc, /export function mapCoding02EvidenceError/);
  assert.equal(coding02EvidenceSrc.includes("coding01ClaimUnlockEligible"), false);
});

test("reset API helper posts expectedContractAddress with Bearer only", () => {
  assert.match(labWriteSrc, /export async function postCoding01ResetVerification/);
  const start = labWriteSrc.indexOf(
    "export async function postCoding01ResetVerification"
  );
  const end = labWriteSrc.indexOf("SEC-CODING02-01", start);
  const fn = labWriteSrc.slice(start, end);
  assert.match(fn, /\/labs\/coding01\/reset-verification/);
  assert.match(fn, /expectedContractAddress:\s*expected/);
  assert.match(fn, /buildLabWriteAuthHeaders\(token\)/);
  assert.equal(fn.includes("getEffectiveLabsWalletIdentity"), false);
  assert.equal(fn.includes("wallet:"), false);
});

test("CodingLabInteraction1 wires status refresh after verify, attribute, and reset", () => {
  assert.match(pageSrc, /postCoding01ResetVerification/);
  assert.match(pageSrc, /coding01ClaimUnlockEligible/);
  assert.match(pageSrc, /refreshCoding01Status/);
  assert.match(pageSrc, /completionRequirementsMet/);
  assert.match(pageSrc, /verificationResetEligible/);
});
