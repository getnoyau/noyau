// SPDX-License-Identifier: AGPL-3.0-only
// Functions evaluated inside the mission page (serialized by Playwright): keep them self-contained.

export function describeElementAt({ x, y }) {
  const element = document.elementFromPoint(x, y);
  if (!element) return null;
  const selectorOf = (node) => {
    if (!node || node.nodeType !== 1) return "";
    if (node.id) return `#${CSS.escape(node.id)}`;
    const testId = node.getAttribute("data-testid");
    if (testId) return `[data-testid="${CSS.escape(testId)}"]`;
    const parts = [];
    let current = node;
    while (current && current.nodeType === 1 && current !== document.body && parts.length < 5) {
      let part = current.tagName.toLowerCase();
      const classes = typeof current.className === "string" ? current.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (classes.length) part += `.${classes.map((name) => CSS.escape(name)).join(".")}`;
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((sibling) => sibling.tagName === current.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      if (current.id) break;
      current = parent;
    }
    return parts.join(" > ");
  };
  const rect = element.getBoundingClientRect();
  return {
    selector: selectorOf(element),
    tag: element.tagName.toLowerCase(),
    role: element.getAttribute("role") || "",
    label: (element.getAttribute("aria-label") || element.getAttribute("title") || element.getAttribute("alt") || "").slice(0, 120),
    text: (element.innerText || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 200),
    rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
  };
}

// Text plus a numbered list of what can be clicked or filled, so an agent can act by selector.
export function readPageContent({ maxTextChars, maxControls }) {
  const visible = (node) => {
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(node);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  const selectorOf = (node) => {
    if (node.id) return `#${CSS.escape(node.id)}`;
    const testId = node.getAttribute("data-testid");
    if (testId) return `[data-testid="${CSS.escape(testId)}"]`;
    const name = node.getAttribute("name");
    if (name) return `${node.tagName.toLowerCase()}[name="${CSS.escape(name)}"]`;
    const label = (node.getAttribute("aria-label") || "").trim();
    if (label) return `${node.tagName.toLowerCase()}[aria-label="${CSS.escape(label)}"]`;
    const text = (node.innerText || "").trim().replace(/\s+/g, " ");
    if (text && text.length <= 60 && !text.includes('"')) return `${node.tagName.toLowerCase()}:has-text("${text}")`;
    return "";
  };
  const controls = [];
  for (const node of document.querySelectorAll("a[href], button, input, textarea, select, [role=button], [role=link], [contenteditable=true]")) {
    if (controls.length >= maxControls) break;
    if (!visible(node)) continue;
    const rect = node.getBoundingClientRect();
    controls.push({
      tag: node.tagName.toLowerCase(),
      type: node.getAttribute("type") || "",
      label: (node.getAttribute("aria-label") || node.innerText || (node.type === "password" ? "" : node.value) || node.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 80),
      href: node.tagName === "A" ? node.href : "",
      selector: selectorOf(node),
      center: { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) },
    });
  }
  const text = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
  return { title: document.title, text: text.slice(0, maxTextChars), isTruncated: text.length > maxTextChars, controls };
}

// What the bot-check detector needs: title, the start of the visible text, the start of the markup.
export function probeBotCheck() {
  return {
    title: document.title || "",
    text: (document.body?.innerText || "").slice(0, 4000),
    html: (document.documentElement?.outerHTML || "").slice(0, 200000),
  };
}

// Visible page text strictly outside editable fields (input, textarea, contenteditable, role=textbox),
// so a typed draft still sitting in a comment field is never mistaken for a published comment.
export function readNonEditableText({ maxTextChars = 200_000 } = {}) {
  const isEditable = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return true;
    if (el.isContentEditable) return true;
    const ce = el.getAttribute?.("contenteditable");
    if (ce !== null && ce !== "false") return true;
    const role = (el.getAttribute?.("role") || "").toLowerCase();
    return role === "textbox" || role === "combobox" || role === "searchbox";
  };
  const isHidden = (el) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return true;
    const rect = el.getBoundingClientRect();
    return rect.width < 1 || rect.height < 1;
  };
  const parts = [];
  let total = 0;
  const walk = (node) => {
    if (!node || total >= maxTextChars) return;
    if (node.nodeType === 3) {
      const value = node.nodeValue || "";
      if (value.trim()) {
        parts.push(value);
        total += value.length;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (isEditable(node) || isHidden(node)) return;
    for (const child of node.childNodes) walk(child);
  };
  if (document.body) walk(document.body);
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, maxTextChars);
}
