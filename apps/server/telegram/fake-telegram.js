// SPDX-License-Identifier: AGPL-3.0-only
// Test double for the Bot API: a local HTTP server that records every call and answers like Telegram.
import http from "node:http";

export async function startFakeTelegram({ token = "123456:ABCdefGhIJKlmNoPQRstuVWXyz0123456789", bot = { id: 123456, is_bot: true, first_name: "Noyau test", username: "noyau_test_bot" } } = {}) {
  const calls = [];
  const queue = [];
  const waiters = [];
  const files = new Map();
  let failures = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const fileMatch = /^\/file\/bot([^/]+)\/(.+)$/.exec(request.url);
    if (fileMatch) {
      const content = fileMatch[1] === token ? files.get(fileMatch[2]) : null;
      response.writeHead(content ? 200 : 404).end(content || "");
      return;
    }
    const match = /^\/bot([^/]+)\/(\w+)$/.exec(request.url);
    const send = (status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
    if (!match || match[1] !== token) return send(401, { ok: false, error_code: 401, description: "Unauthorized" });
    const method = match[2];
    const type = String(request.headers["content-type"] || "");
    const params = type.includes("json") ? JSON.parse(raw.toString("utf8") || "{}") : { multipart: true, bytes: raw.length, body: raw.toString("latin1") };
    calls.push({ method, params });
    const failure = failures.find((item) => item.method === method && item.times > 0);
    if (failure) { failure.times -= 1; return send(failure.status, { ok: false, error_code: failure.status, description: failure.description || "Failure", ...(failure.retryAfter != null ? { parameters: { retry_after: failure.retryAfter } } : {}) }); }
    if (method === "getMe") return send(200, { ok: true, result: bot });
    if (method === "getUpdates") {
      if (queue.length) return send(200, { ok: true, result: queue.splice(0) });
      const timer = setTimeout(() => { const index = waiters.indexOf(flush); if (index >= 0) waiters.splice(index, 1); send(200, { ok: true, result: [] }); }, 200);
      const flush = () => { clearTimeout(timer); send(200, { ok: true, result: queue.splice(0) }); };
      waiters.push(flush);
      return undefined;
    }
    if (method === "getFile") return send(200, { ok: true, result: { file_id: params.file_id, file_path: `files/${params.file_id}`, file_size: files.get(`files/${params.file_id}`)?.length || 0 } });
    if (method.startsWith("send")) return send(200, { ok: true, result: { message_id: calls.length, chat: { id: params.chat_id } } });
    return send(200, { ok: true, result: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let nextUpdate = 1;
  return {
    token,
    bot,
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    push(update) { queue.push({ update_id: nextUpdate++, ...update }); waiters.splice(0).forEach((flush) => flush()); },
    addFile(id, buffer) { files.set(`files/${id}`, buffer); },
    fail(method, status, { times = 1, retryAfter = null, description } = {}) { failures = [...failures, { method, status, times, retryAfter, description }]; },
    sent: (method = "sendMessage") => calls.filter((call) => call.method === method).map((call) => call.params),
    close: () => new Promise((resolve) => { waiters.splice(0).forEach((flush) => flush()); server.closeAllConnections?.(); server.close(resolve); }),
  };
}

// Waits until `check()` returns a truthy value.
export async function until(check, { timeoutMs = 3000, stepMs = 10 } = {}) {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for the condition.");
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}
