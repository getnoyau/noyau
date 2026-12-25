// SPDX-License-Identifier: AGPL-3.0-only
// ai:complete through Noyau's model proxy (llm-proxy, OpenAI-compatible), tagged with the account the call is charged to.
// Text only, no tools; with web (permission ai:web) the proxy runs a backend allowed only to search the web and read public pages.
import { AI_ENGINES } from "./ai-engines.js";

const proxyUrl = () => process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions";

// `engines`: the chosen engine, then the ones allowed to replace it when it cannot answer. Without a choice, web stays on Claude.
function routing(engines, web) {
  if (engines.length) return { "x-llm-backend": engines[0], "x-llm-only": engines.join(",") };
  return web ? { "x-llm-only": "claude" } : {};
}

export function proxyComplete({ url = proxyUrl(), fetchImpl = fetch } = {}) {
  return async ({ profileId, system, prompt, json, maxTokens, web = false, engines = [], signal }) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-noyau-profile": profileId, "x-llm-client": "noyau/plugins", ...(web ? { "x-llm-tools": "web" } : {}), ...routing(engines, web) },
      body: JSON.stringify({ model: "auto", max_tokens: maxTokens, ...(json ? { response_format: { type: "json_object" } } : {}), messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }] }),
      signal,
    });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    const body = await response.json();
    return { text: body?.choices?.[0]?.message?.content || "", ...(engines.includes(body?.backend) ? { engine: body.backend } : {}) };
  };
}

// Engines the proxy runs with web search and nothing else. A proxy that does not say so only offers Claude.
export function proxyWebEngines({ url = proxyUrl(), fetchImpl = fetch } = {}) {
  return async () => {
    const response = await fetchImpl(new URL("/health", url), { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    const { backends = [] } = await response.json();
    return backends.filter(({ id, web = id === "claude" }) => web && AI_ENGINES[id]).map(({ id }) => id);
  };
}
