// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { LOCALE, tr } from "./i18n.js";

const REGENERABLE = new Set(["target", "node_modules", ".cache", ".npm", "_npx", ".gradle", "caches"]);
const name = (value) => value.split("/").filter(Boolean).pop() || "/";
const parentOf = (value) => (value === "/" ? null : value.slice(0, value.lastIndexOf("/")) || "/");
export const formatKb = (kb) => {
  const gb = kb / 1048576;
  return gb >= 1 ? tr("{0} Go", gb.toLocaleString(LOCALE, { maximumFractionDigits: gb >= 10 ? 0 : 1 })) : tr("{0} Mo", Math.round(kb / 1024));
};

function Folder({ node, children, depth, open, onToggle }) {
  const kids = children.get(node.path) || [];
  const isOpen = open.has(node.path);
  const parentKb = depth === 0 ? node.kb : node.parentKb;
  return <li>
    <button type="button" className="storage-row" disabled={!kids.length} aria-expanded={kids.length ? isOpen : undefined} onClick={() => onToggle(node.path)} title={node.path}>
      <span className="storage-row__name"><i aria-hidden="true">{kids.length ? (isOpen ? "▾" : "▸") : ""}</i>{name(node.path)}{REGENERABLE.has(name(node.path)) && <em>{tr("régénérable")}</em>}</span>
      <span className="storage-row__bar"><i style={{ width: `${Math.min(100, (node.kb / Math.max(1, parentKb)) * 100)}%` }}/></span>
      <b>{formatKb(node.kb)}</b>
    </button>
    {isOpen && kids.length > 0 && <ul>{kids.map((kid) => <Folder key={kid.path} node={{ ...kid, parentKb: node.kb }} children={children} depth={depth + 1} open={open} onToggle={onToggle}/>)}</ul>}
  </li>;
}

export function StorageDetails({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const load = (refresh = false) => api(`/api/system/storage${refresh ? "?refresh=1" : ""}`).then((result) => { setData(result); setError(""); }).catch((reason) => setError(reason.message));
  useCachedSync("/api/system/storage", (result) => { setData(result); setError(""); });
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!data?.scanning) return undefined;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [data?.scanning]);

  const { children, root, regenerable } = useMemo(() => {
    const map = new Map();
    const folders = data?.folders || [];
    for (const folder of folders) {
      const parent = parentOf(folder.path);
      if (parent) map.set(parent, [...(map.get(parent) || []), folder]);
    }
    const tagged = folders.filter((folder) => REGENERABLE.has(name(folder.path)));
    const outermost = tagged.filter((folder) => !tagged.some((other) => other !== folder && folder.path.startsWith(`${other.path}/`)));
    return { children: map, root: folders.find((folder) => folder.path === "/") || null, regenerable: outermost.slice(0, 6) };
  }, [data?.folders]);

  // Ouvre d'emblée le chemin du plus gros dossier: c'est lui qu'on vient chercher.
  useEffect(() => {
    if (!root || open) return;
    const path = new Set();
    let current = root;
    while (current && children.get(current.path)?.length) {
      path.add(current.path);
      current = children.get(current.path)[0];
    }
    setOpen(path);
  }, [root, children, open]);

  if (error) return <p className="storage-note">{error}</p>;
  if (!data) return <AdminSkeleton kind="rows" count={5} />;
  const hiddenKb = root ? Math.max(0, data.disk.usedKb - root.kb) : 0;
  const toggle = (value) => setOpen((previous) => {
    const next = new Set(previous);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  });
  return <div className="storage-details">
    <p className="storage-head"><b>{formatKb(data.disk.usedKb)}</b> {tr("utilisés sur {0}", formatKb(data.disk.totalKb))} · <b>{formatKb(data.disk.availableKb)}</b> {tr("libres")}
      <button type="button" className="resources-optimize" disabled={data.scanning} onClick={() => void load(true)}>{data.scanning ? tr("Analyse du disque…") : tr("Recalculer")}</button>
    </p>
    {data.scannedAt && <small className="storage-note">{tr("Analyse du {0}. Seuls les dossiers de 100 Mo ou plus sont listés.", new Date(data.scannedAt).toLocaleString(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))}</small>}
    {data.error && <small className="storage-note">{tr("Dernière analyse en échec : {0}", data.error)}</small>}
    {!root && data.scanning && <p className="storage-note">{tr("Première analyse en cours, environ une minute.")}</p>}
    {regenerable.length > 0 && <section><h4>{tr("Le plus simple à récupérer")}</h4><ul className="storage-flat">{regenerable.map((folder) => <li key={folder.path}><code title={folder.path}>{folder.path}</code><b>{formatKb(folder.kb)}</b></li>)}</ul></section>}
    {root && <section><h4>{tr("Par dossier")}</h4><ul className="storage-tree"><Folder node={root} children={children} depth={0} open={open || new Set()} onToggle={toggle}/></ul></section>}
    {hiddenKb > 0 && <p className="storage-note">{tr("{0} ne sont pas lisibles par Noyau : fichiers système et données Docker, sans droits administrateur.", formatKb(hiddenKb))}</p>}
    {data.docker.length > 0 && <section><h4>Docker</h4><ul className="storage-flat">{data.docker.map((row) => <li key={row.type}><span>{row.type}</span><b>{row.size}</b><small>{tr("{0} récupérables", row.reclaimable)}</small></li>)}</ul></section>}
    {data.unmounted.length > 0 && <section><h4>{tr("Partitions hors de ce disque")}</h4><ul className="storage-flat">{data.unmounted.map((row) => <li key={row.name}><code>{row.name}</code><b>{row.size}</b><small>{[row.fstype, row.label].filter(Boolean).join(" · ") || tr("non montée")}</small></li>)}</ul></section>}
  </div>;
}
