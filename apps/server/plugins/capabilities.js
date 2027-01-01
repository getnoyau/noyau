// SPDX-License-Identifier: AGPL-3.0-only
// Outbound capabilities exposed to isolated plugins: filtered HTTPS relay, web reader, media helpers, AI and ctx.noyau.
import { AI_ENGINES } from "./ai-engines.js";
import crypto from "node:crypto";
import net from "node:net";
import { Readable } from "node:stream";
import sharp from "sharp";
import { NETWORK_PREFIX } from "../../../packages/shared/plugin-manifest.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";
import { robotsAllows } from "../robots.js";
import { isReadableVideo } from "../video-reader.js";
import { isPublicAddress } from "./package.js";

export const THUMBNAIL_MAX_BYTES = 256 * 1024;
export const MAX_REDIRECTS = 5;
export const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const THUMBNAIL_INPUT_PIXELS = 40_000_000;
const FETCH_MAX_BYTES = 5 * 1024 * 1024;
const THUMBNAIL_SOURCE_MAX_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
export const FILE_FETCH_TIMEOUT_MS = 5 * 60_000;
const CREDENTIAL_HEADERS = /^(authorization|proxy-authorization|cookie)$/i;
const DROPPED_OUTBOUND_HEADERS = /^(cookie|host|connection|content-length|transfer-encoding)$/i;
const WEB_READ_MAX_BYTES = 2 * 1024 * 1024;
const WEB_AGENT = "NoyauPluginReader";
const WEB_TEXT_TYPES = /^(text\/|application\/(xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml)|[^;]*\+json)/i;
const ROBOTS_TTL_MS = 60 * 60_000;
const ROBOTS_CACHE_MAX = 500;
const BUDGETS_MAX_KEYS = 2000;
const AI_INPUT_MAX_CHARS = 60_000;
const AI_OUTPUT_TOKENS = 4_000;
const AI_TIMEOUT_MS = 90_000;
const AI_WINDOW_MS = 10 * 60_000;
const AI_CALLS = 30;
const AI_BACKGROUND_CALLS = 5;
// A call that searches the web takes minutes and has its own budget, shared by the account's pages and the plugin's tasks.
const AI_WEB_TIMEOUT_MS = 5 * 60_000;
const AI_WEB_CALLS = 12;

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const COMMENT_NETWORK_ID = /^[a-z]{1,20}$/;
const COMMENT_CARD_ID = /^[a-z]{2}_[a-f0-9]{12}$/;
const validProjectId = (value) => {
  const id = String(value || "");
  if (!PROJECT_PATTERN.test(id)) throw fail("Unknown project.", 404);
  return id;
};
const validNetworkId = (value) => {
  const id = String(value || "");
  if (!COMMENT_NETWORK_ID.test(id)) throw fail("Unknown network.", 404);
  return id;
};
const validCardId = (value) => {
  const id = String(value || "");
  if (!COMMENT_CARD_ID.test(id)) throw fail("Comment not found.", 404);
  return id;
};

// ctx.noyau calls: required permission and loopback HTTP call executed on behalf of the calling account.
export const NOYAU_CALLS = {
  "notes.list": { permission: "notes:read", request: (args) => ["GET", `/api/notes?${new URLSearchParams({ ...(args.q ? { q: String(args.q).slice(0, 200) } : {}), limit: String(Math.min(Number(args.limit) || 50, 200)) })}`], map: (data) => ({ notes: (data.notes || []).map(({ id, title, updatedAt, notebookId, tags }) => ({ id, title, updatedAt, notebookId, tags })) }) },
  "notes.create": { permission: "notes:write", request: (args) => ["POST", "/api/notes", { title: String(args.title || "").slice(0, 200), body: String(args.body || "").slice(0, 100_000), ...(args.notebookId ? { notebookId: String(args.notebookId) } : {}) }], map: (data) => ({ note: data.note ? { id: data.note.id, title: data.note.title } : null }) },
  "todos.list": { permission: "todos:read", request: () => ["GET", "/api/todos"] },
  "projects.list": { permission: "projects:read", request: () => ["GET", "/api/projects"], map: (data) => ({ projects: (Array.isArray(data) ? data : data.projects || []).map(({ id, name }) => ({ id, name })) }) },
  "projects.links": {
    permission: "projects:links",
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      const hosts = (Array.isArray(args.hosts) ? args.hosts : []).map(String).join(",").slice(0, 2000);
      return ["GET", `/api/projects/${args.projectId}/links?${new URLSearchParams({ hosts })}`];
    },
  },
  "projects.brand": {
    permission: "projects:brand",
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      return ["GET", `/api/projects/${args.projectId}/brand`];
    },
  },
  "projects.brandFile": {
    permission: "projects:brand",
    // Only an image projects.brand lists, by its `file`.
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      const file = String(args.file || "");
      if (!file || file.length > 1000) throw fail("file expected.", 400);
      return ["GET", `/api/projects/${args.projectId}/brand-file?${new URLSearchParams({ file })}`];
    },
  },
  "projects.designBible": {
    permission: "projects:brand",
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      return ["GET", `/api/projects/${args.projectId}/design-bible`];
    },
  },
  "projects.designBibleImage": {
    permission: "projects:brand",
    // Only an image the document cites, by its `source`.
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      const source = String(args.source || "");
      if (!source || source.length > 1000) throw fail("source expected.", 400);
      return ["GET", `/api/projects/${args.projectId}/design-bible-image?${new URLSearchParams({ source, width: String(Number(args.width) || 480) })}`];
    },
  },
  "projects.files": {
    permission: "projects:files",
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      const page = { search: String(args.search || "").slice(0, 100), offset: String(Number(args.offset) || 0), ...(args.limit ? { limit: String(Number(args.limit) || "") } : {}) };
      return ["GET", `/api/projects/${args.projectId}/media-files?${new URLSearchParams(page)}`];
    },
  },
  "projects.fileThumbnail": {
    permission: "projects:files",
    // Only a file projects.files lists, by its `name`.
    request: (args) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      const name = String(args.name || "");
      if (!name || name.length > 300) throw fail("name expected.", 400);
      return ["GET", `/api/projects/${args.projectId}/media-file-thumbnail?${new URLSearchParams({ name })}`];
    },
  },
  "projects.data": {
    permission: "projects:data",
    // Its own file only: the plugin never names it.
    request: (args, { pluginId }) => {
      if (!PROJECT_PATTERN.test(String(args.projectId || ""))) throw fail("Unknown project.", 404);
      return ["GET", `/api/projects/${args.projectId}/plugin-data/${pluginId}`];
    },
  },
  // Core Useful comments bridge (permission projects:comments): project-scoped, mutating actions restricted to an interactive person.
  "comments.view": {
    permission: "projects:comments",
    request: (args) => ["GET", `/api/projects/${validProjectId(args.projectId)}/comments`],
  },
  "comments.log": {
    permission: "projects:comments",
    request: (args) => {
      const id = validProjectId(args.projectId);
      const query = new URLSearchParams({
        offset: String(Math.max(0, Math.trunc(Number(args.offset)) || 0)),
        limit: String(Math.min(100, Math.max(1, Math.trunc(Number(args.limit)) || 50))),
      });
      return ["GET", `/api/projects/${id}/comments/log?${query}`];
    },
  },
  "comments.setNetwork": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => {
      const id = validProjectId(args.projectId);
      const network = validNetworkId(args.network);
      // Never forward risk or automatic-send consent flags from a plugin: new consent must be given directly in Noyau.
      const { projectId: _p, network: _n, confirmRisk: _r, confirmConsent: _c, confirmOwnConsent: _oc, confirmSwitch: _s, ...body } = args || {};
      return ["PUT", `/api/projects/${id}/comments/networks/${network}`, body];
    },
  },
  "comments.resumeNetwork": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/networks/${validNetworkId(args.network)}/resume`, {}],
  },
  "comments.setPaused": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/pause`, { paused: args?.paused === true }],
  },
  "comments.editCard": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["PATCH", `/api/projects/${validProjectId(args.projectId)}/comments/cards/${validCardId(args.cardId)}`, { text: String(args?.text ?? "") }],
  },
  "comments.openCard": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/cards/${validCardId(args.cardId)}/open`, args?.anyway === true ? { anyway: true } : {}],
  },
  "comments.sendCard": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/cards/${validCardId(args.cardId)}/send`, {}],
  },
  "comments.settleCard": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/cards/${validCardId(args.cardId)}/outcome`, { outcome: String(args?.outcome || "") }],
  },
  "comments.skipCard": {
    permission: "projects:comments",
    interactiveOnly: true,
    request: (args) => ["POST", `/api/projects/${validProjectId(args.projectId)}/comments/cards/${validCardId(args.cardId)}/skip`, {}],
  },
  "threads.list": { permission: "threads:read", request: () => ["GET", "/api/sessions"], map: (data) => ({ threads: (Array.isArray(data) ? data : data.sessions || []).map(({ id, name, projectId, status }) => ({ id, name, projectId: projectId || null, status: status || null })) }) },
};

// What a plugin reads of a reply besides its body, plus any *ratelimit* header: never cookies.
const REPLY_HEADERS = new Set(["content-type", "etag", "last-modified", "cache-control", "retry-after", "www-authenticate", "location"]);

// Bounded WebP thumbnail on white background: 16-512 px square, quality 20-90, <= 256 KB.
// fit "inside" keeps the shape of the image instead: its longest side is `size`, without a border.
export async function thumbnailWebp(buffer, { size = 112, quality = 46, fit } = {}) {
  const side = Math.min(512, Math.max(16, Math.round(Number(size) || 112)));
  const q = Math.min(90, Math.max(20, Math.round(Number(quality) || 46)));
  let image;
  try {
    image = await sharp(buffer, { limitInputPixels: THUMBNAIL_INPUT_PIXELS, failOn: "error" })
      .resize(side, side, { fit: fit === "inside" ? "inside" : "contain", background: "#ffffff" })
      .flatten({ background: "#ffffff" })
      .webp({ quality: q })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw fail("Unreadable image.", 422);
  }
  const { data, info } = image;
  if (data.length > THUMBNAIL_MAX_BYTES) throw fail("Vignette trop lourde.", 422);
  return { dataUrl: `data:image/webp;base64,${data.toString("base64")}`, width: info.width, height: info.height, bytes: data.length };
}

// Advances one HTTP redirect hop, dropping credentials into a fresh header map on cross-origin redirect.
export function nextRedirectHop(response, target, method, payload, headers) {
  const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
  if (!location) return null;
  const next = new URL(location, target);
  const nextHeaders = next.origin !== target.origin
    ? Object.fromEntries(Object.entries(headers).filter(([name]) => !CREDENTIAL_HEADERS.test(name)))
    : headers;
  const downgrade = response.status === 303 || (method === "POST" && [301, 302].includes(response.status));
  return {
    target: next,
    method: downgrade ? "GET" : method,
    payload: downgrade ? undefined : payload,
    headers: nextHeaders,
  };
}

// Sliding-window rate limiter with bounded bucket map.
export function spendBudget(budgets, now, key, max, windowMs, message) {
  const recent = (budgets.get(key) || []).filter((time) => now - time < windowMs);
  if (recent.length >= max) {
    budgets.set(key, recent);
    throw fail(message, 429, "rate-limited");
  }
  recent.push(now);
  if (!budgets.has(key) && budgets.size >= BUDGETS_MAX_KEYS) {
    budgets.delete(budgets.keys().next().value);
  }
  budgets.set(key, recent);
}

// Validates a single URL hop against granted network:* permissions and returns one pinned IP to prevent DNS rebinding.
export async function relayAddress(grantedPermissions, lookup, target, { anyHost = false, allowPrivate = true } = {}) {
  if (target.protocol !== "https:") throw fail("Only https:// is allowed.", 403, "network-denied");
  if (target.username || target.password) throw fail("Credentials in URL are not allowed.", 403, "network-denied");
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const hosts = grantedPermissions.filter((p) => p.startsWith(NETWORK_PREFIX)).map((p) => p.slice(NETWORK_PREFIX.length));
  const explicit = allowPrivate && hosts.includes(host);
  if (!anyHost && !hosts.includes(host) && !hosts.some((pattern) => pattern === "*" || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) {
    throw fail(`Network denied: ${host} is not in the plugin permissions.`, 403, "network-denied");
  }
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host).catch(() => { throw fail(`Host not found: ${host}.`, 502); });
  if (!addresses?.length || addresses.some(({ address }) => !net.isIP(String(address)))) throw fail(`Host not found: ${host}.`, 502);
  if (!explicit && addresses.some(({ address }) => !isPublicAddress(address))) throw fail(`Network denied: ${host} resolves to a private address.`, 403, "network-denied");
  return addresses[0].address;
}

export async function relayedResponse({ granted, lookup, pinnedFetch }, { url, method = "GET", headers = {}, body, file = null }, maxBytes, tooLarge, { publicWeb = false, beforeHop = null } = {}) {
  let target;
  try { target = new URL(url); } catch { throw fail("Invalid URL."); }
  let verb = String(method).toUpperCase();
  let payload = ["GET", "HEAD"].includes(verb) ? undefined : file || body;
  let sent = Object.fromEntries(
    Object.entries(headers || {})
      .filter(([name]) => !DROPPED_OUTBOUND_HEADERS.test(name))
      .slice(0, 30)
      .map(([name, value]) => [name, String(value).slice(0, 4000)]),
  );
  if (file && !Object.keys(sent).some((name) => name.toLowerCase() === "content-type")) sent["content-type"] = file.type;
  const signal = AbortSignal.timeout(file ? FILE_FETCH_TIMEOUT_MS : FETCH_TIMEOUT_MS);
  for (let hop = 0; ; hop += 1) {
    const address = await relayAddress(granted, lookup, target, publicWeb ? { anyHost: true, allowPrivate: false } : {});
    if (beforeHop) await beforeHop(target);
    const streamed = file && payload === file;
    const response = await pinnedFetch(target, {
      address, method: verb, signal, maxBytes, tooLarge,
      headers: streamed ? { ...sent, "content-length": String(file.size) } : sent,
      body: streamed ? file.open() : payload,
    });
    if (!REDIRECTS.has(response.status) || !response.headers.get("location")) {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > maxBytes) throw fail(tooLarge, 502);
      return {
        status: response.status,
        url: target.href,
        headers: Object.fromEntries([...response.headers].filter(([name, value]) => value && (REPLY_HEADERS.has(name) || /(^|-)ratelimit(-|$)/.test(name)))),
        buffer,
      };
    }
    if (hop >= MAX_REDIRECTS) throw fail(`Too many redirects (at most ${MAX_REDIRECTS}).`, 502, "network-denied");
    let step;
    try { step = nextRedirectHop(response, target, verb, payload, sent); } catch { throw fail("Invalid redirect.", 502); }
    target = step.target;
    verb = verb === "HEAD" && step.method === "GET" ? "HEAD" : step.method;
    payload = step.payload;
    sent = step.headers;
  }
}

const FORM_NAME = /^[A-Za-z0-9_.\[\]-]{1,64}$/;
const FORM_MAX_FIELDS = 20;
const FORM_MAX_CHARS = 100_000;
const FORM_EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };

// The device file as one part of multipart/form-data, after the plugin's text fields. Core writes every part header: a
// plugin only gives checked names, and values that stay inside their part (the boundary is random).
export function formFile(file, form) {
  const { name = "source", fields = {} } = form && typeof form === "object" ? form : {};
  const entries = Object.entries(fields && typeof fields === "object" ? fields : {});
  const isText = (value) => ["string", "number", "boolean"].includes(typeof value);
  if (![name, ...entries.map(([key]) => key)].every((key) => typeof key === "string" && FORM_NAME.test(key))) throw fail("A form name may hold letters, digits and _ . - [ ] only (64 at most).");
  if (entries.length > FORM_MAX_FIELDS || !entries.every(([, value]) => isText(value)) || entries.reduce((sum, [, value]) => sum + String(value).length, 0) > FORM_MAX_CHARS) throw fail(`A form takes ${FORM_MAX_FIELDS} text fields and ${FORM_MAX_CHARS} characters at most.`);
  const boundary = `noyau-${crypto.randomBytes(18).toString("hex")}`;
  const part = (header) => `--${boundary}\r\nContent-Disposition: form-data; ${header}`;
  const head = Buffer.from([
    ...entries.map(([key, value]) => `${part(`name="${key}"`)}\r\n\r\n${value}\r\n`),
    `${part(`name="${name}"; filename="file.${FORM_EXTENSIONS[file.type] || "bin"}"`)}\r\nContent-Type: ${file.type}\r\n\r\n`,
  ].join(""));
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    size: head.length + file.size + tail.length,
    open: () => Readable.from((async function* () { yield head; yield* file.open(); yield tail; })()),
  };
}

// file: a device file (files.js), sent as a stream, raw or with form as multipart. bodyBase64: bytes made by the plugin itself.
export async function relayFetch(deps, { bodyBase64, form, ...request }) {
  if (form !== undefined) {
    if (!request.file) throw fail("form goes with a device file: ctx.fetch(url, { file, form }).");
    request.file = formFile(request.file, form);
    request.headers = Object.fromEntries(Object.entries(request.headers || {}).filter(([name]) => name.toLowerCase() !== "content-type"));
  }
  if (bodyBase64 !== undefined) request.body = Buffer.from(String(bodyBase64), "base64");
  if (request.body?.length > FETCH_MAX_BYTES) throw fail("Request too large (at most 5 MB). Send a device file with its id instead.", 413);
  const { buffer, ...reply } = await relayedResponse(deps, request, FETCH_MAX_BYTES, "Response too large (at most 5 MB).");
  return { ...reply, body: buffer.toString("utf8") };
}

export async function fetchThumbnail(deps, { url, size, quality, fit } = {}) {
  const { status, buffer } = await relayedResponse(deps, { url }, THUMBNAIL_SOURCE_MAX_BYTES, "Image trop grande (8 Mo au plus).");
  if (status < 200 || status >= 300) throw fail(`Image inaccessible (HTTP ${status}).`, 502);
  return thumbnailWebp(buffer, { size, quality, fit });
}

export async function robotsAllow({ robots, clock, ...deps }, target) {
  const cached = robots.get(target.origin);
  let rules = cached && clock() - cached.at < ROBOTS_TTL_MS ? cached.rules : undefined;
  if (rules === undefined) {
    try {
      const { status, buffer } = await relayedResponse(deps, { url: `${target.origin}/robots.txt`, headers: { "user-agent": `${WEB_AGENT}/1.0` } }, 512 * 1024, "robots.txt trop grand.", { publicWeb: true });
      // 4xx means no robots rules; 5xx means the site is down, so refuse reads just like search engines.
      rules = status >= 500 ? null : status >= 200 && status < 300 ? buffer.toString("utf8") : "";
    } catch (error) {
      if (error.code === "network-denied") throw error;
      rules = null;
    }
    if (robots.size >= ROBOTS_CACHE_MAX) robots.delete(robots.keys().next().value);
    robots.set(target.origin, { at: clock(), rules });
  }
  if (rules === null) throw fail(`robots.txt for ${target.hostname} is unreachable: reading denied.`, 502, "robots-denied");
  return robotsAllows(rules, `${target.pathname}${target.search}`, WEB_AGENT);
}

export async function webRead(deps, pluginId, { url } = {}) {
  spendBudget(deps.budgets, deps.clock(), `web:${pluginId}`, 60, 60_000, "Too many pages read. Try again in a minute.");
  const reply = await relayedResponse(
    deps,
    { url, headers: { accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5", "user-agent": `${WEB_AGENT}/1.0 (+https://getnoyau.com)` } },
    WEB_READ_MAX_BYTES,
    "Page trop grande (2 Mo au plus).",
    {
      publicWeb: true,
      beforeHop: async (target) => {
        if (!(await robotsAllow(deps, target))) {
          throw fail(`robots.txt for ${target.hostname} disallows reading this page.`, 403, "robots-denied");
        }
      },
    },
  );
  const contentType = reply.headers["content-type"] || "";
  if (contentType && !WEB_TEXT_TYPES.test(contentType)) throw fail("Ce n'est pas une page texte.", 415);
  return { status: reply.status, url: reply.url, contentType, text: reply.buffer.toString("utf8") };
}

export async function mediaVideo({ granted, lookup, budgets, clock, videoReader }, pluginId, { url } = {}) {
  let target;
  try { target = new URL(String(url || "")); } catch { throw fail("Invalid URL."); }
  let isKnown = false;
  try { isKnown = isReadableVideo(target.href); } catch { isKnown = false; }
  if (!isKnown) throw fail("Unsupported video platform (YouTube, TikTok, Instagram).", 400, "video-host");
  await relayAddress(granted, lookup, target, { allowPrivate: false });
  spendBudget(budgets, clock(), `video:${pluginId}`, 20, 10 * 60_000, "Too many videos read. Try again in a few minutes.");
  try {
    return await videoReader(target.href);
  } catch (error) {
    if (error?.code === "ENOENT") throw fail("yt-dlp is not installed on this server: video reading is unavailable.", 503, "video-unavailable");
    if (error?.killed || error?.signal) throw fail("Video reading took too long (at most 45 s).", 504, "video-timeout");
    throw fail("Video is unreadable or private.", 502, "video-failed");
  }
}

// The chosen engine, then the others offered right now. Only for web calls: elsewhere the proxy runs the ordinary engines, and Codex's reads this machine's files.
async function chosenEngines(engine, web, aiEngines) {
  if (engine == null) return [];
  if (typeof engine !== "string" || !Object.hasOwn(AI_ENGINES, engine)) throw fail(`Unknown AI engine (${Object.keys(AI_ENGINES).join(", ")}).`, 400, "ai-engine");
  if (web !== true) throw fail("An AI engine can only be chosen with web: true.", 400, "ai-engine");
  const offered = (await aiEngines()).map(({ id }) => id);
  if (!offered.includes(engine)) throw fail(`${AI_ENGINES[engine]} is not available for research on this Noyau.`, 400, "ai-engine");
  return [engine, ...offered.filter((id) => id !== engine)];
}

export async function completeAi({ aiOff, aiComplete, aiEngines = async () => [], primaryProfileId, budgets, clock, audit }, pluginId, profileId, { system = "", prompt = "", json = false, maxTokens, web = false, engine } = {}) {
  if (aiOff) throw fail("AI is disabled for this plugin in its settings.", 403, "ai-disabled");
  if (!aiComplete) throw fail("AI is unavailable on this server.", 503, "ai-unavailable");
  const engines = await chosenEngines(engine, web, aiEngines);
  const input = { system: String(system || ""), prompt: String(prompt || "") };
  const size = input.system.length + input.prompt.length;
  if (!input.prompt.trim()) throw fail("prompt vide.");
  if (size > AI_INPUT_MAX_CHARS) throw fail(`Text too long for AI (at most ${AI_INPUT_MAX_CHARS} characters).`, 413);
  const account = profileId || primaryProfileId();
  if (!account) throw fail("No account available to bill the AI call.", 409, "ai-unavailable");
  const searching = web === true;
  if (searching) spendBudget(budgets, clock(), `ai-web:${pluginId}:${account}`, AI_WEB_CALLS, AI_WINDOW_MS, "Too many web searches by AI. Try again in a few minutes.");
  else spendBudget(budgets, clock(), `ai:${pluginId}:${profileId ? account : "background"}`, profileId ? AI_CALLS : AI_BACKGROUND_CALLS, AI_WINDOW_MS, "Too many AI calls. Try again in a few minutes.");
  const tokens = Math.min(AI_OUTPUT_TOKENS, Math.max(1, Math.round(Number(maxTokens) || AI_OUTPUT_TOKENS)));
  const started = clock();
  let text = "";
  let ok = false;
  let answered;
  try {
    const reply = await aiComplete({ profileId: account, system: input.system, prompt: input.prompt, json: json === true, maxTokens: tokens, ...(searching ? { web: true } : {}), ...(engines.length ? { engines } : {}), signal: AbortSignal.timeout(searching ? AI_WEB_TIMEOUT_MS : AI_TIMEOUT_MS) });
    text = String(reply?.text ?? reply ?? "");
    // Which engine did the work: another one than the choice when that one had no quota.
    if (engine && reply?.engine) answered = { engine: reply.engine };
    if (json === true) {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      let data;
      try { data = JSON.parse(text.slice(start, end + 1)); } catch { throw fail("Unreadable AI response (JSON expected).", 502, "ai-invalid"); }
      if (start < 0 || !data || typeof data !== "object" || Array.isArray(data)) throw fail("Unreadable AI response (JSON expected).", 502, "ai-invalid");
      ok = true;
      return { json: data, ...answered };
    }
    ok = true;
    return { text, ...answered };
  } catch (error) {
    if (error?.statusCode) throw error;
    throw fail(error?.name === "TimeoutError" ? "AI took too long to respond." : "AI is currently unreachable.", 502, "ai-failed");
  } finally {
    await audit({ action: "plugin.ai.complete", pluginId, profileId: account, background: !profileId, ...(searching ? { web: true } : {}), ...(engine ? { asked: engine, ...answered } : {}), inputChars: size, outputChars: text.length, ms: clock() - started, ok }).catch(() => {});
  }
}

// A notification may open a page of the plugin itself, and one item in it. The address is built here, never by the plugin.
function notificationAddress(pluginId, views, { view, item }) {
  if (view === undefined || view === null) return {};
  if (!views.includes(view)) throw fail("Unknown view.", 400);
  return { url: `/?${new URLSearchParams({ view: `plugin:${pluginId}/${view}`, ...(item ? { item: String(item).slice(0, 200) } : {}) })}` };
}

export async function runNoyauCall({ pluginId, pluginName, views = [], profileId, interactive = false, granted, notify, noyauApi }, { name, args = {} }) {
  if (name === "notify") {
    if (!granted.includes("notifications")) throw fail("notifications permission not granted.", 403, "permission-denied");
    if (!profileId) return { sent: false };
    const entry = {
      kind: "plugin", title: String(args.title || pluginName).slice(0, 200), body: String(args.body || "").slice(0, 1000), ...notificationAddress(pluginId, views, args),
      // Same tag, same event: it enters the feed once.
      ...(args.tag ? { tag: `plugin:${pluginId}:${String(args.tag).slice(0, 120)}` } : {}),
    };
    return { sent: (await notify(profileId, entry)) !== null };
  }
  const call = NOYAU_CALLS[name];
  if (!call) throw fail(`Unknown ctx.noyau.${name}.`);
  if (!granted.includes(call.permission)) throw fail(`${call.permission} permission not granted.`, 403, "permission-denied");
  if (call.interactiveOnly && !interactive) throw fail("Only a person acting in the interface can change or send comments.", 403, "interactive-only");
  if (!noyauApi) throw fail("Noyau API unavailable.", 503);
  const [method, apiPath, body] = call.request(args || {}, { pluginId });
  const data = await noyauApi({ pluginId, profileId, name: pluginName })(method, apiPath, body);
  return call.map ? call.map(data) : data;
}
