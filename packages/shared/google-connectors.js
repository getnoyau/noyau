// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Gmail, Calendar and Drive for agents: scopes per connector and the tools they unlock.
// Read scopes are asked by default; write scopes only once the member allows writes for that connector.
const SCOPE = "https://www.googleapis.com/auth/";

export const GOOGLE_IDENTITY_SCOPES = ["openid", "email"];

export const GOOGLE_CONNECTORS = [
  { id: "gmail", label: "Gmail", read: [`${SCOPE}gmail.readonly`], write: [`${SCOPE}gmail.compose`] },
  { id: "calendar", label: "Google Calendar", read: [`${SCOPE}calendar.readonly`], write: [`${SCOPE}calendar.events`] },
  { id: "drive", label: "Google Drive", read: [`${SCOPE}drive.readonly`], write: [`${SCOPE}drive.file`] },
];

export const GOOGLE_CONNECTOR_IDS = GOOGLE_CONNECTORS.map((connector) => connector.id);

// write: needs the connector's write scope; approval: the member confirms each call in Noyau before it runs.
export const GOOGLE_TOOLS = [
  { name: "gmail_search", connector: "gmail", write: false, approval: false, description: "Search Gmail with Gmail query syntax (from:, subject:, newer_than:7d…). Returns ids, senders, subjects and snippets." },
  { name: "gmail_read", connector: "gmail", write: false, approval: false, description: "Read one Gmail message by id: headers, plain-text body and attachment names." },
  { name: "gmail_draft", connector: "gmail", write: true, approval: false, description: "Create a Gmail draft (to, subject, body, optional cc and threadId to reply). Nothing is sent." },
  { name: "gmail_send", connector: "gmail", write: true, approval: true, description: "Send an email (to, subject, body, optional cc and threadId) or an existing draft (draftId). The member approves it in Noyau first." },
  { name: "calendar_list", connector: "calendar", write: false, approval: false, description: "List calendar events between from and to (ISO dates, default the next 7 days), optional query and calendarId." },
  { name: "calendar_create", connector: "calendar", write: true, approval: true, description: "Create an event (summary, start, end as ISO date or date-time, optional description, location, attendees). The member approves it first." },
  { name: "calendar_update", connector: "calendar", write: true, approval: true, description: "Update an event by eventId (summary, start, end, description, location, attendees). The member approves it first." },
  { name: "drive_search", connector: "drive", write: false, approval: false, description: "Search Google Drive by text (names and contents). Returns ids, names, types and links." },
  { name: "drive_read", connector: "drive", write: false, approval: false, description: "Read a Drive file by id: Docs and Slides as plain text, Sheets as CSV, text files as is." },
  { name: "drive_upload", connector: "drive", write: true, approval: true, description: "Upload a file to Drive (name, content as text or contentBase64, optional mimeType and folderId). The member approves it first." },
];

const text = (description) => ({ type: "string", description });
const count = (description) => ({ type: "integer", minimum: 1, maximum: 100, description });
const mail = { to: text("recipients, comma-separated"), cc: text("copy recipients, comma-separated"), subject: text("subject"), body: text("plain-text body"), threadId: text("Gmail thread id to reply in") };
const event = {
  summary: text("title"), start: text("YYYY-MM-DD (all day) or ISO date-time"), end: text("YYYY-MM-DD or ISO date-time"), timeZone: text("IANA time zone, e.g. Europe/Paris"),
  description: text("details"), location: text("place"), attendees: text("guest emails, comma-separated"), calendarId: text("default primary"),
  notify: { type: "boolean", description: "email the guests (default false)" },
};

// JSON Schema properties and required keys of each tool: the MCP input schemas and the CLI's --flags.
export const GOOGLE_TOOL_PARAMS = {
  gmail_search: [{ query: text("Gmail search, e.g. from:anna newer_than:7d"), max: count("default 10, at most 50") }, []],
  gmail_read: [{ id: text("message id from gmail_search") }, ["id"]],
  gmail_draft: [mail, ["to"]],
  gmail_send: [{ ...mail, draftId: text("send this existing draft instead") }, []],
  calendar_list: [{ from: text("ISO start, default now"), to: text("ISO end, default from + 7 days"), query: text("text to match"), calendarId: text("default primary"), max: count("default 25") }, []],
  calendar_create: [event, ["summary", "start", "end"]],
  calendar_update: [{ eventId: text("event id from calendar_list"), ...event }, ["eventId"]],
  drive_search: [{ query: text("words in the name or content"), mimeType: text("e.g. application/vnd.google-apps.document"), max: count("default 20") }, []],
  drive_read: [{ id: text("file id from drive_search") }, ["id"]],
  drive_upload: [{ name: text("file name"), content: text("text content"), contentBase64: text("binary content, base64"), mimeType: text("default text/plain"), folderId: text("Drive folder id") }, ["name"]],
};

export const googleTool = (name) => GOOGLE_TOOLS.find((tool) => tool.name === name) || null;

// Scopes a member's preferences call for: read for each enabled connector, plus write where allowed.
export function wantedGoogleScopes(connectors = {}) {
  const scopes = new Set(GOOGLE_IDENTITY_SCOPES);
  for (const connector of GOOGLE_CONNECTORS) {
    const prefs = connectors[connector.id];
    if (!prefs?.enabled) continue;
    for (const scope of connector.read) scopes.add(scope);
    if (prefs.write) for (const scope of connector.write) scopes.add(scope);
  }
  return [...scopes];
}

// Google may grant fewer scopes than asked (unticked boxes on the consent screen).
export function connectorAccess(connectorId, grantedScopes = []) {
  const connector = GOOGLE_CONNECTORS.find((item) => item.id === connectorId);
  if (!connector) return { read: false, write: false };
  const granted = new Set(grantedScopes);
  // A write scope covers reading what it wrote only, never the whole mailbox, calendar or drive.
  const read = connector.read.every((scope) => granted.has(scope));
  const write = connector.write.every((scope) => granted.has(scope));
  return { read, write };
}

export const shortScope = (scope) => String(scope || "").replace(SCOPE, "");

const ACTIONS = { search: "search", read: "read", draft: "draft", send: "send", list: "events", create: "new event", update: "event change", upload: "upload" };
const DETAIL_KEYS = ["query", "subject", "summary", "name", "to", "id", "eventId", "draftId"];

// A Google tool call as the conversation shows it: "Gmail · search" with its query, from the CLI, MCP or a tool name.
export function describeGoogleCall(name, args = {}) {
  const tool = googleTool(String(name || "").replace(/^(?:mcp__.+?__)?google_/, ""));
  if (!tool) return null;
  const connector = GOOGLE_CONNECTORS.find((item) => item.id === tool.connector);
  const key = DETAIL_KEYS.find((item) => args?.[item]);
  return { tool: tool.name, title: `${connector.label} · ${ACTIONS[tool.name.split("_")[1]]}`, detail: key ? String(args[key]) : "", approval: tool.approval };
}

// "node …/noyau-google.mjs gmail_search --query 'from:anna'" → the same description.
export function describeGoogleCommand(command) {
  const match = String(command || "").match(/noyau-google\.mjs["']?\s+([a-z]+_[a-z]+)((?:\s+.*)?)$/s);
  if (!match) return null;
  const args = {};
  for (const flag of match[2].matchAll(/--([a-zA-Z]+)\s+("([^"]*)"|'([^']*)'|(\S+))/g)) args[flag[1]] = flag[3] ?? flag[4] ?? flag[5];
  return describeGoogleCall(match[1], args);
}
