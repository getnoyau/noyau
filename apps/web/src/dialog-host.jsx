// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { Modal } from "./ui/modal.jsx";
import { tr } from "./i18n.js";

let pushDialog = null;
const queue = [];

let seq = 0;
function enqueue(entry) {
  entry.id = ++seq;
  if (pushDialog) {
    pushDialog(entry);
  } else {
    queue.push(entry);
  }
}

// Pages that render a component without the app shell (test fixtures, standalone views) have no host: use the browser's own.
const hostless = () => !pushDialog && typeof window !== "undefined" && !window.__noyauMounted;

export function noyauConfirm(message, { title = "", confirmLabel = "", cancelLabel = "", tone = "accent", rememberKey = "", rememberLabel = "" } = {}) {
  if (rememberKey) {
    try {
      if (localStorage.getItem(rememberKey) === "1") return Promise.resolve(true);
    } catch {}
  }
  if (hostless()) return Promise.resolve(window.confirm(String(message || "")));
  return new Promise((resolve) => {
    enqueue({
      kind: "confirm",
      title: title || tr("dialog.confirmation"),
      message: String(message || ""),
      confirmLabel: confirmLabel || tr("common.confirm"),
      cancelLabel: cancelLabel || tr("common.cancel"),
      tone,
      rememberKey: rememberKey || "",
      rememberLabel: rememberLabel || tr("dialog.doNotAskMeAgain"),
      resolve,
    });
  });
}

// Styled replacement for window.prompt: resolves to the text, or null when cancelled.
export function noyauPrompt(message, { title = "", value = "", placeholder = "", confirmLabel = "", cancelLabel = "", multiline = false } = {}) {
  if (hostless()) return Promise.resolve(window.prompt(String(message || ""), value));
  return new Promise((resolve) => {
    enqueue({
      kind: "prompt",
      title: title || String(message || ""),
      message: title ? String(message || "") : "",
      value: String(value ?? ""),
      placeholder,
      multiline,
      confirmLabel: confirmLabel || tr("common.ok"),
      cancelLabel: cancelLabel || tr("common.cancel"),
      tone: "accent",
      resolve,
    });
  });
}

export function noyauAlert(message, { title = "", okLabel = "", tone = "accent" } = {}) {
  return new Promise((resolve) => {
    enqueue({
      kind: "alert",
      title: title || tr("dialog.information"),
      message: String(message || ""),
      confirmLabel: okLabel || tr("common.ok"),
      tone,
      resolve: () => resolve(),
    });
  });
}

export function DialogHost() {
  const [items, setItems] = useState([]);
  const [remember, setRemember] = useState(false);
  const [text, setText] = useState("");

  useEffect(() => {
    pushDialog = (entry) => setItems((old) => [...old, entry]);
    if (queue.length) {
      const pending = queue.splice(0, queue.length);
      setItems((old) => [...old, ...pending]);
    }
    const origAlert = window.alert;
    window.alert = (message) => {
      void noyauAlert(message);
    };
    return () => {
      pushDialog = null;
      window.alert = origAlert;
    };
  }, []);

  const current = items[0] || null;

  useEffect(() => {
    setRemember(false);
    setText(current?.kind === "prompt" ? current.value : "");
  }, [current]);

  function close(accepted) {
    if (!current) return;
    if (accepted && current.rememberKey && remember) {
      try {
        localStorage.setItem(current.rememberKey, "1");
      } catch {}
    }
    setItems((old) => old.slice(1));
    if (current.kind === "prompt") current.resolve(accepted ? text : null);
    else current.resolve(current.kind === "confirm" ? Boolean(accepted) : undefined);
  }

  if (!current) return null;
  const asking = current.kind === "prompt";
  const danger = current.tone === "danger";
  const actions = [
    (current.kind === "confirm" || asking) && { key: "cancel", label: current.cancelLabel, variant: "secondary", className: "ny-dialog-cancel", onClick: () => close(false) },
    { key: "ok", label: current.confirmLabel, variant: danger ? "danger" : "primary", className: "ny-dialog-confirm", autoFocus: !asking && !danger, onClick: () => close(true) },
  ];

  return (
    <Modal key={current.id} onClose={() => close(false)} size="sm" role={asking ? "dialog" : "alertdialog"} className="ny-dialog" tone={current.tone || "accent"}
      icon={danger ? "alert" : asking ? "edit" : current.kind === "confirm" ? "swap" : "info"} title={current.title} describedBy={current.message ? "ny-dialog-message" : undefined}
      actions={actions} initialFocus={danger && !asking ? ".ny-dialog-cancel" : undefined}>
      {current.message && <p className="ny-dialog-message" id="ny-dialog-message">{current.message}</p>}
      {asking && (current.multiline
        ? <textarea className="ny-input ny-dialog-input" rows={4} value={text} placeholder={current.placeholder} aria-label={current.title} autoFocus onChange={(event) => setText(event.target.value)} />
        : <input className="ny-input ny-dialog-input" value={text} placeholder={current.placeholder} aria-label={current.title} autoFocus onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); close(true); } }} />)}
      {current.kind === "confirm" && current.rememberKey && (
        <label className="ny-modal-check ny-dialog-remember">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span>{current.rememberLabel}</span>
        </label>
      )}
    </Modal>
  );
}
