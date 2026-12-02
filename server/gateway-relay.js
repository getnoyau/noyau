// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import express from "express";
import { modelAllowed } from "./gateway-store.js";

// API compatible OpenAI (et /v1/messages façon Anthropic) devant les fournisseurs de la passerelle.
// Les flux sont relayés évènement par évènement, jamais mis en mémoire en entier ; l'arrêt du client coupe l'amont.
// Messages d'erreur en anglais : ils s'affichent dans OpenCode, Continue, Cline ou Aider.

const MAX_JSON_RESPONSE = 64 * 1024 * 1024;
const MAX_SSE_EVENT = 4 * 1024 * 1024;
const TYPES = { 400: "invalid_request_error", 401: "invalid_request_error", 403: "permission_error", 404: "invalid_request_error", 413: "invalid_request_error", 429: "rate_limit_error", 503: "server_error" };
const ANTHROPIC_TYPES = { 400: "invalid_request_error", 401: "authentication_error", 403: "permission_error", 404: "not_found_error", 413: "request_too_large", 429: "rate_limit_error", 529: "overloaded_error" };

export class GatewayError extends Error {
  constructor(status, message, code, extra = {}) { super(message); Object.assign(this, { status, code }, extra); }
}

export function sendError(response, error, format = "openai") {
  if (response.headersSent) return;
  const status = error.status || 500;
  if (error.retryAfter) response.setHeader("Retry-After", String(error.retryAfter));
  response.setHeader("Cache-Control", "no-store");
  if (format === "anthropic") return response.status(status).json({ type: "error", error: { type: ANTHROPIC_TYPES[status] || "api_error", message: error.message } });
  response.status(status).json({ error: { message: error.message, type: TYPES[status] || "server_error", param: null, code: error.code || null } });
}

const estimate = (value) => (value ? Math.ceil((typeof value === "string" ? value.length : JSON.stringify(value).length) / 4) : 0);

function bearerOf(request) {
  const header = String(request.headers.authorization || "");
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (match) return match[1];
  return typeof request.headers["x-api-key"] === "string" ? request.headers["x-api-key"].trim() : "";
}

// Écrit en respectant la contre-pression ; rend la main aussi si le client est parti.
function write(response, text) {
  if (response.destroyed || response.writableEnded) return Promise.resolve(false);
  if (response.write(text)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { response.off("drain", done); response.off("close", done); resolve(!response.destroyed); };
    response.once("drain", done);
    response.once("close", done);
  });
}

// Lit le corps amont morceau par morceau ; au-delà de idleMs sans octet, on coupe.
async function* chunks(body, controller, idleMs) {
  const reader = body.getReader();
  try {
    while (true) {
      const timer = setTimeout(() => controller.abort(new GatewayError(504, "The upstream model stopped responding.", "upstream_timeout")), idleMs);
      let result;
      try { result = await reader.read(); } finally { clearTimeout(timer); }
      if (result.done) return;
      yield result.value;
    }
  } finally {
    reader.releaseLock?.();
  }
}

// Découpe un flux SSE en évènements ; data = charge utile jointe, null si l'évènement est trop gros pour être lu.
export async function* sseEvents(source) {
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (raw) => {
    const data = raw.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
    return { raw, data };
  };
  for await (const chunk of source) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, "\n");
    let index;
    while ((index = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (raw.trim()) yield parse(raw);
    }
    if (buffer.length > MAX_SSE_EVENT) { yield { raw: buffer, data: null, partial: true }; buffer = ""; }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield parse(buffer.replace(/\n+$/, ""));
}

async function readCapped(body, controller, idleMs, cap = MAX_JSON_RESPONSE) {
  const parts = [];
  let size = 0;
  for await (const chunk of chunks(body, controller, idleMs)) {
    size += chunk.length;
    if (size > cap) { controller.abort(); throw new GatewayError(502, "The upstream response is too large.", "upstream_response_too_large"); }
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString("utf8");
}

// Anthropic Messages -> Chat Completions (texte et images ; les outils passent par /v1/chat/completions).
export function anthropicToChat(body) {
  const text = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((block) => block?.type === "text").map((block) => block.text || "").join("\n") : "");
  const messages = [];
  const system = text(body.system);
  if (system) messages.push({ role: "system", content: system });
  for (const message of Array.isArray(body.messages) ? body.messages : []) {
    if (!["user", "assistant"].includes(message?.role)) throw new GatewayError(400, "messages[].role must be user or assistant.", "invalid_messages");
    if (typeof message.content === "string") { messages.push({ role: message.role, content: message.content }); continue; }
    if (!Array.isArray(message.content)) throw new GatewayError(400, "messages[].content must be a string or an array.", "invalid_messages");
    const parts = [];
    for (const block of message.content) {
      if (block?.type === "text") parts.push({ type: "text", text: String(block.text || "") });
      else if (block?.type === "image" && block.source?.type === "base64") parts.push({ type: "image_url", image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } });
      else if (block?.type === "image" && block.source?.type === "url") parts.push({ type: "image_url", image_url: { url: block.source.url } });
      else throw new GatewayError(400, `Content block "${block?.type}" is not supported on /v1/messages; use /v1/chat/completions for tools.`, "unsupported_content");
    }
    messages.push({ role: message.role, content: parts.every((part) => part.type === "text") ? parts.map((part) => part.text).join("\n") : parts });
  }
  if (!messages.some((message) => message.role !== "system")) throw new GatewayError(400, "messages is required.", "invalid_messages");
  const chat = { model: body.model, messages, stream: Boolean(body.stream) };
  if (Number.isFinite(body.max_tokens)) chat.max_tokens = body.max_tokens;
  for (const key of ["temperature", "top_p"]) if (Number.isFinite(body[key])) chat[key] = body[key];
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) chat.stop = body.stop_sequences.slice(0, 4);
  return chat;
}

const STOP_REASONS = { stop: "end_turn", length: "max_tokens", content_filter: "end_turn", tool_calls: "tool_use" };

export function gatewayRouter({ keys, providers, policy, usage, limiter, now = () => Date.now(), log = console }) {
  const router = express.Router();
  const parsers = new Map();
  const jsonParser = (limitMb) => {
    if (!parsers.has(limitMb)) parsers.set(limitMb, express.json({ limit: `${limitMb}mb`, type: () => true }));
    return parsers.get(limitMb);
  };
  const formatOf = (request) => (request.path === "/messages" ? "anthropic" : "openai");

  router.use((request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    if (!policy.get().enabled) return sendError(response, new GatewayError(503, "The Noyau model gateway is turned off on this server.", "gateway_disabled"), formatOf(request));
    const auth = keys.authenticate(bearerOf(request));
    if (!auth) return sendError(response, new GatewayError(401, "Invalid or expired Noyau API key. Create one in Noyau, Settings > Model gateway.", "invalid_api_key"), formatOf(request));
    request.gateway = auth;
    if (request.method !== "POST") return next();
    jsonParser(policy.get().maxBodyMb)(request, response, (error) => {
      if (!error) return next();
      if (error.type === "entity.too.large") return sendError(response, new GatewayError(413, `Request body too large (limit ${policy.get().maxBodyMb} MB).`, "request_too_large"), formatOf(request));
      sendError(response, new GatewayError(400, "Request body must be valid JSON.", "invalid_json"), formatOf(request));
    });
  });

  const allowedModels = (profileId) => {
    const rule = policy.effective(profileId);
    return providers.exposed().filter((model) => modelAllowed(rule, model.id));
  };
  const modelView = (model) => ({ id: model.id, object: "model", created: Math.floor((model.createdAt || 0) / 1000), owned_by: model.providerName });

  router.use(async (_request, _response, next) => { await providers.refresh(); next(); });
  router.get("/models", (request, response) => response.json({ object: "list", data: allowedModels(request.gateway.profileId).map(modelView) }));
  router.get(/^\/models\/(.+)$/, (request, response) => {
    const model = allowedModels(request.gateway.profileId).find((entry) => entry.id === request.params[0]);
    if (!model) return sendError(response, new GatewayError(404, `The model '${request.params[0]}' does not exist or you do not have access to it.`, "model_not_found"));
    response.json(modelView(model));
  });

  // Vérifie modèle, droits et limites ; renvoie la cible amont.
  function admit(request, body) {
    const { profileId } = request.gateway;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new GatewayError(400, "Request body must be a JSON object.", "invalid_body");
    if (typeof body.model !== "string" || !body.model) throw new GatewayError(400, "The 'model' field is required.", "missing_model");
    const target = providers.resolve(body.model);
    if (!target) throw new GatewayError(404, `The model '${body.model}' does not exist or you do not have access to it.`, "model_not_found");
    const rule = policy.effective(profileId);
    if (!modelAllowed(rule, body.model)) throw new GatewayError(403, `Your account is not allowed to use the model '${body.model}'. Ask a Noyau administrator.`, "model_not_allowed");
    const rate = limiter.take(profileId, rule.rpm);
    if (!rate.ok) throw new GatewayError(429, `Rate limit reached: ${rule.rpm} requests per minute.`, "rate_limit_exceeded", { retryAfter: rate.retryAfter });
    if (rule.tokensPerDay !== null && rule.tokensPerDay !== undefined && usage.tokensToday(profileId) >= rule.tokensPerDay) {
      throw new GatewayError(429, `Daily token limit reached (${rule.tokensPerDay} tokens). It resets at midnight server time.`, "daily_token_limit_exceeded");
    }
    return target;
  }

  async function openUpstream(target, path, payload, controller) {
    const timer = setTimeout(() => controller.abort(new GatewayError(504, "The upstream model did not answer in time.", "upstream_timeout")), target.provider.timeoutMs);
    try {
      return await providers.send(target.provider, path, { method: "POST", headers: { "content-type": "application/json", accept: payload.stream ? "text/event-stream" : "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason instanceof GatewayError ? controller.signal.reason : new GatewayError(499, "Client closed the request.", "client_closed");
      log.warn?.(`[passerelle] ${target.provider.name} injoignable : ${providers.scrub(target.provider, error.cause?.code || error.message)}`);
      throw new GatewayError(502, "The upstream model server is unreachable.", "upstream_unreachable");
    } finally {
      clearTimeout(timer);
    }
  }

  async function upstreamFailure(target, upstream, controller) {
    let detail = "";
    try { detail = (await readCapped(upstream.body, controller, 10_000, 64 * 1024)).trim(); } catch {}
    let message = detail;
    try { const parsed = JSON.parse(detail); message = parsed?.error?.message || parsed?.error || parsed?.message || detail; } catch {}
    message = providers.scrub(target.provider, typeof message === "string" ? message : JSON.stringify(message)).slice(0, 2000);
    const status = upstream.status;
    if (status === 401 || status === 403) {
      log.warn?.(`[passerelle] ${target.provider.name} refuse la clé amont (HTTP ${status}).`);
      return new GatewayError(502, "The upstream provider rejected the server's credentials. Ask a Noyau administrator.", "upstream_auth_failed");
    }
    if (status === 404) return new GatewayError(404, message || `The upstream server does not know the model '${target.upstreamModel}'.`, "model_not_found");
    if (status === 429) return new GatewayError(429, message || "The upstream server is rate limiting.", "upstream_rate_limited", { retryAfter: upstream.headers.get("retry-after") || undefined });
    if (status >= 400 && status < 500) return new GatewayError(status, message || `Upstream rejected the request (HTTP ${status}).`, "upstream_rejected");
    return new GatewayError(502, `Upstream error (HTTP ${status})${message ? `: ${message}` : ""}.`, "upstream_error");
  }

  // Squelette commun : admission, coupure si le client part, journal d'usage dans tous les cas.
  function handler(endpoint, run) {
    const format = endpoint === "messages" ? "anthropic" : "openai";
    return async (request, response) => {
      const started = now();
      const entry = { profileId: request.gateway.profileId, keyId: request.gateway.keyId, keyName: request.gateway.name, endpoint, model: typeof request.body?.model === "string" ? request.body.model.slice(0, 200) : null, stream: Boolean(request.body?.stream), status: 200, promptTokens: 0, completionTokens: 0 };
      const controller = new AbortController();
      const onClose = () => { if (!response.writableEnded) { entry.cancelled = true; controller.abort(new GatewayError(499, "Client closed the request.", "client_closed")); } };
      response.on("close", onClose);
      try {
        const target = admit(request, request.body);
        entry.providerId = target.provider.id;
        await run({ request, response, target, controller, entry });
      } catch (raw) {
        const error = raw instanceof GatewayError ? raw : controller.signal.reason instanceof GatewayError ? controller.signal.reason : new GatewayError(502, "The gateway lost the upstream response.", "upstream_error");
        if (!(raw instanceof GatewayError) && !controller.signal.aborted) log.warn?.(`[passerelle] ${endpoint} : ${raw?.message}`);
        entry.status = error.status;
        entry.error = error.code;
        if (error.code === "client_closed") entry.cancelled = true;
        else if (response.headersSent) await streamError(response, error, format);
        else sendError(response, error, format);
      } finally {
        response.off("close", onClose);
        if (!response.writableEnded && !response.destroyed) response.end();
        entry.durationMs = now() - started;
        usage.record(entry);
      }
    };
  }

  async function streamError(response, error, format) {
    if (response.destroyed || response.writableEnded) return;
    const payload = format === "anthropic" ? `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "api_error", message: error.message } })}\n\n` : `data: ${JSON.stringify({ error: { message: error.message, type: "server_error", param: null, code: error.code } })}\n\n`;
    await write(response, payload);
  }

  function startSse(response) {
    response.status(200);
    response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Accel-Buffering", "no");
    response.flushHeaders();
  }

  const takeUsage = (entry, value) => {
    if (!value || typeof value !== "object") return;
    entry.promptTokens = Number(value.prompt_tokens ?? value.input_tokens) || entry.promptTokens;
    entry.completionTokens = Number(value.completion_tokens ?? value.output_tokens) || entry.completionTokens;
    entry.reported = true;
  };
  const finishEstimate = (entry, promptSource, outputChars) => {
    if (entry.reported) return;
    entry.estimated = true;
    entry.promptTokens = estimate(promptSource);
    entry.completionTokens = Math.ceil(outputChars / 4);
  };

  // chat/completions, completions, embeddings : relais quasi transparent, seul le nom du modèle change.
  const passthrough = (endpoint, path) => handler(endpoint, async ({ request, response, target, controller, entry }) => {
    const body = request.body;
    const wantsStream = endpoint !== "embeddings" && Boolean(body.stream);
    const payload = { ...body, model: target.upstreamModel };
    const stripUsage = wantsStream && !body.stream_options?.include_usage;
    if (wantsStream) payload.stream_options = { ...(body.stream_options || {}), include_usage: true };
    const upstream = await openUpstream(target, path, payload, controller);
    if (!upstream.ok) throw await upstreamFailure(target, upstream, controller);
    const promptSource = body.messages || body.prompt || body.input;
    const idle = target.provider.timeoutMs;
    if (wantsStream && /event-stream/i.test(upstream.headers.get("content-type") || "")) {
      startSse(response);
      let chars = 0;
      for await (const event of sseEvents(chunks(upstream.body, controller, idle))) {
        let out = `${event.raw}\n\n`;
        if (event.data && event.data !== "[DONE]") {
          try {
            const parsed = JSON.parse(event.data);
            if (parsed.usage) takeUsage(entry, parsed.usage);
            for (const choice of parsed.choices || []) chars += String(choice?.delta?.content || choice?.text || "").length + String(choice?.delta?.reasoning_content || "").length;
            if (parsed.model) parsed.model = body.model;
            if (stripUsage && parsed.usage) {
              if (!parsed.choices?.length) continue;
              delete parsed.usage;
            }
            out = `data: ${JSON.stringify(parsed)}\n\n`;
          } catch {}
        }
        if (!(await write(response, out))) break;
      }
      finishEstimate(entry, promptSource, chars);
      return;
    }
    const text = await readCapped(upstream.body, controller, idle);
    let parsed = null;
    try { parsed = JSON.parse(text); } catch {}
    if (parsed && typeof parsed === "object") {
      takeUsage(entry, parsed.usage);
      if (parsed.model) parsed.model = body.model;
      const chars = (parsed.choices || []).reduce((sum, choice) => sum + String(choice?.message?.content || choice?.text || "").length, 0);
      finishEstimate(entry, promptSource, chars);
      return response.status(200).json(parsed);
    }
    finishEstimate(entry, promptSource, text.length);
    response.status(200).type(upstream.headers.get("content-type") || "application/json").send(text);
  });

  router.post("/chat/completions", passthrough("chat", "/chat/completions"));
  router.post("/completions", passthrough("completions", "/completions"));
  router.post("/embeddings", passthrough("embeddings", "/embeddings"));

  router.post("/messages", handler("messages", async ({ request, response, target, controller, entry }) => {
    const body = request.body;
    const chat = anthropicToChat(body);
    const payload = { ...chat, model: target.upstreamModel };
    if (chat.stream) payload.stream_options = { include_usage: true };
    const id = `msg_${crypto.randomBytes(12).toString("hex")}`;
    const upstream = await openUpstream(target, "/chat/completions", payload, controller);
    if (!upstream.ok) throw await upstreamFailure(target, upstream, controller);
    const idle = target.provider.timeoutMs;
    if (chat.stream && /event-stream/i.test(upstream.headers.get("content-type") || "")) {
      startSse(response);
      const emit = (type, data) => write(response, `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      await emit("message_start", { message: { id, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } });
      await emit("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      let chars = 0;
      let stop = "end_turn";
      for await (const event of sseEvents(chunks(upstream.body, controller, idle))) {
        if (!event.data || event.data === "[DONE]") continue;
        let parsed;
        try { parsed = JSON.parse(event.data); } catch { continue; }
        if (parsed.usage) takeUsage(entry, parsed.usage);
        for (const choice of parsed.choices || []) {
          const piece = String(choice?.delta?.content || "");
          if (piece) { chars += piece.length; if (!(await emit("content_block_delta", { index: 0, delta: { type: "text_delta", text: piece } }))) return; }
          if (choice?.finish_reason) stop = STOP_REASONS[choice.finish_reason] || "end_turn";
        }
      }
      finishEstimate(entry, chat.messages, chars);
      await emit("content_block_stop", { index: 0 });
      await emit("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: entry.completionTokens } });
      await emit("message_stop", {});
      return;
    }
    const text = await readCapped(upstream.body, controller, idle);
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new GatewayError(502, "The upstream response is not JSON.", "upstream_error"); }
    takeUsage(entry, parsed.usage);
    const choice = parsed.choices?.[0] || {};
    const content = String(choice.message?.content || "");
    finishEstimate(entry, chat.messages, content.length);
    response.status(200).json({ id, type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: content }], stop_reason: STOP_REASONS[choice.finish_reason] || "end_turn", stop_sequence: null, usage: { input_tokens: entry.promptTokens, output_tokens: entry.completionTokens } });
  }));

  router.use((request, response) => sendError(response, new GatewayError(404, `Unknown endpoint ${request.method} /v1${request.path}.`, "unknown_endpoint"), formatOf(request)));
  return router;
}
