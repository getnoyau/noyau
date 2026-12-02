// SPDX-License-Identifier: AGPL-3.0-only
const key = (value) => String(value || "").trim();
// Le CLI reformate parfois le texte (espaces, collage replie, pieces jointes): on compare le fond, pas la forme.
const loose = (value) => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const time = (value) => (typeof value === "number" ? value : Date.parse(value || ""));

function sameRequest(sent, seen) {
  const a = loose(sent); const b = loose(seen);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 2 && a.length < 16 && (b.includes(a) || a.includes(b))) return true;
  const probe = Math.min(120, a.length, b.length);
  return probe >= 16 && (b.includes(a.slice(0, probe)) || a.includes(b.slice(0, probe)));
}

// One transcript occurrence can acknowledge at most one identical queued message.
export function pendingAfterRefresh(pending, messages, now = Date.now()) {
  const counts = new Map();
  const incoming = messages.filter((message) => message.direction === "in");
  for (const message of incoming) {
    const text = key(message.text);
    counts.set(text, (counts.get(text) || 0) + 1);
  }
  const used = new Set();
  return pending.filter((item) => {
    if ((counts.get(key(item.text)) || 0) > (item.existingCount || 0)) return false;
    // Texte reformate par le CLI: un message recu apres l'envoi (10 s de marge d'horloge) qui lui correspond vaut accuse.
    const sentAt = time(item.at);
    const recent = (message) => Number.isFinite(sentAt) && time(message.at) >= sentAt - 120_000;
    // Messages envoyés pendant un tour : Claude les fusionne en un seul, qui doit les valider tous.
    const whole = loose(item.text);
    if (whole.length >= 16 && incoming.some((message) => recent(message) && loose(message.text).includes(whole) && loose(message.text).length > whole.length)) return false;
    const match = incoming.find((message) => !used.has(message) && recent(message) && sameRequest(item.text, message.text));
    if (match) { used.add(match); return false; }
    // Accusé introuvable (texte transformé par le CLI, horloge du téléphone décalée, message sorti de la fenêtre) :
    // si l'agent a répondu depuis plus de 2 min après l'envoi, le message est forcément arrivé.
    const repliedAfter = Number.isFinite(sentAt) && now - sentAt > 120_000 && messages.some((message) => message.direction === "out" && message.final !== false && time(message.at) > sentAt + 5_000);
    return !repliedAfter;
  });
}

export function mergePendingTimeline(messages, transient) {
  const time = (value) => typeof value === "number" ? value : Date.parse(value || "");
  const merged = [...messages];
  for (const item of [...transient].sort((a, b) => (time(a.at) || 0) - (time(b.at) || 0))) {
    const at = time(item.at);
    const index = Number.isFinite(at) ? merged.findIndex((message) => Number.isFinite(time(message.at)) && time(message.at) > at) : -1;
    merged.splice(index < 0 ? merged.length : index, 0, item);
  }
  return merged;
}
