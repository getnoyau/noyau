// SPDX-License-Identifier: AGPL-3.0-only
// Blocs déclaratifs des vues et widgets de plugins : le plugin renvoie du JSON, Noyau le nettoie puis le rend (jamais de HTML).
export const BLOCK_TYPES = ["heading", "text", "notice", "stat", "list", "button", "divider", "row", "form", "link"];
const TONES = ["default", "muted", "success", "warning", "danger"];
const FIELD_TYPES = ["text", "number", "textarea", "boolean"];
const MAX_BLOCKS = 200;

const text = (value, max = 2000) => (typeof value === "string" || typeof value === "number" ? String(value).slice(0, max) : "");
const tone = (value) => (TONES.includes(value) ? value : "default");
const actionName = (value) => (typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(value) ? value : null);
const payload = (value) => {
  try { const json = JSON.stringify(value ?? null); return json.length <= 4000 ? JSON.parse(json) : null; } catch { return null; }
};

function clean(block, depth, budget) {
  if (!block || typeof block !== "object" || budget.left <= 0) return null;
  budget.left -= 1;
  switch (block.type) {
    case "heading": return { type: "heading", text: text(block.text, 200), level: [1, 2, 3].includes(block.level) ? block.level : 2 };
    case "text": return { type: "text", text: text(block.text), tone: tone(block.tone) };
    case "notice": return { type: "notice", text: text(block.text, 500), tone: tone(block.tone) };
    case "stat": return { type: "stat", label: text(block.label, 80), value: text(block.value, 40), hint: text(block.hint, 120) };
    case "divider": return { type: "divider" };
    case "link": {
      const href = text(block.href, 500);
      return /^https:\/\//i.test(href) ? { type: "link", label: text(block.label, 120) || href, href } : null;
    }
    case "list": return { type: "list", items: (Array.isArray(block.items) ? block.items : []).slice(0, 100).map((item) => ({ title: text(item?.title, 200), subtitle: text(item?.subtitle, 300), meta: text(item?.meta, 60) })).filter((item) => item.title) };
    case "button": {
      const action = actionName(block.action);
      return action ? { type: "button", label: text(block.label, 60) || action, action, payload: payload(block.payload), style: block.style === "primary" ? "primary" : "ghost" } : null;
    }
    case "form": {
      const action = actionName(block.action);
      if (!action) return null;
      const fields = (Array.isArray(block.fields) ? block.fields : []).slice(0, 20).map((field) => {
        const key = typeof field?.key === "string" && /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(field.key) ? field.key : null;
        const type = FIELD_TYPES.includes(field?.type) ? field.type : "text";
        return key ? { key, label: text(field.label, 80) || key, type, value: type === "boolean" ? field.value === true : text(field.value, 2000), placeholder: text(field.placeholder, 120) } : null;
      }).filter(Boolean);
      return { type: "form", action, fields, submit: text(block.submit, 60) || "Envoyer" };
    }
    case "row": return depth > 0 ? null : { type: "row", children: (Array.isArray(block.children) ? block.children : []).slice(0, 6).map((child) => clean(child, depth + 1, budget)).filter(Boolean) };
    default: return null;
  }
}

// Accepte un tableau de blocs ou { title, blocks } ; renvoie toujours { title, blocks } nettoyé.
export function sanitizeBlocks(input) {
  const source = Array.isArray(input) ? { blocks: input } : input && typeof input === "object" ? input : { blocks: [] };
  const budget = { left: MAX_BLOCKS };
  return { title: text(source.title, 80), blocks: (Array.isArray(source.blocks) ? source.blocks : []).map((block) => clean(block, 0, budget)).filter(Boolean) };
}
