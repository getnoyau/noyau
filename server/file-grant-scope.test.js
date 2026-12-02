// SPDX-License-Identifier: AGPL-3.0-only
// S-1: a signed file grant opens its one file for reading and nothing else of the API.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ATLAS, ORBIT, hasTmux, request, startServer } from "./test-support/real-server.js";

test("a file grant is not a login", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ data }) {
      await fs.mkdir(path.join(data, "project-files", ATLAS), { recursive: true });
      await fs.writeFile(path.join(data, "project-files", ATLAS, "plan.txt"), "plan");
      await fs.writeFile(path.join(data, "project-files", ATLAS, "autre.txt"), "autre");
    },
  });
  const { port, sam } = server;
  const issued = await sam("GET", `/api/projects/${ATLAS}/files/plan.txt/grant`);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const grant = encodeURIComponent(issued.data.grant);
  const call = (method, url, options) => request(port, "", method, `${url}${url.includes("?") ? "&" : "?"}grant=${grant}`, options);

  assert.equal((await call("GET", `/api/projects/${ATLAS}/files/plan.txt`)).status, 200, "the granted file opens");
  assert.equal((await call("GET", `/api/projects/${ATLAS}/files/autre.txt`)).status, 403, "never another file");
  for (const [method, url, json] of [
    ["GET", "/api/sessions"],
    ["GET", "/api/profiles"],
    ["GET", "/api/vault"],
    ["GET", "/api/notes"],
    ["POST", "/api/projects", { name: "Par jeton" }],
    ["PATCH", "/api/profiles/sam", { name: "Pris" }],
    ["DELETE", `/api/projects/${ATLAS}/files/plan.txt`],
    ["GET", `/api/projects/${ATLAS}/files/plan.txt/grant`],
  ]) {
    const answer = await call(method, url, json ? { json } : undefined);
    assert.equal(answer.status, 401, `${method} ${url} → ${answer.status}`);
  }
  // Same path shape as a file download, but another handler: the grant never reaches it, in its own project or another.
  for (const project of [ATLAS, ORBIT]) {
    for (const method of ["GET", "HEAD"]) {
      const answer = await call(method, `/api/projects/${project}/files/sort`);
      assert.equal(answer.status, 403, `${method} ${project}/files/sort → ${answer.status}`);
      assert.equal(answer.data?.retention, undefined, "no sort status leaks");
    }
  }
});

test("a file grant closes when the holder loses access to the project", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ data }) {
      await fs.mkdir(path.join(data, "project-files", ATLAS), { recursive: true });
      await fs.writeFile(path.join(data, "project-files", ATLAS, "plan.txt"), "plan");
    },
  });
  const { port, sam, alex } = server;
  const issued = await sam("GET", `/api/projects/${ATLAS}/files/plan.txt/grant`);
  assert.equal(issued.status, 200);
  const viaApi = () => request(port, "", "GET", `/api/projects/${ATLAS}/files/plan.txt?grant=${encodeURIComponent(issued.data.grant)}`);
  const viaDownload = () => request(port, "", "GET", issued.data.downloadUrl);
  assert.equal((await viaApi()).status, 200);
  assert.equal((await viaDownload()).status, 200);
  const revoked = await alex("PATCH", `/api/projects/${ATLAS}`, { json: { sharing: { mode: "users", users: [{ id: "kim", access: "read" }] } } });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
  assert.equal((await sam("GET", `/api/projects/${ATLAS}/files/plan.txt`)).status, 404, "share revoked");
  assert.equal((await viaApi()).status, 404, "API grant closed with the share");
  assert.equal((await viaDownload()).status, 404, "download grant closed with the share");
});
