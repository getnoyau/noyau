// SPDX-License-Identifier: AGPL-3.0-only
// Documents built from agent-written HTML: what the sandboxed frame renders and what a download contains.
const FULL_DOCUMENT = /<!doctype\s+html|<html[\s>]/i;
const PICKED_TEXT_MAX = 300;

// A sandboxed frame can reach the native bridge of the iOS and Android apps, unless the app binary blocks it (framesIsolated).
export function htmlDisplay({ native, framesIsolated = false, live }) {
  const canRun = !native || framesIsolated === true;
  return { runs: live && canRun, canRun };
}

export const isFullDocument = (code) => FULL_DOCUMENT.test(code);

// Runs inside the frame: content height, element picker, and Escape, which the app cannot hear while the frame has focus.
function frameAgent() {
  let lastHeight = 0;
  let inspecting = false;
  let box = null;
  const send = (message) => window.parent.postMessage(message, "*");
  const reportHeight = () => {
    const height = Math.ceil(document.body?.getBoundingClientRect().height || 0);
    if (height <= 0 || Math.abs(height - lastHeight) < 2) return;
    lastHeight = height;
    send({ type: "noyau-frame:height", height });
  };
  const selectorOf = (element) => {
    if (element.id) return `#${element.id}`;
    const classes = typeof element.className === "string" ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return [element.tagName.toLowerCase(), ...classes].join(".");
  };
  const outline = () => {
    if (!box) {
      box = document.createElement("div");
      box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #b8ff5e;background:rgba(184,255,94,0.12);border-radius:3px;display:none;";
      document.body.appendChild(box);
    }
    return box;
  };
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.type !== "noyau-frame:inspect") return;
    inspecting = Boolean(event.data.active);
    document.documentElement.style.cursor = inspecting ? "crosshair" : "";
    if (!inspecting && box) box.style.display = "none";
  });
  document.addEventListener("mousemove", (event) => {
    if (!inspecting || !event.target?.getBoundingClientRect) return;
    const rect = event.target.getBoundingClientRect();
    Object.assign(outline().style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, display: "block" });
  }, true);
  document.addEventListener("click", (event) => {
    const element = event.target;
    if (!inspecting || !element?.getBoundingClientRect) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    const { display, color, backgroundColor: background, fontSize, padding, margin, borderRadius } = getComputedStyle(element);
    send({
      type: "noyau-frame:picked",
      selector: selectorOf(element),
      text: (element.innerText || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120),
      styles: { display, color, background, fontSize, padding, margin, borderRadius },
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }, true);
  window.addEventListener("keydown", (event) => { if (event.key === "Escape" && !event.defaultPrevented) send({ type: "noyau-frame:escape" }); });
  if (typeof ResizeObserver !== "undefined" && document.body) new ResizeObserver(reportHeight).observe(document.body);
  window.addEventListener("load", reportHeight);
  reportHeight();
  send({ type: "noyau-frame:loaded" });
}

function wrapFragment(code, { isSvg, isLight, extraStyle = "" }) {
  const style = `:root{color-scheme:${isLight ? "light" : "dark"};--ny-bg:${isLight ? "#ffffff" : "#0e1210"};--ny-fg:${isLight ? "#111513" : "#e8ece9"};--ny-accent:${isLight ? "#3f7a10" : "#b8ff5e"};}
body{margin:0;color:var(--ny-fg);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
.ny-svg-wrap{display:grid;place-items:center;padding:12px;}
.ny-svg-wrap svg{max-width:100%;height:auto;}
${extraStyle}`;
  const body = isSvg ? `<div class="ny-svg-wrap">${code}</div>` : code;
  return `<!doctype html><html data-theme="${isLight ? "light" : "dark"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${style}</style></head><body>${body}</body></html>`;
}

// fill: the frame has its own fixed size (viewer); otherwise it takes the height of its content.
export function frameDocument(code, { isSvg = false, isLight = false, fill = false } = {}) {
  const extraStyle = fill ? "body{background:var(--ny-bg);}" : "html,body{height:auto!important;min-height:0!important;}body{overflow-x:hidden;background:transparent;}";
  const html = !isSvg && isFullDocument(code) ? code : wrapFragment(code, { isSvg, isLight, extraStyle });
  const agent = `<script>(${frameAgent})();</script>`;
  const end = html.toLowerCase().lastIndexOf("</body>");
  return end < 0 ? html + agent : html.slice(0, end) + agent + html.slice(end);
}

// A fragment gets a charset and the same base style, so the saved file looks like the preview.
export function standaloneDocument(code, { isSvg = false, isLight = false } = {}) {
  return !isSvg && isFullDocument(code) ? code : wrapFragment(code, { isSvg, isLight, extraStyle: "body{background:var(--ny-bg);}" });
}

export function documentFileName(code, title) {
  const heading = /<title[^>]*>([^<]+)<\/title>/i.exec(code)?.[1] || title || "";
  const slug = heading.replace(/\.html?$/i, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return `${slug || "preview"}.html`;
}

// The frame runs untrusted code: keep only short strings and numbers from what it reports.
export function pickedElement(data) {
  const text = (value) => String(value ?? "").slice(0, PICKED_TEXT_MAX);
  const styles = data.styles && typeof data.styles === "object" ? Object.entries(data.styles).slice(0, 10) : [];
  return {
    selector: text(data.selector),
    text: text(data.text),
    styles: Object.fromEntries(styles.map(([name, value]) => [text(name), text(value)])),
    width: Number(data.width) || 0,
    height: Number(data.height) || 0,
  };
}
