// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { Modal } from "../ui/modal.jsx";
import { api } from "./api.js";

// Close an agent: explicit choice between archiving (restorable) and quitting for good.
function askCloseAgent(session) {
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent("noyau:close-agent", { detail: { session, resolve } }));
  });
}

export async function closeAgent(session) {
  const choice = await askCloseAgent(session);
  if (!choice) return false;
  if (choice === "exit") await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
  else await api(`/api/sessions/${encodeURIComponent(session.id)}/archive`, { method: "POST" });
  window.dispatchEvent(new Event("noyau:archives"));
  return true;
}

export function CloseAgentHost() {
  const [request, setRequest] = useState(null);
  useEffect(() => {
    const open = (event) => setRequest(event.detail);
    window.addEventListener("noyau:close-agent", open);
    return () => window.removeEventListener("noyau:close-agent", open);
  }, []);
  useEffect(() => {
    if (!request) return undefined;
    const onKey = (event) => { if (event.key === "Escape") answer(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!request) return null;
  function answer(choice) {
    request.resolve(choice);
    setRequest(null);
  }
  const { session } = request;
  return (
    <Modal onClose={() => answer(null)} size="sm" className="close-agent-modal" title={tr("app.close2", session.name)}
      actions={[{ key: "cancel", label: tr("common.cancel"), onClick: () => answer(null) }]}>
        <div className="close-agent-choices">
          <button type="button" className="close-agent-choice" onClick={() => answer("archive")} autoFocus>
            <strong>{" "}{tr("common.archive")}</strong>
            <span>{tr("app.agentClosesConversationStaysArchived")}</span>
          </button>
          <button type="button" className="close-agent-choice danger" onClick={() => answer("exit")}>
            <strong>{tr("app.quitCompletely")}</strong>
            <span>{tr("app.closesAgentEverythingStartedServers")}</span>
          </button>
        </div>
    </Modal>
  );
}
