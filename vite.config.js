import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import viteCompression from "vite-plugin-compression";
import { visualizer } from "rollup-plugin-visualizer";
import {
  DEFAULT_DEV_PROXY_TARGET,
  assertSafeDevProxyTarget,
  assertSafeLocalBackendBase,
  assertSafeProductionBackendBase,
  resolveApiIsolationKind,
} from "./src/lib/localApiIsolation.js";
import { createLocalApiProxyHandlers } from "./src/lib/localApiProxy.js";
import {
  injectLocalKeycloakConnectSrc,
  shouldApplyLocalKeycloakCsp,
} from "./src/lib/localCsp.js";

const shouldAnalyze = process.env.ANALYZE === "true";

/**
 * Local M4-C3 CSP exception. Production HTML/nginx policy is unchanged.
 */
function localKeycloakCsp(enabled) {
  return {
    name: "m4c3-local-keycloak-csp",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!enabled) return html;
        return injectLocalKeycloakConnectSrc(html);
      },
    },
  };
}

/**
 * Inject a preload for the public Hero LIGHT logo (static asset under public/).
 */
function preloadHeroLightLogo() {
  const HREF = "/assets/brand/web3edu-logo-primary-light-v2.0.png";
  const preloadTag = (href) =>
    `<link rel="preload" as="image" href="${href}" fetchpriority="high" />`;

  return {
    name: "preload-hero-light-logo",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (html.includes(HREF) && html.includes('rel="preload"')) {
          return html;
        }
        return html.replace(/\n?\s*<\/head>/i, `\n    ${preloadTag(HREF)}\n  </head>`);
      },
    },
  };
}

const REACT_VENDOR_PACKAGES = new Set([
  "react",
  "react-dom",
  "react-router",
  "react-router-dom",
  "scheduler",
]);

const WEB3_VENDOR_PACKAGES = new Set([
  "wagmi",
  "viem",
  "ethers",
  "@rainbow-me/rainbowkit",
]);

const getPackageName = (id) => {
  const parts = id.split("node_modules/");
  if (parts.length < 2) return null;
  const pkgPath = parts[parts.length - 1];
  const segments = pkgPath.split("/");
  if (!segments[0]) return null;
  if (segments[0].startsWith("@") && segments[1]) return `${segments[0]}/${segments[1]}`;
  return segments[0];
};

export default defineConfig(({ command, mode, isPreview }) => {
  // loadEnv reads .env / .env.local / .env.[mode] / .env.[mode].local into a plain object.
  // Prefix '' is required so non-VITE_ keys like DEV_PROXY_TARGET are included (Vite does not
  // put those on process.env during config evaluation by default).
  const env = loadEnv(mode, process.cwd(), "");

  // Isolation follows Vite execution context, not mode-name alone:
  // any `vite`/`vite dev` serve (including `--mode production`) is local;
  // `vite build` and `vite preview` use production rules.
  const isolationKind = resolveApiIsolationKind({
    COMMAND: command,
    IS_PREVIEW: isPreview === true,
    MODE: mode,
  });
  const localMode = isolationKind === "local";

  const configuredProxyTarget =
    typeof env.DEV_PROXY_TARGET === "string" ? env.DEV_PROXY_TARGET.trim() : "";
  const configuredBackendUrl =
    typeof env.VITE_BACKEND_URL === "string" ? env.VITE_BACKEND_URL.trim() : "";

  let devProxyTarget = configuredProxyTarget || DEFAULT_DEV_PROXY_TARGET;
  if (localMode) {
    devProxyTarget = assertSafeDevProxyTarget(devProxyTarget);
    if (configuredBackendUrl) {
      assertSafeLocalBackendBase(configuredBackendUrl);
    }
  } else if (configuredBackendUrl) {
    assertSafeProductionBackendBase(configuredBackendUrl);
  }

  const proxyHandlers = createLocalApiProxyHandlers({
    apiBase: configuredBackendUrl || "/api",
    proxyTarget: devProxyTarget,
  });

  return {
  base: "/",
  // Keep build-time isolation kind aligned with runtime resolver inputs.
  define: {
    "import.meta.env.VITE_API_ISOLATION_KIND": JSON.stringify(isolationKind),
  },
  plugins: [
    react(),
    localKeycloakCsp(
      shouldApplyLocalKeycloakCsp({
        command,
        isPreview: isPreview === true,
        localValidationFlag: env.VITE_M4C3_LOCAL_VALIDATION,
      })
    ),
    preloadHeroLightLogo(),
    viteCompression({
      algorithm: "gzip",
      ext: ".gz",
      deleteOriginFile: false,
    }),
    viteCompression({
      algorithm: "brotliCompress",
      ext: ".br",
      deleteOriginFile: false,
    }),
    shouldAnalyze &&
      visualizer({
        filename: "dist/stats.html",
        open: false,
        gzipSize: true,
        brotliSize: true,
        template: "treemap",
      }),
  ].filter(Boolean),

  // Stop dependency optimizer from touching dao-invite or dist
  optimizeDeps: {
    exclude: [
      "@metamask/sdk",
      "@react-native-async-storage/async-storage",
      "dao-invite"
    ]
  },

  // Rollup cannot use wildcards → Just ignore the folder name
  build: {
    // Keep warning signal useful: still warns on large chunks, but avoids noise
    chunkSizeWarningLimit: 700,

    // Use esbuild to strip console statements in production (faster than terser)
    minify: 'esbuild',
    esbuild: {
      drop: ['console', 'debugger'],  // Remove console.* and debugger statements
    },

    modulePreload: {
      resolveDependencies: (_filename, deps) =>
        deps.filter((dep) => !dep.includes("vendor-web3"))
    },
    rollupOptions: {
      external: ["dao-invite"],
      output: {
        manualChunks(id) {
          if (id.includes("vite/preload-helper")) return "vendor-react";
          if (!id.includes("node_modules")) return;
          const pkg = getPackageName(id);
          if (!pkg) return;

          // Keep React/runtime internals in the public entry vendor chunk.
          if (REACT_VENDOR_PACKAGES.has(pkg)) return "vendor-react";

          // Shared keccak used by public address normalize AND by viem/ethers.
          // Must NOT land inside vendor-web3 or the public entry will import that chunk.
          // Do not put @noble/curves here — that would pull web3 curve code onto `/`.
          if (pkg === "@noble/hashes") return "vendor-noble";

          // Keep wallet/web3 dependencies split so only web3 routes request them.
          if (WEB3_VENDOR_PACKAGES.has(pkg)) return "vendor-web3";
        }
      }
    }
  },

  // Ensure Vite dev server ignores all files inside these folders
  server: {
    // Matches Keycloak Valid redirect URI and .env.development.local (localhost:5173).
    port: 5173,
    strictPort: true,
    watch: {
      ignored: [
        "**/dao-invite/**",
        "**/dist/**"
      ]
    },
    proxy: {
      "/api": {
        target: devProxyTarget,
        changeOrigin: true,
        // Local isolation uses loopback HTTP; secure:false keeps :8092 working.
        secure: false,
        followRedirects: proxyHandlers.followRedirects,
        selfHandleResponse: proxyHandlers.selfHandleResponse,
        rewrite: (path) => path.replace(/^\/api/, ""),
        configure: (proxy) => {
          proxy.on("error", proxyHandlers.onError);
          proxy.on("proxyRes", proxyHandlers.onProxyRes);
        },
      }
    }
  },

  // Prevent import resolution for SDK modules
  resolve: {
    alias: {
      "dao-invite": false,
      "@react-native-async-storage/async-storage": false
    }
  }
  };
});
