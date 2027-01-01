// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr } from "./i18n.js";
import "./mermaid-block.css";

const RENDER_DELAY_MS = 250;
let loader = null;
let sequence = 0;
const loadMermaid = () => (loader ||= Promise.all([import("mermaid"), import("./mermaid-sanitize.js")]).then(([mermaid, sanitizer]) => ({ mermaid: mermaid.default, sanitizeSvg: sanitizer.sanitizeSvg }), (error) => { loader = null; throw error; }));
// Brand palette: neutral surfaces, a single green accent.
const PALETTE = {
  dark: { darkMode: true, background: "transparent", primaryColor: "#18201b", primaryBorderColor: "#4ade80", primaryTextColor: "#e6ede7", secondaryColor: "#1f2722", secondaryBorderColor: "#5b6b5f", secondaryTextColor: "#e6ede7", tertiaryColor: "#141a16", tertiaryBorderColor: "#3a463d", lineColor: "#8b978d", textColor: "#e6ede7", edgeLabelBackground: "#0f1311", clusterBkg: "#121714", clusterBorder: "#3a463d", noteBkgColor: "#1f2722", noteBorderColor: "#5b6b5f", noteTextColor: "#e6ede7", actorBkg: "#18201b", actorBorder: "#4ade80", actorTextColor: "#e6ede7", signalColor: "#c7d0c9", signalTextColor: "#e6ede7" },
  light: { background: "transparent", primaryColor: "#ecf7ee", primaryBorderColor: "#16a34a", primaryTextColor: "#16201a", secondaryColor: "#f1f3f1", secondaryBorderColor: "#9aa59d", secondaryTextColor: "#16201a", tertiaryColor: "#fafbfa", tertiaryBorderColor: "#c9d0cb", lineColor: "#5f6b62", textColor: "#16201a", edgeLabelBackground: "#f6f7f5", clusterBkg: "#f8faf8", clusterBorder: "#c9d0cb", noteBkgColor: "#f1f3f1", noteBorderColor: "#9aa59d", noteTextColor: "#16201a", actorBkg: "#ecf7ee", actorBorder: "#16a34a", actorTextColor: "#16201a", signalColor: "#3d4740", signalTextColor: "#16201a" },
};
const isLight = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "light";

export async function renderMermaid(source, light = isLight()) {
  const { mermaid, sanitizeSvg } = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
    flowchart: { htmlLabels: false, curve: "basis" },
    themeVariables: light ? PALETTE.light : PALETTE.dark,
  });
  sequence += 1;
  const { svg } = await mermaid.render(`ny-mermaid-${sequence}`, source);
  const clean = sanitizeSvg(svg);
  if (!clean) throw new Error(tr("mermaid.invalidMermaidSyntax"));
  return clean;
}

// Mermaid diagram in a reply: rendered on demand, code always reachable, readable fallback if the syntax is wrong.
export function MermaidBlock({ text }) {
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [light, setLight] = useState(isLight);
  const timer = useRef(null);
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setLight(isLight()));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { observer.disconnect(); clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    let live = true;
    const delay = setTimeout(() => {
      renderMermaid(text, light)
        .then((value) => { if (live) { setSvg(value); setError(""); } })
        .catch((reason) => { if (live) { setSvg(""); setError(String(reason?.message || reason || "").split("\n")[0].slice(0, 200)); } });
    }, RENDER_DELAY_MS);
    return () => { live = false; clearTimeout(delay); };
  }, [text, light]);
  async function copy() {
    const done = await writeClipboard(text).catch(() => false);
    setCopied(done);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }
  function enlarge() {
    window.dispatchEvent(new CustomEvent("noyau:lightbox", { detail: { images: [{ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: tr("mermaid.diagram") }], index: 0, opener: document.activeElement } }));
  }
  const code = showCode || (!svg && error);
  return <div className={`agent-chat-copy-block ny-mermaid${error ? " invalid" : ""}`}>
    <header>
      <span className="agent-chat-code-label"><AppIcon name="board" size={13}/><span>{tr("mermaid.diagram")}</span><small>Mermaid</small></span>
      <span className="agent-chat-code-actions">
        {svg && <button type="button" aria-pressed={showCode} className={showCode ? "on" : ""} onClick={() => setShowCode(!showCode)}><AppIcon name="code" size={13}/>{showCode ? tr("mermaid.diagram") : tr("common.code")}</button>}
        {svg && <button type="button" onClick={enlarge} aria-label={tr("mermaid.enlargeDiagram")} title={tr("mermaid.enlargeDiagram")}><AppIcon name="eye" size={13}/></button>}
        <button type="button" onClick={copy} className={copied ? "copied" : ""}><AppIcon name={copied ? "task" : "copy"} size={13}/>{copied ? tr("common.copied") : tr("common.copy")}</button>
      </span>
    </header>
    {error && !svg && <p className="ny-mermaid-error" role="status"><AppIcon name="alert" size={13}/>{tr("mermaid.unreadableDiagram", error || tr("mermaid.invalidMermaidSyntax"))}</p>}
    {code
      ? <pre className="ny-mermaid-code"><code>{text}</code></pre>
      : svg
        ? <div className="ny-mermaid-figure" role="img" aria-label={tr("mermaid.diagram")} dangerouslySetInnerHTML={{ __html: svg }}/>
        : <div className="ny-mermaid-loading" aria-live="polite">{tr("mermaid.renderingDiagram")}</div>}
  </div>;
}
