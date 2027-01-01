#!/usr/bin/env node
// Builds the self-contained npm package of @getnoyau/plugin-sdk: packages/plugin-sdk with the shared manifest validator inlined.
//   node scripts/pack-plugin-sdk.mjs --out <dir> [--tag plugin-sdk-vX.Y.Z]
// --tag fails when the tag does not name the package version, so a release can never publish another version.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainScript } from "./main-script.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SDK = path.join(root, "packages", "plugin-sdk");
export const SDK_FILES = ["index.js", "blocks.js", "offline.js", "page.js", "manifest.js", "bin/", "README.md", "LICENSE"];
export const SDK_TAG_PREFIX = "plugin-sdk-v";

export async function sdkPackage() {
  const base = JSON.parse(await fs.readFile(path.join(SDK, "package.json"), "utf8"));
  return {
    ...base,
    exports: { ...base.exports, "./manifest": "./manifest.js" },
    files: SDK_FILES,
    keywords: ["noyau", "plugin", "sdk", "ai-agents"],
    repository: { type: "git", url: "git+https://github.com/getnoyau/noyau.git", directory: "packages/plugin-sdk" },
    homepage: "https://github.com/getnoyau/noyau/tree/main/packages/plugin-sdk#readme",
    bugs: { url: "https://github.com/getnoyau/noyau/issues" },
    publishConfig: { access: "public", provenance: true },
  };
}

export async function inlinedManifest() {
  const read = (name) => fs.readFile(path.join(root, "packages", "shared", name), "utf8");
  // Version comparison has a file of its own for the web app's first load; the SDK gets a single file.
  const versions = (await read("versions.js")).replace(/^(?:\/\/.*\n)+/, "").trim();
  const manifest = (await read("plugin-manifest.js")).replace('import { compareVersions, parseVersion } from "./versions.js";\n\nexport { compareVersions, parseVersion };\n', () => `${versions}\n\n`);
  if (/^\s*import\s/m.test(manifest)) throw new Error("packages/shared/plugin-manifest.js must stay free of other imports to be inlined in the SDK.");
  // The app's source carries the AGPL line in the public repository; the copy shipped in the SDK is MIT like the rest of the package.
  return `// SPDX-License-Identifier: MIT\n${manifest.replace(/^\/\/ SPDX-License-Identifier:.*\n/, "")}`;
}

export async function packPluginSdk(out, { tag } = {}) {
  const pkg = await sdkPackage();
  if (tag !== undefined && tag !== `${SDK_TAG_PREFIX}${pkg.version}`) throw new Error(`Tag ${tag} does not match ${pkg.name} ${pkg.version} (expected ${SDK_TAG_PREFIX}${pkg.version}).`);
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  for (const entry of SDK_FILES) {
    const name = entry.replace(/\/$/, "");
    await fs.cp(path.join(SDK, name), path.join(out, name), { recursive: true });
  }
  await fs.writeFile(path.join(out, "manifest.js"), await inlinedManifest());
  await fs.writeFile(path.join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  return pkg;
}

if (isMainScript(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const out = option("--out");
  if (!out) { console.error("Usage: pack-plugin-sdk.mjs --out <dir> [--tag plugin-sdk-vX.Y.Z]"); process.exit(1); }
  try {
    const pkg = await packPluginSdk(path.resolve(out), { tag: option("--tag") });
    console.log(`${pkg.name}@${pkg.version} ready in ${out}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
