// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDamagedFileReporter } from "./damaged-file-notice.js";
import { LinearAccountStore } from "./linear-client.js";
import { LinkedEnvironmentsStore } from "./linked-environments.js";
import { McpOAuthManager } from "./mcp-oauth-gateway.js";
import { McpServersStore } from "./mcp-servers-store.js";
import { TeamBudgetService } from "./team-budget.js";

const secret = crypto.randomBytes(32).toString("base64url");
// Each store with the save that used to replace the damaged file by an empty one.
const STORES = {
  "MCP sign-ins": [(file) => new McpOAuthManager(file), (store) => store.save()],
  "MCP servers": [(file) => new McpServersStore(file), (store) => store.add({ name: "docs", command: "docs-mcp" })],
  "linked environments": [(file) => new LinkedEnvironmentsStore(file, secret), (store) => store.add({ name: "Lab", url: "https://lab.example.com" })],
  "Linear accounts": [(file) => new LinearAccountStore(file, secret), (store) => store.save()],
  "team budgets": [(file) => new TeamBudgetService({ file }), (store) => store.create({ topic: "Refonte", members: [] })],
};

for (const [name, [open, save]] of Object.entries(STORES)) {
  test(`${name}: a damaged file is set aside, not lost at the next save`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-damaged-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, "store.json");
    const damaged = '{"kept": {"accessToken": "half';
    await fs.writeFile(file, damaged);
    const store = open(file);
    await store.load();
    await save(store);
    const copy = (await fs.readdir(dir)).find((entry) => entry.startsWith("store.json.corrupt-"));
    assert.ok(copy, "a copy is kept");
    assert.equal(await fs.readFile(path.join(dir, copy), "utf8"), damaged);
    JSON.parse(await fs.readFile(file, "utf8"));
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  });

  test(`${name}: a file that cannot be read does not stop the start, and is kept and reported`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-unreadable-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    // A folder in its place fails with something else than "not found", even for root.
    const file = path.join(dir, "store.json");
    await fs.mkdir(file);
    await fs.writeFile(path.join(file, "inside"), "kept");
    const damages = [];
    const store = open(file);
    await store.load({ onAside: (damage) => damages.push(damage) });
    await save(store);
    assert.equal(damages.length, 1);
    assert.equal(damages[0].file, file);
    assert.match(path.basename(damages[0].aside), /^store\.json\.corrupt-\d+$/);
    assert.equal(await fs.readFile(path.join(damages[0].aside, "inside"), "utf8"), "kept");
    JSON.parse(await fs.readFile(file, "utf8"));
    // A missing file is a normal first start.
    await open(path.join(dir, "missing.json")).load({ onAside: () => assert.fail("nothing to report") });
  });
}

test("every administrator is told which file was damaged and where its copy is", async () => {
  const sent = [];
  const logged = [];
  const report = createDamagedFileReporter({ adminIds: () => ["alex", "sam"], notify: async (id, entry) => { sent.push([id, entry]); }, log: (...entry) => logged.push(entry) });
  report({ file: "/data/teams.json", aside: "/data/teams.json.corrupt-1", error: new Error("bad") });
  assert.deepEqual(sent.map(([id]) => id), ["alex", "sam"]);
  assert.equal(sent[0][1].level, "alert");
  assert.match(sent[0][1].title, /teams\.json$/);
  assert.match(sent[0][1].body, /\/data\/teams\.json\.corrupt-1/);
  assert.equal(logged[0][1], "settings_file_damaged");
  report({ file: "/data/teams.json", aside: null, error: new Error("bad") });
  assert.match(sent.at(-1)[1].body, /could not move it aside/);
});
