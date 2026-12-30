// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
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
  return { dir, issued: path.join(dir, "issued"), ca: path.join(dir, "ca-cert.cer"), caKey: path.join(dir, "ca-key.pem"), cert: path.join(dir, "server-cert.pem"), key: path.join(dir, "server-key.pem") };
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
async function issueServerCert({ dir, ca, caKey, cert, key }, newKey, network) {
  const csr = path.join(dir, "server.csr"), ext = path.join(dir, "server.ext");
  await run("openssl", ["req", "-new", ...(newKey ? ["-newkey", "rsa:2048", "-nodes", "-keyout", key] : ["-key", key]), "-out", csr, "-subj", "/CN=Noyau"]);
  await fs.writeFile(ext, `subjectAltName=${localAltNames(network?.interfaces, network?.hostname)}\nextendedKeyUsage=serverAuth\n`);
  await run("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-CAcreateserial", "-out", cert, "-days", "825", "-sha256", "-extfile", ext]);
  await Promise.all([fs.chmod(key, 0o600), fs.rm(csr, { force: true }), fs.rm(ext, { force: true })]);
}

const isLocalInstall = async (paths, env) => env.NOYAU_TLS_CERT === paths.cert && (await exists(paths.caKey));

// A browser may hold a hand-made exception for any certificate served: none is thrown away while it is still good.
async function keepCertificate({ issued }, pem) {
  await fs.mkdir(issued, { recursive: true, mode: 0o700 });
  const names = await fs.readdir(issued);
  for (const name of names) if ((await fs.readFile(path.join(issued, name), "utf8")) === pem) return;
  // Names sort in the order of issue, also within one millisecond.
  const last = Math.max(0, ...names.map((name) => Number.parseInt(name, 10) || 0));
  await fs.writeFile(path.join(issued, `${String(Math.max(Date.now(), last + 1)).padStart(15, "0")}.pem`), pem);
}

/** The certificates still good to serve, oldest first: same authority, same key, not near their expiry. */
export async function issuedCertificates(dataDir, env = process.env, now = Date.now()) {
  const paths = files(dataDir);
  if (!(await isLocalInstall(paths, env))) return [];
  const authority = new crypto.X509Certificate(await fs.readFile(paths.ca)).publicKey;
  const key = crypto.createPrivateKey(await fs.readFile(paths.key));
  const names = (await fs.readdir(paths.issued).catch(() => [])).sort();
  const current = await fs.readFile(paths.cert, "utf8");
  const kept = await Promise.all(names.map((name) => fs.readFile(path.join(paths.issued, name), "utf8")));
  return [...new Set([...kept, current])].flatMap((pem) => {
    try {
      const x509 = new crypto.X509Certificate(pem);
      const usable = Date.parse(x509.validTo) - now >= RENEW_BEFORE_MS && x509.verify(authority) && x509.checkPrivateKey(key);
      return usable ? [{ pem, x509 }] : [];
    } catch { return []; }
  });
}

// The oldest certificate naming what the client asked for: the name when it sends one, else the address it reached (none does).
export function certificateFor(certificates, { address = "", servername = "" }) {
  const ip = address.replace(/^::ffff:/, "");
  return certificates.find(({ x509 }) => (servername ? x509.checkHost(servername) : net.isIP(ip) && x509.checkIP(ip)));
}

/**
 * Reissues Noyau's own server certificate for an address no certificate still good names, or near expiry.
 * False when nothing was issued, and always for a certificate the admin provided.
 */
export async function refreshLocalTls(dataDir, env = process.env, { network, now = Date.now() } = {}) {
  const paths = files(dataDir);
  if (!(await isLocalInstall(paths, env))) return false;
  const pem = await fs.readFile(paths.cert, "utf8").catch(() => "");
  const reason = staleReason(pem, network?.interfaces, network?.hostname, now);
  if (pem && reason !== "unreadable") await keepCertificate(paths, pem);
  if (!reason) return false;
  if (reason.startsWith("missing")) {
    const certificates = await issuedCertificates(dataDir, env, now);
    const addresses = localAltNames(network?.interfaces, network?.hostname).split(",").filter((entry) => entry.startsWith("IP:")).map((entry) => entry.slice(3));
    // Back on a network an earlier certificate already covers.
    if (addresses.every((address) => certificateFor(certificates, { address }))) return false;
  }
  await issueServerCert(paths, false, network);
  await keepCertificate(paths, await fs.readFile(paths.cert, "utf8"));
  return true;
}

/**
 * The HTTPS server. With Noyau's own certificate, each connection gets the one its client may already have accepted;
 * an administrator's certificate is served as it is. `reload` reads the certificates again. `contextFor` may answer first
 * for a name with a certificate of its own.
 */
export async function createLocalTlsServer(app, dataDir, env = process.env, { contextFor = async () => null } = {}) {
  let certificates = [], contexts = new Map(), key, served;
  const context = ({ pem }) => contexts.get(pem) || contexts.set(pem, tls.createSecureContext({ cert: pem, key, minVersion: "TLSv1.2" })).get(pem);
  const read = async () => {
    const options = { cert: await fs.readFile(env.NOYAU_TLS_CERT), key: await fs.readFile(env.NOYAU_TLS_KEY), minVersion: "TLSv1.2" };
    certificates = await issuedCertificates(dataDir, env);
    contexts = new Map(); key = options.key; served = null;
    return options;
  };
  const server = https.createServer({
    ...(await read()),
    SNICallback: (servername, done) => {
      const usual = () => { const match = certificateFor(certificates, { servername }); return match && context(match); };
      contextFor(servername).then((own) => done(null, own || usual()), () => done(null, usual()));
    },
  }, app);
  // Runs before Node's own listener, which takes the certificate in place at this instant.
  server.prependListener("connection", (socket) => {
    const chosen = certificateFor(certificates, { address: socket.localAddress }) || certificates.at(-1);
    if (!chosen || chosen.pem === served) return;
    server.setSecureContext({ cert: chosen.pem, key, minVersion: "TLSv1.2" });
    served = chosen.pem;
  });
  return { server, reload: async () => server.setSecureContext(await read()) };
}

// The terminal, push and PWA features need HTTPS: a fresh install gets its own local authority.
export async function ensureLocalTls(dataDir, env = process.env, { extraNames = [], network } = {}) {
  if (env.NOYAU_TLS_CERT && env.NOYAU_TLS_KEY) return { generated: false, configured: true };
  const paths = files(dataDir);
  const { dir, ca, caKey, cert, key } = paths;
  const generated = !(await exists(cert)) || !(await exists(key));
  if (generated) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const config = path.join(dir, "ca.cnf");
    await fs.writeFile(config, caConfig(localCaPermitted(network?.interfaces, network?.hostname, extraNames)));
    try {
      await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", caKey, "-out", ca, "-days", "3650", "-config", config]);
    } finally { await fs.rm(config, { force: true }); }
    await issueServerCert(paths, true, network);
    await fs.chmod(caKey, 0o600);
  }
  env.NOYAU_TLS_CERT = cert;
  env.NOYAU_TLS_KEY = key;
  env.NOYAU_CA_CERT = ca;
  const reissued = await refreshLocalTls(dataDir, env, { network }) && !generated;
  return { generated, reissued, configured: true };
}
