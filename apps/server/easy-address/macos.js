// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy address on macOS. No administrator step: any program may listen on ports 80 and 443 of every address, and the
// login keychain, which Safari, Chrome and Firefox all read, only needs the person's answer to one system window.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
// The person has to read the system window and type a password.
const WINDOW_TIMEOUT_MS = 5 * 60_000;
const PORT_CHECK_MS = 1000;
const INPUT = "/dev/fd/3";

/** `input` reaches the command as the file INPUT, already deleted: no other program can swap it while the person reads the window. */
async function runCommand(command, args, { input = "" } = {}) {
  if (!input) return execute(command, args, { encoding: "utf8", timeout: WINDOW_TIMEOUT_MS }).then(({ stdout }) => stdout);
  const tmpPath = path.join(os.tmpdir(), `noyau-${crypto.randomUUID()}`), handle = await fs.open(tmpPath, "wx+", 0o600);
  try {
    await fs.rm(tmpPath);
    await handle.write(input, 0);
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "ignore", handle.fd], timeout: WINDOW_TIMEOUT_MS });
    const [code] = await once(child, "exit");
    if (code !== 0) throw new Error(`${path.basename(command)} stopped with code ${code}`);
    return "";
  } finally { await handle.close(); }
}

const connects = (port) => new Promise((resolve) => {
  const socket = net.connect({ host: "127.0.0.1", port, timeout: PORT_CHECK_MS });
  const done = (answer) => { socket.destroy(); resolve(answer); };
  socket.once("connect", () => done(true)).once("timeout", () => done(false)).once("error", () => done(false));
});
const refusesToListen = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once("error", () => resolve(true));
  server.listen(port, "0.0.0.0", () => server.close(() => resolve(false)));
});
/** macOS lets a second program listen next to one bound to a single address: both have to be asked. */
export const portTaken = async (port) => await connects(port) || refusesToListen(port);

/** @param {{ home: string, run?: typeof runCommand, isTaken?: typeof portTaken }} options */
export function macosSystem({ home, run = runCommand, isTaken = portTaken }) {
  const keychain = path.join(home, "Library/Keychains/login.keychain-db");
  const fingerprintOf = (ca) => new crypto.X509Certificate(ca).fingerprint.replaceAll(":", "");
  const isInKeychain = async (fingerprint) => (await run("/usr/bin/security", ["find-certificate", "-a", "-Z", keychain]).catch(() => "")).includes(fingerprint);
  const remove = (fingerprint) => run("/usr/bin/security", ["delete-certificate", "-Z", fingerprint, keychain]).catch(() => {});
  return {
    unsupported: async () => null,

    /** `held`: ports Noyau already has; the others may belong to another program, also when it is only repaired. */
    async plan({ held = [] }) {
      const [isHttpsTaken, isHttpTaken] = await Promise.all([443, 80].map((port) => !held.includes(port) && isTaken(port)));
      if (isHttpsTaken) throw Object.assign(new Error("Another program already uses port 443 on this computer. Nothing was changed; the address with a port keeps working."), { code: "port_taken" });
      return { files: [], userFiles: [], packages: [], prepare: [], start: [], stop: [], ports: isHttpTaken ? [443] : [443, 80],
        warnings: isHttpTaken ? ["Another program uses port 80: type https:// in front of the address."] : [],
        notes: ["macOS will ask for your password once, to trust the certificate."],
        after: ["The first time, macOS asks whether Chrome or Firefox may find devices on local networks. Answer Allow: otherwise that browser cannot open the address. To change the answer: System Settings, Privacy & Security, Local Network."] };
    },

    async trust({ ca }) {
      const fingerprint = fingerprintOf(ca), wasThere = await isInKeychain(fingerprint);
      try { await run("/usr/bin/security", ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain, INPUT], { input: ca }); } catch {
        // macOS adds the certificate before it asks whether to trust it.
        if (!wasThere) await remove(fingerprint);
        throw Object.assign(new Error("macOS did not get your agreement to trust the certificate. This computer was left as it was."), { code: "trust_refused" });
      }
      return { done: [keychain], failed: [] };
    },

    async distrust({ ca }) {
      // Without it, nothing says which certificate to take out: the person is told.
      if (!ca) return [keychain];
      const fingerprint = fingerprintOf(ca);
      await run("/usr/bin/security", ["remove-trusted-cert", INPUT], { input: ca }).catch(() => {});
      await remove(fingerprint);
      return await isInKeychain(fingerprint) ? [keychain] : [];
    },

    undo: async () => ({ files: [], left: [] }),
    missingDirs: async () => [],
    ownDirs: () => [],
    stop: [],
  };
}

/** The name this Mac already answers to on its networks, such as "studio.local". */
export const ownName = (run = runCommand) => run("/usr/sbin/scutil", ["--get", "LocalHostName"]).then((text) => `${text.trim().toLowerCase()}.local`, () => "");

const LOOPBACKS = ["127.0.0.1", "::1"];
// The registration ends with Noyau, also when Noyau is killed: its end of the pipe closes, and the shell stops the command.
const WITH_PARENT = 'exec 3<&0; "$@" 3<&- </dev/null & helper=$!; (cat <&3 >/dev/null; kill "$helper" 2>/dev/null) & watch=$!; exec 3<&-; wait "$helper"; kill "$watch" 2>/dev/null';

/**
 * This Mac does not hear the network answers of its own programs: it gets its easy name from the system's own service, for
 * itself only. The registration lasts as long as the processes. Both kinds of address: without an IPv6 answer, macOS waits
 * five seconds for one at every visit.
 */
export class LocalName {
  constructor({ spawnImpl = spawn, command = "/usr/bin/dns-sd" } = {}) {
    this.spawnImpl = spawnImpl;
    this.command = command;
    /** @type {Map<string, import("node:child_process").ChildProcess>} */
    this.children = new Map();
    this.name = "";
  }

  sync(name) {
    if (name !== this.name) this.stop();
    if (!name) return;
    this.name = name;
    for (const address of LOOPBACKS) if (!this.children.has(address)) this.#register(address);
  }

  #register(address) {
    const service = address === "::1" ? "Noyau easy address (IPv6)" : "Noyau easy address";
    const child = this.spawnImpl("/bin/sh", ["-c", WITH_PARENT, "noyau-easy-name", this.command, "-lo", "-P", service, "_https._tcp", "local", "443", this.name, address], { stdio: ["pipe", "ignore", "ignore"] });
    child.stdin?.on("error", () => {});
    this.children.set(address, child);
    // Gone for any reason: the next sync registers it again.
    const forget = () => { if (this.children.get(address) === child) this.children.delete(address); };
    child.once("error", forget);
    child.once("exit", forget);
  }

  stop() {
    for (const child of this.children.values()) child.stdin?.destroy();
    this.children.clear();
    this.name = "";
  }
}
