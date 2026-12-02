// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { tr } from "../i18n.js";

export function ToolImportCard({ api }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [selectedProjects, setSelectedProjects] = useState(new Set());
  const [selectedProviders, setSelectedProviders] = useState(new Set());
  const [selectedNotes, setSelectedNotes] = useState(new Set());
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const fileRef = useRef(null);

  const loadPreview = (data) => {
    setPreview(data);
    setSelectedProjects(new Set((data.projects || []).map((p) => p.path)));
    setSelectedProviders(new Set((data.providers || []).map((p) => p.baseUrl)));
    setSelectedNotes(new Set((data.notes || []).map((_, idx) => idx)));
    setResult(null);
    setError("");
  };

  async function scanMachine() {
    setBusy(true); setError(""); setResult(null);
    try {
      const data = await api("/api/admin/import/scan", { method: "POST", body: "{}" });
      loadPreview(data);
    } catch (err) {
      setError(err.message || tr("Analyse impossible."));
    } finally {
      setBusy(false);
    }
  }

  async function onOpenWebUiFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const raw = await file.text();
      const data = await api("/api/admin/import/openwebui-json", { method: "POST", body: JSON.stringify({ raw }) });
      loadPreview(data);
    } catch (err) {
      setError(err.message || tr("Import JSON impossible."));
    } finally {
      setBusy(false);
    }
  }

  async function applyImport() {
    if (!preview) return;
    setBusy(true); setError("");
    try {
      const res = await api("/api/admin/import/apply", {
        method: "POST",
        body: JSON.stringify({
          projects: (preview.projects || []).filter((p) => selectedProjects.has(p.path)),
          providers: (preview.providers || []).filter((p) => selectedProviders.has(p.baseUrl)),
          notes: (preview.notes || []).filter((_, idx) => selectedNotes.has(idx)),
        }),
      });
      setResult(res);
      setPreview(null);
    } catch (err) {
      setError(err.message || tr("Import impossible."));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (setter, key) => setter((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const totalSelected = selectedProjects.size + selectedProviders.size + selectedNotes.size;

  return <section className="panel nyadm-card">
    <header className="nyadm-head">
      <div>
        <strong>{tr("Importer depuis un autre outil")}</strong>
        <p>{tr("Récupère projets, dépôts Git, fournisseurs /v1, prompts et archives depuis T3 Code, Open WebUI, Paseo, Claude Code ou Codex.")}</p>
      </div>
      <div className="nyadm-actions">
        <button type="button" className="ghost" disabled={busy} onClick={scanMachine}>{busy ? tr("Analyse…") : tr("Analyser cette machine")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>{tr("Importer JSON Open WebUI")}</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={onOpenWebUiFile} />
      </div>
    </header>

    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {result && <p className="nyadm-note" role="status">{tr("Import terminé : {0} projet(s), {1} fournisseur(s), {2} note(s).", result.importedProjects || 0, result.importedProviders || 0, result.importedNotes || 0)}</p>}

    {preview && <div className="nyadm-body">
      <p className="nyadm-note">
        {preview.sources?.length ? tr("Sources détectées : {0}", preview.sources.join(", ")) : tr("Aucune nouvelle configuration détectée.")}
      </p>

      {preview.projects?.length > 0 && <div style={{ marginTop: 10 }}>
        <strong>{tr("Projets ({0})", preview.projects.length)}</strong>
        {preview.projects.map((p) => <label key={p.path} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <input type="checkbox" checked={selectedProjects.has(p.path)} onChange={() => toggle(setSelectedProjects, p.path)} />
          <span><strong>{p.name}</strong> <small className="nyadm-muted">{p.path} · {p.sources.join(", ")}</small></span>
        </label>)}
      </div>}

      {preview.providers?.length > 0 && <div style={{ marginTop: 10 }}>
        <strong>{tr("Fournisseurs /v1 ({0})", preview.providers.length)}</strong>
        {preview.providers.map((p) => <label key={p.baseUrl} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <input type="checkbox" checked={selectedProviders.has(p.baseUrl)} onChange={() => toggle(setSelectedProviders, p.baseUrl)} />
          <span><strong>{p.name}</strong> <small className="nyadm-muted">{p.baseUrl}</small></span>
        </label>)}
      </div>}

      {preview.notes?.length > 0 && <div style={{ marginTop: 10 }}>
        <strong>{tr("Prompts et notes d'archive ({0})", preview.notes.length)}</strong>
        {preview.notes.slice(0, 20).map((n, idx) => <label key={idx} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <input type="checkbox" checked={selectedNotes.has(idx)} onChange={() => toggle(setSelectedNotes, idx)} />
          <span><strong>{n.title}</strong> <small className="nyadm-muted">{n.kind === "prompt" ? tr("Prompt") : tr("Archive")}</small></span>
        </label>)}
      </div>}

      {totalSelected > 0 && <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
        <button type="button" className="primary" disabled={busy} onClick={applyImport}>{busy ? tr("Import…") : tr("Importer la sélection ({0})", totalSelected)}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => setPreview(null)}>{tr("Annuler")}</button>
      </div>}
    </div>}
  </section>;
}
