// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { uiManifestPlugin } from "./scripts/ui-manifest.mjs";

const repo = import.meta.dirname;
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Language tables are separate chunks: their addresses go into a meta tag,
// which apps/web/public/theme-boot.js reads to preload the right table alongside the app.
function languageTablePreload() {
  let base = "/";
  return {
    name: "noyau-language-preload",
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        const tables = {};
        for (const chunk of Object.values(ctx.bundle)) {
          const lang = chunk.type === "chunk" && /[\\/]src[\\/]locales[\\/](\w+)\.json$/.exec(chunk.facadeModuleId || "")?.[1];
          if (lang) tables[lang] = base + chunk.fileName;
        }
        return [{ tag: "meta", attrs: { name: "noyau-language-tables", content: JSON.stringify(tables) }, injectTo: "head-prepend" }];
      },
    },
  };
}

// Keys not translated yet take their English text here: the app then starts with a single language table.
const LOCALES = path.join(repo, "apps/web/src/locales");
export function completeLanguageTables() {
  return {
    name: "noyau-complete-language-tables",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      if (path.dirname(file) !== LOCALES || path.basename(file) === "en.json" || !file.endsWith(".json")) return null;
      const english = path.join(LOCALES, "en.json");
      this.addWatchFile(english);
      return { code: JSON.stringify({ ...JSON.parse(readFileSync(english, "utf8")), ...JSON.parse(code) }), map: null };
    },
  };
}

// Test pages live in e2e/ at the repository root, outside the web app: served from there in dev.
function e2ePages() {
  return {
    name: "noyau-e2e-pages",
    apply: "serve",
    resolveId(id) {
      if (id.startsWith("/e2e/")) return path.join(repo, id.split("?")[0]);
      return null;
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (!request.url?.startsWith("/e2e/")) return next();
        const pathname = request.url.split("?")[0];
        if (pathname.endsWith(".html")) {
          const file = path.join(repo, pathname);
          try {
            const html = await server.transformIndexHtml(request.url, readFileSync(file, "utf8"));
            response.setHeader("Content-Type", "text/html; charset=utf-8");
            response.end(html);
            return;
          } catch {
            return next();
          }
        }
        request.url = `/@fs${path.join(repo, request.url)}`;
        next();
      });
    },
  };
}

export default defineConfig({
  root: path.join(repo, "apps/web"),
  plugins: [react(), languageTablePreload(), completeLanguageTables(), uiManifestPlugin({ version }), e2ePages()],
  // NOYAU_BASE=/noyau/ for the GitHub Pages demo (npm run build:demo); "/" everywhere else.
  base: process.env.NOYAU_BASE || "/",
  define: { __NOYAU_VERSION__: JSON.stringify(version) },
  // Cache per checkout: node_modules is shared between worktrees, and a common cache rewritten by another server breaks in-flight imports.
  cacheDir: path.join(repo, ".data/vite"),
  server: { fs: { allow: [repo] }, watch: { ignored: ["**/.data/**", "**/.noyau-worktrees/**", "**/.claude/worktrees/**", "**/dist-site/**", "**/apps/desktop/app/dist/**"] } },
  build: { sourcemap: false, outDir: path.join(repo, "dist"), emptyOutDir: true },
});
