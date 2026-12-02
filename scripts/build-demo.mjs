// SPDX-License-Identifier: AGPL-3.0-only
// Démo statique (données fictives) : node scripts/build-demo.mjs [--base /demo/] [--cname <domaine>] [--out dist-demo] ; build-site.mjs la place sous /demo/.
// Avec --cname : domaine personnalisé servi à la racine (base "/") et fichier CNAME écrit pour Pages.
// Mode démo forcé (VITE_NOYAU_DEMO=1), aucune requête vers un serveur, données fictives de src/demo.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const option = (name, fallback) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : fallback; };
const cname = option("--cname", process.env.NOYAU_DEMO_CNAME || "").trim().toLowerCase();
if (cname && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cname)) { console.error(`Domaine invalide : ${cname}`); process.exit(1); }
const base = (cname ? "/" : option("--base", process.env.NOYAU_BASE || "/noyau/")).replace(/^\/?/, "/").replace(/\/?$/, "/");
const out = path.resolve(root, option("--out", "dist-demo"));

const vite = spawnSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", out, "--emptyOutDir"], {
  cwd: root, stdio: "inherit", env: { ...process.env, NOYAU_BASE: base, VITE_NOYAU_DEMO: "1" },
});
if (vite.status !== 0) process.exit(vite.status || 1);

// Hors démo : service worker, photos du module courses (désactivé en démo), illustration aux droits incertains
// (même exclusion que l'export public), applis mobiles éventuellement déposées.
for (const rel of ["sw.js", "courses", "native-home-ca.cer", "backgrounds/castle-4k.webp"]) fs.rmSync(path.join(out, rel), { recursive: true, force: true });
for (const name of fs.readdirSync(out)) if (/\.(apk|aab|ipa)$/i.test(name)) fs.rmSync(path.join(out, name), { force: true });
// Public demo: English by default (search engines included), never the visitor's browser language;
// links from getnoyau.com pass the site language as ?lang=.
const indexFile = path.join(out, "index.html");
const description = "Try Noyau in your browser: a live demo with sample agents, projects and tasks. No install, no account.";
fs.writeFileSync(indexFile, fs.readFileSync(indexFile, "utf8")
  .replace(/<html lang="[a-z]+"/, '<html lang="en" data-default-lang="en"')
  .replace("<title>Noyau</title>", `<title>Noyau demo: Open WebUI for AI agents</title>\n    <meta name="description" content="${description}" />`));
// Pages sert 404.html pour une adresse inconnue : même application.
fs.copyFileSync(path.join(out, "index.html"), path.join(out, "404.html"));
fs.writeFileSync(path.join(out, ".nojekyll"), "");
if (cname) fs.writeFileSync(path.join(out, "CNAME"), `${cname}\n`);
console.log(`Démo statique prête dans ${path.relative(root, out)} (base ${base}${cname ? `, domaine ${cname}` : ""}).`);
