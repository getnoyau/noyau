// SPDX-License-Identifier: AGPL-3.0-only
// Secure proxy (loopback / dev LAN only) and server discovery for the built-in browser.

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

// Opaque origin even if the proxied URL is opened top-level: a dev page must never run as Noyau.
const PREVIEW_CSP = "sandbox allow-scripts allow-forms allow-popups";
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function validateLocalPreviewUrl(rawUrl, blockedPorts = []) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) return null;
  const portNumber = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  if (blockedPorts.map(Number).includes(portNumber)) return null;
  return parsed;
}

const PICKER_SCRIPT = `
<script data-noyau-picker="1">
(() => {
  if (window.__noyauPickerInstalled) return;
  window.__noyauPickerInstalled = true;
  let active = false;
  let overlay = null;
  let label = null;
  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.setAttribute("data-noyau-picker-ui", "1");
    overlay.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #5fd38d;background:rgba(95,211,141,0.14);border-radius:3px;display:none;transition:all 50ms ease;";
    label = document.createElement("div");
    label.setAttribute("data-noyau-picker-ui", "1");
    label.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;background:#111714;color:#e8efe9;border:1px solid #5fd38d;padding:2px 6px;border-radius:4px;font:600 11px/1.3 ui-monospace,monospace;display:none;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(label);
  }
  function cssSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      const cls = typeof cur.className === "string" ? cur.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) part += "." + cls.map((c) => CSS.escape(c)).join(".");
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(cur) + 1) + ")";
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }
  function hide() {
    if (overlay) overlay.style.display = "none";
    if (label) label.style.display = "none";
  }
  window.addEventListener("message", (event) => {
    if (event.data?.type === "noyau-picker:toggle") {
      active = Boolean(event.data.active);
      if (!active) hide();
    }
  });
  document.addEventListener("mousemove", (event) => {
    if (!active) return;
    const target = event.target;
    if (!target || target.closest?.("[data-noyau-picker-ui]")) return;
    ensureOverlay();
    const r = target.getBoundingClientRect();
    overlay.style.display = "block";
    overlay.style.left = r.left + "px";
    overlay.style.top = r.top + "px";
    overlay.style.width = r.width + "px";
    overlay.style.height = r.height + "px";
    const tag = target.tagName.toLowerCase() + (target.id ? "#" + target.id : "");
    label.textContent = tag + " (" + Math.round(r.width) + "×" + Math.round(r.height) + ")";
    label.style.display = "block";
    label.style.left = Math.max(4, Math.min(window.innerWidth - 220, r.left)) + "px";
    label.style.top = (r.top > 24 ? r.top - 22 : r.bottom + 4) + "px";
  }, true);
  document.addEventListener("click", (event) => {
    if (!active) return;
    const target = event.target;
    if (!target || target.closest?.("[data-noyau-picker-ui]")) return;
    event.preventDefault();
    event.stopPropagation();
    const r = target.getBoundingClientRect();
    const cs = window.getComputedStyle ? window.getComputedStyle(target) : null;
    const styles = cs ? {
      display: cs.display,
      color: cs.color,
      background: cs.backgroundColor,
      fontSize: cs.fontSize,
      padding: cs.padding,
      margin: cs.margin,
      borderRadius: cs.borderRadius,
    } : null;
    const text = (target.innerText || target.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 140);
    window.parent.postMessage({
      type: "noyau-picker:select",
      selector: cssSelector(target),
      tag: target.tagName.toLowerCase(),
      id: target.id || "",
      classes: typeof target.className === "string" ? target.className.trim() : "",
      text,
      styles,
      rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
    }, "*");
  }, true);
})();
</script>
`;

export function injectPickerScript(html, baseUrl) {
  const baseTag = `<base href="${baseUrl.replace(/"/g, "&quot;")}">`;
  let output = String(html || "");
  if (/<head[^>]*>/i.test(output) && !/<base\b/i.test(output)) {
    output = output.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
  }
  if (/<\/body>/i.test(output)) {
    return output.replace(/<\/body>/i, `${PICKER_SCRIPT}</body>`);
  }
  return output + PICKER_SCRIPT;
}

export function registerBrowserPreviewRoutes(app, { requireAuth = (_req, _res, next) => next(), canProxy = () => false, sessionVisible = () => false, blockedPorts = [], previews, listProjectServers } = {}) {
  app.get("/api/sessions/:id/dev-servers", requireAuth, async (request, response, next) => {
    try {
      if (!sessionVisible(request, request.params.id)) return response.status(404).json({ error: "Agent not found." });
      const preview = previews?.status?.(request.params.id) || { running: false };
      const detected = listProjectServers ? await listProjectServers().catch(() => []) : [];
      response.json({ preview, servers: detected });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/browser-preview/proxy", requireAuth, async (request, response) => {
    // Loopback = this PC's private services: only the PC owner may browse them.
    if (!canProxy(request)) return response.status(403).json({ error: "Only administrators can access the preview." });
    const parsed = validateLocalPreviewUrl(request.query.url, blockedPorts);
    if (!parsed) {
      return response.status(400).json({ error: "The preview proxy only allows local URLs (localhost / 127.0.0.1)." });
    }
    try {
      const upstream = await fetch(parsed.toString(), {
        headers: { accept: request.headers.accept || "text/html,*/*" },
        redirect: "manual",
      });
      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      response.status(upstream.status);
      response.setHeader("content-type", contentType);
      response.setHeader("cache-control", "no-store");
      response.setHeader("content-security-policy", PREVIEW_CSP);
      response.setHeader("x-content-type-options", "nosniff");
      if (/text\/html/i.test(contentType)) {
        const html = await upstream.text();
        return response.send(injectPickerScript(html, `${parsed.origin}/`));
      }
      const buffer = Buffer.from(await upstream.arrayBuffer());
      return response.send(buffer);
    } catch (error) {
      response.setHeader("content-security-policy", PREVIEW_CSP);
      return response.status(502).send(`<!doctype html><html><body style="font-family:system-ui;background:#111714;color:#e8efe9;padding:24px"><h3>Local server unreachable</h3><p>${escapeHtml(error?.message || "Connection refused")}</p></body></html>`);
    }
  });
}
