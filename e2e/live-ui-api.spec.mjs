// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { uiSignedPayload } from "../shared/native-ui.js";

// Vrai serveur (dist/ construit) : l'interface de l'app passe par l'API authentifiée, jamais en accès libre.
test("the server UI manifest and files are served behind the API session only", async ({ browser }) => {
  test.setTimeout(120_000);
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n", ports: [5343, 5344] });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const page = await context.newPage();
    await page.goto(`${noyau.url}/version.json`);
    const anonymous = await page.evaluate(async () => [(await fetch("/api/mobile/ui/manifest")).status, (await fetch("/api/mobile/ui/file?path=index.html")).status]);
    expect(anonymous).toEqual([401, 401]);
    const result = await page.evaluate(async (token) => {
      const headers = { Authorization: `Bearer ${token}` };
      const manifest = await (await fetch("/api/mobile/ui/manifest", { headers })).json();
      const entry = manifest.entry.replace(/^\//, "");
      const file = await fetch(`/api/mobile/ui/file?path=${encodeURIComponent(entry)}`, { headers });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (value) => value.toString(16).padStart(2, "0")).join("");
      const listed = manifest.files.find((item) => item.path === entry);
      const version = await (await fetch("/version.json")).json();
      const outside = (await fetch("/api/mobile/ui/file?path=..%2Fpackage.json", { headers })).status;
      return { manifest, entryMatches: version.entry === manifest.entry, sha: digest === listed.sha256, size: bytes.length === listed.size, type: file.headers.get("content-type"), outside, count: manifest.files.length };
    }, TOKEN);
    expect(result).toMatchObject({ entryMatches: true, sha: true, size: true, outside: 404 });
    expect(result.type).toContain("application/octet-stream");
    expect(result.count).toBeGreaterThan(10);
    // Signed by the server's own key: the app checks it natively before loading (docs/store/live-ui.md).
    const publicKey = crypto.createPublicKey({ key: Buffer.from(result.manifest.publicKey, "base64"), format: "der", type: "spki" });
    expect(crypto.verify("sha256", Buffer.from(uiSignedPayload(result.manifest.files)), publicKey, Buffer.from(result.manifest.signature, "hex"))).toBe(true);
  } finally { await context.close(); await noyau.stop(); }
});
