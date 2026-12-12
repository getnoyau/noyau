// SPDX-License-Identifier: AGPL-3.0-only
// Lends the owner's SSH keys to isolated agents for git only. The keys stay in the real ssh-agent, outside the sandbox; the
// relay answers a signature request only when the SSH server has proved it is a known Git host, and only for the user "git".
// Handing over the real socket would let an agent run `ssh me@localhost` and leave its sandbox.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const FAILURE = Buffer.from([5]);
const SUCCESS = Buffer.from([6]);
const REQUEST_IDENTITIES = 11;
const IDENTITIES_ANSWER = 12;
const SIGN_REQUEST = 13;
const EXTENSION = 27;
const USERAUTH_REQUEST = 50;
const MAX_FRAME_BYTES = 256 * 1024;
const MAX_SOCKET_PATH_BYTES = 107;
const UPSTREAM_TIMEOUT_MS = 30_000;
const REFRESH_MS = 30_000;
const USERAUTH_METHODS = new Set(["publickey", "publickey-hostbound-v00@openssh.com"]);
export const GIT_HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "codeberg.org", "ssh.dev.azure.com", "git.sr.ht"];

// SSH wire format: every string is a uint32 length followed by its bytes.
class Reader {
  constructor(buffer) { this.buffer = buffer; this.offset = 0; }

  take(length) {
    if (this.offset + length > this.buffer.length) throw new Error("Truncated SSH message.");
    const slice = this.buffer.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  byte() { return this.take(1)[0]; }

  string() { return this.take(this.take(4).readUInt32BE()); }

  text() { return this.string().toString("utf8"); }
}

const unsigned = (value) => { let start = 0; while (start < value.length - 1 && value[start] === 0) start += 1; return value.subarray(start); };
const ECDSA = { nistp256: ["P-256", 32, "sha256"], nistp384: ["P-384", 48, "sha384"], nistp521: ["P-521", 66, "sha512"] };
const RSA_HASHES = { "rsa-sha2-256": "sha256", "rsa-sha2-512": "sha512" };

/** Whether `signature` (SSH format) is `hostKey`'s signature of `data`. */
export function verifyHostSignature(hostKey, data, signature) {
  const key = new Reader(hostKey);
  const type = key.text();
  const reader = new Reader(signature);
  const algorithm = reader.text();
  const blob = reader.string();
  if (type === "ssh-ed25519" && algorithm === type) {
    const publicKey = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.string().toString("base64url") }, format: "jwk" });
    return crypto.verify(null, data, publicKey, blob);
  }
  if (type === "ssh-rsa" && RSA_HASHES[algorithm]) {
    const e = unsigned(key.string()), n = unsigned(key.string());
    return crypto.verify(RSA_HASHES[algorithm], data, crypto.createPublicKey({ key: { kty: "RSA", n: n.toString("base64url"), e: e.toString("base64url") }, format: "jwk" }), blob);
  }
  const curve = ECDSA[type.replace(/^ecdsa-sha2-/, "")];
  if (!curve || algorithm !== type) return false;
  const [crv, size, hash] = curve;
  key.string();
  const point = key.string();
  if (point.length !== 1 + size * 2 || point[0] !== 4) return false;
  const parts = new Reader(blob);
  const raw = [unsigned(parts.string()), unsigned(parts.string())].map((part) => { if (part.length > size) throw new Error("Invalid ECDSA signature."); return Buffer.concat([Buffer.alloc(size - part.length), part]); });
  const publicKey = crypto.createPublicKey({ key: { kty: "EC", crv, x: point.subarray(1, 1 + size).toString("base64url"), y: point.subarray(1 + size).toString("base64url") }, format: "jwk" });
  return crypto.verify(hash, data, { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.concat(raw));
}

/** One client connection's rules. hostKeys: Set of base64 host keys of the allowed Git hosts. */
export class RelayGuard {
  constructor(hostKeys) { this.hostKeys = hostKeys; this.session = null; this.binds = 0; }

  /** "forward", or the answer to give without asking the real agent. */
  decide(frame) {
    try {
      const type = frame[0];
      if (type === REQUEST_IDENTITIES && frame.length === 1) return "forward";
      if (type === EXTENSION) return this.bind(new Reader(frame.subarray(1))) ? SUCCESS : FAILURE;
      if (type === SIGN_REQUEST) return this.signAllowed(new Reader(frame.subarray(1))) ? "forward" : FAILURE;
    } catch { /* malformed: refused below */ }
    return FAILURE;
  }

  // ssh names the server it talks to, with that server's signature over the session: it cannot be made up inside the sandbox.
  bind(reader) {
    if (reader.text() !== "session-bind@openssh.com") return false;
    this.session = null;
    this.binds += 1;
    const hostKey = reader.string(), session = reader.string(), signature = reader.string();
    const forwarding = reader.byte() !== 0;
    if (this.binds > 1 || forwarding || !session.length || !this.hostKeys.has(hostKey.toString("base64"))) return false;
    if (!verifyHostSignature(hostKey, session, signature)) return false;
    this.session = Buffer.from(session);
    return true;
  }

  signAllowed(reader) {
    if (!this.session) return false;
    reader.string();
    const data = new Reader(reader.string());
    return data.string().equals(this.session) && data.byte() === USERAUTH_REQUEST && data.text() === "git"
      && data.text() === "ssh-connection" && USERAUTH_METHODS.has(data.text());
  }
}

/** Splits a stream into ssh-agent messages. */
function frames(onFrame, onInvalid) {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32BE();
      if (!length || length > MAX_FRAME_BYTES) return onInvalid();
      if (pending.length < 4 + length) return undefined;
      const frame = Buffer.from(pending.subarray(4, 4 + length));
      pending = pending.subarray(4 + length);
      onFrame(frame);
    }
    return undefined;
  };
}
const packed = (frame) => { const head = Buffer.alloc(4); head.writeUInt32BE(frame.length); return Buffer.concat([head, frame]); };

/** One request to a real ssh-agent. */
export function askAgent(socketPath, frame, { timeoutMs = UPSTREAM_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    const fail = (error) => { socket.destroy(); reject(error); };
    socket.setTimeout(timeoutMs, () => fail(new Error("ssh-agent did not answer.")));
    socket.on("error", fail);
    socket.on("close", () => reject(new Error("ssh-agent closed the connection.")));
    socket.on("data", frames((answer) => { resolve(answer); socket.destroy(); }, () => fail(new Error("Invalid ssh-agent answer."))));
    socket.write(packed(frame));
  });
}

async function identityCount(socketPath) {
  if (!socketPath) return 0;
  const answer = await askAgent(socketPath, Buffer.from([REQUEST_IDENTITIES]), { timeoutMs: 3000 }).catch(() => null);
  return answer?.[0] === IDENTITIES_ANSWER ? answer.readUInt32BE(1) : 0;
}

const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i;
/** Keys the owner already trusts for these hosts (known_hosts, hashed names included): [{ host, type, key }]. */
export async function knownHostKeys(hosts, { file = path.join(os.homedir(), ".ssh", "known_hosts"), run = execFileAsync } = {}) {
  const found = await Promise.all(hosts.filter((host) => HOST.test(host)).map(async (host) => {
    const { stdout } = await run("ssh-keygen", ["-F", host, "-f", file], { timeout: 5000 }).catch(() => ({ stdout: "" }));
    return stdout.split("\n").filter((line) => line && !/^[#@]/.test(line)).map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length >= 3).map(([, type, key]) => ({ host, type, key }));
  }));
  return found.flat();
}

/** Key files ssh would use for this host (~/.ssh/config, else the default names). */
async function configuredIdentityFiles(host, { run = execFileAsync } = {}) {
  const { stdout } = await run("ssh", ["-G", `git@${host}`], { timeout: 5000 }).catch(() => ({ stdout: "" }));
  return [...stdout.matchAll(/^identityfile (.+)$/gm)].map(([, file]) => file.replace(/^~(?=\/)/, os.homedir()));
}

function machineHostKeys(dir = "/etc/ssh") {
  const keys = new Set();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return keys; }
  for (const name of names) if (/^ssh_host_.*_key\.pub$/.test(name)) {
    try { keys.add(fs.readFileSync(path.join(dir, name), "utf8").trim().split(/\s+/)[1]); } catch { /* unreadable: ignored */ }
  }
  return keys;
}

export class SshAgentRelay {
  /** dir: folder mounted in the sandboxes (socket and known_hosts only). gitHosts(): extra hosts, such as a connected GitLab server. */
  constructor({ dir, privateDir, gitHosts = () => [], env = process.env, sshDir = path.join(os.homedir(), ".ssh"), localHostKeys = machineHostKeys, identityFiles = configuredIdentityFiles }) {
    Object.assign(this, { dir, privateDir, gitHosts, env, sshDir, localHostKeys, identityFiles });
    this.socket = path.join(dir, "agent.sock");
    this.knownHosts = path.join(dir, "known_hosts");
    this.hostKeys = new Set();
    this.hosts = [];
    this.upstreams = [];
  }

  /** Starts once, then refreshes the keys and hosts. Returns { available, reason, hosts }. */
  async start() {
    if (this.starting && Date.now() - this.startedAt < REFRESH_MS) return this.starting;
    this.startedAt = Date.now();
    const previous = this.starting || Promise.resolve();
    this.starting = previous.then(() => this.refresh()).catch((error) => ({ available: false, reason: "failed", detail: error.message, hosts: [] }));
    return this.starting;
  }

  async refresh() {
    if (Buffer.byteLength(this.socket) > MAX_SOCKET_PATH_BYTES) return { available: false, reason: "path", hosts: [] };
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const own = this.localHostKeys();
    // This machine's own host key never counts as a Git host, even when it also serves Git.
    const keys = (await knownHostKeys([...new Set([...GIT_HOSTS, ...this.gitHosts()])], { file: path.join(this.sshDir, "known_hosts") })).filter(({ key }) => !own.has(key));
    this.hostKeys = new Set(keys.map(({ key }) => key));
    this.hosts = [...new Set(keys.map(({ host }) => host))];
    fs.writeFileSync(this.knownHosts, keys.map(({ host, type, key }) => `${host} ${type} ${key}\n`).join(""), { mode: 0o600 });
    this.upstreams = await this.findUpstreams();
    await this.listen();
    if (!this.hosts.length) return { available: false, reason: "no-host", hosts: [] };
    if (!this.upstreams.length) return { available: false, reason: "no-key", hosts: this.hosts };
    return { available: true, reason: null, hosts: this.hosts };
  }

  // The session's ssh-agent, then one of Noyau's holding the keys ssh would use for these hosts, when they have no passphrase.
  async findUpstreams() {
    const session = this.env.SSH_AUTH_SOCK;
    const own = await this.ownAgent();
    const counts = await Promise.all([session, own].map(identityCount));
    return [session, own].filter((_, index) => counts[index]);
  }

  async ownAgent() {
    const socket = path.join(this.privateDir, "keys.sock");
    const files = await Promise.all(this.hosts.map((host) => this.identityFiles(host)));
    const keys = [...new Set(files.flat())].filter((file) => fs.existsSync(file));
    if (!keys.length || Buffer.byteLength(socket) > MAX_SOCKET_PATH_BYTES) return null;
    if (this.agent && this.agentKeys === keys.join("\n") && await identityCount(socket)) return socket;
    this.stopOwnAgent();
    fs.mkdirSync(this.privateDir, { recursive: true, mode: 0o700 });
    fs.rmSync(socket, { force: true });
    this.agent = spawn("ssh-agent", ["-D", "-a", socket], { stdio: "ignore" });
    this.agentKeys = keys.join("\n");
    this.agent.on("error", () => {});
    this.agent.unref();
    for (let attempt = 0; attempt < 40 && !fs.existsSync(socket); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    const env = { PATH: this.env.PATH, HOME: this.env.HOME, SSH_AUTH_SOCK: socket, SSH_ASKPASS_REQUIRE: "never" };
    for (const key of keys) await this.addKey(key, env);
    return socket;
  }

  // A session of its own: without a terminal, ssh-add fails at once on a key with a passphrase instead of waiting for it.
  addKey(key, env) {
    return new Promise((resolve) => {
      const child = spawn("ssh-add", ["-q", key], { env, stdio: "ignore", detached: true, timeout: 5000 });
      child.on("error", resolve);
      child.on("exit", resolve);
    });
  }

  async listen() {
    if (this.server?.listening && fs.existsSync(this.socket)) return;
    this.server?.close();
    fs.rmSync(this.socket, { force: true });
    this.server = net.createServer((client) => this.serve(client));
    await new Promise((resolve, reject) => { this.server.once("error", reject); this.server.listen(this.socket, resolve); });
    fs.chmodSync(this.socket, 0o600);
    this.server.unref();
  }

  serve(client) {
    const guard = new RelayGuard(this.hostKeys);
    let queue = Promise.resolve();
    client.on("error", () => client.destroy());
    client.on("data", frames((frame) => {
      queue = queue.then(async () => {
        const decision = guard.decide(frame);
        const answer = decision === "forward" ? await this.forward(frame) : decision;
        if (!client.destroyed) client.write(packed(answer));
      });
    }, () => client.destroy()));
  }

  // Both agents as one: their keys are listed together, and the one that holds the key signs.
  async forward(frame) {
    const answers = [];
    for (const upstream of this.upstreams) {
      const answer = await askAgent(upstream, frame).catch(() => null);
      if (!answer || answer.equals(FAILURE)) continue;
      if (frame[0] === SIGN_REQUEST) return answer;
      if (answer[0] === IDENTITIES_ANSWER) answers.push(answer);
    }
    if (!answers.length) return FAILURE;
    const head = Buffer.alloc(5);
    head[0] = IDENTITIES_ANSWER;
    head.writeUInt32BE(answers.reduce((sum, answer) => sum + answer.readUInt32BE(1), 0), 1);
    return Buffer.concat([head, ...answers.map((answer) => answer.subarray(5))]);
  }

  stopOwnAgent() { this.agent?.kill(); this.agent = null; }

  close() { this.server?.close(); this.stopOwnAgent(); }
}
