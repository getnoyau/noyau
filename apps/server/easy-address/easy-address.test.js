// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { describe } from "./certificate.js";
import { disable, easyAddressServer, enable, prepare } from "./index.js";
import { readJournal } from "./journal.js";
import { linuxSystem, packageRemovals } from "./linux.js";
import { rootScript } from "./root-script.js";
import { easyAddressRoutes } from "./routes.js";
import express from "express";

const CONFIG = { port: 4242, httpsPort: 4243, host: "127.0.0.1", behindProxy: false };
const HOSTS = "127.0.0.1\tlocalhost\n::1 ip6-localhost\n";
const POLICY = '{"policies":{"DisableTelemetry":true}}';

async function tmpFolder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-easy-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A computer in a folder: the administrator script really runs, on that folder, with its system commands replaced. */
async function computer(t, { hosts = HOSTS, policy = null, listening = [], tools = ["nft", "firefox", "google-chrome", "certutil"] } = {}) {
  const base = await tmpFolder(t);
  const root = path.join(base, "root"), home = path.join(base, "home"), dataDir = path.join(base, "data");
  for (const dir of ["etc/systemd/system", "run/systemd/system", "usr/bin", "proc/net"]) await fs.mkdir(path.join(root, dir), { recursive: true });
  await fs.mkdir(home); await fs.mkdir(dataDir);
  await fs.writeFile(path.join(root, "etc/hosts"), hosts);
  if (policy !== null) { await fs.mkdir(path.join(root, "etc/firefox/policies"), { recursive: true }); await fs.writeFile(path.join(root, "etc/firefox/policies/policies.json"), policy); }
  for (const tool of tools) await fs.writeFile(path.join(root, "usr/bin", tool), "");
  const rows = listening.map((port, index) => `   ${index}: 00000000:${port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 0A 0 0 0`);
  await fs.writeFile(path.join(root, "proc/net/tcp"), ["  sl  local_address", ...rows].join("\n"));
  const calls = [];
  const run = async (command, args, { input = "" } = {}) => {
    calls.push([path.basename(command), ...args].join(" "));
    if (args.includes("-A")) assert.match(input, /^-----BEGIN CERTIFICATE-----/);
    if (args.includes("-N")) await fs.writeFile(path.join(args[1].slice(4), "cert9.db"), "");
    if (args.includes("-L")) return `\nCertificate Nickname   Trust Attributes\n\n${(await readJournal(dataDir)).label}      CT,C,C\nOther authority    ,,\n`;
    return "";
  };
  const system = linuxSystem({ root, home, run, searchPath: "/usr/bin" });
  const asRoot = async (script) => {
    const stubs = `systemctl() { echo "systemctl $*" >> '${base}/calls'; [ ! -e '${base}/fail' ] || case "$*" in restart*) return 1;; esac; }; dpkg() { echo "dpkg $*" >> '${base}/calls'; }\n`;
    const result = spawnSync("bash", ["-s"], { input: stubs + script.replaceAll("'/", `'${root}/`), encoding: "utf8" });
    if (result.status !== 0) throw new Error(`root step failed: ${result.stderr}`);
  };
  const tree = async () => (await fs.readdir(path.join(root, "etc"), { recursive: true, withFileTypes: true }).then((items) => Promise.all(items.map(async (item) => {
    const file = path.join(item.parentPath, item.name);
    return `${path.relative(root, file)} ${((await fs.stat(file)).mode & 0o777).toString(8)} ${item.isFile() ? await fs.readFile(file, "utf8") : ""}`;
  })))).sort().join("\n");
  return { base, root, home, dataDir, system, asRoot, calls, tree, read: (file) => fs.readFile(path.join(root, file), "utf8") };
}

const ready = (pc, name = "noyau.local") => prepare({ dataDir: pc.dataDir, system: pc.system, config: CONFIG, name });
const switchOn = async (pc) => enable({ dataDir: pc.dataDir, system: pc.system, prepared: await ready(pc), asRoot: pc.asRoot });
const switchOff = (pc) => disable({ dataDir: pc.dataDir, system: pc.system, asRoot: pc.asRoot });

test("switching on then off leaves the system files exactly as they were", async (t) => {
  for (const policy of [null, POLICY]) {
    const pc = await computer(t, { policy });
    const before = await pc.tree();
    const journal = await switchOn(pc);
    assert.match(await pc.read("etc/hosts"), /^127\.0\.0\.1\tnoyau\.local\t# noyau easy address$/m);
    assert.match(await pc.read("etc/noyau/easy-address.nft"), /tcp dport 443 redirect to :4243[\s\S]*tcp dport 80 redirect to :4242/);
    const policies = JSON.parse(await pc.read("etc/firefox/policies/policies.json")).policies;
    assert.deepEqual(policies.Certificates.Install, ["/etc/firefox/policies/noyau-easy-address.pem"]);
    assert.equal(policies.DisableTelemetry, policy ? true : undefined);
    assert.ok(pc.calls.some((call) => call.includes(".pki/nssdb -A -t C,,")));
    assert.deepEqual(journal.warnings, []);
    await switchOn(pc);
    await switchOff(pc);
    // An existing policy file keeps its content, not its spacing.
    const shown = policy ? JSON.stringify(JSON.parse(policy), null, 2) : "";
    assert.equal(await pc.tree(), policy ? before.replace(policy, `${shown}\n`) : before);
    assert.ok(pc.calls.some((call) => call.includes(`-D -n ${journal.label}`)));
    assert.ok(!pc.calls.some((call) => call.includes("-D -n Other")));
    assert.equal(await switchOff(pc), null, "already off");
    assert.deepEqual(await fs.readdir(pc.dataDir), []);
  }
});

test("a failure in the administrator step puts everything back", async (t) => {
  const pc = await computer(t, { policy: POLICY });
  const before = await pc.tree();
  await fs.writeFile(path.join(pc.base, "fail"), "");
  await assert.rejects(switchOn(pc), /root step failed/);
  assert.equal(await pc.tree(), before);
  assert.equal(await readJournal(pc.dataDir), null);
});

test("the journal cannot choose what the administrator step writes or runs", async (t) => {
  const pc = await computer(t);
  await switchOn(pc);
  const journal = await readJournal(pc.dataDir);
  assert.ok(!("files" in journal), "it only says which files and folders were new");
  assert.deepEqual(packageRemovals(["rm -rf /"]), []);
  assert.equal(packageRemovals(["libnss3-tools"]).length, 1);
  assert.match(rootScript({ files: [], dirs: ["/x'; touch /y; '"] }), /rmdir '\/x'\\''; touch/);
});

test("only an authority made by Noyau for this one name is ever trusted or handed out", async (t) => {
  const folderOf = (dir) => path.join(dir, "easy-address/noyau.local");
  /** Another authority in the place of ours, with its own key and `lines` as extensions. */
  const plant = async (dir, lines, { isKeyKept = false } = {}) => {
    const folder = folderOf(dir), config = path.join(dir, "x.cnf");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(config, `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Noyau noyau.local abc123\n[v3]\nsubjectKeyIdentifier=hash\n${lines.join("\n")}\n`);
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", isKeyKept ? path.join(dir, "other.pem") : path.join(folder, "ca-key.pem"), "-out", path.join(folder, "ca-cert.pem"), "-days", "3000", "-sha256", "-config", config], { stdio: "ignore" });
  };
  const basic = "basicConstraints=critical,CA:TRUE,pathlen:0", usage = "keyUsage=critical,keyCertSign,cRLSign", server = "extendedKeyUsage=serverAuth";
  const noIp = "excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0", only = `nameConstraints=critical,permitted;DNS:noyau.local,${noIp}`;
  const wrong = {
    "no limits": [basic, usage, server],
    "two names": [basic, usage, server, `nameConstraints=critical,permitted;DNS:noyau.local,permitted;DNS:example.com,${noIp}`],
    "another name": [basic, usage, server, `nameConstraints=critical,permitted;DNS:local,${noIp}`],
    "addresses allowed": [basic, usage, server, "nameConstraints=critical,permitted;DNS:noyau.local"],
    "limits a browser may ignore": [basic, usage, server, only.replace("critical,", "")],
    "authorities below it": [basic.replace(",pathlen:0", ""), usage, server, only],
    "more than web servers": [basic, usage, `${server},codeSigning`, only],
    "any use": [basic, usage, only],
  };
  for (const [what, lines] of Object.entries(wrong)) {
    const pc = await computer(t);
    await switchOn(pc);
    await plant(pc.dataDir, lines);
    assert.equal(await describe(pc.dataDir, "noyau.local"), null, what);
    await assert.rejects(ready(pc), { code: "authority_refused" }, what);
    const server = easyAddressServer({ dataDir: pc.dataDir });
    assert.equal(await server.refresh(), "", what);
    assert.equal(server.authority(), null, what);
    await switchOff(pc);
    assert.ok(!(await pc.tree()).includes("noyau easy address"), "it can always be switched off");
  }
  const stolen = await computer(t);
  await switchOn(stolen);
  await plant(stolen.dataDir, [basic, usage, server, only], { isKeyKept: true });
  await assert.rejects(ready(stolen), { code: "authority_refused" }, "a key of another authority");

  const fresh = await computer(t);
  await plant(fresh.dataDir, [basic, usage, server, only]);
  const planted = await fs.readFile(path.join(folderOf(fresh.dataDir), "ca-cert.pem"), "utf8");
  const prepared = await ready(fresh);
  assert.notEqual(prepared.certificate.ca, planted, "the first time, always a new one");
  const caFile = path.join(folderOf(fresh.dataDir), "ca-cert.pem");
  await fs.writeFile(caFile, planted);
  await enable({ dataDir: fresh.dataDir, system: fresh.system, prepared, asRoot: fresh.asRoot });
  assert.equal(await fresh.read("etc/firefox/policies/noyau-easy-address.pem"), prepared.certificate.ca, "the one that was checked, not the file again");

  const followed = await computer(t);
  await switchOn(followed);
  const own = path.join(folderOf(followed.dataDir), "ca-cert.pem");
  await fs.appendFile(own, planted);
  assert.equal((await ready(followed)).certificate.ca.match(/BEGIN/g).length, 1, "nothing behind the first certificate is copied");
});

/** The panel's routes on a pretend computer; each header plays one kind of caller. */
async function panel(t, { env, isHere = () => true, whyNoDesktop = async () => null, asRoot = env.asRoot }) {
  const audit = [];
  const app = express().use(express.json(), (request, _response, next) => {
    request.profile = { id: request.get("x-who") || "admin" };
    if (request.get("x-agent")) request.agentSessionId = "s1";
    if (request.get("x-token")) request.apiTokenId = "t1";
    next();
  }).use("/", easyAddressRoutes({
    dataDir: env.dataDir, instanceId: "me", config: { ...CONFIG, host: "0.0.0.0" }, system: env.system, asRoot, isHere, whyNoDesktop, findName: async () => "noyau.local",
    profiles: { isAdmin: (id) => id === "admin" }, audit: { record: async (entry) => audit.push(entry) },
    identity: { methods: () => ({ password: true, passkeys: 0 }), passkeyOptions: async () => ({}), confirm: async (request) => { if (request.body?.password !== "right") throw Object.assign(new Error("Confirmation refused"), { statusCode: 401, confirmRequired: true }); } },
    state: async () => { const journal = await readJournal(env.dataDir); return journal ? { state: "active", name: journal.name } : { state: "off" }; }, stateAfter: async () => ({}),
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const ask = async (method, url, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const settled = async () => { for (;;) { const { body } = await ask("GET", "/"); if (!body.job?.isRunning) return body; await new Promise((resolve) => setTimeout(resolve, 20)); } };
  return { ask, settled, audit };
}

test("the panel refuses members, agents, tokens, other computers, and a computer without a desktop", async (t) => {
  const env = await computer(t), before = await env.tree();
  const { ask } = await panel(t, { env });
  for (const headers of [{ "x-who": "member" }, { "x-agent": "1" }, { "x-token": "1" }]) for (const [method, url] of [["GET", "/"], ["POST", "/preview"], ["POST", "/enable"], ["POST", "/disable"]]) {
    assert.equal((await ask(method, url, method === "POST" ? { password: "right" } : undefined, headers)).status, 403, `${JSON.stringify(headers)} ${url}`);
  }
  const away = await panel(t, { env, isHere: () => false });
  assert.equal((await away.ask("POST", "/enable", { password: "right" })).status, 403);
  const bare = await panel(t, { env, whyNoDesktop: async () => "no window" });
  assert.equal((await bare.ask("POST", "/enable", { password: "right" })).status, 409);
  const { canAsk, command } = (await bare.ask("GET", "/")).body;
  assert.deepEqual([canAsk, command], [false, "noyau easy-address enable"]);
  assert.equal(await env.tree(), before);
});
