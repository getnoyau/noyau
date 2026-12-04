// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { fileURLToPath } from "node:url";

// The Noyau checkout itself, whatever its folder is called.
const NOYAU_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..").toLowerCase();

export async function suggestAgentDescription({ name = "", assistant = "", cwd = "", projectName = "", localLlm = null, llmTimeoutMs = 3000 }) {
  const n = String(name || "").trim().toLowerCase();
  const a = String(assistant || "").trim().toLowerCase();
  const c = String(cwd || "").toLowerCase();

  // 1. Heuristics specific by name, assistant or path
  if (a === "shell" || n.includes("terminal")) {
    return "Linux host shell terminal for direct commands and local maintenance.";
  }
  if (n.includes("scraper") || c.includes("scraper")) {
    return `Web scraping, automated extraction, and data ingestion${projectName ? ` for ${projectName}` : ""}.`;
  }
  if (n.includes("mock") || n.includes("fixture")) {
    return `Data simulation, mocks, and load testing${projectName ? ` for ${projectName}` : ""}.`;
  }
  if (n.includes("canva") || n.includes("visuel") || n.includes("design") || a === "claude-design") {
    return `Creation and generation of visuals, templates, and graphic assets${projectName ? ` for ${projectName}` : ""}.`;
  }
  if (n.includes("marketing") || n.includes("growth") || n.includes("seo")) {
    return `Growth strategy, SEO, copywriting, and acquisition campaigns${projectName ? ` for ${projectName}` : ""}.`;
  }
  if (n.includes("bot") || n.includes("telegram")) {
    return `Automated messaging bot, notifications, and replies${projectName ? ` for ${projectName}` : ""}.`;
  }
  if (n.includes("noyau") || c === NOYAU_ROOT || /\/noyau[^/]*$/.test(c)) {
    return "Development, architecture, and orchestration of Noyau agents.";
  }

  // 2. Local LLM if available
  if (localLlm && typeof localLlm.chat === "function") {
    try {
      const prompt = `Generate a very concise 1-sentence description (maximum 90 characters) explaining what an AI agent with these characteristics does:
- Nom : ${name || assistant}
- Type : ${assistant}
- Folder: ${cwd || "unspecified"}
- Project: ${projectName || "none"}
Reply ONLY with the description sentence in English, no quotes, no title.`;
      // Loaded CPU: the local LLM took 40 s or more, and agent creation waited.
      let timer;
      const reply = String(await Promise.race([
        localLlm.chat([
          { role: "system", content: "You are a concise assistant that summarizes a development agent's role in 1 short sentence (max 90 characters)." },
          { role: "user", content: prompt }
        ], { maxTokens: 60, temperature: 0.2 }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("LLM local trop lent")), llmTimeoutMs); }),
      ]).finally(() => clearTimeout(timer)) || "").trim();
      const cleaned = reply.replace(/^["'«]+|["'»]+$/g, "").trim();
      if (cleaned.length >= 10 && cleaned.length <= 150) return cleaned;
    } catch {}
  }

  // 3. Fallback clair
  if (projectName) {
    return `Development and maintenance of the ${projectName} project.`;
  }
  return `Development and automation agent for ${name || assistant}.`;
}
