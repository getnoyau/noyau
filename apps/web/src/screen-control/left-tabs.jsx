// SPDX-License-Identifier: AGPL-3.0-only
// The browser tabs agents left: those that would not close, with a button to close them, and those kept for the person.
// A press always says what came of it.
import React, { useEffect, useState } from "react";
import { tr, trCount } from "../i18n.js";
import { Button } from "../ui/button.jsx";
import { publishComputer, useComputer } from "./setup-store.js";

const SAID_MS = 8000;
const WHY = {
  leavePage: "screenControl.leftTabs.asksToStay", filled: "screenControl.leftTabs.hasText", typed: "screenControl.leftTabs.hasText", used: "screenControl.leftTabs.used",
  twin: "screenControl.leftTabs.mayBeYours", person: "screenControl.leftTabs.mayBeYours", unseen: "screenControl.leftTabs.unseen",
};
const STOPPED = { locked: "screenControl.leftTabs.locked", taken: "screenControl.leftTabs.taken" };
const whyOf = (item) => tr(WHY[item.why] || "screenControl.leftTabs.unread");
const placeOf = (item) => item.sites.join(", ") || tr("common.untitled");
// The person's own word is needed: closing again would say the same.
const isTheirs = (item) => ["twin", "used", "person"].includes(item?.why);

function doneLine({ closed, gone }) {
  const done = closed ? trCount(closed, "screenControl.leftTabs.closedOne", "screenControl.leftTabs.closedMany") : gone ? "" : tr("screenControl.leftTabs.closedNone");
  return [done, gone ? trCount(gone, "screenControl.leftTabs.goneOne", "screenControl.leftTabs.goneMany") : ""].filter(Boolean).join(" · ");
}
const leftLine = ({ stopped, left }) => [stopped && tr(STOPPED[stopped]), left.length > 0 && tr("screenControl.leftTabs.remaining", left.length, placeOf(left[0]), whyOf(left[0]))].filter(Boolean).join(" ");

export function useLeftTabs(api) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const computer = useComputer();
  async function post(what, path) {
    setBusy(what);
    setError("");
    try {
      const reply = await api(`/api/screen-control/left-tabs/${path}`, { method: "POST" });
      publishComputer({ ...computer, leftTabs: reply.leftTabs });
      return reply;
    } catch (failure) {
      setError(failure.message);
      return null;
    } finally {
      setBusy("");
    }
  }
  const close = async () => {
    setResult(null);
    const reply = await post("close", "close");
    if (reply) setResult(reply.result);
    return reply?.leftTabs;
  };
  const show = async (item) => (await post(`show-${item.id}`, `${encodeURIComponent(item.id)}/show`))?.leftTabs;
  const mute = async (item) => {
    const reply = await post(`mute-${item.id}`, `${encodeURIComponent(item.id)}/mute`);
    if (reply) setResult((current) => (current?.left.length > 1 ? { ...current, left: current.left.filter((one) => one.id !== item.id) } : null));
    return reply?.leftTabs;
  };
  return { busy, error, result, close, show, mute, forget: () => { setResult(null); setError(""); } };
}

const closeText = (busy) => tr(busy === "close" ? "screenControl.leftTabs.closing" : "screenControl.leftTabs.close");

// Settings: every one of them, with its agent, its site and why it is still there.
export function LeftTabs({ api, leftTabs, onChange }) {
  const { busy, error, result, close, show, mute } = useLeftTabs(api);
  const isEmpty = !leftTabs || (!leftTabs.count && !leftTabs.kept.length);
  if (isEmpty && !result) return null;
  const then = (work) => async () => { const left = await work(); if (left) onChange(left); };
  const lines = isEmpty ? [] : [...leftTabs.stuck.map((item) => ({ ...item, text: whyOf(item), isStuck: true })), ...leftTabs.kept.map((item) => ({ ...item, text: item.why || tr("screenControl.leftTabs.keptForYou") }))];
  return (
    <article data-testid="computer-control-left-tabs">
      <div>
        <strong>{leftTabs?.count ? trCount(leftTabs.count, "screenControl.leftTabs.one", "screenControl.leftTabs.many") : tr(isEmpty ? "screenControl.leftTabs.none" : "screenControl.leftTabs.kept")}</strong>
        {leftTabs?.count > 0 && <small>{tr("screenControl.leftTabs.losesText")}</small>}
        {result && <small role="status">{[doneLine(result), result.stopped && tr(STOPPED[result.stopped])].filter(Boolean).join(" · ")}</small>}
        {error && <small className="error-text" role="alert">{error}</small>}
        <ul className="screen-off-agents">
          {lines.map((item) => (
            <li key={item.id} className="screen-left-tab">
              <span><b>{placeOf(item)}</b><small>{`${item.name || tr("common.agent")} · ${item.text}`}</small></span>
              <div>
                <Button size="sm" busy={busy === `show-${item.id}`} disabled={Boolean(busy)} onClick={then(() => show(item))}>{tr("screenControl.leftTabs.show")}</Button>
                {item.isStuck && <Button size="sm" busy={busy === `mute-${item.id}`} disabled={Boolean(busy)} onClick={then(() => mute(item))}>{tr("screenControl.leftTabs.mute")}</Button>}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {leftTabs?.count > 0 && <Button busy={busy === "close"} disabled={Boolean(busy)} onClick={then(close)}>{closeText(busy)}</Button>}
    </article>
  );
}

// Over every view, once. It stays until what came of the press was said.
export function LeftTabsCard({ api, leftTabs, isPutAside, onLater }) {
  const { busy, error, result, close, show, mute, forget } = useLeftTabs(api);
  const isOver = Boolean(result) && !result.left.length && !result.stopped && !busy;
  useEffect(() => {
    if (!isOver) return undefined;
    const timer = setTimeout(forget, SAID_MS);
    return () => clearTimeout(timer);
  }, [isOver]);
  const isTold = leftTabs?.count > 0 && !isPutAside;
  if (!result && !isTold && !busy) return null;
  const item = result ? result.left[0] : isTheirs(leftTabs?.stuck[0]) ? leftTabs.stuck[0] : null;
  const title = result ? doneLine(result) : busy === "close" ? tr("screenControl.leftTabs.closing") : trCount(leftTabs?.count || 0, "screenControl.leftTabs.one", "screenControl.leftTabs.many");
  const detail = result ? leftLine(result) : item ? `${placeOf(item)} · ${whyOf(item)}` : tr("screenControl.leftTabs.losesText");
  const later = () => { forget(); if (!isOver) onLater(); };
  const isRetry = Boolean(result?.stopped);
  return (
    <aside className="nyds-banner nyds-request nyds-left-tabs" role="status" aria-label={title} data-testid="screen-left-tabs">
      <span className="nyds-banner-text"><strong>{title}</strong>{(error || detail) && <small className={error ? "is-error" : ""}>{error || detail}</small>}</span>
      {item && !isRetry ? <>
        <button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={() => mute(item)}>{tr("screenControl.leftTabs.mute")}</button>
        <button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy)} aria-busy={busy.startsWith("show")} onClick={() => show(item)}>{tr("screenControl.leftTabs.show")}</button>
      </> : <button type="button" className="ny-btn" disabled={Boolean(busy)} onClick={later}>{tr(isOver ? "common.ok" : "computerSetup.later")}</button>}
      {!isOver && (!item || isRetry) && <button type="button" className="ny-btn ny-btn--primary" disabled={Boolean(busy)} aria-busy={busy === "close"} onClick={close} data-testid="screen-left-tabs-close">{isRetry && !busy ? tr("screenControl.leftTabs.again") : closeText(busy)}</button>}
    </aside>
  );
}
