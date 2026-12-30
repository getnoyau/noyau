// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, request as playwrightRequest } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import https from "node:https";
import { spawn } from "node:child_process";
import { shortTmpDir } from "../apps/server/test-support/short-tmp.js";

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function ready(port) {
  return new Promise((resolve) => {
    const req = https.get({ hostname: "127.0.0.1", port, path: "/version.json", rejectUnauthorized: false, timeout: 500 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on("error", () => resolve(false)); req.on("timeout", () => req.destroy());
  });
}

test("budget API preserves unrelated fields and rejects an invalid edit", async () => {
  test.setTimeout(90_000);
  const directory = await shortTmpDir("noyau-budget-e2e-");
  await fs.writeFile(path.join(directory, "profiles.json"), JSON.stringify({ admin: { name: "Test", primary: true, theme: "noyau", setupPending: false } }));
  // PATH reduced to node: otherwise the server launches the real agy/claude/codex, which write to HOME after it exits.
  const bin = path.join(directory, "bin");
  await fs.mkdir(bin);
  await fs.symlink(process.execPath, path.join(bin, "node"));
  const port = await freePort(); let secure = await freePort(); while (secure === port) secure = await freePort();
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: directory, LANG: "C.UTF-8", TMUX_TMPDIR: directory, NOYAU_WORKSPACE_ROOT: directory, NOYAU_POWER: "off", NOYAU_DATA_DIR: directory, NOYAU_TOKEN: "isolated-budget-test", NOYAU_URL: `https://127.0.0.1:${port}`, PORT: String(port), HOST: "127.0.0.1", NOYAU_HTTPS_PORT: String(secure), NODE_ENV: "production" };
  const server = spawn(process.execPath, ["apps/server/index.js"], { cwd: process.cwd(), env, stdio: "ignore" });
  const http = await playwrightRequest.newContext({ ignoreHTTPSErrors: true });
  try {
    await expect.poll(() => ready(port), { timeout: 30_000 }).toBe(true);
    const base = `https://127.0.0.1:${port}`;
    const auth = await http.post(`${base}/api/auth`, { data: { token: "isolated-budget-test" } });
    expect(auth.ok()).toBeTruthy();
    const token = (await auth.json()).token;
    const headers = { authorization: `Bearer ${token}` };
    const createdProject = await http.post(`${base}/api/projects`, { headers, data: { name: "Projet fictif" } });
    expect(createdProject.ok()).toBeTruthy();
    const project = (await createdProject.json()).project;
    const items = `${base}/api/projects/${project.id}/budget/items`;
    const create = await http.post(items, { headers, data: { name: "Service fictif", amount: 12, cadence: "monthly", kind: "subscription", active: false, notes: "Note" } });
    expect(create.ok()).toBeTruthy();
    const item = (await create.json()).item;
    const invalid = await http.patch(`${items}/${item.id}`, { headers, data: { name: "" } });
    expect(invalid.ok()).toBeFalsy();
    const afterInvalid = await http.get(`${base}/api/projects/${project.id}/budget`, { headers });
    expect((await afterInvalid.json()).budget.items[0].name).toBe("Service fictif");
    const changed = await http.patch(`${items}/${item.id}`, { headers, data: { name: "Service modifié", amount: 24.5, cadence: "yearly", billingDay: 5 } });
    expect(changed.ok()).toBeTruthy();
    expect((await changed.json()).item).toMatchObject({ id: item.id, name: "Service modifié", amount: 24.5, cadence: "yearly", billingDay: 5, notes: "Note", active: false, createdAt: item.createdAt });
  } finally {
    await http.dispose();
    const exited = server.exitCode !== null || server.signalCode !== null ? Promise.resolve() : new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 5000);
    await exited; clearTimeout(force);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
