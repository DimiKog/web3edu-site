import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { sanitizeNativeConnectionPayload } from "../api/besuHubConnection.js";
import {
  BESU_HUB_SHARED_FIELDS,
  getBesuHubConnectionCopy,
} from "../content/besuHubConnectionCopy.js";
import {
  NATIVE_CONNECTION_STATES,
  canApprove,
  canDisconnect,
  classifyNativeConnectionError,
  isPendingAction,
  isServerConfirmedRevocation,
  shouldShowUnresolvedRevocationConfirmation,
  statusFromServerPayload,
} from "./besuHubConnectionFlow.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = join(__dirname, "../..");

test("shared summary fields are exact and bilingual", () => {
  assert.deepEqual(BESU_HUB_SHARED_FIELDS, [
    "totalXp",
    "currentRank",
    "completedLabsCount",
    "earnedBadgesCount",
  ]);
  const en = getBesuHubConnectionCopy("en");
  const gr = getBesuHubConnectionCopy("gr");
  assert.match(en.explanation, /only after you approve/i);
  assert.match(gr.walletOnlyBody, /δεν συνδέει ταυτότητα αυτόματα/);
  assert.equal(en.approve, "Approve connection");
  assert.equal(en.disconnect, "Disconnect");
  assert.match(en.signInErrorBody, /identity service did not respond/i);
  assert.match(gr.signInErrorBody, /δεν απάντησε/);
  assert.match(en.revokedWhileUnresolvedTitle, /disconnected/i);
  assert.match(gr.revokedWhileUnresolvedTitle, /αποσυνδέθηκε/);
  assert.match(en.revokedWhileUnresolvedBody, /still not eligible/i);
  assert.match(gr.revokedWhileUnresolvedBody, /εξακολουθεί να μην είναι επιλέξιμος/);
});

test("server payload maps to unconnected, connected, and revoked UI state", () => {
  assert.equal(statusFromServerPayload({ connectionState: "none" }), NATIVE_CONNECTION_STATES.none);
  assert.equal(statusFromServerPayload({ connectionState: "active" }), NATIVE_CONNECTION_STATES.active);
  assert.equal(statusFromServerPayload({ connectionState: "revoked" }), NATIVE_CONNECTION_STATES.revoked);
  assert.equal(canApprove(NATIVE_CONNECTION_STATES.none), true);
  assert.equal(canApprove(NATIVE_CONNECTION_STATES.revoked), true);
  assert.equal(canDisconnect(NATIVE_CONNECTION_STATES.active), true);
  assert.equal(canDisconnect(NATIVE_CONNECTION_STATES.unresolved), true);
  assert.equal(canApprove(NATIVE_CONNECTION_STATES.active), false);
  assert.equal(canApprove(NATIVE_CONNECTION_STATES.unresolved), false);
});

test("reload uses server-confirmed state rather than a local mutation guess", () => {
  const afterRefresh = sanitizeNativeConnectionPayload({
    ok: true,
    connected: true,
    connectionState: "active",
    permission: "progress.summary.read",
    totalXp: 120,
    learnerId: "secret",
  });
  assert.deepEqual(afterRefresh, {
    ok: true,
    connected: true,
    connectionState: "active",
    permission: "progress.summary.read",
  });
  assert.equal(statusFromServerPayload(afterRefresh), NATIVE_CONNECTION_STATES.active);
});

test("failed requests, expired sessions, and identity errors are classified", () => {
  assert.equal(
    classifyNativeConnectionError({ status: 401, reasonCode: "invalid_token" }),
    NATIVE_CONNECTION_STATES.expired
  );
  assert.equal(
    classifyNativeConnectionError({ status: 403, reasonCode: "identity_unresolved" }),
    NATIVE_CONNECTION_STATES.unresolved
  );
  assert.equal(
    classifyNativeConnectionError({ status: 409, reasonCode: "identity_ambiguous" }),
    NATIVE_CONNECTION_STATES.conflict
  );
  assert.equal(
    classifyNativeConnectionError({ status: 503, reasonCode: "identity_store_failure" }),
    NATIVE_CONNECTION_STATES.error
  );
});

test("duplicate submissions are blocked while an action is pending", () => {
  assert.equal(isPendingAction("approve"), true);
  assert.equal(isPendingAction("disconnect"), true);
  assert.equal(isPendingAction(null), false);
});

test("page load and auth helpers never grant a connection automatically", () => {
  const page = readFileSync(join(siteRoot, "src/pages/BesuHubConnection.jsx"), "utf8");
  const api = readFileSync(join(siteRoot, "src/api/besuHubConnection.js"), "utf8");
  assert.match(page, /getNativeBesuHubConnectionStatus/);
  assert.match(page, /runMutation\("approve"\)/);
  assert.match(page, /await auth\.signinRedirect\(\)/);
  assert.match(page, /setSignInError\(true\)/);
  assert.match(page, /copy\.signInErrorBody/);
  const loadEffect = page.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[loadStatus\]\);/);
  assert.ok(loadEffect);
  assert.match(loadEffect[0], /loadStatus/);
  assert.doesNotMatch(loadEffect[0], /grantBesuHubConnection|revokeBesuHubConnection/);
  assert.match(api, /connection\/native-status/);
  assert.match(api, /connection\/grant/);
  assert.match(api, /connection\/revoke/);
  assert.doesNotMatch(api, /client_secret|token-exchange|wallet_address|learner_id/);
});

test("unresolved disconnect shows confirmation only after server-confirmed revocation", () => {
  const confirmed = {
    ok: true,
    connected: false,
    connectionState: "revoked",
  };
  const unresolved = { status: 403, reasonCode: "identity_unresolved" };
  assert.equal(isServerConfirmedRevocation(confirmed), true);
  assert.equal(isServerConfirmedRevocation({ ok: true, connectionState: "active" }), false);
  assert.equal(
    shouldShowUnresolvedRevocationConfirmation({
      revokePayload: confirmed,
      statusError: unresolved,
    }),
    true
  );
  assert.equal(
    shouldShowUnresolvedRevocationConfirmation({
      revokePayload: null,
      statusError: unresolved,
    }),
    false
  );
  assert.equal(
    shouldShowUnresolvedRevocationConfirmation({
      revokePayload: confirmed,
      statusError: { status: 200, reasonCode: null },
    }),
    false
  );

  const page = readFileSync(join(siteRoot, "src/pages/BesuHubConnection.jsx"), "utf8");
  assert.match(page, /copy\.unresolvedTitle/);
  assert.match(page, /copy\.unresolvedBody/);
  assert.match(page, /copy\.revokedWhileUnresolvedTitle/);
  assert.match(page, /copy\.revokedWhileUnresolvedBody/);
  assert.match(page, /shouldShowUnresolvedRevocationConfirmation/);
  assert.match(page, /revokePayload = await revokeBesuHubConnection/);
  assert.doesNotMatch(
    page,
    /statusError[\s\S]{0,240}NATIVE_CONNECTION_STATES\.revoked/
  );
});

test("dedicated bilingual routes exist and do not accept return URLs", () => {
  const routes = readFileSync(join(siteRoot, "src/routes/routeTable.jsx"), "utf8");
  const page = readFileSync(join(siteRoot, "src/pages/BesuHubConnection.jsx"), "utf8");
  const gr = readFileSync(join(siteRoot, "src/pages/BesuHubConnectionGR.jsx"), "utf8");
  assert.match(routes, /path: "\/integrations\/besu-hub"/);
  assert.match(routes, /path: "\/integrations-gr\/besu-hub"/);
  assert.doesNotMatch(page, /searchParams|returnUrl|redirect_uri|window\.location\.search/);
  assert.match(gr, /BesuHubConnection lang="gr"/);
});

test("disconnect is a destructive outlined action and cancel stays neutral", () => {
  const page = readFileSync(join(siteRoot, "src/pages/BesuHubConnection.jsx"), "utf8");
  const disconnectButton = page.match(
    /onClick=\{\(\) => void runMutation\("disconnect"\)\}[\s\S]*?<\/button>/
  );
  const cancelButton = page.match(
    /onClick=\{\(\) => navigate\(auth\?\.isAuthenticated \? dashboardPath : joinPath\)\}[\s\S]*?<\/button>/
  );
  assert.ok(disconnectButton);
  assert.ok(cancelButton);
  assert.match(disconnectButton[0], /border-red-600/);
  assert.match(disconnectButton[0], /text-red-700/);
  assert.match(disconnectButton[0], /focus-visible:outline-red-600/);
  assert.match(disconnectButton[0], /dark:text-red-300/);
  assert.doesNotMatch(disconnectButton[0], /bg-gradient-to-r/);
  assert.match(cancelButton[0], /text-slate-600/);
  assert.doesNotMatch(cancelButton[0], /text-red-|border-red-/);
  assert.match(cancelButton[0], /focus-visible:outline-slate-500/);
});
