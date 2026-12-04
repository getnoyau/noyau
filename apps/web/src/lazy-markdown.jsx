// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";

// react-markdown and remark-gfm stay out of the entry bundle; plain text shows until they load.
const MarkdownRenderer = React.lazy(() => import("./markdown-renderer.jsx"));

export function Markdown(props) {
  return <React.Suspense fallback={<span style={{ whiteSpace: "pre-wrap" }}>{props.children}</span>}><MarkdownRenderer {...props} /></React.Suspense>;
}
