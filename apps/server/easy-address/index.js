// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy address, https://noyau.local: switched on and off by the CLI with the person's consent, served by the server.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import { unwatchFile, watchFile } from "node:fs";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { PROBE_PATH } from "../../../packages/shared/exposure-logic.js";
import { EASY_NAME, describe, ensureEasyCertificate } from "./certificate.js";
import { journalFile, readJournal, removeEasyFiles, removeJournal, writeJournal } from "./journal.js";
import { linuxSystem, packageRemovals } from "./linux.js";
import { macosSystem } from "./macos.js";
import { freeName } from "./mdns.js";
import { ROOT_SHELL, rootScript } from "./root-script.js";
import { windowsSystem } from "./windows.js";

const CHECK_TIMEOUT_MS = 4000;
const WATCH_MS = 2000;
const CHECK_ATTEMPTS = 10;

/** The system part for this computer, or the reason there is none yet. */
export function systemFor({ platform = process.platform, isWsl = false, home = os.homedir() } = {}) {
  if (platform === "linux" && !isWsl) return linuxSystem({ home });
  if (platform === "darwin") return macosSystem({ home });
  if (platform === "linux") return windowsSystem();
  return { unsupported: async () => "The easy address is not available on this system." };
}

/** Runs a script with administrator rights: at most one password, asked by sudo itself or by the desktop's own window. */
export function runAsRoot(script, { spawnImpl = spawn, uid = process.getuid?.(), command = ["/usr/bin/sudo", "-p", "Password of this computer: ", ...ROOT_SHELL] } = {}) {
  return new Promise((resolve, reject) => {
    const [file, ...args] = uid === 0 ? ROOT_SHELL : command;
    const child = spawnImpl(file, args, { stdio: ["pipe", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve(undefined) : reject(Object.assign(new Error("The administrator step did not finish. This computer was left as it was."), { code: "root_failed" }))));
    child.stdin.on("error", () => {});
    child.stdin.end(script);
  });
}

async function writeUserFiles(files) {
  for (const file of files) {
    if (file.after === null) { await fs.rm(file.path, { force: true }); continue; }
    await fs.mkdir(path.dirname(file.path), { recursive: true });
    await fs.writeFile(file.path, file.after);
  }
}

/** Why this computer cannot have the easy address, or null. */
export const whyUnavailable = async ({ system, config }) => (config.behindProxy ? "Noyau is behind a proxy, which already gives it an address." : system.unsupported());

/** What enabling would do, without doing it. */
export async function prepare({ dataDir, system, config, name = "", findName = system.findName || freeName, leads = leadsHere }) {
  const reason = await whyUnavailable({ system, config });
  if (reason) throw Object.assign(new Error(reason), { code: "unsupported" });
  const journal = await readJournal(dataDir);
  const chosen = name || journal?.name || await findName();
  if (!EASY_NAME.test(chosen)) throw new Error("The name must be noyau.local, or noyau-2.local to noyau-9.local.");
  if (journal && journal.name !== chosen) throw new Error(`The easy address is already ${journal.name}. Switch it off first to change its name.`);
  const certificate = await ensureEasyCertificate(dataDir, chosen, { isNew: !journal });
  if (!certificate) throw new Error("The certificate of the easy address could not be created.");
  try {
    return { journal, certificate, plan: await system.plan({ name: chosen, ca: certificate.ca, port: config.port, httpsPort: config.httpsPort, held: journal?.ports || [] }) };
  } catch (error) {
    // Not another program: a redirect or a proxy set up by hand already brings the port here.
    if (error.code === "port_taken" && await leads(dataDir)) error.message = "Port 443 already leads to this Noyau, through something set up outside the easy address. Nothing was changed. Remove it first, then try again.";
    throw error;
  }
}

/** Whether port 443 of this computer already reaches this same Noyau. Only an identifier is compared: no trust needed. */
export async function leadsHere(dataDir, { port = 443 } = {}) {
  const instanceId = (await fs.readFile(path.join(dataDir, "instance-id"), "utf8").catch(() => "")).trim();
  return Boolean(instanceId) && (await askNoyau({ name: "localhost", address: "127.0.0.1", port, rejectUnauthorized: false })).instance === instanceId;
}

/** What a prepared plan changes, in words. */
export function changesOf({ plan, certificate }) {
  return [
    ...[...plan.files, ...plan.userFiles].filter((file) => file.before !== file.after).map((file) => file.path),
    ...(plan.changes || []),
    ...plan.packages.map((item) => `package ${item.name}, which adds the certificate to your browsers`),
    `the browsers of this account trust a new certificate, valid for ${certificate.name} only`,
  ];
}

/** Applies a prepared plan. Running it again repairs or updates. */
export async function enable({ dataDir, system, prepared, asRoot = runAsRoot }) {
  const { journal, certificate, plan } = prepared;
  const both = (known = [], added = []) => [...new Set([...known, ...added])];
  const next = {
    name: certificate.name, label: certificate.label,
    // Files that did not exist: only these may be removed once emptied.
    created: both(journal?.created, [...plan.files, ...plan.userFiles].filter((file) => file.before === null).map((file) => file.path)),
    dirs: system.ownDirs(both(journal?.dirs, await system.missingDirs(plan.files))),
    userDirs: both(journal?.userDirs, await system.missingDirs(plan.userFiles.map((file) => ({ ...file, isUser: true })))),
    packages: both(journal?.packages, plan.packages.map((item) => item.name)),
    stores: journal?.stores || [], warnings: plan.warnings, ports: plan.ports, targets: plan.targets, needsRoot: plan.files.length > 0,
  };
  // Written before anything changes: a stop half-way can still be undone. The server waits for the final one.
  if (!journal) await writeJournal(dataDir, { ...next, isPending: true });
  let agreed = null;
  try {
    if (plan.files.length) await asRoot(rootScript({ files: plan.files, dirs: next.dirs, prepare: plan.prepare, start: plan.start, stop: journal ? [] : plan.stop }));
    // Trust that needs the person's agreement comes before anything is recorded as on.
    else agreed = await system.trust(certificate, plan);
  } catch (error) {
    if (!journal) await removeJournal(dataDir);
    throw error;
  }
  await writeJournal(dataDir, next);
  await writeUserFiles(plan.userFiles);
  const { done, failed } = agreed || await system.trust(certificate, plan);
  next.stores = both(next.stores, done);
  if (failed.length) next.warnings = [...next.warnings, `The certificate could not be added for these browsers: ${failed.join(", ")}`];
  await writeJournal(dataDir, next);
  return next;
}

/** Puts this computer back as it was. Returns what could not be cleaned, for the person to see. */
export async function disable({ dataDir, system, asRoot = runAsRoot }) {
  const journal = await readJournal(dataDir);
  if (!journal) return null;
  const inSystem = await system.undo({ created: journal.created }), inUser = await system.undo({ created: journal.created, isUser: true });
  // Before the administrator step, which may take certutil away again.
  const certificate = await describe(dataDir, journal.name);
  const left = await system.distrust({ label: journal.label, stores: journal.stores, targets: journal.targets, ca: certificate?.ca });
  if (journal.needsRoot || inSystem.files.length) await asRoot(rootScript({ files: inSystem.files, dirs: system.ownDirs(journal.dirs), stop: system.stop, start: ["systemctl daemon-reload", ...packageRemovals(journal.packages)], isRemoval: true }));
  await writeUserFiles(inUser.files);
  for (const dir of journal.userDirs) await fs.rmdir(dir).catch(() => {});
  await removeEasyFiles(dataDir);
  return { name: journal.name, left: [...left, ...inSystem.left, ...inUser.left] };
}

/** @returns {Promise<{ instance?: string, error?: string }>} */
function askNoyau({ name, ca = undefined, address, port = 443, rejectUnauthorized = true }) {
  return new Promise((resolve) => {
    const request = https.get({ host: address, port, servername: name, ca, rejectUnauthorized, path: PROBE_PATH, headers: { Host: name }, timeout: CHECK_TIMEOUT_MS, agent: false }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (part) => { if (text.length < 4096) text += part; }).on("end", () => { try { resolve({ instance: JSON.parse(text).instance }); } catch { resolve({ error: "not_noyau" }); } });
    });
    request.once("timeout", () => request.destroy(new Error("timeout")));
    request.once("error", (error) => resolve({ error: String(/** @type {any} */ (error).code || error.message) }));
  });
}

/** Asked with a real request, never deduced from the journal. */
export async function easyState({ dataDir, instanceId, system = /** @type {any} */ ({}), lookup = system.lookup || dns.lookup, ask = system.ask || askNoyau, attempts = 1 }) {
  const journal = await readJournal(dataDir);
  if (!journal) return { state: "off" };
  const certificate = await describe(dataDir, journal.name);
  const base = { name: journal.name, url: `https://${journal.name}`, warnings: journal.warnings };
  const partial = (reason) => ({ ...base, state: "partial", reasons: [reason, ...journal.warnings] });
  if (journal.isPending) return partial("Turning it on was interrupted: enable the easy address again, or disable it.");
  if (!certificate) return partial("Its certificate is missing, or is not the one Noyau made: disable the easy address, then enable it again.");
  const address = (await lookup(journal.name, { family: 4 }).catch(() => null))?.address;
  const unknownName = `This computer does not know the name ${journal.name}: enable the easy address again.`;
  if (!address) return partial(unknownName);
  let answer = /** @type {any} */ ({});
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
    answer = await ask({ name: journal.name, ca: certificate.ca, address });
    if (answer.instance) break;
  }
  if (answer.error === "ENOTFOUND") return partial(unknownName);
  if (answer.error === "ECONNREFUSED") return partial("Nothing answers on port 443: check that Noyau is running, then enable the easy address again.");
  if (!answer.instance) return partial(`Something else answers on port 443, or Noyau needs a restart (${answer.error || "no answer"}).`);
  if (instanceId && answer.instance !== instanceId) return partial("Another Noyau answers at this address.");
  return journal.warnings.length ? { ...base, state: "partial", reasons: journal.warnings } : { ...base, state: "active" };
}

export const stateAfterEnable = (options) => easyState({ ...options, attempts: CHECK_ATTEMPTS });

/** What the running server needs: the name to accept and its certificate, read again when the CLI changes them. */
export function easyAddressServer({ dataDir }) {
  let name = "", context = null, servedCertificate = "", ports = [], authority = /** @type {Buffer | null} */ (null);
  const refresh = async () => {
    const journal = await readJournal(dataDir).then((found) => (found?.isPending ? null : found), () => null);
    const certificate = journal && await ensureEasyCertificate(dataDir, journal.name).catch(() => describe(dataDir, journal.name));
    name = certificate ? journal.name : "";
    ports = certificate ? journal.ports : [];
    authority = certificate ? new crypto.X509Certificate(certificate.ca).raw : null;
    if (!certificate) { context = null; servedCertificate = ""; }
    else if (certificate.cert !== servedCertificate) { context = tls.createSecureContext({ cert: certificate.cert, key: certificate.key, minVersion: "TLSv1.2" }); servedCertificate = certificate.cert; }
    return name;
  };
  return {
    refresh,
    names: () => (name ? [name] : []),
    ports: () => ports,
    /** Its authority, in the format phones install; null while it is off. */
    authority: () => authority,
    /** Calls back when the CLI switches the address on or off. */
    onChange: (callback) => { const file = journalFile(dataDir); watchFile(file, { interval: WATCH_MS, persistent: false }, callback); return () => unwatchFile(file, callback); },
    /** The TLS context for a requested name; null leaves the choice to the usual certificates. */
    contextFor: async (servername) => {
      const asked = String(servername).toLowerCase();
      if (!EASY_NAME.test(asked)) return null;
      if (asked !== name) await refresh();
      return asked === name ? context : null;
    },
  };
}
