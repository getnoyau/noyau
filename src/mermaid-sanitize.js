// SPDX-License-Identifier: AGPL-3.0-only
import DOMPurify from "dompurify";

// Stylesheets may only style the diagram: no remote fetch, no legacy script hooks.
const UNSAFE_CSS = /@import|url\(\s*(?!["']?#)|expression\s*\(|javascript:|-moz-binding|behavior\s*:/i;

// Links may open web pages; every other reference must stay inside the diagram.
const LOCAL_OR_WEB = /^(#|https?:\/\/)/i;

let purifier = null;
function getPurifier() {
  if (purifier) return purifier;
  purifier = DOMPurify(window);
  purifier.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "style" && UNSAFE_CSS.test(node.textContent || "")) node.textContent = "";
  });
  purifier.addHook("afterSanitizeAttributes", (node) => {
    for (const name of ["href", "xlink:href"]) {
      const value = node.getAttribute(name)?.trim();
      if (!value) continue;
      const allowed = node.nodeName.toLowerCase() === "a" ? LOCAL_OR_WEB.test(value) : value.startsWith("#");
      if (!allowed) node.removeAttribute(name);
    }
    const style = node.getAttribute("style");
    if (style && UNSAFE_CSS.test(style)) node.removeAttribute("style");
  });
  return purifier;
}

// Mermaid output is re-sanitized before injection: a parser bug must not reach the DOM.
export function sanitizeSvg(svg) {
  if (typeof svg !== "string" || !svg.trim()) return "";
  return getPurifier().sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ["foreignObject"],
    // Mermaid draws node labels as HTML inside foreignObject.
    HTML_INTEGRATION_POINTS: { foreignobject: true, "annotation-xml": true },
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "link", "meta", "base", "animate", "set", "animateMotion", "animateTransform", "image", "img"],
    FORBID_ATTR: ["srcdoc", "formaction", "action", "ping"],
    WHOLE_DOCUMENT: false,
  });
}
