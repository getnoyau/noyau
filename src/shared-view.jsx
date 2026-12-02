// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import ShareDialog from "./share-dialog.jsx";

const KINDS = [
  ["project", "Projets", "folder"],
  ["todo-folder", "Listes Todo", "task"],
  ["files-folder", "Dossiers de Fichiers", "folder"],
  ["note", "Notes", "folder"],
  ["notebook", "Carnets", "folder"],
  ["calendar", "Calendriers", "folder"],
];
const accessLabel = (access) => (access === "write" ? tr("modification") : tr("lecture"));

// Réponse incomplète (mode démo, ancien serveur) : listes vides plutôt qu'un écran planté.
const normalizeShares = (value) => ({ ...value, withMe: Array.isArray(value?.withMe) ? value.withMe : [], byMe: Array.isArray(value?.byMe) ? value.byMe : [] });

function PersonChip({ share, user, onRevoke }) {
  const [confirm, setConfirm] = useState(false);
  const name = user.id === "*" ? tr("Tout le monde") : user.name || user.id;
  return (
    <span className={`nysw-person${confirm ? " confirm" : ""}`}>
      <span>{name}</span><small>{accessLabel(user.access)}</small>
      <button type="button" onBlur={() => setConfirm(false)} onClick={() => (confirm ? onRevoke(share, user) : setConfirm(true))}
        aria-label={confirm ? tr("Confirmer le retrait de {0}", name) : tr("Retirer {0} de {1}", name, share.label)} title={confirm ? tr("Confirmer") : tr("Retirer")}>
        {confirm ? tr("Retirer") : "×"}
      </button>
    </span>
  );
}

// Quitter un partage reçu : deux temps, comme le retrait d'une personne.
function LeaveButton({ share, onLeave }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <button type="button" className={`nysw-leave${confirm ? " confirm" : ""}`} onBlur={() => setConfirm(false)} onClick={() => (confirm ? onLeave(share) : setConfirm(true))}
      aria-label={confirm ? tr("Confirmer : ne plus voir {0}", share.label) : tr("Ne plus voir {0}", share.label)}
      title={tr("Vous n'y aurez plus accès ; {0} pourra vous le repartager.", share.ownerName)}>
      {confirm ? tr("Confirmer") : tr("Ne plus voir")}
    </button>
  );
}

const pendingShare = () => {
  try { return new URLSearchParams(location.search).get("share") || sessionStorage.getItem("noyau:open-share"); } catch { return null; }
};

// Partages : ce que les autres m'ouvrent (à ouvrir d'un clic) et ce que j'ouvre aux autres (retirer une personne).
export default function SharedView({ api, onOpenProject, onOpenTodoFolder, onOpenNotes, onOpenCalendar, renderFiles, onCountChange, profileId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("with");
  const [openFiles, setOpenFiles] = useState(null);
  const [editing, setEditing] = useState(null);
  const [available, setAvailable] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [focus, setFocus] = useState(pendingShare);
  const load = useCallback(() => api("/api/shares").then((value) => { setData(normalizeShares(value)); setError(""); }).catch((failure) => setError(failure.message)), [api]);
  useEffect(() => { load(); }, [load]);
  // Lien d'une notification de partage : ouvre l'élément reçu, ou le montre s'il est déjà dans Partages.
  useEffect(() => {
    const receive = (event) => { setFocus(event.detail?.key || null); load(); };
    window.addEventListener("noyau:open-share", receive);
    return () => window.removeEventListener("noyau:open-share", receive);
  }, [load]);
  useEffect(() => {
    if (!data || !focus) return;
    try { sessionStorage.removeItem("noyau:open-share"); } catch {}
    if (new URLSearchParams(location.search).has("share")) history.replaceState(history.state, "", `${location.pathname}?view=shared`);
    const share = data.withMe.find((item) => item.key === focus);
    setFocus(null);
    if (!share) return;
    setTab("with");
    if (share.kind === "files-folder") setOpenFiles(share.key);
    else open(share);
  }, [data, focus]);
  useEffect(() => { if (data) onCountChange?.(data.withMe.length + data.byMe.length); }, [data, onCountChange]);
  async function leave(share) {
    try {
      setData(normalizeShares(await api("/api/shares/leave", { method: "POST", body: JSON.stringify({ kind: share.kind, key: share.key }) })));
      window.dispatchEvent(new CustomEvent("noyau:shares-changed"));
    } catch (failure) { setError(failure.message); }
  }
  async function revoke(share, user) {
    try {
      setData(normalizeShares(await api("/api/shares", { method: "DELETE", body: JSON.stringify({ kind: share.kind, key: share.key, userId: user.id }) })));
    } catch (failure) { setError(failure.message); }
  }
  if (!data) return <div className="nysw">{error ? <p className="nysw-error" role="alert">{error}</p> : <NoyauLoading size={36} label={tr("Chargement…")}/>}</div>;
  const list = tab === "with" ? data.withMe : data.byMe;
  function open(share) {
    if (share.kind === "project") onOpenProject(share.projectId);
    else if (share.kind === "todo-folder") onOpenTodoFolder(share.key.split("/").slice(1).join("/"));
    else if (share.kind === "note" || share.kind === "notebook") onOpenNotes();
    else if (share.kind === "calendar") onOpenCalendar();
    else setOpenFiles((current) => (current === share.key ? null : share.key));
  }
  return (
    <div className="nysw">
      <h1 className="nysw-title">{tr("Partages")}</h1>
      <div className="nysw-tabs" role="tablist" aria-label={tr("Partages")}>
        {[["with", tr("Avec moi"), data.withMe.length], ["by", tr("Par moi"), data.byMe.length]].map(([id, label, count]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}<small>{count}</small></button>
        ))}
      </div>
      {error && <p className="nysw-error" role="alert">{error}</p>}
      {tab === "by" && <div><button type="button" className="nysw-open" onClick={async () => { if (pickerOpen) { setPickerOpen(false); return; } try { const result = await api("/api/shareable"); setAvailable(result.items || []); setPickerOpen(true); } catch (failure) { setError(failure.message); } }}>{pickerOpen ? tr("Fermer") : tr("Partager un élément")}</button>
        {pickerOpen && <div className="nysw-picker">{available?.length ? available.map((item) => <button type="button" key={`${item.kind}:${item.key}`} onClick={() => { const sharing = item.sharing || { mode: "private" }; setEditing({ ...item, mode: sharing.mode, excluded: sharing.excluded, users: sharing.mode === "everyone" ? [{ id: "*", access: sharing.access }] : sharing.users || [] }); }}>{tr(KINDS.find(([kind]) => kind === item.kind)?.[1] || item.kind)} · {item.label}</button>) : <p>{tr("Aucun élément à partager.")}</p>}</div>}
      </div>}
      {!list.length && (
        <div className="nysw-empty">
          <AppIcon name="people" size={20}/>
          <strong>{tab === "with" ? tr("Rien n'est partagé avec vous pour l'instant") : tr("Vous ne partagez rien pour l'instant")}</strong>
          <p>{tab === "with" ? tr("Quand quelqu'un partage un élément avec vous, il apparaît ici.") : tr("Partagez un projet, une note, un calendrier ou une liste depuis son écran.")}</p>
        </div>
      )}
      {editing && <ShareDialog api={api} title={editing.label} ownerId={profileId} sharing={editing.mode === "everyone" ? { mode: "everyone", access: editing.users[0]?.access, excluded: editing.excluded } : { mode: editing.mode, users: editing.users }} onClose={() => setEditing(null)} onSave={async (sharing) => {
        const id = encodeURIComponent(editing.kind === "todo-folder" ? editing.folder : editing.key);
        let url; let method = "PATCH";
        if (editing.kind === "project") url = `/api/projects/${id}`;
        else if (editing.kind === "todo-folder") { url = `/api/todos/folders/${id}/sharing`; method = "PUT"; }
        else if (editing.kind === "files-folder") { url = `/api/projects/${encodeURIComponent(editing.projectId)}/files/folders/${encodeURIComponent(editing.folder)}/sharing`; method = "PUT"; }
        else if (editing.kind === "calendar") url = `/api/calendar/subscriptions/${id}`;
        else url = `/api/notes/${editing.kind === "notebook" ? "notebooks/" : ""}${id}`;
        await api(url, { method, body: JSON.stringify({ sharing }) });
        await load();
        setPickerOpen(false);
      }} />}
      {KINDS.map(([kind, title, icon]) => {
        const items = list.filter((share) => share.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind} className="nysw-group" aria-label={tr(title)}>
            <h2>{tr(title)}</h2>
            <div className="nysw-card">
              {items.map((share) => (
                <div key={share.key} className="nysw-item">
                  <div className="nysw-row">
                    <span className="nysw-icon" aria-hidden="true"><AppIcon name={icon} size={16}/></span>
                    <div className="nysw-text">
                      <strong>{share.label}</strong>
                      <small>{tab === "with" ? tr("De {0} · {1}", share.ownerName, accessLabel(share.access)) : share.mode === "everyone" ? tr("Tous les utilisateurs") : trCount(share.users.length, "{0} personne", "{0} personnes")}</small>
                    </div>
                    {tab === "with"
                      ? <span className="nysw-actions"><LeaveButton share={share} onLeave={leave}/><button type="button" className="nysw-open" aria-expanded={share.kind === "files-folder" ? openFiles === share.key : undefined} onClick={() => open(share)}>{share.kind === "files-folder" && openFiles === share.key ? tr("Fermer") : tr("Ouvrir")}</button></span>
                      : <span className="nysw-people">{share.users.map((user) => <PersonChip key={user.id} share={share} user={user} onRevoke={revoke}/>)}<button type="button" className="nysw-open" onClick={() => setEditing(share)}>{tr("Modifier")}</button></span>}
                  </div>
                  {tab === "with" && openFiles === share.key && <div className="nysw-files">{renderFiles({ id: share.projectId, name: share.label })}</div>}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
