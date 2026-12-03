// SPDX-License-Identifier: AGPL-3.0-only
// The UI manifest lists what the app serves; Vite's own build manifest must not break it.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeUiManifest } from "./ui-manifest.mjs";

test("writeUiManifest skips Vite's .vite/manifest.json", async (t) => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ui-manifest-"));
  t.after(() => fs.rm(outDir, { recursive: true, force: true }));
  await fs.mkdir(path.join(outDir, "assets"));
  await fs.mkdir(path.join(outDir, ".vite"));
  await fs.writeFile(path.join(outDir, "index.html"), '<script type="module" crossorigin src="/assets/index-a1.js"></script>');
  await fs.writeFile(path.join(outDir, "assets/index-a1.js"), "export {};");
  await fs.writeFile(path.join(outDir, ".vite/manifest.json"), "{}");
  const manifest = await writeUiManifest({ outDir, bundleFiles: ["index.html", "assets/index-a1.js", ".vite/manifest.json"], version: "0.0.1" });
  assert.deepEqual(manifest.files.map(({ path: name }) => name), ["assets/index-a1.js", "index.html"]);
});
