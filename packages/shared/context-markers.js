// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Thread separators for context commands typed or launched from Noyau (/clear, /new, /compact).
const CLEAR = { codex: ["/new", "/clear"], default: ["/clear"] };

export function slashContextKind(assistant, text) {
  const command = String(text || "").trim().split(/\s/u)[0].toLowerCase();
  if (!command.startsWith("/") || String(text).trim().includes("\n")) return null;
  if (command === "/compact") return "compact";
  return (CLEAR[assistant] || CLEAR.default).includes(command) ? "clear" : null;
}

export function contextMarker(assistant, text, at = Date.now()) {
  const kind = slashContextKind(assistant, text);
  return kind ? { kind, manual: true, command: String(text).trim().slice(0, 200), at } : null;
}

export function appendContextEvent(events, event, max = 50) {
  return [...(Array.isArray(events) ? events : []), event].slice(-max);
}

// The command itself, if the transcript renders it as a message, makes way for the separator.
export function hideMarkedCommands(messages, events, windowMs = 120_000) {
  const manual = (events || []).filter((event) => event?.manual);
  if (!manual.length) return messages;
  return messages.filter((message) => {
    if (message.direction !== "in" || !/^\/(clear|new|compact)\b/iu.test(String(message.text || "").trim())) return true;
    const at = typeof message.at === "number" ? message.at : Date.parse(message.at || "");
    return !manual.some((event) => String(message.text).trim().startsWith(event.command.split(/\s/u)[0]) && Math.abs((typeof event.at === "number" ? event.at : Date.parse(event.at)) - at) < windowMs);
  });
}
