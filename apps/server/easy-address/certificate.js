// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The authority of the easy address. Browsers are asked to trust it, so it can vouch for that one name and nothing else:
// agents under the same account can read its key, the constraint is the real protection.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const DAY_MS = 86_400_000;
const AUTHORITY_DAYS = 3650;
// Safari refuses more than 825 days, also from an authority the person added.
const CERTIFICATE_DAYS = 820;
const RENEW_BEFORE_MS = 30 * DAY_MS;

/** The names Noyau offers: noyau.local, then noyau-2.local when another computer already has it. */
export const EASY_NAME = /^noyau(-[2-9])?\.local$/;
export const EASY_NAMES = ["noyau.local", ...Array.from({ length: 8 }, (_, index) => `noyau-${index + 2}.local`)];

export const easyDir = (dataDir) => path.join(dataDir, "easy-address");

function filesOf(dataDir, name) {
  if (!EASY_NAME.test(name)) throw new Error(`Not an easy address: ${name}`);
  const dir = path.join(easyDir(dataDir), name);
  return { dir, ca: path.join(dir, "ca-cert.pem"), caKey: path.join(dir, "ca-key.pem"), cert: path.join(dir, "cert.pem"), key: path.join(dir, "key.pem") };
}

const authorityConfig = (name, label) => `[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = ${label}
[v3_ca]
subjectKeyIdentifier = hash
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
extendedKeyUsage = serverAuth
nameConstraints = critical, permitted;DNS:${name}, excluded;IP:0.0.0.0/0.0.0.0, excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0
`;

const read = (file) => fs.readFile(file, "utf8").catch(() => "");
const parsed = (pem) => { try { return new crypto.X509Certificate(pem); } catch { return null; } };

async function issue({ dir, ca, caKey, cert, key }, name) {
  const csr = path.join(dir, "tmp.csr"), extensions = path.join(dir, "tmp.ext"), next = path.join(dir, "tmp.cert");
  try {
    const keyArgs = await read(key) ? ["-key", key] : ["-newkey", "rsa:2048", "-nodes", "-keyout", key];
    await run("openssl", ["req", "-new", ...keyArgs, "-out", csr, "-subj", "/CN=Noyau"]);
    await fs.chmod(key, 0o600);
    await fs.writeFile(extensions, `subjectAltName=DNS:${name}\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    await run("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-set_serial", `0x${crypto.randomBytes(15).toString("hex").replace(/^./, "1")}`, "-out", next, "-days", String(CERTIFICATE_DAYS), "-sha256", "-extfile", extensions]);
    await fs.rename(next, cert);
  } finally { await Promise.all([csr, extensions, next].map((file) => fs.rm(file, { force: true }))); }
}

/** Creates the authority and certificate of a name, or renews a certificate near its expiry. The authority never changes. */
export async function ensureEasyCertificate(dataDir, name, { now = Date.now() } = {}) {
  const files = filesOf(dataDir, name);
  await fs.mkdir(files.dir, { recursive: true, mode: 0o700 });
  await fs.chmod(easyDir(dataDir), 0o700);
  if (!parsed(await read(files.ca)) || !(await read(files.caKey))) {
    const config = path.join(files.dir, "tmp.cnf");
    await fs.writeFile(config, authorityConfig(name, `Noyau ${name} ${crypto.randomBytes(3).toString("hex")}`));
    try {
      await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", files.caKey, "-out", files.ca, "-days", String(AUTHORITY_DAYS), "-sha256", "-config", config]);
      await fs.chmod(files.caKey, 0o600);
    } finally { await fs.rm(config, { force: true }); }
  }
  const authority = parsed(await read(files.ca));
  if (!authority) throw new Error("The easy address authority could not be created.");
  const current = parsed(await read(files.cert));
  if (!current || !current.verify(authority.publicKey) || Date.parse(current.validTo) - now < RENEW_BEFORE_MS) await issue(files, name);
  return describe(dataDir, name);
}

/** Certificate, key and authority of a name, or null when they were never created. */
export async function describe(dataDir, name) {
  const files = filesOf(dataDir, name);
  const [ca, cert, key] = await Promise.all([files.ca, files.cert, files.key].map(read));
  const authority = parsed(ca);
  if (!authority || !cert || !key) return null;
  return { name, ca, cert, key, caFile: files.ca, label: authority.subject.replace(/^.*CN=/s, ""), fingerprint: authority.fingerprint256 };
}
