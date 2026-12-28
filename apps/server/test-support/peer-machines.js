// SPDX-License-Identifier: AGPL-3.0-only
// Several whole Noyau for takeover tests: data, home, certificate and HTTPS server of their own, which can be killed,
// cut off the network and started again.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import express from "express";
import { applyRestore } from "../backup/apply.js";
import { createOutgoingHold } from "../backup/outgoing-hold.js";
import { createAuto } from "../peer/auto.js";
import { ensureLocalTls } from "../local-tls.js";
import { certificatePin } from "../runner-routes.js";
import { isPeerAddress } from "../peer/limits.js";
import { PeerKeeper } from "../peer/keeper.js";
import { peerKeeperRoutes } from "../peer/keeper-routes.js";
import { PeerMember } from "../peer/member.js";
import { PeerSource } from "../peer/source.js";
import { formGroup, syncGroup } from "../peer/source-group.js";
import { Takeover } from "../peer/takeover.js";

const MB = 1024 * 1024;
/** Automatic takeover in seconds, not minutes. */
export const FAST = { heartbeat: 200, lease: 2_500, quiet: 3_500, spread: 600 };
export const put = async (file, content) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content); };

export async function machines(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-takeover-")));
  const boxes = [];
  // Everything stops before the folders go: a machine still running would write into them.
  t.after(async () => {
    for (const box of boxes) { box.auto.stop(); box.cut = true; }
    for (const box of boxes) if (box.server) await box.kill();
    await fs.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function machine(name) {
    const home = path.join(base, name), data = path.join(home, "data");
    await put(path.join(data, "instance-id"), `${name}-instance`);
    await put(path.join(data, "sessions.json"), "{}");
    const env = {};
    await ensureLocalTls(data, env);
    const cert = await fs.readFile(env.NOYAU_TLS_CERT, "utf8"), key = await fs.readFile(env.NOYAU_TLS_KEY, "utf8");
    const pin = certificatePin(cert).replace("sha256//", "");
    const box = { name, home, data, pin, cut: false, server: null, port: 0, log: [] };
    const allowed = (ip) => !box.cut && isPeerAddress(ip);
    const addresses = () => [{ host: "127.0.0.1", port: box.port }];

    /** New objects over the same folders, as after a restart of the server. */
    const load = () => {
      const log = (message) => box.log.push(message);
      box.hold = createOutgoingHold(data);
      box.keeper = new PeerKeeper({ dataDir: data, instanceId: `${name}-instance`, name, spki: async () => pin, addresses, freeBytes: async () => 100_000 * MB });
      box.source = new PeerSource({ dataDir: data, home, instanceId: `${name}-instance`, name, projects: () => box.projects(), allowed, log, self: () => ({ pin, addresses: addresses() }),
        superseded: () => { box.check = box.member.check(); } });
      box.member = new PeerMember({ dataDir: data, home, keeper: box.keeper, source: box.source, projects: () => box.projects(), hold: () => box.hold.engage(), stopAgents: async () => box.whileStopping?.(), allowed, log });
      box.takeover = new Takeover({ dataDir: data, home, workspaceRoot: path.join(home, "code"), member: box.member, release: () => box.hold.release() });
      box.wire();
    };
    /** As createPeers does, after bootPeers decided whether this machine starts stopped. */
    box.wire = () => {
      box.auto?.stop();
      box.stops = 0;
      box.wantsRestart = false;
      box.auto = createAuto({ dataDir: data, member: box.member, takeover: box.takeover, source: box.source, outgoing: box.hold, log: (message) => box.log.push(message), times: FAST, restartWait: 4_000,
        stopAgents: async () => { box.stops += 1; },
        restart: async () => { box.wantsRestart = true; return true; }, restartable: async () => true,
        clock: { mono: () => performance.now(), wall: () => Date.now(), up: () => performance.now() + 1_000 } });
    };
    box.projects = () => box.projectList || [];
    box.listen = async () => {
      const app = express();
      // A machine cut off the network answers nobody.
      app.use((request, response, next) => (box.cut ? request.socket.destroy() : next()));
      app.use((request, response, next) => peerKeeperRoutes({ keeper: box.keeper, member: box.member, auto: box.auto, address: (item) => item.socket.remoteAddress, allowLoopback: true })(request, response, next));
      box.server = https.createServer({ cert, key }, app);
      await new Promise((done) => box.server.listen(box.port, "127.0.0.1", done));
      box.port = box.server.address().port;
    };
    box.kill = async () => {
      box.auto.stop();
      box.server.closeAllConnections();
      await new Promise((done) => box.server.close(done));
      box.server = null;
    };
    /** As index.js does at start: the staged restore, then the takeover it concludes, else the question to the others. */
    box.restart = async ({ beforeFinish = null, ...options } = {}) => {
      if (box.server) await box.kill();
      const report = await applyRestore(data, { home, ...options });
      load();
      await box.listen();
      await beforeFinish?.();
      const taken = await box.takeover.finish();
      if (!taken) await box.member.check({ timeoutMs: 1000 });
      // As index.js does: the active machine of an automatic group starts stopped.
      const list = await box.group();
      if (list?.auto && list.activeId === (await box.member.identity()).id) { box.hold.freeze(); box.wire(); }
      return { report, taken };
    };
    /** The group's upkeep and one copy to each destination. */
    box.copy = async () => {
      await syncGroup(box.source);
      for (const { id } of (await box.source.saved()).destinations) assert.equal(await box.source.run(id), true, `${name}: ${box.log.at(-1)}`);
    };
    box.formGroup = () => formGroup(box.source);
    box.group = async () => box.member.groups.get((await box.source.saved()).groupId || (await box.keeper.pairings()).find((item) => item.groupId)?.groupId);
    load();
    await box.listen();
    boxes.push(box);
    return box;
  }

  /** As a person does it on both screens. */
  async function pair(from, to, role = "takeover") {
    await to.keeper.openWindow();
    const started = await from.source.pairStart({ address: `127.0.0.1:${to.port}`, role, consent: true });
    const request = to.keeper.windowStatus().request;
    to.keeper.confirm({ pairingId: request.id, digits: started.code });
    const ready = await from.source.pairConfirm({ digits: request.code });
    const status = await from.source.pairActivate({ confirmation: ready.recoveryKey.split("-")[ready.askGroup - 1] });
    return { id: status.destinations.find((item) => item.name === to.name).id, recoveryKey: ready.recoveryKey };
  }

  /** What a person would miss: an account, a project and its file, a conversation, its log and an attachment. */
  async function fill(box) {
    const app = path.join(box.home, "code", "app");
    const items = {
      [path.join("data", "profiles.json")]: JSON.stringify({ u1: { name: "Owner" } }),
      [path.join("data", "projects.json")]: JSON.stringify({ p1: { name: "App", rootPath: app } }),
      [path.join("data", "sessions.json")]: JSON.stringify({ s1: { name: "Fix login", assistant: "claude", projectId: "p1", cwd: app, agentSessionId: "conversation-123456" } }),
      [path.join("data", "uploads", "s1-1-abc.png")]: crypto.randomBytes(64 * 1024),
      [path.join(".claude", "projects", "-app", "conversation-123456.jsonl")]: "{\"type\":\"user\",\"text\":\"hello\"}\n",
      [path.join("code", "app", "notes.txt")]: "the project's own file\n",
    };
    for (const [file, content] of Object.entries(items)) await put(path.join(box.home, file), content);
    box.projectList = [{ id: "p1", name: "App", root: app }];
    return items;
  }

  return { base, machine, pair, fill };
}
