/**
 * IC-05A — Fail-closed Web3Edu application API isolation for local/dev/e2e.
 *
 * Distinguishes the Web3Edu backend API (must stay local in non-production
 * frontend modes) from intentionally external services (Keycloak, Edu-Net RPC,
 * Blockscout, IPFS). Pure helpers — safe to import from Vite config and Node tests.
 *
 * Node / non-Vite note:
 * When MODE/DEV/PROD/COMMAND are all absent (plain Node unit tests importing this
 * module), resolveApiIsolationKind returns "production" so historical production
 * URL assertions keep working. That path is not a browser execution context.
 */

export const PRODUCTION_WEB3EDU_API_ORIGIN = "https://web3edu-api.dimikog.org";
export const PRODUCTION_WEB3EDU_API_HOST = "web3edu-api.dimikog.org";

/** Sole supported local frontend API base (Vite `/api` proxy). */
export const DEFAULT_LOCAL_WEB3EDU_API_BASE = "/api";

/** Preferred loopback target for Vite → Flask in local workflows. */
export const DEFAULT_DEV_PROXY_TARGET = "http://127.0.0.1:8092";

/** @typedef {'local' | 'production'} ApiIsolationKind */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export class LocalApiIsolationError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string }} [opts]
   */
  constructor(message, { code = "LOCAL_API_ISOLATION" } = {}) {
    super(message);
    this.name = "LocalApiIsolationError";
    this.code = code;
  }
}

function configHint() {
  return [
    "Set VITE_BACKEND_URL=/api for local work (Vite proxy only),",
    "and DEV_PROXY_TARGET=http://127.0.0.1:8092 for the upstream Flask target.",
    "Copy .env.development.local.example or .env.e2e.local.example.",
    "Do not point local/dev/e2e at https://web3edu-api.dimikog.org,",
    "and do not use absolute API bases that bypass the Vite /api proxy.",
  ].join(" ");
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeBackendBase(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/\/$/, "");
}

/**
 * @param {string} hostname
 * @returns {boolean}
 */
export function isProductionWeb3EduApiHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return host === PRODUCTION_WEB3EDU_API_HOST;
}

/**
 * @param {string} hostname
 * @returns {boolean}
 */
export function isLoopbackHostname(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return LOOPBACK_HOSTS.has(host);
}

/**
 * @param {string} href
 * @returns {boolean}
 */
export function isProductionWeb3EduApiUrl(href) {
  const raw = normalizeBackendBase(href);
  if (!raw) return false;
  if (raw.startsWith("/")) return false;
  try {
    const url = new URL(raw);
    return isProductionWeb3EduApiHost(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolve whether the current execution must use local or production API rules.
 *
 * Precedence:
 * 1. Explicit Vite COMMAND (+ IS_PREVIEW)
 * 2. import.meta-style DEV / PROD flags
 * 3. Named MODE (development | e2e | production)
 * 4. Documented Node unit-test fallback → production
 * 5. Otherwise fail closed (no silent production fallback)
 *
 * @param {{
 *   MODE?: string,
 *   DEV?: boolean,
 *   PROD?: boolean,
 *   COMMAND?: 'serve' | 'build' | string,
 *   IS_PREVIEW?: boolean,
 *   allowNodeProductionFallback?: boolean,
 * }} [env]
 * @returns {ApiIsolationKind}
 */
export function resolveApiIsolationKind(env = {}) {
  const command = env.COMMAND;
  if (command === "serve") {
    // Dev / e2e / custom-mode / even `--mode production` servers stay local.
    // `vite preview` is intentional production preview of a built bundle.
    return env.IS_PREVIEW === true ? "production" : "local";
  }
  if (command === "build") {
    return "production";
  }

  if (env.DEV === true) return "local";
  if (env.PROD === true) return "production";

  const mode = typeof env.MODE === "string" ? env.MODE : undefined;
  if (mode === "development" || mode === "e2e") return "local";
  if (mode === "production") return "production";

  if (env.allowNodeProductionFallback === true) return "production";

  // Plain Node (unit tests): no Vite command/flags. Documented fallback only.
  const isNode =
    typeof process !== "undefined" &&
    Boolean(process.versions?.node) &&
    typeof window === "undefined";
  if (isNode) {
    return "production";
  }

  throw new LocalApiIsolationError(
    "Ambiguous Web3Edu API isolation context (missing Vite COMMAND/DEV/PROD). " +
      "Refusing silent production API fallback. " +
      configHint(),
    { code: "AMBIGUOUS_API_ISOLATION_CONTEXT" }
  );
}

/**
 * @deprecated Prefer {@link resolveApiIsolationKind}. Kept for call-site clarity.
 * @param {{ MODE?: string, DEV?: boolean, PROD?: boolean, COMMAND?: string, IS_PREVIEW?: boolean }} [env]
 * @returns {boolean}
 */
export function isLocalFrontendMode(env = {}) {
  return resolveApiIsolationKind(env) === "local";
}

/**
 * Validate a frontend API base for local/dev/e2e.
 * Sole accepted value: `/api` (optional trailing slash).
 *
 * @param {unknown} raw
 * @returns {string} normalized base (`/api`)
 */
export function assertSafeLocalBackendBase(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    throw new LocalApiIsolationError(
      `Missing VITE_BACKEND_URL in local testing mode. ${configHint()}`,
      { code: "MISSING_LOCAL_BACKEND_URL" }
    );
  }

  if (trimmed.includes("?") || trimmed.includes("#")) {
    throw new LocalApiIsolationError(
      `Web3Edu API base must not include query strings or fragments (${JSON.stringify(trimmed)}). ${configHint()}`,
      { code: "UNSAFE_BACKEND_URL_METADATA" }
    );
  }

  if (trimmed.startsWith("//")) {
    throw new LocalApiIsolationError(
      `Protocol-relative Web3Edu API base is not allowed (${JSON.stringify(trimmed)}). ${configHint()}`,
      { code: "PROTOCOL_RELATIVE_BACKEND_URL" }
    );
  }

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    throw new LocalApiIsolationError(
      `Malformed Web3Edu API URL encoding ${JSON.stringify(raw)}. ${configHint()}`,
      { code: "MALFORMED_BACKEND_URL" }
    );
  }

  if (
    decoded.includes("..") ||
    decoded.includes("\\") ||
    /%2e/i.test(trimmed)
  ) {
    throw new LocalApiIsolationError(
      `Path traversal is not allowed in Web3Edu API base ${JSON.stringify(trimmed)}. ${configHint()}`,
      { code: "BACKEND_URL_TRAVERSAL" }
    );
  }

  // Absolute URLs (incl. loopback) are rejected: local traffic must use `/api`
  // so the Vite proxy is the single boundary (DEV_PROXY_TARGET is the upstream).
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new LocalApiIsolationError(
      `Absolute Web3Edu API base ${JSON.stringify(trimmed)} is not allowed in local mode. ` +
        `Use VITE_BACKEND_URL=/api so requests go through the Vite proxy. ${configHint()}`,
      { code: "ABSOLUTE_BACKEND_URL_IN_LOCAL_MODE" }
    );
  }

  const value = normalizeBackendBase(trimmed);
  if (value !== "/api") {
    throw new LocalApiIsolationError(
      `Unsafe local Web3Edu API base ${JSON.stringify(trimmed)}. ` +
        `Only "/api" is supported. ${configHint()}`,
      { code: "UNSAFE_RELATIVE_BACKEND_URL" }
    );
  }

  return "/api";
}

/**
 * Reject local-testing API bases in production builds so inherited
 * `.env.local` / shell values cannot silently embed `/api` or loopback.
 *
 * @param {unknown} raw
 * @returns {string} normalized base
 */
export function assertSafeProductionBackendBase(raw) {
  const value = normalizeBackendBase(raw);
  if (!value) {
    return normalizeBackendBase(PRODUCTION_WEB3EDU_API_ORIGIN);
  }

  if (value.includes("?") || value.includes("#")) {
    throw new LocalApiIsolationError(
      `Web3Edu API base must not include query strings or fragments in production.`,
      { code: "UNSAFE_BACKEND_URL_METADATA" }
    );
  }

  if (value.startsWith("//")) {
    throw new LocalApiIsolationError(
      `Protocol-relative Web3Edu API base is not allowed in production.`,
      { code: "PROTOCOL_RELATIVE_BACKEND_URL" }
    );
  }

  if (value.startsWith("/")) {
    throw new LocalApiIsolationError(
      `Refusing relative Web3Edu API base ${JSON.stringify(value)} in production mode. ` +
        `Production builds must use an absolute production API origin (e.g. ${PRODUCTION_WEB3EDU_API_ORIGIN}), ` +
        `not Vite proxy paths inherited from local testing config.`,
      { code: "LOCAL_API_IN_PRODUCTION_MODE" }
    );
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new LocalApiIsolationError(
      `Malformed Web3Edu API URL ${JSON.stringify(raw)} in production mode.`,
      { code: "MALFORMED_BACKEND_URL" }
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LocalApiIsolationError(
      `Unsupported Web3Edu API protocol ${url.protocol} in production mode.`,
      { code: "UNSAFE_BACKEND_PROTOCOL" }
    );
  }

  if (isLoopbackHostname(url.hostname)) {
    throw new LocalApiIsolationError(
      `Refusing loopback Web3Edu API host ${url.hostname} in production mode. ` +
        `Clear inherited VITE_BACKEND_URL / .env.local local-testing values before building.`,
      { code: "LOCAL_API_IN_PRODUCTION_MODE" }
    );
  }

  return normalizeBackendBase(url.origin + url.pathname);
}

/**
 * Validate Vite DEV_PROXY_TARGET (effective upstream of `/api`).
 *
 * @param {unknown} raw
 * @returns {string} normalized absolute target
 */
export function assertSafeDevProxyTarget(raw) {
  const value = normalizeBackendBase(raw);
  if (!value) {
    throw new LocalApiIsolationError(
      `Missing DEV_PROXY_TARGET. ${configHint()}`,
      { code: "MISSING_DEV_PROXY_TARGET" }
    );
  }

  if (value.includes("?") || value.includes("#")) {
    throw new LocalApiIsolationError(
      `DEV_PROXY_TARGET must not include query strings or fragments. ${configHint()}`,
      { code: "UNSAFE_DEV_PROXY_METADATA" }
    );
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new LocalApiIsolationError(
      `Malformed DEV_PROXY_TARGET ${JSON.stringify(raw)}. ${configHint()}`,
      { code: "MALFORMED_DEV_PROXY_TARGET" }
    );
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LocalApiIsolationError(
      `Unsupported DEV_PROXY_TARGET protocol ${url.protocol}. ${configHint()}`,
      { code: "UNSAFE_DEV_PROXY_PROTOCOL" }
    );
  }

  if (isProductionWeb3EduApiHost(url.hostname)) {
    throw new LocalApiIsolationError(
      `Refusing production Web3Edu API as DEV_PROXY_TARGET (${url.hostname}). ${configHint()}`,
      { code: "PRODUCTION_PROXY_TARGET" }
    );
  }

  if (!isLoopbackHostname(url.hostname)) {
    throw new LocalApiIsolationError(
      `Refusing non-loopback DEV_PROXY_TARGET host ${url.hostname}. ` +
        `Local integration must proxy to 127.0.0.1 / localhost. ${configHint()}`,
      { code: "NON_LOOPBACK_PROXY_TARGET" }
    );
  }

  return normalizeBackendBase(url.origin + url.pathname);
}

/**
 * Resolve the Web3Edu application API base for the current frontend mode.
 *
 * Local serve contexts: never fall back to production; only `/api`.
 * Production build/preview: preserve absolute production API; reject local bases.
 *
 * @param {{
 *   MODE?: string,
 *   DEV?: boolean,
 *   PROD?: boolean,
 *   COMMAND?: string,
 *   IS_PREVIEW?: boolean,
 *   allowNodeProductionFallback?: boolean,
 *   viteBackendUrl?: string | null,
 *   productionDefault?: string,
 *   localDefault?: string,
 * }} [opts]
 * @returns {string}
 */
export function resolveWeb3eduBackendUrl(opts = {}) {
  const {
    MODE,
    DEV,
    PROD,
    COMMAND,
    IS_PREVIEW,
    allowNodeProductionFallback,
    viteBackendUrl,
    productionDefault = PRODUCTION_WEB3EDU_API_ORIGIN,
    localDefault = DEFAULT_LOCAL_WEB3EDU_API_BASE,
  } = opts;

  const kind = resolveApiIsolationKind({
    MODE,
    DEV,
    PROD,
    COMMAND,
    IS_PREVIEW,
    allowNodeProductionFallback,
  });

  if (kind !== "local") {
    const raw =
      viteBackendUrl != null && String(viteBackendUrl).trim() !== ""
        ? viteBackendUrl
        : productionDefault;
    return assertSafeProductionBackendBase(raw);
  }

  const configured =
    viteBackendUrl != null && String(viteBackendUrl).trim() !== ""
      ? String(viteBackendUrl).trim()
      : "";

  if (!configured) {
    return assertSafeLocalBackendBase(localDefault);
  }

  return assertSafeLocalBackendBase(configured);
}

/**
 * @param {unknown} err
 * @param {{ apiBase?: string, proxyTarget?: string }} [ctx]
 * @returns {string}
 */
export function localBackendUnavailableMessage(err, ctx = {}) {
  const apiBase = ctx.apiBase || DEFAULT_LOCAL_WEB3EDU_API_BASE;
  const proxy = ctx.proxyTarget || DEFAULT_DEV_PROXY_TARGET;
  const detail =
    err && typeof err === "object" && "message" in err
      ? String(/** @type {{ message?: unknown }} */ (err).message || "")
      : String(err || "");
  return [
    `Local Web3Edu backend unavailable (API base ${apiBase}, proxy target ${proxy}).`,
    "Start the isolated local backend (e.g. scripts/local_ic/start_backend.py on 127.0.0.1:8092).",
    "Requests are not retried against production.",
    detail ? `Cause: ${detail}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * @param {{ status?: number, location?: string, proxyTarget?: string }} [ctx]
 * @returns {string}
 */
export function localApiRedirectBlockedMessage(ctx = {}) {
  const status = ctx.status || 0;
  const proxy = ctx.proxyTarget || DEFAULT_DEV_PROXY_TARGET;
  return [
    `Blocked upstream HTTP ${status} redirect from local Web3Edu API proxy (${proxy}).`,
    "Location headers are not forwarded to the browser so local requests cannot leave the isolation boundary.",
    "Fix the local backend so it does not redirect application API responses to external hosts.",
  ].join(" ");
}

/**
 * @param {number} statusCode
 * @param {Record<string, unknown> | undefined} headers
 * @returns {boolean}
 */
export function isUpstreamRedirectWithLocation(statusCode, headers) {
  const status = Number(statusCode) || 0;
  if (status < 300 || status >= 400) return false;
  const location = headers?.location ?? headers?.Location;
  return typeof location === "string" && location.trim() !== "";
}

/**
 * Build the JSON body returned when an upstream redirect is blocked.
 * @param {{ status: number, location?: string, proxyTarget?: string }} ctx
 */
export function buildLocalApiRedirectBlockedPayload(ctx) {
  return {
    error: "local_api_redirect_blocked",
    message: localApiRedirectBlockedMessage(ctx),
    status: ctx.status,
    proxyTarget: ctx.proxyTarget || DEFAULT_DEV_PROXY_TARGET,
    // Intentionally omit the upstream Location value from the client payload.
  };
}
