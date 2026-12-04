// SPDX-License-Identifier: AGPL-3.0-only
// Finds the catalog key of an English message, so clients translate it: { messageKey, params }. Shared by the server and the demo.
export function createMessageKey(EN) {
  const exact = new Map();
  const templates = [];
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const [key, text] of Object.entries(EN)) {
    if (!/\{\w+\}/.test(text)) { if (!exact.has(text)) exact.set(text, key); continue; }
    // Too little fixed text ("{0}", "{0}: {1}") would match any message.
    if (text.replace(/\{\w+\}/g, "").replace(/[\s\p{P}]/gu, "").length < 6) continue;
    const names = [];
    const pattern = text.split(/(\{\w+\})/).map((part) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      if (name === undefined) return escape(part);
      names.push(name);
      return "([\\s\\S]+?)";
    }).join("");
    templates.push({ key, names, regex: new RegExp(`^${pattern}$`) });
  }
  // Most specific first: the longest fixed text wins over a shorter, looser template.
  templates.sort((a, b) => b.regex.source.length - a.regex.source.length);

  const cache = new Map();
  return function messageKey(message) {
    const text = String(message || "");
    if (!text) return null;
    if (exact.has(text)) return { messageKey: exact.get(text) };
    if (cache.has(text)) return cache.get(text);
    let found = null;
    for (const { key, names, regex } of templates) {
      const match = regex.exec(text);
      if (!match) continue;
      found = { messageKey: key, params: Object.fromEntries(names.map((name, index) => [name, match[index + 1]])) };
      break;
    }
    if (cache.size > 500) cache.clear();
    cache.set(text, found);
    return found;
  }
}
