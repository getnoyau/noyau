// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { askAgent, knownHostKeys, RelayGuard, SshAgentRelay, verifyHostSignature } from "./ssh-agent-relay.js";

const str = (value) => { const body = Buffer.from(value); const head = Buffer.alloc(4); head.writeUInt32BE(body.length); return Buffer.concat([head, body]); };
const mpint = (value) => str(value[0] & 0x80 ? Buffer.concat([Buffer.from([0]), value]) : value);
const b64 = (value) => Buffer.from(value, "base64url");

function host(type) {
  if (type === "ssh-ed25519") {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    return { blob: Buffer.concat([str(type), str(b64(publicKey.export({ format: "jwk" }).x))]), sign: (data) => Buffer.concat([str(type), str(crypto.sign(null, data, privateKey))]) };
  }
  if (type === "ssh-rsa") {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" });
    return { blob: Buffer.concat([str(type), mpint(b64(jwk.e)), mpint(b64(jwk.n))]), sign: (data) => Buffer.concat([str("rsa-sha2-512"), str(crypto.sign("sha512", data, privateKey))]) };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  return {
    blob: Buffer.concat([str(type), str("nistp256"), str(Buffer.concat([Buffer.from([4]), b64(jwk.x), b64(jwk.y)]))]),
    sign: (data) => { const raw = crypto.sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }); return Buffer.concat([str(type), str(Buffer.concat([mpint(raw.subarray(0, 32)), mpint(raw.subarray(32))]))]); },
  };
}

const github = host("ssh-ed25519"), elsewhere = host("ssh-ed25519");
const SESSION = crypto.randomBytes(32);
const bind = (server, session = SESSION, { forwarding = 0, signature = server.sign(session) } = {}) => Buffer.concat([Buffer.from([27]), str("session-bind@openssh.com"), str(server.blob), str(session), str(signature), Buffer.from([forwarding])]);
const signRequest = ({ session = SESSION, user = "git", service = "ssh-connection", method = "publickey" } = {}) => Buffer.concat([Buffer.from([13]), str("key"), str(Buffer.concat([str(session), Buffer.from([50]), str(user), str(service), str(method), Buffer.from([1]), str("ssh-ed25519"), str("key")])), Buffer.alloc(4)]);
const guard = () => new RelayGuard(new Set([github.blob.toString("base64")]));
const answer = (value) => (value === "forward" ? value : value[0]);

test("host signatures: ed25519, ecdsa and rsa, refused once altered", () => {
  for (const type of ["ssh-ed25519", "ecdsa-sha2-nistp256", "ssh-rsa"]) {
    const server = host(type);
    assert.equal(verifyHostSignature(server.blob, SESSION, server.sign(SESSION)), true, type);
    assert.equal(verifyHostSignature(server.blob, crypto.randomBytes(32), server.sign(SESSION)), false, type);
  }
});

test("signs for git on a known host, and nothing else", () => {
  const ok = guard();
  assert.equal(answer(ok.decide(Buffer.from([11]))), "forward");
  assert.equal(answer(ok.decide(signRequest())), 5, "nothing before the server has proved who it is");
  assert.equal(answer(ok.decide(bind(github))), 6);
  assert.equal(answer(ok.decide(signRequest())), "forward");
  assert.equal(answer(ok.decide(signRequest({ method: "publickey-hostbound-v00@openssh.com" }))), "forward");
  assert.equal(answer(ok.decide(signRequest({ user: "me" }))), 5, "a shell account");
  assert.equal(answer(ok.decide(signRequest({ session: crypto.randomBytes(32) }))), 5, "another connection");
  assert.equal(answer(ok.decide(Buffer.concat([Buffer.from([13]), str("key"), str("SSHSIGdata"), Buffer.alloc(4)]))), 5, "signing a file");
  for (const type of [17, 18, 19, 22, 23, 25]) assert.equal(answer(ok.decide(Buffer.from([type]))), 5, `request ${type}`);
});

test("a server that is not a Git host, a borrowed signature and a forwarded agent are refused", () => {
  for (const [label, frame] of [["localhost", bind(elsewhere)], ["borrowed", bind(github, SESSION, { signature: elsewhere.sign(SESSION) })], ["other session", bind(github, SESSION, { signature: github.sign(crypto.randomBytes(32)) })], ["forwarded", bind(github, SESSION, { forwarding: 1 })]]) {
    const check = guard();
    assert.equal(answer(check.decide(frame)), 5, label);
    assert.equal(answer(check.decide(signRequest())), 5, label);
  }
  const twice = guard();
  twice.decide(bind(github));
  assert.equal(answer(twice.decide(bind(github))), 5);
  assert.equal(answer(twice.decide(signRequest())), 5, "a connection serves one server");
});

test("relay: real sockets, only known Git hosts, never this machine's own key", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-relay-"));
  const seen = [];
  const agent = net.createServer((socket) => socket.on("data", (chunk) => {
    seen.push(chunk[4]);
    const reply = chunk[4] === 11 ? Buffer.concat([Buffer.from([12, 0, 0, 0, 1]), str("key"), str("me")]) : Buffer.concat([Buffer.from([14]), str("signature")]);
    const head = Buffer.alloc(4); head.writeUInt32BE(reply.length); socket.write(Buffer.concat([head, reply]));
  }));
  const upstream = path.join(dir, "real.sock");
  await new Promise((resolve) => agent.listen(upstream, resolve));
  fs.mkdirSync(path.join(dir, "ssh"));
  fs.writeFileSync(path.join(dir, "ssh", "known_hosts"), `github.com ssh-ed25519 ${github.blob.toString("base64")}\ngitlab.com ssh-ed25519 ${elsewhere.blob.toString("base64")}\nmy-server ssh-ed25519 AAAA\n`);
  const relay = new SshAgentRelay({ dir: path.join(dir, "relay"), privateDir: path.join(dir, "keys"), env: { SSH_AUTH_SOCK: upstream, PATH: process.env.PATH }, sshDir: path.join(dir, "ssh"), localHostKeys: () => new Set([elsewhere.blob.toString("base64")]), identityFiles: async () => [] });
  t.after(() => { relay.close(); agent.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual(await relay.start(), { available: true, reason: null, hosts: ["github.com"] });
  assert.equal(fs.readFileSync(relay.knownHosts, "utf8"), `github.com ssh-ed25519 ${github.blob.toString("base64")}\n`);
  assert.equal((await askAgent(relay.socket, Buffer.from([11])))[0], 12);
  seen.length = 0;
  assert.equal((await askAgent(relay.socket, signRequest()))[0], 5);
  assert.deepEqual(seen, [], "the real agent never hears about a refused request");
});

test("no known Git host or no key: unavailable, with the reason", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-relay-"));
  const relay = new SshAgentRelay({ dir: path.join(dir, "relay"), privateDir: path.join(dir, "keys"), env: { PATH: process.env.PATH }, sshDir: path.join(dir, "ssh"), localHostKeys: () => new Set(), identityFiles: async () => [path.join(dir, "missing")] });
  t.after(() => { relay.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual(await relay.start(), { available: false, reason: "no-host", hosts: [] });
  fs.mkdirSync(path.join(dir, "ssh"));
  fs.writeFileSync(path.join(dir, "ssh", "known_hosts"), `github.com ssh-ed25519 ${github.blob.toString("base64")}\n`);
  assert.deepEqual(await relay.refresh(), { available: false, reason: "no-key", hosts: ["github.com"] });
  assert.deepEqual(await knownHostKeys(["-oProxyCommand=x"], { file: "/dev/null" }), [], "a host name is never an option");
});
