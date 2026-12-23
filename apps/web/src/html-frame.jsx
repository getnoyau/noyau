// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { frameDocument, htmlDisplay, isFullDocument, pickedElement } from "./html-document.js";
import { useFramesIsolated } from "./native-frame-guard.js";
import { isNative } from "./native-mobile.js";
import "./html-frame.css";

const FRAME_URL = `${import.meta.env.BASE_URL}html-frame.html`;
// A reply still being written changes its HTML many times a second: render it again once it pauses.
const SETTLE_MS = 400;

export const isLightTheme = () => document.documentElement.dataset.theme === "light";

// Runs untrusted HTML in an opaque origin: no cookies, storage or API of Noyau. Never add allow-same-origin.
export function HtmlFrame(props) {
  const framesIsolated = useFramesIsolated();
  return htmlDisplay({ native: isNative, framesIsolated, live: true }).runs ? <SandboxedFrame {...props} /> : null;
}

function SandboxedFrame({ html, isSvg = false, fill = false, title, inspecting = false, className = "", style, onHeight, onPicked, onEscape }) {
  const isLight = isLightTheme();
  const latest = useMemo(() => frameDocument(html, { isSvg, isLight, fill }), [html, isSvg, isLight, fill]);
  const [rendered, setRendered] = useState({ document: latest, version: 0 });
  const frame = useRef(null);
  const current = useRef(null);
  current.current = { document: rendered.document, inspecting, onHeight, onPicked, onEscape };

  useEffect(() => {
    if (latest === rendered.document) return undefined;
    const timer = setTimeout(() => setRendered((old) => ({ document: latest, version: old.version + 1 })), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [latest, rendered.document]);

  // The frame's origin is opaque, so "*" is the only target that reaches it.
  const post = (message) => frame.current?.contentWindow?.postMessage(message, "*");

  useEffect(() => {
    const onMessage = (event) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const now = current.current;
      switch (event.data?.type) {
        case "noyau-frame:ready": post({ type: "noyau-frame:render", html: now.document }); break;
        case "noyau-frame:loaded": post({ type: "noyau-frame:inspect", active: now.inspecting }); break;
        case "noyau-frame:height": if (Number(event.data.height) > 0) now.onHeight?.(Math.ceil(Number(event.data.height))); break;
        case "noyau-frame:picked": if (now.inspecting) now.onPicked?.(pickedElement(event.data)); break;
        case "noyau-frame:escape": now.onEscape?.(); break;
        default:
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => { post({ type: "noyau-frame:inspect", active: inspecting }); }, [inspecting]);

  const page = !isSvg && isFullDocument(html);
  // tabIndex: lets the focus trap of a window reach the controls inside.
  return <iframe key={rendered.version} ref={frame} src={FRAME_URL} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={0}
    className={`nyhv-frame${page ? " nyhv-frame-page" : ""}${fill ? " nyhv-frame-fill" : ""}${className ? ` ${className}` : ""}`} style={style} />;
}
