// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from "react";
import { prepareMath } from "../../../packages/shared/math-text.js";

// KaTeX (~300 KB with its fonts) is only loaded at the first message containing a formula.
const NONE = [];
let loader = null;
let loaded = null;
const loadMath = () => (loader ||= Promise.all([import("remark-math"), import("rehype-katex"), import("katex/dist/katex.min.css")])
  .then(([remarkMath, rehypeKatex]) => (loaded = {
    remark: [[remarkMath.default, { singleDollarTextMath: true }]],
    // Invalid formula: the source shows in subtle red instead of breaking the message.
    rehype: [[rehypeKatex.default, { throwOnError: false, strict: "ignore", trust: false, output: "htmlAndMathml" }]],
  }))
  .catch(() => { loader = null; return null; }));

// Text ready for ReactMarkdown and extensions to add; while KaTeX loads, the message shows as is.
export function useMath(text) {
  const prepared = useMemo(() => prepareMath(text), [text]);
  const [plugins, setPlugins] = useState(loaded);
  useEffect(() => {
    if (!prepared.math || plugins) return undefined;
    let live = true;
    loadMath().then((value) => { if (live && value) setPlugins(value); });
    return () => { live = false; };
  }, [prepared.math, plugins]);
  if (!prepared.math || !plugins) return { text, remark: NONE, rehype: NONE };
  return { text: prepared.text, remark: plugins.remark, rehype: plugins.rehype };
}
