// SPDX-License-Identifier: AGPL-3.0-only
// Sent message the thread does not see arrive: automatic recovery (server: Enter, or resend if it never
// reached the CLI), subtle trace, and an "Unblock" button only if recovery fails (packages/shared/submit-watch.js).
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { bannerHysteresis, submitWatch } from "../../../packages/shared/submit-watch.js";

const TRACE_MS = 8000;

export function UnstickBar({ sessionId, pending, queued = 0, working = false, onUnstick, onAutoUnstick }) {
  const [now, setNow] = useState(Date.now());
  const [unconfirmed, setUnconfirmed] = useState("");
  // Why the server keeps the message: "busy" or "draft" (unsent text in the terminal).
  const [held, setHeld] = useState("");
  const [tracks, setTracks] = useState({});
  const [trace, setTrace] = useState(null);
  const [sentAt, setSentAt] = useState(0);
  const [banner, setBanner] = useState({ visible: false, stuckSince: 0, clearSince: 0 });
  const idleSince = useRef(working ? 0 : Date.now());
  const fired = useRef(new Set());
  useEffect(() => { idleSince.current = working ? 0 : Date.now(); }, [working]);
  useEffect(() => {
    const onUnconfirmed = (event) => {
      if (event.detail?.sessionId !== sessionId) return;
      // Kept by the server, which sends it once the agent reads: nothing to unblock.
      if (event.detail.waiting) setHeld(event.detail.draft ? "draft" : "busy");
      else setUnconfirmed(event.detail.text || " ");
    };
    const onResult = (event) => {
      const detail = event.detail || {};
      if (detail.sessionId !== sessionId || !detail.submitId) return;
      setTracks((old) => ({ ...old, [detail.submitId]: { ...(old[detail.submitId] || { attempts: 1 }), outcome: detail.outcome || "busy", lastAt: Date.now() } }));
      if (detail.outcome === "enter") setTrace({ text: tr("unstick.enterSentAgainAgentAutomatically"), at: Date.now() });
      if (detail.outcome === "resend") setTrace({ text: tr("unstick.messageSentAgainAgentAutomatically"), at: Date.now() });
    };
    window.addEventListener("noyau:submit-unconfirmed", onUnconfirmed);
    window.addEventListener("noyau:unstick-result", onResult);
    return () => { window.removeEventListener("noyau:submit-unconfirmed", onUnconfirmed); window.removeEventListener("noyau:unstick-result", onResult); };
  }, [sessionId]);
  useEffect(() => { setUnconfirmed(""); setHeld(""); setSentAt(0); setTracks({}); setTrace(null); setBanner({ visible: false, stuckSince: 0, clearSince: 0 }); fired.current = new Set(); }, [sessionId]);
  const waiting = (pending || []).some((item) => !item.queuedItem);
  const tracing = Boolean(trace && now - trace.at < TRACE_MS);
  useEffect(() => {
    if (!waiting && !unconfirmed && !tracing) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting, unconfirmed, tracing]);
  // Before anything else runs: cleared later, it would also erase the report of a message sent right after.
  useLayoutEffect(() => { if (!waiting) { setUnconfirmed(""); setHeld(""); } }, [waiting]);

  const decision = submitWatch(pending, { now, working, idleSince: idleSince.current, tracks, unconfirmed: Boolean(unconfirmed) });
  const { item } = decision;
  useEffect(() => {
    if (!decision.auto || !item || !onAutoUnstick || queued > 0) return;
    const attempts = (tracks[item.id]?.attempts || 0) + 1;
    const key = `${item.id}#${attempts}`;
    if (fired.current.has(key)) return;
    fired.current.add(key);
    setTracks((old) => ({ ...old, [item.id]: { attempts, lastAt: Date.now(), outcome: "" } }));
    onAutoUnstick(item.sent || item.text, item.id);
  }, [decision.auto, item?.id, tracks, onAutoUnstick, queued]);
  // No automatic recovery possible (thread without terminal, or connection lost: the queue will resend itself),
  // the button remains the only recourse.
  const stuck = decision.stuck || ((!onAutoUnstick || queued > 0) && decision.auto);
  useEffect(() => { setBanner((old) => { const next = bannerHysteresis(old, { stuck, hasItem: Boolean(item), now }); return next.visible === old.visible && next.stuckSince === old.stuckSince && next.clearSince === old.clearSince ? old : next; }); }, [stuck, item?.id, now]);

  if (held && waiting) return <div className="agent-chat-unstick-trace" role="status"><AppIcon name="refresh" size={12}/><span>{held === "draft" ? tr("unstick.waitingUnsentText") : tr("unstick.waitingAgentBusy")}</span></div>;
  if (banner.visible && item) {
    const text = item.sent || item.text || unconfirmed.trim();
    const justSent = now - sentAt < 6000;
    const seconds = Math.round((now - (item.createdAt || now)) / 1000);
    const message = decision.reason === "unconfirmed"
      ? tr("unstick.agentDidNotTakeLast")
      : `${tr("unstick.messageNotReceivedAgentS", seconds)}${tracks[item.id]?.attempts ? ` ${tr("unstick.automaticRetryDidNotWork")}` : ""}`;
    return <div className="agent-chat-held-notice agent-chat-unstick" role="status">
      <AppIcon name="refresh" size={14}/>
      <span>{message}{queued > 0 ? ` ${tr("unstick.reconnecting")}` : ""}</span>
      <button type="button" className="agent-chat-unstick-btn" disabled={!text || justSent} title={tr("unstick.pressesEnterAgainAgentResends")} onClick={() => {
        setSentAt(Date.now());
        setUnconfirmed("");
        setTracks((old) => ({ ...old, [item.id]: { attempts: 99, lastAt: Date.now(), outcome: "" } }));
        onUnstick(text);
      }}>
        <span>{justSent ? tr("unstick.enterSentAgain") : tr("unstick.unblock")}</span>
      </button>
    </div>;
  }
  if (tracing) return <div className="agent-chat-unstick-trace" role="status"><AppIcon name="refresh" size={12}/><span>{trace.text}</span></div>;
  return null;
}
