// SPDX-License-Identifier: AGPL-3.0-only
import React, { useMemo } from "react";
import { hasAnsi, parseAnsi } from "../../../packages/shared/ansi.js";
import "./ansi-text.css";

const rgb = (color) => `rgb(${color.rgb.join(" ")})`;

function styleOf(style) {
  const classes = [];
  const inline = {};
  let { fg, bg } = style;
  if (style.inverse) [fg, bg] = [bg || { index: -1 }, fg || { index: -2 }];
  if (fg) { if (fg.rgb) inline.color = rgb(fg); else classes.push(fg.index === -1 ? "ny-ansi-fg-bg" : `ny-ansi-fg-${fg.index}`); }
  if (bg) { if (bg.rgb) inline.backgroundColor = rgb(bg); else classes.push(bg.index === -2 ? "ny-ansi-bg-fg" : `ny-ansi-bg-${bg.index}`); }
  if (style.bold) classes.push("ny-ansi-bold");
  if (style.dim) classes.push("ny-ansi-dim");
  if (style.italic) classes.push("ny-ansi-italic");
  if (style.underline) classes.push("ny-ansi-underline");
  if (style.strike) classes.push("ny-ansi-strike");
  return { className: classes.join(" ") || undefined, style: Object.keys(inline).length ? inline : undefined };
}

// Sortie de commande colorée comme dans un terminal, sans jamais injecter de HTML.
export function AnsiText({ text }) {
  const segments = useMemo(() => (hasAnsi(text) || /\r/.test(text || "") ? parseAnsi(text) : null), [text]);
  if (!segments) return text;
  return segments.map((segment, index) => {
    const props = styleOf(segment.style);
    return props.className || props.style ? <span key={index} {...props}>{segment.text}</span> : <React.Fragment key={index}>{segment.text}</React.Fragment>;
  });
}
