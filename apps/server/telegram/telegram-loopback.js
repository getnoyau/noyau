// SPDX-License-Identifier: AGPL-3.0-only
// The bot acts through Noyau's own HTTP routes with a short-lived token signed for one profile, one method and one path:
// every permission check of the web interface applies, and nothing beyond the routes below is reachable.
import { createPluginApiTokens, loopbackRouteAllowed } from "../plugins/api-token.js";

export const TELEGRAM_TOKEN_PREFIX = "nct_";
const SESSION = "[\\w.-]{1,120}";
const TELEGRAM_API_ROUTES = [
  ["GET", /^\/api\/sessions$/],
  ["POST", /^\/api\/sessions$/],
  ["GET", /^\/api\/projects$/],
  ["POST", new RegExp(`^/api/sessions/${SESSION}/message$`)],
  ["GET", new RegExp(`^/api/sessions/${SESSION}/prompt$`)],
  ["POST", new RegExp(`^/api/sessions/${SESSION}/prompt-answer$`)],
  ["POST", /^\/api\/uploads\/(?:file|image)$/],
];
export const TELEGRAM_CALLER = "Telegram";

export const telegramRouteAllowed = (method, url) => loopbackRouteAllowed(TELEGRAM_API_ROUTES, method, url);
export const isTelegramApiToken = (token) => typeof token === "string" && token.startsWith(TELEGRAM_TOKEN_PREFIX);
export const createTelegramApiTokens = (options = {}) => createPluginApiTokens({ ...options, prefix: TELEGRAM_TOKEN_PREFIX, routeAllowed: telegramRouteAllowed });

// `request(method, path, { headers, body, contentType })` performs the loopback call and resolves to the JSON reply.
export function telegramNoyauClient({ tokens, profileId, request }) {
  const call = (method, apiPath, body, contentType = "application/json") => {
    const headers = { authorization: `Bearer ${tokens.issue({ pluginId: "telegram", profileId, method, path: apiPath })}`, "x-noyau-caller": TELEGRAM_CALLER, "x-noyau-caller-name": TELEGRAM_CALLER };
    return request(method, apiPath, { headers, body, contentType });
  };
  const session = (id) => `/api/sessions/${encodeURIComponent(id)}`;
  return {
    sessions: () => call("GET", "/api/sessions"),
    projects: () => call("GET", "/api/projects"),
    startAgent: (body) => call("POST", "/api/sessions", JSON.stringify(body)),
    send: (id, text) => call("POST", `${session(id)}/message`, JSON.stringify({ text })),
    prompt: async (id) => (await call("GET", `${session(id)}/prompt`))?.prompt || null,
    answer: (id, body) => call("POST", `${session(id)}/prompt-answer`, JSON.stringify(body)),
    // multipart built by the platform's FormData, then sent as bytes over the same loopback request.
    async upload(id, { buffer, name, type, image }) {
      const form = new FormData();
      form.append("sessionId", id);
      form.append(image ? "image" : "file", new Blob([buffer], { type: type || "application/octet-stream" }), name);
      const encoded = new Response(form);
      const bytes = Buffer.from(await encoded.arrayBuffer());
      return call("POST", image ? "/api/uploads/image" : "/api/uploads/file", bytes, encoded.headers.get("content-type"));
    },
  };
}
