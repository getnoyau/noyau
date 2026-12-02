// SPDX-License-Identifier: AGPL-3.0-only
// Durée écoulée compacte : « 12 s », « 3 min 05 », « 1 h 02 ».
export function formatElapsed(ms, lang = "fr") {
  const total = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, "0");
  const en = lang === "en";
  if (hours) return en ? `${hours}h ${pad(minutes)}m` : `${hours} h ${pad(minutes)}`;
  if (minutes) return en ? `${minutes}m ${pad(seconds)}s` : `${minutes} min ${pad(seconds)}`;
  return en ? `${seconds}s` : `${seconds} s`;
}

// Début du tour en cours : la dernière demande envoyée si elle est récente, sinon le premier instant vu au travail.
export function turnStart(lastPromptAt, seenWorkingAt, now = Date.now(), maxAge = 6 * 3600_000) {
  const prompt = Number(new Date(lastPromptAt || 0));
  if (prompt && prompt <= now && now - prompt < maxAge && (!seenWorkingAt || prompt <= seenWorkingAt)) return prompt;
  return seenWorkingAt || now;
}
