/**
 * Feedback recommendation must be exactly "yes" or "no" before submission.
 * Run: node --test src/utils/feedbackRecommendation.node-test.js
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  FEEDBACK_PAYLOAD_KEYS,
  FEEDBACK_RECOMMENDATION_DEFAULT,
  FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE,
  isValidFeedbackRecommendation,
  prepareFeedbackSubmission,
} from "./feedbackRecommendation.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const modalPath = join(__dirname, "../components/FeedbackModal.jsx");

const completeFields = {
  labId: "coding02",
  labTitle: "Coding Lab 02",
  labType: "applied",
  walletAddress: "0x1111111111111111111111111111111111111111",
  duration: "10-20",
  difficulty: 3,
  clarity: "very-clear",
  issues: "",
  timestamp: "2026-12-06T18:00:00.000Z",
};

function readModalSource() {
  return readFileSync(modalPath, "utf8");
}

test("missing recommendation prevents submission", () => {
  const result = prepareFeedbackSubmission(
    { ...completeFields, recommend: "" },
    "en",
  );

  assert.equal(result.ok, false);
  assert.equal(result.payload, null);
  assert.equal(result.error, FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.en);
});

test("invalid recommendation prevents submission", () => {
  for (const recommend of ["maybe", "YES", "No", " yes ", null, undefined, true]) {
    const result = prepareFeedbackSubmission(
      { ...completeFields, recommend },
      "en",
    );
    assert.equal(isValidFeedbackRecommendation(recommend), false);
    assert.equal(result.ok, false);
    assert.equal(result.payload, null);
    assert.equal(result.error, FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.en);
  }
});

test("selecting Yes permits submission when the other payload fields are present", () => {
  const result = prepareFeedbackSubmission(
    { ...completeFields, recommend: "yes" },
    "en",
  );

  assert.equal(result.ok, true);
  assert.equal(result.error, "");
  assert.equal(result.payload.recommend, "yes");
});

test("selecting No permits submission when the other payload fields are present", () => {
  const result = prepareFeedbackSubmission(
    { ...completeFields, recommend: "no" },
    "gr",
  );

  assert.equal(result.ok, true);
  assert.equal(result.error, "");
  assert.equal(result.payload.recommend, "no");
});

test("submitted recommendation remains exactly yes or no", () => {
  const yes = prepareFeedbackSubmission({ ...completeFields, recommend: "yes" }, "en");
  const no = prepareFeedbackSubmission({ ...completeFields, recommend: "no" }, "en");

  assert.equal(yes.payload.recommend, "yes");
  assert.equal(no.payload.recommend, "no");
  assert.deepEqual(
    [yes.payload.recommend, no.payload.recommend],
    ["yes", "no"],
  );
});

test("existing feedback payload structure remains unchanged", () => {
  const result = prepareFeedbackSubmission(
    { ...completeFields, recommend: "yes" },
    "en",
  );

  assert.deepEqual(Object.keys(result.payload), [...FEEDBACK_PAYLOAD_KEYS]);
  assert.deepEqual(result.payload, {
    ...completeFields,
    recommend: "yes",
  });
});

test("validation messages are available in English and Greek", () => {
  const english = prepareFeedbackSubmission(
    { ...completeFields, recommend: "" },
    "en",
  );
  const greek = prepareFeedbackSubmission(
    { ...completeFields, recommend: "" },
    "gr",
  );

  assert.equal(english.error, "Select Yes or No before submitting.");
  assert.equal(greek.error, "Επιλέξτε Ναι ή Όχι πριν από την υποβολή.");
  assert.notEqual(english.error, greek.error);
  assert.equal(english.error, FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.en);
  assert.equal(greek.error, FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.gr);
});

test("no recommendation is selected by default", () => {
  assert.equal(FEEDBACK_RECOMMENDATION_DEFAULT, "");
  assert.equal(isValidFeedbackRecommendation(FEEDBACK_RECOMMENDATION_DEFAULT), false);

  const source = readModalSource();
  assert.match(source, /useState\(FEEDBACK_RECOMMENDATION_DEFAULT\)/);
  assert.equal(source.includes('useState("yes")'), false);
  assert.equal(source.includes("useState('yes')"), false);
  assert.equal(source.includes('useState("no")'), false);
  assert.equal(source.includes("useState('no')"), false);
});

test("FeedbackModal blocks onSubmit until prepareFeedbackSubmission accepts the payload", () => {
  const source = readModalSource();
  const submitStart = source.indexOf("const handleSubmit");
  const submitEnd = source.indexOf("if (!isOpen)");
  const handleSubmit = source.slice(submitStart, submitEnd);

  const guardAt = handleSubmit.indexOf("if (!prepared.ok)");
  const submitAt = handleSubmit.indexOf("await onSubmit(prepared.payload)");

  assert.ok(source.includes("prepareFeedbackSubmission"));
  assert.ok(guardAt !== -1);
  assert.ok(submitAt !== -1);
  assert.ok(guardAt < submitAt);
  assert.match(handleSubmit, /if \(!prepared\.ok\) \{\s*setRecommendError\(prepared\.error\);\s*return;/);
  assert.match(source, /role="radiogroup"/);
  assert.match(source, /aria-required="true"/);
  assert.match(source, /Would you recommend this lab\? \(required\)/);
  assert.match(source, /Θα προτείνατε αυτό το εργαστήριο; \(υποχρεωτικό\)/);
  assert.match(source, /setRecommendError\(""\)/);
});
