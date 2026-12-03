// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { uiManifestPlugin } from "./scripts/ui-manifest.mjs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Les tables de langue sont des chunks à part : leurs adresses passent dans une balise meta,
// que public/theme-boot.js lit pour précharger la bonne table en même temps que l'application.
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

export default defineConfig({
  plugins: [react(), languageTablePreload(), uiManifestPlugin({ version })],
  // NOYAU_BASE=/noyau/ pour la démo GitHub Pages (npm run build:demo) ; "/" partout ailleurs.
  base: process.env.NOYAU_BASE || "/",
  define: { __NOYAU_VERSION__: JSON.stringify(version) },
  // Cache propre à chaque copie : node_modules est partagé entre worktrees, et un cache commun réécrit par un autre serveur casse les imports en cours.
  cacheDir: ".data/vite",
  server: { watch: { ignored: ["**/.data/**", "**/.noyau-worktrees/**", "**/.claude/worktrees/**", "**/dist-site/**", "**/desktop/app/dist/**"] } },
  build: { sourcemap: false },
});
