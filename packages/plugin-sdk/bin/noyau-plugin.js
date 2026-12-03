#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// noyau-plugin validate|pack|dev [dossier] : vérifier un plugin, en faire une archive .tgz, l'essayer sans Noyau.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ASSET_DIRS, ASSET_EXTENSIONS, MANIFEST_FILE, checkAssets, validateManifest } from "../manifest.js";
import { testPlugin } from "../index.js";

const [command, ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(rest.filter((arg) => arg.startsWith("--")).map((arg) => { const [key, ...value] = arg.slice(2).split("="); return [key, value.join("=") || true]; }));
const dir = path.resolve(rest.find((arg) => !arg.startsWith("--")) || ".");

// Images under ui/ and assets/, checked like Noyau does at install (noyau:asset).
function packageImages() {
  const found = [];
  const walk = (folder, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory() && entry.name !== "node_modules") walk(full, `${rel}/${entry.name}`);
      else if (entry.isFile() && ASSET_EXTENSIONS.test(entry.name)) {
        const head = Buffer.alloc(16); const handle = fs.openSync(full, "r");
        try { fs.readSync(handle, head, 0, 16, 0); } finally { fs.closeSync(handle); }
        found.push({ path: `${rel}/${entry.name}`, bytes: fs.statSync(full).size, head });
      }
    }
  };
  for (const folder of ASSET_DIRS) if (fs.lstatSync(path.join(dir, folder), { throwIfNoEntry: false })?.isDirectory()) walk(path.join(dir, folder), folder);
  return found;
}

function check() {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), "utf8")); }
  catch (error) { console.error(`${MANIFEST_FILE} illisible : ${error.message}`); process.exit(1); }
  // Local check only: Noyau itself allows the reserved prefix solely for packages of the signed catalogue hosted under getnoyau.
  const official = flags.official === true || [raw?.homepage, raw?.repository].some((url) => typeof url === "string" && url.startsWith("https://github.com/getnoyau/"));
  const { ok, errors, warnings, manifest } = validateManifest(raw, { official });
  for (const warning of warnings) console.warn(`attention : ${warning}`);
  if (!ok) { for (const error of errors) console.error(`erreur : ${error}`); process.exit(1); }
  if (manifest.server && !fs.existsSync(path.join(dir, manifest.server))) { console.error(`erreur : ${manifest.server} introuvable.`); process.exit(1); }
  for (const view of manifest.contributes.views || []) if (view.entry && !fs.existsSync(path.join(dir, view.entry))) { console.error(`erreur : ${view.entry} introuvable.`); process.exit(1); }
  const imageErrors = checkAssets(packageImages());
  if (imageErrors.length) { for (const error of imageErrors) console.error(`erreur : ${error}`); process.exit(1); }
  return manifest;
}

if (command === "validate") {
  const manifest = check();
  console.log(`${manifest.name} ${manifest.version} : manifest valide.`);
} else if (command === "pack") {
  const manifest = check();
  const out = path.resolve(flags.out || `${manifest.id}-${manifest.version}.tgz`);
  const result = spawnSync("tar", ["-czf", out, "--exclude=.git", "--exclude=*.tgz", "-C", dir, "."], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
  console.log(`Archive prête : ${out} (Administration > Plugins > Installer > Archive).`);
} else if (command === "dev") {
  const manifest = check();
  if (!manifest.server) { console.log("Pas de code serveur : rien à lancer."); process.exit(0); }
  const definition = (await import(pathToFileURL(path.join(dir, manifest.server)).href)).default;
  const settings = Object.fromEntries((manifest.contributes.settings || []).filter((item) => item.type !== "secret").map((item) => [item.key, item.default ?? null]));
  const bench = testPlugin(definition, { settings, permissions: manifest.permissions });
  const [kind, name] = String(flags.call || "").split(":");
  if (!kind) {
    for (const table of ["tools", "routes", "actions", "views", "widgets", "hooks"]) console.log(`${table} : ${Object.keys(definition[table] || {}).join(", ") || "-"}`);
    console.log("Essayer : noyau-plugin dev --call=tool:nom --args='{\"cle\":1}'");
  } else {
    const args = flags.args ? JSON.parse(flags.args) : {};
    const result = kind === "route" ? await bench.route(args.method || "GET", name, args) : await bench[kind](name, args);
    console.log(JSON.stringify(result, null, 2));
  }
} else {
  console.log("Usage : noyau-plugin validate|pack|dev [dossier] [--official] [--out=fichier.tgz] [--call=tool:nom --args='{}']");
  process.exit(command ? 1 : 0);
}
