/**
 * Recommendation gate for POST /feedback.
 * The backend accepts only the exact strings "yes" and "no".
 */

export const FEEDBACK_RECOMMENDATION_DEFAULT = "";

export const FEEDBACK_RECOMMENDATION_VALUES = Object.freeze(["yes", "no"]);

export const FEEDBACK_PAYLOAD_KEYS = Object.freeze([
  "labId",
  "labTitle",
  "labType",
  "walletAddress",
  "duration",
  "difficulty",
  "clarity",
  "issues",
  "recommend",
  "timestamp",
]);

export const FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE = Object.freeze({
  en: "Select Yes or No before submitting.",
  gr: "Επιλέξτε Ναι ή Όχι πριν από την υποβολή.",
});

export function isValidFeedbackRecommendation(value) {
  return value === "yes" || value === "no";
}

export function feedbackRecommendationError(recommend, language) {
  if (isValidFeedbackRecommendation(recommend)) return "";
  return language === "gr"
    ? FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.gr
    : FEEDBACK_RECOMMENDATION_REQUIRED_MESSAGE.en;
}

export function buildFeedbackPayload(fields) {
  return {
    labId: fields.labId,
    labTitle: fields.labTitle,
    labType: fields.labType,
    walletAddress: fields.walletAddress,
    duration: fields.duration,
    difficulty: fields.difficulty,
    clarity: fields.clarity,
    issues: fields.issues,
    recommend: fields.recommend,
    timestamp: fields.timestamp,
  };
}

/**
 * Build the existing feedback payload only when recommend is exactly "yes" or "no".
 * Invalid input never produces a payload, so callers must not invoke onSubmit.
 */
export function prepareFeedbackSubmission(fields, language) {
  const recommend = fields?.recommend;
  const error = feedbackRecommendationError(recommend, language);
  if (error) {
    return { ok: false, error, payload: null };
  }

  const payload = buildFeedbackPayload({ ...fields, recommend });
  if (!isValidFeedbackRecommendation(payload.recommend)) {
    return {
      ok: false,
      error: feedbackRecommendationError(payload.recommend, language),
      payload: null,
    };
  }

  return { ok: true, error: "", payload };
}
