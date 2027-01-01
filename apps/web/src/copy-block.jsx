// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { FileTypeIcon } from "./file-type-icon.jsx";
import { codeLanguage, codeTitle, highlightCode, languageLabel } from "./code-highlight.js";
import { tr } from "./i18n.js";
import { MermaidBlock } from "./mermaid-block.jsx";
import { HtmlRenderBlock, isInteractiveVisual } from "./html-render-block.jsx";
import "./code-block.css";

const COPIED_MS = 2000;
const WRAP_KEY = "noyau:code-wrap";
const SHELL = new Set(["bash"]);

export function CopyBlock({ children, node, asTyped = false }) {
  const code = React.Children.toArray(children)[0];
  const text = String(code?.props?.children ?? "").replace(/\n$/, "");
  const raw = /language-(\S+)/.exec(code?.props?.className || "")?.[1] || "";
  const prose = raw === "copy";
  const baseLang = raw.split(":")[0].toLowerCase();
  const mermaid = baseLang === "mermaid";
  const isMarkdown = baseLang === "markdown" || baseLang === "md";
  const lang = prose ? "" : codeLanguage(raw);
  const title = codeTitle(raw) || codeTitle(node?.children?.[0]?.data?.meta);
  const [html, setHtml] = useState(null);
  const [mdPreview, setMdPreview] = useState(false);
  const [wrap, setWrap] = useState(() => { try { return localStorage.getItem(WRAP_KEY) === "1"; } catch { return false; } });
  const [state, setState] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    let live = true;
    setHtml(null);
    if (lang) highlightCode(text, lang).then((value) => { if (live) setHtml(value); }).catch(() => {});
    return () => { live = false; };
  }, [text, lang]);
  async function copy() {
    const done = await writeClipboard(text).catch(() => false);
    setState(done ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), COPIED_MS);
  }
  function toggleWrap() {
    setWrap((on) => { try { localStorage.setItem(WRAP_KEY, on ? "0" : "1"); } catch {} return !on; });
  }
  if (mermaid && !asTyped) return <MermaidBlock text={text}/>;
  if (!asTyped && isInteractiveVisual(baseLang, text)) {
    return <HtmlRenderBlock text={text} lang={baseLang} label={title || tr(baseLang === "svg" ? "htmlRender.svgVisual" : "htmlRender.interactivePreview")} initialLive />;
  }
  if (prose) return <div className="agent-chat-copy-block prose">
    <header><span className="agent-chat-code-label">{tr("copy.textCopy")}</span><CopyButton state={state} onCopy={copy}/></header>
    <div className="agent-chat-copy-text">{text}</div>
  </div>;
  const lines = text.split("\n").length;
  const extension = title.includes(".") ? title.split(".").pop() : "";
  const label = title || languageLabel(lang, raw.split(":")[0]) || tr("common.code");
  return <div className={`agent-chat-copy-block code${wrap ? " wrap" : ""}${lines > 3 ? " numbered" : ""}`} data-lang={lang || undefined}>
    <header>
      <span className="agent-chat-code-label" title={title || undefined}>
        {title ? <FileTypeIcon extension={extension} size={13}/> : <AppIcon name={SHELL.has(lang) ? "terminal" : "code"} size={13}/>}
        <span>{label}</span>
        {title && lang && <small>{languageLabel(lang)}</small>}
      </span>
      <span className="agent-chat-code-actions">
        {isMarkdown && (
          <button type="button" className={mdPreview ? "on" : ""} aria-pressed={mdPreview} onClick={() => setMdPreview((on) => !on)} title={mdPreview ? tr("common.showRawMarkdown") : tr("common.previewMarkdown")}>
            <AppIcon name="eye" size={13}/>
            {mdPreview ? tr("projects.raw") : tr("common.preview")}
          </button>
        )}
        {!mdPreview && <button type="button" className={wrap ? "on" : ""} aria-pressed={wrap} onClick={toggleWrap} title={wrap ? tr("copy.stopWrappingLongLines") : tr("copy.wrapLongLines")} aria-label={tr("common.wordWrap")}><AppIcon name="list" size={13}/></button>}
        <CopyButton state={state} onCopy={copy}/>
      </span>
    </header>
    {mdPreview ? (
      <div className="agent-chat-code-md-preview"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>{text}</ReactMarkdown></div>
    ) : (
      <div className="agent-chat-code-body">
        {lines > 3 && !wrap && <span className="agent-chat-code-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, index) => <span key={index}>{index + 1}</span>)}</span>}
        {html != null
          ? <pre><code className={`hljs language-${lang}`} dangerouslySetInnerHTML={{ __html: html }}/></pre>
          : <pre>{code}</pre>}
      </div>
    )}
  </div>;
}

function CopyButton({ state, onCopy }) {
  return <button type="button" onClick={onCopy} className={state}>
    <AppIcon name={state === "copied" ? "task" : "copy"} size={13}/>
    {state === "copied" ? tr("common.copied") : state === "failed" ? tr("common.copyRefused") : tr("common.copy")}
  </button>;
}
