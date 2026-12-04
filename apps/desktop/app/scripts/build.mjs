// SPDX-License-Identifier: AGPL-3.0-only
// node scripts/build.mjs win|mac|linux : paquets dans apps/desktop/app/dist, à la version de Noyau.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2];
const flags = { win: "--win", mac: "--mac", linux: "--linux" };
if (!flags[target]) { console.error("Usage : node scripts/build.mjs win|mac|linux"); process.exit(2); }

// The Noyau Connect end-to-end channel is shared with the server and the mobile app: packaged as an ES module folder.
const shared = path.join(app, "shared");
fs.rmSync(shared, { recursive: true, force: true });
fs.mkdirSync(shared);
for (const name of ["noyau-home-protocol.js", "noyau-home-e2e.js", "noyau-home-e2e-channel.js"]) fs.copyFileSync(path.join(app, "../../../packages/shared", name), path.join(shared, name));
fs.writeFileSync(path.join(shared, "package.json"), `${JSON.stringify({ type: "module" })}\n`);

const version = JSON.parse(fs.readFileSync(path.join(app, "../../../package.json"), "utf8")).version;
const builder = path.join(app, "node_modules", ".bin", process.platform === "win32" ? "electron-builder.cmd" : "electron-builder");
const result = spawnSync(builder, [flags[target], "--config", "electron-builder.config.cjs", "--publish", "never", `-c.extraMetadata.version=${version}`, ...process.argv.slice(3)], { cwd: app, stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
