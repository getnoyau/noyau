// SPDX-License-Identifier: AGPL-3.0-only
// Detects when an agent's latest reply asks the user for a secret, API key, token, or OAuth authorization code.
// Pure helper: keeps the secret out of chat history by letting the UI save it into a 0600 private file (24h TTL).
import crypto from "node:crypto";

const SECRET_ASK = new RegExp([
  // English patterns
  String.raw`\b(?:paste|enter|provide|share|send|give\s+me|reply\s+with)\s+(?:the|your|a|an)?\s*(?:oauth\s+|auth(?:orization)?\s+|access\s+|refresh\s+|personal\s+access\s+|bearer\s+|api\s+|secret\s+|private\s+|webhook\s+|signing\s+)?(?:code|token|api[\s-]?key|secret(?:\s+key)?|password|passphrase|credentials?)\b`,
  String.raw`\b(?:api[\s-]?key|oauth\s+code|authorization\s+code|access\s+token|secret\s+key|bearer\s+token)\b[\s\S]{0,80}\b(?:needed|required|please|paste|enter|provide|below|here)\b`,
  // French patterns
  String.raw`\b(?:colle[zr]?|saisi[rs]?|entre[zr]?|fourni[rs]?|donne[zr]?(?:-moi)?|envoie[zr]?(?:-moi)?)\s+(?:le|la|l['’]|ton|ta|votre|un|une)?\s*(?:code\s+(?:d['’]autorisation|oauth|de\s+connexion)|clé\s+api|cl[ée]\s+secr[èe]te|jeton|token|secret|mot\s+de\s+passe)\b`,
].join("|"), "i");

const URL_PATTERN = /https?:\/\/[^\s)>"'`]+/i;

function extractTitle(text) {
  const oauth = text.match(/\b(google\s+colab|google|github|openai|anthropic|stripe|aws|cloudflare|linear|jira|slack|discord|notion|figma)\b[\s\S]{0,40}\b(oauth\s+code|authorization\s+code|api[\s-]?key|token|secret|clé\s+api)\b/i);
  if (oauth) return `${oauth[1]} ${oauth[2]}`.replace(/\s+/g, " ").trim();
  const specific = text.match(/\b(oauth\s+code|authorization\s+code|api[\s-]?key|access\s+token|secret\s+key|code\s+d['’]autorisation|clé\s+api|jeton\s+d['’]accès)\b/i);
  if (specific) return specific[1].replace(/\s+/g, " ").trim();
  return "";
}

export function detectSecretRequest(messages = [], working = false) {
  if (working || !Array.isArray(messages) || !messages.length) return null;
  const last = messages[messages.length - 1];
  if (!last || last.direction !== "out") return null;
  const text = String(last.text || "").trim();
  if (!text || text.length > 6000) return null;
  if (!SECRET_ASK.test(text)) return null;
  const urlMatch = text.match(URL_PATTERN);
  const url = urlMatch ? urlMatch[0].replace(/[.,;:!?]+$/, "") : "";
  let host = "";
  if (url) {
    try { host = new URL(url).hostname; } catch { host = ""; }
  }
  const title = extractTitle(text);
  const id = crypto.createHash("sha1").update(`${last.at || ""}|${text.slice(0, 200)}`).digest("hex").slice(0, 12);
  return { id, title, url, host, at: last.at || null };
}
