// SPDX-License-Identifier: AGPL-3.0-only
// Signed iframe view links and self-contained offline HTML document builder for third-party plugins.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { withFrameImages } from "../../../packages/shared/plugin-manifest.js";

const FRAME_TTL_MS = 60 * 60_000;
const FRAME_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
// Strict CSP for srcdoc/cached offline documents: no network calls, scripts and styles inlined ahead of render.
export const FRAME_DOCUMENT_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export function createFrameToken({ id, view, profileId, admin, frameKey, clock }) {
  const body = Buffer.from(JSON.stringify({
    p: id,
    v: view.id,
    u: profileId,
    a: admin === true,
    e: clock() + FRAME_TTL_MS,
  })).toString("base64url");
  const token = `${body}.${crypto.createHmac("sha256", frameKey).update(body).digest("base64url")}`;
  return { token, url: `/plugin-frame/${token}/${path.posix.basename(view.entry)}` };
}

export function resolveFrameTarget({ token, relative, frameKey, clock, resolveView }) {
  const [body, mac] = String(token).split(".");
  const expected = body ? crypto.createHmac("sha256", frameKey).update(body).digest("base64url") : "";
  if (!mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) {
    throw fail("Link expired.", 403);
  }
  const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (claims.e < clock()) throw fail("Link expired.", 403);
  const resolved = resolveView(claims.p, claims.v, claims.a);
  if (!resolved) throw fail("View unavailable.", 404);
  const { entry, view, permissions } = resolved;
  const base = path.resolve(entry.dir, path.dirname(view.entry));
  const file = path.resolve(base, relative || path.basename(view.entry));
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) throw fail("The file is outside the view.", 403);
  if (file.split(path.sep).includes("node_modules")) throw fail("The file is outside the view.", 403);
  return { file, base, pluginId: claims.p, permissions };
}

// Bundles local scripts and styles inline and prepends the CSP meta tag before any plugin markup.
export async function buildFrameDocument({ entry, view, permissions }) {
  const base = path.resolve(entry.dir, path.dirname(view.entry));
  const resolveLocal = (ref) => {
    if (!ref || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref) || ref.startsWith("/")) return null;
    const file = path.resolve(base, ref.split(/[?#]/)[0]);
    return file.startsWith(`${base}${path.sep}`) && !file.split(path.sep).includes("node_modules") ? file : null;
  };
  let sizeBytes = 0;
  const readLocal = async (file) => {
    const text = await fs.readFile(file, "utf8").catch(() => {
      throw fail(`View file not found: ${path.relative(base, file)}.`, 500);
    });
    sizeBytes += Buffer.byteLength(text);
    if (sizeBytes > FRAME_DOCUMENT_MAX_BYTES) throw fail("Page de la vue trop lourde (8 Mo au plus).", 413);
    return text;
  };

  let html = await readLocal(path.resolve(entry.dir, view.entry));
  const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)];
  for (const match of scripts) {
    const file = resolveLocal(match[2]);
    const code = file ? (await readLocal(file)).replace(/<\/(script)/gi, "<\\/$1") : "";
    html = html.replace(match[0], () => (file ? `<script${match[1]}${match[3]}>${code}</script>` : ""));
  }
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].filter((match) => /\brel=["']?stylesheet/i.test(match[0]));
  for (const match of links) {
    const file = resolveLocal(/\bhref=["']([^"']+)["']/i.exec(match[0])?.[1]);
    const css = file ? (await readLocal(file)).replace(/<\/(style)/gi, "<\\/$1") : "";
    html = html.replace(match[0], () => (file ? `<style>${css}</style>` : ""));
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${withFrameImages(FRAME_DOCUMENT_CSP, permissions)}">`;
  // Inject after doctype only so no plugin script can run ahead of the CSP policy.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] || "";
  html = `${doctype || "<!DOCTYPE html>"}${meta}${html.slice(doctype.length)}`;
  return {
    html,
    version: entry.manifest.version,
    hash: crypto.createHash("sha256").update(html).digest("hex").slice(0, 16),
  };
}
