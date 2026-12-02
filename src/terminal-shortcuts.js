// SPDX-License-Identifier: AGPL-3.0-only
export function shouldCopyTerminal({ event, targetInField, browserSelectionCollapsed, terminalSelection, assistant = null }) {
  const copyKey = String(event?.key || "").toLowerCase() === "c";
  const modifier = Boolean(event?.metaKey || event?.ctrlKey);
  if (!copyKey || !modifier || event?.altKey || targetInField) return false;
  if (!browserSelectionCollapsed) return false;
  if (assistant && assistant !== "shell") return true;
  return browserSelectionCollapsed && Boolean(terminalSelection);
}

