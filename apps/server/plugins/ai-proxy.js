// SPDX-License-Identifier: AGPL-3.0-only
// ai:complete through Noyau's model proxy (llm-proxy, OpenAI-compatible), tagged with the account the call is charged to.
// Text only, no tools; with web (permission ai:web) the proxy runs a Claude backend allowed only to search the web and read public pages.
export function proxyComplete({ url = process.env.NOYAU_LLM_PROXY_URL || "http://127.0.0.1:3001/v1/chat/completions", fetchImpl = fetch } = {}) {
  return async ({ profileId, system, prompt, json, maxTokens, web = false, signal }) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-noyau-profile": profileId, "x-llm-client": "noyau/plugins", ...(web ? { "x-llm-tools": "web", "x-llm-only": "claude" } : {}) },
      body: JSON.stringify({ model: "auto", max_tokens: maxTokens, ...(json ? { response_format: { type: "json_object" } } : {}), messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }] }),
      signal,
    });
    if (!response.ok) throw new Error(`llm-proxy ${response.status}`);
    return { text: (await response.json())?.choices?.[0]?.message?.content || "" };
  };
}
