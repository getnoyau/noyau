// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The design bible of a project (plugins: ctx.noyau.projects.designBible): docs/design-bible.md and the images it cites.
// Nothing else can be read this way, and an image only leaves as a WebP drawn here, never as its own bytes.
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { openConfined } from "../safe-file.js";

export const DESIGN_BIBLE = "docs/design-bible.md";
const TEXT_MAX_BYTES = 256 * 1024;
const TEXT_MAX_CHARS = 60_000;
const SOURCE_MAX_CHARS = 1000;
const IMAGES_MAX = 60;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const PAGE_MAX_BYTES = 96 * 1024 * 1024;
const PIXELS_MAX = 64_000_000;
const WIDTH_MIN = 64;
const WIDTH_MAX = 2000;
// A plugin's reply holds 2 MB: a drawing that weighs more is drawn again, lighter.
const DRAWN_MAX_BYTES = 1_400_000;
const QUALITIES = [84, 70, 50];

/** @typedef {"missing" | "refused" | "too-large" | "not-an-image" | "too-many"} Problem */

const fail = (/** @type {string} */ message, /** @type {number} */ statusCode) => Object.assign(new Error(message), { statusCode });

/** What a file is, from its first bytes: its name proves nothing. @param {Buffer} bytes */
export function imageType(bytes) {
  const ascii = (/** @type {number} */ from, /** @type {number} */ to) => bytes.toString("latin1", from, to);
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (/^GIF8[79]a/.test(ascii(0, 6))) return "gif";
  if (ascii(4, 8) === "ftyp" && /avi[fs]/.test(ascii(8, 40))) return "avif";
  const head = bytes.toString("utf8", 0, 4096).replace(/^\uFEFF/, "").trimStart();
  return /^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>[]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head) ? "svg" : null;
}

/** The images a Markdown text cites, as written, once each. Code blocks cite nothing. @param {string} text */
export function citedImages(text) {
  const prose = text.replace(/^[ \t]*(`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\1.*$|$(?![\s\S]))/gm, "").replace(/`[^`\n]*`/g, "");
  const found = [...prose.matchAll(/!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^\n]*?["'])?\s*\)/g)].map(([, angled, plain]) => angled ?? plain);
  return [...new Set(found)].filter((source) => source.length <= SOURCE_MAX_CHARS);
}

const decoded = (/** @type {string} */ text) => { try { return decodeURIComponent(text); } catch { return text; } };
// .git, .env, .data and any other hidden file or folder.
const hidden = (/** @type {string} */ relative) => relative.split(/[\\/]/).some((part) => part.startsWith("."));
const leaves = (/** @type {string} */ relative) => !relative || relative.startsWith("..") || path.isAbsolute(relative);

/**
 * Opens a file of the project by its real path: inside the folder, and nothing hidden on the way.
 * @param {string} root real path of the project @param {string} file absolute path
 */
async function openInside(root, file) {
  const allowed = (/** @type {string} */ at) => { const relative = path.relative(root, at); return !leaves(relative) && !hidden(relative); };
  if (!allowed(file)) return { problem: /** @type {Problem} */ ("refused") };
  const real = await fs.realpath(file).catch(() => null);
  if (!real) return { problem: /** @type {Problem} */ ("missing") };
  if (!allowed(real)) return { problem: /** @type {Problem} */ ("refused") };
  const opened = await openConfined(real, [root]);
  if (!opened) return { problem: /** @type {Problem} */ ("missing") };
  // Moved behind a link since the check above.
  if (await fs.realpath(real).catch(() => null) !== real) { await opened.handle.close(); return { problem: /** @type {Problem} */ ("refused") }; }
  return { opened };
}

/** @param {string} root @param {string} source as the document cites it @returns {Promise<{ bytes: Buffer, type: string } | { problem: Problem }>} */
async function readCited(root, source) {
  const target = decoded(source);
  if (/^[a-z][a-z\d+.-]*:/i.test(target) || /^[\\/]/.test(target) || target.includes("\0")) return { problem: "refused" };
  const { opened, problem } = await openInside(root, path.resolve(root, path.dirname(DESIGN_BIBLE), target));
  if (!opened) return { problem };
  try {
    if (opened.stat.size > IMAGE_MAX_BYTES) return { problem: "too-large" };
    const bytes = await opened.handle.readFile();
    const type = imageType(bytes);
    return type ? { bytes, type } : { problem: "not-an-image" };
  } finally {
    await opened.handle.close().catch(() => {});
  }
}

/** The document of the first folder that has one. @param {string[]} roots */
async function readDocument(roots) {
  for (const folder of roots) {
    const root = await fs.realpath(folder).catch(() => null);
    const { opened } = root ? await openInside(root, path.join(root, DESIGN_BIBLE)) : {};
    if (!root || !opened) continue;
    try {
      if (opened.stat.size > TEXT_MAX_BYTES) throw fail(`${DESIGN_BIBLE} is larger than 256 KB.`, 413);
      const text = await opened.handle.readFile("utf8");
      return { root, text: text.slice(0, TEXT_MAX_CHARS), truncated: text.length > TEXT_MAX_CHARS, updatedAt: opened.stat.mtime.toISOString() };
    } finally {
      await opened.handle.close().catch(() => {});
    }
  }
  return null;
}

/**
 * The document and, for each image it cites, its size or why it cannot be shown.
 * @param {string[]} roots
 * @returns {Promise<{ file: string, text: string | null, truncated: boolean, updatedAt: string | null, images: { source: string, type?: string, width?: number, height?: number, problem?: Problem }[] }>}
 */
export async function readDesignBible(roots) {
  const document = await readDocument(roots);
  if (!document) return { file: DESIGN_BIBLE, text: null, truncated: false, updatedAt: null, images: [] };
  const { root, ...shown } = document;
  const images = [];
  let total = 0;
  for (const [index, source] of citedImages(document.text).entries()) {
    if (index >= IMAGES_MAX) { images.push({ source, problem: /** @type {Problem} */ ("too-many") }); continue; }
    const read = await readCited(root, source);
    if ("problem" in read) { images.push({ source, problem: read.problem }); continue; }
    total += read.bytes.length;
    if (total > PAGE_MAX_BYTES) { total -= read.bytes.length; images.push({ source, problem: /** @type {Problem} */ ("too-large") }); continue; }
    const size = await sharp(read.bytes, { limitInputPixels: PIXELS_MAX }).metadata().catch(() => null);
    const turned = (size?.orientation || 1) >= 5;
    images.push(size?.width && size.height ? { source, type: read.type, width: turned ? size.height : size.width, height: turned ? size.width : size.height } : { source, problem: /** @type {Problem} */ ("not-an-image") });
  }
  return { file: DESIGN_BIBLE, ...shown, images };
}

/**
 * One image the document cites, by what the document says, drawn as WebP: an SVG becomes pixels, without script or link.
 * @param {string[]} roots @param {{ source: string, width?: number }} options
 */
export async function readDesignBibleImage(roots, { source, width = 480 }) {
  const document = await readDocument(roots);
  const at = document ? citedImages(document.text).indexOf(source) : -1;
  if (!document || at < 0 || at >= IMAGES_MAX) throw fail("The design bible does not cite this image.", 404);
  const read = await readCited(document.root, source);
  if ("problem" in read) throw fail("This image of the design bible cannot be read.", read.problem === "too-large" ? 413 : 404);
  const side = Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(width) || WIDTH_MIN));
  try {
    const size = await sharp(read.bytes, { limitInputPixels: PIXELS_MAX }).metadata();
    // A vector is drawn at the size asked for, not enlarged from its own.
    const density = read.type === "svg" && size.width && size.height ? Math.min(2400, Math.max(72, 72 * side / Math.max(size.width, size.height))) : undefined;
    const image = sharp(read.bytes, { limitInputPixels: PIXELS_MAX, ...(density ? { density } : {}) }).rotate().resize(side, side, { fit: "inside", withoutEnlargement: read.type !== "svg" });
    for (const quality of QUALITIES) {
      const { data, info } = await image.clone().webp({ quality }).toBuffer({ resolveWithObject: true });
      if (data.length <= DRAWN_MAX_BYTES) return { source, width: info.width, height: info.height, data: `data:image/webp;base64,${data.toString("base64")}` };
    }
  } catch {
    throw fail("This image of the design bible cannot be read.", 422);
  }
  throw fail("This image is too detailed to be shown.", 413);
}
