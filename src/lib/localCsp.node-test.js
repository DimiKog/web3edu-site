import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  LOCAL_KEYCLOAK_ORIGIN,
  PRODUCTION_AUTH_ORIGIN,
  extractCspContent,
  injectLocalKeycloakConnectSrc,
  shouldApplyLocalKeycloakCsp,
} from "./localCsp.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = join(__dirname, "../..");
const indexHtml = readFileSync(join(siteRoot, "index.html"), "utf8");
const nginxCsp = readFileSync(join(siteRoot, "nginx-security.conf"), "utf8");
const viteConfig = readFileSync(join(siteRoot, "vite.config.js"), "utf8");

test("production CSP sources do not allow local Keycloak", () => {
  assert.match(indexHtml, /https:\/\/auth\.dimikog\.org/);
  assert.doesNotMatch(indexHtml, /127\.0\.0\.1:8180/);
  assert.doesNotMatch(indexHtml, /localhost:8180/);
  const nginxPolicy = nginxCsp
    .split("\n")
    .find((line) => line.includes("Content-Security-Policy"));
  assert.ok(nginxPolicy);
  assert.match(nginxPolicy, /https:\/\/auth\.dimikog\.org/);
  assert.doesNotMatch(nginxPolicy, /127\.0\.0\.1:8180/);
  assert.doesNotMatch(nginxPolicy, /\*/);
});

test("local CSP exception is limited to Vite serve with the validation flag", () => {
  assert.equal(
    shouldApplyLocalKeycloakCsp({
      command: "serve",
      isPreview: false,
      localValidationFlag: "1",
    }),
    true
  );
  assert.equal(
    shouldApplyLocalKeycloakCsp({
      command: "build",
      isPreview: false,
      localValidationFlag: "1",
    }),
    false
  );
  assert.equal(
    shouldApplyLocalKeycloakCsp({
      command: "serve",
      isPreview: true,
      localValidationFlag: "1",
    }),
    false
  );
  assert.equal(
    shouldApplyLocalKeycloakCsp({
      command: "serve",
      isPreview: false,
      localValidationFlag: "",
    }),
    false
  );
  assert.match(viteConfig, /shouldApplyLocalKeycloakCsp/);
  assert.match(viteConfig, /VITE_M4C3_LOCAL_VALIDATION/);
});

test("local transform adds the exact Keycloak origin and keeps production auth", () => {
  const transformed = injectLocalKeycloakConnectSrc(indexHtml);
  const csp = extractCspContent(transformed);
  assert.ok(csp);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, new RegExp(LOCAL_KEYCLOAK_ORIGIN.replace(/\./g, "\\.")));
  assert.match(csp, new RegExp(PRODUCTION_AUTH_ORIGIN.replace(/\./g, "\\.")));
  assert.doesNotMatch(csp, /127\.0\.0\.1:\*/);
  assert.doesNotMatch(csp, /http:\/\/\*/);
  assert.equal(
    (csp.match(/http:\/\/127\.0\.0\.1:8180/g) || []).length,
    1
  );
});
