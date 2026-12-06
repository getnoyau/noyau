// SPDX-License-Identifier: AGPL-3.0-only
import { LimitResetChip } from "./limit-reset-chip.jsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { tr } from "./i18n.js";
import { quotaTone } from "./quota-tone.js";
import { PlanBadge } from "./plan-badge.jsx";

const short = (label) => String(label || "").replace(/^(\d+)\s+([a-z])$/i, "$1$2");

// Comptes Codex ajoutés (le compte par défaut reste celui de quotas.codex) ; réservé au profil principal, silencieux sinon.
export function useCodexAccountRows(api, enabled = true) {
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    if (!enabled || !api) return undefined;
    let alive = true;
    const load = () => api("/api/codex-accounts").then((data) => { if (alive) setAccounts(Array.isArray(data?.accounts) ? data.accounts : []); }, () => {});
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [api, enabled]);
  return accounts;
}

// Une ligne par abonnement : nom, fenêtres (5 h, 7 j…) en barres. La liste défile quand les comptes sont nombreux.
// onOpen : une ligne cliquable ouvre le détail (sinon le survol promettait une action qui n'existait pas).
export function QuotaBoard({ rows, reset, onOpen }) {
  const box = useRef(null);
  const [more, setMore] = useState(false);
  const measure = () => { const node = box.current; if (node) setMore(node.scrollHeight - node.scrollTop - node.clientHeight > 4); };
  useLayoutEffect(measure, [rows.length]);
  return (
    <div ref={box} onScroll={measure} className={`quota-board${more ? " has-more" : ""}`} role="list" aria-label={tr("quota.subscriptions")}>
      {rows.map((row) => (
        <div className={`quota-board-row quota-board-${row.provider}${onOpen ? " is-clickable" : ""}`} role="listitem" key={row.key} tabIndex={onOpen ? 0 : undefined} title={onOpen ? tr("common.usageDetails", row.name) : undefined} onClick={onOpen ? () => onOpen(row) : undefined} onKeyDown={onOpen ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(row); } } : undefined}>
          <div className="quota-board-name">
            {hasEngineLogo(row.provider) ? <EngineLogo id={row.provider} size={14} className="quota-board-logo"/> : <i aria-hidden="true" />}
            <span title={row.name}>{row.name}</span>
            <PlanBadge plan={row.plan} provider={row.provider}/>
            <LimitResetChip resets={row.limitResets} provider={row.provider} compact onUsed={row.onResetUsed}/>
          </div>
          {row.windows.length ? (
            <div className="quota-board-windows">
              {row.windows.map((item) => {
                const percent = Number.isFinite(item.remainingPercent) ? Math.max(0, Math.min(100, item.remainingPercent)) : null;
                const { label, title } = item.disabled ? { label: tr("common.disabled"), title: "" } : reset(item, row);
                return (
                  <div className={`quota-board-window ${percent === null ? "" : quotaTone(percent)}`} key={item.label} title={title}>
                    <span>{short(item.label)}</span>
                    <b style={{ "--quota": percent ?? 0 }} aria-hidden="true"><em /></b>
                    <strong>{percent === null ? "—" : `${percent}%`}</strong>
                    <small>{label}</small>
                  </div>
                );
              })}
            </div>
          ) : null}
          {(!row.windows.length || row.notice || row.action) && (
            // One line: an account with no reading shows its status and action beside it, not stacked below.
            <div className="quota-board-status">
              {!row.windows.length && !row.notice && <em className="quota-board-empty" title={row.emptyHint || undefined}>{row.empty || tr("quota.readingUnavailable")}</em>}
              {row.notice && <em className="quota-account-notice" title={row.windows.length ? undefined : row.emptyHint || undefined}>{row.notice}</em>}
              {row.action && <button type="button" className="quota-board-reconnect" onClick={(event) => { event.stopPropagation(); row.action.onClick(); }} onKeyDown={(event) => event.stopPropagation()}>{row.action.label}</button>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
