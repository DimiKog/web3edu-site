/**
 * Local-only CSP exception for M4-C3 browser validation.
 *
 * Production HTML and nginx CSP stay unchanged. The exact local Keycloak
 * origin is added to connect-src only for Vite serve when
 * VITE_M4C3_LOCAL_VALIDATION=1.
 */

export const LOCAL_KEYCLOAK_ORIGIN = "http://127.0.0.1:8180";
export const PRODUCTION_AUTH_ORIGIN = "https://auth.dimikog.org";

const CONNECT_SRC_SELF = "connect-src 'self'";

/**
 * @param {{
 *   command?: string,
 *   isPreview?: boolean,
 *   localValidationFlag?: unknown,
 * }} [opts]
 * @returns {boolean}
 */
export function shouldApplyLocalKeycloakCsp({
  command,
  isPreview = false,
  localValidationFlag,
} = {}) {
  return (
    command === "serve" &&
    isPreview !== true &&
    String(localValidationFlag ?? "").trim() === "1"
  );
}

/**
 * @param {string} html
 * @returns {string}
 */
export function injectLocalKeycloakConnectSrc(html) {
  const source = String(html ?? "");
  if (!source.includes(CONNECT_SRC_SELF)) {
    throw new Error("CSP connect-src 'self' is missing; refusing to rewrite policy");
  }
  if (source.includes(LOCAL_KEYCLOAK_ORIGIN)) {
    return source;
  }
  if (/\*/.test(LOCAL_KEYCLOAK_ORIGIN)) {
    throw new Error("local Keycloak CSP origin must not use wildcards");
  }
  return source.replace(
    CONNECT_SRC_SELF,
    `${CONNECT_SRC_SELF}\n          ${LOCAL_KEYCLOAK_ORIGIN}`
  );
}

/**
 * @param {string} html
 * @returns {string | null}
 */
export function extractCspContent(html) {
  const match = String(html ?? "").match(
    /http-equiv="Content-Security-Policy"\s+content="([\s\S]*?)"/
  );
  return match ? match[1] : null;
}
