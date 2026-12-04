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
  const label = running ? tr("subagent.turnIntoNoyauAgent") : tr("subagent.continueNoyauAgent");

  const promote = async () => {
    setStep("busy");
    setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(session.id)}/subagents/${encodeURIComponent(item.id)}/promote`, { method: "POST", body: "{}" });
      setDone(result);
      setStep("done");
      window.dispatchEvent(new CustomEvent("noyau:native-navigation", { detail: { session: result.agent.sessionId } }));
    } catch (failure) {
      setError(failure?.message || tr("subagent.handoverFailed"));
      setStep("confirm");
    }
  };

  if (step === "done" && done) {
    const how = done.mode === "resume" ? tr("subagent.fullContextTakenOver", done.agent.name) : tr("subagent.taskProgressHanded", done.agent.name);
    const after = done.subagentMayFinish ? ` ${tr("subagent.originalSubagentMayStillFinish")}` : "";
    return <p className="subagent-promote-done" role="status">{how}{after}</p>;
  }

  if (step === "idle") {
    return <div className="subagent-promote"><button type="button" className="subagent-promote-open" onClick={() => setStep("confirm")}><AppIcon name="external" size={13}/><span>{label}</span></button></div>;
  }

  return <div className="subagent-promote-confirm" role="group" aria-label={label}>
    <p>{running
      ? tr("subagent.newNoyauAgentTakesOver", session.name)
      : tr("subagent.newNoyauAgentPicksUp")}</p>
    {error && <p className="subagent-promote-error" role="alert">{error}</p>}
    <div className="subagent-promote-actions">
      <button type="button" className="subagent-promote-go" disabled={step === "busy"} onClick={promote}>{step === "busy" ? tr("subagent.handingOver") : running ? tr("common.switch") : tr("common.continue")}</button>
      <button type="button" className="subagent-promote-cancel" disabled={step === "busy"} onClick={() => { setStep("idle"); setError(""); }}>{tr("common.cancel")}</button>
    </div>
  </div>;
}
