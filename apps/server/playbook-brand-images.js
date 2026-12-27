// SPDX-License-Identifier: AGPL-3.0-only
// The brand images a playbook form works with: the project's logo by default, the images to pick from, uploads and
// generated drafts. Read from the project's folder, its agents' folders and its shared files; written to the project's
// folder, or to its shared files when it has none.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { IMAGE_EXTENSIONS } from "./project-logo.js";
import { logoScore, readProjectBrand } from "./projects/project-brand.js";
import { openConfined } from "./safe-file.js";
import { DEFAULT_SOURCE, KEEP_GENERATED, NOYAU_LOGO, generateImages, listSocialAssets, resolveSource } from "./social-assets.js";
import { GENERATED_FILE, isAssetPath, SHARED_FILES_PREFIX } from "../../packages/shared/social-account.js";

export const UPLOAD_DIR = ".noyau/social/source";
// The logo chosen for the project in Noyau, when it lives outside the folders above.
const LOGO_PREFIX = ".noyau/logo/";
// Where the shared files keep what this form writes.
const SHARED_FOLDER = "Brand images";
const UPLOAD_TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/svg+xml": ".svg" };
// Its base64 fits the 4 MB JSON body the server allows this route.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
// The form waits for the default logo: a huge folder must not hold it.
const LOGO_SEARCH_MS = 2_000;
const PAGE_MAX = 60;

const refuse = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const toPosix = (value) => value.split(path.sep).join("/");
const isFile = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);
const isImage = (file) => IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase());

/**
 * project(id) = the project; roots(id) = its folder and its agents' folders; chosenLogo(id) = { file, roots } or null;
 * files = the shared files service; listImages(roots, page) = the project logo service's listing.
 */
export function createPlaybookBrandImages({ project, roots, chosenLogo, files, listImages }) {
  const writeRoot = async (projectId) => {
    const root = project(projectId)?.rootPath;
    return root && await fs.stat(root).then((stat) => stat.isDirectory(), () => false) ? path.resolve(root) : null;
  };

  // { file, roots, isNoyauLogo } for a source the form stores, or null when it is not one of this project's images.
  async function locate(projectId, source) {
    const value = String(source || "");
    if (!value || !isImage(value)) return null;
    if (value.startsWith(SHARED_FILES_PREFIX)) {
      const name = value.slice(SHARED_FILES_PREFIX.length);
      const file = name.includes("/") ? null : await files.getFilePath(projectId, name).catch(() => null);
      return file ? { file, roots: [path.dirname(file)], isNoyauLogo: false } : null;
    }
    if (value.startsWith(LOGO_PREFIX)) {
      const logo = await chosenLogo(projectId);
      return logo && path.basename(logo.file) === value.slice(LOGO_PREFIX.length) ? { ...logo, isNoyauLogo: false } : null;
    }
    for (const root of roots(projectId)) {
      const file = (() => { try { return resolveSource(root, value); } catch { return null; } })();
      if (file && await isFile(file)) return { file, roots: [root], isNoyauLogo: false };
    }
    return value === DEFAULT_SOURCE ? { file: NOYAU_LOGO, roots: [path.dirname(NOYAU_LOGO)], isNoyauLogo: true } : null;
  }

  // The real file behind a source, or null when a link leads out of its folders.
  async function confined(found) {
    const real = await fs.realpath(found.file).catch(() => null);
    const opened = real && await openConfined(real, found.roots);
    await opened?.handle.close().catch(() => {});
    return opened ? real : null;
  }

  async function read(projectId, source) {
    const found = await locate(projectId, source);
    const real = found && await fs.realpath(found.file).catch(() => null);
    const opened = real && await openConfined(real, found.roots);
    if (!opened) return null;
    try { return opened.stat.size <= MAX_IMAGE_BYTES ? { name: path.basename(found.file), bytes: await opened.handle.readFile() } : null; }
    finally { await opened.handle.close().catch(() => {}); }
  }

  async function chosenSource(projectId) {
    const logo = await chosenLogo(projectId);
    if (!logo) return null;
    for (const root of roots(projectId)) {
      const relative = path.relative(root, logo.file);
      if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) return isAssetPath(toPosix(relative)) ? toPosix(relative) : null;
    }
    const outside = `${LOGO_PREFIX}${path.basename(logo.file)}`;
    return isAssetPath(outside) ? outside : null;
  }

  // The project's own logo: the chosen one, else the best of its folders, else the best of its shared files.
  async function defaultSource(projectId) {
    const chosen = await chosenSource(projectId);
    if (chosen) return chosen;
    const name = project(projectId)?.name || "";
    const { logos } = await readProjectBrand(roots(projectId), { name, onlyLogos: true, budgetMs: LOGO_SEARCH_MS }).catch(() => ({ logos: [] }));
    const inFolders = logos.map((logo) => toPosix(logo.file)).find(isAssetPath);
    if (inFolders) return inFolders;
    const shared = (await sharedImages(projectId)).filter((image) => !GENERATED_FILE.test(image.name))
      .map((image) => ({ path: image.path, score: logoScore(image.name, name) })).filter((image) => image.score > 0);
    return shared.sort((a, b) => b.score - a.score)[0]?.path || null;
  }

  const sharedImages = async (projectId) => (await files.list(projectId))
    .map((file) => ({ path: `${SHARED_FILES_PREFIX}${file.name}`, name: file.name, relativePath: file.name })).filter((image) => isAssetPath(image.path));

  // Images of the folders first, then the shared files, as one paged list.
  async function list(projectId, { offset = 0, limit = 30, search = "" } = {}) {
    const start = Math.max(0, Math.trunc(offset) || 0);
    const count = Math.min(PAGE_MAX, Math.max(1, Math.trunc(limit) || 30));
    const from = roots(projectId);
    const reply = from.length ? await listImages(from, { offset: start, limit: count, search }) : { images: [], total: 0 };
    const chosen = await chosenSource(projectId);
    const extra = [
      ...(chosen?.startsWith(LOGO_PREFIX) ? [{ path: chosen, name: path.basename(chosen), relativePath: path.basename(chosen) }] : []),
      ...await sharedImages(projectId),
    ].filter((image) => image.name.toLowerCase().includes(search.toLowerCase()));
    const total = reply.total ?? reply.images.length;
    const rest = extra.slice(Math.max(0, start - total), Math.max(0, start + count - total));
    const inFolders = reply.images.flatMap((image) => {
      const root = from.find((dir) => !path.relative(dir, image.path).startsWith(".."));
      return root ? [{ path: toPosix(path.relative(root, image.path)), name: image.name, relativePath: toPosix(path.relative(root, image.path)) }] : [];
    });
    return { images: [...inFolders, ...rest], hasMore: start + count < total + extra.length };
  }

  async function share(projectId, name, buffer) {
    const saved = await files.saveFile(projectId, { originalname: name, buffer });
    await files.moveFile(projectId, saved.name, await files.createFolder(projectId, SHARED_FOLDER));
    return `${SHARED_FILES_PREFIX}${saved.name}`;
  }

  async function saveUpload(projectId, { name, data, mime }) {
    const ext = UPLOAD_TYPES[String(mime || "")];
    if (!ext) throw refuse("Upload a PNG, JPEG, WebP or SVG image.", 400);
    const bytes = Buffer.from(String(data || ""), "base64");
    if (!bytes.length) throw refuse("The image is empty.", 400);
    if (bytes.length > MAX_UPLOAD_BYTES) throw refuse("The image is over 3 MB.", 413);
    const stem = path.basename(String(name || "logo"), path.extname(String(name || ""))).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "logo";
    const file = `${stem}-${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8)}${ext}`;
    const root = await writeRoot(projectId);
    if (!root) return share(projectId, file, bytes);
    await fs.mkdir(path.join(root, UPLOAD_DIR), { recursive: true });
    await fs.writeFile(resolveSource(root, `${UPLOAD_DIR}/${file}`), bytes);
    return `${UPLOAD_DIR}/${file}`;
  }

  // Only the newest shared drafts stay (the listing is newest first), plus those a run uses and those somebody filed elsewhere.
  async function pruneShared(projectId, prefix, inUse) {
    const { files: all } = await files.listWithFolders(projectId);
    const drafts = all.filter((file) => file.folder === SHARED_FOLDER && file.name.startsWith(prefix) && GENERATED_FILE.test(file.name) && !inUse.has(`${SHARED_FILES_PREFIX}${file.name}`));
    for (const file of drafts.slice(KEEP_GENERATED)) await files.deleteFile(projectId, file.name);
  }

  // inUse: sources the project's runs hold. look = overrides, tagline, backdrop (see generateImages).
  // Returns [{ variant, path, width, height }].
  async function generate(projectId, plan, { kind, seed, inUse = [], ...look }) {
    const locateFile = async (source) => {
      const found = await locate(projectId, source);
      if (!found) throw refuse("The avatar source is no longer in the project. Pick another image.", 400);
      const file = await confined(found);
      if (!file) throw refuse("The avatar source is not inside the project. Pick another image.", 400);
      return file;
    };
    const root = await writeRoot(projectId);
    if (root) return (await generateImages(plan, { projectRoot: root, locate: locateFile, kind, seed, ...look })).map(({ variant, path: relative, width, height }) => ({ variant, path: relative, width, height }));
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-brand-"));
    try {
      const images = [];
      for (const { variant, file, width, height } of await generateImages(plan, { projectRoot: dir, locate: locateFile, kind, seed, ...look })) {
        images.push({ variant, path: await share(projectId, path.basename(file), await fs.readFile(file)), width, height });
      }
      await pruneShared(projectId, `${plan.network}-${kind}-`, new Set([...inUse, plan.assets.source]));
      return images;
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }

  // Avatars and banners the project's runs already made, in whichever folder their agent worked.
  async function made(projectId) {
    const found = (await Promise.all(roots(projectId).map(listSocialAssets))).flat();
    return found.filter((item, index) => found.findIndex((other) => other.path === item.path) === index);
  }

  return { roots, locate, read, defaultSource, list, saveUpload, generate, made };
}
