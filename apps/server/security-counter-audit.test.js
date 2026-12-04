// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { validateGitRemoteUrl } from "./plugins/package.js";
import { sandboxCommand } from "./sandbox.js";

test("sandbox: refuses an external NOYAU_DATA_DIR as working folder, only allows scratch/ and project-files/", () => {
  const base = {
    hostHome: "/home/u",
    root: "/srv/noyau-app",
    dataDir: "/var/lib/noyau-data",
    home: "/var/lib/noyau-data/sandbox-homes/p1",
    uid: 1000,
    exists: () => true,
    realpath: (p) => p,
  };
  for (const cwd of [
    "/var/lib/noyau-data",
    "/var/lib/noyau-data/sessions",
    "/var/lib/noyau-data/sandbox-homes",
    "/var/lib/noyau-data/scratch",
    "/var/lib/noyau-data/project-files",
  ]) {
    assert.throws(() => sandboxCommand([], { ...base, cwd }), /working directory is not allowed/, cwd);
  }
  for (const cwd of [
    "/var/lib/noyau-data/scratch/session-1",
    "/var/lib/noyau-data/project-files/proj-1/sub",
  ]) {
    assert.doesNotThrow(() => sandboxCommand([], { ...base, cwd }), cwd);
  }
});

test("Git plugin install: blocks local and private SSRF targets and internal DNS resolution", async () => {
  const publicLookup = async () => [{ address: "151.101.1.194", family: 4 }];
  for (const url of [
    "http://github.com/org/plugin.git",
    `https://user:pass${"@"}github.com/org/plugin.git`,
    "https://localhost/org/plugin.git",
    "https://git.internal/org/plugin.git",
    "https://router.lan/org/plugin.git",
    "https://127.0.0.1/org/plugin.git",
    "https://10.0.0.5/org/plugin.git",
    "https://172.16.0.10/org/plugin.git",
    "https://192.168.1.2/org/plugin.git",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/org/plugin.git",
    "https://[::1]/org/plugin.git",
    "https://[fc00::1]/org/plugin.git",
    "https://[fe80::1]/org/plugin.git",
    "https://[::ffff:127.0.0.1]/org/plugin.git",
  ]) {
    await assert.rejects(() => validateGitRemoteUrl(url, publicLookup), { statusCode: 400 }, url);
  }
  await assert.rejects(
    () => validateGitRemoteUrl("https://rebind.example.com/plugin.git", async () => [{ address: "127.0.0.1", family: 4 }]),
    { statusCode: 400 },
  );
  await assert.doesNotReject(() => validateGitRemoteUrl("https://github.com/acme/noyau-plugin.git", publicLookup));
});
