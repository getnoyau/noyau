// SPDX-License-Identifier: AGPL-3.0-only
// T3-inspired secret input card: lets the user provide an API key / OAuth code into a 0600 private file (24h TTL)
// instead of pasting it in plain text into the conversation history.
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";

export function SecretRequestCard({ api, sessionId, request, onSaved, onDecline }) {
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(sessionId)}/secret-input`, {
        method: "POST",
        body: JSON.stringify({ value: value.trim(), label: request.title || "" }),
      });
      setValue("");
      onSaved?.(result.prompt, request.id);
    } catch (failure) {
      setError(failure.message || tr("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="agent-chat-secret-card" onSubmit={submit} aria-label={tr("conversation.secretRequested")}>
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title">
          <AppIcon name="lock" size={15} />
          <strong>{request.title || tr("conversation.secretRequested")}</strong>
        </span>
        <span className="agent-chat-secret-badge">{tr("conversation.privateFile24h")}</span>
      </div>
      {request.url && (
        <a className="agent-chat-secret-link" href={request.url} target="_blank" rel="noreferrer">
          <span>{request.host || request.url}</span>
          <AppIcon name="external" size={13} />
        </a>
      )}
      <div className="agent-chat-secret-row">
        <div className="agent-chat-secret-input-wrap">
          <input
            type={revealed ? "text" : "password"}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={tr("conversation.pasteSecretPlaceholder")}
            aria-label={request.title || tr("conversation.secretRequested")}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="agent-chat-secret-eye"
            aria-label={revealed ? tr("common.hide") : tr("common.show")}
            onClick={() => setRevealed((prev) => !prev)}
          >
            <AppIcon name="eye" size={15} />
          </button>
        </div>
        <button type="submit" className="primary agent-chat-secret-save" disabled={busy || !value.trim()}>
          {busy ? tr("common.saving") : tr("conversation.saveSecurely")}
        </button>
        <button type="button" className="ghost agent-chat-secret-decline" disabled={busy} onClick={() => onDecline?.(request.id)}>
          {tr("conversation.decline")}
        </button>
      </div>
      {error && <p className="agent-chat-secret-error" role="alert">{error}</p>}
    </form>
  );
}
