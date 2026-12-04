// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { ENGINE_BRANDS } from "../../../packages/shared/engine-brands.js";

// Official marks shared with the site; ACP is a wide wordmark, so app slots keep their square glyph for it.
const LOGOS = Object.fromEntries(Object.entries(ENGINE_BRANDS).filter(([id]) => id !== "acp" && id !== "antigravity"));

// Antigravity's arch (shape from Lobe Icons, MIT), filled with its four-colour gradient.
const ANTIGRAVITY = "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z";

export const hasEngineLogo = (id) => Boolean(LOGOS[id] || id === "antigravity");

// Brand colour when it reads on both themes, otherwise currentColor (Codex, Copilot, Cursor, OpenCode and Pi are monochrome).
export function EngineLogo({ id, size = 16, className = "" }) {
  const gradient = `ny-agy-${React.useId().replace(/:/g, "")}`;
  if (id === "antigravity") return <svg className={`ny-engine-logo ${className}`.trim()} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><defs><linearGradient id={gradient} x1="0.15" y1="0" x2="0.3" y2="1"><stop offset="0.05" stopColor="#FC413D"/><stop offset="0.25" stopColor="#FFE432"/><stop offset="0.42" stopColor="#00B95C"/><stop offset="0.7" stopColor="#3186FF"/></linearGradient></defs><path d={ANTIGRAVITY} fill={`url(#${gradient})`}/></svg>;
  const logo = LOGOS[id];
  if (!logo) return null;
  return <svg className={`ny-engine-logo ${className}`.trim()} width={size} height={size} viewBox={logo.viewBox} fill={logo.color || "currentColor"} aria-hidden="true" focusable="false">{logo.paths.map((p, i) => <path key={i} d={p.d} fillRule={p.evenodd ? "evenodd" : undefined} clipRule={p.evenodd ? "evenodd" : undefined}/>)}</svg>;
}
