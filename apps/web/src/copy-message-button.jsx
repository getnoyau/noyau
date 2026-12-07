// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr } from "./i18n.js";

// Copies the Markdown text of a whole reply, with a visible acknowledgment for two seconds.
export function CopyMessageButton({ text }) {
  const [state, setState] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    const done = await writeClipboard(text).catch(() => false);
    setState(done ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), 2000);
  }
  const label = state === "copied" ? tr("copy.replyCopied") : state === "failed" ? tr("common.copyRefused") : tr("copy.copyReply");
  return <button type="button" className={`agent-chat-copy-message${state ? ` ${state}` : ""}`} onClick={copy} aria-label={label} title={label}>
    <AppIcon name={state === "copied" ? "check" : "copy"} size={13}/>
  </button>;
}
