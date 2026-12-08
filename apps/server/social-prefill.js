// SPDX-License-Identifier: AGPL-3.0-only
// What a project already says about itself, for the brand account form: description from the README, site or repo link, logo.
import fs from "node:fs/promises";
import path from "node:path";

export const LOGO_FILES = ["docs/brand/logo-dark.svg", "logo.svg", "assets/logo.svg", "public/logo.svg", "public/icon.svg", "apps/web/public/icon.svg", "static/logo.svg", "icon.svg", "logo.png", "public/logo.png", "assets/icon.png"];
const README = ["README.md", "readme.md", "README"];

const exists = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);

// First prose paragraph: no heading, badge, image, HTML or list line.
export function readmeSummary(markdown) {
  const paragraphs = String(markdown || "").replace(/<!--[\s\S]*?-->/g, "").split(/\n\s*\n/);
  for (const block of paragraphs) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length || lines.some((line) => /^(#|!\[|\[!\[|<|[-*+] |\d+\. |```|\||>)/.test(line))) continue;
    const text = lines.join(" ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
    if (text.length >= 20) return text.slice(0, 500);
  }
  return "";
}

// origin remote as a browsable https link; credentials in the URL are dropped.
export function repoLink(gitConfig) {
  const match = String(gitConfig || "").match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/);
  if (!match) return "";
  const url = match[1].replace(/\.git$/, "");
  const ssh = url.match(/^git@([^:]+):(.+)$/);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return "";
    return `https://${parsed.host}${parsed.pathname}`;
  } catch { return ""; }
}

export async function projectFacts(rootPath) {
  if (!rootPath) return {};
  const root = path.resolve(rootPath);
  let logo = null;
  for (const file of LOGO_FILES) if (await exists(path.join(root, file))) { logo = file; break; }
  let description = "";
  let homepage = "";
  for (const file of README) {
    const text = await fs.readFile(path.join(root, file), "utf8").catch(() => null);
    if (text !== null) { description = readmeSummary(text); break; }
  }
  const pkg = await fs.readFile(path.join(root, "package.json"), "utf8").then(JSON.parse, () => null);
  if (pkg) {
    if (!description && typeof pkg.description === "string") description = pkg.description.slice(0, 500);
    if (typeof pkg.homepage === "string" && /^https:\/\//.test(pkg.homepage)) homepage = pkg.homepage;
  }
  const repo = repoLink(await fs.readFile(path.join(root, ".git", "config"), "utf8").catch(() => ""));
  return { logo, description, url: homepage || repo };
}
