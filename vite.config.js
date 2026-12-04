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
  plugins: [react(), languageTablePreload(), uiManifestPlugin({ version }), e2ePages()],
  // NOYAU_BASE=/noyau/ pour la démo GitHub Pages (npm run build:demo) ; "/" partout ailleurs.
  base: process.env.NOYAU_BASE || "/",
  define: { __NOYAU_VERSION__: JSON.stringify(version) },
  // Cache propre à chaque copie : node_modules est partagé entre worktrees, et un cache commun réécrit par un autre serveur casse les imports en cours.
  cacheDir: path.join(repo, ".data/vite"),
  server: { fs: { allow: [repo] }, watch: { ignored: ["**/.data/**", "**/.noyau-worktrees/**", "**/.claude/worktrees/**", "**/dist-site/**", "**/apps/desktop/app/dist/**"] } },
  build: { sourcemap: false, outDir: path.join(repo, "dist"), emptyOutDir: true },
});
