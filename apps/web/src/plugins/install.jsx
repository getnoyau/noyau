// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Modal } from "../ui/modal.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { Features, Permissions, PluginIcon, UnverifiedNotice, VerifiedNotice } from "./plugin-parts.jsx";

// Two-step install: the server stages the package and previews it (no plugin code runs), then the admin confirms.

const readBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

function PreviewBody({ preview, accepted, onAccept }) {
  return <div className="nyplug-preview">
    <div className="nyplug-preview-head"><PluginIcon name={preview.name} />
      <span><strong>{preview.name} <span className="nyplug-version">{preview.version}</span></strong>
        <small className="nyplug-muted">{[preview.author?.name, preview.license, preview.replaces && tr("plugins.replacesVersion", preview.replaces)].filter(Boolean).join(" · ")}</small></span></div>
    {preview.description && <p className="nyplug-muted">{preview.description}</p>}
    {preview.verified ? <VerifiedNotice /> : <UnverifiedNotice />}
    {!preview.compatible && <p className="nyadm-error" role="alert">{tr("plugins.requiresNoyau", preview.noyau)}</p>}
    {preview.warnings?.map((warning) => <small key={warning} className="nyplug-warning">{warning}</small>)}
    <section className="nyplug-section"><h3>{tr("plugins.whatItAdds")}</h3><Features features={preview.features} /></section>
    <section className="nyplug-section"><h3>{tr("plugins.requestedPermissions")}</h3><Permissions permissions={preview.permissions} />
      {preview.permissions.length > 0 && <label className="checkbox-option nyplug-accept"><input type="checkbox" checked={accepted} onChange={(event) => onAccept(event.target.checked)} />{tr("plugins.iGrantThesePermissions")}</label>}
    </section>
  </div>;
}

function usePreview(api) {
  const [preview, setPreview] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = useRef(null);
  const stage = async (body) => {
    setBusy(true); setError(""); setPreview(null); setAccepted(false);
    try { const next = (await api("/api/plugins/install/preview", { method: "POST", body: JSON.stringify(body) })).preview; token.current = next.token; setPreview(next); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const discard = () => { if (token.current) api(`/api/plugins/install/${encodeURIComponent(token.current)}`, { method: "DELETE" }).catch(() => {}); token.current = null; };
  const confirm = async () => {
    setBusy(true); setError("");
    try {
      const reply = await api("/api/plugins/install/confirm", { method: "POST", body: JSON.stringify({ token: preview.token, acceptedPermissions: preview.permissions.map((permission) => permission.id) }) });
      token.current = null;
      return reply.plugin || preview;
    } catch (failure) { setError(failure.message); return null; } finally { setBusy(false); }
  };
  const ready = Boolean(preview && preview.compatible && (accepted || !preview.permissions.length));
  return { preview, accepted, setAccepted, busy, error, stage, discard, confirm, ready };
}

// One click from the catalog: stage the signed release right away, show what it adds and asks, then install.
// A built-in plugin that was uninstalled reinstalls from the copy shipped with Noyau: no staging needed.
function useBundledPreview(api, entry) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = { ...entry, verified: true };
  const confirm = async () => {
    setBusy(true); setError("");
    try { return (await api(`/api/plugins/${encodeURIComponent(entry.id)}/install`, { method: "POST", body: JSON.stringify({ acceptedPermissions: entry.permissions.map((permission) => permission.id) }) })).plugin || entry; }
    catch (failure) { setError(failure.message); return null; } finally { setBusy(false); }
  };
  return { preview, accepted, setAccepted, busy, error, confirm, stage: async () => {}, discard: () => {}, ready: entry.compatible && (accepted || !entry.permissions.length) };
}

export function ConfirmInstall({ api, entry, onClose, onInstalled }) {
  const bundled = entry.kind === "bundled";
  const staged = usePreview(api);
  const local = useBundledPreview(api, entry);
  const flow = bundled ? local : staged;
  const update = !bundled && Boolean(entry.installed);
  useEffect(() => { if (bundled) return undefined; void staged.stage({ kind: "registry", id: entry.id }); return staged.discard; }, [entry.id]);
  const confirm = async () => { const plugin = await flow.confirm(); if (plugin) onInstalled(plugin, update); };
  return <Modal title={update ? tr("plugins.updateName", entry.name) : tr("plugins.installName", entry.name)} size="md" onClose={onClose} dismissible={!flow.busy || !flow.preview}
    className="nyplug-confirm" actions={[{ label: tr("common.cancel"), onClick: onClose, dismiss: true }, { label: update ? tr("plugins.update") : tr("common.install"), variant: "primary", disabled: !flow.ready || flow.busy, busy: flow.busy && Boolean(flow.preview), onClick: confirm }]}>
    {flow.preview ? <PreviewBody preview={flow.preview} accepted={flow.accepted} onAccept={flow.setAccepted} />
      : !flow.error && <Skeleton kind="list" count={3} label={tr("common.scanning")} />}
    {flow.error && <p className="nyadm-error" role="alert">{flow.error}</p>}
  </Modal>;
}

// Installing from a Git repository, a .tgz archive or a server folder (unverified sources).
export function InstallFromSource({ api, onClose, onInstalled }) {
  const flow = usePreview(api);
  const [kind, setKind] = useState("git");
  const [value, setValue] = useState("");
  const [file, setFile] = useState(null);
  useEffect(() => flow.discard, []);
  const analyse = async (event) => {
    event?.preventDefault();
    const body = kind === "archive" ? { kind, name: file?.name, data: file ? await readBase64(file) : "" } : kind === "git" ? { kind, url: value.trim() } : { kind, path: value.trim() };
    await flow.stage(body);
  };
  const confirm = async () => { const plugin = await flow.confirm(); if (plugin) onInstalled(plugin, false); };
  const sources = [{ value: "git", label: tr("plugins.gitRepositoryHttps") }, { value: "archive", label: tr("plugins.tgzArchive") }, { value: "folder", label: tr("plugins.folderServer") }];
  return <Modal title={tr("plugins.installFromSource")} description={flow.preview ? null : tr("plugins.installFromSourceHint")} size="md" onClose={onClose} as={flow.preview ? "section" : "form"} onSubmit={flow.preview ? undefined : analyse}
    actions={flow.preview
      ? [{ label: tr("common.cancel"), onClick: onClose, dismiss: true }, { label: tr("common.install"), variant: "primary", disabled: !flow.ready || flow.busy, busy: flow.busy, onClick: confirm }]
      : [{ label: tr("common.cancel"), onClick: onClose, dismiss: true }, { label: flow.busy ? tr("common.scanning") : tr("plugins.analyze"), variant: "primary", type: "submit", disabled: flow.busy || (kind === "archive" ? !file : !value.trim()) }]}>
    {flow.preview ? <PreviewBody preview={flow.preview} accepted={flow.accepted} onAccept={flow.setAccepted} /> : <div className="nyplug-source" data-testid="plugin-install">
      <MenuSelect className="setting-select" value={kind} onChange={(next) => { setKind(next); setValue(""); setFile(null); }} label={tr("plugins.pluginSource")} options={sources} />
      {kind === "archive"
        ? <input type="file" accept=".tgz,.tar.gz,application/gzip" aria-label={tr("plugins.pluginArchive")} onChange={(event) => setFile(event.target.files?.[0] || null)} />
        : <input type="text" value={value} onChange={(event) => setValue(event.target.value)} aria-label={kind === "git" ? tr("plugins.repositoryUrl") : tr("plugins.folderPath")} placeholder={kind === "git" ? "https://github.com/atlas/noyau-plugin-orbit" : "/srv/plugins/orbit"} />}
    </div>}
    {flow.error && <p className="nyadm-error" role="alert">{flow.error}</p>}
  </Modal>;
}
