// SPDX-License-Identifier: AGPL-3.0-only
// OneNote sync through Microsoft Graph, per profile. OAuth sign-in (code + PKCE) with the Microsoft
// application the founder registers; the refresh token is encrypted (AES-256-GCM, key
// derived from Noyau's master secret), never written in clear nor returned to the UI.
// OneNote -> Noyau direction: new or modified pages. Noyau -> OneNote direction (if enabled): notes created
// in Noyau published as pages, then kept up to date in a dedicated block. A note modified on both
// sides is never overwritten: it is flagged as a conflict.
import crypto from "node:crypto";
import { hash, htmlTitle, htmlToMarkdown, markdownToHtml, parseHtml } from "./note-formats.js";
import { MAX_NOTE_FILE_BYTES, fileId, fileMarkdown, fileName, fileRefs, typeOf } from "./note-files.js";
import { importItems } from "./note-import.js";
import { SessionStore } from "./session-store.js";
import { open, seal } from "./vault.js";

const GRAPH = "https://graph.microsoft.com/v1.0";
const SCOPES = "offline_access User.Read Notes.ReadWrite";
export const CALLBACK_PATH = "/api/oauth/onenote/callback";
const AUTO_EVERY_MS = 60 * 60_000;
const PENDING_MS = 10 * 60_000;
const MAX_PAGES = 500;
const MAX_FETCH_PER_SYNC = 150;
const MAX_MEDIA_PER_PAGE = 30;
const BODY_ID = "noyau-body";
// Graph: 6 parts per request (including the page or commands) and 4 MB per request.
const MAX_PUSH_PARTS = 5;
const MAX_PUSH_BYTES = 3.5 * 1024 * 1024;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TENANT = /^(common|organizations|consumers|[0-9a-f-]{36}|[a-z0-9.-]+\.[a-z]{2,})$/i;
const base64url = (buffer) => Buffer.from(buffer).toString("base64url");

export function oneNoteSecretKey(masterToken) {
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(String(masterToken)), Buffer.alloc(0), Buffer.from("noyau-onenote-tokens-v1"), 32));
}

export function pageHtml(title, markdown, options = {}) {
  const safe = String(title || "Sans titre").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!DOCTYPE html><html><head><title>${safe}</title><meta name="created" content="${new Date().toISOString()}"/></head><body><div data-id="${BODY_ID}">${markdownToHtml(markdown, options)}</div></body></html>`;
}

// multipart/form-data body in Graph's strict format (CRLF, raw bytes).
function multipartBody(parts, boundary = `noyau-${crypto.randomBytes(12).toString("hex")}`) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\nContent-Type: ${part.type}\r\n\r\n`));
    chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(String(part.data)));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { type: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(chunks) };
}

export class OneNoteSync {
  constructor({ dir, file, notes, files = null, secretKey, fetch: fetchImpl = globalThis.fetch, now = () => Date.now(), log = console }) {
    this.store = new SessionStore(file || `${dir}/onenote-sync.json`);
    this.notes = notes;
    this.files = files;
    this.key = secretKey;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.pending = new Map();
    this.tokens = new Map();
    this.running = new Map();
    this.timer = null;
  }

  async load() { await this.store.load(); }
  start(everyMs = 5 * 60_000) { this.stop(); this.timer = setInterval(() => this.tick().catch((error) => this.log.error?.("[onenote]", error.message)), everyMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  state(profileId) { return this.store.get(profileId) || { links: [] }; }
  async save(profileId, next) { await this.store.set(profileId, next); return next; }

  status(profileId) {
    const state = this.state(profileId);
    return {
      configured: Boolean(state.clientId), clientId: state.clientId || "", tenant: state.tenant || "common", hasSecret: Boolean(state.secret),
      connected: Boolean(state.token), account: state.account || null, connectedAt: state.connectedAt || null, lastError: state.lastError || null,
      links: (state.links || []).map((link) => ({ ...link, pages: undefined, pageCount: Object.keys(link.pages || {}).length, running: this.running.has(link.id) })),
    };
  }

  async configure(profileId, input = {}) {
    const clientId = String(input.clientId || "").trim();
    const tenant = String(input.tenant || "common").trim() || "common";
    if (!GUID.test(clientId)) throw fail("Invalid application (client) ID: a GUID is expected.");
    if (!TENANT.test(tenant)) throw fail("Invalid tenant: common, organizations, consumers, a GUID, or a domain.");
    const state = this.state(profileId);
    const next = { ...state, clientId, tenant };
    if (typeof input.clientSecret === "string") next.secret = input.clientSecret.trim() ? seal(this.key, input.clientSecret.trim().slice(0, 512)) : null;
    // Changing application invalidates the existing connection.
    if (state.clientId && state.clientId !== clientId) { next.token = null; next.account = null; this.tokens.delete(profileId); }
    await this.save(profileId, next);
    return this.status(profileId);
  }

  authorizeUrl(profileId, redirectUri) {
    const state = this.state(profileId);
    if (!state.clientId) throw fail("Renseignez d'abord l'identifiant de l'application Microsoft.");
    for (const [key, value] of this.pending) if (this.now() - value.at > PENDING_MS) this.pending.delete(key);
    const nonce = base64url(crypto.randomBytes(24));
    const verifier = base64url(crypto.randomBytes(48));
    this.pending.set(nonce, { profileId, verifier, redirectUri, at: this.now() });
    const url = new URL(`https://login.microsoftonline.com/${encodeURIComponent(state.tenant || "common")}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({
      client_id: state.clientId, response_type: "code", redirect_uri: redirectUri, response_mode: "query", scope: SCOPES, state: nonce,
      code_challenge: base64url(crypto.createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", prompt: "select_account",
    }).toString();
    return url.toString();
  }

  async tokenRequest(profileId, params) {
    const state = this.state(profileId);
    const body = new URLSearchParams({ client_id: state.clientId, scope: SCOPES, ...params });
    if (state.secret) body.set("client_secret", open(this.key, state.secret));
    const response = await this.fetch(`https://login.microsoftonline.com/${encodeURIComponent(state.tenant || "common")}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      const code = String(data.error_description || data.error || response.status).split("\r\n")[0].slice(0, 300);
      throw fail(`Microsoft refused sign-in: ${code}`, data.error === "invalid_grant" ? 401 : 502);
    }
    this.tokens.set(profileId, { token: data.access_token, expiresAt: this.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000 - 60_000 });
    if (data.refresh_token) await this.save(profileId, { ...this.state(profileId), token: seal(this.key, { refresh: data.refresh_token }), lastError: null });
    return data.access_token;
  }

  // Return from Microsoft: the single-use state designates the profile, without a cookie (SameSite=Strict).
  async callback({ state: nonce, code, error, error_description: description }) {
    const pending = this.pending.get(String(nonce || ""));
    this.pending.delete(String(nonce || ""));
    if (!pending || this.now() - pending.at > PENDING_MS) throw fail("Sign-in request expired: start again from Noyau.");
    if (error) throw fail(`Sign-in cancelled: ${String(description || error).split("\r\n")[0].slice(0, 200)}`);
    if (!code) throw fail("Missing sign-in code.");
    await this.tokenRequest(pending.profileId, { grant_type: "authorization_code", code: String(code), redirect_uri: pending.redirectUri, code_verifier: pending.verifier });
    const me = await this.graph(pending.profileId, "/me?$select=displayName,mail,userPrincipalName").catch(() => ({}));
    await this.save(pending.profileId, { ...this.state(pending.profileId), account: { name: me.displayName || "", email: me.mail || me.userPrincipalName || "" }, connectedAt: this.now() });
    return pending.profileId;
  }

  async disconnect(profileId) {
    this.tokens.delete(profileId);
    const state = this.state(profileId);
    await this.save(profileId, { ...state, token: null, account: null, connectedAt: null, links: (state.links || []).map((link) => ({ ...link, auto: false })) });
    return this.status(profileId);
  }

  async accessToken(profileId) {
    const cached = this.tokens.get(profileId);
    if (cached && cached.expiresAt > this.now()) return cached.token;
    const state = this.state(profileId);
    if (!state.token) throw fail("OneNote is not connected.", 409);
    try {
      return await this.tokenRequest(profileId, { grant_type: "refresh_token", refresh_token: open(this.key, state.token).refresh });
    } catch (error) {
      if (error.statusCode === 401) await this.save(profileId, { ...this.state(profileId), token: null, lastError: "Microsoft sign-in expired: reconnect OneNote." });
      throw error;
    }
  }

  async graph(profileId, target, { method = "GET", body, type, raw = false } = {}) {
    const token = await this.accessToken(profileId);
    const url = target.startsWith("https://") ? target : `${GRAPH}${target}`;
    if (!url.startsWith(`${GRAPH}/`)) throw fail("Adresse Graph inattendue.", 502);
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(type ? { "Content-Type": type } : {}) }, body });
      if (response.status === 429 && attempt < 2) { await new Promise((resolve) => setTimeout(resolve, Math.min(Number(response.headers.get?.("retry-after")) || 2, 10) * 1000)); continue; }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw fail(`OneNote: ${data.error?.message || `error ${response.status}`}`.slice(0, 300), response.status === 404 ? 404 : 502);
      }
      if (response.status === 204) return null;
      if (raw === "buffer") return Buffer.from(await response.arrayBuffer());
      return raw ? response.text() : response.json();
    }
  }

  // Images and attached files of a page: downloaded from Graph; a failure leaves a text marker.
  async pageMedia(profileId, html) {
    const files = [];
    const found = new Map();
    if (!this.files) return { files, markdown: () => null };
    const nodes = [];
    const walk = (node) => { if (node.tag === "img" || node.tag === "object") nodes.push(node); for (const child of node.children || []) walk(child); };
    walk(parseHtml(html));
    for (const node of nodes.slice(0, MAX_MEDIA_PER_PAGE)) {
      const url = node.tag === "img" ? node.attrs["data-fullres-src"] || node.attrs.src : node.attrs.data;
      if (!url || found.has(url) || !url.startsWith(`${GRAPH}/`)) continue;
      try {
        const data = await this.graph(profileId, url, { raw: "buffer" });
        if (!data?.length || data.length > MAX_NOTE_FILE_BYTES) continue;
        const mime = node.tag === "img" ? node.attrs["data-fullres-src-type"] || node.attrs["data-src-type"] || "image/png" : node.attrs.type || "";
        const name = fileName(node.tag === "img" ? "image" : node.attrs["data-attachment"] || "piece-jointe", mime);
        const id = fileId(data);
        found.set(url, { id, name });
        if (!files.some((entry) => entry.id === id)) files.push({ id, data });
      } catch (error) {
        this.log.warn?.(`[onenote] attachment skipped: ${error.message}`);
      }
    }
    const markdown = (node) => {
      const hit = found.get(node.tag === "img" ? node.attrs["data-fullres-src"] || node.attrs.src : node.attrs.data);
      return hit ? fileMarkdown(hit.id, hit.name, node.attrs.alt || "") : null;
    };
    return { files, markdown };
  }

  // Modification date after our own write: the page isn't re-read on the next turn.
  async modifiedAt(profileId, pageId) {
    const page = await this.graph(profileId, `/me/onenote/pages/${encodeURIComponent(pageId)}?$select=lastModifiedDateTime`).catch(() => null);
    return page?.lastModifiedDateTime || null;
  }

  async collect(profileId, first) {
    const items = [];
    for (let url = first; url && items.length < MAX_PAGES;) {
      const page = await this.graph(profileId, url);
      items.push(...(page.value || []));
      url = page["@odata.nextLink"] || null;
    }
    return items;
  }

  // Notebooks and sections (section groups flattened: « Groupe › Section »).
  async tree(profileId) {
    const notebooks = await this.collect(profileId, "/me/onenote/notebooks?$select=id,displayName&$expand=sections($select=id,displayName),sectionGroups($select=id,displayName;$expand=sections($select=id,displayName))&$orderby=displayName");
    return notebooks.map((notebook) => ({
      id: notebook.id, name: notebook.displayName,
      sections: [...(notebook.sections || []).map((section) => ({ id: section.id, name: section.displayName })),
        ...(notebook.sectionGroups || []).flatMap((group) => (group.sections || []).map((section) => ({ id: section.id, name: `${group.displayName} › ${section.displayName}` })))],
    }));
  }

  async addLink(profileId, input = {}) {
    const state = this.state(profileId);
    if (!state.token) throw fail("Connect OneNote first.", 409);
    const sectionId = String(input.sectionId || "");
    if (!sectionId || sectionId.length > 200) throw fail("Missing OneNote section.");
    if ((state.links || []).some((link) => link.sectionId === sectionId)) throw fail("This section is already linked.", 409);
    const notebook = input.notebookId ? this.notes.requireNotebook(String(input.notebookId), profileId, "write") : await this.notes.ensurePersonal(profileId);
    const section = await this.graph(profileId, `/me/onenote/sections/${encodeURIComponent(sectionId)}?$select=id,displayName&$expand=parentNotebook($select=displayName)`);
    const link = { id: `on-${crypto.randomBytes(6).toString("hex")}`, sectionId, sectionName: section.displayName, notebookName: section.parentNotebook?.displayName || "", noyauNotebookId: notebook.id, push: Boolean(input.push), auto: input.auto !== false, createdAt: this.now(), lastSync: null, lastResult: null, lastError: null, pages: {} };
    await this.save(profileId, { ...state, links: [...(state.links || []), link] });
    return link;
  }

  async updateLink(profileId, id, input = {}) {
    const state = this.state(profileId);
    const links = (state.links || []).map((link) => (link.id === id ? { ...link, ...(input.auto !== undefined ? { auto: Boolean(input.auto) } : {}), ...(input.push !== undefined ? { push: Boolean(input.push) } : {}) } : link));
    if (!links.some((link) => link.id === id)) throw fail("Link not found.", 404);
    await this.save(profileId, { ...state, links });
    return this.status(profileId);
  }

  async removeLink(profileId, id) {
    const state = this.state(profileId);
    if (!(state.links || []).some((link) => link.id === id)) throw fail("Link not found.", 404);
    await this.save(profileId, { ...state, links: state.links.filter((link) => link.id !== id) });
    return this.status(profileId);
  }

  async patchLink(profileId, id, patch) {
    const state = this.state(profileId);
    await this.save(profileId, { ...state, links: (state.links || []).map((link) => (link.id === id ? { ...link, ...patch } : link)) });
  }

  async sync(profileId, id) {
    const link = (this.state(profileId).links || []).find((item) => item.id === id);
    if (!link) throw fail("Link not found.", 404);
    if (this.running.has(id)) return this.running.get(id);
    const run = this.syncLink(profileId, link).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  // Files of a note sent with the page, within Graph's limits; the others stay as a text marker.
  async pushParts(note) {
    const parts = [];
    const byId = new Map();
    let total = 0;
    if (!this.files) return { parts, partOf: () => null };
    for (const ref of fileRefs(note.body)) {
      if (byId.has(ref.id) || parts.length >= MAX_PUSH_PARTS) continue;
      const data = await this.files.raw(ref.id);
      if (!data?.length || total + data.length > MAX_PUSH_BYTES) continue;
      total += data.length;
      const name = `fichier${parts.length + 1}`;
      byId.set(ref.id, name);
      parts.push({ name, type: typeOf(ref.name), data });
    }
    return { parts, partOf: (id) => byId.get(id) || null };
  }

  async syncLink(profileId, link) {
    const pages = { ...(link.pages || {}) };
    const result = { created: 0, updated: 0, unchanged: 0, pushed: 0, conflicts: [], errors: [] };
    try {
      if (!this.notes.notebooks.get(link.noyauNotebookId)) throw fail("The linked Noyau notebook was deleted.", 409);
      // 1. OneNote -> Noyau.
      const remote = await this.collect(profileId, `/me/onenote/sections/${encodeURIComponent(link.sectionId)}/pages?$select=id,title,createdDateTime,lastModifiedDateTime&$top=100&$orderby=lastModifiedDateTime desc`);
      const changed = remote.filter((page) => pages[page.id] !== page.lastModifiedDateTime).slice(0, MAX_FETCH_PER_SYNC);
      const items = [];
      for (const page of changed) {
        const html = await this.graph(profileId, `/me/onenote/pages/${encodeURIComponent(page.id)}/content`, { raw: true });
        const media = await this.pageMedia(profileId, html);
        items.push({ key: `onenote:${page.id}`, title: page.title || htmlTitle(html) || "Page OneNote", body: htmlToMarkdown(html, { media: media.markdown }), files: media.files, tags: [], folder: "", createdAt: Date.parse(page.createdDateTime) || null, remote: { pageId: page.id } });
      }
      const pulled = await importItems(this.notes, profileId, items, { notebookId: link.noyauNotebookId, kind: "onenote", label: link.sectionName, files: this.files });
      Object.assign(result, pulled);
      const conflicted = new Set(pulled.conflicts.map((entry) => entry.id));
      const conflictPages = new Set(pulled.conflicts.map((entry) => this.notes.notes.get(entry.id)?.source?.remote?.pageId));
      for (const page of changed) if (!conflictPages.has(page.id)) pages[page.id] = page.lastModifiedDateTime;
      // 2. Noyau -> OneNote: Noyau notes, or pages created by Noyau, modified locally.
      if (link.push) {
        const local = this.notes.exportable(profileId, link.noyauNotebookId).filter((note) => note.ownerId === profileId && !conflicted.has(note.id));
        for (const note of local) {
          const source = note.source;
          const ours = source?.kind === "onenote" && source.pushed;
          if (source && source.kind !== "onenote") continue;
          if (source && (!ours || note.updatedAt <= source.syncedAt)) continue;
          try {
            if (!source) {
              const { parts, partOf } = await this.pushParts(note);
              const html = pageHtml(note.title, note.body, { parts: partOf });
              const request = parts.length ? { method: "POST", ...multipartBody([{ name: "Presentation", type: "text/html", data: html }, ...parts]) } : { method: "POST", type: "text/html", body: html };
              const page = await this.graph(profileId, `/me/onenote/sections/${encodeURIComponent(link.sectionId)}/pages`, request);
              await this.notes.update(profileId, note.id, {}, { source: { kind: "onenote", key: `onenote:${page.id}`, hash: hash(`${note.title}\n${note.body}\n${(note.tags || []).join(",")}\n${note.folder || ""}`), label: link.sectionName, remote: { pageId: page.id }, pushed: true } });
              pages[page.id] = page.lastModifiedDateTime || (await this.modifiedAt(profileId, page.id));
            } else {
              const { parts, partOf } = await this.pushParts(note);
              const commands = JSON.stringify([{ target: "title", action: "replace", content: note.title }, { target: `#${BODY_ID}`, action: "replace", content: `<div data-id="${BODY_ID}">${markdownToHtml(note.body, { parts: partOf })}</div>` }]);
              const request = parts.length ? { method: "PATCH", ...multipartBody([{ name: "Commands", type: "application/json", data: commands }, ...parts]) } : { method: "PATCH", type: "application/json", body: commands };
              await this.graph(profileId, `/me/onenote/pages/${encodeURIComponent(source.remote.pageId)}/content`, request);
              await this.notes.update(profileId, note.id, {}, { source: { ...source, hash: hash(`${note.title}\n${note.body}\n${(note.tags || []).join(",")}\n${note.folder || ""}`) } });
              pages[source.remote.pageId] = await this.modifiedAt(profileId, source.remote.pageId);
            }
            result.pushed += 1;
          } catch (error) {
            if (!error.statusCode) throw error;
            result.errors.push({ title: note.title, error: error.message });
          }
        }
      }
      const summary = { created: result.created, updated: result.updated, pushed: result.pushed, conflicts: result.conflicts.length, errors: result.errors.length };
      await this.patchLink(profileId, link.id, { pages, lastSync: this.now(), lastResult: summary, lastError: result.errors[0]?.error || null });
      return result;
    } catch (error) {
      await this.patchLink(profileId, link.id, { lastSync: this.now(), lastError: error.message });
      throw error;
    }
  }

  async tick() {
    let count = 0;
    for (const [profileId, state] of Object.entries(this.store.all())) {
      if (!state?.token) continue;
      for (const link of state.links || []) {
        if (!link.auto || this.running.has(link.id) || (link.lastSync && this.now() - link.lastSync < AUTO_EVERY_MS)) continue;
        await this.sync(profileId, link.id).then(() => { count += 1; }).catch((error) => this.log.error?.("[onenote]", error.message));
      }
    }
    return count;
  }

  async removeProfile(profileId) {
    this.tokens.delete(profileId);
    await this.store.remove(profileId);
  }
}
