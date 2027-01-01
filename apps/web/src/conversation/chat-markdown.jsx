// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppIcon } from "../app-icon.jsx";
import { CopyBlock } from "../copy-block.jsx";
import { HtmlProjectContext } from "../html-render-block.jsx";
import { tr } from "../i18n.js";
import { MarkdownImage } from "../image-lightbox.jsx";
import { MarkdownBlockquote } from "../markdown-callout.jsx";
import { MarkdownTable } from "../markdown-table.jsx";
import { remarkTodoRefs, todoRefFromHref } from "../todo-refs.js";
import { internalHref, KIND_ICON, openOwnTarget, ownTarget } from "../note-links.js";
import { useMath } from "../use-math.js";
import { useStreamFade } from "../use-stream-fade.js";
import { GFM_AS_TYPED, isFormattedMessage, remarkAsTyped, remarkKeepPositions } from "./as-typed.js";

// Allow http(s), mailto, tel, relative links, and file:/// workspace links (still blocking javascript: and data:).
function chatUrlTransform(url) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/^(https?:|mailto:|tel:|file:\/\/\/)/i.test(value) || value.startsWith("/") || value.startsWith("#") || !/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return value;
  }
  return "";
}

const TypedCodeBlock = (props) => <CopyBlock {...props} asTyped />;

// A person's message, and its preview while it is written: formatted only when that keeps every character.
export function OwnText({ text, ...markdown }) {
  const isFormatted = useMemo(() => isFormattedMessage(text), [text]);
  if (!isFormatted) return text;
  return <div className="agent-chat-markdown own"><ChatMarkdown asTyped text={text} {...markdown} /></div>;
}

// Re-parsing Markdown on every keystroke or poll stalls long conversations.
export const ChatMarkdown = React.memo(function ChatMarkdown({ text, sessionId = "", projectId = "", projectFiles, onPreview, todoRefs, onOpenTodo, asTyped = false }) {
  const components = useMemo(() => ({
    // A pasted page or diagram stays code: what a person wrote is never run or drawn.
    pre: asTyped ? TypedCodeBlock : CopyBlock,
    blockquote: MarkdownBlockquote,
    table: MarkdownTable,
    img: MarkdownImage,
    a: ({ node, ...props }) => {
      const href = props.href || "";
      const ref = todoRefFromHref(href);
      if (ref && onOpenTodo) {
        return <button type="button" className="todo-ref-pill agent-chat-todo-ref" onClick={() => onOpenTodo(ref)} title={tr("conversation.openTask", ref)}>{ref}</button>;
      }
      const target = ownTarget(href);
      if (target) {
        // A middle click, a modifier key or a long press keeps what the browser does with a link.
        const open = (event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openOwnTarget(target);
        };
        return <a href={`/${internalHref(target.kind, target.id)}`} className="agent-chat-own-link" onClick={open}><AppIcon name={target.kind === "session" ? "robot" : KIND_ICON[target.kind]} size={14} />{props.children}</a>;
      }
      const label = typeof props.children === "string" ? props.children : "";
      const matchingFile = projectFiles.find((file) => {
        if (!file?.name) return false;
        const lowerName = file.name.toLowerCase();
        // External link to a homonym (index.html, logo.png…): not the project's shared file.
        const lowerHref = href.toLowerCase().split(/[?#]/)[0];
        let decoded = lowerHref;
        try { decoded = decodeURIComponent(lowerHref); } catch {}
        const isExternal = /^[a-z][a-z0-9+.-]*:/.test(lowerHref) && !lowerHref.startsWith(location.origin.toLowerCase());
        return (!isExternal && (decoded === lowerName || decoded.endsWith(`/files/${lowerName}`))) || label.toLowerCase().trim() === lowerName;
      });
      if (matchingFile) {
        return (
          <a
            {...props}
            href={props.href || "#"}
            className="agent-chat-inline-file-link"
            onClick={(event) => { event.preventDefault(); onPreview(matchingFile); }}
            title={tr("conversation.directPreview2", matchingFile.name)}
          >
            <AppIcon name="eye" size={12} />
            {props.children}
          </a>
        );
      }
      if (/^file:\/\//i.test(href) && onPreview && sessionId) {
        let rawPath = href.replace(/^file:\/\//i, "").split(/[?#]/)[0];
        try { rawPath = decodeURIComponent(rawPath); } catch {}
        const baseName = rawPath.split("/").filter(Boolean).pop() || label || "file";
        const previewFile = {
          name: baseName,
          src: `/api/sessions/${encodeURIComponent(sessionId)}/workspace-file?path=${encodeURIComponent(rawPath)}`,
        };
        return (
          <a
            {...props}
            href="#"
            className="agent-chat-inline-file-link"
            onClick={(event) => { event.preventDefault(); onPreview(previewFile); }}
            title={tr("conversation.directPreview2", baseName)}
          >
            <AppIcon name="file" size={12} />
            {props.children}
          </a>
        );
      }
      return <a {...props} target="_blank" rel="noopener noreferrer" />;
    },
  }), [asTyped, sessionId, projectFiles, onPreview, onOpenTodo]);

  // Amounts in a person's message ("$5 and $10") are not formulas.
  const math = useMath(asTyped ? "" : text);
  const remarkPlugins = useMemo(() => [...(asTyped ? [[remarkGfm, GFM_AS_TYPED], remarkKeepPositions, remarkAsTyped] : [remarkGfm, ...math.remark]), [remarkTodoRefs, { known: todoRefs }]], [asTyped, math.remark, todoRefs]);
  return <HtmlProjectContext.Provider value={projectId}><ReactMarkdown urlTransform={chatUrlTransform} remarkPlugins={remarkPlugins} rehypePlugins={math.rehype} skipHtml components={components}>{asTyped ? text : math.text}</ReactMarkdown></HtmlProjectContext.Provider>;
});

export function ReplyMarkdown({ streaming, children }) {
  const ref = useRef(null);
  useStreamFade(ref, streaming);
  return <div ref={ref} className="agent-chat-markdown" data-streaming={streaming ? "" : undefined}>{children}</div>;
}
