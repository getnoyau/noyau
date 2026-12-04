// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./markdown-callout.css";

const KINDS = {
  NOTE: { icon: "info", label: () => tr("common.note") },
  TIP: { icon: "check", label: () => tr("markdown.tip") },
  IMPORTANT: { icon: "bell", label: () => tr("markdown.important") },
  WARNING: { icon: "alert", label: () => tr("common.warning") },
  CAUTION: { icon: "stop", label: () => tr("markdown.caution") },
};
const MARKER = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/i;

// « > [!WARNING] » de GitHub : la première ligne du bloc de citation devient un encadré typé.
export function calloutKind(node) {
  const first = node?.children?.find((child) => child.type === "element");
  const text = first?.tagName === "p" ? first.children?.[0] : null;
  return text?.type === "text" ? MARKER.exec(text.value)?.[1]?.toUpperCase() || "" : "";
}

function stripMarker(children) {
  const items = React.Children.toArray(children);
  const index = items.findIndex((child) => React.isValidElement(child));
  if (index < 0) return children;
  const paragraph = items[index];
  const inner = React.Children.toArray(paragraph.props.children);
  if (typeof inner[0] === "string") inner[0] = inner[0].replace(MARKER, "");
  const empty = inner.every((part) => typeof part === "string" && !part.trim());
  const next = [...items];
  if (empty) next.splice(index, 1); else next[index] = React.cloneElement(paragraph, {}, ...inner);
  return next;
}

export function MarkdownBlockquote({ node, children, ...props }) {
  const kind = calloutKind(node);
  if (!kind) return <blockquote {...props}>{children}</blockquote>;
  const { icon, label } = KINDS[kind];
  return <div className={`ny-callout ${kind.toLowerCase()}`} role="note">
    <strong className="ny-callout-title"><AppIcon name={icon} size={14}/>{label()}</strong>
    {stripMarker(children)}
  </div>;
}
