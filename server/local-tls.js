// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const exists = (file) => fs.access(file).then(() => true, () => false);

// Container and VM bridges only reach this machine: every `docker network create` would otherwise reissue the certificate and
// silently break browsers that accepted the previous one.
const LOCAL_BRIDGE = /^(docker\d*|br-[0-9a-f]+|veth|virbr|lxcbr|lxdbr|incusbr|podman|cni|flannel|cali|vboxnet|vmnet)/;

export function localAltNames(interfaces = os.networkInterfaces(), hostname = os.hostname()) {
  const addresses = Object.entries(interfaces).filter(([name]) => !LOCAL_BRIDGE.test(name)).flatMap(([, items]) => items || [])
    .filter((item) => item && item.family === "IPv4").map((item) => item.address);
  const names = [...new Set(["localhost", hostname].filter(Boolean))].map((name) => `DNS:${name}`);
  return [...names, ...[...new Set(["127.0.0.1", ...addresses])].map((address) => `IP:${address}`)].join(",");
}

// The local authority is installed as a trusted root on phones: limited to this machine's names and private networks,
// it cannot vouch for any other site even if its key leaks. Authorities created before this keep working unconstrained.
const PRIVATE_V4 = [["127.0.0.0", "255.0.0.0"], ["10.0.0.0", "255.0.0.0"], ["172.16.0.0", "255.240.0.0"], ["192.168.0.0", "255.255.0.0"], ["100.64.0.0", "255.192.0.0"], ["169.254.0.0", "255.255.0.0"]];
const DNS_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function localCaPermitted(interfaces = os.networkInterfaces(), hostname = os.hostname(), extraNames = []) {
  const names = new Set(["localhost", "local"]);
  const addresses = new Set();
  for (const entry of localAltNames(interfaces, hostname).split(",")) {
    if (entry.startsWith("IP:")) addresses.add(entry.slice(3));
    else if (DNS_NAME.test(entry.slice(4).toLowerCase())) names.add(entry.slice(4).toLowerCase());
  }
  for (const raw of extraNames) {
    const value = String(raw || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (net.isIP(value) === 4) addresses.add(value);
    else if (DNS_NAME.test(value.replace(/^\*?\./, ""))) names.add(value.replace(/^\*?\./, ""));
  }
  const inPrivate = (address) => PRIVATE_V4.some(([base, mask]) => { const toInt = (ip) => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0); const m = toInt(mask); return (toInt(address) & m) >>> 0 === (toInt(base) & m) >>> 0; });
  return [
    ...[...names].map((name) => `permitted;DNS:${name}`),
    ...PRIVATE_V4.map(([base, mask]) => `permitted;IP:${base}/${mask}`),
    ...[...addresses].filter((address) => !inPrivate(address)).map((address) => `permitted;IP:${address}/255.255.255.255`),
  ];
}

const caConfig = (permitted) => `[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = Noyau Local CA
[v3_ca]
subjectKeyIdentifier = hash
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
nameConstraints = critical, ${permitted.join(", ")}
`;

const RENEW_BEFORE_MS = 30 * 86_400_000;
const files = (dataDir) => {
  const dir = path.join(dataDir, "tls");
  return { dir, ca: path.join(dir, "ca-cert.cer"), caKey: path.join(dir, "ca-key.pem"), cert: path.join(dir, "server-cert.pem"), key: path.join(dir, "server-key.pem") };
};

// Why the local certificate must be reissued: an address it does not name (a VPN or network added after install) or a near expiry.
export function staleReason(pem, interfaces = os.networkInterfaces(), hostname = os.hostname(), now = Date.now()) {
  let certificate;
  try { certificate = new crypto.X509Certificate(pem); } catch { return "unreadable"; }
  if (Date.parse(certificate.validTo) - now < RENEW_BEFORE_MS) return "expiring";
  const named = new Set(String(certificate.subjectAltName || "").split(/,\s*/).map((entry) => entry.replace(/^IP Address:/, "IP:")));
  const missing = localAltNames(interfaces, hostname).split(",").filter((entry) => entry.startsWith("IP:") && !named.has(entry));
  return missing.length ? `missing ${missing.join(" ")}` : null;
}

// Same key, so the runner's public-key pin and devices trusting the local authority keep working.
async function issueServerCert({ dir, ca, caKey, cert, key }, newKey) {
  const csr = path.join(dir, "server.csr"), ext = path.join(dir, "server.ext");
  await run("openssl", ["req", "-new", ...(newKey ? ["-newkey", "rsa:2048", "-nodes", "-keyout", key] : ["-key", key]), "-out", csr, "-subj", "/CN=Noyau"]);
  await fs.writeFile(ext, `subjectAltName=${localAltNames()}\nextendedKeyUsage=serverAuth\n`);
  await run("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-CAcreateserial", "-out", cert, "-days", "825", "-sha256", "-extfile", ext]);
  await Promise.all([fs.chmod(key, 0o600), fs.rm(csr, { force: true }), fs.rm(ext, { force: true })]);
}

/** Reissues Noyau's own server certificate when it no longer covers this machine; false for a certificate the admin provided. */
export async function refreshLocalTls(dataDir, env = process.env) {
  const paths = files(dataDir);
  if (env.NOYAU_TLS_CERT !== paths.cert || !(await exists(paths.caKey))) return false;
  const pem = await fs.readFile(paths.cert, "utf8").catch(() => "");
  if (!staleReason(pem)) return false;
  await issueServerCert(paths, false);
  return true;
}

// The terminal, push and PWA features need HTTPS: a fresh install gets its own local authority.
export async function ensureLocalTls(dataDir, env = process.env, { extraNames = [] } = {}) {
  if (env.NOYAU_TLS_CERT && env.NOYAU_TLS_KEY) return { generated: false, configured: true };
  const paths = files(dataDir);
  const { dir, ca, caKey, cert, key } = paths;
  const generated = !(await exists(cert)) || !(await exists(key));
  if (generated) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const config = path.join(dir, "ca.cnf");
    await fs.writeFile(config, caConfig(localCaPermitted(os.networkInterfaces(), os.hostname(), extraNames)));
    try {
      await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", caKey, "-out", ca, "-days", "3650", "-config", config]);
    } finally { await fs.rm(config, { force: true }); }
    await issueServerCert(paths, true);
    await fs.chmod(caKey, 0o600);
  }
  env.NOYAU_TLS_CERT = cert;
  env.NOYAU_TLS_KEY = key;
  env.NOYAU_CA_CERT = ca;
  const reissued = !generated && await refreshLocalTls(dataDir, env);
  return { generated, reissued, configured: true };
}
