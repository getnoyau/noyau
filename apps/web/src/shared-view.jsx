// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { ProjectIcon } from "./app/project-icons.jsx";
import { tr, trCount, trKey } from "./i18n.js";
import { NoyauLoading } from "./noyau-loader.jsx";
import ShareDialog from "./share-dialog.jsx";
import { SubscriptionSharesGiven, SubscriptionSharesReceived, useSubscriptionShares } from "./subscription-shares.jsx";

const KINDS = [
  ["project", trKey("common.projects"), "folder"],
  ["todo-folder", trKey("api.todoLists"), "task"],
  ["files-folder", trKey("misc.filesFolders"), "folder"],
  ["note", trKey("common.notes"), "note"],
  ["notebook", trKey("notes.notebooks"), "file"],
];

function ShareItemIcon({ item, projectsById }) {
  const project = item?.projectId ? projectsById.get(item.projectId) : null;
  if (item?.kind === "project") {
    return (
      <span className="nysw-icon is-project" aria-hidden="true">
        <ProjectIcon project={project || { name: item.label || "?" }} small />
      </span>
    );
  }
  const icon = KINDS.find(([kind]) => kind === item?.kind)?.[2] || "folder";
  return (
    <span className="nysw-icon" aria-hidden="true">
      <AppIcon name={icon} size={16} />
    </span>
  );
}
const accessLabel = (access) => (access === "write" ? tr("common.edit3") : tr("common.read"));

// Incomplete response (demo mode, old server): empty lists rather than a crashed screen.
const normalizeShares = (value) => ({ ...value, withMe: Array.isArray(value?.withMe) ? value.withMe : [], byMe: Array.isArray(value?.byMe) ? value.byMe : [] });

function PersonChip({ share, user, onRevoke }) {
  const [confirm, setConfirm] = useState(false);
  const name = user.id === "*" ? tr("common.everyone") : user.name || user.id;
  return (
    <span className={`nysw-person${confirm ? " confirm" : ""}`}>
      <span>{name}</span><small>{accessLabel(user.access)}</small>
      <button type="button" onBlur={() => setConfirm(false)} onClick={() => (confirm ? onRevoke(share, user) : setConfirm(true))}
        aria-label={confirm ? tr("common.confirmRemoving", name) : tr("common.remove3", name, share.label)} title={confirm ? tr("common.confirm") : tr("common.remove")}>
        {confirm ? tr("common.remove") : "×"}
      </button>
    </span>
  );
}

// Leaving a received share: two steps, like removing a person.
function LeaveButton({ share, onLeave }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <button type="button" className={`nysw-leave${confirm ? " confirm" : ""}`} onBlur={() => setConfirm(false)} onClick={() => (confirm ? onLeave(share) : setConfirm(true))}
      aria-label={confirm ? tr("shared.confirmStopSeeing", share.label) : tr("shared.stopSeeing2", share.label)}
      title={tr("shared.willLoseAccessCanShare", share.ownerName)}>
      {confirm ? tr("common.confirm") : tr("shared.stopSeeing")}
    </button>
  );
}

const pendingShare = () => {
  try { return new URLSearchParams(location.search).get("share") || sessionStorage.getItem("noyau:open-share"); } catch { return null; }
};

// Shares: what others open to me (open in one click) and what I open to others (remove a person).
export default function SharedView({ api, projects = [], onOpenProject, onOpenTodoFolder, onOpenNotes, renderFiles, onCountChange, profileId }) {
  const projectsById = useMemo(() => new Map((projects || []).map((project) => [project.id, project])), [projects]);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("with");
  const [openFiles, setOpenFiles] = useState(null);
  const [editing, setEditing] = useState(null);
  const [available, setAvailable] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [focus, setFocus] = useState(pendingShare);
  const subscriptions = useSubscriptionShares(api);
  const load = useCallback(() => api("/api/shares").then((value) => { setData(normalizeShares(value)); setError(""); }).catch((failure) => setError(failure.message)), [api]);
  useEffect(() => { load(); }, [load]);
  // Link from a share notification: opens the received item, or shows it if it is already in Shares.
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
  const subscriptionCount = (subscriptions.data?.received?.length || 0) + (subscriptions.data?.given?.length || 0);
  useEffect(() => { if (data) onCountChange?.(data.withMe.length + data.byMe.length + subscriptionCount); }, [data, subscriptionCount, onCountChange]);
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
  if (!data) return <div className="nysw">{error ? <p className="nysw-error" role="alert">{error}</p> : <NoyauLoading size={36} label={tr("common.loading")}/>}</div>;
  const list = tab === "with" ? data.withMe : data.byMe;
  function open(share) {
    if (share.kind === "project") onOpenProject(share.projectId);
    else if (share.kind === "todo-folder") onOpenTodoFolder(share.key.split("/").slice(1).join("/"));
    else if (share.kind === "note" || share.kind === "notebook") onOpenNotes();
    else setOpenFiles((current) => (current === share.key ? null : share.key));
  }
  return (
    <div className="nysw">
      <div className="nysw-tabs" role="tablist" aria-label={tr("common.shares")}>
        {[["with", tr("shared.me2"), data.withMe.length + (subscriptions.data?.received?.length || 0)], ["by", tr("shared.me"), data.byMe.length + (subscriptions.data?.given?.length || 0)]].map(([id, label, count]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}<small>{count}</small></button>
        ))}
      </div>
      {error && <p className="nysw-error" role="alert">{error}</p>}
      {tab === "by" && <div><button type="button" className="nysw-open" onClick={async () => { if (pickerOpen) { setPickerOpen(false); return; } try { const result = await api("/api/shareable"); setAvailable(result.items || []); setPickerOpen(true); } catch (failure) { setError(failure.message); } }}>{pickerOpen ? tr("common.close") : tr("shared.shareItem")}</button>
        {pickerOpen && <div className="nysw-picker">{available?.length ? available.map((item) => <button type="button" key={`${item.kind}:${item.key}`} onClick={() => { const sharing = item.sharing || { mode: "private" }; setEditing({ ...item, mode: sharing.mode, excluded: sharing.excluded, users: sharing.mode === "everyone" ? [{ id: "*", access: sharing.access }] : sharing.users || [] }); }}><ShareItemIcon item={item} projectsById={projectsById} /><span className="nysw-picker-label">{item.label}</span><small className="nysw-picker-kind">{tr(KINDS.find(([kind]) => kind === item.kind)?.[1] || item.kind)}</small></button>) : <p>{tr("shared.noItemsShare")}</p>}</div>}
      </div>}
      {!list.length && !(tab === "with" ? subscriptions.data?.received?.length : subscriptions.data?.people?.length) && (
        <div className="nysw-empty">
          <AppIcon name="people" size={20}/>
          <strong>{tab === "with" ? tr("shared.nothingSharedYet") : tr("shared.notSharingAnythingYet")}</strong>
          <p>{tab === "with" ? tr("shared.whenSomeoneSharesItemAppears") : tr("shared.shareProjectNoteCalendarList")}</p>
        </div>
      )}
      {editing && <ShareDialog api={api} title={editing.label} ownerId={profileId} sharing={editing.mode === "everyone" ? { mode: "everyone", access: editing.users[0]?.access, excluded: editing.excluded } : { mode: editing.mode, users: editing.users }} onClose={() => setEditing(null)} onSave={async (sharing) => {
        const id = encodeURIComponent(editing.kind === "todo-folder" ? editing.folder : editing.key);
        let url; let method = "PATCH";
        if (editing.kind === "project") url = `/api/projects/${id}`;
        else if (editing.kind === "todo-folder") { url = `/api/todos/folders/${id}/sharing`; method = "PUT"; }
        else if (editing.kind === "files-folder") { url = `/api/projects/${encodeURIComponent(editing.projectId)}/files/folders/${encodeURIComponent(editing.folder)}/sharing`; method = "PUT"; }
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
                    <ShareItemIcon item={share} projectsById={projectsById} />
                    <div className="nysw-text">
                      <strong>{share.label}</strong>
                      <small>{tab === "with" ? tr("shared.from", share.ownerName, accessLabel(share.access)) : share.mode === "everyone" ? tr("common.allUsers") : trCount(share.users.length, "shared.person", "shared.people")}</small>
                    </div>
                    {tab === "with"
                      ? <span className="nysw-actions"><LeaveButton share={share} onLeave={leave}/><button type="button" className="nysw-open" aria-expanded={share.kind === "files-folder" ? openFiles === share.key : undefined} onClick={() => open(share)}>{share.kind === "files-folder" && openFiles === share.key ? tr("common.close") : tr("common.open")}</button></span>
                      : <span className="nysw-people">{share.users.map((user) => <PersonChip key={user.id} share={share} user={user} onRevoke={revoke}/>)}<button type="button" className="nysw-open" onClick={() => setEditing(share)}>{tr("common.edit")}</button></span>}
                  </div>
                  {tab === "with" && openFiles === share.key && <div className="nysw-files">{renderFiles({ id: share.projectId, name: share.label })}</div>}
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {subscriptions.data && (tab === "by" ? subscriptions.data.people.length > 0 : subscriptions.data.received.length > 0) && (
        <section className="nysw-group" aria-label={tr("admin.subscriptions")}>
          <h2>{tr("admin.subscriptions")}</h2>
          {tab === "by" ? <SubscriptionSharesGiven api={api} data={subscriptions.data} onChanged={subscriptions.load}/> : <SubscriptionSharesReceived data={subscriptions.data}/>}
        </section>
      )}
    </div>
  );
}
