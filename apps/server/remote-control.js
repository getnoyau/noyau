// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Where the RustDesk of this computer is reached: what the owner typed, else its direct access when it answers here.
// The password is never read, kept or put in a link: RustDesk asks for it.
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const DIRECT_PORT = 21118;
const PROBE_MS = 500;
// An ID, a host name or an IPv4, with an optional port: nothing that could add a parameter to the link.
const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9._-]{2,62}(:[0-9]{1,5})?$/;
// Networks of virtual machines and containers lead nowhere from another device.
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|bridge)/;

// RustDesk shows its ID in groups of digits: "123 456 789".
export function cleanAddress(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const address = /^[0-9 ]+$/.test(text) ? text.replace(/ /g, "") : text;
  return !address || ADDRESS.test(address) ? address : null;
}

const rank = (address) => (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) ? 0 : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address) ? 1 : 2);

// -> the address another device most likely reaches: the one this request came in on, else the home network, else a VPN.
export function localAddress(interfaces = os.networkInterfaces(), arrivedOn = "") {
  const found = Object.entries(interfaces).filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, list]) => (list || []).filter((item) => item.family === "IPv4" && !item.internal && rank(item.address) < 2).map((item) => item.address));
  const used = arrivedOn.replace(/^::ffff:/, "");
  return found.includes(used) ? used : found.sort((a, b) => rank(a) - rank(b))[0] || "";
}

export const directAccessAnswers = (port = DIRECT_PORT) => new Promise((resolve) => {
  const socket = net.connect({ host: "127.0.0.1", port });
  const end = (answers) => { socket.destroy(); resolve(answers); };
  socket.setTimeout(PROBE_MS, () => end(false));
  socket.once("connect", () => end(true)).once("error", () => end(false));
});

export function createRemoteControl({ dataDirectory, interfaces = () => os.networkInterfaces(), answers = () => directAccessAnswers() }) {
  const file = path.join(dataDirectory, "remote-control.json");
  const saved = async () => cleanAddress((await readJsonFile(file, {}))?.address) || "";

  async function read(arrivedOn = "") {
    const own = await saved();
    const found = (await answers()) ? localAddress(interfaces(), arrivedOn) : "";
    return { address: own || (found && `${found}:${DIRECT_PORT}`), saved: own, isDetected: !own && Boolean(found) };
  }

  async function save(value) {
    const address = cleanAddress(value);
    if (address === null) throw Object.assign(new Error("Type a RustDesk ID, or an address such as 192.168.1.20:21118."), { statusCode: 400 });
    await writeJsonAtomic(file, { address });
  }

  return { read, save };
}
