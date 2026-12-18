// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { tr } from "../../i18n.js";
import { writeClipboard } from "../../copy-text.js";
import { api } from "../../app/api.js";

const COPY_FEEDBACK_MS = 2000;

// Raw Markdown editor for the underlying tasks file.
export function TodoRawView({ onApplied }) {
  const [content, setContent] = useState("");
  const [original, setOriginal] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [error, setError] = useState("");

  const loadRaw = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const response = await api("/api/todos/raw");
      setContent(response.raw || "");
      setOriginal(response.raw || "");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRaw();
  }, [loadRaw]);

  async function saveRaw() {
    setIsSaving(true);
    setError("");
    try {
      const response = await api("/api/todos/raw", {
        method: "PUT",
        body: JSON.stringify({ raw: content }),
      });
      setOriginal(content);
      onApplied?.(response);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsSaving(false);
    }
  }

  async function copyRaw() {
    await writeClipboard(content);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), COPY_FEEDBACK_MS);
  }

  return (
    <div className="todo-raw-wrap">
      <div className="todo-raw-toolbar">
        <div className="todo-raw-info">
          <span className="todo-raw-tag">{tr("todos.rawMarkdown")}</span>
          <small className="muted">{content ? content.split(/\r?\n/).length : 0}{" "}{tr("todos.lines")}{" "}{tr("todos.charCount", content.length)}</small>
          {content !== original && <b className="todo-raw-dirty">{tr("todos.modifiedNotSaved")}</b>}
        </div>
        <div className="todo-raw-actions">
          <button
            type="button"
            className="ghost"
            onClick={loadRaw}
            disabled={isLoading || isSaving}
            title={tr("todos.reloadFileServer")}
          >
            {isLoading ? "…" : tr("todos.reload")}
          </button>
          <button
            type="button"
            className="ghost"
            onClick={copyRaw}
            disabled={!content}
            title={tr("todos.copyAllMarkdown")}
          >
            {isCopied ? tr("todos.copied") : tr("todos.copy")}
          </button>
          <button
            type="button"
            className="primary"
            onClick={saveRaw}
            disabled={isSaving || content === original}
            title={tr("todos.saveChangesMarkdownFile")}
          >
            {isSaving ? tr("common.saving") : tr("todos.save")}
          </button>
        </div>
      </div>
      {error && <p className="finance-error todo-error">{error}</p>}
      <textarea
        className="todo-raw-textarea"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        placeholder={tr("todos.loadingRawMarkdownContent")}
        spellCheck={false}
      />
    </div>
  );
}
