// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr, trKey } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import "./terminal-menu-card.css";

const TITLES = {
  agents: trKey("terminalMenu.commandCenter"),
  resume: trKey("terminalMenu.resumeList"),
  transcript: trKey("terminalMenu.transcript"),
};
// The status in the session list follows a few seconds after the menu closed.
const STATUS_DELAY_MS = 6000;

// The engine opened a full-screen menu over its input: messages wait, one press closes it.
export function TerminalMenuCard({ api, session, onClosed, onTerminal }) {
  const [isBusy, setIsBusy] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  const [error, setError] = useState("");
  const { kind, canClose } = session.agentStatus.menu;
  useEffect(() => { setIsClosed(false); setError(""); }, [session.id, kind]);
  useEffect(() => {
    if (!isClosed) return undefined;
    const timer = setTimeout(() => setIsClosed(false), STATUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isClosed]);
  if (isClosed) return null;

  async function close() {
    setIsBusy(true);
    setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/composer`, { method: "POST" });
      setIsClosed(true);
      onClosed?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setIsBusy(false);
    }
  }

  const canPress = canClose && (session.canEdit !== false || session.canDrive);
  return <Banner tone="warning" className="terminal-menu-card" title={tr(TITLES[kind] || "terminalMenu.other")}
    action={canPress
      ? <Button size="sm" busy={isBusy} onClick={close}>{tr("terminalMenu.close")}</Button>
      : <Button size="sm" onClick={onTerminal}>{tr("terminalMenu.openTerminal")}</Button>}>
    {error || tr(canClose ? "terminalMenu.closeHint" : "terminalMenu.terminalHint", session.name)}
  </Banner>;
}
