// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy address on Linux: a line in /etc/hosts, ports 80 and 443 redirected in the kernel, and the browsers' trust.
// Redirected rather than proxied: behind a proxy every caller looks local, and Noyau gives local callers more rights.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isEmptyPolicy, withAuthority, withoutAuthority } from "./firefox-policy.js";

const execute = promisify(execFile);
/** @param {string} command @param {string[]} args @param {{ input?: string }} [options] */
export const runCommand = (command, args, { input = "" } = {}) => {
  const running = execute(command, args, { encoding: "utf8", timeout: 30_000 });
  running.child.stdin?.on("error", () => {}).end(input);
  return running.then(({ stdout }) => stdout);
};

// What the administrator step runs is only looked for here: the search path belongs to the person.
const SYSTEM_FOLDERS = ["/usr/sbin", "/sbin", "/usr/bin", "/bin"];
const HOSTS = "/etc/hosts";
const HOSTS_MARK = "# noyau easy address";
const RULES = "/etc/noyau/easy-address.nft";
const UNIT = "/etc/systemd/system/noyau-easy-address";
const SOCKET = `${UNIT}.socket`, HOLDER = `${UNIT}-port.service`, REDIRECT = `${UNIT}.service`;
const FIREFOX_ETC = "/etc/firefox/policies";
const FLATPAK_ARCH = { x64: "x86_64", arm64: "aarch64" }[process.arch] || process.arch;
const FLATPAK_CONFIG = `extension/org.mozilla.firefox.systemconfig/${FLATPAK_ARCH}/stable/policies`;
const CHROMIUM_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser", "vivaldi"];
const CHROMIUM_FLATPAKS = ["com.google.Chrome", "org.chromium.Chromium", "com.microsoft.Edge", "com.brave.Browser", "com.vivaldi.Vivaldi"];
// A policy file shipped next to Firefox by a distribution or an administrator is read instead of the one in /etc.
const FIREFOX_DISTRIBUTIONS = ["/usr/lib/firefox", "/usr/lib64/firefox", "/usr/lib/firefox-esr", "/opt/firefox"].map((dir) => `${dir}/distribution/policies.json`);
const CERTUTIL_PACKAGES = [
  { manager: "apt-get", name: "libnss3-tools", install: "DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get install -y libnss3-tools >/dev/null", remove: "dpkg -r libnss3-tools" },
  { manager: "dnf", name: "nss-tools", install: "dnf install -y nss-tools >/dev/null", remove: "rpm -e nss-tools" },
  { manager: "zypper", name: "mozilla-nss-tools", install: "zypper --non-interactive install mozilla-nss-tools >/dev/null", remove: "rpm -e mozilla-nss-tools" },
  { manager: "pacman", name: "nss", install: "pacman -S --noconfirm --needed nss >/dev/null", remove: "pacman -R --noconfirm nss" },
];

const CA_FILE = "noyau-easy-address.pem";
const policyFiles = (dir) => [`${dir}/policies.json`, `${dir}/${CA_FILE}`];
const SYSTEM_FILES = [HOSTS, RULES, SOCKET, HOLDER, REDIRECT, ...policyFiles(FIREFOX_ETC)];
const FLATPAK_SYSTEM = "/var/lib/flatpak";
const FLATPAK_SYSTEM_FILES = policyFiles(path.join(FLATPAK_SYSTEM, FLATPAK_CONFIG));
const SHARED_DIRS = ["/", "/etc", "/etc/systemd/system", FLATPAK_SYSTEM];
const OWN_DIRS = new Set([...SYSTEM_FILES, ...FLATPAK_SYSTEM_FILES].flatMap((file) => { const dirs = []; for (let dir = path.dirname(file); !SHARED_DIRS.includes(dir); dir = path.dirname(dir)) dirs.push(dir); return dirs; }));
/** Among these folders, those made for our files alone. */
const ownDirs = (dirs) => dirs.filter((dir) => OWN_DIRS.has(dir));

/** Removal commands of the packages Noyau installed; each one refuses when something else needs the package by now. */
export const packageRemovals = (names) => CERTUTIL_PACKAGES.filter((item) => names.includes(item.name)).map((item) => `${item.remove} >/dev/null 2>&1 || true`);

const readOrNull = (file) => fs.readFile(file, "utf8").catch((error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; });

/** @param {{ root?: string, home: string, run?: typeof runCommand, searchPath?: string }} options `root` prefixes system paths in tests. */
export function linuxSystem({ root = "", home, run = runCommand, searchPath = process.env.PATH || "" }) {
  const at = (file) => path.join(root || "/", file);
  const exists = (file) => fs.access(file).then(() => true, () => false);
  const folders = [...searchPath.split(":"), "/usr/sbin", "/sbin", "/snap/bin"].filter(Boolean);
  const command = async (name, among = folders) => { for (const folder of among) if (await exists(at(path.join(folder, name)))) return path.join(folder, name); return null; };
  const systemCommand = (name) => command(name, SYSTEM_FOLDERS);
  const flatpakRoots = [{ dir: FLATPAK_SYSTEM, isSystem: true }, { dir: path.join(home, ".local/share/flatpak"), isSystem: false }];
  const flatpaks = async (app) => { const found = []; for (const item of flatpakRoots) if (await exists(item.isSystem ? at(path.join(item.dir, "app", app)) : path.join(item.dir, "app", app))) found.push(item); return found; };

  /** Why this computer cannot have it, or null. */
  async function unsupported() {
    if (await exists(at("/.dockerenv"))) return "Noyau runs in a container here. Set the address up on the computer that runs it.";
    if (!(await exists(at("/run/systemd/system")))) return "This needs systemd, which this computer does not use.";
    if (!(await systemCommand("nft"))) return "This needs the nft command (package nftables).";
    if ((await fs.lstat(at(HOSTS)).catch(() => null))?.isSymbolicLink()) return "The system manages /etc/hosts itself here, so Noyau cannot add its name.";
    return null;
  }

  /** Ports among 80 and 443 that another program holds: our own socket says which ones are ours. */
  async function takenPorts() {
    const held = (await readOrNull(at(SOCKET)) || "").match(/(?<=^ListenStream=\S*:)\d+$/gm)?.map(Number) || [];
    const ours = held.length > 0 && (await run("systemctl", ["is-active", "noyau-easy-address.socket"]).catch(() => "")).trim() === "active";
    const listening = new Set();
    for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
      for (const line of (await readOrNull(at(table)) || "").split("\n").slice(1)) {
        const fields = line.trim().split(/\s+/);
        if (fields[3] === "0A") listening.add(Number.parseInt(fields[1].split(":").at(-1) || "", 16));
      }
    }
    return [80, 443].filter((port) => listening.has(port) && !(ours && held.includes(port)));
  }

  async function browsers() {
    const chromium = [], firefoxFlatpaks = await flatpaks("org.mozilla.firefox");
    for (const name of CHROMIUM_COMMANDS) if (await command(name)) chromium.push(name);
    for (const app of CHROMIUM_FLATPAKS) if ((await flatpaks(app)).length) chromium.push(app);
    const hasFirefox = Boolean(await command("firefox") || await command("firefox-esr"));
    return { chromium, hasFirefox, firefoxFlatpaks };
  }

  /** NSS stores the installed Chromium browsers read; the usual one is created when missing. */
  async function chromiumStores() {
    const { chromium } = await browsers();
    if (!chromium.length) return [];
    const stores = [];
    const usual = path.join(home, ".pki/nssdb"), modern = path.join(home, ".local/share/pki/nssdb");
    if (await exists(modern)) stores.push(modern);
    if (!stores.length || await exists(usual)) stores.push(usual);
    if (await exists(path.join(home, "snap/chromium/current"))) stores.push(path.join(home, "snap/chromium/current/.pki/nssdb"));
    for (const app of CHROMIUM_FLATPAKS) if (chromium.includes(app)) stores.push(path.join(home, ".var/app", app, ".pki/nssdb"));
    return stores;
  }

  async function firefoxProfiles() {
    const parents = [".mozilla/firefox", ".config/mozilla/firefox", "snap/firefox/common/.mozilla/firefox", ".var/app/org.mozilla.firefox/.mozilla/firefox", ".var/app/org.mozilla.firefox/config/mozilla/firefox"];
    const profiles = [];
    for (const parent of parents) {
      // Profiles kept elsewhere are listed with their full path.
      const listed = (await readOrNull(path.join(home, parent, "profiles.ini")) || "").matchAll(/^Path=(\/.+)$/gm);
      for (const [, profile] of listed) if (await exists(path.join(profile.trim(), "cert9.db"))) profiles.push(profile.trim());
      for (const name of await fs.readdir(path.join(home, parent)).catch(() => [])) {
        const profile = path.join(home, parent, name);
        if (await exists(path.join(profile, "cert9.db"))) profiles.push(profile);
      }
    }
    return profiles;
  }

  /** Files and commands that switch it on. `userFiles` need no administrator rights. */
  async function plan({ name, ca, port, httpsPort }) {
    const taken = await takenPorts();
    if (taken.includes(443)) throw Object.assign(new Error("Another program already uses port 443 on this computer. Nothing was changed; the address with a port keeps working."), { code: "port_taken" });
    const warnings = [], ports = [[443, httpsPort], ...(taken.includes(80) ? [] : [[80, port]])];
    if (taken.includes(80)) warnings.push("Another program uses port 80: type https:// in front of the address.");
    const nft = await systemCommand("nft");
    const files = [], userFiles = [], packages = [];
    const change = async (file, after, list = files) => { const before = await readOrNull(list === files ? at(file) : file); list.push({ path: file, before, after: typeof after === "function" ? after(before) : after }); };
    await change(HOSTS, (text) => withHost(text || "", name));
    await change(RULES, redirectRules(ports));
    await change(SOCKET, socketUnit(ports));
    await change(HOLDER, HOLDER_UNIT);
    await change(REDIRECT, redirectUnit(nft));

    const { chromium, hasFirefox, firefoxFlatpaks } = await browsers();
    const addPolicy = async (dir, seenAs, list) => {
      const caPath = path.join(seenAs, CA_FILE);
      await change(path.join(dir, "policies.json"), (text) => withAuthority(text, caPath), list);
      await change(path.join(dir, CA_FILE), ca, list);
    };
    try {
      for (const file of hasFirefox ? FIREFOX_DISTRIBUTIONS : []) if (await exists(at(file))) throw Object.assign(new Error(`This computer already gives Firefox its own policies (${file}).`), { code: "firefox_managed" });
      if (hasFirefox) await addPolicy(FIREFOX_ETC, FIREFOX_ETC, files);
      for (const item of firefoxFlatpaks) await addPolicy(path.join(item.dir, FLATPAK_CONFIG), "/app/etc/firefox/policies", item.isSystem ? files : userFiles);
    } catch (error) {
      if (error.code !== "firefox_managed") throw error;
      warnings.push(`${error.message} Firefox was left alone and will keep warning.`);
    }
    if ((chromium.length || hasFirefox || firefoxFlatpaks.length) && !(await command("certutil"))) {
      for (const item of CERTUTIL_PACKAGES) if (!packages.length && await systemCommand(item.manager)) packages.push(item);
      if (!packages.length) warnings.push("The certutil command is missing: Chrome and similar browsers will keep warning.");
    }
    return { files, userFiles, warnings, packages, ports: ports.map(([from]) => from), prepare: packages.map((item) => item.install), start: START, stop: STOP };
  }

  const certutil = async (args, options = {}) => { const file = await command("certutil"); if (!file) throw new Error("certutil is missing"); return run(file, args, options); };

  async function trust({ ca, label }) {
    const done = [], failed = [];
    for (const store of await chromiumStores()) {
      try {
        if (!(await exists(path.join(store, "cert9.db")))) { await fs.mkdir(store, { recursive: true, mode: 0o700 }); await certutil(["-d", `sql:${store}`, "-N", "--empty-password"]); }
        await certutil(["-d", `sql:${store}`, "-A", "-t", "C,,", "-n", label], { input: ca });
        done.push(store);
      } catch { failed.push(store); }
    }
    return { done, failed };
  }

  // Takes the authority out of every store and Firefox profile that has it; returns those that still do.
  /** @param {{ label: string, stores?: string[], ca?: string }} authority */
  async function distrust({ label, stores = [] }) {
    const left = [];
    for (const store of new Set([...stores, ...await firefoxProfiles()])) {
      if (!(await exists(path.join(store, "cert9.db")))) continue;
      try {
        const names = (await certutil(["-d", `sql:${store}`, "-L"])).split("\n").map((line) => line.replace(/\s+\S*,\S*,\S*\s*$/, "").trim()).filter((entry) => entry.includes(label));
        for (const entry of names) await certutil(["-d", `sql:${store}`, "-D", "-n", entry]);
      } catch { left.push(store); }
    }
    return left;
  }

  /**
   * What takes our part out of the files, worked out from what they hold now. `created`: files that did not exist before.
   * The journal is in the person's folder: it chooses neither the files nor a word of what goes in them.
   */
  async function undo({ isUser = false, created = [] } = {}) {
    const files = [], left = [];
    for (const file of isUser ? policyFiles(path.join(flatpakRoots[1].dir, FLATPAK_CONFIG)) : [...SYSTEM_FILES, ...FLATPAK_SYSTEM_FILES]) {
      const before = await readOrNull(isUser ? file : at(file));
      if (before === null) continue;
      let after = null;
      if (file === HOSTS) after = withoutHost(before);
      else if (file.endsWith("/policies.json")) {
        const caPath = path.join(file.startsWith(FIREFOX_ETC) ? FIREFOX_ETC : "/app/etc/firefox/policies", CA_FILE);
        if (!before.includes(caPath)) continue;
        try { after = withoutAuthority(before, caPath); } catch { left.push(file); continue; }
        if (created.includes(file) && isEmptyPolicy(after)) after = null;
      }
      if (after !== before) files.push({ path: file, before, after });
    }
    return { files, left };
  }

  const missingDirs = async (files) => {
    const found = new Set();
    for (const file of files) for (let dir = path.dirname(file.path); dir !== path.dirname(dir) && !(await exists(file.isUser ? dir : at(dir))); dir = path.dirname(dir)) found.add(dir);
    return [...found].sort((a, b) => b.length - a.length);
  };

  return { unsupported, takenPorts, browsers, plan, trust, distrust, undo, missingDirs, ownDirs, stop: STOP };
}

const hostLine = (name) => `127.0.0.1\t${name}\t${HOSTS_MARK}`;
const withoutHost = (text) => text.split("\n").filter((line) => !line.endsWith(HOSTS_MARK)).join("\n");

export function withHost(text, name) {
  const kept = withoutHost(text);
  const other = kept.split("\n").find((line) => !line.trim().startsWith("#") && line.replace(/#.*/, "").trim().split(/\s+/).slice(1).includes(name));
  if (other) throw Object.assign(new Error(`${name} already has a line in /etc/hosts: ${other.trim()}`), { code: "name_taken" });
  return `${kept}${kept && !kept.endsWith("\n") ? "\n" : ""}${hostLine(name)}\n`;
}

export const redirectRules = (ports) => `# Noyau easy address: 443 and 80 reach Noyau with the caller's own address. Removed by: noyau easy-address disable
table ip noyau_easy_address {}
delete table ip noyau_easy_address
table ip noyau_easy_address {
  chain incoming { type nat hook prerouting priority dstnat; policy accept;
${ports.map(([from, to]) => `    fib daddr type local tcp dport ${Number(from)} redirect to :${Number(to)}`).join("\n")}
  }
  chain local { type nat hook output priority -100; policy accept;
${ports.map(([from, to]) => `    oifname "lo" tcp dport ${Number(from)} redirect to :${Number(to)}`).join("\n")}
  }
}
`;

// The socket holds the ports without ever answering: a web server installed later gets the usual "address already in
// use" instead of losing its traffic, and the redirect stays off when the ports are taken at startup.
const socketUnit = (ports) => `[Unit]
Description=Ports kept for the Noyau easy address

[Socket]
${ports.map(([from]) => `ListenStream=0.0.0.0:${Number(from)}`).join("\n")}
Service=noyau-easy-address-port.service

[Install]
WantedBy=sockets.target
`;

const HOLDER_UNIT = `[Unit]
Description=Keeps the ports of the Noyau easy address

[Service]
ExecStart=/bin/sleep infinity
DynamicUser=yes
`;

const redirectUnit = (nft) => `[Unit]
Description=Noyau easy address
BindsTo=noyau-easy-address.socket
After=noyau-easy-address.socket nftables.service firewalld.service ufw.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=${nft} -f ${RULES}
ExecStop=${nft} delete table ip noyau_easy_address

[Install]
WantedBy=multi-user.target
`;

const UNITS = "noyau-easy-address.socket noyau-easy-address.service";
const START = ["systemctl daemon-reload", `systemctl enable --quiet ${UNITS}`, `systemctl restart ${UNITS}`];
const STOP = ["systemctl disable --now --quiet noyau-easy-address.service noyau-easy-address.socket 2>/dev/null || true", "systemctl stop noyau-easy-address-port.service 2>/dev/null || true"];
