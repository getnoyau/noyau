// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";

test("a system error never shows the machine's paths, and known secrets are masked", async () => {
  const { publicErrorMessage } = await import("./http-error.js");
  const missing = Object.assign(new Error("ENOENT: no such file or directory, open '/home/alex/.noyau/data/access-token'"), { code: "ENOENT", syscall: "open", path: "/home/alex/.noyau/data/access-token" });
  assert.equal(publicErrorMessage(missing), "System error (ENOENT).");
  assert.equal(publicErrorMessage(new Error("Project not found.")), "Project not found.");
  assert.equal(publicErrorMessage(new Error("échec avec la clé cle-maitre-1234567890"), { secrets: ["cle-maitre-1234567890"] }), "échec avec la clé [hidden]");
});
