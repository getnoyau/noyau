// SPDX-License-Identifier: AGPL-3.0-only
// Live interface of the native apps (packages/shared/native-ui.js): the manifest of the current web build and its files, behind
// the API authentication so they travel the API's own channel (pinned LAN TLS or the Noyau Connect end-to-end tunnel).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import express from "express";
import { UI_MANIFEST_FILE, canonicalUiFiles, uiSignedPayload, validateUiManifest } from "../../packages/shared/native-ui.js";
import { writePrivate } from "./secret-box.js";

// This server's key for its live UI (ECDSA P-256): the app pins the public half and loads only what it signed.
export async function loadUiSigningKey(file) {
  const pem = await fs.readFile(file, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
  if (pem) return crypto.createPrivateKey(pem);
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  await writePrivate(file, privateKey.export({ type: "pkcs8", format: "pem" }));
  return privateKey;
}

export function signUiManifest(manifest, privateKey) {
  const signature = crypto.sign("sha256", Buffer.from(uiSignedPayload(manifest.files), "utf8"), privateKey).toString("hex");
  const publicKey = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64");
  return { ...manifest, signature, publicKey };
}

export function uiBundleRoutes({ distDir, signingKey = null }) {
  const router = express.Router();
  let cache = { key: "", manifest: null, byPath: new Map() };

  async function current() {
    const file = path.join(distDir, UI_MANIFEST_FILE);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return null;
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (key !== cache.key) {
      const manifest = validateUiManifest(JSON.parse(await fs.readFile(file, "utf8")));
      if (crypto.createHash("sha256").update(canonicalUiFiles(manifest.files)).digest("hex") !== manifest.id) throw new Error("Inconsistent UI manifest.");
      cache = { key, manifest: signingKey ? signUiManifest(manifest, signingKey) : manifest, byPath: new Map(manifest.files.map((item) => [item.path, item])) };
    }
    return cache;
  }

  router.get("/manifest", async (_request, response, next) => {
    try {
      response.set("Cache-Control", "no-store");
      const state = await current();
      if (!state) return response.status(404).json({ error: "The server interface is unavailable (build manifest missing).", code: "ui-manifest-missing" });
      response.json(state.manifest);
    } catch (error) { next(error); }
  });

  // One file of the manifest, checked against its sha256 before it leaves: a build swapped meanwhile answers 409.
  router.get("/file", async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store");
      const state = await current();
      const wanted = String(request.query.path || "");
      const entry = state?.byPath.get(wanted);
      if (!entry) return response.status(404).json({ error: "The file is not part of the current interface.", code: "ui-file-unknown" });
      const data = await fs.readFile(path.join(distDir, entry.path)).catch(() => null);
      if (!data || data.length !== entry.size || crypto.createHash("sha256").update(data).digest("hex") !== entry.sha256) {
        return response.status(409).json({ error: "The server interface is being updated.", code: "ui-build-changed" });
      }
      response.type("application/octet-stream").set("X-Noyau-Ui-Sha256", entry.sha256).send(data);
    } catch (error) { next(error); }
  });

  return router;
}
