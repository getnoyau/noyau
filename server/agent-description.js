// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { fileURLToPath } from "node:url";

// The Noyau checkout itself, whatever its folder is called.
const NOYAU_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..").toLowerCase();

export async function suggestAgentDescription({ name = "", assistant = "", cwd = "", projectName = "", localLlm = null, llmTimeoutMs = 3000 }) {
  const n = String(name || "").trim().toLowerCase();
  const a = String(assistant || "").trim().toLowerCase();
  const c = String(cwd || "").toLowerCase();
  const p = String(projectName || "").toLowerCase();

  // 1. Heuristiques spécifiques par nom, assistant ou chemin
  if (a === "shell" || n.includes("terminal")) {
    return "Terminal shell hôte Linux pour commandes directes et maintenance locale.";
  }
  if (n.includes("scraper") || c.includes("scraper")) {
    return `Scraping, extraction automatisée et ingestion de données web${projectName ? ` pour ${projectName}` : ""}.`;
  }
  if (n.includes("mock") || n.includes("fixture")) {
    return `Simulation de données, mocks et tests de charge${projectName ? ` pour ${projectName}` : ""}.`;
  }
  if (n.includes("canva") || n.includes("visuel") || n.includes("design") || a === "claude-design") {
    return `Création et génération de visuels, templates et assets graphiques${projectName ? ` pour ${projectName}` : ""}.`;
  }
  if (n.includes("marketing") || n.includes("growth") || n.includes("seo")) {
    return `Stratégie de croissance, SEO, rédaction et campagnes d'acquisition${projectName ? ` pour ${projectName}` : ""}.`;
  }
  if (n.includes("bot") || n.includes("telegram")) {
    return `Bot de messagerie automatisé, notifications et réponses${projectName ? ` pour ${projectName}` : ""}.`;
  }
  if (n.includes("noyau") || c === NOYAU_ROOT || /\/noyau[^/]*$/.test(c)) {
    return "Développement, architecture et orchestration des agents Noyau.";
  }

  // 2. LLM local si disponible
  if (localLlm && typeof localLlm.chat === "function") {
    try {
      const prompt = `Génère une description très concise en 1 seule phrase (maximum 90 caractères) expliquant à quoi sert un agent d'IA ayant ces caractéristiques :
- Nom : ${name || assistant}
- Type : ${assistant}
- Dossier : ${cwd || "non spécifié"}
- Projet : ${projectName || "aucun"}
Réponds UNIQUEMENT la phrase de description en français, sans guillemets, sans titre.`;
      // CPU chargé : le LLM local mettait 40 s et plus, et la création de l'agent attendait.
      let timer;
      const reply = String(await Promise.race([
        localLlm.chat([
          { role: "system", content: "Tu es un assistant concis qui résume le rôle d'un agent de développement en 1 seule phrase courte (max 90 caractères)." },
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
    return `Développement et maintenance du projet ${projectName}.`;
  }
  return `Agent de développement et automatisation pour ${name || assistant}.`;
}
