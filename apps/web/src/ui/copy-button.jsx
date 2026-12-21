// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { writeClipboard } from "../copy-text.js";
import { tr } from "../i18n.js";

const FEEDBACK_MS = 2000;

// Copy with an answer either way: over plain HTTP the browser clipboard API is missing, and a failure must show.
export function useCopy(value) {
  const [state, setState] = useState("");
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    const isCopied = await writeClipboard(String(value)).catch(() => false);
    setState(isCopied ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), FEEDBACK_MS);
  }
  return { copy, state, feedback: state === "copied" ? tr("common.copied") : state === "failed" ? tr("common.copyRefused") : "" };
}

export function CopyButton({ value, label = tr("common.copy"), className = "nya-ghost" }) {
  const { copy, state, feedback } = useCopy(value);
  return <button type="button" className={state ? `${className} ${state}` : className} onClick={copy}>{feedback || label}</button>;
}
