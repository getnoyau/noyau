// SPDX-License-Identifier: AGPL-3.0-only
// A playbook writes into the project's folder: a project without one gets it here, in one step, before launch.
import React, { useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

export function ProjectFolderPrompt({ api, projectId, proposals = [], onSaved }) {
  const [folder, setFolder] = useState(proposals[0] || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (event) => {
    event.preventDefault();
    if (!folder.trim()) return;
    setBusy(true); setError("");
    try {
      await api(`/api/projects/${encodeURIComponent(projectId)}`, { method: "PATCH", body: JSON.stringify({ rootPath: folder.trim() }) });
      await onSaved();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <form className="pb-fq" onSubmit={save} data-testid="playbook-folder">
    <header className="pb-fq-head"><AppIcon name="folder" size={14} /><b>{tr("playbooks.folderTitle")}</b></header>
    <p className="pb-muted">{tr(proposals.length ? "playbooks.folderProposed" : "playbooks.folderWhy")}</p>
    <div className="pb-ai-field"><div className="pb-ai-row">
      <input type="text" value={folder} onChange={(event) => setFolder(event.target.value)} aria-label={tr("playbooks.folderTitle")} placeholder="/…" list="pb-folder-proposals" spellCheck={false} data-testid="playbook-folder-path" />
      <datalist id="pb-folder-proposals">{proposals.map((item) => <option key={item} value={item} />)}</datalist>
      <button type="submit" className="primary" disabled={busy || !folder.trim()} data-testid="playbook-folder-use">{tr("playbooks.folderUse")}</button>
    </div></div>
    {error && <p className="pb-field-error" role="alert">{error}</p>}
  </form>;
}
