/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// src/config/networks.ts's endpoints, as origins (this file cannot import the app's modules).
// The sandbox's RPC is the build's VITE_RPC_URL (checkEnv requires it), and it runs no gnoweb and no indexer.
interface Net { rpc: string; indexer: string | null; gnoweb: string | null }
const NETS: Partial<Record<string, Net>> = {
  onyx: { rpc: "https://rpc.onyx.testnets.gno.land:443", indexer: "https://indexer.onyx.testnets.gno.land", gnoweb: "https://onyx.testnets.gno.land" },
  mainnet: { rpc: "https://rpc.gno.land:443", indexer: "https://indexer.gno.land", gnoweb: "https://gno.land" },
  local: { rpc: "http://127.0.0.1:26657", indexer: null, gnoweb: "http://127.0.0.1:8888" },
  sandbox: { rpc: "", indexer: null, gnoweb: null },
};
const WORLD = "r/nym-warren001/world/v1";

function netOf(key: string): Net {
  const n = NETS[key];
  if (!n) throw new Error(`VITE_WARREN_NETWORK must be onyx, mainnet, local or sandbox, not ${key}`);
  return n;
}

/** The no-JS fallback's link: the world's gnoweb page on this build's network; on the sandbox, which has none, no link. */
function noscriptLink(env: Record<string, string>, dev: boolean): Plugin {
  const net = netOf(env["VITE_WARREN_NETWORK"] ?? (dev ? "local" : "onyx"));
  const gnoweb = net.gnoweb === null ? null : env["VITE_GNOWEB_URL"] ?? net.gnoweb;
  if (gnoweb === null) {
    const text = '<p class="noscript">Warren needs JavaScript to play. The Warren sandbox has no gnoweb pages to walk instead.</p>';
    return { name: "warren-noscript", transformIndexHtml: (html) => html.replace(/<p class="noscript">[\s\S]*?<\/p>/u, text) };
  }
  const url = `${new URL(gnoweb).origin}/${WORLD}`;
  return { name: "warren-noscript", transformIndexHtml: (html) => html.replace("%WARREN_GNOWEB_WORLD%", url) };
}

/**
 * The social card's address. Link previews want an absolute og:image, so a
 * build that names where it is hosted (VITE_WARREN_SITE_URL) gets one, with
 * og:url beside it; without it the card stays a path on whatever host serves it.
 */
function siteUrl(env: Record<string, string>): Plugin {
  const site = (env["VITE_WARREN_SITE_URL"] ?? "").replace(/\/+$/u, "");
  return {
    name: "warren-site-url",
    transformIndexHtml: (html) => site === "" ? html : html
      .replace('content="/brand/social.png"', `content="${site}/brand/social.png"`)
      .replace('<meta property="og:type"', `<meta property="og:url" content="${site}/" />\n    <meta property="og:type"`),
  };
}

/**
 * The Content-Security-Policy (docs/design-web.md §3.12). Production builds
 * carry it as a <meta>, and emit `_headers` (Netlify / Cloudflare Pages
 * format) with it as a header plus what a <meta> cannot say: frame-ancestors,
 * X-Frame-Options, nosniff, the referrer and opener policies. `vite preview`
 * sends the same headers. Dev builds skip it: Vite's dev server injects
 * inline scripts.
 *
 * Trusted Types: the app writes no HTML from strings (no innerHTML, no
 * dangerouslySetInnerHTML; scripts/no-html-sinks.mjs checks), so every DOM
 * XSS sink is closed outright with no policy allowed.
 */
function policies(env: Record<string, string>): { meta: string; header: string; headers: Record<string, string> } {
  const net = netOf(env["VITE_WARREN_NETWORK"] ?? "onyx");
  const rpc = env["VITE_RPC_URL"] ?? net.rpc;
  const connect = ["'self'", new URL(rpc).origin, ...(net.indexer !== null ? [net.indexer] : [])];
  const base = [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
    `connect-src ${connect.join(" ")}`, "base-uri 'none'", "form-action 'none'", "object-src 'none'",
    "frame-src 'none'", "worker-src 'none'", "manifest-src 'self'", "media-src 'none'",
    "require-trusted-types-for 'script'", "trusted-types 'none'",
  ];
  const header = [...base, "frame-ancestors 'none'"].join("; ");
  return {
    meta: base.join("; "),
    header,
    headers: {
      "Content-Security-Policy": header,
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()",
    },
  };
}

function csp(env: Record<string, string>): Plugin {
  const p = policies(env);
  return {
    name: "warren-csp",
    apply: "build",
    transformIndexHtml: (html) => html.replace("<!--CSP-->", `<meta http-equiv="Content-Security-Policy" content="${p.meta}" />`),
    generateBundle() {
      const lines = Object.entries(p.headers).map(([k, v]) => `  ${k}: ${v}`);
      this.emitFile({ type: "asset", fileName: "_headers", source: `/*\n${lines.join("\n")}\n` });
    },
  };
}

/**
 * A production build names its network: without VITE_WARREN_NETWORK it would
 * quietly be some other network's build at the address it is deployed to.
 * VITE_WARREN_TWIN_URL, when set, must be an absolute http(s) address.
 */
function checkEnv(env: Record<string, string>, build: boolean): void {
  if (build && (env["VITE_WARREN_NETWORK"] ?? "") === "") {
    throw new Error("VITE_WARREN_NETWORK is required for a production build: mainnet, onyx, local or sandbox, as in `VITE_WARREN_NETWORK=onyx npm run build` (web/README.md, \"Configure the network\")");
  }
  // the sandbox is hosted wherever its operator puts it: the build names it, and reads its chain id from it at boot
  if (env["VITE_WARREN_NETWORK"] === "sandbox" && !/^https?:\/\/[^/@\s]+(?:\/\S*)?$/.test(env["VITE_RPC_URL"] ?? "")) {
    throw new Error("VITE_RPC_URL is required for a sandbox build: the sandbox's address, as in `VITE_WARREN_NETWORK=sandbox VITE_RPC_URL=https://sandbox.example npm run build` (web/README.md, \"Build for the sandbox\")");
  }
  const site = env["VITE_WARREN_SITE_URL"] ?? "";
  if (site !== "" && !/^https:\/\/[^/@\s"]+\/?$/.test(site)) {
    throw new Error(`VITE_WARREN_SITE_URL must be an https origin, as in https://warren.example, not ${site}`);
  }
  const twin = env["VITE_WARREN_TWIN_URL"] ?? "";
  if (twin !== "" && !/^https?:\/\/[^/@\s]+(?:\/\S*)?$/.test(twin)) {
    throw new Error(`VITE_WARREN_TWIN_URL must be an absolute http(s) address, not ${twin}`);
  }
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  checkEnv(env, command === "build");
  const { headers } = policies(env);
  return {
    plugins: [react(), csp(env), noscriptLink(env, command === "serve"), siteUrl(env)],
    // The signer's chain libraries (loaded only when a visitor starts to play)
    // import Node's `crypto` for one function and read `global`
    // (docs/design-web.md §3.2, §4.1).
    resolve: {
      alias: { crypto: fileURLToPath(new URL("../packages/session-signer/src/shims/crypto.ts", import.meta.url)) },
    },
    define: { global: "globalThis" },
    // A second dev server of this app (the e2e suite runs two) needs a cache, and a Vite lock, of its own.
    cacheDir: process.env["WARREN_VITE_CACHE_DIR"] ?? "node_modules/.vite",
    server: { port: Number(process.env["WARREN_APP_PORT"] ?? "5181"), strictPort: true, host: "127.0.0.1" },
    preview: { port: Number(process.env["WARREN_APP_PORT"] ?? "5181"), strictPort: true, host: "127.0.0.1", headers },
    build: { target: "es2022", sourcemap: true, assetsInlineLimit: 0 },
    test: {
      include: ["src/**/*.test.{ts,tsx}", "test/**/*.test.{ts,tsx}"],
      environment: "node",
    },
  };
});
