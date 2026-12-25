// SPDX-License-Identifier: AGPL-3.0-only
import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { UnstickBar } from "../apps/web/src/unstick-bar.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/agent-conversation.css";

if (new URLSearchParams(location.search).get("theme") === "light") { document.documentElement.dataset.theme = "light"; document.body.style.background = "#f7f8f6"; document.body.style.color = "#1d2420"; }
window.unstuck = [];
window.autos = [];
window.autoMode = "none"; // none: no auto resume possible; enter-ok: Enter is enough; enter: Enter has no effect; silent: no answer
window.everShown = false;
new MutationObserver(() => { if (document.querySelector(".agent-chat-unstick")) window.everShown = true; }).observe(document.body, { childList: true, subtree: true });
function Harness() {
  const [pending, setPending] = useState([]);
  const [working, setWorking] = useState(false);
  const [auto, setAuto] = useState(false);
  window.block = ({ ageMs = 20_000, checks = 2 } = {}) => setPending([{ id: "p0", text: "corrige le bouton", createdAt: Date.now() - ageMs, checks }]);
  window.makeOld = () => setPending([{ id: "p0", text: "corrige le bouton", createdAt: Date.now() - 20_000, checks: 2 }, { id: "p1", text: "fresh", createdAt: Date.now() }]);
  window.setWorking = setWorking;
  window.useAuto = (mode) => { window.autoMode = mode; setAuto(true); };
  window.clearPending = () => setPending([]);
  // window.onCleared: runs the instant the list is seen empty, before React's deferred effects.
  useLayoutEffect(() => { if (!pending.length) window.onCleared?.(); }, [pending]);
  const onAutoUnstick = auto ? (text, id) => {
    window.autos.push(text);
    if (window.autoMode === "silent") return;
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("noyau:unstick-result", { detail: { sessionId: "noyau-1", submitId: id, outcome: "enter" } }));
      if (window.autoMode === "enter-ok") setTimeout(() => setPending([]), 1500);
    }, 300);
  } : undefined;
  return <UnstickBar sessionId="noyau-1" pending={pending} working={working} onUnstick={(text) => window.unstuck.push(text)} onAutoUnstick={onAutoUnstick}/>;
}
createRoot(document.getElementById("root")).render(<Harness/>);
