// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a project's folder says about its brand (plugins: ctx.noyau.projects.brand): named colours, loaded fonts, logos
// as thumbnails and brand documents. Nothing else leaves this module: no other file, no source line.
import path from "node:path";
import sharp from "sharp";
import { openConfined } from "../safe-file.js";
import { brandColors, brandFonts, brandNotes, readStyles, readTheme, readUses } from "./brand-parse.js";
import { projectWalk, readPlainFile } from "./project-walk.js";

const STYLE_FILE = /\.(?:css|scss|sass|less|pcss)$/i;
const PAGE_FILE = /\.(?:html?|jsx?|mjs|tsx?|vue|svelte|astro|php|twig|erb|ejs|hbs|njk|dart)$/i;
const THEME_FILE = /^(?:.*[._-])?(?:app_?)?(?:colou?rs?|palette|theme|tokens|brand|tailwind\.config)(?:[._-].*)?\.(?:js|mjs|cjs|ts|tsx|json|dart|swift|kt|xml)$/i;
const IMAGE_FILE = /\.(?:svg|png|webp|jpe?g)$/i;
const DOCUMENT = /^(?:brand(?:ing)?(?:[-_ ]?(?:guide(?:lines?)?|book|voice|identity|kit|style))?|charte(?:[-_ ].*)?|style[-_ ]?guide|tone(?:[-_ ]of[-_ ]voice)?|voice|editorial(?:[-_ ]?guide(?:lines?)?)?|ligne[-_ ]editoriale)\.(?:md|mdx|txt)$/i;
const BRAND_DIR = /(?:^|\/)(?:brand(?:ing)?|brand-?(?:kit|assets)|press-?kit|logos?)\//i;
const THIRD_PARTY = /(?:\.min\.|\.bundle\.|[.-]lock\.)|^(?:bootstrap|font-?awesome|all\.css|swiper|tailwind\.css|normalize|reset|cookieconsent|select2|leaflet|animate|slick|jquery|highlight|prism|datatables|flatpickr|toastr)/i;
// Tests, drafts and bundled libraries do not describe the brand.
const SKIPPED_DIRS = new Set(["test", "tests", "__tests__", "spec", "e2e", "fixtures", "examples", "mockups", "maquettes", "scratch", "drafts", "archive", "bootstrap", "fontawesome", "font-awesome", "tinymce", "ckeditor", "libs", "plugins-vendor", "uploads", "reports", "output"]);
// The web app copied into a mobile app, and build output named after its content.
const BUILT_COPY = /(?:^|\/)(?:android|ios)\/.*\/public\/|-[\w-]{8}\.(?:js|css)$/;
// Tools, documents and back offices have colours of their own: only read for a project that shows none elsewhere.
const ASIDE = /(?:^|\/)(?:scripts?|tools?|docs?|design(?:-preview)?|admin|emails?|.*extension)\//i;
const TEXT_MAX_BYTES = 768 * 1024;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const TOTAL_MAX_CHARS = 96 * 1024 * 1024;
const COLORS_MAX = 12;
const FONTS_MAX = 8;
const COLORS_ENOUGH = 4;
const LOGOS_MAX = 12;
// A folder of variants of the same logo must not hide the others.
const LOGOS_PER_FOLDER = 4;
const THUMBNAIL_PX = 320;
const DOCUMENTS_MAX = 4;
const DOCUMENT_MAX_CHARS = 12_000;

/** How likely an image is one of the project's own logos or avatars; 0 when it is not. @param {string} file relative path @param {string} project name */
export function logoScore(file, project) {
  const relative = file.split(path.sep).join("/");
  const stem = path.posix.basename(relative).replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const own = project.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const named = own.length > 2 && stem.replaceAll("-", "").includes(own);
  // Logos of partners, payment methods and libraries, and the sized copies an app or a browser asks for.
  if (/(?:^|\/)(?:partners?|clients?|customers?|sponsors?|payments?|providers?|integrations?|exchanges?|coins?|tokens?|flags?|classes|engines?|res|appx|[^/]+\.xcassets)\//i.test(relative)) return 0;
  if (/\d{2,4}x\d{2,4}|favicon-?\d|precomposed|sprite|placeholder|preview/.test(stem)) return 0;
  let score = 0;
  if (/(?:^|-)(?:logo|logotype|wordmark|emblem|logomark)(?:-|$)/.test(stem)) score = 60;
  else if (/^(?:app-?icon|apple-touch-icon|favicon|icon|mark)$/.test(stem)) score = 40;
  else if (/(?:^|-)(?:avatar|profile)(?:-|$)/.test(stem) && (named || /(?:^|\/)social\//.test(relative))) score = 45;
  else if (named && BRAND_DIR.test(relative)) score = 50;
  if (!score) return 0;
  if (named || stem === "logo") score += 20;
  if (BRAND_DIR.test(relative)) score += 15;
  if (/\.svg$/i.test(relative)) score += 8;
  return Math.max(1, score - relative.split("/").length * 2);
}

/** @param {string} file @param {string[]} roots */
async function thumbnail(file, roots) {
  const opened = await openConfined(file, roots);
  if (!opened) return null;
  try {
    if (opened.stat.size > IMAGE_MAX_BYTES) return null;
    // Read from memory: an SVG has no folder to load another file from.
    const image = sharp(await opened.handle.readFile(), { limitInputPixels: 64_000_000 });
    const { width = 0, height = 0 } = await image.metadata();
    const data = await image.resize(THUMBNAIL_PX, THUMBNAIL_PX, { fit: "inside", withoutEnlargement: !/\.svg$/i.test(file) }).webp({ quality: 85 }).toBuffer();
    return { width, height, data: `data:image/webp;base64,${data.toString("base64")}` };
  } catch {
    return null;
  } finally {
    await opened.handle.close().catch(() => {});
  }
}

/**
 * @param {string[]} roots
 * @param {{ name?: string, logo?: { file: string, roots: string[] } | null, clock?: () => number, budgetMs?: number, sources?: boolean, onlyLogos?: boolean }} [options] logo: the one chosen in Noyau, and the folders it may be read from; onlyLogos: skip the styles and documents
 */
export async function readProjectBrand(roots, { name = "", logo = null, sources = false, onlyLogos = false, ...options } = {}) {
  const walk = projectWalk({ ...options, skipDir: (dir) => SKIPPED_DIRS.has(dir) });
  const notes = brandNotes();
  const aside = brandNotes();
  /** @type {{ file: string, relative: string, score: number }[]} */
  const images = [];
  /** @type {{ file: string, title: string, text: string }[]} */
  const documents = [];
  let chars = 0;
  // Noyau keeps the profile pictures it prepares for a project in this hidden folder.
  const social = roots.map((root) => path.join(root, ".noyau", "social"));
  const wanted = (/** @type {string} */ file) => !THIRD_PARTY.test(file) && (onlyLogos ? [IMAGE_FILE] : [STYLE_FILE, PAGE_FILE, THEME_FILE, IMAGE_FILE, DOCUMENT]).some((kind) => kind.test(file));
  for await (const { root, file, name: base, relative: inRoot } of walk.files([...roots, ...social], wanted)) {
    const relative = root.endsWith(path.join(".noyau", "social")) ? path.join(".noyau", "social", inRoot) : inRoot;
    const posix = relative.split(path.sep).join("/");
    if (BUILT_COPY.test(posix)) continue;
    if (IMAGE_FILE.test(base)) {
      const score = logoScore(relative, name);
      if (score) images.push({ file, relative, score });
      continue;
    }
    const text = await readPlainFile(file, TEXT_MAX_BYTES);
    chars += text.length;
    if (chars > TOTAL_MAX_CHARS) { walk.truncated = true; break; }
    if (DOCUMENT.test(base)) {
      documents.push({ file: relative, title: /^#\s+(.{1,120})$/m.exec(text)?.[1].trim() || base, text: text.slice(0, DOCUMENT_MAX_CHARS) });
      continue;
    }
    const into = ASIDE.test(posix) ? aside : notes;
    if (STYLE_FILE.test(base)) readStyles(into, text, relative);
    else {
      for (const [, style] of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) readStyles(into, style, relative);
      if (THEME_FILE.test(base)) readTheme(into, text, relative);
    }
    readUses(into, text, relative);
  }
  const found = images.sort((a, b) => b.score - a.score || a.relative.localeCompare(b.relative)).map((image) => ({ ...image, within: roots }));
  if (logo) found.unshift({ file: logo.file, relative: roots.map((root) => path.relative(root, logo.file)).find((item) => !item.startsWith("..")) || path.basename(logo.file), score: Infinity, within: logo.roots });
  const logos = [];
  const seen = new Set();
  /** @type {Map<string, number>} */
  const perFolder = new Map();
  for (const { file, relative, within } of found) {
    if (logos.length >= LOGOS_MAX) break;
    const folder = path.dirname(relative);
    if ((perFolder.get(folder) || 0) >= LOGOS_PER_FOLDER) continue;
    const image = await thumbnail(file, within);
    // The same picture is often copied to several folders.
    if (!image || seen.has(image.data)) continue;
    seen.add(image.data);
    perFolder.set(folder, (perFolder.get(folder) || 0) + 1);
    // `sources`: where the original is, for readBrandFile only; never sent to a plugin.
    logos.push({ file: relative, ...image, ...(sources ? { source: { file, within } } : {}) });
  }
  const colors = brandColors(notes, COLORS_MAX);
  const fonts = brandFonts(notes, FONTS_MAX);
  return { colors: colors.filter(({ neutral }) => !neutral).length < COLORS_ENOUGH ? merged(colors, brandColors(aside, COLORS_MAX), "value") : colors, fonts: fonts.length ? fonts : brandFonts(aside, FONTS_MAX), logos, documents: documents.slice(0, DOCUMENTS_MAX), truncated: walk.truncated };
}

/**
 * The first list, then what only the second one has.
 * @template T
 * @param {T[]} first @param {T[]} second @param {keyof T} key
 */
const merged = (first, second, key) => [...first, ...second.filter((item) => !first.some((other) => other[key] === item[key]))];

export const BRAND_FILE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };

/**
 * The original of one image readProjectBrand lists, by its `file`: nothing else of the folder can be read this way.
 * @param {string[]} roots @param {{ name?: string, logo?: { file: string, roots: string[] } | null, file: string }} options
 * @returns {Promise<{ file: string, name: string, type: string, size: number, data: string } | null>}
 */
export async function readBrandFile(roots, { file, ...options }) {
  const listed = (await readProjectBrand(roots, { ...options, sources: true })).logos.find((item) => item.file === file);
  const type = listed && BRAND_FILE_TYPES[path.extname(listed.source.file).toLowerCase()];
  if (!type) return null;
  const opened = await openConfined(listed.source.file, listed.source.within);
  if (!opened) return null;
  try {
    if (opened.stat.size > IMAGE_MAX_BYTES) return null;
    const bytes = await opened.handle.readFile();
    return { file, name: path.basename(listed.source.file), type, size: bytes.length, data: `data:${type};base64,${bytes.toString("base64")}` };
  } finally {
    await opened.handle.close().catch(() => {});
  }
}
