// SPDX-License-Identifier: AGPL-3.0-only
import { isPostHost } from "../../../../packages/shared/comment-networks.js";
import { DEVICE_FILE_LIMITS, DEVICE_FILE_MAX_BYTES, DOWNLOAD_IMAGE_MAX_BYTES, IMAGE_FILE_TYPES, NETWORK_PREFIX, TEXT_FILE_TYPES } from "../../../../packages/shared/plugin-manifest.js";

// Checks behind the postMessage bridge of plugin frame pages (plugin-views.jsx). Kept free of React so tests can load it.
import { trEnglish as plain } from "../i18n.js";
import { COMPUTER_SETUP_URL } from "../screen-control/setup-url.js";

// noyau:connect: the declared connection whose key an agent can create, and the project it is for. Null when there is none.
export function connectTarget(plugin, data, tr = plain) {
  const op = data?.op === "start" ? "start" : data?.op === "status" ? "status" : null;
  const project = String(data?.project || "");
  if (!op || !/^[\w-]{1,120}$/.test(project)) throw new Error(tr("plugins.invalidAction"));
  const connection = (plugin?.connections || []).find((item) => item.id === data.service && item.create);
  return connection ? { op, project, connection: connection.id, service: connection.create, title: connection.title } : null;
}

// What a page learns of a key: whether Noyau can create it, where that stands, and whether the project's vault already has it
// (stored; locked: the vault has to be opened before it can be used). Never the key, the entry's name, nor which agent.
export async function connectBridge(plugin, data, api, open, tr = plain) {
  const target = connectTarget(plugin, data, tr);
  if (!target) return { available: false, setup: null };
  // Another project of the account or one this account does not own answers like a service that cannot be created.
  const read = () => api(`/api/projects/${encodeURIComponent(target.project)}/access-setups`);
  const reply = await read().catch((error) => { if ([403, 404].includes(error.status)) return null; throw error; });
  if (!reply?.services.some((item) => item.id === target.service)) return { available: false, setup: null };
  const shown = (setup, state = reply) => {
    const isStored = Boolean(state.services.find((item) => item.id === target.service)?.isStored);
    return { available: true, setup: setup ? { status: setup.status, error: setup.error || null } : null, stored: isStored, ...(isStored && state.vaultLocked ? { locked: true } : {}) };
  };
  // A plugin that got the key earlier stays connected, whatever happens to a later hand-over to another one.
  const mine = (setup) => {
    const origin = setup?.origins.find((item) => item.plugin === plugin.id);
    if (!origin) return null;
    return origin.served ? { status: "connected" } : setup;
  };
  if (target.op === "status") return shown(mine(reply.setups.find((item) => item.service === target.service)));
  const listed = await api("/api/projects");
  const project = (Array.isArray(listed) ? listed : listed?.projects || []).find((item) => item.id === target.project);
  if (!project) return { available: false, setup: null };
  const setup = mine(await open({ ...target, project }));
  // Read again: the window may have saved the key, or opened the vault.
  return shown(setup, await read().catch(() => reply));
}

const COMMENT_CHANGES = { isOn: "boolean", ownAnswersOn: "boolean", mode: "string", ownMode: "string", dailyMax: "number", ownDailyMax: "number", account: "string" };
const PROJECT_ID = /^[\w-]{1,120}$/;

const COMMENT_OPS = ["settings", "connect", "start", "account", "round", "open"];
const WHOLE_PROJECT_OPS = ["start", "round", "open"];
const COMMENT_PLACES = ["conversation", "schedule", "chrome", "computer"];
// noyau:comments: a page asks for something only a person may give (a consent, a key, a start), or for a place of Noyau. It never says what the window shows.
export function commentsRequest(plugin, data, tr = plain) {
  if (!granted(plugin, "projects:comments")) throw new Error(tr("plugins.permissionNotGranted", "projects:comments"));
  const op = COMMENT_OPS.includes(data?.op) ? data.op : null;
  const project = String(data?.project || "");
  const network = String(data?.network || "");
  if (!op || !PROJECT_ID.test(project) || (!WHOLE_PROJECT_OPS.includes(op) && !/^[a-z]{1,20}$/.test(network)) || (op === "open" && !COMMENT_PLACES.includes(data.target))) throw new Error(tr("plugins.invalidAction"));
  const asked = data.change && typeof data.change === "object" ? data.change : {};
  // Named fields only: a consent sent by the page is dropped here, and refused again by the server.
  const change = op === "settings" ? Object.fromEntries(Object.entries(COMMENT_CHANGES).filter(([key, type]) => typeof asked[key] === type).map(([key]) => [key, asked[key]])) : {};
  if (op === "account" && typeof asked.account === "string") change.account = asked.account;
  return { op, project, network: WHOLE_PROJECT_OPS.includes(op) ? null : network, change, ...(op === "open" ? { target: data.target } : {}) };
}

// Reads the project, the network and its accounts from the server, then opens Noyau's own window. The page only learns whether it was confirmed.
export async function commentsBridge(plugin, data, api, open, tr = plain, goTo = () => {}) {
  const ask = commentsRequest(plugin, data, tr);
  const base = `/api/projects/${encodeURIComponent(ask.project)}/comments`;
  const [view, listed, found] = await Promise.all([api(base), api("/api/projects"), ["settings", "account"].includes(ask.op) ? api(`${base}/accounts`).catch(() => null) : null]);
  const project = (Array.isArray(listed) ? listed : listed?.projects || []).find((item) => item.id === ask.project);
  if (!project || view?.canChange !== true) throw Object.assign(new Error(tr("plugins.commentsOwnerOnly")), { status: 403 });
  const shown = { op: ask.op, project: { id: project.id, name: project.name } };
  if (ask.op === "start") {
    if (view.runStatus !== "none") throw new Error(tr("plugins.commentsAlreadyStarted"));
    return { confirmed: (await open(shown)) === true };
  }
  if (ask.op === "open") {
    const sessionId = view.round?.open?.sessionId;
    if (ask.target === "conversation" && !sessionId) throw new Error(tr("plugins.commentsNoRound"));
    goTo({ conversation: `/?session=${encodeURIComponent(sessionId || "")}`, schedule: "/?view=settings&section=automations", chrome: "/?view=settings&section=chrome", computer: COMPUTER_SETUP_URL }[ask.target]);
    return { confirmed: true };
  }
  if (ask.op === "round") {
    if (!view.round?.canStart) throw new Error(view.round?.message || tr("plugins.invalidAction"));
    return { confirmed: (await open({ ...shown, round: view.round })) === true };
  }
  const network = view.networks.find((item) => item.id === ask.network);
  const sender = view.senders?.[ask.network] || null;
  const { mode, ownMode } = ask.change;
  if (!network || (mode !== undefined && !network.modes.includes(mode)) || (ownMode !== undefined && !network.ownModes.includes(ownMode))) throw new Error(tr("plugins.invalidAction"));
  if (ask.op === "connect" && (!sender || sender.connected)) throw new Error(tr("plugins.invalidAction"));
  return { confirmed: (await open({ ...shown, network, sender, chromeWay: view.chromeWay, computerMissing: view.computerMissing, candidates: found?.accounts?.[network.id] || [], change: ask.change })) === true };
}

// How long a click counts as a person's action for the browser.
const GESTURE_MS = 5_000;
// One window at a time, each after a person's action. The click that closes a window would count as one for the page:
// a request made right after waits until that click is over, and only a new one opens the next window.
export function dialogGate({ gesture, now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  let isBusy = false;
  let quietUntil = 0;
  return async (work, tr = plain) => {
    if (isBusy) throw new Error(tr("plugins.windowAlreadyOpen"));
    const needGesture = () => { if (!gesture()) throw new Error(tr("plugins.openingRefusedUserGestureExpected")); };
    needGesture();
    isBusy = true;
    let wasShown = false;
    try {
      if (quietUntil > now()) { await wait(quietUntil - now()); needGesture(); }
      return await work((show) => { wasShown = true; return show(); });
    } finally {
      isBusy = false;
      if (wasShown) quietUntil = now() + GESTURE_MS;
    }
  };
}

// Core views a frame page may open (noyau:navigate); a plugin may also open its own views.
export const NAVIGABLE = ["dashboard", "projects", "todos", "notes", "settings", "playbooks"];

export const CORE_CALLS = {
  "todos.list": "todos:read",
  "todos.create": "todos:write",
  "todos.update": "todos:write",
  "projects.list": "projects:read",
  "projects.videoStill": "projects:files",
};

const TODO_FIELDS = ["text", "status", "dueDate", "completed", "priority", "folderId", "projectId", "assignee"];
const pick = (input, keys) => Object.fromEntries(keys.filter((key) => input?.[key] !== undefined).map((key) => [key, input[key]]));
const granted = (plugin, permission) => (plugin?.permissions || []).includes(permission);

// noyau:core : core data read and written on the plugin's behalf, checked against granted permissions; goes through
// api(), so the device copy answers while offline and writes are queued.
// logoOf(logoUrl) turns a project logo into a small data URL, the only images a frame page can show.
// stillOf(projectId, name) draws one image of a video of the project's shared files: only the browser decodes videos.
export async function coreBridge(plugin, data, api, tr = plain, { logoOf = null, stillOf = null } = {}) {
  const op = String(data?.op || "");
  const permission = CORE_CALLS[op];
  if (!permission) throw new Error(tr("plugins.unknownNoyauCall"));
  if (!granted(plugin, permission)) throw new Error(tr("plugins.permissionNotGranted", permission));
  const args = data.args && typeof data.args === "object" ? data.args : {};
  if (op === "todos.list") {
    const view = await api("/api/todos");
    return { todos: view?.todos || [], folders: view?.folders || [], offline: Boolean(view?.offline) };
  }
  if (op === "todos.create") {
    const reply = await api("/api/todos", { method: "POST", body: JSON.stringify(pick(args, TODO_FIELDS)) });
    return { todo: reply?.todo || null, queued: Boolean(reply?.offlineQueued) };
  }
  if (op === "todos.update") {
    const id = String(args.id || "");
    if (!id) throw new Error(tr("plugins.missingIdentifier"));
    const reply = await api(`/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(pick(args, TODO_FIELDS.filter((key) => key !== "folderId" && key !== "projectId"))) });
    return { todo: reply?.todo || null, queued: Boolean(reply?.offlineQueued) };
  }
  if (op === "projects.videoStill") {
    const [projectId, name] = [String(args.projectId || ""), String(args.name || "")];
    if (!projectId || !name) throw new Error(tr("plugins.missingIdentifier"));
    return { still: stillOf ? await Promise.resolve(stillOf(projectId, name)).catch(() => null) : null };
  }
  const reply = await api("/api/projects");
  const projects = Array.isArray(reply) ? reply : reply?.projects || [];
  const logos = await Promise.all(projects.map(({ logoUrl }) => (logoOf && logoUrl ? Promise.resolve(logoOf(logoUrl)).catch(() => null) : null)));
  return { projects: projects.map(({ id, name, color, icon }, index) => ({ id, name, color: color || null, icon: icon || null, logo: logos[index] || null })) };
}

// noyau:request : the plugin's own routes only (/api/plugins/<id>/routes/…), on behalf of the signed-in account.
export function pluginRequestPath(pluginId, data, tr = plain) {
  const path = String(data?.path || "/");
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.split(/[/?#]/).some((part) => part === ".." || /%2e%2e|%2f/i.test(part)) || path.length > 500) throw new Error(tr("plugins.invalidPath"));
  const method = String(data?.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error(tr("plugins.invalidMethod"));
  return { path: `/api/plugins/${encodeURIComponent(pluginId)}/routes${path}`, method };
}

// The body of a page's request. Without data there is none: the server refuses the JSON text "null".
export function pluginRequestBody(method, data) {
  return method === "GET" || data?.body == null ? {} : { body: JSON.stringify(data.body) };
}

// noyau:upload : a photo or a video the user picked in the page. The server reads the real type in its bytes.
export function uploadFile(plugin, data, tr = plain) {
  if (!granted(plugin, "files:device")) throw new Error(tr("plugins.permissionNotGranted", "files:device"));
  const file = data?.file;
  if (!(file instanceof Blob) || !file.size) throw new Error(tr("plugins.chooseFile"));
  const limit = file.type.startsWith("image/") ? DEVICE_FILE_LIMITS.image : DEVICE_FILE_MAX_BYTES;
  if (file.size > limit) throw new Error(tr("plugins.fileTooLarge", limit / 1_000_000));
  return { path: `/api/plugins/${encodeURIComponent(plugin.id)}/files?name=${encodeURIComponent(String(file.name || "").slice(0, 200))}`, file };
}

export function downloadName(value, fallback) {
  const name = String(value || "").replace(/[^A-Za-z0-9._ -]/g, "").replace(/^[.\s]+/, "").trim().slice(0, 80);
  return name || `${fallback}.txt`;
}

export function navigationTarget(pluginId, data, tr = plain) {
  const view = String(data?.view || "");
  const own = /^plugin:([a-z0-9-]+)\/[a-z0-9-]+$/.exec(view)?.[1] === pluginId;
  if (!NAVIGABLE.includes(view) && !own) throw new Error(tr("plugins.unknownScreen"));
  return view;
}

// Optional playbook target for noyau:navigate({ view: "playbooks", playbook, project }).
export function playbookNavigation(data) {
  if (data?.view !== "playbooks") return null;
  const id = String(data?.playbook || "");
  if (!/^[a-z0-9-]{1,64}$/.test(id)) return null;
  const project = String(data?.project || "");
  return { id, projectId: /^[\w-]{1,120}$/.test(project) ? project : null, preferRun: true };
}

// Optional project target for noyau:navigate({ view: "projects", project, tab: "browser" }): the address of that project's browser.
export function projectTabNavigation(data) {
  if (data?.view !== "projects" || data.tab !== "browser" || !PROJECT_ID.test(String(data.project || ""))) return null;
  return `/?view=projects&project=${data.project}&tab=browser`;
}

// noyau:share : any plugin granted « sharing » may open the core share dialog; it only gets back the setting chosen.
export function shareRequest(plugin, data, tr = plain) {
  if (!granted(plugin, "sharing")) throw new Error(tr("plugins.permissionNotGranted", "sharing"));
  const sharing = data?.sharing && typeof data.sharing === "object" && !Array.isArray(data.sharing) ? data.sharing : { mode: "private" };
  return { title: String(data?.title || plugin.name || plugin.id).slice(0, 120), kindLabel: String(data?.kindLabel || plugin.name || plugin.id).slice(0, 60), sharing };
}

// noyau:open : an https page on one of the plugin's network hosts, checked after URL normalisation (punycode, no
// credentials). A plugin granted network:* only gets there once the user confirmed the domain shown. One granted
// « projects:comments » also opens the sites of the posts it comments on.
export function openTarget(plugin, data, tr = plain) {
  let url;
  try { url = new URL(String(data?.url || "")); } catch { throw new Error(tr("plugins.invalidAddress")); }
  if (url.protocol !== "https:") throw new Error(tr("plugins.onlyHttpsAllowed"));
  if (url.username || url.password) throw new Error(tr("plugins.credentialsAddressRefused"));
  const host = url.hostname.toLowerCase();
  if (!host || host.length > 253) throw new Error(tr("plugins.invalidAddress"));
  const hosts = (plugin?.permissions || []).filter((permission) => permission.startsWith(NETWORK_PREFIX)).map((permission) => permission.slice(NETWORK_PREFIX.length));
  const named = hosts.some((pattern) => pattern === host || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1)))) || (granted(plugin, "projects:comments") && isPostHost(host));
  if (!named && !hosts.includes("*")) throw new Error(tr("plugins.linkRefusedNotPluginsPermissions", host));
  return { url: url.href, host, confirm: !named };
}

export const SHARE_TEXT_MAX = 10_000;
// noyau:shareText : plain text handed to the system share sheet (or copied), right after a gesture in the frame.
export function shareTextRequest(plugin, data, tr = plain) {
  const text = typeof data?.text === "string" ? data.text : "";
  if (!text.trim()) throw new Error(tr("plugins.emptyText"));
  if (text.length > SHARE_TEXT_MAX) throw new Error(tr("plugins.textTooLongCharactersMost", SHARE_TEXT_MAX));
  return { title: String(data?.title || plugin?.name || plugin?.id || "").slice(0, 120), text };
}

export const DOWNLOAD_CONTENT_MAX = 1024 * 1024;
const IMAGE_EXTENSIONS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "image/svg+xml": ".svg" };
const IMAGE_DATA_URL = /^data:([a-z+/.-]+);base64,([A-Za-z0-9+/]*={0,2})$/;

// An image as a base64 data URL, of one of IMAGE_FILE_TYPES and 8 MB at most once decoded.
function imageContent(content, filename, pluginId, tr) {
  const [, type = "", base64 = ""] = IMAGE_DATA_URL.exec(content) || [];
  if (!IMAGE_FILE_TYPES.includes(type)) throw new Error(tr("plugins.fileTypeRefused", type || "data:"));
  if (Math.floor((base64.length * 3) / 4) > DOWNLOAD_IMAGE_MAX_BYTES + 2) throw new Error(tr("plugins.imageTooLarge8Mb"));
  let bytes;
  try { bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)); } catch { throw new Error(tr("plugins.invalidContent")); }
  if (!bytes.length || bytes.length > DOWNLOAD_IMAGE_MAX_BYTES) throw new Error(bytes.length ? tr("plugins.imageTooLarge8Mb") : tr("plugins.invalidContent"));
  // The extension follows the type: an image is never saved as a page or a script.
  const stem = downloadName(filename, pluginId).replace(/\.[^.]*$/, "") || pluginId;
  return { blob: new Blob([bytes], { type }), filename: `${stem}${IMAGE_EXTENSIONS[type]}` };
}

// noyau:download with content: a text file built by the page itself (calendar, list), 1 MB at most, or an image as a data URL.
export function downloadContent(pluginId, data, tr = plain) {
  if (typeof data?.content !== "string") throw new Error(tr("plugins.invalidContent"));
  if (data.content.startsWith("data:")) return imageContent(data.content, data.filename, pluginId, tr);
  const type = String(data.mimeType || "text/plain").split(";")[0].trim().toLowerCase();
  if (!TEXT_FILE_TYPES.includes(type)) throw new Error(tr("plugins.fileTypeRefused", type));
  if (new TextEncoder().encode(data.content).length > DOWNLOAD_CONTENT_MAX) throw new Error(tr("plugins.fileTooLarge1Mb"));
  return { blob: new Blob([data.content], { type: `${type};charset=utf-8` }), filename: downloadName(data.filename, pluginId) };
}

export const REMINDERS_MAX = 64;
const REMINDER_HORIZON_MS = 365 * 24 * 3600 * 1000;
// noyau:reminders : the whole set of local reminders of one plugin on this device (the app only), replaced at each call.
// Keys are the plugin's own; the device namespaces them by plugin, so a plugin never reaches another one's reminders.
export function reminderSet(plugin, data, now = Date.now(), tr = plain) {
  if (!granted(plugin, "notifications")) throw new Error(tr("plugins.permissionNotGranted", "notifications"));
  const list = data?.reminders;
  if (!Array.isArray(list)) throw new Error(tr("plugins.listRemindersExpected"));
  if (list.length > REMINDERS_MAX) throw new Error(tr("plugins.remindersMost", REMINDERS_MAX));
  const views = new Set((plugin?.views || []).map((view) => view.id));
  const seen = new Set();
  return list.map((item) => {
    const key = String(item?.id ?? "");
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$/.test(key) || seen.has(key)) throw new Error(tr("plugins.invalidReminderId", key.slice(0, 60)));
    seen.add(key);
    const title = String(item.title ?? "").trim();
    const body = String(item.body ?? "").trim();
    if (!title || title.length > 80) throw new Error(tr("plugins.reminderTitleRequired80Characters"));
    if (body.length > 240) throw new Error(tr("plugins.reminderText240CharactersMost"));
    const at = new Date(item.at);
    if (Number.isNaN(at.getTime()) || at.getTime() <= now || at.getTime() - now > REMINDER_HORIZON_MS) throw new Error(tr("plugins.invalidReminderDateMustFuture"));
    const view = item.view === undefined ? null : String(item.view);
    if (view !== null && !views.has(view)) throw new Error(tr("plugins.unknownScreen"));
    return { key, title, body, at: at.toISOString(), view };
  });
}

// Notification permission behind noyau:reminders: "granted", "denied" or "prompt" (never asked). A refusal is final
// for the page: it is reported, never asked again; the first ask happens only when the page call allows it.
export async function reminderPermission({ check, request, ask = true }) {
  const known = (await check())?.display;
  if (known === "granted" || known === "denied") return known;
  if (!ask) return "prompt";
  const answer = (await request())?.display;
  return answer === "granted" || answer === "denied" ? answer : "prompt";
}

export const SHARE_MEMBERS_MAX = 50;
// Accounts reached by a sharing setting, for a page that asked noyau:share with members: true. Only what the page may
// show: display name and avatar link (turned into a Blob by the caller). Never an e-mail or an account id.
export function shareMembers(sharing, profiles = [], ownerId = null) {
  const others = profiles.filter((profile) => profile?.id && profile.id !== ownerId && !profile.disabled);
  let chosen = [];
  if (sharing?.mode === "users") { const ids = new Set((sharing.users || []).map((user) => user?.id)); chosen = others.filter((profile) => ids.has(profile.id)); }
  else if (sharing?.mode === "everyone") { const excluded = new Set(sharing.excluded || []); chosen = others.filter((profile) => !excluded.has(profile.id)); }
  return chosen.slice(0, SHARE_MEMBERS_MAX).map((profile) => ({ name: String(profile.name || "").slice(0, 80), avatarUrl: typeof profile.avatarUrl === "string" && profile.avatarUrl.startsWith("/") ? profile.avatarUrl : null }));
}
