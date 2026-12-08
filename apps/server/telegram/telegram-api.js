// SPDX-License-Identifier: AGPL-3.0-only
// Bot API client: retries with backoff, Telegram's flood limits respected, the bot token never in an error or a log.
const API_BASE = "https://api.telegram.org";
const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_S = 60;
const REQUEST_TIMEOUT_MS = 30_000;
// Telegram allows about one message per second in a chat and thirty per second overall.
const CHAT_INTERVAL_MS = 1_000;
const GLOBAL_INTERVAL_MS = 34;
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

export const BOT_TOKEN = /^\d{5,12}:[A-Za-z0-9_-]{30,64}$/;

export class TelegramError extends Error {
  constructor(description, { code = 0, retryAfter = null, transient = false } = {}) {
    super(description);
    Object.assign(this, { code, retryAfter, transient });
  }
}

// Spaces calls per key (a chat) and overall; returns once the caller may send.
export class RateGate {
  constructor({ perKeyMs = CHAT_INTERVAL_MS, globalMs = GLOBAL_INTERVAL_MS, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    Object.assign(this, { perKeyMs, globalMs, now, sleep });
    this.next = new Map();
    this.globalNext = 0;
  }

  async wait(key) {
    const now = this.now();
    const at = Math.max(now, this.globalNext, key == null ? 0 : this.next.get(key) || 0);
    this.globalNext = at + this.globalMs;
    if (key != null) this.next.set(key, at + this.perKeyMs);
    if (this.next.size > 1000) for (const [stale, time] of this.next) if (time < now) this.next.delete(stale);
    if (at > now) await this.sleep(at - now);
  }
}

export class TelegramApi {
  constructor({ token, fetchFn = fetch, baseUrl = API_BASE, gate = new RateGate(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), maxRetries = MAX_RETRIES, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    if (!BOT_TOKEN.test(String(token || ""))) throw new TelegramError("Invalid bot token.", { code: 400 });
    // Not enumerable: a stray JSON.stringify or inspect of the client never prints the token.
    Object.defineProperty(this, "token", { value: token, enumerable: false });
    Object.assign(this, { fetchFn, baseUrl, gate, sleep, maxRetries, timeoutMs });
  }

  async call(method, params = {}, { signal, timeoutMs } = {}) {
    if (params.chat_id != null && /^(send|copy|forward)/.test(method)) await this.gate.wait(String(params.chat_id));
    return this.request(method, () => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(params) }), { signal, timeoutMs });
  }

  // Multipart call for sendPhoto/sendDocument: `file` is { field, name, buffer, type }.
  async upload(method, params, file, { signal } = {}) {
    if (params.chat_id != null) await this.gate.wait(String(params.chat_id));
    return this.request(method, () => {
      const form = new FormData();
      for (const [key, value] of Object.entries(params)) if (value != null) form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
      form.append(file.field, new Blob([file.buffer], { type: file.type || "application/octet-stream" }), file.name);
      return { body: form };
    }, { signal, timeoutMs: 120_000 });
  }

  async request(method, build, { signal, timeoutMs = this.timeoutMs } = {}) {
    let attempt = 0;
    for (;;) {
      try {
        return await this.once(method, build(), { signal, timeoutMs });
      } catch (error) {
        if (signal?.aborted || !(error instanceof TelegramError) || !error.transient || attempt >= this.maxRetries) throw error;
        const wait = error.retryAfter != null
          ? Math.min(error.retryAfter, MAX_RETRY_AFTER_S) * 1000
          : Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt) * (0.75 + Math.random() * 0.5);
        attempt += 1;
        await this.sleep(wait);
      }
    }
  }

  async once(method, init, { signal, timeoutMs }) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/bot${this.token}/${method}`, { method: "POST", ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      if (signal?.aborted) throw new TelegramError("Stopped.", { code: 0 });
      // The fetch error quotes the URL, and the URL holds the token: only a generic message goes out.
      throw new TelegramError(error?.name === "TimeoutError" ? "Telegram did not answer in time." : "Telegram is unreachable.", { transient: true });
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok) return data.result;
    const code = Number(data?.error_code || response.status);
    const retryAfter = Number.isFinite(data?.parameters?.retry_after) ? data.parameters.retry_after : null;
    const description = String(data?.description || `Telegram error ${code}.`).replaceAll(this.token, "[token]").slice(0, 300);
    throw new TelegramError(description, { code, retryAfter, transient: code === 429 || code >= 500 });
  }

  async download(fileId, { maxBytes = MAX_DOWNLOAD_BYTES } = {}) {
    const file = await this.call("getFile", { file_id: fileId });
    if (!file?.file_path || (file.file_size && file.file_size > maxBytes)) throw new TelegramError("File too large for Telegram bots (20 MB).", { code: 413 });
    let response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/file/bot${this.token}/${file.file_path}`, { signal: AbortSignal.timeout(120_000) });
    } catch {
      throw new TelegramError("Could not download the file from Telegram.", { transient: true });
    }
    if (!response.ok) throw new TelegramError("Could not download the file from Telegram.", { code: response.status });
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new TelegramError("File too large for Telegram bots (20 MB).", { code: 413 });
    return { buffer, path: file.file_path };
  }
}
