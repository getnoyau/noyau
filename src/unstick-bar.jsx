// SPDX-License-Identifier: AGPL-3.0-only
// Message envoyé que le fil ne voit pas arriver : reprise automatique (serveur : Entrée, ou renvoi s'il n'a jamais
// atteint le CLI), trace discrète, et bouton « Débloquer » seulement si la reprise échoue (shared/submit-watch.js).
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { bannerHysteresis, submitWatch } from "../shared/submit-watch.js";

const TRACE_MS = 8000;

export function UnstickBar({ sessionId, pending, queued = 0, working = false, onUnstick, onAutoUnstick }) {
  const [now, setNow] = useState(Date.now());
  const [unconfirmed, setUnconfirmed] = useState("");
  const [tracks, setTracks] = useState({});
  const [trace, setTrace] = useState(null);
  const [sentAt, setSentAt] = useState(0);
  const [banner, setBanner] = useState({ visible: false, stuckSince: 0, clearSince: 0 });
  const idleSince = useRef(working ? 0 : Date.now());
  const fired = useRef(new Set());
  useEffect(() => { idleSince.current = working ? 0 : Date.now(); }, [working]);
  useEffect(() => {
    const onUnconfirmed = (event) => { if (event.detail?.sessionId === sessionId) setUnconfirmed(event.detail.text || " "); };
    const onResult = (event) => {
      const detail = event.detail || {};
      if (detail.sessionId !== sessionId || !detail.submitId) return;
      setTracks((old) => ({ ...old, [detail.submitId]: { ...(old[detail.submitId] || { attempts: 1 }), outcome: detail.outcome || "busy", lastAt: Date.now() } }));
      if (detail.outcome === "enter") setTrace({ text: tr("Entrée renvoyée automatiquement à l'agent."), at: Date.now() });
      if (detail.outcome === "resend") setTrace({ text: tr("Message renvoyé automatiquement à l'agent."), at: Date.now() });
    };
    window.addEventListener("noyau:submit-unconfirmed", onUnconfirmed);
    window.addEventListener("noyau:unstick-result", onResult);
    return () => { window.removeEventListener("noyau:submit-unconfirmed", onUnconfirmed); window.removeEventListener("noyau:unstick-result", onResult); };
  }, [sessionId]);
  useEffect(() => { setUnconfirmed(""); setSentAt(0); setTracks({}); setTrace(null); setBanner({ visible: false, stuckSince: 0, clearSince: 0 }); fired.current = new Set(); }, [sessionId]);
  const waiting = (pending || []).some((item) => !item.queuedItem);
  const tracing = Boolean(trace && now - trace.at < TRACE_MS);
  useEffect(() => {
    if (!waiting && !unconfirmed && !tracing) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting, unconfirmed, tracing]);
  useEffect(() => { if (!waiting) setUnconfirmed(""); }, [waiting]);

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
  // Sans reprise automatique possible (fil sans terminal, ou connexion coupée : la file renverra l'envoi elle-même),
  // le bouton reste le seul recours.
  const stuck = decision.stuck || ((!onAutoUnstick || queued > 0) && decision.auto);
  useEffect(() => { setBanner((old) => { const next = bannerHysteresis(old, { stuck, hasItem: Boolean(item), now }); return next.visible === old.visible && next.stuckSince === old.stuckSince && next.clearSince === old.clearSince ? old : next; }); }, [stuck, item?.id, now]);

  if (banner.visible && item) {
    const text = item.sent || item.text || unconfirmed.trim();
    const justSent = now - sentAt < 6000;
    const seconds = Math.round((now - (item.createdAt || now)) / 1000);
    const message = decision.reason === "unconfirmed"
      ? tr("Le dernier envoi n'a pas été pris en compte par l'agent : le texte est resté dans sa saisie.")
      : `${tr("Message pas encore reçu par l'agent depuis {0} s.", seconds)}${tracks[item.id]?.attempts ? ` ${tr("La reprise automatique n'a pas suffi.")}` : ""}`;
    return <div className="agent-chat-held-notice agent-chat-unstick" role="status">
      <AppIcon name="refresh" size={14}/>
      <span>{message}{queued > 0 ? ` ${tr("Connexion en cours de rétablissement.")}` : ""}</span>
      <button type="button" className="agent-chat-unstick-btn" disabled={!text || justSent} title={tr("Renvoie Entrée à l'agent, ou le message s'il ne l'a jamais reçu, sans interrompre son travail")} onClick={() => {
        setSentAt(Date.now());
        setUnconfirmed("");
        setTracks((old) => ({ ...old, [item.id]: { attempts: 99, lastAt: Date.now(), outcome: "" } }));
        onUnstick(text);
      }}>
        <span>{justSent ? tr("Entrée renvoyée…") : tr("Débloquer")}</span>
      </button>
    </div>;
  }
  if (tracing) return <div className="agent-chat-unstick-trace" role="status"><AppIcon name="refresh" size={12}/><span>{trace.text}</span></div>;
  return null;
}
