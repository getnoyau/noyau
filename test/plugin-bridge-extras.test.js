// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { FRAME_DOCUMENT_CSP } from "../apps/server/plugins/service.js";
import { frameImageSources, withFrameImages } from "../packages/shared/plugin-manifest.js";
import { connectBridge } from "../apps/web/src/plugins/bridge.js";

const temps = [];
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

test("remote images: exact network hosts only, none with network:* or for a wildcard host", () => {
  assert.deepEqual(frameImageSources(["network:images.example.org", "network:*.cdn.example", "notifications", "network:images.example.org"]), ["https://images.example.org"]);
  assert.deepEqual(frameImageSources(["network:images.example.org", "network:*"]), []);
  assert.deepEqual(frameImageSources(["network:bad host;script-src *", "network:localhost"]), []);
  assert.equal(withFrameImages(FRAME_DOCUMENT_CSP, ["network:*"]), FRAME_DOCUMENT_CSP);
  const policy = withFrameImages(FRAME_DOCUMENT_CSP, ["network:images.example.org", "network:static.example.net"]);
  assert.match(policy, /img-src data: blob: https:\/\/images\.example\.org https:\/\/static\.example\.net;/);
  assert.match(policy, /connect-src 'none'/);
  assert.equal(policy.match(/img-src/g).length, 1);
});

test("connect: a page only learns where the key stands, and Noyau's window opens for its own project", async () => {
  const plugin = { id: "social", connections: [{ id: "zernio", title: "Zernio", create: "zernio" }, { id: "later", title: "Later", create: "later" }] };
  let setups = [{ service: "zernio", status: "working", agentId: "a1", id: "acs-1", origins: [{ kind: "plugin", plugin: "social" }] }];
  const api = async (path) => {
    if (path === "/api/projects") return { projects: [{ id: "p1", name: "Atlas" }] };
    if (path === "/api/projects/p1/access-setups") return { services: [{ id: "zernio" }], setups };
    throw Object.assign(new Error("Project not found."), { status: 404 });
  };
  const opened = [];
  const ask = (message) => connectBridge(plugin, { project: "p1", service: "zernio", ...message }, api, async (target) => { opened.push(target); return setups[0]; });
  assert.deepEqual(await ask({ op: "status" }), { available: true, setup: { status: "working", error: null }, stored: false });
  assert.deepEqual(await ask({ op: "start" }), { available: true, setup: { status: "working", error: null }, stored: false });
  assert.deepEqual(opened.map(({ project, service, title }) => [project.name, service, title]), [["Atlas", "zernio", "Zernio"]]);
  setups = [{ ...setups[0], origins: [{ kind: "playbook", run: "r1" }] }];
  assert.equal((await ask({ op: "status" })).setup, null, "a playbook's key is not the plugin's business");
  for (const message of [{ op: "status", project: "p2" }, { op: "start", project: "p2" }, { op: "status", service: "later" }, { op: "status", service: "x" }]) assert.deepEqual(await ask(message), { available: false, setup: null });
  assert.equal(opened.length, 1);
  await assert.rejects(ask({ op: "delete" }));
  await assert.rejects(ask({ op: "status", project: "../p1" }));
});
