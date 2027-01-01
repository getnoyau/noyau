// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ACCOUNT_READERS } from "./comments/account-readers.js";
import { ProjectBrowsers, UNKNOWN, dataFolderOf, isChromeInstalled } from "./project-browser.js";
import { ProjectBrowserChange } from "./project-browser-change.js";
import { projectBrowserRoutes } from "./routes/project-browser.js";
import { ANOTHER_PROJECT, NOT_YOUR_PAGE, OWN_ONLY, UNPROVEN, refusedInBrowser } from "./project-browser-rules.js";

// A fake system: processes by id, windows by number, and a Chrome that starts when spawned with a data folder.
async function setup(t, { free = 8000 } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau pb "));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const processes = new Map([[463, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]]);
  const owners = new Map();
  const spawned = [];
  const signalled = [];
  const system = { count: 0, isBlind: false, lookups: 0, clock: 0 };
  let next = 1000;
  const make = () => new ProjectBrowsers({
    dataDir, platformName: "darwin", binary: "chrome", freeMemoryMb: async () => free,
    listCommands: async () => (system.isBlind ? [] : [...processes].map(([pid, args]) => ({ pid, args }))), owners: async () => { system.lookups += 1; return owners; },
    countWindows: async () => system.count, now: () => system.clock,
    spawn: (binary, args) => {
      spawned.push(args);
      const line = [binary, ...args].join(" ");
      if (![...processes.values()].some((one) => dataFolderOf(one) === dataFolderOf(line))) processes.set(next += 1, line);
      const child = Object.assign(new EventEmitter(), { unref() {} });
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
    kill: (pid, signal) => { signalled.push([pid, signal]); processes.delete(pid); },
  });
  const browsers = make();
  await browsers.create("coin", { name: "Coin" });
  await browsers.create("octi", { name: "Octi" });
  return { browsers, make, dataDir, processes, owners, spawned, signalled, system };
}

test("a window is the project's by its process, never by its title; the person's Chrome is not", async (t) => {
  const { browsers, owners } = await setup(t);
  await browsers.open("coin", "https://example.test/");
  const [[, pid]] = await browsers.running();
  owners.set(1, pid).set(2, 463);
  const chrome = { app: "Google Chrome" };
  const marked = await browsers.mark([{ id: 1, ...chrome, title: "Notes - Google Chrome" }, { id: 2, ...chrome, title: "Noyau: Coin" }, { id: 3, app: "Terminal" }]);
  assert.deepEqual(marked.map((window) => window.project), ["coin", "", undefined]);
});

test("only a process read with that data folder is asked to quit", async (t) => {
  const { browsers, processes, signalled, system } = await setup(t);
  await browsers.open("coin", "https://example.test/");
  system.clock += 20_000;
  const [[, pid]] = await browsers.running();
  // The number now belongs to something else.
  processes.set(pid, "/usr/bin/other");
  assert.equal(await browsers.close("coin"), true);
  assert.deepEqual(signalled, []);
  processes.delete(pid);
  await browsers.open("coin", "https://example.test/");
  system.clock += 20_000;
  const [[, second]] = await browsers.running();
  assert.equal(await browsers.close("coin"), true);
  assert.deepEqual(signalled, [[second, "SIGTERM"]]);
  assert.ok(processes.has(463));
});

test("while a project browser runs, a Chrome window of unknown owner is acted in by nobody", async (t) => {
  const { browsers, system } = await setup(t);
  await browsers.open("coin", "https://example.test/");
  const windows = [{ id: 1, app: "Google Chrome" }];
  for (const isBlind of [false, true]) {
    system.isBlind = isBlind;
    const marked = await browsers.mark(windows, { isFresh: true });
    assert.equal(marked[0].project, UNKNOWN);
    for (const projectId of ["coin", "octi", "none"]) {
      assert.equal(await refusedInBrowser({ browsers, projectId, targets: marked, action: { type: "click" }, isCommentWork: false, hasOpened: async () => true }), UNPROVEN);
    }
  }
});

test("what an action may touch: never another project's browser, comments only in one's own", async () => {
  const browsers = { has: (id) => id === "coin" };
  const own = { id: 1, project: "coin" };
  const person = { id: 2 };
  const judge = (projectId, targets, more = {}) => refusedInBrowser({ browsers, projectId, targets, action: { type: "type" }, isCommentWork: false, hasOpened: async () => true, ...more });
  assert.equal(await judge("octi", [own], { action: { type: "click" } }), ANOTHER_PROJECT);
  assert.equal(await judge("coin", [person], { isCommentWork: true }), OWN_ONLY);
  assert.equal(await judge("coin", [person, own], { isCommentWork: true }), OWN_ONLY);
  assert.equal(await judge("coin", [person]), "");
  assert.equal(await judge("coin", [own]), "");
  assert.equal(await judge("coin", [own], { hasOpened: async () => false }), NOT_YOUR_PAGE);
  assert.equal(await judge("coin", [own], { action: { type: "click" }, hasOpened: async () => false }), "");
  assert.equal(await judge("octi", [person], { isCommentWork: true }), "");
});

test("the section lists every network for a project without comments, says what is missing, and is refused to agents and tokens", async (t) => {
  const { browsers } = await setup(t);
  let isInstalled = true;
  let computer = null;
  browsers.isInstalled = async () => isInstalled;
  const comments = { state: (id) => ({ networks: id === "coin" ? { instagram: { handle: "coin", accountCheck: { outcome: "match", handle: "coin", at: 1 } } } : {} }), forgetAccountChecks: async () => {} };
  const app = express();
  app.use((request, _response, next) => { Object.assign(request, JSON.parse(request.get("x-caller") || "{}")); next(); });
  app.use("/api", projectBrowserRoutes({
    browsers, comments, ownerProject: (request) => request.params.id,
    change: new ProjectBrowserChange({ browsers, comments, projectName: () => "New", computerMissing: () => computer, isOwner: () => true }),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const started = app.listen(0, "127.0.0.1", () => resolve(started)); });
  t.after(() => server.close());
  const call = async (project, { method = "GET", caller = {}, place = "" } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/projects/${project}/browser${place}`, { method, headers: { "x-caller": JSON.stringify(caller) } });
    return { status: response.status, ...await response.json() };
  };
  for (const caller of [{ agentSessionId: "a" }, { apiTokenId: "t" }]) for (const [method, place] of [["GET", ""], ["POST", ""], ["PUT", ""], ["POST", "/open"]]) assert.equal((await call("new", { method, place, caller })).status, 403);
  assert.equal(browsers.has("new"), false);
  const created = await call("new", { method: "POST" });
  assert.deepEqual([created.created, created.available, created.missing], [true, true, null]);
  assert.deepEqual(created.networks.map(({ id, account, state }) => [id, account, state]), Object.keys(ACCOUNT_READERS).map((id) => [id, "", "unknown"]));
  assert.deepEqual((await call("coin")).networks.filter(({ account }) => account).map(({ id, state }) => [id, state]), [["instagram", "connected"]]);
  computer = { code: "screenOff", isUnavailable: false };
  assert.deepEqual([(await call("octi")).available, (await call("octi")).missing.code], [true, "screenOff"]);
  computer = { code: "screenUnavailable", isUnavailable: true };
  assert.equal((await call("octi")).available, false);
  isInstalled = false;
  assert.deepEqual([(await call("octi")).available, (await call("octi")).missing.code], [false, "chromeAbsent"]);
});

test("Chrome is installed when its program is there, by its path or in the search path", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau pb "));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.writeFile(path.join(folder, "chrome"), "", { mode: 0o755 });
  const env = { PATH: `/nowhere${path.delimiter}${folder}` };
  assert.deepEqual(await Promise.all([path.join(folder, "chrome"), "chrome", "absent", path.join(folder, "absent"), null].map((binary) => isChromeInstalled(binary, env))), [true, true, false, false, false]);
});
