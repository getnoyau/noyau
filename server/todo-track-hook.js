#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Hook UserPromptSubmit: transmet la demande a Noyau, qui la trie avec son modele local.
// L'agent ne porte plus le suivi, et son prompt n'est pas alourdi.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentContext } from "./agent-context.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const BASE = process.env.NOYAU_API_URL || process.env.NOYAU_URL || "https://127.0.0.1:4242";

async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    return {};
  }
}

function trackable(prompt) {
  const text = String(prompt || "").trim();
  // Les commandes et les messages tres courts ne decrivent ni evolution ni bug.
  return Boolean(text) && !text.startsWith("/") && !/^(?:(?:ok|merci|oui|non|salut|bonjour)[.! ]*)+$/i.test(text) && !/^tu réponds comme un modèle de complétion|^\[message inter-agent|\n\[SYSTEM\]\n/i.test(text);
}

async function main() {
  const input = await readInput();
  if (!trackable(input.prompt)) return;

  const cwd = path.resolve(input.cwd || process.cwd());
  // En bac à sable, .data est masqué : le contexte vient de l'API avec le jeton propre à l'agent.
  const { token, sessions, projects } = await agentContext({ dataDir, apiUrl: BASE, projects: true, masterToken: true });
  if (!token) return;

  // Seul un agent lance par Noyau porte NOYAU_SESSION_ID: un claude -p d'un script ou d'un timer
  // tournant dans le meme dossier n'est pas une demande du fondateur et ne doit rien rattacher au projet.
  const exact = sessions[process.env.NOYAU_SESSION_ID];
  const owner = exact ? [process.env.NOYAU_SESSION_ID, exact] : null;
  if (!owner) return;
  // Un claude -p lance depuis le terminal de l'agent herite de NOYAU_SESSION_ID: seul le CLI interactif compte.
  if (process.env.CLAUDE_CODE_ENTRYPOINT && process.env.CLAUDE_CODE_ENTRYPOINT !== "cli") return;
  const profileId = owner[1].profileId || "";
  const projectId = owner?.[1]?.projectId || null;
  // Reporting desactivable par agent et par projet: un seul « non » suffit a couper le suivi.
  if (owner?.[1]?.todoTracking === false) return;
  if (projectId && projects[projectId]?.todoTracking === false) return;

  // Noyau trie la demande avec son modele local et repond aussitot:
  // rien n'est injecte dans le prompt, le suivi ne coute donc aucun token.
  await fetch(`${BASE}/api/todos/triage`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(profileId ? { "x-noyau-profile": profileId } : {}),
    },
    body: JSON.stringify({ text: input.prompt, projectId, sessionId: owner[0] }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

main().catch(() => {});
