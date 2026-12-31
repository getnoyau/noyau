// SPDX-License-Identifier: AGPL-3.0-only
// Gmail, Calendar and Drive REST calls behind the agent tools. Each tool returns compact JSON for a model to read.
import { httpError as fail } from "../http-error.js";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR = "https://www.googleapis.com/calendar/v3";
const DRIVE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const TEXT_LIMIT = 100_000;
const MAIL_LIMIT = 20_000;
const UPLOAD_LIMIT = 10 * 1024 * 1024;
const DOWNLOAD_LIMIT = 2 * 1024 * 1024;
const DAY_MS = 86_400_000;
// Google formats an export can produce as text; anything else is described, not downloaded.
const EXPORTS = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
};
const TEXT_TYPES = /^(?:text\/|application\/(?:json|xml|csv|javascript|x-yaml|yaml|x-sh|sql))/;

const clip = (text, limit) => {
  const value = String(text ?? "");
  return value.length > limit ? { text: value.slice(0, limit), truncated: true } : { text: value, truncated: false };
};
const required = (args, key) => {
  const value = typeof args?.[key] === "string" ? args[key].trim() : "";
  if (!value) throw fail(`${key} is required.`);
  return value;
};
const limit = (value, fallback, max) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
// Header values never carry a line break: no header injection through a subject or an address.
const headerValue = (value) => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
const encodeWord = (value) => (/^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`);
const addresses = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map(headerValue).filter(Boolean).join(", ");

export async function googleRequest(fetchFn, token, url, { method = "GET", query = null, json, body, headers = {}, raw = false } = {}) {
  const target = new URL(url);
  for (const [key, value] of Object.entries(query || {})) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined && item !== null && item !== "") target.searchParams.append(key, String(item));
  }
  const response = await fetchFn(target.href, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(json !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const reason = payload?.error?.message || payload?.error_description || `HTTP ${response.status}`;
    const status = response.status === 401 || response.status === 403 ? 403 : response.status === 404 ? 404 : 502;
    throw fail(`Google: ${reason}`, status);
  }
  if (raw) return response;
  if (response.status === 204) return {};
  return response.json();
}

function header(headers, name) {
  return headers?.find((item) => item.name?.toLowerCase() === name.toLowerCase())?.value || "";
}

function decodePart(data) {
  return data ? Buffer.from(String(data), "base64url").toString("utf8") : "";
}

const stripHtml = (html) => String(html).replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();

// Walks a Gmail payload: the plain-text body when there is one, else the HTML one as text; attachment names on the side.
export function messageText(payload) {
  const plain = [];
  const html = [];
  const attachments = [];
  const walk = (part) => {
    if (!part) return;
    if (part.filename) attachments.push({ name: part.filename, mimeType: part.mimeType, size: part.body?.size || 0 });
    else if (part.mimeType === "text/plain") plain.push(decodePart(part.body?.data));
    else if (part.mimeType === "text/html") html.push(decodePart(part.body?.data));
    for (const child of part.parts || []) walk(child);
  };
  walk(payload);
  return { text: plain.join("\n").trim() || stripHtml(html.join("\n")), attachments };
}

export function buildMime({ to, cc, subject, body, inReplyTo }) {
  const lines = [
    `To: ${addresses(to)}`,
    ...(addresses(cc) ? [`Cc: ${addresses(cc)}`] : []),
    `Subject: ${encodeWord(headerValue(subject))}`,
    ...(inReplyTo ? [`In-Reply-To: ${headerValue(inReplyTo)}`, `References: ${headerValue(inReplyTo)}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(String(body ?? ""), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

async function replyHeaders(call, threadId) {
  if (!threadId) return {};
  const thread = await call(`${GMAIL}/threads/${encodeURIComponent(threadId)}`, { query: { format: "metadata", metadataHeaders: "Message-ID" } });
  const last = thread.messages?.at(-1);
  return { inReplyTo: header(last?.payload?.headers, "Message-ID") };
}

async function composed(call, args) {
  const to = addresses(args.to);
  if (!to) throw fail("to is required.");
  const threadId = typeof args.threadId === "string" ? args.threadId.trim() : "";
  const raw = buildMime({ to, cc: args.cc, subject: args.subject || "", body: args.body || "", ...(await replyHeaders(call, threadId)) });
  return { raw, ...(threadId ? { threadId } : {}) };
}

function eventTime(value, key) {
  const text = String(value || "").trim();
  if (!text) throw fail(`${key} is required.`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text };
  if (Number.isNaN(Date.parse(text))) throw fail(`${key} must be an ISO date (YYYY-MM-DD) or date-time.`);
  return { dateTime: text };
}

function eventBody(args, { partial = false } = {}) {
  const body = {};
  if (args.summary !== undefined || !partial) body.summary = headerValue(args.summary || (partial ? "" : required(args, "summary")));
  if (args.start !== undefined || !partial) body.start = eventTime(args.start, "start");
  if (args.end !== undefined || !partial) body.end = eventTime(args.end, "end");
  if (args.timeZone && body.start?.dateTime) body.start.timeZone = String(args.timeZone);
  if (args.timeZone && body.end?.dateTime) body.end.timeZone = String(args.timeZone);
  if (args.description !== undefined) body.description = String(args.description).slice(0, 8000);
  if (args.location !== undefined) body.location = headerValue(args.location);
  if (args.attendees !== undefined) body.attendees = addresses(args.attendees).split(", ").filter(Boolean).map((email) => ({ email }));
  return body;
}

const compactEvent = (event) => ({
  id: event.id, summary: event.summary || "", start: event.start?.dateTime || event.start?.date || null, end: event.end?.dateTime || event.end?.date || null,
  location: event.location || null, attendees: (event.attendees || []).map((item) => item.email), status: event.status, link: event.htmlLink || null,
});

const compactFile = (file) => ({ id: file.id, name: file.name, mimeType: file.mimeType, modifiedTime: file.modifiedTime || null, size: file.size ? Number(file.size) : null, link: file.webViewLink || null });
const driveQuote = (text) => String(text).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// For Noyau's own reading of a sign-in code (sign-in-codes.js), never handed to an agent.
export async function gmailMessageIds(call, query, max) {
  const list = await call(`${GMAIL}/messages`, { query: { q: query, maxResults: max } });
  return (list.messages || []).map((item) => item.id);
}
export async function gmailMessage(call, id) {
  const message = await call(`${GMAIL}/messages/${encodeURIComponent(id)}`, { query: { format: "full" } });
  const headers = message.payload?.headers || [];
  return { headers, atMs: Number(message.internalDate) || 0, from: header(headers, "From"), to: header(headers, "To"), subject: header(headers, "Subject"), body: messageText(message.payload).text.slice(0, MAIL_LIMIT) };
}

export const GOOGLE_HANDLERS = {
  async gmail_search(call, args) {
    const list = await call(`${GMAIL}/messages`, { query: { q: String(args.query || ""), maxResults: limit(args.max, 10, 50) } });
    const messages = await Promise.all((list.messages || []).map((item) => call(`${GMAIL}/messages/${encodeURIComponent(item.id)}`, {
      query: { format: "metadata", metadataHeaders: ["From", "Subject", "Date"] },
    }).then((message) => ({
      id: message.id, threadId: message.threadId, snippet: message.snippet || "",
      from: header(message.payload?.headers, "From"), subject: header(message.payload?.headers, "Subject"), date: header(message.payload?.headers, "Date"),
      unread: (message.labelIds || []).includes("UNREAD"),
    }))));
    return { total: list.resultSizeEstimate ?? messages.length, messages };
  },
  async gmail_read(call, args) {
    const message = await call(`${GMAIL}/messages/${encodeURIComponent(required(args, "id"))}`, { query: { format: "full" } });
    const headers = message.payload?.headers;
    const { text, attachments } = messageText(message.payload);
    const body = clip(text, MAIL_LIMIT);
    return {
      id: message.id, threadId: message.threadId, from: header(headers, "From"), to: header(headers, "To"), cc: header(headers, "Cc"),
      subject: header(headers, "Subject"), date: header(headers, "Date"), body: body.text, truncated: body.truncated, attachments,
    };
  },
  async gmail_draft(call, args) {
    const draft = await call(`${GMAIL}/drafts`, { method: "POST", json: { message: await composed(call, args) } });
    return { draftId: draft.id, messageId: draft.message?.id, threadId: draft.message?.threadId };
  },
  async gmail_send(call, args) {
    const draftId = typeof args.draftId === "string" ? args.draftId.trim() : "";
    const sent = draftId
      ? await call(`${GMAIL}/drafts/send`, { method: "POST", json: { id: draftId } })
      : await call(`${GMAIL}/messages/send`, { method: "POST", json: await composed(call, args) });
    return { sent: true, messageId: sent.id, threadId: sent.threadId };
  },
  async calendar_list(call, args, { now }) {
    const from = args.from ? new Date(args.from) : new Date(now());
    const to = args.to ? new Date(args.to) : new Date(from.getTime() + 7 * DAY_MS);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw fail("from and to must be ISO dates.");
    const calendarId = encodeURIComponent(String(args.calendarId || "primary"));
    const list = await call(`${CALENDAR}/calendars/${calendarId}/events`, {
      query: { timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", q: args.query, maxResults: limit(args.max, 25, 100) },
    });
    return { calendar: list.summary || args.calendarId || "primary", timeZone: list.timeZone || null, events: (list.items || []).map(compactEvent) };
  },
  async calendar_create(call, args) {
    const calendarId = encodeURIComponent(String(args.calendarId || "primary"));
    const event = await call(`${CALENDAR}/calendars/${calendarId}/events`, { method: "POST", query: { sendUpdates: args.notify ? "all" : "none" }, json: eventBody(args) });
    return { created: compactEvent(event) };
  },
  async calendar_update(call, args) {
    const calendarId = encodeURIComponent(String(args.calendarId || "primary"));
    const patch = eventBody(args, { partial: true });
    if (!Object.keys(patch).length) throw fail("Nothing to update.");
    const event = await call(`${CALENDAR}/calendars/${calendarId}/events/${encodeURIComponent(required(args, "eventId"))}`, { method: "PATCH", query: { sendUpdates: args.notify ? "all" : "none" }, json: patch });
    return { updated: compactEvent(event) };
  },
  async drive_search(call, args) {
    const terms = [`trashed = false`];
    const text = String(args.query || "").trim();
    if (text) terms.push(`(name contains '${driveQuote(text)}' or fullText contains '${driveQuote(text)}')`);
    if (args.mimeType) terms.push(`mimeType = '${driveQuote(args.mimeType)}'`);
    const list = await call(`${DRIVE}/files`, {
      query: { q: terms.join(" and "), pageSize: limit(args.max, 20, 100), fields: "files(id,name,mimeType,modifiedTime,size,webViewLink)", orderBy: text ? undefined : "modifiedTime desc", supportsAllDrives: "true", includeItemsFromAllDrives: "true" },
    });
    return { files: (list.files || []).map(compactFile) };
  },
  async drive_read(call, args) {
    const id = encodeURIComponent(required(args, "id"));
    const file = await call(`${DRIVE}/files/${id}`, { query: { fields: "id,name,mimeType,modifiedTime,size,webViewLink", supportsAllDrives: "true" } });
    const exportType = EXPORTS[file.mimeType];
    let text;
    if (exportType) text = await (await call(`${DRIVE}/files/${id}/export`, { query: { mimeType: exportType }, raw: true })).text();
    else if (TEXT_TYPES.test(file.mimeType || "") && Number(file.size || 0) <= DOWNLOAD_LIMIT) text = await (await call(`${DRIVE}/files/${id}`, { query: { alt: "media", supportsAllDrives: "true" }, raw: true })).text();
    else return { ...compactFile(file), content: null, note: "This file type cannot be read as text. Open the link instead." };
    const content = clip(text, TEXT_LIMIT);
    return { ...compactFile(file), format: exportType || file.mimeType, content: content.text, truncated: content.truncated };
  },
  async drive_upload(call, args) {
    const name = headerValue(required(args, "name")).slice(0, 255);
    const data = args.contentBase64 ? Buffer.from(String(args.contentBase64), "base64") : Buffer.from(String(args.content ?? ""), "utf8");
    if (data.length > UPLOAD_LIMIT) throw fail("Files above 10 MB are not uploaded by agents.");
    const mimeType = headerValue(args.mimeType || "text/plain");
    const boundary = `noyau${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const metadata = { name, mimeType, ...(args.folderId ? { parents: [String(args.folderId)] } : {}) };
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, "utf8"),
      data,
      Buffer.from(`\r\n--${boundary}--`, "utf8"),
    ]);
    const file = await call(DRIVE_UPLOAD, { method: "POST", query: { uploadType: "multipart", fields: "id,name,mimeType,modifiedTime,size,webViewLink", supportsAllDrives: "true" }, body, headers: { "content-type": `multipart/related; boundary=${boundary}` } });
    return { uploaded: compactFile(file) };
  },
};

const PREVIEW_TEXT_LIMIT = 20_000;

// A draft is sent as it stands in Gmail: its own recipients and text are what the member approves.
async function draftPreview(call, draftId) {
  const draft = await call(`${GMAIL}/drafts/${encodeURIComponent(draftId)}`, { query: { format: "full" } });
  const headers = draft.message?.payload?.headers;
  const { text, attachments } = messageText(draft.message?.payload);
  return {
    to: header(headers, "To"), cc: header(headers, "Cc") || undefined, bcc: header(headers, "Bcc") || undefined, subject: header(headers, "Subject"), body: text,
    attachments: attachments.map((item) => item.name).join(", ") || undefined, draftId,
  };
}

// What the member sees before approving: everything that will be sent, and a visible mark where a text was too long to show.
export async function approvalPreview(call, name, args = {}) {
  const text = (value, max = 600) => {
    const whole = String(value ?? "");
    return whole.length > max ? `${whole.slice(0, max)}\n… (+${whole.length - max} characters not shown)` : whole;
  };
  switch (name) {
    case "gmail_send": {
      const draftId = typeof args.draftId === "string" ? args.draftId.trim() : "";
      const mail = draftId ? await draftPreview(call, draftId) : { to: addresses(args.to), cc: addresses(args.cc) || undefined, subject: headerValue(args.subject), body: args.body };
      return { ...mail, subject: text(mail.subject, 1000), body: text(mail.body, PREVIEW_TEXT_LIMIT) };
    }
    case "calendar_create":
    case "calendar_update": {
      const shown = (key, max) => (args[key] !== undefined && args[key] !== null ? text(args[key], max) : undefined);
      return {
        eventId: args.eventId ? shown("eventId", 1100) : undefined, calendarId: args.calendarId ? shown("calendarId", 300) : undefined, summary: shown("summary", 1000), start: shown("start", 40), end: shown("end", 40),
        location: shown("location", 1000), description: shown("description", 8000), attendees: args.attendees ? addresses(args.attendees) : undefined, notify: args.notify ? true : undefined,
      };
    }
    case "drive_upload": {
      const size = args.contentBase64 ? Math.floor(String(args.contentBase64).length * 3 / 4) : Buffer.byteLength(String(args.content ?? ""), "utf8");
      return { name: text(args.name, 255), mimeType: text(args.mimeType || "text/plain", 120), size, folderId: args.folderId ? text(args.folderId, 120) : undefined };
    }
    default:
      return {};
  }
}
