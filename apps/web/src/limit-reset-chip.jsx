// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { LOCALE, tr } from "./i18n.js";
import { Modal, ModalButton } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { apiOnline } from "./app/api.js";
import { writeClipboard } from "./copy-text.js";
import "./limit-reset-chip.css";

const COMMAND = "/rate-limit-options";
const CODEX_USAGE_URL = "https://chatgpt.com/codex/settings/usage";
const stop = (event) => event.stopPropagation();
const OUTCOME = { reset: "limit.codexResetDone", nothingToReset: "limit.codexNothingToReset", noCredit: "limit.codexNoCredit", alreadyRedeemed: "limit.codexResetDone" };

// compact: desktop quota row, a small badge beside the plan instead of a line of its own.
// onUsed(quotas): Codex resets are redeemed from here and hand back the fresh quotas.
export function LimitResetChip({ resets, provider = "claude", compact = false, onUsed }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  if (!resets?.left) return null;
  const codex = provider === "codex";
  const text = resets.left === 1 ? tr("limit.1ResetAvailable") : tr("limit.resetsAvailable", resets.left);
  const handleOpen = (event) => {
    event.stopPropagation();
    setFeedback("");
    setOpen(true);
  };
  const handleCopy = async () => {
    try { if (await writeClipboard(COMMAND)) { setFeedback(tr("common.copied")); return; } } catch { /* The command remains selectable. */ }
    setFeedback(tr("common.unableCopy"));
  };
  const handleUse = async (creditId) => {
    setBusy(true);
    setFeedback(tr("limit.using"));
    try {
      // Online only: a reset spent later from an offline queue would land at the wrong moment.
      const result = await apiOnline("/api/quotas/codex/reset", { method: "POST", body: JSON.stringify({ creditId }) });
      setFeedback(tr(OUTCOME[result?.outcome] || "limit.codexNothingToReset"));
      if (result?.quotas) onUsed?.(result.quotas);
    } catch (error) {
      setFeedback(error.message || tr("common.error"));
    } finally {
      setBusy(false);
    }
  };
  return <>
    <button type="button" className={`limit-reset-chip${compact ? " is-compact" : ""}`} onClick={handleOpen} onKeyDown={stop} aria-haspopup="dialog" aria-label={text} title={text}>
      {compact ? <><AppIcon name="refresh" size={11}/>{resets.left}</> : text}
    </button>
    {open && <span onClick={stop} onKeyDown={stop}><Modal size="sm" title={tr(codex ? "limit.codexLimitResets" : "limit.claudeLimitResets")} onClose={() => setOpen(false)}
      actions={codex ? [] : [{ label: tr("common.copyCommand"), onClick: handleCopy, variant: "secondary" }]}>
      <ul className="limit-reset-grants">{resets.grants.map((grant) => <li key={grant.id}>
        <strong>{grant.label}</strong>
        {grant.description && <span>{grant.description}</span>}
        <span>{grant.usableNow ? tr("limit.readyUse") : tr("limit.notYetAvailableUse")}</span>
        {grant.endsAt && <span>{tr("limit.validUntil", new Date(grant.endsAt).toLocaleDateString(LOCALE))}</span>}
        {codex && grant.usableNow && <ModalButton variant="primary" className="limit-reset-use" disabled={busy} aria-busy={busy} onClick={() => handleUse(grant.id)}>{busy ? tr("limit.using") : tr("limit.useNow")}</ModalButton>}
      </li>)}</ul>
      {codex ? <p>{tr("limit.codexResetHint")}</p> : <>
        <p>{tr("limit.whenReachLimitTypeClaude", COMMAND)}</p>
        <p>{tr("limit.weeklyReset5HourWindow", "/limit-reset")}</p>
      </>}
      <a className="limit-reset-link" href={codex ? CODEX_USAGE_URL : "https://claude.ai/settings/usage"} target="_blank" rel="noopener noreferrer">{tr(codex ? "limit.viewChatGpt" : "limit.viewClaudeAi")}</a>
      <p role="status">{feedback}</p>
    </Modal></span>}
  </>;
}
