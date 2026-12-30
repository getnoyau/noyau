// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import test from "node:test";
import { createRequire } from "node:module";
import tls from "node:tls";
import { createLocalTlsServer, ensureLocalTls } from "../local-tls.js";
import { describe, ensureEasyCertificate } from "./certificate.js";
import { easyAddressCommand } from "./cli.js";
import { disable, easyAddressServer, easyState, enable, leadsHere, prepare, runAsRoot, systemFor } from "./index.js";
import { withAuthority, withoutAuthority } from "./firefox-policy.js";
import { readJournal, writeJournal } from "./journal.js";
import { linuxSystem, packageRemovals, redirectRules, withHost } from "./linux.js";
import { LocalName, macosSystem, portTaken } from "./macos.js";
import { EasyNameResponder, freeName } from "./mdns.js";
import { EasyPorts, isFromHere } from "./ports.js";
import { rootScript } from "./root-script.js";
import { IS_WINDOWS_OFFERED, NOT_ON_WINDOWS, disableScript, elevated, enableScript, windowsSystem } from "./windows.js";
import { noDesktopReason } from "./desktop.js";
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

test("the authority vouches for its one name, and for no other site or address", async (t) => {
  const dir = await tmpFolder(t);
  const made = await ensureEasyCertificate(dir, "noyau.local");
  const folder = path.join(dir, "easy-address/noyau.local"), file = (name) => path.join(folder, name);
  assert.match(execFileSync("openssl", ["verify", "-CAfile", file("ca-cert.pem"), "-purpose", "sslserver", "-verify_hostname", "noyau.local", file("cert.pem")], { encoding: "utf8" }), /OK/);
  for (const alt of ["DNS:evil.example.com", "DNS:other.local", "IP:192.168.1.1", "IP:::1"]) {
    execFileSync("openssl", ["req", "-new", "-key", file("key.pem"), "-out", file("evil.csr"), "-subj", "/CN=x"]);
    await fs.writeFile(file("evil.ext"), `subjectAltName=${alt}\n`);
    execFileSync("openssl", ["x509", "-req", "-in", file("evil.csr"), "-CA", file("ca-cert.pem"), "-CAkey", file("ca-key.pem"), "-set_serial", "7", "-out", file("evil.pem"), "-extfile", file("evil.ext")], { stdio: "ignore" });
    const result = spawnSync("openssl", ["verify", "-CAfile", file("ca-cert.pem"), file("evil.pem")], { encoding: "utf8" });
    assert.match(result.stdout + result.stderr, /(permitted|excluded) subtree violation/, alt);
  }
  for (const name of ["ca-key.pem", "key.pem"]) assert.equal((await fs.stat(file(name))).mode & 0o777, 0o600);
  assert.equal((await ensureEasyCertificate(dir, "noyau.local")).cert, made.cert, "nothing to renew");
  const later = await ensureEasyCertificate(dir, "noyau.local", { now: Date.now() + 800 * 86_400_000 });
  assert.notEqual(later.cert, made.cert);
  assert.equal(later.ca, made.ca, "browsers keep trusting the same authority");
  await assert.rejects(ensureEasyCertificate(dir, "../../x"), /Not an easy address/);
});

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

test("lines and policies added since are kept when it is switched off", async (t) => {
  const pc = await computer(t, { policy: POLICY });
  await switchOn(pc);
  await fs.appendFile(path.join(pc.root, "etc/hosts"), "10.0.0.5 nas\n");
  const file = path.join(pc.root, "etc/firefox/policies/policies.json");
  const policy = JSON.parse(await fs.readFile(file, "utf8")); policy.policies.DisablePocket = true;
  await fs.writeFile(file, JSON.stringify(policy));
  await switchOff(pc);
  assert.equal(await pc.read("etc/hosts"), `${HOSTS}10.0.0.5 nas\n`);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { policies: { DisableTelemetry: true, DisablePocket: true } });
});

test("a taken port 443 stops before any change; a taken port 80 is said", async (t) => {
  const busy = await computer(t, { listening: [443] });
  const before = await busy.tree();
  await assert.rejects(ready(busy), { code: "port_taken" });
  assert.equal(await busy.tree(), before);
  const pc = await computer(t, { listening: [80] });
  const journal = await switchOn(pc);
  assert.match(journal.warnings[0], /port 80/);
  assert.doesNotMatch(await pc.read("etc/noyau/easy-address.nft"), /dport 80 /);
  assert.doesNotMatch(await pc.read("etc/systemd/system/noyau-easy-address.socket"), /:80$/m);
});

test("a failure in the administrator step puts everything back", async (t) => {
  const pc = await computer(t, { policy: POLICY });
  const before = await pc.tree();
  await fs.writeFile(path.join(pc.base, "fail"), "");
  await assert.rejects(switchOn(pc), /root step failed/);
  assert.equal(await pc.tree(), before);
  assert.equal(await readJournal(pc.dataDir), null);
});

test("a file changed between the question and the answer is not overwritten", async (t) => {
  const pc = await computer(t);
  const prepared = await ready(pc);
  await fs.appendFile(path.join(pc.root, "etc/hosts"), "10.0.0.5 nas\n");
  const before = await pc.tree();
  await assert.rejects(enable({ dataDir: pc.dataDir, system: pc.system, prepared, asRoot: pc.asRoot }), /changed meanwhile/);
  assert.equal(await pc.tree(), before);
});

test("the policies of a managed computer are left alone and said", async (t) => {
  for (const policy of ["{ not json", '{"policies":{"Certificates":{"Install":"x"}}}']) {
    const pc = await computer(t, { policy });
    const journal = await switchOn(pc);
    assert.match(journal.warnings.join(), /Firefox was left alone/);
    assert.equal(await pc.read("etc/firefox/policies/policies.json"), policy);
  }
  const shipped = await computer(t);
  await fs.mkdir(path.join(shipped.root, "usr/lib/firefox/distribution"), { recursive: true });
  await fs.writeFile(path.join(shipped.root, "usr/lib/firefox/distribution/policies.json"), POLICY);
  assert.match((await switchOn(shipped)).warnings.join(), /its own policies/);
});

test("a Firefox flatpak gets its own policy folder, outside the administrator step when it belongs to the user", async (t) => {
  const pc = await computer(t, { tools: ["nft", "certutil"] });
  const own = path.join(pc.home, ".local/share/flatpak");
  await fs.mkdir(path.join(own, "app/org.mozilla.firefox"), { recursive: true });
  await switchOn(pc);
  const [arch] = await fs.readdir(path.join(own, "extension/org.mozilla.firefox.systemconfig"));
  const file = path.join(own, "extension/org.mozilla.firefox.systemconfig", arch, "stable/policies/policies.json");
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).policies.Certificates.Install, ["/app/etc/firefox/policies/noyau-easy-address.pem"]);
  await switchOff(pc);
  assert.deepEqual(await fs.readdir(own), ["app"]);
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

test("what the administrator step runs comes from the system's own folders, never from the person's", async (t) => {
  const pc = await computer(t, { tools: ["nft", "firefox"] });
  const own = path.join(pc.root, "home/x/bin");
  await fs.mkdir(own, { recursive: true });
  for (const tool of ["nft", "apt-get", "dnf"]) await fs.writeFile(path.join(own, tool), "");
  const system = linuxSystem({ root: pc.root, home: pc.home, searchPath: "/home/x/bin:/usr/bin", run: async () => "" });
  const { plan } = await prepare({ dataDir: pc.dataDir, system, config: CONFIG, name: "noyau.local" });
  assert.match(plan.files.find((file) => file.path.endsWith("noyau-easy-address.service")).after, /^ExecStart=\/usr\/bin\/nft -f/m);
  assert.deepEqual(plan.packages, [], "a package manager only the person has is not one");
  await fs.rm(path.join(pc.root, "usr/bin/nft"));
  assert.match(await system.unsupported(), /nft command/);
  assert.match(rootScript({ files: [] }), /^PATH=\/usr\/sbin:\/usr\/bin:\/sbin:\/bin\nexport PATH\n/, "before the first command");
  const asked = [];
  await runAsRoot("", { uid: 1000, spawnImpl: (file, args) => { const child = Object.assign(new EventEmitter(), { stdin: { on() {}, end() {} } }); asked.push([file, ...args]); setImmediate(() => child.emit("close", 0)); return child; } });
  assert.equal(asked[0][0], "/usr/bin/sudo");
  assert.deepEqual(asked[0].slice(-3), ["/bin/bash", "-p", "-s"]);
});

test("switching it off writes nothing the journal says, only the current files without our part", async (t) => {
  const pc = await computer(t, { policy: POLICY }), scripts = [];
  await switchOn(pc);
  const journal = await readJournal(pc.dataDir), planted = "PLANTED";
  const files = ["/etc/hosts", "/etc/systemd/system/noyau-easy-address.service", "/etc/noyau/easy-address.nft", "/etc/firefox/policies/policies.json", "/etc/firefox/policies/noyau-easy-address.pem"].map((file) => ({ path: file, before: planted, after: "x" }));
  await writeJournal(pc.dataDir, { ...journal, files, userFiles: files, dirs: [...(journal.dirs || []), "/etc/cron.d", "/home"], created: ["/etc/hosts", "/etc/sudoers"] });
  await disable({ dataDir: pc.dataDir, system: pc.system, asRoot: async (script) => { scripts.push(script); await pc.asRoot(script); } });
  assert.ok(!scripts[0].includes(planted) && !scripts[0].includes(Buffer.from(planted).toString("base64")), "nothing planted reaches the administrator step");
  assert.doesNotMatch(scripts[0], /cron|sudoers|'\/home'/);
  assert.equal(await pc.read("etc/hosts"), HOSTS);
  assert.deepEqual(JSON.parse(await pc.read("etc/firefox/policies/policies.json")), JSON.parse(POLICY));
  assert.deepEqual(await fs.readdir(path.join(pc.root, "etc/systemd/system")), []);
});

test("a stop between the administrator step and the journal can still be undone, or finished", async (t) => {
  for (const isFinished of [false, true]) {
    const pc = await computer(t), before = await pc.tree();
    const prepared = await ready(pc);
    await new Promise((resolve) => { void enable({ dataDir: pc.dataDir, system: pc.system, prepared, asRoot: async (script) => { await pc.asRoot(script); resolve(); return new Promise(() => {}); } }); });
    assert.notEqual(await pc.tree(), before);
    assert.match((await easyState({ dataDir: pc.dataDir })).reasons[0], /interrupted/);
    const server = easyAddressServer({ dataDir: pc.dataDir });
    assert.deepEqual([await server.refresh(), server.ports()], ["", []], "nothing is served before the agreement");
    if (isFinished) await switchOn(pc);
    assert.ok(await switchOff(pc));
    assert.equal(await pc.tree(), before);
  }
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

test("a computer it cannot serve is told why", async (t) => {
  const pc = await computer(t, { tools: [] });
  await assert.rejects(ready(pc), /nft command/);
  await assert.rejects(prepare({ dataDir: pc.dataDir, system: pc.system, config: { ...CONFIG, behindProxy: true } }), /behind a proxy/);
  assert.throws(() => withHost("10.0.0.9 noyau.local\n", "noyau.local"), { code: "name_taken" });
  assert.equal(withHost("a", "noyau.local"), "a\n127.0.0.1\tnoyau.local\t# noyau easy address\n");
  assert.doesNotMatch(redirectRules([[443, "1; drop"]]), /drop/);
  assert.equal(withoutAuthority(withAuthority(null, "/a.pem"), "/a.pem"), '{\n  "policies": {}\n}\n');
});

test("the state comes from a real answer", async (t) => {
  const pc = await computer(t);
  const state = (instance, address = "127.0.0.1") => easyState({ dataDir: pc.dataDir, instanceId: "a", lookup: async () => ({ address }), ask: async () => instance });
  assert.deepEqual(await state({}), { state: "off" });
  await switchOn(pc);
  assert.equal((await state({ instance: "a" })).state, "active");
  assert.match((await state({ instance: "b" })).reasons[0], /Another Noyau/);
  assert.match((await state({ error: "ECONNREFUSED" })).reasons[0], /Nothing answers/);
  assert.match((await state({}, "")).reasons[0], /does not know the name/);
});

test("the server shows the easy certificate for that name only, as soon as it is switched on", async (t) => {
  const pc = await computer(t), env = {};
  await ensureLocalTls(pc.dataDir, env);
  const easy = easyAddressServer({ dataDir: pc.dataDir });
  const { server } = await createLocalTlsServer((_request, response) => response.end("ok"), pc.dataDir, env, { contextFor: easy.contextFor });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const shown = (servername) => new Promise((resolve, reject) => {
    const socket = tls.connect({ port: server.address().port, host: "127.0.0.1", servername, rejectUnauthorized: false }, () => { resolve(new crypto.X509Certificate(socket.getPeerCertificate().raw).subjectAltName); socket.destroy(); });
    socket.on("error", reject);
  });
  assert.match(await shown("noyau.local"), /localhost/, "off: the usual certificate");
  assert.deepEqual(easy.names(), []);
  await switchOn(pc);
  assert.equal(await shown("noyau.local"), "DNS:noyau.local");
  assert.deepEqual(easy.names(), ["noyau.local"]);
  assert.match(await shown("localhost"), /localhost/);
  await switchOff(pc);
  await easy.refresh();
  assert.deepEqual(easy.names(), []);
  assert.equal(await describe(pc.dataDir, "noyau.local"), null);
});

// The packets go through the real encoder: a malformed one would stop the server.
const packets = createRequire(createRequire(import.meta.url).resolve("multicast-dns"))("dns-packet");

function fakeMdns(answers = []) {
  const bus = new EventEmitter();
  return Object.assign(bus, { sent: [], query: () => bus.emit("response", { answers }), respond: (packet, done) => { packets.decode(packets.encode({ type: "response", ...packet })); bus.sent.push(packet); done(); }, destroy: () => { bus.isClosed = true; } });
}

test("the second Noyau of a network gets the next name", async () => {
  const taken = (name, data) => ({ name, type: "A", ttl: 120, data });
  const find = (answers) => freeName({ factory: () => fakeMdns(answers), own: () => new Set(["192.168.1.5"]), addresses: () => ["192.168.1.5"], intervalMs: 1 });
  assert.equal(await find([]), "noyau.local");
  assert.equal(await find([taken("noyau.local", "192.168.1.5")]), "noyau.local", "this computer's own answer");
  assert.equal(await find([taken("Noyau.local", "192.168.1.9"), taken("noyau-2.local", "192.168.1.8")]), "noyau-3.local");
});

test("the name is answered on every network while it is on, and withdrawn after", () => {
  const buses = new Map();
  let addresses = ["192.168.1.5", "10.0.0.5"];
  const responder = new EasyNameResponder({ factory: (options) => { const bus = fakeMdns(); buses.set(options.interface, bus); return bus; }, addresses: () => addresses });
  responder.sync("noyau.local"); responder.sync("noyau.local");
  const wifi = buses.get("192.168.1.5"), cable = buses.get("10.0.0.5");
  assert.equal(wifi.sent.length, 1);
  wifi.emit("query", { questions: [{ name: "Noyau.local", type: "A" }] });
  wifi.emit("query", { questions: [{ name: "other.local", type: "A" }] });
  assert.equal(wifi.sent.length, 2);
  assert.equal(cable.sent[0].answers[0].data, "10.0.0.5", "each network hears the address it can reach");
  addresses = ["192.168.1.5"];
  responder.sync("noyau.local");
  assert.ok(cable.isClosed && !wifi.isClosed);
  responder.sync("");
  assert.deepEqual([wifi.sent.at(-1).answers[0].name, wifi.sent.at(-1).answers[0].ttl], ["noyau.local", 0]);
  assert.ok(wifi.isClosed);
});

test("a Firefox profile kept in another folder is cleaned too", async (t) => {
  const pc = await computer(t), profile = path.join(pc.base, "elsewhere");
  await fs.mkdir(path.join(pc.home, ".mozilla/firefox"), { recursive: true });
  await fs.mkdir(profile);
  await fs.writeFile(path.join(profile, "cert9.db"), "");
  await fs.writeFile(path.join(pc.home, ".mozilla/firefox/profiles.ini"), `[Profile0]\nName=x\nIsRelative=0\nPath=${profile}\n`);
  await switchOn(pc);
  await switchOff(pc);
  assert.ok(pc.calls.some((call) => call.includes(`sql:${profile} -D`)));
});

test("on macOS nothing runs as administrator, and a refused window leaves no trace", async (t) => {
  const dataDir = await tmpFolder(t), calls = [], inputs = [];
  const asRoot = async () => assert.fail("no administrator step on macOS");
  const mac = (answer, taken = []) => macosSystem({ home: "/Users/x", isTaken: async (port) => taken.includes(port), run: async (command, args, { input = "" } = {}) => { calls.push(args.join(" ")); if (args[0] === "add-trusted-cert") inputs.push(`${args.at(-1)} ${input.startsWith("-----BEGIN CERTIFICATE-----")}`); return answer(args); } });
  const on = async (system) => enable({ dataDir, system, asRoot, prepared: await prepare({ dataDir, system, config: CONFIG, name: "noyau.local" }) });
  await assert.rejects(on(mac(() => { throw new Error("canceled"); })), { code: "trust_refused" });
  assert.equal(await readJournal(dataDir), null);
  await assert.rejects(on(mac(() => "", [443])), { code: "port_taken" });
  assert.deepEqual(inputs, ["/dev/fd/3 true"], "the checked authority itself, not its file");
  const system = mac(() => "", [80]);
  assert.deepEqual((await on(system)).ports, [443]);
  assert.match(calls.find((call) => call.startsWith("add-trusted-cert")), /-r trustRoot -p ssl -k \/Users\/x\/Library\/Keychains\/login\.keychain-db/);
  await on(system);
  const { ca } = await describe(dataDir, "noyau.local"), fingerprint = new crypto.X509Certificate(ca).fingerprint.replaceAll(":", "");
  assert.deepEqual((await disable({ dataDir, system, asRoot })).left, []);
  assert.ok(calls.some((call) => call.startsWith(`delete-certificate -Z ${fingerprint}`)), "only this certificate, by its fingerprint");
});

test("on macOS a refused window takes back the certificate it added, and never one that was already there", async (t) => {
  for (const wasThere of [false, true]) {
    const dataDir = await tmpFolder(t), { ca, label } = await ensureEasyCertificate(dataDir, "noyau.local"), fingerprint = new crypto.X509Certificate(ca).fingerprint.replaceAll(":", "");
    const kept = new Set(wasThere ? [fingerprint] : []);
    const system = macosSystem({ home: "/Users/x", isTaken: async () => false, run: async (_command, args) => {
      if (args[0] === "add-trusted-cert") { kept.add(fingerprint); throw new Error("canceled"); }
      if (args[0] === "delete-certificate") kept.delete(args[args.indexOf("-Z") + 1]);
      return args[0] === "find-certificate" ? [...kept].map((item) => `SHA-1 hash: ${item}\n`).join("") : "";
    } });
    await assert.rejects(system.trust({ ca, label }), { code: "trust_refused" });
    assert.equal(kept.has(fingerprint), wasThere);
  }
});

test("the Mac's own name lasts as long as it is on, and comes back when its helper stops", () => {
  const children = [];
  const names = new LocalName({ spawnImpl: (command, args) => { const child = Object.assign(new EventEmitter(), { args, stdin: { on() {}, destroy() { child.isKilled = true; } } }); children.push(child); return child; } });
  names.sync("noyau.local"); names.sync("noyau.local");
  assert.deepEqual(children.map((child) => child.args.at(-1)), ["127.0.0.1", "::1"], "without an IPv6 answer macOS waits five seconds");
  for (const child of children) assert.deepEqual(child.args.slice(3, 6), ["/usr/bin/dns-sd", "-lo", "-P"], "never announced to the network");
  children[0].emit("exit", 1);
  names.sync("noyau.local");
  assert.deepEqual(children.map((child) => child.args.at(-1)), ["127.0.0.1", "::1", "127.0.0.1"]);
  names.sync("");
  assert.ok(children[1].isKilled && children[2].isKilled);
});

test("the helpers of the Mac's name end with Noyau, also when it is killed", async (t) => {
  const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const until = async (check) => { for (let i = 0; i < 100 && !(await check()); i += 1) await new Promise((resolve) => setTimeout(resolve, 50)); return check(); };
  const dir = await tmpFolder(t), pids = path.join(dir, "pids"), helper = path.join(dir, "helper");
  await fs.writeFile(helper, `#!/bin/sh\necho $$ >> '${pids}'\nexec sleep 60\n`, { mode: 0o755 });
  const parent = `import { LocalName } from ${JSON.stringify(new URL("./macos.js", import.meta.url).href)}; new LocalName({ command: ${JSON.stringify(helper)} }).sync("noyau.local"); setInterval(() => {}, 1000);`;
  const read = async () => (await fs.readFile(pids, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map(Number);
  const noyau = spawn(process.execPath, ["--input-type=module", "-e", parent], { stdio: "ignore" });
  t.after(() => noyau.kill("SIGKILL"));
  assert.ok(await until(async () => (await read()).length === 2));
  const started = await read();
  assert.ok(started.every(isAlive));
  noyau.kill("SIGKILL");
  assert.ok(await until(() => !started.some(isAlive)), "nothing is left behind");

  const names = new LocalName({ command: helper });
  names.sync("noyau.local");
  assert.ok(await until(async () => (await read()).length === 4));
  const [one, two] = (await read()).slice(2);
  process.kill(one);
  assert.ok(await until(() => names.children.size === 1), "a helper that stops is noticed");
  names.stop();
  assert.ok(await until(() => !isAlive(two)));
});

test("nothing listens over IPv6 while macOS itself gives the name, and that follows a change of name", async (t) => {
  const free = await new Promise((resolve) => { const probe = net.createServer().listen(0, () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const ports = new EasyPorts({ onConnection: (socket) => socket.on("error", () => {}).end("hello"), isOpenToNetwork: () => true });
  t.after(() => ports.sync([]));
  const say = (host) => new Promise((resolve) => { let text = ""; net.connect(free, host).on("data", (part) => { text += part; }).on("close", () => resolve(text)).on("error", (error) => resolve(error.code)); });
  const hasIpv6 = Object.values(os.networkInterfaces()).flat().some((item) => item.address === "::1");
  for (const isIpv6 of [false, true, false]) {
    ports.sync([free], { isIpv6 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await say("127.0.0.1"), "hello");
    if (hasIpv6) assert.equal(await say("::1"), isIpv6 ? "hello" : "ECONNREFUSED");
  }
});

test("a caller is on this computer by loopback, or when both ends have the same address", () => {
  for (const [remoteAddress, localAddress, expected] of [["127.0.0.1", "127.0.0.1", true], ["::1", "::1", true], ["::ffff:127.0.0.1", "::ffff:127.0.0.1", true], ["192.168.1.5", "192.168.1.5", true], ["192.168.1.9", "192.168.1.5", false], ["fe80::2", "fe80::1", false], [undefined, undefined, false]]) assert.equal(isFromHere({ remoteAddress, localAddress }), expected, String(remoteAddress));
});

test("port 443 that already leads to this Noyau is not called another program", async (t) => {
  const dataDir = await tmpFolder(t), { cert, key } = await ensureEasyCertificate(dataDir, "noyau.local");
  let instance = "me";
  const server = https.createServer({ cert, key }, (_request, response) => response.end(JSON.stringify({ instance }))).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const { port } = server.address();
  assert.equal(await leadsHere(dataDir, { port }), false, "a Noyau that does not know itself says nothing");
  await fs.writeFile(path.join(dataDir, "instance-id"), "me\n");
  assert.equal(await leadsHere(dataDir, { port }), true);
  instance = "other";
  assert.equal(await leadsHere(dataDir, { port }), false);
  const system = macosSystem({ home: "/none", isTaken: async () => true });
  for (const [isHere, words] of [[true, /already leads to this Noyau/], [false, /Another program/]]) await assert.rejects(prepare({ dataDir, system, config: CONFIG, name: "noyau.local", leads: async () => isHere }), (error) => error.code === "port_taken" && words.test(error.message));
});

test("the extra port serves this computer, and closes when it is switched off", async (t) => {
  const free = await new Promise((resolve) => { const probe = net.createServer().listen(0, () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  let isOpen = false;
  const ports = new EasyPorts({ onConnection: (socket) => socket.on("error", () => {}).end("hello"), isOpenToNetwork: () => isOpen });
  t.after(() => ports.sync([]));
  const say = (host) => new Promise((resolve) => { let text = ""; net.connect(free, host).on("data", (part) => { text += part; }).on("close", () => resolve(text)).on("error", () => {}); });
  ports.sync([free]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await say("127.0.0.1"), "hello");
  assert.equal(await portTaken(free), true);
  const lan = Object.values(os.networkInterfaces()).flat().find((item) => item.family === "IPv4" && !item.internal);
  if (lan) assert.equal(await say(lan.address), "hello", "this computer, by its own address");
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item.family === "IPv6");
  if (addresses.some((item) => item.internal)) assert.equal(await say("::1"), "hello");
  isOpen = true;
  if (lan) assert.equal(await say(lan.address), "hello");
  ports.sync([]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await portTaken(free), false);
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

test("the panel shows the changes, asks who you are, switches it on and off", async (t) => {
  const env = await computer(t), before = await env.tree(), { ask, settled, audit } = await panel(t, { env });
  const preview = await ask("POST", "/preview");
  assert.equal(preview.body.name, "noyau.local");
  assert.ok(preview.body.changes.includes("/etc/hosts"));
  assert.equal(await env.tree(), before, "reading the changes makes none");
  assert.equal(await readJournal(env.dataDir), null);
  assert.equal((await ask("GET", "/device")).body.url, null);

  assert.equal((await ask("POST", "/enable", { password: "wrong" })).status, 401);
  assert.equal(await env.tree(), before);
  const started = await ask("POST", "/enable", { password: "right", name: "noyau.local" });
  assert.equal(started.body.job.isRunning, true);
  assert.equal((await ask("POST", "/disable", { password: "right" })).status, 409, "one change at a time");
  assert.equal((await settled()).state, "active");
  const device = (await ask("GET", "/device", null, { "x-who": "member" })).body;
  assert.equal(device.url, "https://noyau.local");
  assert.equal(device.fingerprint, (await describe(env.dataDir, "noyau.local")).fingerprint);

  await ask("POST", "/disable", { password: "right" });
  assert.equal((await settled()).state, "off");
  assert.equal(await env.tree(), before);
  assert.deepEqual(audit.map((entry) => entry.action), ["easy-address.enable", "easy-address.disable"]);
});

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

test("a password window that is closed leaves nothing, and the panel says why", async (t) => {
  const env = await computer(t), before = await env.tree();
  const { ask, settled } = await panel(t, { env, asRoot: async () => { throw new Error("closed"); } });
  await ask("POST", "/enable", { password: "right" });
  const view = await settled();
  assert.deepEqual([view.state, view.job.error], ["off", "closed"]);
  assert.equal(await env.tree(), before);
  await assert.rejects(fs.access(path.join(env.dataDir, "easy-address")));
});

test("the password window is only offered in an open desktop session", async () => {
  const linux = (facts, { session = "3", isInstalled = true } = {}) => noDesktopReason({ platform: "linux", uid: 1000, exists: async () => isInstalled, run: async (_command, args) => (args[0] === "show-user" ? `${session}\n` : facts) });
  assert.equal(await linux("Remote=no\nType=wayland\nActive=yes\n"), null);
  for (const facts of ["Remote=no\nType=tty\nActive=yes\n", "Remote=yes\nType=x11\nActive=yes\n", "Remote=no\nType=x11\nActive=no\n", ""]) assert.ok(await linux(facts), facts);
  assert.ok(await linux("Remote=no\nType=x11\nActive=yes\n", { session: "" }));
  assert.ok(await linux("Remote=no\nType=x11\nActive=yes\n", { isInstalled: false }));
  const mac = (name) => noDesktopReason({ platform: "darwin", run: async () => `${name}\n` });
  assert.equal(await mac("Aqua"), null);
  assert.ok(await mac("Background"));
});

/** Windows seen from WSL: answers each question, and gives `code` when the administrator window is answered. */
function windowsComputer({ ports = "", code = 0, taken = [], isOffered = true, curl = { code: 0, stdout: '{"instance":"me"}' }, isTrusted = "False" } = {}) {
  const decode = (text) => Buffer.from(text, "base64").toString("utf16le"), scripts = [];
  const run = async (command, args, { input = "" } = {}) => {
    if (command.endsWith("curl.exe")) return curl;
    if (input) { scripts.push(decode(input)); return { code, stdout: "" }; }
    const script = decode(args.at(-1));
    if (script.includes("Get-NetTCPConnection")) return { code: 0, stdout: `ports:${ports}\r\n` };
    if (script.includes("GetHostAddresses")) return { code: 0, stdout: taken.some((name) => script.includes(`'${name}'`)) ? "taken\r\n" : "free\r\n" };
    return { code: 0, stdout: `${isTrusted}\r\n` };
  };
  return { scripts, system: windowsSystem({ windows: { isOn: true, system32: "/sys", powershell: "/sys/powershell.exe" }, run, isOffered }) };
}

test("on Windows one administrator window does everything, and undoes it", async (t) => {
  const dataDir = await tmpFolder(t), { system, scripts } = windowsComputer({ taken: ["noyau.local"] });
  const prepared = await prepare({ dataDir, system, config: CONFIG });
  assert.equal(prepared.certificate.name, "noyau-2.local", "a name another computer has is left to it");
  await enable({ dataDir, system, prepared, asRoot: () => assert.fail("nothing to change inside Linux") });
  assert.equal(scripts.length, 1);
  for (const part of ["'443 4243'", "'80 4242'", "noyau-2.local", "exit 3"]) assert.ok(scripts[0].includes(part), part);
  assert.equal((await easyState({ dataDir, instanceId: "me", system })).state, "active");
  await disable({ dataDir, system });
  assert.equal(scripts.length, 2);
  for (const part of ["'127.0.0.1/4243'", "'127.0.0.1/4242'", prepared.certificate.ca && new crypto.X509Certificate(prepared.certificate.ca).fingerprint.replaceAll(":", "")]) assert.ok(scripts[1].includes(part), part);
  assert.equal(await readJournal(dataDir), null);
});

test("on Windows a taken port, a refused window and an unreachable name are said", async (t) => {
  const dataDir = await tmpFolder(t);
  await assert.rejects(prepare({ dataDir, system: windowsComputer({ ports: "80,443" }).system, config: CONFIG }), { code: "port_taken" });
  assert.deepEqual((await prepare({ dataDir, system: windowsComputer({ ports: "80" }).system, config: CONFIG })).plan.ports, [443]);
  for (const [code, reason] of [[5, "trust_refused"], [3, "port_taken"], [4, "name_taken"]]) {
    const { system } = windowsComputer({ code });
    await assert.rejects(enable({ dataDir, system, prepared: await prepare({ dataDir, system, config: CONFIG }) }), { code: reason });
    assert.equal(await readJournal(dataDir), null);
  }
  const { system } = windowsComputer();
  await enable({ dataDir, system, prepared: await prepare({ dataDir, system, config: CONFIG }) });
  for (const [curl, words] of [[{ code: 6, stdout: "" }, /does not know the name/], [{ code: 7, stdout: "" }, /Nothing answers on port 443/], [{ code: 60, stdout: "" }, /not trusted/]]) assert.match((await easyState({ dataDir, instanceId: "me", system: windowsComputer({ curl }).system })).reasons[0], words);
  await assert.rejects(disable({ dataDir, system: windowsComputer({ code: 5 }).system }), { code: "trust_refused" });
  assert.ok(await readJournal(dataDir), "still on: the journal stays");
});

test("Windows is not offered yet: the command, the panel and the installer's question stay away, and switching off still works", async (t) => {
  assert.equal(IS_WINDOWS_OFFERED, false);
  assert.equal(await systemFor({ platform: "linux", isWsl: true }).unsupported(), NOT_ON_WINDOWS);
  const dataDir = await tmpFolder(t), { system, scripts } = windowsComputer({ isOffered: false }), lines = [];
  const command = (action, isJson = false) => easyAddressCommand({ action, dataDir, config: CONFIG, isWsl: true, name: "", isAccepted: true, isJson, confirm: async () => true, log: (line) => lines.push(line), system });
  await assert.rejects(command("enable"), { code: "unsupported", message: NOT_ON_WINDOWS });
  await command("status");
  assert.deepEqual(lines.splice(0), [`Easy address: not available · ${NOT_ON_WINDOWS}`]);
  await command("status", true);
  assert.equal(JSON.parse(lines.pop()).unsupported, NOT_ON_WINDOWS);
  assert.deepEqual(await fs.readdir(dataDir), []);

  const { ask, settled } = await panel(t, { env: { dataDir, system }, whyNoDesktop: async () => null });
  const view = (await ask("GET", "/")).body;
  assert.deepEqual([view.isOffered, view.unsupported], [false, NOT_ON_WINDOWS]);
  assert.equal((await ask("POST", "/preview")).body.blocked, NOT_ON_WINDOWS);
  await ask("POST", "/enable", { password: "right", name: "noyau.local" });
  assert.equal((await settled()).job.error, NOT_ON_WINDOWS);
  assert.deepEqual([scripts.length, await readJournal(dataDir)], [0, null]);

  const earlier = windowsComputer().system;
  await enable({ dataDir, system: earlier, prepared: await prepare({ dataDir, system: earlier, config: CONFIG }) });
  await command("disable");
  assert.deepEqual([scripts.length, await readJournal(dataDir)], [1, null]);
});

test("what Windows runs as administrator is the script it was given, and nothing from the journal", async (t) => {
  const { ca } = await ensureEasyCertificate(await tmpFolder(t), "noyau.local");
  assert.throws(() => enableScript({ name: "x'; evil", ca, targets: [[443, 4243]] }));
  assert.throws(() => disableScript({ thumbprint: "'; evil", targets: [] }));
  assert.ok(!disableScript({ thumbprint: "", targets: [[443, "1'; evil"], [22, 4242]] }).match(/evil|4242/));
  const { args, input } = elevated("exit 0");
  const outer = Buffer.from(args.at(-1), "base64").toString("utf16le"), inner = Buffer.from(outer.match(/FromBase64String\('([^']+)'\)/)[1], "base64").toString("utf16le");
  assert.ok(inner.includes(crypto.createHash("sha256").update(input).digest("hex")));
  assert.ok(args.join(" ").length < 8000, "Windows limits the length of a command");
});

test("on Windows the administrator side trusts neither the person's folders nor the journal", async (t) => {
  const { ca } = await ensureEasyCertificate(await tmpFolder(t), "noyau.local");
  const outer = Buffer.from(elevated("exit 0").args.at(-1), "base64").toString("utf16le"), inner = Buffer.from(outer.match(/FromBase64String\('([^']+)'\)/)[1], "base64").toString("utf16le");
  assert.match(inner, /^\$env:PSModulePath=\[IO\.Path\]::Combine\(\$PSHOME,'Modules'\);/, "before the first command");
  const on = enableScript(/** @type {any} */ ({ name: "noyau.local", ca, targets: [[443, 4243]], held: [80, 443] })), off = disableScript({ thumbprint: "A".repeat(40), targets: [[443, 4243]] });
  for (const script of [on, off, outer]) { assert.doesNotMatch(script, /\$env:SystemRoot/); assert.doesNotMatch(script, /& netsh/); }
  assert.match(on, /\$held=@\(443,80 \| Where-Object \{ \$text -cne \$before -and \(Rule \$_\) \}\)/, "Windows says which ports are ours");
  assert.match(off, /-and \$_\.Subject -cmatch '\^CN=Noyau noyau/, "only a certificate of ours is taken out");
  assert.deepEqual(await windowsComputer().system.distrust({ targets: [] }), ["Windows"], "without its certificate, the person is told");
});

test("switching it on again never takes a port another program holds", async (t) => {
  const config = CONFIG;
  const onWindows = windowsComputer({ ports: "80,443" }).system, windowsPlan = await onWindows.plan({ name: "noyau.local", ...config, held: [443] });
  assert.deepEqual(windowsPlan.ports, [443]);
  assert.equal(windowsPlan.warnings.length, 1);
  assert.deepEqual((await onWindows.plan({ name: "noyau.local", ...config, held: [443, 80] })).ports, [443, 80]);
  const onMac = macosSystem({ home: "/none", isTaken: async () => true });
  assert.deepEqual((await onMac.plan({ held: [443] })).ports, [443]);
  const env = await computer(t, { listening: [80] });
  await enable({ dataDir: env.dataDir, system: env.system, asRoot: env.asRoot, prepared: await prepare({ dataDir: env.dataDir, system: env.system, config, name: "noyau.local" }) });
  const active = linuxSystem({ root: env.root, home: env.home, searchPath: "/usr/bin", run: async (_command, args) => (args[0] === "is-active" ? "active\n" : "") });
  const { plan } = await prepare({ dataDir: env.dataDir, system: active, config });
  assert.deepEqual(plan.ports, [443]);
});
