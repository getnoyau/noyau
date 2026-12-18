// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr } from "./i18n.js";
import "./html-render-block.css";

const MIN_HEIGHT = 90;
const MAX_INLINE_HEIGHT = 640;

// Builds a sandboxed srcDoc that adapts to dark/light theme and reports its exact content height without a resize feedback loop.
function buildSandboxedDoc(code, { id, isSvg, isLight }) {
  const bodyContent = isSvg ? `<div class="ny-svg-wrap">${code}</div>` : code;
  const fullDoc = !isSvg && /<!doctype\s+html|<html[\s>]/i.test(code);
  const resizeScript = `<script>
(function(){
  var id=${JSON.stringify(id)}, last=0, inspecting=false, box=null;
  function post(){
    var b=document.body;
    if(!b) return;
    var h=Math.ceil(b.getBoundingClientRect().height);
    if(h>0 && Math.abs(h-last)>=2){
      last=h;
      try{parent.postMessage({type:"noyau-render:height",id:id,height:h},"*");}catch(e){}
    }
  }
  function cssSel(el){
    if(!el||!el.tagName) return "";
    if(el.id) return "#"+el.id;
    var s=el.tagName.toLowerCase();
    if(typeof el.className==="string" && el.className.trim()){
      s+="."+el.className.trim().split(/\\s+/).slice(0,2).join(".");
    }
    return s;
  }
  function ensureBox(){
    if(box) return box;
    box=document.createElement("div");
    box.setAttribute("data-ny-inspect","1");
    box.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #b8ff5e;background:rgba(184,255,94,0.12);border-radius:3px;display:none;";
    document.body.appendChild(box);
    return box;
  }
  window.addEventListener("message",function(ev){
    if(ev.data && ev.data.type==="noyau-render:inspect" && ev.data.id===id){
      inspecting=Boolean(ev.data.active);
      document.documentElement.style.cursor=inspecting?"crosshair":"";
      if(!inspecting && box) box.style.display="none";
    }
  });
  document.addEventListener("mousemove",function(ev){
    if(!inspecting) return;
    var t=ev.target;
    if(!t||t.getAttribute&&t.getAttribute("data-ny-inspect")) return;
    var r=t.getBoundingClientRect(), b=ensureBox();
    b.style.left=r.left+"px";b.style.top=r.top+"px";b.style.width=r.width+"px";b.style.height=r.height+"px";b.style.display="block";
  },true);
  document.addEventListener("click",function(ev){
    if(!inspecting) return;
    var t=ev.target;
    if(!t||t.getAttribute&&t.getAttribute("data-ny-inspect")) return;
    ev.preventDefault();ev.stopPropagation();
    var r=t.getBoundingClientRect();
    var cs=window.getComputedStyle?window.getComputedStyle(t):null;
    var styles=cs?{display:cs.display,color:cs.color,background:cs.backgroundColor,fontSize:cs.fontSize,padding:cs.padding,margin:cs.margin,borderRadius:cs.borderRadius}:null;
    var txt=(t.innerText||t.textContent||"").trim().replace(/\\s+/g," ").slice(0,120);
    try{parent.postMessage({type:"noyau-render:picked",id:id,selector:cssSel(t),tag:t.tagName.toLowerCase(),text:txt,styles:styles,rect:{width:Math.round(r.width),height:Math.round(r.height)}},"*");}catch(e){}
  },true);
  if(typeof ResizeObserver!=="undefined" && document.body){new ResizeObserver(post).observe(document.body);}
  window.addEventListener("load",post);
  setTimeout(post,40);
  setTimeout(post,220);
})();
</script>`;
  const baseStyle = `<style>
:root{color-scheme:${isLight ? "light" : "dark"};--ny-bg:${isLight ? "#ffffff" : "#0e1210"};--ny-fg:${isLight ? "#111513" : "#e8ece9"};--ny-accent:#b8ff5e;}
html{margin:0;padding:0;height:auto!important;}
body{margin:0;padding:0;height:auto!important;min-height:0!important;background:transparent;color:var(--ny-fg);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow-x:hidden;}
.ny-svg-wrap{display:grid;place-items:center;padding:12px;}
.ny-svg-wrap svg{max-width:100%;height:auto;}
</style>`;
  if (fullDoc) {
    if (/<\/body>/i.test(code)) return code.replace(/<\/body>/i, `${resizeScript}</body>`);
    return `${code}${resizeScript}`;
  }
  return `<!doctype html><html data-theme="${isLight ? "light" : "dark"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${baseStyle}</head><body>${bodyContent}${resizeScript}</body></html>`;
}

export function isInteractiveVisual(lang, text) {
  const l = String(lang || "").toLowerCase();
  if (l === "html-preview" || l === "render" || l === "svg") return true;
  if (l !== "html" && l !== "htm") return false;
  return /<!doctype\s+html|<html[\s>]|<style[\s>]|<script[\s>]|<canvas[\s>]/i.test(text);
}

export function HtmlRenderBlock({ text, lang = "html", label = tr("htmlRender.interactivePreview"), initialLive = true }) {
  const id = useId();
  const [live, setLive] = useState(initialLive);
  const [expanded, setExpanded] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [picked, setPicked] = useState(null);
  const [height, setHeight] = useState(260);
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const frameRef = useRef(null);
  const fullFrameRef = useRef(null);
  const isSvg = String(lang || "").toLowerCase() === "svg";
  const isLight = typeof document !== "undefined" && document.documentElement.dataset.theme === "light";

  const srcDoc = useMemo(() => buildSandboxedDoc(text, { id, isSvg, isLight }), [text, id, isSvg, isLight]);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    const msg = { type: "noyau-render:inspect", id, active: inspecting };
    frameRef.current?.contentWindow?.postMessage(msg, "*");
    fullFrameRef.current?.contentWindow?.postMessage(msg, "*");
  }, [inspecting, id, expanded, live]);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.data?.id !== id) return;
      if (event.data?.type === "noyau-render:height") {
        const next = Number(event.data.height);
        if (Number.isFinite(next) && next > 0) {
          const cap = window.innerWidth < 760 ? 420 : MAX_INLINE_HEIGHT;
          setHeight(Math.max(MIN_HEIGHT, Math.min(cap, Math.ceil(next))));
        }
      } else if (event.data?.type === "noyau-render:picked") {
        setPicked(event.data);
        setInspecting(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [id]);

  function formatPicked(item) {
    if (!item) return "";
    const styleParts = item.styles
      ? Object.entries(item.styles).filter(([, v]) => v && v !== "0px" && v !== "rgba(0, 0, 0, 0)").map(([k, v]) => `${k}: ${v}`)
      : [];
    return [
      `Selected element in inline preview:`,
      `- Selector: \`${item.selector || item.tag}\``,
      item.rect ? `- Size: ${item.rect.width}×${item.rect.height}px` : "",
      styleParts.length ? `- Styles: ${styleParts.join("; ")}` : "",
      item.text ? `- Text: "${item.text}"` : "",
    ].filter(Boolean).join("\n");
  }

  function sendPickedToAgent() {
    const snippet = formatPicked(picked);
    if (!snippet) return;
    window.dispatchEvent(new CustomEvent("noyau:insert-prompt", { detail: { text: snippet } }));
    setPicked(null);
    setExpanded(false);
  }

  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  async function copy() {
    const ok = await writeClipboard(text).catch(() => false);
    if (ok) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <>
      <div className="ny-html-render">
        <header className="ny-html-render-bar">
          <span className="ny-html-render-label">
            <AppIcon name="eye" size={13} />
            <span>{label}</span>
          </span>
          <span className="ny-html-render-actions">
            {live && (
              <button type="button" className={inspecting ? "on" : ""} title={tr("htmlRender.inspectElement")} onClick={() => setInspecting((v) => !v)}>
                <AppIcon name="search" size={12} />
                {inspecting ? tr("htmlRender.clickElement") : tr("htmlRender.inspect")}
              </button>
            )}
            <button type="button" className={live ? "on" : ""} onClick={() => setLive((v) => !v)}>
              {live ? tr("common.code") : tr("htmlRender.preview")}
            </button>
            <button type="button" onClick={copy}>
              <AppIcon name={copied ? "check" : "copy"} size={12} />
              {copied ? tr("common.copied") : tr("common.copy")}
            </button>
            {live && (
              <button type="button" className="ny-html-render-expand" aria-label={tr("htmlRender.fullScreen")} title={tr("htmlRender.fullScreen")} onClick={() => setExpanded(true)}>
                ⤢
              </button>
            )}
          </span>
        </header>
        {live ? (
          <iframe
            ref={frameRef}
            className="ny-html-render-frame"
            title={label}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            style={{ height }}
            onLoad={() => frameRef.current?.contentWindow?.postMessage({ type: "noyau-render:inspect", id, active: inspecting }, "*")}
          />
        ) : (
          <pre className="ny-html-render-code"><code>{text}</code></pre>
        )}
        {picked && (
          <div className="ny-html-render-picked">
            <span className="ny-html-render-picked-meta">
              <code>{picked.selector || picked.tag}</code>
              {picked.rect && <small>{picked.rect.width}×{picked.rect.height}px</small>}
              {picked.styles?.fontSize && <small>{picked.styles.fontSize}</small>}
            </span>
            <span className="ny-html-render-picked-actions">
              <button type="button" className="primary" onClick={sendPickedToAgent}>{tr("htmlRender.sendToAgent")}</button>
              <button type="button" onClick={() => writeClipboard(formatPicked(picked)).catch(() => {})}>{tr("common.copy")}</button>
              <button type="button" aria-label={tr("common.close")} onClick={() => setPicked(null)}>×</button>
            </span>
          </div>
        )}
      </div>

      {expanded && (
        <div className="ny-html-render-modal" role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => { if (e.target === e.currentTarget) setExpanded(false); }}>
          <div className="ny-html-render-modal-inner">
            <header className="ny-html-render-bar">
              <span className="ny-html-render-label"><AppIcon name="eye" size={13} /><span>{label}</span></span>
              <span className="ny-html-render-actions">
                <button type="button" className={inspecting ? "on" : ""} onClick={() => setInspecting((v) => !v)}>
                  <AppIcon name="search" size={12} />{inspecting ? tr("htmlRender.clickElement") : tr("htmlRender.inspect")}
                </button>
                <button type="button" onClick={() => setExpanded(false)}>{tr("htmlRender.closeEsc")}</button>
              </span>
            </header>
            <iframe
              ref={fullFrameRef}
              className="ny-html-render-frame is-full"
              title={label}
              sandbox="allow-scripts"
              srcDoc={srcDoc}
              onLoad={() => fullFrameRef.current?.contentWindow?.postMessage({ type: "noyau-render:inspect", id, active: inspecting }, "*")}
            />
          </div>
        </div>
      )}
    </>
  );
}
