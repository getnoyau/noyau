// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const GFM = [remarkGfm];

export default function MarkdownRenderer({ remarkPlugins, ...props }) {
  return <ReactMarkdown remarkPlugins={remarkPlugins ? [remarkGfm, ...remarkPlugins] : GFM} {...props} />;
}
