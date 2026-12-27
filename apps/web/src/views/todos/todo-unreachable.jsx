// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import "./todo-unreachable.css";
import { tr } from "../../i18n.js";
import { api } from "../../app/api.js";
import { activeProfileId } from "../../app/profile.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Field, TextInput } from "../../ui/field.jsx";

// The folder of the task list cannot be reached from this computer: the list is not shown empty, another place is offered.
export function TodoUnreachable({ place, canChange, onChanged }) {
  const [choosing, setChoosing] = useState(false);
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function move(key, todoFile) {
    setBusy(key);
    setError("");
    try {
      await api(`/api/profiles/${encodeURIComponent(activeProfileId())}`, { method: "PATCH", body: JSON.stringify({ todoFile, todoMountUri: "" }) });
      await onChanged();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="todo-unreachable">
      <Banner tone="warning" title={tr("todos.unreachableTitle")}>{tr("todos.unreachableText")}</Banner>
      {place && <code className="todo-unreachable-place">{place}</code>}
      {!canChange && <p className="muted">{tr("todos.unreachableAskAdmin")}</p>}
      {canChange && (choosing ? (
        <form className="todo-unreachable-form" onSubmit={(event) => { event.preventDefault(); move("choose", file.trim()); }}>
          <Field label={tr("todos.unreachablePlaceLabel")} hint={tr("todos.unreachablePlaceHint")} error={error}>
            <TextInput value={file} onChange={(event) => setFile(event.target.value)} spellCheck={false} autoFocus />
          </Field>
          <div className="todo-unreachable-actions">
            <Button variant="primary" type="submit" busy={busy === "choose"} disabled={!file.trim()}>{tr("todos.unreachableUsePlace")}</Button>
            <Button variant="ghost" onClick={() => { setChoosing(false); setError(""); }}>{tr("common.cancel")}</Button>
          </div>
        </form>
      ) : (
        <>
          <div className="todo-unreachable-actions">
            <Button variant="primary" onClick={() => setChoosing(true)}>{tr("todos.unreachableChoose")}</Button>
            <Button busy={busy === "here"} onClick={() => move("here", "")}>{tr("todos.unreachableUseHere")}</Button>
          </div>
          <p className="muted">{tr("todos.unreachableKept")}</p>
          {error && <p className="finance-error" role="alert">{error}</p>}
        </>
      ))}
    </section>
  );
}
