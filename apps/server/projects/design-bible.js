// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The design bible of a project (plugins: ctx.noyau.projects.designBible): docs/design-bible.md and the images it cites.
// Nothing else can be read this way, and an image only leaves as a WebP drawn here, never as its own bytes.
import fs from "node:fs/promises";
import path from "node:path";
import { openConfined } from "../safe-file.js";
import { citedImages, imageType } from "./design-bible-text.js";
import { createImageProcess } from "./image-process.js";

export const DESIGN_BIBLE = "docs/design-bible.md";
const TEXT_MAX_BYTES = 256 * 1024;
const TEXT_MAX_CHARS = 60_000;
const IMAGES_MAX = 60;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const PAGE_MAX_BYTES = 96 * 1024 * 1024;
// A plugin waits 10 s for the page: the images left after this time are not measured.
const PAGE_MEASURE_MS = 7000;
const WIDTH_MIN = 64;
const WIDTH_MAX = 2000;
// A plugin's reply holds 2 MB: a drawing that weighs more is drawn again, lighter.
const DRAWN_MAX_BYTES = 1_400_000;

/** @typedef {"missing" | "refused" | "too-large" | "not-an-image" | "too-many"} Problem */

const imageProcess = createImageProcess();
const fail = (/** @type {string} */ message, /** @type {number} */ statusCode) => Object.assign(new Error(message), { statusCode });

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
  const until = Date.now() + PAGE_MEASURE_MS;
  for (const [index, source] of citedImages(document.text).entries()) {
    if (index >= IMAGES_MAX) { images.push({ source, problem: /** @type {Problem} */ ("too-many") }); continue; }
    const read = await readCited(root, source);
    if ("problem" in read) { images.push({ source, problem: read.problem }); continue; }
    total += read.bytes.length;
    if (total > PAGE_MAX_BYTES) { total -= read.bytes.length; images.push({ source, problem: /** @type {Problem} */ ("too-large") }); continue; }
    const left = until - Date.now();
    const size = left > 0 ? await imageProcess.size(read.bytes, left).catch(() => "over") : "over";
    if (size === "over") images.push({ source, problem: /** @type {Problem} */ ("too-large") });
    else images.push(size && typeof size === "object" ? { source, type: read.type, ...size } : { source, problem: /** @type {Problem} */ ("not-an-image") });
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
  const drawn = await imageProcess.draw(read.bytes, { side, vector: read.type === "svg", maxBytes: DRAWN_MAX_BYTES }).catch(() => ({ data: null }));
  if (!drawn) throw fail("This image of the design bible cannot be read.", 422);
  if (!drawn.data) throw fail("This image is too detailed to be shown.", 413);
  return { source, ...drawn };
}
