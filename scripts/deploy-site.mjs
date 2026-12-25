#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Puts getnoyau.com online on Cloudflare Pages: node scripts/deploy-site.mjs [--open] [--preview <name>] [--dist <folder>]
// --dist publishes a site already built by scripts/build-site.mjs, for example on a machine with more memory.
// --preview publishes to <name>.getnoyau.pages.dev only: getnoyau.com and its access rules stay as they are.
// Token: cv-secret CLOUDFLARE_API_TOKEN. Without --open, only the IPs in cv-secret NOYAU_SITE_ALLOWED_IPS can reach it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const USAGE = "Usage: node scripts/deploy-site.mjs [--open] [--preview <name>] [--dist <folder>]";
// Before any secret or request: an option this script does not know must never start a deployment.
function readOptions() {
  try { return parseArgs({ options: { open: { type: "boolean", default: false }, preview: { type: "string" }, dist: { type: "string" }, help: { type: "boolean", short: "h" } } }).values; } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
}
const options = readOptions();
if (options.help) {
  console.log(USAGE);
  process.exit(0);
}
const { open, preview = null } = options;
if (preview !== null && !/^[a-z0-9-]+$/.test(preview)) throw new Error("--preview needs a lowercase name, for example --preview premium");
const built = options.dist === undefined ? null : path.resolve(options.dist);
if (built && !fs.existsSync(path.join(built, "index.html"))) throw new Error("--dist needs a folder built by scripts/build-site.mjs");

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PROJECT = "getnoyau";
const CONTACT_DATABASE = "noyau-site-contact";
const API = "https://api.cloudflare.com/client/v4";
const secret = (name) => execFileSync("cv-secret", ["get", name], { encoding: "utf8" }).trim();
const token = secret("CLOUDFLARE_API_TOKEN");
const call = async (method, url, body) => {
  const response = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!data.success) throw new Error(`${method} ${url} : ${data.errors?.map((e) => e.message).join(", ")}`);
  return data.result;
};

const [zone] = await call("GET", "/zones?name=getnoyau.com");
const account = zone.account.id;
const projects = await call("GET", `/accounts/${account}/pages/projects`);
if (!projects.some((p) => p.name === PROJECT)) await call("POST", `/accounts/${account}/pages/projects`, { name: PROJECT, production_branch: "main" });
// Variable set before deployment: the first deployment is already restricted.
const allowed = open ? null : secret("NOYAU_SITE_ALLOWED_IPS");
if (!preview) await call("PATCH", `/accounts/${account}/pages/projects/${PROJECT}`, { deployment_configs: { production: { env_vars: { ALLOWED_IPS: allowed ? { type: "secret_text", value: allowed } : null } }, preview: { env_vars: { ALLOWED_IPS: allowed ? { type: "secret_text", value: allowed } : null } } } });

// Counters of the contact form, in their own database: the site never reaches the accounts of the relay.
if (!preview) {
  const databases = await call("GET", `/accounts/${account}/d1/database?name=${CONTACT_DATABASE}`);
  const database = databases.find((d) => d.name === CONTACT_DATABASE) || await call("POST", `/accounts/${account}/d1/database`, { name: CONTACT_DATABASE });
  await call("POST", `/accounts/${account}/d1/database/${database.uuid}/query`, { sql: fs.readFileSync(path.join(root, "apps/site/contact-limits.sql"), "utf8") });
  await call("PATCH", `/accounts/${account}/pages/projects/${PROJECT}`, { deployment_configs: { production: { d1_databases: { CONTACT_DB: { id: database.uuid } } } } });
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-site-deploy-"));
try {
  if (built) fs.cpSync(built, path.join(stage, "dist"), { recursive: true });
  else execFileSync(process.execPath, [path.join(root, "scripts/build-site.mjs"), "--out", path.join(stage, "dist")], { stdio: "inherit" });
  fs.cpSync(path.join(root, "apps/site/functions"), path.join(stage, "functions"), { recursive: true });
  execFileSync("npx", ["--yes", "wrangler@4", "pages", "deploy", "dist", "--project-name", PROJECT, "--branch", preview || "main", "--commit-dirty=true"], { cwd: stage, stdio: "inherit", env: { ...process.env, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } });
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

if (preview) {
  console.log(`Preview: https://${preview}.${PROJECT}.pages.dev (getnoyau.com unchanged).`);
  process.exit(0);
}
const domains = (await call("GET", `/accounts/${account}/pages/projects/${PROJECT}/domains`)).map((d) => d.name);
for (const name of ["getnoyau.com", "www.getnoyau.com"]) {
  if (!domains.includes(name)) await call("POST", `/accounts/${account}/pages/projects/${PROJECT}/domains`, { name });
  const records = await call("GET", `/zones/${zone.id}/dns_records?name=${name}`);
  if (!records.length) await call("POST", `/zones/${zone.id}/dns_records`, { type: "CNAME", name, content: `${PROJECT}.pages.dev`, proxied: true });
}
console.log(open ? "getnoyau.com: open to everyone." : "getnoyau.com: restricted to allowed IPs.");
