// SPDX-License-Identifier: AGPL-3.0-only
// Avatar and banner PNGs at each network's upload size: drawn from the brand logo, fitted from a finished image,
// or generated from the brand (packages/shared/social-banner.js) and rasterized by Chromium.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { killChromium, launchChromium } from "./heavy-chromium.js";
import { bounded } from "./mission-browser/bounded.js";
import { composeAvatar, composeBanner, taglineFrom } from "../../packages/shared/social-banner.js";
import { isFinishedAsset } from "../../packages/shared/social-account.js";

const COLOR = /^#[0-9a-f]{6}$/i;
const RASTER = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MIME = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

// Noyau's own logo, used when the form kept its default and the project has no file at that path.
export const NOYAU_LOGO = fileURLToPath(new URL("../../docs/brand/logo-dark.svg", import.meta.url));
export const DEFAULT_SOURCE = "docs/brand/logo-dark.svg";
export const SOCIAL_DIR = ".noyau/social";
export const GENERATED_DIR = `${SOCIAL_DIR}/generated`;
const INTER = fileURLToPath(new URL("../web/public/fonts/inter-latin-wght-normal.woff2", import.meta.url));
// Generated variants kept per network and kind: the founder's pick stays, older drafts go.
export const KEEP_GENERATED = 9;

export function resolveSource(projectRoot, source) {
  const rootDir = path.resolve(projectRoot);
  const target = path.resolve(rootDir, source);
  if (!target.startsWith(rootDir + path.sep)) throw new Error("The logo must be inside the project repository.");
  return target;
}

export const isFinished = isFinishedAsset;

// A logo drawn on its own opaque square or disc: its edges are filled, so it is cropped rather than framed again.
export async function isFramed(bytes) {
  const { data, info } = await sharp(bytes, { density: 72 }).resize(100, 100, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alpha = (x, y) => data[(y * info.width + x) * info.channels + 3];
  return [alpha(3, 50), alpha(96, 50), alpha(50, 3), alpha(50, 96)].every((value) => value > 200);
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

// A finished image at another size: cover when the shapes match, else fitted into the safe area over a blurred fill of itself.
async function fitFinished(file, spec, outFile) {
  const input = await fs.readFile(file);
  const meta = await sharp(input).metadata();
  const ratio = meta.width / meta.height;
  const target = spec.width / spec.height;
  if (Math.abs(ratio - target) / target < 0.08) return sharp(input).resize(spec.width, spec.height, { fit: "cover" }).png().toFile(outFile);
  const safe = spec.safe || spec;
  const inner = await sharp(input).resize(Math.round(Math.min(safe.width, safe.height * ratio)), Math.round(Math.min(safe.height, safe.width / ratio)), { fit: "cover" }).png().toBuffer();
  const fill = await sharp(input).resize(spec.width, spec.height, { fit: "cover" }).blur(Math.max(8, spec.width / 60)).modulate({ brightness: 0.7 }).png().toBuffer();
  return sharp(fill).composite([{ input: inner, gravity: "centre" }]).png().toFile(outFile);
}

// Two colors from the logo: the most common saturated hue, then the next one far enough from it.
export async function sampleColors(file) {
  const { data, info } = await sharp(await fs.readFile(file), { density: 72 }).resize(64, 64, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map();
  for (let index = 0; index < data.length; index += info.channels) {
    const [r, g, b, a] = [data[index], data[index + 1], data[index + 2], data[index + 3]];
    if (a < 128) continue;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 510;
    const s = max === min ? 0 : (max - min) / 255 / (1 - Math.abs(2 * l - 1));
    if (s < 0.3 || l < 0.15 || l > 0.9) continue;
    const h = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
    const key = Math.floor(h * 2) % 12;
    const bucket = buckets.get(key) || { key, count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1; bucket.r += r; bucket.g += g; bucket.b += b;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.count - a.count);
  const hex = (bucket) => `#${[bucket.r, bucket.g, bucket.b].map((sum) => Math.round(sum / bucket.count).toString(16).padStart(2, "0")).join("")}`;
  const first = ranked[0];
  const second = first && ranked.find((bucket) => Math.min(Math.abs(bucket.key - first.key), 12 - Math.abs(bucket.key - first.key)) >= 2 && bucket.count >= first.count * 0.08);
  return { accent: first ? hex(first) : null, accent2: second ? hex(second) : null };
}

// What a composition needs from the project: the logo as a data URL and its colors (else the plan's). locate(source) = its file.
export async function brandKit(plan, locate, overrides = {}) {
  const file = await locate(plan.assets.source);
  const ext = path.extname(file).toLowerCase();
  const bytes = await fs.readFile(file);
  const sampled = await sampleColors(file).catch(() => ({}));
  // A logo drawn on its own opaque square keeps it: no second tile around it.
  const framed = await isFramed(bytes).catch(() => false);
  const pick = (value) => (COLOR.test(value || "") ? value : null);
  return {
    logo: `data:${MIME[ext] || "image/png"};base64,${bytes.toString("base64")}`,
    framed,
    colors: {
      accent: pick(overrides.accent) || sampled.accent || pick(plan.assets.accent),
      accent2: pick(overrides.accent2) || sampled.accent2 || null,
      // Unset: a dark base tinted with the accent.
      background: pick(overrides.background) || null,
    },
  };
}

// SVG to PNG with Chromium (Inter embedded, exact pixels); sharp's librsvg when Chromium is missing.
export async function rasterizer() {
  let browser = null;
  try {
    browser = await launchChromium({ args: ["--disable-background-networking", "--no-first-run"] });
  } catch { browser = null; }
  const font = await fs.readFile(INTER).then((bytes) => `@font-face{font-family:Inter;src:url(data:font/woff2;base64,${bytes.toString("base64")}) format("woff2");font-weight:100 900}`, () => "");
  return {
    chromium: Boolean(browser),
    async render(svg, { width, height }, outFile) {
      if (!browser) return sharp(Buffer.from(svg)).resize(width, height).png().toFile(outFile);
      const page = bounded(await bounded(browser).newPage({ viewport: { width, height }, deviceScaleFactor: 1 }));
      try {
        await page.setContent(`<!doctype html><html><head><style>${font}html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: outFile, type: "png", clip: { x: 0, y: 0, width, height } });
      } finally { await page.close(); }
    },
    async close() { if (browser) await bounded(browser).close().catch(() => killChromium(browser)); },
  };
}

export function composition(kind, plan, kit, { variant = 0, seed = 1, tagline, backdrop } = {}) {
  if (kind === "avatar") return composeAvatar({ spec: plan.assets.avatar, logo: kit.logo, framed: kit.framed, colors: kit.colors, variant, seed, backdrop });
  return composeBanner({ spec: plan.assets.banner, brand: plan.brand, tagline: tagline ?? taglineFrom(plan.bio), logo: kit.logo, framed: kit.framed, colors: kit.colors, variant, seed, backdrop });
}

// Three (or the asked) variants of a generated avatar or banner in <root>/.noyau/social/generated.
// Returns [{ variant, path (relative to the root), file, width, height }].
export async function generateImages(plan, { projectRoot, locate = (source) => sourceFile(projectRoot, source), kind = "banner", seed = 1, variants = [0, 1, 2], overrides = {}, tagline, backdrop, raster } = {}) {
  const spec = kind === "avatar" ? plan.assets.avatar : plan.assets.banner;
  if (!spec) throw Object.assign(new Error(`${plan.label} has no ${kind}.`), { statusCode: 400 });
  const kit = await brandKit(plan, locate, overrides);
  const outDir = path.join(projectRoot, GENERATED_DIR);
  await fs.mkdir(outDir, { recursive: true });
  const own = raster || await rasterizer();
  const written = [];
  try {
    for (const variant of variants) {
      const relative = `${GENERATED_DIR}/${plan.network}-${kind}-${variant + 1}-${seed}.png`;
      const file = path.join(projectRoot, relative);
      await own.render(composition(kind, plan, kit, { variant, seed, tagline, backdrop }), spec, file);
      written.push({ variant, path: relative, file, width: spec.width, height: spec.height });
    }
  } finally { if (!raster) await own.close(); }
  await pruneGenerated(outDir, `${plan.network}-${kind}-`);
  return written;
}

async function pruneGenerated(dir, prefix) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => name.startsWith(prefix));
  const dated = await Promise.all(names.map(async (name) => ({ name, at: (await fs.stat(path.join(dir, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
  for (const item of dated.sort((a, b) => b.at - a.at).slice(KEEP_GENERATED)) await fs.rm(path.join(dir, item.name), { force: true });
}

// Avatars and banners already made for this project (.noyau/social/<network>/), to reuse on another network.
export async function listSocialAssets(projectRoot) {
  const base = path.join(projectRoot, SOCIAL_DIR);
  const found = [];
  for (const folder of await fs.readdir(base, { withFileTypes: true }).catch(() => [])) {
    if (!folder.isDirectory() || folder.name === "source" || folder.name === "generated") continue;
    for (const entry of await fs.readdir(path.join(base, folder.name), { withFileTypes: true }).catch(() => [])) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!entry.isFile() || !RASTER.has(ext) || /preview|screenshot/i.test(entry.name)) continue;
      const meta = await sharp(path.join(base, folder.name, entry.name)).metadata().catch(() => null);
      if (!meta?.width || !meta?.height) continue;
      const ratio = meta.width / meta.height;
      const kind = ratio >= 1.6 ? "banner" : Math.abs(ratio - 1) < 0.1 ? "avatar" : null;
      if (kind) found.push({ kind, path: `${SOCIAL_DIR}/${folder.name}/${entry.name}`, network: folder.name, width: meta.width, height: meta.height });
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

// Returns [{ kind, file, width, height }] written in outDir.
export async function renderAssets(plan, { projectRoot, locate = (source) => sourceFile(projectRoot, source), outDir, variant = 0, seed = 1, overrides = {}, tagline } = {}) {
  const source = await locate(plan.assets.source);
  const background = COLOR.test(plan.assets.background) ? plan.assets.background : "#0a0d0c";
  await fs.mkdir(outDir, { recursive: true });
  const written = [];
  const { width, height } = plan.assets.avatar;
  const avatarFile = path.join(outDir, plan.assets.avatar.file);
  if (isFinished(plan.assets.source)) await fitFinished(source, plan.assets.avatar, avatarFile);
  else if (await isFramed(await fs.readFile(source)).catch(() => false)) {
    // Its own square would show as a frame inside the round crop: enlarged until the circle sees only its inside.
    const big = Math.round(Math.max(width, height) * 1.08);
    const offset = Math.round((big - width) / 2);
    const logo = await sharp(await logoBuffer(source, big)).extract({ left: offset, top: Math.round((big - height) / 2), width, height }).png().toBuffer();
    await sharp({ create: { width, height, channels: 4, background } }).composite([{ input: logo }]).png().toFile(avatarFile);
  } else {
    const logoSize = Math.round(Math.min(width, height) * 0.8);
    await sharp({ create: { width, height, channels: 4, background } })
      .composite([{ input: await logoBuffer(source, logoSize), gravity: "centre" }]).png().toFile(avatarFile);
  }
  written.push({ kind: "avatar", file: avatarFile, width, height });
  if (plan.assets.banner) {
    const banner = plan.assets.banner;
    const bannerFile = path.join(outDir, banner.file);
    if (plan.assets.bannerSource) await fitFinished(await locate(plan.assets.bannerSource), banner, bannerFile);
    else {
      // No banner picked: the generated design, logo and name inside the safe area.
      const raster = await rasterizer();
      try { await raster.render(composition("banner", plan, await brandKit(plan, locate, overrides), { variant, seed, tagline }), banner, bannerFile); }
      finally { await raster.close(); }
    }
    written.push({ kind: "banner", file: bannerFile, width: banner.width, height: banner.height });
  }
  return written;
}

// One banner (or avatar) variant written where the run uploads from: the agent's refine path.
export async function renderOne(plan, { projectRoot, locate = (source) => sourceFile(projectRoot, source), kind = "banner", variant = 0, seed = 1, overrides = {}, tagline, outDir }) {
  const spec = kind === "avatar" ? plan.assets.avatar : plan.assets.banner;
  if (!spec) throw new Error(`${plan.label} has no ${kind}.`);
  await fs.mkdir(outDir, { recursive: true });
  const file = path.join(outDir, spec.file);
  const raster = await rasterizer();
  try { await raster.render(composition(kind, plan, await brandKit(plan, locate, overrides), { variant, seed, tagline }), spec, file); }
  finally { await raster.close(); }
  return { kind, file, width: spec.width, height: spec.height, chromium: raster.chromium };
}
