/**
 * IC-05A — Vite / http-proxy handlers for the local `/api` boundary.
 * Extracted for behavioral tests without requiring a full Vite UI boot.
 */

import {
  buildLocalApiRedirectBlockedPayload,
  isUpstreamRedirectWithLocation,
  localBackendUnavailableMessage,
} from "./localApiIsolation.js";

/**
 * @param {{ apiBase?: string, proxyTarget: string }} opts
 */
export function createLocalApiProxyHandlers(opts) {
  const proxyTarget = opts.proxyTarget;
  const apiBase = opts.apiBase || "/api";

  return {
    /** http-proxy must not auto-pipe when we may replace redirect responses. */
    selfHandleResponse: true,
    followRedirects: false,

    onError(err, _req, res) {
      const message = localBackendUnavailableMessage(err, {
        apiBase,
        proxyTarget,
      });
      // eslint-disable-next-line no-console
      console.error(`[ic05a] ${message}`);
      if (res && !res.headersSent && typeof res.writeHead === "function") {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "local_backend_unavailable",
            message,
            proxyTarget,
          })
        );
      }
    },

    /**
     * @param {import('http').IncomingMessage} proxyRes
     * @param {import('http').IncomingMessage} _req
     * @param {import('http').ServerResponse} res
     */
    onProxyRes(proxyRes, _req, res) {
      const status = proxyRes.statusCode || 0;
      if (isUpstreamRedirectWithLocation(status, proxyRes.headers)) {
        // Drain upstream; do not forward Location to the browser.
        proxyRes.resume();
        if (!res.headersSent) {
          const payload = buildLocalApiRedirectBlockedPayload({
            status,
            proxyTarget,
          });
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        }
        return;
      }

      if (res.headersSent) {
        proxyRes.resume();
        return;
      }

      res.writeHead(status, proxyRes.headers);
      proxyRes.pipe(res);
    },
  };
}
