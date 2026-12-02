// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr, LOCALE } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
import { FileTypeIcon } from "../file-type-icon.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Modal } from "../ui/modal.jsx";
import { ProjectFilePreviewModal, formatFileBytes } from "../project-file-preview.jsx";
import { saveBlob } from "../project-file-utils.js";
import { readProjectFile } from "../project-file-transport.js";
import { isNative, shareNativeProjectFile } from "../native-mobile.js";
import { sessionAuthHeaders } from "../session-token.js";
import { FileSortPanel, useFileSort } from "../project-file-sort.jsx";
import { KINDS, MAX_UPLOAD_BYTES, SORT_KEYS, clipboardFiles, countKinds, defaultDirection, fileKind, pastedName, readPrefs, splitUploads, totalBytes, visibleEntries, writePrefs } from "./files-logic.js";
import "./project-files.css";
import { noyauConfirm } from "../dialog-host.jsx";

const ShareDialog = React.lazy(() => import("../share-dialog.jsx"));

const KIND_LABELS = { all: "Tout", image: "Images", video: "Vidéos", document: "Documents", archive: "Archives", code: "Code", other: "Autres" };
const SORT_LABELS = { name: "Nom", size: "Taille", date: "Date", type: "Type" };
const DIRECTION_LABELS = {
  name: { asc: "De A à Z", desc: "De Z à A" },
  size: { asc: "Plus petits d'abord", desc: "Plus gros d'abord" },
  date: { asc: "Plus anciens d'abord", desc: "Plus récents d'abord" },
  type: { asc: "Images, vidéos, documents…", desc: "Ordre inversé" },
};
const THUMB_MAX_BYTES = 15 * 1024 * 1024;
const thumbCache = new Map();
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
const pasteKey = isMac ? "⌘ V" : "Ctrl V";
const plural = (count, one, many) => tr(count > 1 ? many : one, count);

function useCompact() {
  const query = "(max-width: 759px), (pointer: coarse)";
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const update = () => setCompact(media.matches);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return compact;
}

// Menu déroulant léger : fermé par Échap, par un clic ailleurs ou après un choix.
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    const key = (event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key, true); };
  }, [open]);
  return { open, setOpen, ref };
}

function MenuItem({ icon, children, onClick, checked, danger, hint }) {
  const role = checked === undefined ? "menuitem" : "menuitemradio";
  return (
    <button type="button" role={role} aria-checked={checked} className={`pf-menu-item${danger ? " danger" : ""}`} onClick={onClick}>
      <span className="pf-menu-icon">{checked !== undefined ? (checked ? <AppIcon name="check" size={15} /> : null) : icon && <AppIcon name={icon} size={15} />}</span>
      <span className="pf-menu-text">{children}{hint && <small>{hint}</small>}</span>
    </button>
  );
}

function authHeaders(profileId) {
  const headers = sessionAuthHeaders();
  if (profileId) headers["x-noyau-profile"] = profileId;
  return headers;
}

// Vignette chargée à l'approche de l'écran ; icône du type en attendant ou en cas d'échec.
function Thumb({ project, file, kind, kit, large }) {
  const key = `${project.id}/${file.name}/${file.updatedAt || ""}/${large ? "l" : "s"}`;
  const media = (kind === "image" && (file.size || 0) <= THUMB_MAX_BYTES) || (kind === "video" && large);
  const [src, setSrc] = useState(() => thumbCache.get(key) || "");
  const ref = useRef(null);
  useEffect(() => {
    if (!media) return undefined;
    if (thumbCache.has(key)) { setSrc(thumbCache.get(key)); return undefined; }
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    let cancelled = false;
    const base = `/api/projects/${encodeURIComponent(project.id)}/files/${encodeURIComponent(file.name)}`;
    const load = async () => {
      let url = "none";
      try {
        if (kind === "image") url = URL.createObjectURL(await readProjectFile(base, { headers: authHeaders(kit.profileId()) }));
        else { const { grant } = await kit.api(`${base}/grant`); url = `${base}?inline=1&grant=${encodeURIComponent(grant)}#t=0.5`; }
      } catch { url = "none"; }
      thumbCache.set(key, url);
      if (!cancelled) setSrc(url);
    };
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load(); } }, { rootMargin: "240px" });
    observer.observe(node);
    return () => { cancelled = true; observer.disconnect(); };
  }, [key, media]);
  const fail = () => { thumbCache.set(key, "none"); setSrc("none"); };
  const shown = media && src && src !== "none";
  return (
    <span ref={ref} className={`pf-thumb${shown ? " has-media" : ""} kind-${kind}`} aria-hidden="true">
      {shown && kind === "image" && <img src={src} alt="" draggable={false} onError={fail} />}
      {shown && kind === "video" && <video src={src} muted playsInline preload="metadata" onError={fail} />}
      {!shown && <FileTypeIcon extension={file.extension || `.${String(file.name).split(".").pop()}`} size={large ? 34 : 20} />}
      {shown && kind === "video" && <span className="pf-play"><AppIcon name="play" size={14} /></span>}
    </span>
  );
}

export function ProjectFiles({ project, agents = [], onOpenAgent, kit }) {
  const { api, memo, profileId, assistantMeta = {}, dateLabel } = kit;
  const compact = useCompact();
  const [files, setFiles] = useState(() => memo.get(project.id) || []);
  const [folders, setFolders] = useState(() => memo.get(`${project.id}:folders`) || []);
  const [loading, setLoading] = useState(() => !memo.has(project.id));
  const [listingMeta, setListingMeta] = useState({ access: null, scope: "project", folderSharing: {}, folderAccess: {} });
  const [openFolder, setOpenFolder] = useState(null);
  const [prefs, setPrefs] = useState(() => readPrefs(typeof localStorage !== "undefined" ? localStorage : null));
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [notice, setNotice] = useState(null);
  const [toast, setToast] = useState(null);
  const [fresh, setFresh] = useState(() => new Set());
  const [dragging, setDragging] = useState(false);
  const [dropFolder, setDropFolder] = useState(undefined);
  const [trashOpen, setTrashOpen] = useState(false);
  const [newFolder, setNewFolder] = useState(null);
  const [previewFile, setPreviewFile] = useState(null);
  const [folderToShare, setFolderToShare] = useState(null);
  const [agentDialog, setAgentDialog] = useState(null);
  const [trashBusy, setTrashBusy] = useState("");
  const [sort, loadSort] = useFileSort(project, api);
  const rootRef = useRef(null);
  const pickerRef = useRef(null);
  const mediaPickerRef = useRef(null);
  const dragDepth = useRef(0);
  const toastTimer = useRef(0);
  const signature = useRef("");
  const sortMenu = usePopover();
  const moreMenu = usePopover();
  const addMenu = usePopover();

  const base = `/api/projects/${encodeURIComponent(project.id)}/files`;
  const projectWide = listingMeta.scope !== "folders";
  const canWriteFolder = (folder) => {
    const level = (folder && listingMeta.folderAccess?.[folder]) || (projectWide ? listingMeta.access : null);
    return projectWide && !listingMeta.access ? true : level === "owner" || level === "write";
  };
  const currentFolder = openFolder && folders.includes(openFolder) ? openFolder : null;
  const canWriteHere = canWriteFolder(currentFolder);
  const canManage = projectWide && canWriteFolder(null);
  const trash = sort?.trash || [];
  const trashDays = sort?.retention?.trashDays || 30;

  useEffect(() => { setOpenFolder(null); setSelected(new Set()); setSelecting(false); setTrashOpen(false); setKind("all"); setQuery(""); }, [project.id]);

  const loadFiles = useCallback(async ({ quiet = false } = {}) => {
    if (quiet && document.hidden) return;
    loadSort();
    try {
      if (!quiet && !memo.has(project.id)) setLoading(true);
      const res = await api(base);
      const next = res.files || [];
      const nextFolders = res.folders || [];
      const nextMeta = { access: res.access ?? null, scope: res.scope || "project", folderSharing: res.folderSharing || {}, folderAccess: res.folderAccess || {} };
      setListingMeta((previous) => (JSON.stringify(previous) === JSON.stringify(nextMeta) ? previous : nextMeta));
      memo.set(project.id, next);
      memo.set(`${project.id}:folders`, nextFolders);
      const sign = `${nextFolders.join("/")}#${next.map((file) => `${file.name}:${file.size}:${file.updatedAt}:${file.folder || ""}`).join("|")}`;
      if (sign !== signature.current) { signature.current = sign; setFiles(next); setFolders(nextFolders); }
    } catch {
      // Liste précédente gardée : le prochain relevé réessaie.
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [base, project.id, loadSort]);

  useEffect(() => {
    signature.current = "";
    if (memo.has(project.id)) setFiles(memo.get(project.id));
    setFolders(memo.get(`${project.id}:folders`) || []);
    loadFiles();
    const interval = setInterval(() => loadFiles({ quiet: true }), 15000);
    const onChanged = () => loadFiles({ quiet: true });
    window.addEventListener("noyau:files", onChanged);
    return () => { clearInterval(interval); window.removeEventListener("noyau:files", onChanged); };
  }, [loadFiles]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const showToast = (text, action) => {
    clearTimeout(toastTimer.current);
    setToast({ text, action });
    toastTimer.current = setTimeout(() => setToast(null), action ? 9000 : 4000);
  };
  const updatePrefs = (patch) => setPrefs(writePrefs(localStorage, patch));
  const setSortKey = (key) => updatePrefs({ sort: { key, dir: key === prefs.sort.key ? prefs.sort.dir : defaultDirection(key) } });
  const toggleColumn = (key) => updatePrefs({ sort: { key, dir: key === prefs.sort.key ? (prefs.sort.dir === "asc" ? "desc" : "asc") : defaultDirection(key) } });

  const counts = useMemo(() => countKinds(files), [files]);
  const entries = useMemo(() => visibleEntries({ files, folders, openFolder: currentFolder, kind, query, sort: prefs.sort }), [files, folders, currentFolder, kind, query, prefs.sort]);
  const selectable = entries.files.filter((file) => canWriteFolder(file.folder || null));
  const selectionActive = selecting || selected.size > 0;
  const folderCount = (name) => files.filter((file) => file.folder === name).length;
  const total = totalBytes(files);

  // Envoi : un fichier après l'autre, avec l'avancement ; les fichiers trop lourds sont signalés sans bloquer les autres.
  async function uploadMany(list, { pasted = false } = {}) {
    if (!canWriteHere) { setNotice({ tone: "error", text: tr("Ce dossier est partagé en lecture seule : tu peux voir et télécharger, pas ajouter.") }); return; }
    const { accepted, tooBig } = splitUploads(list);
    const problems = [];
    if (tooBig.length === 1) problems.push(tr("« {0} » pèse {1} : la limite est de 500 Mo par fichier. Compresse-le ou découpe-le, puis réessaie.", tooBig[0].name, formatFileBytes(tooBig[0].size)));
    else if (tooBig.length > 1) problems.push(tr("{0} fichiers dépassent 500 Mo et n'ont pas été envoyés : {1}.", tooBig.length, tooBig.map((file) => file.name).join(", ")));
    const sent = [];
    for (const [index, raw] of accepted.entries()) {
      const file = pasted ? new File([raw], pastedName(raw), { type: raw.type }) : raw;
      setProgress({ index: index + 1, total: accepted.length, name: file.name });
      try {
        const data = new FormData();
        // Avant le fichier : multer ne lit les champs texte qu'au fil du flux.
        if (currentFolder) data.append("folder", currentFolder);
        data.append("file", file);
        await api(base, { method: "POST", body: data });
        sent.push(file.name);
      } catch (error) {
        problems.push(error.message === "File too large" ? tr("« {0} » dépasse 500 Mo.", file.name) : tr("« {0} » n'a pas pu être envoyé : {1}", file.name, error.message || tr("erreur réseau")));
      }
    }
    setProgress(null);
    if (pickerRef.current) pickerRef.current.value = "";
    if (mediaPickerRef.current) mediaPickerRef.current.value = "";
    if (sent.length) {
      window.dispatchEvent(new Event("noyau:files"));
      await loadFiles();
      setFresh(new Set(sent));
      setTimeout(() => setFresh(new Set()), 2600);
      showToast(sent.length > 1 ? tr("{0} fichiers ajoutés", sent.length) : tr("« {0} » ajouté", sent[0]));
    }
    setNotice(problems.length ? { tone: "error", text: problems.join(" ") } : null);
  }

  const explainEmptyPaste = () => setNotice({ tone: "error", text: tr("Rien à coller : le presse-papiers ne contient ni image ni fichier. Copie une image ou une capture d'écran, puis appuie sur {0} dans cette fenêtre. Pour un fichier de l'ordinateur, utilise « Ajouter des fichiers » ou glisse-le ici.", pasteKey), action: { label: tr("Choisir des fichiers"), run: () => pickerRef.current?.click() } });

  // Coller (Ctrl V) : partout dans la fenêtre, sauf dans un champ de texte d'ailleurs.
  useEffect(() => {
    const onPaste = (event) => {
      const root = rootRef.current;
      if (!root || trashOpen) return;
      const inside = root.contains(event.target);
      const editable = event.target?.closest?.("input, textarea, [contenteditable='true'], [contenteditable='']");
      if (!inside && (editable || !root.isConnected || document.querySelector(".project-file-preview-modal"))) return;
      if (!inside && !root.closest(".modal") && event.target !== document.body) return;
      const pasted = clipboardFiles(event.clipboardData);
      if (pasted.length) { event.preventDefault(); uploadMany(pasted, { pasted: true }); }
      else if (inside && !editable) explainEmptyPaste();
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });

  const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
  const dropHandlers = {
    onDragEnter: (event) => { if (!hasFiles(event)) return; event.preventDefault(); dragDepth.current += 1; setDragging(true); },
    onDragOver: (event) => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = canWriteHere ? "copy" : "none"; } },
    onDragLeave: (event) => { if (!hasFiles(event) && !dragging) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); },
    onDrop: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      uploadMany([...event.dataTransfer.files]);
    },
  };

  async function moveFile(filename, folder) {
    try { await api(`${base}/move`, { method: "POST", body: JSON.stringify({ filename, folder: folder || null }) }); await loadFiles(); }
    catch (error) { setNotice({ tone: "error", text: error.message }); }
  }

  // Cible pour un fichier de la liste glissé sur un dossier (null = racine).
  const folderDrop = (folder) => (!canWriteFolder(folder) ? {} : {
    onDragOver: (event) => { if (event.dataTransfer.types.includes("application/x-noyau-file")) { event.preventDefault(); event.stopPropagation(); setDropFolder(folder); } },
    onDragLeave: () => setDropFolder(undefined),
    onDrop: (event) => {
      const name = event.dataTransfer.getData("application/x-noyau-file");
      setDropFolder(undefined);
      if (!name) return;
      event.preventDefault(); event.stopPropagation();
      moveFile(name, folder);
    },
  });

  async function createFolder(event) {
    event.preventDefault();
    const name = newFolder?.trim();
    if (!name) { setNewFolder(null); return; }
    try { await api(`${base}/folders`, { method: "POST", body: JSON.stringify({ name }) }); setNewFolder(null); await loadFiles(); }
    catch (error) { setNotice({ tone: "error", text: error.message }); }
  }

  async function deleteFolder(name) {
    if (!await noyauConfirm(tr("Supprimer le dossier « {0} » ? Ses fichiers sont conservés et reviennent dans « Tous les fichiers ».", name), { tone: "danger", confirmLabel: tr("Supprimer") })) return;
    try { await api(`${base}/folders/${encodeURIComponent(name)}`, { method: "DELETE" }); if (openFolder === name) setOpenFolder(null); await loadFiles(); }
    catch (error) { setNotice({ tone: "error", text: error.message }); }
  }

  const clearSelection = () => { setSelected(new Set()); setSelecting(false); };
  const toggle = (name) => setSelected((previous) => {
    const next = new Set(previous);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  async function restoreItems(items) {
    for (const item of items) await api(`${base}/trash/${encodeURIComponent(item.id)}/restore`, { method: "POST", body: JSON.stringify({}) });
    window.dispatchEvent(new Event("noyau:files"));
    await loadFiles();
  }

  // Corbeille sans question quand elle est restaurable : « Annuler » dans le bandeau suffit.
  async function trashFiles(names) {
    if (!names.length) return;
    if (!projectWide) {
      const question = names.length === 1 ? tr("Supprimer définitivement « {0} » de l'espace partagé ?", names[0]) : tr("Supprimer définitivement {0} fichiers de l'espace partagé ?", names.length);
      if (!await noyauConfirm(question)) return;
    }
    setBusy(true);
    try {
      let trashed = [];
      if (projectWide) {
        const result = await api(`${base}/trash`, { method: "POST", body: JSON.stringify({ names }) });
        trashed = result?.trashed || [];
        if (result?.failed?.length) setNotice({ tone: "error", text: result.failed.map((item) => `${item.name} : ${item.error}`).join(" · ") });
      } else {
        for (const name of names) await api(`${base}/${encodeURIComponent(name)}`, { method: "DELETE" });
      }
      window.dispatchEvent(new Event("noyau:files"));
      if (previewFile && names.includes(previewFile.name)) setPreviewFile(null);
      clearSelection();
      await loadFiles();
      if (trashed.length) {
        const text = trashed.length > 1 ? tr("{0} fichiers mis à la corbeille", trashed.length) : tr("« {0} » mis à la corbeille", trashed[0].name);
        showToast(text, { label: tr("Annuler"), run: async () => { setToast(null); try { await restoreItems(trashed); } catch (error) { setNotice({ tone: "error", text: error.message }); } } });
      } else if (!projectWide) showToast(names.length > 1 ? tr("{0} fichiers supprimés", names.length) : tr("« {0} » supprimé", names[0]));
    } catch (error) {
      setNotice({ tone: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function moveSelected(folder) {
    setBusy(true);
    try {
      for (const filename of selected) await api(`${base}/move`, { method: "POST", body: JSON.stringify({ filename, folder: folder || null }) });
      const count = selected.size;
      clearSelection();
      await loadFiles();
      showToast(count > 1 ? tr("{0} fichiers rangés dans « {1} »", count, folder || tr("Tous les fichiers")) : tr("Rangé dans « {0} »", folder || tr("Tous les fichiers")));
    } catch (error) { setNotice({ tone: "error", text: error.message }); } finally { setBusy(false); }
  }

  const fileUrl = (name) => `${base}/${encodeURIComponent(name)}`;
  const fetchBlob = (name) => readProjectFile(fileUrl(name), { headers: authHeaders(profileId()), fresh: true });

  async function downloadFiles(names) {
    try {
      for (const name of names) {
        const blob = await fetchBlob(name);
        if (isNative) await shareNativeProjectFile(blob, name);
        else await saveBlob(blob, name);
      }
    } catch (error) {
      setNotice({ tone: "error", text: tr("Téléchargement impossible : {0}", error.message) });
    }
  }

  // Partage : fichiers joints quand l'appareil sait le faire, sinon liens de téléchargement copiés (valables 1 h).
  async function shareFiles(names) {
    try {
      if (isNative && names.length === 1) { await shareNativeProjectFile(await fetchBlob(names[0]), names[0]); return; }
      if (navigator.canShare) {
        const blobs = await Promise.all(names.map(fetchBlob));
        const attached = blobs.map((blob, index) => new File([blob], names[index], { type: blob.type }));
        if (navigator.canShare({ files: attached })) {
          try { await navigator.share({ files: attached }); return; } catch (error) { if (error?.name === "AbortError") return; }
        }
      }
      const links = await Promise.all(names.map(async (name) => {
        const { downloadUrl } = await api(`${fileUrl(name)}/grant`);
        const href = new URL(downloadUrl, window.location.origin).href;
        return names.length > 1 ? `${name} : ${href}` : href;
      }));
      await navigator.clipboard.writeText(links.join("\n"));
      showToast(names.length > 1 ? tr("{0} liens copiés, valables 1 h", names.length) : tr("Lien copié, valable 1 h"));
    } catch (error) {
      setNotice({ tone: "error", text: tr("Partage impossible : {0}", error.message) });
    }
  }

  async function startCleanup() {
    moreMenu.setOpen(false);
    if (sort?.status === "running") { if (sort.agentId) onOpenAgent?.(sort.agentId); return; }
    if (!await noyauConfirm(tr("Lancer un agent qui trie les fichiers partagés de ce projet ?\n\nLes fichiers inutiles (doublons, versions intermédiaires, essais, captures de debug, fichiers vides) partent à la corbeille, restaurables 30 jours. Les fichiers de moins de 48 h et tes uploads (sauf doublon exact) sont gardés."))) return;
    try { await api(`${base}/sort`, { method: "POST", body: JSON.stringify({}) }); await loadFiles(); }
    catch (error) { setNotice({ tone: "error", text: error.message }); }
  }

  async function sendToAgent() {
    if (!agentDialog?.agentId) return;
    setAgentDialog((dialog) => ({ ...dialog, sending: true, error: "" }));
    try {
      await api(`${base}/tell-agent`, { method: "POST", body: JSON.stringify({ agentId: agentDialog.agentId, action: agentDialog.mode === "ask" ? "request_upload" : "share", filename: agentDialog.file?.name || "", prompt: agentDialog.prompt }) });
      window.dispatchEvent(new CustomEvent("noyau:agent-interact", { detail: { id: agentDialog.agentId } }));
      const agent = agents.find((item) => item.id === agentDialog.agentId);
      setAgentDialog(null);
      showToast(tr("Demande transmise à {0}", agent?.name || tr("l'agent")));
    } catch (error) {
      setAgentDialog((dialog) => (dialog ? { ...dialog, sending: false, error: error.message } : dialog));
    }
  }
  const openAgentDialog = (mode, file = null) => { moreMenu.setOpen(false); setAgentDialog({ mode, file, agentId: agents[0]?.id || "", prompt: "", sending: false }); };

  async function trashAction(kindOfAction, item) {
    if (kindOfAction === "forever" && !await noyauConfirm(tr("Supprimer définitivement « {0} » ({1}) ?\n\nSuppression définitive, irréversible : le fichier ne pourra plus être restauré.", item.name, formatFileBytes(item.size)), { tone: "danger", confirmLabel: tr("Supprimer définitivement") })) return;
    if (kindOfAction === "empty" && !await noyauConfirm(tr("Vider la corbeille : {0} ({1}) ?\n\nSuppression définitive, irréversible : aucun de ces fichiers ne pourra plus être restauré.", plural(trash.length, "{0} fichier", "{0} fichiers"), formatFileBytes(totalBytes(trash))), { tone: "danger", confirmLabel: tr("Vider") })) return;
    setTrashBusy(item?.id || "all");
    try {
      if (kindOfAction === "restore") {
        const result = await api(`${base}/trash/${encodeURIComponent(item.id)}/restore`, { method: "POST", body: JSON.stringify({}) });
        showToast(result?.restoredAs && result.restoredAs !== item.name ? tr("Restauré sous « {0} » (le nom était repris)", result.restoredAs) : tr("« {0} » restauré", item.name));
        window.dispatchEvent(new Event("noyau:files"));
      } else if (kindOfAction === "forever") await api(`${base}/trash/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      else await api(`${base}/trash`, { method: "DELETE" });
      await loadFiles();
    } catch (error) {
      setNotice({ tone: "error", text: error.message });
    } finally {
      setTrashBusy("");
    }
  }

  const onKeyDown = (event) => {
    if (event.key === "Escape" && selectionActive && !event.target.closest("input[type=search]")) { event.stopPropagation(); clearSelection(); }
  };

  const summary = loading && !files.length
    ? tr("Chargement…")
    : [plural(files.length, "{0} fichier", "{0} fichiers"), files.length ? formatFileBytes(total) : "", folders.length ? plural(folders.length, "{0} dossier", "{0} dossiers") : ""].filter(Boolean).join(" · ");
  const sortLabel = tr("Trier par {0}, {1}", tr(SORT_LABELS[prefs.sort.key]).toLowerCase(), tr(DIRECTION_LABELS[prefs.sort.key][prefs.sort.dir]).toLowerCase());
  const moreItems = [
    canManage && !trashOpen && { icon: "folder", label: tr("Nouveau dossier"), run: () => { moreMenu.setOpen(false); setNewFolder(""); } },
    canWriteHere && agents.length > 0 && { icon: "people", label: tr("Demander un fichier à un agent"), run: () => openAgentDialog("ask") },
    canManage && { icon: "robot", label: sort?.status === "running" ? tr("Ménage en cours : voir l'agent") : tr("Faire le ménage avec un agent"), hint: sort?.status === "running" ? "" : tr("Doublons et essais vont à la corbeille"), run: startCleanup },
  ].filter(Boolean);
  const visibleKinds = KINDS.filter((item) => item === "all" || counts[item] > 0 || item === kind);

  const addButton = canWriteHere && !trashOpen && (
    <div className="pf-pop" ref={addMenu.ref}>
      <button type="button" className="pf-btn primary pf-add" aria-label={tr("Ajouter des fichiers")} aria-haspopup={compact ? "menu" : undefined} aria-expanded={compact ? addMenu.open : undefined}
        disabled={Boolean(progress)} onClick={() => (compact ? addMenu.setOpen((value) => !value) : pickerRef.current?.click())}>
        <AppIcon name="plus" size={16} /><span>{tr("Ajouter")}</span>
      </button>
      {addMenu.open && (
        <div className="pf-menu" role="menu" aria-label={tr("Ajouter des fichiers")}>
          <MenuItem icon="image" onClick={() => { addMenu.setOpen(false); mediaPickerRef.current?.click(); }} hint={tr("Depuis Photos ou la galerie")}>{tr("Photos et vidéos")}</MenuItem>
          <MenuItem icon="folder" onClick={() => { addMenu.setOpen(false); pickerRef.current?.click(); }} hint={tr("Tout type de fichier")}>{tr("Fichiers")}</MenuItem>
        </div>
      )}
    </div>
  );

  const renderActions = (file) => (
    <div className="project-file-actions">
      <button type="button" className="project-file-btn download" onClick={() => downloadFiles([file.name])} title={tr("Télécharger")} aria-label={tr("Télécharger {0}", file.name)}><AppIcon name="download" size={16} /></button>
      {agents.length > 0 && <button type="button" className="project-file-btn send" onClick={() => openAgentDialog("share", file)} title={tr("Transmettre à un agent")} aria-label={tr("Transmettre {0} à un agent", file.name)}><AppIcon name="robot" size={16} /></button>}
      {canWriteFolder(file.folder || null) && <button type="button" className="project-file-btn danger" onClick={() => trashFiles([file.name])} title={projectWide ? tr("Mettre à la corbeille") : tr("Supprimer")} aria-label={projectWide ? tr("Mettre {0} à la corbeille", file.name) : tr("Supprimer {0}", file.name)}><AppIcon name="trash" size={16} /></button>}
    </div>
  );

  const renderFile = (file) => {
    const fileKindName = fileKind(file);
    const checked = selected.has(file.name);
    const writable = canWriteFolder(file.folder || null);
    const meta = [formatFileBytes(file.size), file.updatedAt ? dateLabel(file.updatedAt) : "", (entries.searching && file.folder) ? file.folder : ""].filter(Boolean).join(" · ");
    const open = () => { if (selectionActive) { if (writable) toggle(file.name); } else setPreviewFile(file); };
    return (
      <div key={file.name} className={`project-file-item pf-item${checked ? " is-selected" : ""}${fresh.has(file.name) ? " is-new" : ""}`}
        draggable={!selectionActive && projectWide && writable && folders.length > 0}
        onDragStart={(event) => { event.dataTransfer.setData("application/x-noyau-file", file.name); event.dataTransfer.effectAllowed = "move"; }}>
        {writable
          ? <label className="pf-check" title={tr("Sélectionner")}><input type="checkbox" checked={checked} onChange={() => toggle(file.name)} aria-label={tr("Sélectionner {0}", file.name)} /><span aria-hidden="true"><AppIcon name="check" size={12} /></span></label>
          : <span className="pf-check is-locked" aria-hidden="true" />}
        <Thumb project={project} file={file} kind={fileKindName} kit={kit} large={prefs.view === "grid"} />
        <div className="project-file-info">
          <button type="button" className="project-file-name pf-open" onClick={open} title={file.name} aria-label={selectionActive ? undefined : tr("Ouvrir {0}", file.name)}>{file.name}</button>
          <span className="project-file-meta">{meta}</span>
        </div>
        <span className="project-file-size">{formatFileBytes(file.size)}</span>
        <span className="project-file-date" title={file.updatedAt ? new Date(file.updatedAt).toLocaleString(LOCALE) : undefined}>{file.updatedAt ? dateLabel(file.updatedAt) : ""}</span>
        {renderActions(file)}
      </div>
    );
  };

  const renderFolder = (name) => {
    const count = folderCount(name);
    const shared = listingMeta.folderSharing[name];
    return (
      <div key={`folder-${name}`} className={`project-file-item project-folder-item pf-item${dropFolder === name ? " drop" : ""}`} {...folderDrop(name)}>
        <span className="pf-check is-locked" aria-hidden="true" />
        <span className="pf-thumb kind-folder" aria-hidden="true"><FileTypeIcon directory size={prefs.view === "grid" ? 34 : 20} /></span>
        <div className="project-file-info">
          <button type="button" className="project-file-name pf-open" onClick={() => { setOpenFolder(name); clearSelection(); }} title={tr("Ouvrir le dossier")}>{name}</button>
          <span className="project-file-meta">{plural(count, "{0} fichier", "{0} fichiers")}{shared ? ` · ${tr("partagé")}` : ""}</span>
        </div>
        <span className="project-file-size">{plural(count, "{0} fichier", "{0} fichiers")}</span>
        <span className="project-file-date">{shared ? tr("partagé") : ""}</span>
        <div className="project-file-actions">
          {listingMeta.access === "owner" && <button type="button" className={`project-file-btn share${shared ? " is-shared" : ""}`} onClick={() => setFolderToShare(name)} title={tr("Partager le dossier")} aria-label={tr("Partager le dossier {0}", name)}><AppIcon name={shared ? "people" : "share"} size={16} /></button>}
          {canManage && <button type="button" className="project-file-btn danger" onClick={() => deleteFolder(name)} title={tr("Supprimer le dossier (les fichiers sont conservés)")} aria-label={tr("Supprimer le dossier {0}", name)}><AppIcon name="trash" size={16} /></button>}
        </div>
      </div>
    );
  };

  const kindLabel = tr(KIND_LABELS[kind]).toLowerCase();
  const emptyState = () => {
    if (loading) return null;
    if (!files.length && !folders.length && !currentFolder) {
      return (
        <div className="pf-empty pf-empty-first">
          <span className="pf-empty-icon"><AppIcon name="folder" size={26} /></span>
          <strong>{tr("Aucun fichier pour l'instant")}</strong>
          <p>{canWriteHere ? (compact ? tr("Ajoute des photos ou des fichiers : ils sont partagés avec les agents du projet, qui y déposent aussi leurs livrables.") : tr("Glisse des fichiers ici, ou choisis-les sur ton ordinateur. Ils sont partagés avec les agents du projet, qui y déposent aussi leurs livrables.")) : tr("Les fichiers partagés avec toi apparaîtront ici.")}</p>
          {canWriteHere && <button type="button" className="pf-btn primary" onClick={() => (compact ? addMenu.setOpen(true) : pickerRef.current?.click())}><AppIcon name="plus" size={16} />{tr("Choisir des fichiers")}</button>}
          {canWriteHere && !compact && <small>{tr("Astuce : copie une capture d'écran, puis {0} ici pour l'ajouter.", pasteKey)}</small>}
        </div>
      );
    }
    if (entries.files.length || entries.folders.length) return null;
    if (query.trim()) {
      return (
        <div className="pf-empty">
          <strong>{kind === "all" ? tr("Aucun fichier ne correspond à « {0} »", query.trim()) : tr("Aucun fichier de type {0} ne correspond à « {1} »", kindLabel, query.trim())}</strong>
          <p>{tr("Vérifie l'orthographe ou cherche une partie du nom.")}</p>
          <button type="button" className="pf-btn" onClick={() => setQuery("")}>{tr("Effacer la recherche")}</button>
        </div>
      );
    }
    if (kind !== "all") {
      return (
        <div className="pf-empty">
          <strong>{tr("Aucun fichier de type {0}", kindLabel)}</strong>
          <button type="button" className="pf-btn" onClick={() => setKind("all")}>{tr("Voir tous les fichiers")}</button>
        </div>
      );
    }
    return (
      <div className="pf-empty">
        <strong>{tr("Ce dossier est vide")}</strong>
        <p>{canWriteHere ? (compact ? tr("Ajoute des fichiers avec le bouton « Ajouter ».") : tr("Glisse des fichiers ici, ou utilise « Ajouter ».")) : tr("Rien n'a encore été partagé dans ce dossier.")}</p>
      </div>
    );
  };

  const trashView = (
    <div className="pf-trash">
      <div className="pf-crumbs">
        <button type="button" className="pf-btn ghost" onClick={() => setTrashOpen(false)}><AppIcon name="chevron-left" size={16} />{tr("Retour aux fichiers")}</button>
      </div>
      <div className="pf-trash-intro">
        <div>
          <strong>{tr("Corbeille")}</strong>
          <p>{sort?.retention?.expireDays
            ? tr("Les fichiers supprimés restent ici {0} jours, puis sont effacés pour de bon. Les fichiers d'agents inchangés depuis {1} jours y arrivent seuls ; les tiens n'y vont jamais sans toi.", trashDays, sort.retention.expireDays)
            : tr("Les fichiers supprimés restent ici {0} jours, puis sont effacés pour de bon.", trashDays)}</p>
        </div>
        {trash.length > 0 && <button type="button" className="pf-btn danger-soft" disabled={Boolean(trashBusy)} onClick={() => trashAction("empty")}>{trashBusy === "all" ? tr("Suppression…") : tr("Vider la corbeille")}</button>}
      </div>
      {!trash.length && <div className="pf-empty"><span className="pf-empty-icon"><AppIcon name="trash" size={24} /></span><strong>{tr("La corbeille est vide")}</strong></div>}
      {trash.length > 0 && (
        <ul className="pf-trash-list">
          {[...trash].reverse().map((item) => {
            const days = Math.max(0, Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 86_400_000));
            return (
              <li key={item.id}>
                <span className="pf-thumb" aria-hidden="true"><FileTypeIcon extension={`.${String(item.name).split(".").pop()}`} size={20} /></span>
                <span className="pf-trash-info">
                  <b title={item.name}>{item.name}</b>
                  <small>{[formatFileBytes(item.size), item.manual ? "" : item.reason, plural(days, "effacé dans {0} jour", "effacé dans {0} jours")].filter(Boolean).join(" · ")}</small>
                </span>
                <button type="button" className="pf-btn" disabled={Boolean(trashBusy)} onClick={() => trashAction("restore", item)}>{trashBusy === item.id ? "…" : tr("Restaurer")}</button>
                <button type="button" className="project-file-btn danger" disabled={Boolean(trashBusy)} onClick={() => trashAction("forever", item)} title={tr("Supprimer définitivement")} aria-label={tr("Supprimer définitivement {0}", item.name)}><AppIcon name="trash" size={16} /></button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <section ref={rootRef} className={`project-files pf view-${prefs.view}${compact ? " is-compact" : ""}${selectionActive ? " is-selecting" : ""}`} aria-label={tr("Fichiers partagés")} onKeyDown={onKeyDown} {...dropHandlers}>
      <input type="file" multiple hidden ref={pickerRef} onChange={(event) => uploadMany([...event.target.files])} />
      <input type="file" multiple hidden accept="image/*,video/*" ref={mediaPickerRef} onChange={(event) => uploadMany([...event.target.files])} />

      <div className="pf-top">
        <div className="pf-head">
          <div className="pf-title">
            <strong>{tr("Fichiers partagés")}</strong>
            <span aria-live="polite">{progress ? tr("Envoi {0} sur {1} · {2}", progress.index, progress.total, progress.name) : sort?.status === "running" ? tr("Ménage en cours par un agent…") : summary}</span>
          </div>
          {!canWriteHere && <span className="todo-readonly-badge" title={tr("Partagé en lecture seule : aperçu et téléchargement seulement.")}>{tr("Lecture seule")}</span>}
          {canManage && !trashOpen && (
            <button type="button" className="pf-btn ghost pf-trash-btn" onClick={() => { setTrashOpen(true); clearSelection(); }} title={tr("Les fichiers supprimés y restent {0} jours", trashDays)}>
              <AppIcon name="trash" size={16} /><span className="pf-label">{tr("Corbeille")}</span>{trash.length > 0 && <span className="pf-count">{trash.length}</span>}
            </button>
          )}
          {moreItems.length > 0 && (
            <div className="pf-pop" ref={moreMenu.ref}>
              <button type="button" className="pf-btn ghost icon" aria-label={tr("Plus d'actions sur les fichiers")} aria-haspopup="menu" aria-expanded={moreMenu.open} onClick={() => moreMenu.setOpen((value) => !value)}><AppIcon name="more" size={16} /></button>
              {moreMenu.open && <div className="pf-menu" role="menu">{moreItems.map((item) => <MenuItem key={item.label} icon={item.icon} hint={item.hint} onClick={item.run}>{item.label}</MenuItem>)}</div>}
            </div>
          )}
          {addButton}
        </div>
        {progress && <div className="pf-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.index - 1}><i style={{ width: `${((progress.index - 0.5) / progress.total) * 100}%` }} /></div>}

        {!trashOpen && (files.length > 0 || folders.length > 0) && (
          <div className="pf-toolbar">
            <label className="pf-search">
              <AppIcon name="search" size={15} />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Rechercher un fichier")} aria-label={tr("Rechercher un fichier")}
                onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }} />
            </label>
            <div className="pf-tools">
              <div className="pf-pop" ref={sortMenu.ref}>
                <button type="button" className="pf-btn ghost pf-sort-btn" aria-label={sortLabel} title={sortLabel} aria-haspopup="menu" aria-expanded={sortMenu.open} onClick={() => sortMenu.setOpen((value) => !value)}>
                  <AppIcon name="swap" size={15} /><span className="pf-label">{tr(SORT_LABELS[prefs.sort.key])}</span><span className="pf-dir" aria-hidden="true">{prefs.sort.dir === "asc" ? "↑" : "↓"}</span>
                </button>
                {sortMenu.open && (
                  <div className="pf-menu" role="menu" aria-label={tr("Trier")}>
                    <span className="pf-menu-heading">{tr("Trier par")}</span>
                    {SORT_KEYS.map((key) => <MenuItem key={key} checked={prefs.sort.key === key} onClick={() => setSortKey(key)}>{tr(SORT_LABELS[key])}</MenuItem>)}
                    <span className="pf-menu-sep" />
                    {["asc", "desc"].map((dir) => <MenuItem key={dir} checked={prefs.sort.dir === dir} onClick={() => updatePrefs({ sort: { key: prefs.sort.key, dir } })}>{tr(DIRECTION_LABELS[prefs.sort.key][dir])}</MenuItem>)}
                  </div>
                )}
              </div>
              <div className="pf-views" role="group" aria-label={tr("Affichage")}>
                <button type="button" aria-pressed={prefs.view === "list"} aria-label={tr("Vue liste")} title={tr("Vue liste")} onClick={() => updatePrefs({ view: "list" })}><AppIcon name="list" size={16} /></button>
                <button type="button" aria-pressed={prefs.view === "grid"} aria-label={tr("Vue grille")} title={tr("Vue grille")} onClick={() => updatePrefs({ view: "grid" })}><AppIcon name="grid" size={16} /></button>
              </div>
              {compact && !selectionActive && selectable.length > 0 && <button type="button" className="pf-btn ghost" onClick={() => setSelecting(true)}>{tr("Sélectionner")}</button>}
            </div>
            {visibleKinds.length > 2 && (
              <div className="pf-chips" role="group" aria-label={tr("Filtrer par type")}>
                {visibleKinds.map((item) => (
                  <button key={item} type="button" className="pf-chip" aria-pressed={kind === item} onClick={() => setKind(item)}>
                    {tr(KIND_LABELS[item])}<span className="pf-count">{counts[item]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {!trashOpen && selectionActive && (
          <div className="project-files-selectbar pf-selectbar" role="toolbar" aria-label={tr("Sélection")}>
            <button type="button" className="pf-btn ghost icon" onClick={clearSelection} aria-label={tr("Annuler la sélection")} title={tr("Annuler la sélection")}><AppIcon name="close" size={16} /></button>
            <strong>{selected.size ? plural(selected.size, "{0} sélectionné", "{0} sélectionnés") : tr("Touche les fichiers à sélectionner")}</strong>
            <button type="button" className="pf-btn ghost pf-select-all" onClick={() => setSelected(selected.size === selectable.length ? new Set() : new Set(selectable.map((file) => file.name)))}>
              {selected.size === selectable.length && selected.size ? tr("Tout désélectionner") : tr("Tout sélectionner")}
            </button>
            <span className="pf-spacer" />
            <button type="button" className="pf-btn ghost" disabled={!selected.size || busy} onClick={() => downloadFiles([...selected])} aria-label={tr("Télécharger")} title={tr("Télécharger")}><AppIcon name="download" size={16} /><span className="pf-label">{tr("Télécharger")}</span></button>
            <button type="button" className="pf-btn ghost" disabled={!selected.size || busy} onClick={() => shareFiles([...selected])} aria-label={tr("Partager")} title={tr("Partager")}><AppIcon name="share" size={16} /><span className="pf-label">{tr("Partager")}</span></button>
            {projectWide && folders.length > 0 && selected.size > 0 && (
              <MenuSelect className="project-files-move-menu" label={tr("Ranger dans un dossier")} value="__"
                options={[{ value: "__", label: tr("Ranger dans…") }, { value: "", label: tr("Tous les fichiers") }, ...folders.filter((name) => canWriteFolder(name)).map((name) => ({ value: name, label: name }))]}
                onChange={(value) => { if (value !== "__") moveSelected(value); }} />
            )}
            <button type="button" className="pf-btn danger-soft" disabled={!selected.size || busy} onClick={() => trashFiles([...selected])} aria-label={projectWide ? tr("Mettre à la corbeille") : tr("Supprimer")} title={projectWide ? tr("Mettre à la corbeille") : tr("Supprimer")}>
              <AppIcon name="trash" size={16} /><span className="pf-label">{projectWide ? tr("Mettre à la corbeille") : tr("Supprimer")}</span>
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className={`pf-notice ${notice.tone}`} role="alert">
          <AppIcon name={notice.tone === "error" ? "alert" : "info"} size={16} />
          <p>{notice.text}</p>
          {notice.action && <button type="button" className="pf-btn" onClick={() => { const run = notice.action.run; setNotice(null); run(); }}>{notice.action.label}</button>}
          <button type="button" className="pf-btn ghost icon" onClick={() => setNotice(null)} aria-label={tr("Fermer le message")}><AppIcon name="close" size={14} /></button>
        </div>
      )}
      {projectWide && <FileSortPanel project={project} api={api} sort={sort} onChanged={loadFiles} showTrash={false} />}

      {agentDialog && (
        <Modal onClose={() => setAgentDialog(null)} dismissible={!agentDialog.sending} size="md" className="project-files-dialog pf-dialog" as="form"
          onSubmit={(event) => { event.preventDefault(); void sendToAgent(); }}
          title={agentDialog.mode === "ask" ? tr("Demander un fichier à un agent") : tr("Transmettre « {0} » à un agent", agentDialog.file?.name)}
          actions={[
            { key: "cancel", label: tr("Annuler"), onClick: () => setAgentDialog(null), disabled: agentDialog.sending },
            { key: "send", type: "submit", variant: "primary", busy: agentDialog.sending, disabled: agentDialog.sending || !agentDialog.agentId, label: agentDialog.sending ? tr("Envoi…") : tr("Envoyer à l'agent") },
          ]}>
          <label htmlFor="pf-dialog-agent">{tr("Agent")}</label>
          <select id="pf-dialog-agent" value={agentDialog.agentId} onChange={(event) => setAgentDialog((dialog) => ({ ...dialog, agentId: event.target.value }))}>
            {agents.map((agent) => <option key={agent.id} value={agent.id}>{`${agent.name} · ${assistantMeta[agent.assistant]?.label || agent.assistant}`}</option>)}
          </select>
          <label htmlFor="pf-dialog-prompt">{tr("Message pour l'agent (facultatif)")}</label>
          <input id="pf-dialog-prompt" type="text" value={agentDialog.prompt} onChange={(event) => setAgentDialog((dialog) => ({ ...dialog, prompt: event.target.value }))}
            placeholder={agentDialog.mode === "ask" ? tr("Ex. : génère un CSV récapitulatif des ventes") : tr("Ex. : lis ce fichier et corrige les erreurs")} />
          {agentDialog.error && <p className="form-error" role="alert">{agentDialog.error}</p>}
        </Modal>
      )}

      {trashOpen ? trashView : (
        <>
          {(currentFolder || entries.searching) && (
            <div className="pf-crumbs">
              {currentFolder && !entries.searching && (
                <>
                  <button type="button" className={`pf-crumb project-folder-back${dropFolder === null ? " drop" : ""}`} onClick={() => { setOpenFolder(null); clearSelection(); }} {...folderDrop(null)}><AppIcon name="chevron-left" size={15} />{tr("Tous les fichiers")}</button>
                  <span aria-hidden="true">/</span>
                  <strong>{currentFolder}</strong>
                </>
              )}
              {entries.searching && <span className="pf-crumb-note">{plural(entries.files.length, "{0} résultat dans tout le projet", "{0} résultats dans tout le projet")}</span>}
            </div>
          )}
          {newFolder !== null && (
            <form className="pf-newfolder" onSubmit={createFolder}>
              <AppIcon name="folder" size={18} />
              <input autoFocus value={newFolder} onChange={(event) => setNewFolder(event.target.value)} placeholder={tr("Nom du dossier")} aria-label={tr("Nom du nouveau dossier")} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setNewFolder(null); } }} />
              <button type="submit" className="pf-btn primary">{tr("Créer")}</button>
              <button type="button" className="pf-btn ghost" onClick={() => setNewFolder(null)}>{tr("Annuler")}</button>
            </form>
          )}
          {prefs.view === "list" && (entries.files.length > 0 || entries.folders.length > 0 || (loading && !files.length)) && (
            <div className="project-files-head pf-columns">
              <span />
              <span />
              {[["name", tr("Nom"), "project-file-info"], ["size", tr("Taille"), "project-file-size"], ["date", tr("Modifié"), "project-file-date"]].map(([key, label, className]) => (
                <span key={key} className={className} aria-sort={prefs.sort.key === key ? (prefs.sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                  <button type="button" className={prefs.sort.key === key ? "active" : ""} onClick={() => toggleColumn(key)}>{label}{prefs.sort.key === key && <span aria-hidden="true">{prefs.sort.dir === "asc" ? " ↑" : " ↓"}</span>}</button>
                </span>
              ))}
              <span />
            </div>
          )}
          <div className={`project-files-list pf-list${loading && !files.length ? " is-loading" : ""}`} aria-busy={loading || undefined}>
            {entries.folders.map(renderFolder)}
            {entries.files.map(renderFile)}
            {loading && !files.length && !folders.length && Array.from({ length: 4 }, (_, index) => (
              <div key={`skeleton-${index}`} className="project-file-item project-file-skeleton pf-item" aria-hidden="true">
                <span className="pf-check is-locked" /><span className="pf-thumb" />
                <div className="project-file-info"><span className="project-file-name" /><span className="project-file-meta" /></div>
                <span className="project-file-size" /><span className="project-file-date" />
              </div>
            ))}
          </div>
          {emptyState()}
          {canWriteHere && !compact && (files.length > 0 || folders.length > 0) && (
            <button type="button" className="pf-dropzone" onClick={() => pickerRef.current?.click()}>
              <AppIcon name="arrowUp" size={16} />
              <span>{tr("Glisse des fichiers ici ou clique pour les choisir")}</span>
              <small>{tr("Capture d'écran copiée ?")} <kbd>{pasteKey}</kbd></small>
            </button>
          )}
        </>
      )}

      {dragging && (
        <div className={`pf-dropover${canWriteHere ? "" : " is-locked"}`} aria-hidden="true">
          <div>
            <AppIcon name={canWriteHere ? "arrowUp" : "lock"} size={26} />
            <strong>{canWriteHere ? (currentFolder ? tr("Dépose pour ajouter dans « {0} »", currentFolder) : tr("Dépose pour ajouter au projet")) : tr("Dossier en lecture seule")}</strong>
            <span>{canWriteHere ? tr("Tout type de fichier, 500 Mo maximum chacun") : tr("Tu ne peux pas ajouter de fichiers ici.")}</span>
          </div>
        </div>
      )}

      {toast && (
        <div className="pf-toast" role="status">
          <span>{toast.text}</span>
          {toast.action && <button type="button" onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      )}

      {folderToShare && (
        <React.Suspense fallback={null}>
          <ShareDialog api={api} title={folderToShare} kindLabel={tr("Dossier de Fichiers · {0}", project.name)} sharing={listingMeta.folderSharing[folderToShare]} ownerId={profileId()}
            onSave={async (sharing) => { await api(`${base}/folders/${encodeURIComponent(folderToShare)}/sharing`, { method: "PUT", body: JSON.stringify({ sharing }) }); await loadFiles({ quiet: true }); }}
            onClose={() => setFolderToShare(null)} />
        </React.Suspense>
      )}
      {previewFile && (
        <ProjectFilePreviewModal file={previewFile} files={entries.files.some((file) => file.name === previewFile.name) ? entries.files : files} project={project}
          onClose={() => setPreviewFile(null)} onSelectFile={(file) => setPreviewFile(file)} onDownload={(name) => downloadFiles([name])} />
      )}
    </section>
  );
}

export { MAX_UPLOAD_BYTES };
