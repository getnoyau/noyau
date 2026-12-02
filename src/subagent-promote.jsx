// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import "./subagent-promote.css";

// « Basculer en agent Noyau » on one subagent: confirm in place (no browser dialog), then open the new agent.
export function SubagentPromote({ api, session, item }) {
  const [step, setStep] = useState("idle");
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);
  const running = Boolean(item.running);
  const label = running ? tr("Basculer en agent Noyau") : tr("Continuer dans un agent Noyau");

  const promote = async () => {
    setStep("busy");
    setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/subagents/${encodeURIComponent(item.id)}/promote`, { method: "POST", body: "{}" });
      setDone(result);
      setStep("done");
      window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { session: result.agent.sessionId } }));
    } catch (failure) {
      setError(failure?.message || tr("La bascule a échoué."));
      setStep("confirm");
    }
  };

  if (step === "done" && done) {
    const how = done.mode === "resume" ? tr("Contexte complet repris dans « {0} ».", done.agent.name) : tr("Tâche et avancement transmis à « {0} ».", done.agent.name);
    const after = done.subagentMayFinish ? ` ${tr("Le sous-agent d'origine peut encore finir de son côté.")}` : "";
    return <p className="subagent-promote-done" role="status">{how}{after}</p>;
  }

  if (step === "idle") {
    return <div className="subagent-promote"><button type="button" className="subagent-promote-open" onClick={() => setStep("confirm")}><AppIcon name="external" size={13}/><span>{label}</span></button></div>;
  }

  return <div className="subagent-promote-confirm" role="group" aria-label={label}>
    <p>{running
      ? tr("Un nouvel agent Noyau reprend cette sous-tâche dans le même dossier. « {0} » est prévenu de ne plus l'attendre ; le sous-agent d'origine peut encore finir de son côté.", session.name)
      : tr("Un nouvel agent Noyau repart du travail de ce sous-agent, dans le même dossier.")}</p>
    {error && <p className="subagent-promote-error" role="alert">{error}</p>}
    <div className="subagent-promote-actions">
      <button type="button" className="subagent-promote-go" disabled={step === "busy"} onClick={promote}>{step === "busy" ? tr("Bascule…") : running ? tr("Basculer") : tr("Continuer")}</button>
      <button type="button" className="subagent-promote-cancel" disabled={step === "busy"} onClick={() => { setStep("idle"); setError(""); }}>{tr("Annuler")}</button>
    </div>
  </div>;
}
