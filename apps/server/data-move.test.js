// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { followMove, LOCATION_FILE, MAPPED_STATE, OTHER_PATH_STATE, PATHLESS_STATE } from "./data-move.js";
import { claudeSlug } from "./path-mapping.js";

const read = (dir, name) => fs.readFile(path.join(dir, name), "utf8").then(JSON.parse);
const write = async (dir, name, value) => {
  await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
  await fs.writeFile(path.join(dir, name), typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
};

// The data folder is real; the two machines' homes are made up and only "exist" when listed here.
async function moved(t, { from, home, present = [] }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-move-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const oldData = from.dataDir || `${from.home}/noyau/.data`;
  const oldWork = `${from.home}/projects`;
  const newWork = `${home}/projects`;
  const folders = new Set([home, home.split("/").slice(0, 3).join("/"), newWork, `${newWork}/shop`, `${home}/.claude/projects/${claudeSlug(`${newWork}/shop`)}/a.jsonl`, `${dataDir}/uploads/a.png`, ...present]);
  const exists = (file) => folders.has(file) || (file.startsWith(dataDir) && existsSync(file)) || [...folders].some((folder) => folder.startsWith(`${file}/`));
  await write(dataDir, "sessions.json", { one: { cwd: `${oldWork}/shop`, note: `see ${oldWork}/shop`, lastMessage: `${oldWork}/shop`, attachment: { path: `${oldData}/uploads/a.png` }, autonomy: { sources: { claude: [`${from.home}/.claude/projects/${claudeSlug(`${oldWork}/shop`)}/a.jsonl`] } } }, gone: { cwd: `${oldWork}/deleted` } });
  await write(dataDir, "features.json", { agentsMdRefresh: { [`${oldWork}/shop`]: 1 } });
  const options = { dataDir, home, platform: home.startsWith("/Users") ? "darwin" : "linux", workspaceRoot: newWork, exists, log: () => {} };
  return { dataDir, oldData, oldWork, newWork, options };
}

async function checkMapped({ dataDir, oldWork, newWork, options }) {
  const sessions = await read(dataDir, "sessions.json");
  assert.equal(sessions.one.cwd, `${newWork}/shop`);
  assert.equal(sessions.one.attachment.path, `${dataDir}/uploads/a.png`);
  assert.deepEqual(sessions.one.autonomy.sources.claude, [`${options.home}/.claude/projects/${claudeSlug(`${newWork}/shop`)}/a.jsonl`]);
  assert.equal(sessions.one.note, `see ${oldWork}/shop`, "text is not rewritten");
  assert.equal(sessions.one.lastMessage, `${oldWork}/shop`, "text is not rewritten");
  assert.equal(sessions.gone.cwd, `${oldWork}/deleted`, "nothing at the new place");
  assert.deepEqual(Object.keys((await read(dataDir, "features.json")).agentsMdRefresh), [`${newWork}/shop`]);
}

for (const [label, from, home] of [
  ["from Linux to macOS", { home: "/home/jane" }, "/Users/jane"],
  ["from macOS to Linux", { home: "/Users/jane" }, "/home/jane"],
  ["to another user name", { home: "/home/jane" }, "/home/john"],
]) {
  test(`a Noyau moved ${label} finds its files again, with the last start on record`, async (t) => {
    const machine = await moved(t, { from, home });
    await write(machine.dataDir, LOCATION_FILE, { dataDir: machine.oldData, home: from.home, platform: "linux", workspaceRoot: machine.oldWork });
    const report = await followMove(machine.options);
    await checkMapped(machine);
    assert.equal(report.unmapped, 1);
    const [stamp] = await fs.readdir(path.join(machine.dataDir, "path-moves"));
    assert.equal((await read(machine.dataDir, `path-moves/${stamp}/sessions.json`)).one.cwd, `${machine.oldWork}/shop`, "a copy is kept");
  });

  test(`a Noyau moved ${label} without any record reads the old place from its state`, async (t) => {
    const machine = await moved(t, { from, home });
    await write(machine.dataDir, "profiles.json", { sam: { todoFile: `${machine.oldData}/profiles/sam/TO DO.md` } });
    await followMove(machine.options);
    await checkMapped(machine);
  });
}

test("a second start changes nothing", async (t) => {
  const machine = await moved(t, { from: { home: "/home/jane" }, home: "/Users/jane" });
  await followMove(machine.options);
  const first = await fs.readFile(path.join(machine.dataDir, "sessions.json"), "utf8");
  assert.equal(await followMove(machine.options), null);
  assert.equal(await fs.readFile(path.join(machine.dataDir, "sessions.json"), "utf8"), first);
  assert.equal((await fs.readdir(path.join(machine.dataDir, "path-moves"))).length, 1);
});

test("the same machine with another data folder", async (t) => {
  const machine = await moved(t, { from: { home: "/home/jane" }, home: "/home/jane" });
  await write(machine.dataDir, LOCATION_FILE, { dataDir: machine.oldData, home: "/home/jane", platform: "linux", workspaceRoot: machine.newWork });
  await followMove(machine.options);
  assert.equal((await read(machine.dataDir, "sessions.json")).one.attachment.path, `${machine.dataDir}/uploads/a.png`);
});

test("a path that exists is never changed", async (t) => {
  const machine = await moved(t, { from: { home: "/home/jane" }, home: "/Users/jane", present: ["/home/jane/projects/shop"] });
  await write(machine.dataDir, LOCATION_FILE, { dataDir: machine.oldData, home: "/home/jane", platform: "linux", workspaceRoot: machine.oldWork });
  await followMove(machine.options);
  assert.equal((await read(machine.dataDir, "sessions.json")).one.cwd, "/home/jane/projects/shop");
});

test("a mapping interrupted halfway is finished at the next start", async (t) => {
  const machine = await moved(t, { from: { home: "/home/jane" }, home: "/Users/jane" });
  // Cut while reading the second file, after the first one is written.
  await write(machine.dataDir, LOCATION_FILE, { dataDir: machine.oldData, home: "/home/jane", platform: "linux", workspaceRoot: machine.oldWork });
  await write(machine.dataDir, "projects.json", {});
  await write(machine.dataDir, "features.json", { agentsMdRefresh: { [`${machine.oldWork}/shop`]: 1, [`${machine.oldWork}/cut`]: 2 } });
  const power = (file) => { if (file.endsWith("/cut")) throw new Error("power cut"); return machine.options.exists(file); };
  await assert.rejects(followMove({ ...machine.options, exists: power }), /power cut/);
  assert.ok((await read(machine.dataDir, LOCATION_FILE)).pending);
  assert.equal((await read(machine.dataDir, "sessions.json")).one.cwd, `${machine.newWork}/shop`);
  await write(machine.dataDir, "features.json", { agentsMdRefresh: { [`${machine.oldWork}/shop`]: 1 } });
  await followMove(machine.options);
  await checkMapped(machine);
  assert.equal((await read(machine.dataDir, LOCATION_FILE)).pending, undefined);
});

test("every state file the server names is declared as holding paths or not", () => {
  const server = path.dirname(fileURLToPath(import.meta.url));
  const declared = new Set([...MAPPED_STATE, ...Object.keys(OTHER_PATH_STATE), ...PATHLESS_STATE]);
  const named = new Set();
  for (const file of readdirSync(server, { recursive: true })) {
    if (!/\.m?js$/.test(file) || /\.test\.|node_modules|test-support/.test(file)) continue;
    for (const match of readFileSync(path.join(server, file), "utf8").matchAll(/path\.(?:join|resolve)\((?:this\.)?dataDir, ((?:"[^"]+"(?:, )?)+)\)/g)) {
      const name = [...match[1].matchAll(/"([^"]+)"/g)].map((part) => part[1]).join("/");
      if (name.endsWith(".json")) named.add(name);
    }
  }
  assert.ok(named.has("sessions.json"));
  assert.deepEqual([...named].filter((name) => !declared.has(name)), [], "declare the new state file in data-move.js");
});

test("scheduled instructions that still name the old home are repaired at any start, where the file now exists", async (t) => {
  const machine = await moved(t, { from: { home: "/home/jane" }, home: "/Users/jane", present: ["/Users/jane/projects/shop/run.mjs"] });
  await write(machine.dataDir, LOCATION_FILE, { dataDir: machine.dataDir, home: "/Users/jane", platform: "darwin", workspaceRoot: machine.newWork });
  const prompt = "In /home/jane/projects/shop, run /home/jane/projects/shop/run.mjs. Never touch /home/jane/projects/deleted.";
  await write(machine.dataDir, "automations.json", { task: { prompt, runs: [{ note: prompt }] } });
  assert.equal(await followMove(machine.options), null);
  const { task } = await read(machine.dataDir, "automations.json");
  assert.equal(task.prompt, "In /Users/jane/projects/shop, run /Users/jane/projects/shop/run.mjs. Never touch /home/jane/projects/deleted.");
  assert.equal(task.runs[0].note, prompt, "history is not rewritten");
  const [stamp] = await fs.readdir(path.join(machine.dataDir, "path-moves"));
  assert.equal((await read(machine.dataDir, `path-moves/${stamp}/automations.json`)).task.prompt, prompt, "a copy is kept");
  await followMove(machine.options);
  assert.equal((await fs.readdir(path.join(machine.dataDir, "path-moves"))).length, 1, "nothing left to do, nothing written");
});
