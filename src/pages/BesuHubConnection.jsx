import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "react-oidc-context";
import PageShell from "../components/PageShell.jsx";
import { saveReturnUrl } from "../auth/oidcConfig.js";
import {
  getNativeBesuHubConnectionStatus,
  grantBesuHubConnection,
  revokeBesuHubConnection,
} from "../api/besuHubConnection.js";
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
  shouldShowUnresolvedRevocationConfirmation,
  statusFromServerPayload,
} from "../utils/besuHubConnectionFlow.js";

function getIdToken(auth) {
  const raw = auth?.user?.id_token;
  return typeof raw === "string" && raw.trim() ? raw : null;
}

export default function BesuHubConnection({ lang = "en" }) {
  const copy = getBesuHubConnectionCopy(lang);
  const isGR = lang === "gr";
  const auth = useAuth();
  const navigate = useNavigate();
  const dashboardPath = isGR ? "/dashboard-gr" : "/dashboard";
  const joinPath = isGR ? "/join-gr" : "/join";
  const idToken = getIdToken(auth);

  const [uiState, setUiState] = useState(NATIVE_CONNECTION_STATES.loading);
  const [permission, setPermission] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [signInError, setSignInError] = useState(false);
  const [revokedWhileUnresolved, setRevokedWhileUnresolved] = useState(false);
  const requestSeq = useRef(0);
  const pendingRef = useRef(false);

  const applyServerStatus = useCallback((payload) => {
    setPermission(payload?.permission ?? null);
    setUiState(statusFromServerPayload(payload));
    setActionError(null);
    setRevokedWhileUnresolved(false);
  }, []);

  const loadStatus = useCallback(
    async ({ signal } = {}) => {
      if (auth?.isLoading) {
        setUiState(NATIVE_CONNECTION_STATES.loading);
        return;
      }
      if (!auth?.isAuthenticated || !idToken) {
        setPermission(null);
        setUiState(NATIVE_CONNECTION_STATES.unauthenticated);
        return;
      }

      const seq = ++requestSeq.current;
      setUiState(NATIVE_CONNECTION_STATES.loading);
      try {
        const payload = await getNativeBesuHubConnectionStatus(idToken, { signal });
        if (seq !== requestSeq.current) return;
        applyServerStatus(payload);
      } catch (error) {
        if (error?.name === "AbortError" || seq !== requestSeq.current) return;
        setPermission(null);
        setRevokedWhileUnresolved(false);
        setUiState(classifyNativeConnectionError(error));
      }
    },
    [applyServerStatus, auth?.isAuthenticated, auth?.isLoading, idToken]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadStatus({ signal: controller.signal });
    return () => controller.abort();
  }, [loadStatus]);

  const startSignIn = async () => {
    saveReturnUrl(isGR ? "/integrations-gr/besu-hub" : "/integrations/besu-hub");
    setSignInError(false);
    try {
      if (typeof auth?.signinRedirect !== "function") {
        throw new Error("signin_unavailable");
      }
      await auth.signinRedirect();
    } catch {
      setSignInError(true);
    }
  };

  useEffect(() => {
    if (auth?.error) {
      setSignInError(true);
    }
  }, [auth?.error]);

  const runMutation = async (action) => {
    if (pendingRef.current || isPendingAction(pendingAction)) return;
    if (!idToken) {
      setUiState(NATIVE_CONNECTION_STATES.expired);
      return;
    }
    pendingRef.current = true;
    setPendingAction(action);
    setActionError(null);
    setRevokedWhileUnresolved(false);
    try {
      let revokePayload = null;
      if (action === "approve") {
        await grantBesuHubConnection(idToken);
      } else {
        try {
          revokePayload = await revokeBesuHubConnection(idToken);
        } catch (revokeError) {
          if (revokeError?.status !== 404 && revokeError?.reasonCode !== "connection_required") {
            throw revokeError;
          }
        }
      }
      try {
        const payload = await getNativeBesuHubConnectionStatus(idToken);
        applyServerStatus(payload);
      } catch (statusError) {
        if (
          action === "disconnect" &&
          classifyNativeConnectionError(statusError) === NATIVE_CONNECTION_STATES.unresolved
        ) {
          setPermission(null);
          setUiState(NATIVE_CONNECTION_STATES.unresolved);
          setActionError(null);
          setRevokedWhileUnresolved(
            shouldShowUnresolvedRevocationConfirmation({
              revokePayload,
              statusError,
            })
          );
          return;
        }
        throw statusError;
      }
    } catch (error) {
      const nextState = classifyNativeConnectionError(error);
      if (
        nextState === NATIVE_CONNECTION_STATES.expired ||
        nextState === NATIVE_CONNECTION_STATES.ineligible ||
        nextState === NATIVE_CONNECTION_STATES.unresolved ||
        nextState === NATIVE_CONNECTION_STATES.conflict
      ) {
        setUiState(nextState);
      } else {
        setActionError(copy.errorBody);
      }
    } finally {
      pendingRef.current = false;
      setPendingAction(null);
    }
  };

  const statusLabel =
    uiState === NATIVE_CONNECTION_STATES.active
      ? copy.statusActive
      : uiState === NATIVE_CONNECTION_STATES.revoked
        ? copy.statusRevoked
        : copy.statusNone;

  return (
    <PageShell>
      <div className="min-h-[70vh] flex flex-col items-center px-6 py-16 text-slate-900 dark:text-slate-100">
        <div className="w-full max-w-xl">
          <div className="flex items-center gap-3 mb-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#8A57FF] via-[#4ACBFF] to-[#FF67D2] shadow-md">
              <span className="text-xs font-bold text-white">BH</span>
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">{copy.title}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{copy.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate(dashboardPath)}
              className="ml-auto text-sm text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
            >
              {copy.back}
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white/80 dark:border-slate-700/50 dark:bg-slate-900/40 divide-y divide-slate-200/70 dark:divide-slate-700/50 shadow-sm backdrop-blur-sm">
            <div className="p-5">
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{copy.explanation}</p>
            </div>

            <div className="p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {copy.sharedHeading}
              </p>
              <ul className="mt-3 space-y-1 text-sm text-slate-800 dark:text-slate-100">
                {BESU_HUB_SHARED_FIELDS.map((field) => (
                  <li key={field}>{copy.sharedFields[field]}</li>
                ))}
              </ul>
              {permission ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  {copy.permissionLabel}: {permission}
                </p>
              ) : null}
            </div>

            <div className="p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {copy.statusHeading}
              </p>

              {uiState === NATIVE_CONNECTION_STATES.loading ? (
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{copy.loading}</p>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.unauthenticated ? (
                <div className="mt-2 space-y-3">
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.unauthenticated}</p>
                  {signInError ? (
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.signInErrorTitle}</p>
                      <p className="text-sm text-slate-700 dark:text-slate-200">{copy.signInErrorBody}</p>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void startSignIn()}
                    className="rounded-xl bg-gradient-to-r from-[#8A57FF] to-[#4ACBFF] px-4 py-2 text-sm font-semibold text-white"
                  >
                    {copy.signIn}
                  </button>
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.expired ? (
                <div className="mt-2 space-y-3">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.expiredTitle}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.expiredBody}</p>
                  {signInError ? (
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.signInErrorTitle}</p>
                      <p className="text-sm text-slate-700 dark:text-slate-200">{copy.signInErrorBody}</p>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void startSignIn()}
                    className="rounded-xl bg-gradient-to-r from-[#8A57FF] to-[#4ACBFF] px-4 py-2 text-sm font-semibold text-white"
                  >
                    {copy.signIn}
                  </button>
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.ineligible ? (
                <div className="mt-2 space-y-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.walletOnlyTitle}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.walletOnlyBody}</p>
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.unresolved ? (
                <div className="mt-2 space-y-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.unresolvedTitle}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.unresolvedBody}</p>
                  {revokedWhileUnresolved ? (
                    <div className="space-y-1 pt-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {copy.revokedWhileUnresolvedTitle}
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-200">
                        {copy.revokedWhileUnresolvedBody}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.conflict ? (
                <div className="mt-2 space-y-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.conflictTitle}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.conflictBody}</p>
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.error ? (
                <div className="mt-2 space-y-3">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{copy.errorTitle}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{copy.errorBody}</p>
                  <button
                    type="button"
                    onClick={() => void loadStatus()}
                    className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 dark:border-slate-600 dark:text-slate-100"
                  >
                    {copy.retry}
                  </button>
                </div>
              ) : null}

              {uiState === NATIVE_CONNECTION_STATES.none ||
              uiState === NATIVE_CONNECTION_STATES.active ||
              uiState === NATIVE_CONNECTION_STATES.revoked ? (
                <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">{statusLabel}</p>
              ) : null}

              {actionError ? (
                <p className="mt-3 text-sm text-red-600 dark:text-red-300">{actionError}</p>
              ) : null}
            </div>

            <div className="p-5 flex flex-wrap gap-3">
              {canApprove(uiState) ? (
                <button
                  type="button"
                  disabled={isPendingAction(pendingAction)}
                  onClick={() => void runMutation("approve")}
                  className="rounded-xl bg-gradient-to-r from-[#8A57FF] to-[#4ACBFF] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {pendingAction === "approve" ? copy.pendingApprove : copy.approve}
                </button>
              ) : null}
              {canDisconnect(uiState) ? (
                <button
                  type="button"
                  disabled={isPendingAction(pendingAction)}
                  onClick={() => void runMutation("disconnect")}
                  className="rounded-xl border border-red-600 bg-transparent px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-60 dark:border-red-400 dark:text-red-300 dark:hover:bg-red-950/40 dark:focus-visible:outline-red-400"
                >
                  {pendingAction === "disconnect" ? copy.pendingDisconnect : copy.disconnect}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => navigate(auth?.isAuthenticated ? dashboardPath : joinPath)}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 dark:text-slate-300 dark:hover:text-white dark:focus-visible:outline-slate-300"
              >
                {copy.cancel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
