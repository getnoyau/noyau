// SPDX-License-Identifier: AGPL-3.0-only
// The only network code of the extension: every request goes to the one Noyau server the user paired with.
export class ApiError extends Error {
  constructor(message, { status = 0, code = "" } = {}) {
    super(message);
    Object.assign(this, { status, code });
  }
}

// Above the server's 25 s long polls: a request with no answer by then (a dropped connection, a server restarted
// behind it) fails instead of hanging the inbox loop forever.
export const REQUEST_TIMEOUT_MS = 35_000;

const UNREACHABLE = "Noyau cannot be reached. Check the address. If your server uses its own certificate, open it once in a tab and accept it, then try again.";

// Noyau on this computer serves HTTP and HTTPS on one port; Chrome refuses its own certificate to an extension,
// so a local https origin falls back to http (the key never leaves the machine). The working one is remembered.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const workingBase = new Map();

export function plainLoopback(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && LOOPBACK_HOSTS.has(url.hostname) ? `http://${url.host}` : null;
  } catch { return null; }
}

async function request(fetchImpl, origin, path, options = {}) {
  const plain = plainLoopback(origin);
  if (!plain) return requestOnce(fetchImpl, origin, path, options);
  const first = workingBase.get(origin) || origin;
  try {
    return await requestOnce(fetchImpl, first, path, options);
  } catch (error) {
    if (error.code !== "unreachable") throw error;
    const other = first === origin ? plain : origin;
    const result = await requestOnce(fetchImpl, other, path, options);
    workingBase.set(origin, other);
    return result;
  }
}

async function requestOnce(fetchImpl, origin, path, { method = "GET", token, body, keepalive = false, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  let response;
  try {
    response = await fetchImpl(origin + path, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
      ...(keepalive ? { keepalive: true } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // A network error and an untrusted certificate look the same from here: the hint covers both.
    throw new ApiError(UNREACHABLE, { code: "unreachable" });
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const code = response.status === 401 && token ? "revoked" : data?.code || "";
    const message = code === "revoked" ? "This browser was disconnected from Noyau. Connect it again." : data?.error || `Noyau answered ${response.status}.`;
    throw new ApiError(message, { status: response.status, code });
  }
  return data;
}

export function pair({ origin, code, name, fetchImpl = globalThis.fetch.bind(globalThis) }) {
  return request(fetchImpl, origin, "/api/extension/pair", { method: "POST", body: { code, name } });
}

// Access asked from the extension itself: the user approves it in Noyau; the secret only ever goes back to its server.
export function requestAccess({ origin, name, fetchImpl = globalThis.fetch.bind(globalThis) }) {
  return request(fetchImpl, origin, "/api/extension/pair-request", { method: "POST", body: { name } });
}

export function accessStatus({ origin, requestId, fetchImpl = globalThis.fetch.bind(globalThis) }) {
  return request(fetchImpl, origin, "/api/extension/pair-request/status", { method: "POST", body: { requestId } });
}

export class NoyauClient {
  constructor({ origin, token, fetchImpl = globalThis.fetch.bind(globalThis), timeoutMs = REQUEST_TIMEOUT_MS }) {
    Object.assign(this, { origin, token, fetchImpl, timeoutMs });
  }

  call(path, options = {}) {
    return request(this.fetchImpl, this.origin, path, { timeoutMs: this.timeoutMs, ...options, token: this.token });
  }

  me() { return this.call("/api/extension/me"); }
  extensionVersion() { return this.call("/api/extension/version"); }
  allowedSites() { return this.call("/api/extension/sites"); }
  siteAllowed(site) { return this.call("/api/extension/sites", { method: "POST", body: { site } }); }
  disconnect() { return this.call("/api/extension/me", { method: "DELETE" }); }
  sessions() { return this.call("/api/sessions"); }
  inbox() { return this.call("/api/inbox"); }
  projects() { return this.call("/api/projects"); }
  conversation(id, limit = 40) { return this.call(`/api/sessions/${encodeURIComponent(id)}/conversation?limit=${limit}`); }
  prompt(id) { return this.call(`/api/sessions/${encodeURIComponent(id)}/prompt`); }
  answer(id, { option, fingerprint, asked, labels }) { return this.call(`/api/sessions/${encodeURIComponent(id)}/prompt-answer`, { method: "POST", body: { option, fingerprint, asked, labels } }); }
  send(id, text) { return this.call(`/api/sessions/${encodeURIComponent(id)}/message`, { method: "POST", body: { text } }); }
  interrupt(id) { return this.call(`/api/sessions/${encodeURIComponent(id)}/interrupt`, { method: "POST", body: {} }); }
  attach({ sessionId, page }) { return this.call("/api/extension/attachments", { method: "POST", body: { sessionId, page } }); }
  lendStart({ sessionId, url, title }) { return this.call("/api/extension/lend", { method: "POST", body: { sessionId, url, title } }); }
  async lendNext(id) { return (await this.call(`/api/extension/lend/${encodeURIComponent(id)}/next`))?.action || null; }
  lendResult(id, result) { return this.call(`/api/extension/lend/${encodeURIComponent(id)}/result`, { method: "POST", body: result }); }
  // Hand-over: tabs Noyau asks this browser to open for the user, then the same protocol as a lending.
  async handoverInbox() { return (await this.call("/api/extension/handovers/next"))?.handover || null; }
  async handoverNext(id) { return (await this.call(`/api/extension/handover/${encodeURIComponent(id)}/next`))?.action || null; }
  handoverResult(id, result) { return this.call(`/api/extension/handover/${encodeURIComponent(id)}/result`, { method: "POST", body: result }); }
  handoverFrame(id, frame) { return this.call(`/api/extension/handover/${encodeURIComponent(id)}/frame`, { method: "POST", body: frame }); }
  handoverRemote(id, status) { return this.call(`/api/extension/handover/${encodeURIComponent(id)}/remote`, { method: "POST", body: { status } }); }
  handoverStop(id) { return this.call(`/api/extension/handover/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  lendFrame(id, frame) { return this.call(`/api/extension/lend/${encodeURIComponent(id)}/frame`, { method: "POST", body: frame }); }
  lendRemote(id, status, page) { return this.call(`/api/extension/lend/${encodeURIComponent(id)}/remote`, { method: "POST", body: { status, page } }); }
  lendControl(id, controller) { return this.call(`/api/extension/lend/${encodeURIComponent(id)}/control`, { method: "POST", body: { controller } }); }
  lendStop(id, { keepalive = false } = {}) { return this.call(`/api/extension/lend/${encodeURIComponent(id)}`, { method: "DELETE", keepalive }); }
  createAgent({ assistant, name, projectId, prompt }) {
    return this.call("/api/sessions", { method: "POST", body: { assistant, name, prompt, ...(projectId ? { projectId } : {}) } });
  }
}

// What a message becomes once a page is attached: the server stores the page, the agent gets a pointer to it.
export async function withPage(client, { sessionId, text, page }) {
  if (!page) return text;
  const attachment = await client.attach({ sessionId, page });
  return [text.trim(), attachment.prompt].filter(Boolean).join("\n\n");
}
