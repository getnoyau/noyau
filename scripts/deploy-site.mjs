#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Met getnoyau.com en ligne sur Cloudflare Pages : node scripts/deploy-site.mjs [--open]
// Jeton : cv-secret CLOUDFLARE_API_TOKEN. Sans --open, seules les IP de cv-secret NOYAU_SITE_ALLOWED_IPS y accèdent.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PROJECT = "getnoyau";
const API = "https://api.cloudflare.com/client/v4";
const secret = (name) => execFileSync("cv-secret", ["get", name], { encoding: "utf8" }).trim();
const token = secret("CLOUDFLARE_API_TOKEN");
const open = process.argv.includes("--open");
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
// Variable posée avant le déploiement : le premier déploiement est déjà restreint.
const allowed = open ? null : secret("NOYAU_SITE_ALLOWED_IPS");
await call("PATCH", `/accounts/${account}/pages/projects/${PROJECT}`, { deployment_configs: { production: { env_vars: { ALLOWED_IPS: allowed ? { type: "secret_text", value: allowed } : null } }, preview: { env_vars: { ALLOWED_IPS: allowed ? { type: "secret_text", value: allowed } : null } } } });

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-site-deploy-"));
try {
  execFileSync(process.execPath, [path.join(root, "scripts/build-site.mjs"), "--out", path.join(stage, "dist")], { stdio: "inherit" });
  fs.cpSync(path.join(root, "site/functions"), path.join(stage, "functions"), { recursive: true });
  execFileSync("npx", ["--yes", "wrangler@4", "pages", "deploy", "dist", "--project-name", PROJECT, "--branch", "main", "--commit-dirty=true"], { cwd: stage, stdio: "inherit", env: { ...process.env, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } });
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

const domains = (await call("GET", `/accounts/${account}/pages/projects/${PROJECT}/domains`)).map((d) => d.name);
for (const name of ["getnoyau.com", "www.getnoyau.com"]) {
  if (!domains.includes(name)) await call("POST", `/accounts/${account}/pages/projects/${PROJECT}/domains`, { name });
  const records = await call("GET", `/zones/${zone.id}/dns_records?name=${name}`);
  if (!records.length) await call("POST", `/zones/${zone.id}/dns_records`, { type: "CNAME", name, content: `${PROJECT}.pages.dev`, proxied: true });
}
console.log(open ? "getnoyau.com : ouvert à tous." : "getnoyau.com : réservé aux IP autorisées.");
