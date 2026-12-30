// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy address on macOS. No administrator step: any program may listen on ports 80 and 443 of every address, and the
// login keychain, which Safari, Chrome and Firefox all read, only needs the person's answer to one system window.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
// The person has to read the system window and type a password.
const WINDOW_TIMEOUT_MS = 5 * 60_000;
const PORT_CHECK_MS = 1000;
const runCommand = (command, args) => execute(command, args, { encoding: "utf8", timeout: WINDOW_TIMEOUT_MS }).then(({ stdout }) => stdout);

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
  return {
    unsupported: async () => null,

    async plan({ isOn = false }) {
      const [isHttpsTaken, isHttpTaken] = isOn ? [false, false] : await Promise.all([443, 80].map((port) => isTaken(port)));
      if (isHttpsTaken) throw Object.assign(new Error("Another program already uses port 443 on this computer. Nothing was changed; the address with a port keeps working."), { code: "port_taken" });
      return { files: [], userFiles: [], packages: [], prepare: [], start: [], stop: [], ports: isHttpTaken ? [443] : [443, 80],
        warnings: isHttpTaken ? ["Another program uses port 80: type https:// in front of the address."] : [],
        notes: ["macOS will ask for your password once, to trust the certificate."],
        after: ["The first time, macOS asks whether Chrome or Firefox may find devices on local networks. Answer Allow: otherwise that browser cannot open the address. To change the answer: System Settings, Privacy & Security, Local Network."] };
    },

    async trust({ caFile }) {
      try { await run("/usr/bin/security", ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain, caFile]); } catch {
        throw Object.assign(new Error("macOS did not get your agreement to trust the certificate. This computer was left as it was."), { code: "trust_refused" });
      }
      return { done: [keychain], failed: [] };
    },

    async distrust({ ca, caFile }) {
      const fingerprint = new crypto.X509Certificate(ca).fingerprint.replaceAll(":", "");
      await run("/usr/bin/security", ["remove-trusted-cert", caFile]).catch(() => {});
      await run("/usr/bin/security", ["delete-certificate", "-Z", fingerprint, keychain]).catch(() => {});
      const left = await run("/usr/bin/security", ["find-certificate", "-a", "-Z", keychain]).catch(() => "");
      return left.includes(fingerprint) ? [keychain] : [];
    },

    undoFile: async () => null,
    missingDirs: async () => [],
    stop: [],
  };
}

/**
 * This Mac does not hear the network answers of its own programs: it gets its easy name from the system's own service, for
 * itself only. The registration lasts as long as the process.
 */
export class LocalName {
  constructor({ spawnImpl = spawn } = {}) {
    this.spawnImpl = spawnImpl;
    /** @type {import("node:child_process").ChildProcess | null} */
    this.child = null;
    this.name = "";
  }

  sync(name) {
    if (name === this.name && (this.child || !name)) return;
    this.stop();
    if (!name) return;
    this.name = name;
    const child = this.spawnImpl("/usr/bin/dns-sd", ["-lo", "-P", "Noyau easy address", "_https._tcp", "local", "443", name, "127.0.0.1"], { stdio: "ignore" });
    this.child = child;
    // Gone for any reason: the next sync registers it again.
    const forget = () => { if (this.child === child) this.child = null; };
    child.once("error", forget);
    child.once("exit", forget);
  }

  stop() {
    this.child?.kill();
    this.child = null;
    this.name = "";
  }
}
