// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { uiManifestPlugin } from "./scripts/ui-manifest.mjs";
import { firstTexts, waitForTexts } from "./scripts/first-texts.mjs";
import { CODE_TEXTS, englishKeys } from "./packages/shared/message-keys.js";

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
          const lang = chunk.type === "chunk" && /[\\/]src[\\/]locales[\\/](\w+)\.first\.js$/.exec(chunk.facadeModuleId || "")?.[1];
          if (lang) tables[lang] = base + chunk.fileName;
        }
        return [{ tag: "meta", attrs: { name: "noyau-language-tables", content: JSON.stringify(tables) }, injectTo: "head-prepend" }];
      },
    },
  };
}

// English texts written in the code, shown through tr(variable): their keys go into each table, so they are translated
// from the first display. Every quoted part of a line counts; one that is no catalog text is dropped.
const CODE = ["apps/web/src", "packages/shared", "apps/server", "apps/runner"];
let codeTexts = null;
function codeTextKeys(english) {
  if (!codeTexts) {
    codeTexts = new Set();
    for (const directory of CODE) {
      for (const file of readdirSync(path.join(repo, directory), { recursive: true })) {
        if (!/\.(js|mjs|jsx)$/.test(file) || /\.test\.|node_modules/.test(file)) continue;
        for (const line of readFileSync(path.join(repo, directory, file), "utf8").split("\n")) {
          for (const quote of ['"', "'", "`"]) for (const part of line.split(quote).slice(1, -1)) codeTexts.add(part.split("|")[0]);
        }
      }
    }
  }
  return Object.fromEntries([...englishKeys(english)].filter(([text]) => codeTexts.has(text)));
}

// Keys not translated yet take their English text here: the app then starts with a single language table.
// The build cuts each table in two: "?first" holds the texts of the first bundle, "?rest" the others.
// In dev "?first" is the whole table, because a test page can start from any module.
const LOCALES = path.join(repo, "apps/web/src/locales");
const TABLE_PART = /^\.\/locales\/(\w+)\.json\?(first|rest)$/;
export function completeLanguageTables() {
  let isBuild = false;
  let first = null;
  return {
    name: "noyau-complete-language-tables",
    enforce: "pre",
    configResolved(config) { isBuild = config.command === "build"; },
    resolveId(specifier) {
      const [, language, part] = TABLE_PART.exec(specifier) || [];
      // The query keeps the dev dependency scan from opening a file that only exists here.
      return language ? path.join(LOCALES, `${language}.${part}.js${isBuild ? "" : "?table"}`) : null;
    },
    load(moduleId) {
      const id = moduleId.split("?")[0];
      const [language, part, extension] = path.basename(id).split(".");
      if (path.dirname(id) !== LOCALES || extension !== "js") return null;
      const read = (name) => { const file = path.join(LOCALES, `${name}.json`); this.addWatchFile(file); return JSON.parse(readFileSync(file, "utf8")); };
      const english = read("en");
      const isEnglish = language === "en";
      const table = isEnglish ? english : { ...english, ...read(language) };
      const texts = isEnglish ? {} : codeTextKeys(english);
      const asModule = (value) => ({ code: `export default JSON.parse(${JSON.stringify(JSON.stringify(value))});`, map: null });
      if (!isBuild) return asModule(part === "rest" ? {} : { ...table, [CODE_TEXTS]: texts });
      first ||= firstTexts(path.join(repo, "apps/web/src/main.jsx"), english, new Map(englishKeys(english)));
      const isWanted = part === "first" ? (known) => known : (known) => !known;
      const kept = Object.fromEntries(Object.entries(table).filter(([key]) => isWanted(first.keys.has(key))));
      return asModule({ ...kept, [CODE_TEXTS]: Object.fromEntries(Object.entries(texts).filter(([text]) => isWanted(Object.hasOwn(first.texts, text)))) });
    },
  };
}

// Views loaded on demand wait for the second language table (built app only: dev loads whole tables).
const I18N = path.join(repo, "apps/web/src/i18n.js");
function lazyViewsWaitForTexts() {
  return {
    name: "noyau-lazy-views-wait-for-texts",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.startsWith(path.join(repo, "apps/web/src/")) || !/\.jsx?$/.test(file) || file === I18N) return null;
      const gated = waitForTexts(code, I18N);
      return gated && { code: gated, map: null };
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
        // Vite's page in place of the version would read as a server that is gone.
        if (request.url?.split("?")[0] === "/version.json") { response.setHeader("Content-Type", "application/json"); response.end("{}"); return; }
        if (!request.url?.startsWith("/e2e/")) return next();
        const pathname = request.url.split("?")[0];
        if (pathname.endsWith(".html")) {
          const file = path.join(repo, pathname);
          try {
            // Scripts by the address Vite gives their module: React refresh imports it by that one, and a second address would run the page twice.
            const source = readFileSync(file, "utf8").replaceAll('src="/e2e/', `src="/@fs${path.join(repo, "e2e")}/`);
            const html = await server.transformIndexHtml(request.url, source);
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

// Everything loaded before the first paint goes into one chunk: Rolldown otherwise splits it into about 110 small files, which compress worse.
// The entry stays outside, so index.html and ui-manifest.json still name a single entry script.
const ENTRY = /\/apps\/web\/(index\.html|src\/main\.jsx)/;
const initialChunk = { name: "app", tags: ["$initial"], test: (id) => !ENTRY.test(id) };

// Vite 7's default browsers, kept on purpose: Vite 8's rewrite `max-width` media queries to a range syntax that Safari before 16.4 ignores.
const BROWSERS = ["chrome107", "edge107", "firefox104", "safari16"];

// The page a server gives before sign-in does not carry the version (apps/web/src/app-version.js); apps, demo and dev do.
const isServedToStrangers = process.argv.includes("build") && !process.env.VITE_NOYAU_BUNDLED && !process.env.VITE_NOYAU_DEMO;

export default defineConfig({
  root: path.join(repo, "apps/web"),
  plugins: [react(), languageTablePreload(), completeLanguageTables(), lazyViewsWaitForTexts(), uiManifestPlugin({ version }), e2ePages()],
  // NOYAU_BASE=/noyau/ for the GitHub Pages demo (npm run build:demo); "/" everywhere else.
  base: process.env.NOYAU_BASE || "/",
  define: { __NOYAU_VERSION__: JSON.stringify(isServedToStrangers ? "" : version) },
  // Cache per checkout: node_modules is shared between worktrees, and a common cache rewritten by another server breaks in-flight imports.
  cacheDir: path.join(repo, ".data/vite"),
  server: { fs: { allow: [repo] }, watch: { ignored: ["**/.data/**", "**/.noyau-worktrees/**", "**/.claude/worktrees/**", "**/dist-site/**", "**/apps/desktop/app/dist/**"] } },
  build: { target: BROWSERS, sourcemap: false, outDir: path.join(repo, "dist"), emptyOutDir: true, rolldownOptions: { output: { codeSplitting: { groups: [initialChunk] } } } },
});
