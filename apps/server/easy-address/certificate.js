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
const parsedKey = (pem) => { try { return crypto.createPrivateKey(pem); } catch { return null; } };

/** The values one after the other in a piece of DER.
 * @param {Buffer} der @returns {Generator<{ tag: number, value: Buffer }, void>} */
function* values(der) {
  for (let at = 0; at < der.length;) {
    let length = der[at + 1], start = at + 2;
    if (length > 0x80) { const size = length - 0x80; length = der.readUIntBE(start, size); start += size; }
    if (start + length > der.length) throw new Error("Truncated certificate");
    yield { tag: der[at], value: der.subarray(start, start + length) };
    at = start + length;
  }
}
const first = (der) => [...values(der)][0].value;
const der = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag, body.length]), body]); };

/** Every extension as `[identifier, "critical " + content]`, in hexadecimal. */
function extensionsOf(certificate) {
  const field = [...values(first(first(certificate.raw)))].find(({ tag }) => tag === 0xa3);
  return field ? [...values(first(field.value))].map(({ value }) => {
    const parts = [...values(value)];
    return [parts[0].value.toString("hex"), `${parts.length === 3 && parts[1].value[0] ? "critical " : ""}${parts.at(-1)?.value.toString("hex")}`];
  }) : [];
}

const KEY_IDENTIFIERS = ["551d0e", "551d23"];
/** What `authorityConfig` gives, byte for byte: one name, no address, web servers only, no authority below. */
const limitsOf = (name) => ({
  "551d13": "critical 30060101ff020100",
  "551d0f": "critical 03020106",
  "551d25": "300a06082b06010505070301",
  "551d1e": `critical ${der(0x30, der(0xa0, der(0x30, der(0x82, Buffer.from(name)))), der(0xa1, der(0x30, der(0x87, Buffer.alloc(8))), der(0x30, der(0x87, Buffer.alloc(32))))).toString("hex")}`,
});

/** Whether an authority is one Noyau makes for this name: its limits are what protects the browsers that trust it. */
export function isOurAuthority(certificate, name) {
  try {
    const { subject, publicKey } = certificate, limits = limitsOf(name);
    const found = extensionsOf(certificate).filter(([id]) => !KEY_IDENTIFIERS.includes(id));
    return /^CN=Noyau (\S+) [0-9a-f]{6}$/.exec(subject)?.[1] === name && certificate.verify(publicKey)
      && publicKey.asymmetricKeyType === "rsa" && Number(publicKey.asymmetricKeyDetails?.modulusLength) >= 2048
      && found.length === Object.keys(limits).length && found.every(([id, content]) => limits[id] === content);
  } catch { return false; }
}

/** The authority on disk, checked, or null when there is none. Any other one is refused. */
async function readAuthority({ ca, caKey }, name) {
  const [pem, keyPem] = await Promise.all([ca, caKey].map(read));
  if (!pem) return null;
  const authority = parsed(pem), key = parsedKey(keyPem);
  if (!authority || !key || !isOurAuthority(authority, name) || !authority.checkPrivateKey(key)) {
    throw Object.assign(new Error(`The certificate authority kept for ${name} is not the one Noyau made, so it was refused. Turn the easy address off, then on again.`), { code: "authority_refused" });
  }
  return authority;
}

const serves = (certificate, key, authority, name) => Boolean(certificate && key && certificate.verify(authority.publicKey) && certificate.checkPrivateKey(key) && certificate.checkHost(name));

async function issue({ dir, ca, caKey, cert, key }, name) {
  const csr = path.join(dir, "tmp.csr"), extensions = path.join(dir, "tmp.ext"), next = path.join(dir, "tmp.cert");
  try {
    const keyArgs = parsedKey(await read(key)) ? ["-key", key] : ["-newkey", "rsa:2048", "-nodes", "-keyout", key];
    await run("openssl", ["req", "-new", ...keyArgs, "-out", csr, "-subj", "/CN=Noyau"]);
    await fs.chmod(key, 0o600);
    await fs.writeFile(extensions, `subjectAltName=DNS:${name}\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    await run("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-set_serial", `0x${crypto.randomBytes(15).toString("hex").replace(/^./, "1")}`, "-out", next, "-days", String(CERTIFICATE_DAYS), "-sha256", "-extfile", extensions]);
    await fs.rename(next, cert);
  } finally { await Promise.all([csr, extensions, next].map((file) => fs.rm(file, { force: true }))); }
}

/**
 * Creates the authority and certificate of a name, or renews a certificate near its expiry. The authority never changes
 * while the address is on; `isNew` leaves aside whatever is there, which nobody agreed to.
 */
export async function ensureEasyCertificate(dataDir, name, { now = Date.now(), isNew = false } = {}) {
  const files = filesOf(dataDir, name);
  if (isNew) await fs.rm(files.dir, { recursive: true, force: true });
  await fs.mkdir(files.dir, { recursive: true, mode: 0o700 });
  await fs.chmod(easyDir(dataDir), 0o700);
  let authority = await readAuthority(files, name);
  if (!authority) {
    const config = path.join(files.dir, "tmp.cnf");
    await fs.writeFile(config, authorityConfig(name, `Noyau ${name} ${crypto.randomBytes(3).toString("hex")}`));
    try {
      await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", files.caKey, "-out", files.ca, "-days", String(AUTHORITY_DAYS), "-sha256", "-config", config]);
      await fs.chmod(files.caKey, 0o600);
    } finally { await fs.rm(config, { force: true }); }
    authority = await readAuthority(files, name);
    if (!authority) throw new Error("The easy address authority could not be created.");
  }
  const current = parsed(await read(files.cert));
  if (!serves(current, parsedKey(await read(files.key)), authority, name) || Date.parse(current?.validTo || "") - now < RENEW_BEFORE_MS) await issue(files, name);
  return withServed(files, name, authority);
}

/** Everything known about a name. `ca` is the authority that was checked: it is what gets trusted, never the file again. */
async function withServed(files, name, authority) {
  const [cert, key] = await Promise.all([files.cert, files.key].map(read));
  if (!serves(parsed(cert), parsedKey(key), authority, name)) return null;
  return { name, ca: authority.toString(), cert, key, label: authority.subject.replace(/^.*CN=/s, ""), fingerprint: authority.fingerprint256 };
}

/** Certificate, key and authority of a name, or null when they are missing or not ours. */
export async function describe(dataDir, name) {
  const files = filesOf(dataDir, name);
  const authority = await readAuthority(files, name).catch(() => null);
  return authority && withServed(files, name, authority);
}
