// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { writeClipboard } from "./copy-text.js";
import "./limit-reset-chip.css";

const COMMAND = "/rate-limit-options";
const stop = (event) => event.stopPropagation();

export function LimitResetChip({ resets }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  if (!resets?.left) return null;
  const handleOpen = (event) => {
    event.stopPropagation();
    setFeedback("");
    setOpen(true);
  };
  const handleCopy = async () => {
    try { if (await writeClipboard(COMMAND)) { setFeedback(tr("common.copied")); return; } } catch { /* The command remains selectable. */ }
    setFeedback(tr("common.unableCopy"));
  };
  return <>
    <button type="button" className="limit-reset-chip" onClick={handleOpen} onKeyDown={stop} aria-haspopup="dialog">
      {resets.left === 1 ? tr("limit.1ResetAvailable") : tr("limit.resetsAvailable", resets.left)}
    </button>
    {open && <span onClick={stop} onKeyDown={stop}><Modal size="sm" title={tr("limit.claudeLimitResets")} onClose={() => setOpen(false)}
      actions={[{ label: tr("common.copyCommand"), onClick: handleCopy, variant: "secondary" }]}>
      <ul className="limit-reset-grants">{resets.grants.map((grant) => <li key={grant.id}>
        <strong>{grant.label}</strong>
        <span>{grant.usableNow ? tr("limit.readyUse") : tr("limit.notYetAvailableUse")}</span>
        {grant.endsAt && <span>{tr("limit.validUntil", new Date(grant.endsAt).toLocaleDateString(LOCALE))}</span>}
      </li>)}</ul>
      <p>{tr("limit.whenReachLimitTypeClaude", COMMAND)}</p>
      <p>{tr("limit.weeklyReset5HourWindow", "/limit-reset")}</p>
      <a className="limit-reset-link" href="https://claude.ai/settings/usage" target="_blank" rel="noopener noreferrer">{tr("limit.viewClaudeAi")}</a>
      <p role="status">{feedback}</p>
    </Modal></span>}
  </>;
}
