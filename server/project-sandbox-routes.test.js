// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, ORBIT, startServer } from "./test-support/real-server.js";

test("projets de confiance : migration des projets existants, nouveaux isolés, interrupteur réservé aux administrateurs", { timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const list = await server.alex("GET", "/api/projects");
  const byId = Object.fromEntries(list.data.projects.map((project) => [project.id, project]));
  assert.equal(byId[ATLAS].trustedCommands, true, "existing project keeps running without isolation");
  assert.equal(byId[ORBIT].trustedCommands, true);
  const features = JSON.parse(await fs.readFile(path.join(server.data, "features.json"), "utf8"));
  assert.ok(features["command-sandbox"]?.migratedAt, "migration is recorded once");

  for (const name of ["nouveau", "autre"]) await fs.mkdir(path.join(server.dir, name));
  const created = await server.alex("POST", "/api/projects", { json: { name: "Nouveau", rootPath: path.join(server.dir, "nouveau") } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.project.id;
  assert.equal(created.data.project.trustedCommands, false, "a new project is isolated");
  const smuggled = await server.alex("POST", "/api/projects", { json: { name: "Autre", rootPath: path.join(server.dir, "autre"), trustedCommands: true } });
  assert.equal(smuggled.data.project.trustedCommands, false, "creation cannot mark a project trusted");

  assert.equal((await server.sam("PATCH", `/api/projects/${ATLAS}`, { json: { trustedCommands: false } })).status, 403, "a member with write access is refused");
  const agent = await server.anyone(agentToken(server.master, "atlas-agent"))("PATCH", `/api/projects/${id}`, { json: { trustedCommands: true } });
  assert.equal(agent.status, 403, "an admin's agent is refused");

  const on = await server.alex("PATCH", `/api/projects/${id}`, { json: { trustedCommands: true } });
  assert.equal(on.status, 200);
  assert.equal(on.data.project.trustedCommands, true);
  assert.equal(on.data.project.name, "Nouveau", "only the switch changes");
  const renamed = await server.alex("PATCH", `/api/projects/${id}`, { json: { name: "Renommé", rootPath: path.join(server.dir, "nouveau") } });
  assert.equal(renamed.data.project.trustedCommands, true, "a later edit keeps the choice");

  const status = await server.alex("GET", "/api/system/command-sandbox");
  assert.equal(status.status, 200);
  assert.equal(typeof status.data.available, "boolean");
  if (!status.data.available) assert.ok(["missing", "refused", "platform", "forced-off"].includes(status.data.reason));
  assert.equal(status.data.trusted + status.data.isolated, 4);
  assert.equal((await server.sam("GET", "/api/system/command-sandbox")).status, 403);
});
