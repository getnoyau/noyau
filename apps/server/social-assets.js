// SPDX-License-Identifier: AGPL-3.0-only
// Avatar and banner PNGs at each network's upload size, drawn from the brand logo in the repository.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const escapeXml = (value) => String(value).replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]);
const COLOR = /^#[0-9a-f]{6}$/i;

// Noyau's own logo, used when the form kept its default and the project has no file at that path.
export const NOYAU_LOGO = fileURLToPath(new URL("../../docs/brand/logo-dark.svg", import.meta.url));
export const DEFAULT_SOURCE = "docs/brand/logo-dark.svg";

export function resolveSource(projectRoot, source) {
  const rootDir = path.resolve(projectRoot);
  const target = path.resolve(rootDir, source);
  if (!target.startsWith(rootDir + path.sep)) throw new Error("The logo must be inside the project repository.");
  return target;
}

async function sourceFile(projectRoot, source) {
  const target = resolveSource(projectRoot, source);
  if (await fs.stat(target).then((stat) => stat.isFile(), () => false)) return target;
  if (source === DEFAULT_SOURCE) return NOYAU_LOGO;
  throw new Error(`No logo at ${source} in the project: change the avatar source in the playbook form.`);
}

async function logoBuffer(file, size) {
  return sharp(await fs.readFile(file), { density: 300 }).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
}

// Returns [{ kind, file, width, height }] written in outDir.
export async function renderAssets(plan, { projectRoot, outDir }) {
  const source = await sourceFile(projectRoot, plan.assets.source);
  const background = COLOR.test(plan.assets.background) ? plan.assets.background : "#0a0d0c";
  const accent = COLOR.test(plan.assets.accent) ? plan.assets.accent : "#b8ff5e";
  await fs.mkdir(outDir, { recursive: true });
  const written = [];
  const { width, height } = plan.assets.avatar;
  const logoSize = Math.round(Math.min(width, height) * 0.8);
  const avatarFile = path.join(outDir, plan.assets.avatar.file);
  await sharp({ create: { width, height, channels: 4, background } })
    .composite([{ input: await logoBuffer(source, logoSize), gravity: "centre" }]).png().toFile(avatarFile);
  written.push({ kind: "avatar", file: avatarFile, width, height });
  if (plan.assets.banner) {
    const banner = plan.assets.banner;
    const safe = banner.safe || banner;
    // Logo and name sit in the safe area every device shows; the accent line marks the brand without text the network may crop.
    const mark = Math.round(safe.height * 0.62);
    const fontSize = Math.round(safe.height * 0.3);
    const left = Math.round((banner.width - safe.width) / 2 + safe.width * 0.08);
    const middle = Math.round(banner.height / 2);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${banner.width}" height="${banner.height}">
      <rect width="100%" height="100%" fill="${background}"/>
      <rect x="0" y="${banner.height - Math.round(banner.height * 0.02)}" width="100%" height="${Math.round(banner.height * 0.02)}" fill="${accent}"/>
      <text x="${left + mark + Math.round(mark * 0.35)}" y="${middle + Math.round(fontSize * 0.35)}" font-family="Inter, DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${fontSize}" fill="#f4f7f2">${escapeXml(plan.brand || "")}</text>
    </svg>`;
    const bannerFile = path.join(outDir, banner.file);
    await sharp(Buffer.from(svg)).composite([{ input: await logoBuffer(source, mark), left, top: middle - Math.round(mark / 2) }]).png().toFile(bannerFile);
    written.push({ kind: "banner", file: bannerFile, width: banner.width, height: banner.height });
  }
  return written;
}
