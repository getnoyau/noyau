// SPDX-License-Identifier: AGPL-3.0-only
// Fake Ollama (minimal HTTP API) for unit and e2e tests: tags, show, streamed pull, delete, optional key.
import http from "node:http";
import { isMainScript } from "../scripts/main-script.mjs";

export async function startFakeOllama({ key = null, models = null, stepMs = 40, steps = 10, port = 0 } = {}) {
  const state = {
    models: models || [
      { name: "qwen2.5-coder:7b", size: 4_683_087_332, digest: "a1", details: { family: "qwen2", parameter_size: "7.6B", quantization_level: "Q4_K_M" }, context: 32768 },
      { name: "llama3.2:3b", size: 2_019_393_189, digest: "b2", details: { family: "llama", parameter_size: "3.2B", quantization_level: "Q4_K_M" }, context: 131072 },
    ],
    requests: [],
  };
  const send = (response, status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
  const readBody = (request) => new Promise((resolve) => { let text = ""; request.on("data", (chunk) => { text += chunk; }); request.on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch { resolve({}); } }); });
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://x");
    state.requests.push({ method: request.method, path: url.pathname, authorization: request.headers.authorization || null });
    if (key && request.headers.authorization !== `Bearer ${key}`) return send(response, 401, { error: "unauthorized" });
    if (url.pathname === "/api/version") return send(response, 200, { version: "0.12.0" });
    if (url.pathname === "/api/tags") return send(response, 200, { models: state.models.map(({ context, ...model }) => ({ ...model, model: model.name, modified_at: "2026-11-01T10:00:00Z" })) });
    const body = await readBody(request);
    if (url.pathname === "/api/show") {
      const model = state.models.find((item) => item.name === body.model);
      if (!model) return send(response, 404, { error: `model '${body.model}' not found` });
      return send(response, 200, { details: model.details, model_info: { "general.architecture": model.details.family, [`${model.details.family}.context_length`]: model.context } });
    }
    if (url.pathname === "/api/delete" && request.method === "DELETE") {
      const before = state.models.length;
      state.models = state.models.filter((item) => item.name !== body.model);
      return before === state.models.length ? send(response, 404, { error: `model '${body.model}' not found` }) : send(response, 200, {});
    }
    if (url.pathname === "/api/pull") {
      if (/^absent/.test(body.model)) { response.writeHead(200, { "content-type": "application/x-ndjson" }); response.end(`${JSON.stringify({ status: "pulling manifest" })}\n${JSON.stringify({ error: "pull model manifest: file does not exist" })}\n`); return; }
      response.writeHead(200, { "content-type": "application/x-ndjson" });
      response.write(`${JSON.stringify({ status: "pulling manifest" })}\n`);
      const total = 1_000_000_000;
      // A name starting with « lent… » simulates a big model, to test cancellation.
      const count = /^lent/.test(body.model) ? steps * 50 : steps;
      let step = 0;
      let closed = false;
      request.on("close", () => { closed = true; });
      response.on("close", () => { closed = true; });
      const tick = () => {
        if (closed) return;
        step += 1;
        if (step <= count) {
          response.write(`${JSON.stringify({ status: `pulling ${"c3"}`, digest: "sha256:c3", total, completed: Math.round((total * step) / count) })}\n`);
          return setTimeout(tick, stepMs);
        }
        response.write(`${JSON.stringify({ status: "verifying sha256 digest" })}\n${JSON.stringify({ status: "success" })}\n`);
        if (!state.models.some((item) => item.name === body.model)) state.models.push({ name: body.model, size: total, digest: `d${state.models.length}`, details: { family: "qwen2", parameter_size: "1.5B", quantization_level: "Q4_K_M" }, context: 32768 });
        response.end();
      };
      setTimeout(tick, stepMs);
      return;
    }
    send(response, 404, { error: "not found" });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }) };
}

// Direct launch: node e2e/fake-ollama.mjs <port> [stepMs] — useful for the isolated e2e server.
if (isMainScript(import.meta.url)) {
  const fake = await startFakeOllama({ port: Number(process.argv[2]) || 0, stepMs: Number(process.argv[3]) || 150 });
  process.stdout.write(`${fake.url}\n`);
}
