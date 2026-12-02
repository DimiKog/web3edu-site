/**
 * IC-05A — local Web3Edu API isolation (fail-closed).
 * Run: node --test src/lib/localApiIsolation.node-test.js
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import http from "node:http";
import { Readable } from "node:stream";

import {
  DEFAULT_DEV_PROXY_TARGET,
  DEFAULT_LOCAL_WEB3EDU_API_BASE,
  PRODUCTION_WEB3EDU_API_ORIGIN,
  assertSafeDevProxyTarget,
  assertSafeLocalBackendBase,
  assertSafeProductionBackendBase,
  buildLocalApiRedirectBlockedPayload,
  isLocalFrontendMode,
  isProductionWeb3EduApiUrl,
  isUpstreamRedirectWithLocation,
  localBackendUnavailableMessage,
  resolveApiIsolationKind,
  resolveWeb3eduBackendUrl,
} from "./localApiIsolation.js";
import { createLocalApiProxyHandlers } from "./localApiProxy.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(__dirname, "..");
const repoRoot = join(__dirname, "../..");

function collectJsFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, name.name);
    if (name.isDirectory()) {
      if (name.name === "node_modules" || name.name === "dist") continue;
      out.push(...collectJsFiles(full));
    } else if (/\.(js|jsx)$/.test(name.name) && !name.name.endsWith(".node-test.js")) {
      out.push(full);
    }
  }
  return out;
}

test("mode: Vite serve is always local regardless of mode name", () => {
  assert.equal(resolveApiIsolationKind({ COMMAND: "serve", MODE: "development" }), "local");
  assert.equal(resolveApiIsolationKind({ COMMAND: "serve", MODE: "e2e" }), "local");
  assert.equal(resolveApiIsolationKind({ COMMAND: "serve", MODE: "staging" }), "local");
  assert.equal(resolveApiIsolationKind({ COMMAND: "serve", MODE: "production" }), "local");
  assert.equal(isLocalFrontendMode({ COMMAND: "serve", MODE: "production" }), true);
});

test("mode: build and preview use production isolation", () => {
  assert.equal(resolveApiIsolationKind({ COMMAND: "build", MODE: "production" }), "production");
  assert.equal(resolveApiIsolationKind({ COMMAND: "build", MODE: "e2e" }), "production");
  assert.equal(
    resolveApiIsolationKind({ COMMAND: "serve", IS_PREVIEW: true, MODE: "production" }),
    "production"
  );
});

test("mode: build-time and runtime inputs agree for serve vs build", () => {
  const serveUrl = resolveWeb3eduBackendUrl({
    COMMAND: "serve",
    MODE: "production",
    viteBackendUrl: "",
  });
  assert.equal(serveUrl, "/api");

  const buildUrl = resolveWeb3eduBackendUrl({
    COMMAND: "build",
    MODE: "production",
    viteBackendUrl: "https://web3edu-api.dimikog.org",
  });
  assert.equal(buildUrl, "https://web3edu-api.dimikog.org");

  assert.throws(
    () =>
      resolveWeb3eduBackendUrl({
        COMMAND: "build",
        viteBackendUrl: "/api",
      }),
    (err) => err.code === "LOCAL_API_IN_PRODUCTION_MODE"
  );
});

test("1. valid local backend configuration resolves to /api", () => {
  assert.equal(
    resolveWeb3eduBackendUrl({
      COMMAND: "serve",
      viteBackendUrl: "",
    }),
    DEFAULT_LOCAL_WEB3EDU_API_BASE
  );
  assert.equal(assertSafeLocalBackendBase("/api"), "/api");
  assert.equal(assertSafeLocalBackendBase("/api/"), "/api");
  assert.equal(assertSafeDevProxyTarget("http://127.0.0.1:8092"), "http://127.0.0.1:8092");
});

test("2. missing local backend configuration defaults to /api (no production)", () => {
  const url = resolveWeb3eduBackendUrl({ COMMAND: "serve", viteBackendUrl: null });
  assert.equal(url, "/api");
  assert.equal(isProductionWeb3EduApiUrl(url), false);
});

test("3–4. production API URL rejected in development and e2e (via serve)", () => {
  for (const mode of ["development", "e2e"]) {
    assert.throws(
      () =>
        resolveWeb3eduBackendUrl({
          COMMAND: "serve",
          MODE: mode,
          viteBackendUrl: PRODUCTION_WEB3EDU_API_ORIGIN,
        }),
      (err) => err.code === "ABSOLUTE_BACKEND_URL_IN_LOCAL_MODE"
    );
  }
});

test("5. unsafe proxy target configuration is rejected", () => {
  assert.throws(
    () => assertSafeDevProxyTarget("https://web3edu-api.dimikog.org"),
    (err) => err.code === "PRODUCTION_PROXY_TARGET"
  );
  assert.throws(
    () => assertSafeDevProxyTarget("https://example.com:8092"),
    (err) => err.code === "NON_LOOPBACK_PROXY_TARGET"
  );
});

test("relative API path traversal and encoded traversal are rejected", () => {
  assert.throws(
    () => assertSafeLocalBackendBase("/api/../admin"),
    (err) => err.code === "BACKEND_URL_TRAVERSAL"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("/api/%2e%2e/secret"),
    (err) => err.code === "BACKEND_URL_TRAVERSAL"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("/api/%2E%2E"),
    (err) => err.code === "BACKEND_URL_TRAVERSAL"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("/admin"),
    (err) => err.code === "UNSAFE_RELATIVE_BACKEND_URL"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("//web3edu-api.dimikog.org"),
    (err) => err.code === "PROTOCOL_RELATIVE_BACKEND_URL"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("/api?x=1"),
    (err) => err.code === "UNSAFE_BACKEND_URL_METADATA"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("/api#frag"),
    (err) => err.code === "UNSAFE_BACKEND_URL_METADATA"
  );
});

test("absolute API bases that bypass or sidestep the proxy are rejected", () => {
  assert.throws(
    () => assertSafeLocalBackendBase("http://127.0.0.1:8092"),
    (err) => err.code === "ABSOLUTE_BACKEND_URL_IN_LOCAL_MODE"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("http://localhost:5173/api"),
    (err) => err.code === "ABSOLUTE_BACKEND_URL_IN_LOCAL_MODE"
  );
  assert.throws(
    () => assertSafeLocalBackendBase("https://web3edu-api.dimikog.org"),
    (err) => err.code === "ABSOLUTE_BACKEND_URL_IN_LOCAL_MODE"
  );
});

test("6. malformed backend URL is rejected", () => {
  assert.throws(
    () => assertSafeLocalBackendBase("not a url"),
    (err) => err.code === "UNSAFE_RELATIVE_BACKEND_URL"
  );
  assert.throws(
    () => assertSafeDevProxyTarget("://bad"),
    (err) => err.code === "MALFORMED_DEV_PROXY_TARGET"
  );
});

test("7. local backend unavailable message has no production fallback", () => {
  const msg = localBackendUnavailableMessage(new Error("ECONNREFUSED"), {
    apiBase: "/api",
    proxyTarget: DEFAULT_DEV_PROXY_TARGET,
  });
  assert.match(msg, /Local Web3Edu backend unavailable/);
  assert.match(msg, /not retried against production/i);
  assert.equal(msg.includes(PRODUCTION_WEB3EDU_API_ORIGIN), false);
});

test("8. production API resolution remains unchanged", () => {
  assert.equal(
    resolveWeb3eduBackendUrl({
      COMMAND: "build",
      MODE: "production",
      viteBackendUrl: "",
    }),
    PRODUCTION_WEB3EDU_API_ORIGIN
  );
  assert.equal(
    assertSafeProductionBackendBase("https://web3edu-api.dimikog.org/custom"),
    "https://web3edu-api.dimikog.org/custom"
  );
});

test("8b. production rejects inherited local-testing API endpoints", () => {
  assert.throws(
    () =>
      resolveWeb3eduBackendUrl({
        COMMAND: "build",
        viteBackendUrl: "/api",
      }),
    (err) => err.code === "LOCAL_API_IN_PRODUCTION_MODE"
  );
  assert.throws(
    () =>
      resolveWeb3eduBackendUrl({
        COMMAND: "serve",
        IS_PREVIEW: true,
        viteBackendUrl: "http://127.0.0.1:8092",
      }),
    (err) => err.code === "LOCAL_API_IN_PRODUCTION_MODE"
  );
});

test("9. vite config uses command/isPreview and redirect-blocking proxy handlers", () => {
  const viteSrc = readFileSync(join(repoRoot, "vite.config.js"), "utf8");
  assert.match(viteSrc, /resolveApiIsolationKind/);
  assert.match(viteSrc, /COMMAND:\s*command/);
  assert.match(viteSrc, /IS_PREVIEW/);
  assert.match(viteSrc, /createLocalApiProxyHandlers/);
  assert.match(viteSrc, /selfHandleResponse/);
  assert.match(viteSrc, /VITE_API_ISOLATION_KIND/);
});

test("10. previously identified API clients use getWeb3eduBackendUrl (no hardcoded prod API)", () => {
  const critical = [
    "lib/web3eduBackend.js",
    "api/aa.js",
    "services/adminApi.js",
    "utils/labWriteApi.js",
    "pages/labs/PoELab.jsx",
    "pages/labs/PoELabGR.jsx",
    "pages/labs/ProjectLabTemplate.jsx",
  ];

  for (const rel of critical) {
    const src = readFileSync(join(srcRoot, rel), "utf8");
    if (rel === "lib/web3eduBackend.js") {
      assert.match(src, /resolveWeb3eduBackendUrl/);
      continue;
    }
    assert.match(src, /getWeb3eduBackendUrl/, rel);
    assert.equal(
      src.includes("https://web3edu-api.dimikog.org"),
      false,
      `${rel} must not hardcode production API`
    );
  }

  const allow = new Set([
    "lib/localApiIsolation.js",
    "lib/localApiProxy.js",
  ]);
  const offenders = [];
  for (const file of collectJsFiles(srcRoot)) {
    const rel = file.replace(srcRoot + "/", "");
    if (allow.has(rel)) continue;
    const src = readFileSync(file, "utf8");
    if (src.includes("https://web3edu-api.dimikog.org")) {
      offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], `Hardcoded production API remains in: ${offenders.join(", ")}`);
});

test("example env files document /api-only contract", () => {
  const devEx = readFileSync(join(repoRoot, ".env.development.local.example"), "utf8");
  const e2eEx = readFileSync(join(repoRoot, ".env.e2e.local.example"), "utf8");
  assert.match(devEx, /VITE_BACKEND_URL=\/api/);
  assert.match(e2eEx, /VITE_BACKEND_URL=\/api/);
  assert.equal(/^\s*VITE_BACKEND_URL=https?:\/\//m.test(devEx), false);
  assert.equal(/^\s*VITE_BACKEND_URL=https?:\/\//m.test(e2eEx), false);
});

test("isUpstreamRedirectWithLocation covers 302/307/308", () => {
  assert.equal(isUpstreamRedirectWithLocation(302, { location: "http://127.0.0.1:9/x" }), true);
  assert.equal(isUpstreamRedirectWithLocation(307, { location: "/x" }), true);
  assert.equal(isUpstreamRedirectWithLocation(308, { Location: "https://example.test" }), true);
  assert.equal(isUpstreamRedirectWithLocation(200, { location: "https://example.test" }), false);
  assert.equal(isUpstreamRedirectWithLocation(302, {}), false);
});

test("behavioral: proxy handlers block 302/307/308 without forwarding Location", async () => {
  const handlers = createLocalApiProxyHandlers({
    apiBase: "/api",
    proxyTarget: "http://127.0.0.1:18092",
  });
  assert.equal(handlers.followRedirects, false);
  assert.equal(handlers.selfHandleResponse, true);

  for (const code of [302, 307, 308]) {
    const captured = { status: 0, headers: null, body: "" };
    const res = {
      headersSent: false,
      writeHead(status, headers) {
        captured.status = status;
        captured.headers = headers;
      },
      end(chunk) {
        captured.body += String(chunk || "");
      },
    };
    const proxyRes = Readable.from(["redirect-body"]);
    proxyRes.statusCode = code;
    proxyRes.headers = {
      location: "http://127.0.0.1:9/external-dest",
      "content-type": "text/plain",
    };
    handlers.onProxyRes(proxyRes, {}, res);
    // Allow stream drain microtasks
    await new Promise((r) => setImmediate(r));

    assert.equal(captured.status, 502, `blocked status for ${code}`);
    assert.equal(captured.headers?.Location, undefined);
    assert.equal(captured.headers?.location, undefined);
    const payload = JSON.parse(captured.body);
    assert.equal(payload.error, "local_api_redirect_blocked");
    assert.equal(payload.status, code);
    assert.equal("location" in payload, false);
  }
});

test("behavioral: HTTP gateway using isolation policy never contacts redirect destination", async () => {
  const externalHits = [];
  const upstreamHits = [];

  const external = http.createServer((req, res) => {
    externalHits.push(req.url);
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("EXTERNAL_REACHED");
  });
  await new Promise((resolve) => external.listen(0, "127.0.0.1", resolve));
  const externalUrl = `http://127.0.0.1:${external.address().port}/captured`;

  const upstream = http.createServer((req, res) => {
    upstreamHits.push(req.url);
    const code = Number(new URL(req.url, "http://x").searchParams.get("code") || "302");
    res.writeHead(code, { Location: externalUrl, "Content-Type": "text/plain" });
    res.end("upstream-redirect");
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;

  // Minimal /api gateway mirroring the Vite proxy isolation decision (no new deps).
  const gateway = http.createServer(async (req, res) => {
    const path = (req.url || "").replace(/^\/api/, "") || "/";
    const upstreamRes = await fetch(`http://127.0.0.1:${upstreamPort}${path}`, {
      redirect: "manual",
    });
    const headers = Object.fromEntries(upstreamRes.headers.entries());
    if (isUpstreamRedirectWithLocation(upstreamRes.status, headers)) {
      const payload = buildLocalApiRedirectBlockedPayload({
        status: upstreamRes.status,
        proxyTarget: `http://127.0.0.1:${upstreamPort}`,
      });
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(upstreamRes.status, { "Content-Type": "application/json" });
    res.end(Buffer.from(await upstreamRes.arrayBuffer()));
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;

  try {
    for (const code of [302, 307, 308]) {
      const res = await fetch(
        `http://127.0.0.1:${gatewayPort}/api/redirect?code=${code}`,
        { redirect: "manual" }
      );
      assert.equal(res.status, 502);
      assert.equal(res.headers.get("location"), null);
      const body = await res.json();
      assert.equal(body.error, "local_api_redirect_blocked");
    }
    assert.equal(externalHits.length, 0, "external destination must not be contacted");
    assert.equal(upstreamHits.length, 3);
  } finally {
    await Promise.all([
      new Promise((r) => gateway.close(r)),
      new Promise((r) => upstream.close(r)),
      new Promise((r) => external.close(r)),
    ]);
  }
});

test("Node without Vite flags uses documented production fallback (unit-test path)", () => {
  // No COMMAND/DEV/PROD/MODE → Node heuristic → production (documented).
  const kind = resolveApiIsolationKind({});
  assert.equal(kind, "production");
  assert.equal(
    resolveWeb3eduBackendUrl({ viteBackendUrl: "" }),
    PRODUCTION_WEB3EDU_API_ORIGIN
  );
});
