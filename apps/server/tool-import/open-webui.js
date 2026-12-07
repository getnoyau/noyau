// SPDX-License-Identifier: AGPL-3.0-only
// Open WebUI export (JSON file chosen by the user): endpoints become gateway providers, prompts and chats become notes.
function addProvider(map, { name, kind = "openai", baseUrl, models = [], source, hasApiKey = false }) {
  const cleanUrl = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
  if (map.has(cleanUrl)) return;
  map.set(cleanUrl, {
    name: String(name || new URL(cleanUrl).host).slice(0, 60),
    kind: kind === "anthropic" ? "anthropic" : "openai",
    baseUrl: cleanUrl,
    models: Array.isArray(models) ? models.map(String).filter(Boolean).slice(0, 40) : [],
    hasApiKey: Boolean(hasApiKey),
    source,
  });
}

export function parseOpenWebUiExport(raw, source = "Open WebUI") {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const providers = new Map();
  const notes = [];
  const entries = Array.isArray(data) ? data : [data].filter(Boolean);

  for (const item of entries) {
    if (!item || typeof item !== "object") continue;

    // Prompts / System instructions / Modelfiles
    if (typeof item.command === "string" && typeof item.content === "string") {
      notes.push({
        title: String(item.title || item.command).slice(0, 120),
        content: `# ${item.title || item.command}\n\n${item.content}`,
        source,
        kind: "prompt",
      });
    }
    if (item.info?.params?.system || item.params?.system) {
      const sys = item.info?.params?.system || item.params?.system;
      const title = item.info?.name || item.name || item.id || "Custom model";
      notes.push({
        title: `Prompt · ${String(title).slice(0, 100)}`,
        content: `# ${title}\n\n${String(sys)}`,
        source,
        kind: "prompt",
      });
    }

    // Endpoints / Ollama / OpenAI URLs
    const baseUrls = [
      ...(Array.isArray(item.OPENAI_API_BASE_URLS) ? item.OPENAI_API_BASE_URLS : []),
      ...(Array.isArray(item.OLLAMA_BASE_URLS) ? item.OLLAMA_BASE_URLS : []),
      item.OPENAI_API_BASE_URL,
      item.OLLAMA_BASE_URL,
      item.baseUrl,
    ].filter(Boolean);
    for (const url of baseUrls) {
      addProvider(providers, { baseUrl: String(url), source });
    }

    // Exported chats -> archive as clean Markdown notes
    const chat = item.chat || (Array.isArray(item.messages) ? item : null);
    if (chat && Array.isArray(chat.messages) && chat.messages.length > 0) {
      const title = String(item.title || chat.title || "Discussion Open WebUI").slice(0, 120);
      const body = chat.messages
        .map((m) => `### ${m.role === "assistant" ? "Assistant" : "Utilisateur"}\n\n${String(m.content || "").trim()}`)
        .join("\n\n---\n\n");
      if (body.trim()) {
        notes.push({ title, content: `# ${title}\n\n${body}`, source, kind: "chat" });
      }
    }
  }

  return {
    sources: notes.length || providers.size ? [source] : [],
    projects: [],
    providers: [...providers.values()],
    notes: notes.slice(0, 200),
  };
}
