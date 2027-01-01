// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { lazyPart, quietly } from "./lazy-component.jsx";

// react-markdown and remark-gfm stay out of the entry bundle; plain text shows until they load.
const PlainText = ({ children }) => <span style={{ whiteSpace: "pre-wrap" }}>{children}</span>;
const MarkdownRenderer = lazyPart(() => import("./markdown-renderer.jsx"), quietly(PlainText));

export function Markdown(props) {
  return <React.Suspense fallback={<PlainText {...props} />}><MarkdownRenderer {...props} /></React.Suspense>;
}
