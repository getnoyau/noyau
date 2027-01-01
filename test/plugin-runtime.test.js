// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PluginRuntime } from "../apps/server/plugins/runtime.js";

const PROBE = `
import fs from "node:fs";
import cp from "node:child_process";
import net from "node:net";
const attempt = (run) => { try { run(); return "ok"; } catch (error) { return error.code || error.message; } };
export default {
  tools: {
    probe: async (_args, ctx) => ({
      etc: attempt(() => fs.readFileSync("/etc/hostname")),
      own: attempt(() => fs.readFileSync(new URL("./index.mjs", import.meta.url))),
      write: attempt(() => fs.writeFileSync(new URL("./x.txt", import.meta.url), "x")),
      spawn: attempt(() => cp.execSync("true")),
      net: attempt(() => net.connect(80, "127.0.0.1")),
      fetch: attempt(() => fetch("https://example.org")),
      // macOS adds __CF_USER_TEXT_ENCODING to every spawned process; it carries nothing of the server.
      env: Object.keys(process.env).filter((key) => key !== "__CF_USER_TEXT_ENCODING").length,
      profile: ctx.profile.id,
    }),
    remember: async ({ value }, ctx) => { await ctx.storage.set("value", value); return ctx.storage.get("value"); },
    forge: async (_args, ctx) => ctx.storage.get("value"),
    spin: () => { for (;;) {} },
    crash: () => process.exit(3),
    slow: () => new Promise((resolve) => setTimeout(() => resolve("tard"), 400)),
  },
};`;

async function plugin() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-rt-"));
  await fs.writeFile(path.join(dir, "index.mjs"), PROBE);
  return { id: "probe", version: "1.0.0", codeDir: dir, entry: path.join(dir, "index.mjs") };
}

function runtime(options = {}) {
  const stores = new Map();
  const handle = async (method, params, context) => {
    const key = `${context.profileId}:${params.key}`;
    if (method === "storage.set") { stores.set(key, params.value); return null; }
    if (method === "storage.get") return stores.get(key) ?? null;
    throw new Error(`inconnu ${method}`);
  };
  return new PluginRuntime({ handle, ...options });
}

test("the plugin only reads its folder, does not write, spawn or open the network, empty environment", async () => {
  const rt = runtime();
  try {
    const result = await rt.invoke(await plugin(), "tool", "probe", {}, { profileId: "alex" });
    assert.deepEqual(result, { etc: "ERR_ACCESS_DENIED", own: "ok", write: "ERR_ACCESS_DENIED", spawn: "ERR_ACCESS_DENIED", net: "ERR_PLUGIN_NETWORK", fetch: "ERR_PLUGIN_NETWORK", env: 0, profile: "alex" });
  } finally { rt.stopAll(); }
});

test("storage goes through the server, keyed by calling account", async () => {
  const rt = runtime();
  const probe = await plugin();
  try {
    assert.equal(await rt.invoke(probe, "tool", "remember", { arguments: { value: 7 } }, { profileId: "alex" }), 7);
    assert.equal(await rt.invoke(probe, "tool", "forge", {}, { profileId: "sam" }), null);
    assert.equal(await rt.invoke(probe, "tool", "forge", {}, { profileId: "alex" }), 7);
  } finally { rt.stopAll(); }
});

test("timeout: the call fails and the stuck process is stopped", async () => {
  const rt = runtime({ timeouts: { tool: 800, init: 5000 } });
  const probe = await plugin();
  try {
    await assert.rejects(rt.invoke(probe, "tool", "spin", {}, { profileId: "alex" }), { code: "plugin-timeout" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(rt.status("probe").running, false);
    assert.equal(rt.status("probe").crashes, 1);
  } finally { rt.stopAll(); }
});

const DNS_PROBE = `
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import dgram from "node:dgram";
import net from "node:net";
const attempt = (run) => { try { run(); return "ok"; } catch (error) { return error.code || error.message; } };
export default {
  tools: {
    probe: async () => ({
      resolver: attempt(() => new dns.Resolver()),
      promisesResolver: attempt(() => new dnsPromises.Resolver()),
      setServers: attempt(() => dns.setServers(["127.0.0.1"])),
      promisesSetServers: attempt(() => dnsPromises.setServers(["127.0.0.1"])),
      lookupService: attempt(() => dns.lookupService("127.0.0.1", 22, () => {})),
      resolveTxt: attempt(() => dns.resolveTxt("secret.example.org", () => {})),
      promisesResolveTxt: attempt(() => dnsPromises.resolveTxt("secret.example.org")),
      reverse: attempt(() => dns.reverse("1.1.1.1", () => {})),
      udp: attempt(() => dgram.createSocket("udp4")),
      udpClass: attempt(() => new dgram.Socket("udp4")),
      listen: attempt(() => new net.Server().listen(0)),
    }),
  },
};`;

test("plugin host: DNS resolvers, UDP and listening sockets are all refused", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-dns-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "index.mjs"), DNS_PROBE);
  const rt = runtime();
  try {
    const result = await rt.invoke({ id: "dns-probe", version: "1.0.0", codeDir: dir, entry: path.join(dir, "index.mjs") }, "tool", "probe", {}, { profileId: "alex" });
    for (const [name, value] of Object.entries(result)) assert.equal(value, "ERR_PLUGIN_NETWORK", name);
  } finally { rt.stopAll(); }
});
