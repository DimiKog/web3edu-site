# Local Web3Edu API isolation (IC-05A)

Local development and E2E must never silently send Web3Edu **application** API
requests to production (`web3edu-api.dimikog.org`).

This does **not** block intentional external services such as Keycloak, Edu-Net
RPC, Blockscout, or IPFS gateways.

## Mode handling

Isolation follows the **Vite execution context**, not the `--mode` name alone:

| Vite execution | Isolation |
|---|---|
| `vite` / `npm run dev` (any `--mode`, including `production`) | **Local** |
| `npm run dev -- --mode e2e` | **Local** |
| Custom-mode development server | **Local** |
| `vite build` / `vite build --mode e2e` | **Production** rules |
| `vite preview` (intentional production preview) | **Production** rules |

Build-time validation and browser runtime agree via `resolveApiIsolationKind()`
and the injected `import.meta.env.VITE_API_ISOLATION_KIND`.

**Node unit tests:** when Vite COMMAND/DEV/PROD are absent, the resolver uses a
documented production fallback so existing Node assertions keep working. That
path is not a browser context; ambiguous browser contexts fail closed instead
of silently selecting the production API.

## Local API base contract

| Setting | Allowed |
|---|---|
| `VITE_BACKEND_URL` (local serve) | **Only** `/api` (optional trailing slash) |
| `DEV_PROXY_TARGET` | Loopback absolute URL (default `http://127.0.0.1:8092`) |

Rejected in local serve: absolute API bases (including `http://localhost:5173/api`),
paths other than `/api`, `..` / encoded traversal, protocol-relative URLs, query
strings, and fragments.

Upstream for `/api` is configured only through `DEV_PROXY_TARGET`.

### Backend prepare_env dependency

`web3edu-backend` WA-01 / Local-01 `prepare_env` hints may still emit
`VITE_BACKEND_URL=http://localhost:5173/api`. That absolute form is **rejected**
by this frontend contract — change the hint (or local copy) to `/api` before
starting Vite. A backend follow-up should update `DEFAULT_FRONTEND_API_BASE`.

## Redirect handling

The local `/api` proxy sets `followRedirects: false` and **replaces** upstream
`3xx` responses that carry a `Location` header with
`502 local_api_redirect_blocked` JSON (Location is not forwarded). Production
redirect behavior is unchanged (no local proxy).

## Behavior matrix

| Frontend execution | `VITE_BACKEND_URL` | Result |
|---|---|---|
| Local serve | unset | `/api` |
| Local serve | `/api` | Accepted |
| Local serve | production host / absolute / traversal | **Rejected** |
| Production build / preview | from `.env.production` | Production API |
| Production build | inherited `/api` or loopback | **Rejected** |

## Safe local frontend

```bash
cd ~/Desktop/Web3Edu/web3edu-site-ic05a
cp .env.development.local.example .env.development.local
npm run dev
```

E2E mode:

```bash
cp .env.e2e.local.example .env.e2e.local
npm run dev -- --mode e2e
```

## Safe local backend (application-state isolation)

```bash
python3 scripts/local_ic/prepare_env.py
python3 scripts/local_ic/start_backend.py
```

That stack isolates SQLite, user metadata, and progression files under
`.e2e-local/`. It may still perform **read-only** Edu-Net RPC queries when
configured; that is not full infrastructure isolation.

## Resolver modules

- `src/lib/localApiIsolation.js` — policy helpers
- `src/lib/localApiProxy.js` — `/api` proxy error + redirect boundary
- `src/lib/web3eduBackend.js` — `getWeb3eduBackendUrl()`
