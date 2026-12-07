// SPDX-License-Identifier: AGPL-3.0-only
import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr, trCount, LOCALE } from "../../i18n.js";
import { useDismiss } from "../../use-dismiss.js";
import { noyauConfirm, noyauAlert } from "../../dialog-host.jsx";
import { api } from "../../app/api.js";
import { confirmAction } from "../../app/preferences.js";

export function formatTokens(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

export function contextLeft(session) {
  const value = Number(session.contextAdvice?.percent ?? session.usage?.contextPercent);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}

// compact: ring only, for the composer row; nothing while the window is unknown.
export function ContextControl({ session, onRefresh, compact = false }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const floating = useRef(null);
  const [place, setPlace] = useState(null);
  useDismiss(open, () => setOpen(false), ref, floating);
  // The composer row clips its overflow: compact draws the menu above the ring, outside it.
  useLayoutEffect(() => {
    if (!open || !compact) { setPlace(null); return; }
    const box = ref.current?.getBoundingClientRect();
    if (box) setPlace({ right: Math.max(8, window.innerWidth - box.right), bottom: window.innerHeight - box.top + 8 });
  }, [open, compact]);
  const advice = session.contextAdvice;
  const level = advice?.level || "ok";
  const percent = advice?.percent ?? session.usage?.contextPercent;
  if (compact && (percent === null || percent === undefined)) return null;
  return (
    <span className={`context-control${compact ? " compact" : ""}`} ref={ref}>
      <button
        type="button"
        className={`context-control-toggle ${level}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={advice?.message || tr("context.percentLeft", percent ?? "—")}
        aria-label={tr("context.percentLeft", percent ?? "—")}
      >
        <span className="agent-context-ring" style={{ "--remaining": `${contextLeft(session) ?? 0}%` }}>
          <b>{advice?.estimated || session.usage?.estimated ? "~" : ""}{percent ?? "—"}%</b>
        </span>
        {!compact && <span className="agent-context-count">
          {session.usage?.remainingTokens != null ? tr("context.tokensLeft", `${session.usage.estimated ? "~" : ""}${formatTokens(session.usage.remainingTokens)}`) : tr("common.context")}
        </span>}
      </button>
      {open && !compact && <ContextPanel session={session} onRefresh={onRefresh} onDone={() => setOpen(false)} />}
      {open && compact && createPortal(
        <div ref={floating} className="context-control-floating" style={place || { visibility: "hidden" }}>
          <ContextPanel session={session} onRefresh={onRefresh} onDone={() => setOpen(false)} />
        </div>,
        document.body,
      )}
    </span>
  );
}

// Context actions: under the gauge on desktop, or as a sub-page of the "..." menu on phone.
export function ContextPanel({ session, onRefresh, onDone, className = "context-control-menu" }) {
  const close = () => onDone?.();
  const [busy, setBusy] = useState("");
  const [audit, setAudit] = useState(null);
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState("");
  const advice = session.contextAdvice;
  const isAuditable = ["claude", "claude-design", "codex", "antigravity"].includes(session.assistant);

  async function startFresh() {
    if (!await noyauConfirm(tr("common.restartCleanContextResumesOwn", session.name), { confirmLabel: tr("common.restart") })) return;
    setBusy("fresh");
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "fresh", sessionId: session.id } }));
      await api(`/api/sessions/${session.id}/fresh`, { method: "POST" });
      close();
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function optimize(mode) {
    if (mode === "clear" && !(await confirmAction(tr("terminal.clearConversationMessagesTerminalWill", session.name)))) return;
    setBusy(mode);
    try {
      await api(`/api/sessions/${session.id}/optimize`, { method: "POST", body: JSON.stringify({ mode }) });
      if (mode === "clear") window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      close();
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function analyse() {
    setBusy("audit");
    setNote("");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit`, { method: "POST" });
      setAudit(result);
      setPicked(result.proposals.filter((item) => item.advised).map((item) => item.id));
      if (!result.proposals.length) setNote(tr("terminal.nothingUnusedFoundEverythingLoaded"));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function applyAudit() {
    setBusy("apply");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit/apply`, { method: "POST", body: JSON.stringify({ ids: picked }) });
      setNote(trCount(result.applied.length, "terminal.itemRemovedAgentTokensPer", "terminal.itemsRemovedAgentTokensPer", formatTokens(result.savedTokens), result.restarted ? tr("terminal.agentRestartedConversation") : tr("terminal.effectiveNextStart")));
      setAudit((current) => (current ? { ...current, proposals: [], revertible: true } : current));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function revertAudit() {
    setBusy("revert");
    try {
      await api(`/api/sessions/${session.id}/context-audit/revert`, { method: "POST" });
      setAudit(null);
      setNote(tr("terminal.defaultSettingsRestoredAgent"));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  const toggle = (id) => setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const savings = (audit?.proposals || []).filter((item) => picked.includes(item.id)).reduce((total, item) => total + item.savedTokens, 0);

  return (
    <div className={`${className} ${audit ? "wide" : ""}`}>
      <p className="context-control-state">
        {advice?.message || tr("terminal.contextStillRoomyNothingDo")}
        {session.usage?.remainingTokens != null
          ? <em>{session.usage.estimated ? tr("terminal.about") : ""}{new Intl.NumberFormat(LOCALE).format(session.usage.remainingTokens)}{" "}{tr("terminal.contextTokensLeft")}</em>
          : <em>{tr("terminal.remainingTokenCountUnavailableAgent")}</em>}
        {session.usage?.cost && (
          <em>{tr("terminal.costReportedAgent", new Intl.NumberFormat(LOCALE, { style: "currency", currency: session.usage.cost.currency || "USD", maximumFractionDigits: 4 }).format(session.usage.cost.amount))}</em>
        )}
      </p>
      <button className={advice?.action === "fresh" || advice?.action === "clear" ? "primary" : ""} disabled={busy === "fresh"} onClick={startFresh} title={tr("terminal.contextEmptiedThenWorkProgress")}>
        {tr("common.restartWithoutLosingAnything")}
      </button>
      <button className={advice?.action === "compact" ? "primary" : ""} disabled={busy === "compact"} onClick={() => optimize("compact")}>
        {busy === "compact" ? "…" : tr("terminal.reduceContext")}<small>{tr("terminal.summarizesConversationKeepsEssentials")}</small>
      </button>
      <button className={advice?.action === "clear" ? "primary" : ""} disabled={busy === "clear"} onClick={() => optimize("clear")}>
        {busy === "clear" ? "…" : tr("terminal.startFresh")}<small>{tr("terminal.clearsConversationAgentStartsScratch")}</small>
      </button>
      {isAuditable && (
        <button disabled={busy === "audit"} onClick={analyse}>
          {busy === "audit" ? tr("terminal.analyzing") : tr("terminal.slimDownAgent")}<small>{tr("terminal.neverUsedPluginsSkillsServers")}</small>
        </button>
      )}
      {audit?.proposals?.length > 0 && (
        <div className="context-audit">
          {audit.proposals.map((item) => (
            <label key={item.id} className={picked.includes(item.id) ? "picked" : ""}>
              <input type="checkbox" checked={picked.includes(item.id)} onChange={() => toggle(item.id)} />
              <span>
                <strong>{item.label}<b>~{formatTokens(item.savedTokens)}</b></strong>
                <small>{item.detail} · {item.reason}{item.risk === "medium" ? tr("terminal.removesOneCapability") : ""}</small>
              </span>
            </label>
          ))}
          <button className="primary" disabled={!picked.length || busy === "apply"} onClick={applyAudit}>
            {busy === "apply" ? "…" : tr("terminal.applyTokensPerTurn", formatTokens(savings))}
          </button>
        </div>
      )}
      {audit?.revertible && (
        <button disabled={busy === "revert"} onClick={revertAudit}>
          {busy === "revert" ? "…" : tr("terminal.undoSlimming")}<small>{tr("terminal.restoresRemovedPluginsSkills")}</small>
        </button>
      )}
      {note && <p className="context-control-note">{note}</p>}
    </div>
  );
}
