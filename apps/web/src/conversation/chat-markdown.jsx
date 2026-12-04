// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppIcon } from "../app-icon.jsx";
import { CopyBlock } from "../copy-block.jsx";
import { tr } from "../i18n.js";
import { MarkdownImage } from "../image-lightbox.jsx";
import { MarkdownBlockquote } from "../markdown-callout.jsx";
import { MarkdownTable } from "../markdown-table.jsx";
import { remarkTodoRefs, todoRefFromHref } from "../todo-refs.js";
import { useMath } from "../use-math.js";
import { useStreamFade } from "../use-stream-fade.js";

// Re-parsing Markdown on every keystroke or poll stalls long conversations.
export const ChatMarkdown = React.memo(function ChatMarkdown({ text, projectFiles, onPreview, todoRefs, onOpenTodo }) {
  const components = useMemo(() => ({
    pre: CopyBlock,
    blockquote: MarkdownBlockquote,
    table: MarkdownTable,
    img: MarkdownImage,
    a: ({ node, ...props }) => {
      const href = props.href || "";
      const ref = todoRefFromHref(href);
      if (ref && onOpenTodo) {
        return <button type="button" className="todo-ref-pill agent-chat-todo-ref" onClick={() => onOpenTodo(ref)} title={tr("conversation.openTask", ref)}>{ref}</button>;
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
      return <a {...props} target="_blank" rel="noopener noreferrer" />;
    },
  }), [projectFiles, onPreview, onOpenTodo]);

  const math = useMath(text);
  const remarkPlugins = useMemo(() => [remarkGfm, ...math.remark, [remarkTodoRefs, { known: todoRefs }]], [math.remark, todoRefs]);
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={math.rehype} skipHtml components={components}>{math.text}</ReactMarkdown>;
});

export function ReplyMarkdown({ streaming, children }) {
  const ref = useRef(null);
  useStreamFade(ref, streaming);
  return <div ref={ref} className="agent-chat-markdown" data-streaming={streaming ? "" : undefined}>{children}</div>;
}
