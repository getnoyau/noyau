// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect, useCallback } from "react";
import { tr, trKey } from "../i18n.js";
import { validPermissionMode } from "../../shared/permission-modes.js";
import { projectFolder } from "../../shared/project-folder.js";
import { useDirty, Modal } from "../ui/modal.jsx";
import { AppIcon } from "../app-icon.jsx";
import { NoyauLoading } from "../noyau-loader.jsx";
import { PermissionModeField } from "../permission-modes.jsx";
import { ProjectSetupPanel } from "../project-setup-panel.jsx";
import { ProjectImage, ShareDialog, activeProfileId, api } from "../main.jsx";

const RepoPicker = React.lazy(() => import("../git-accounts.jsx").then((module) => ({ default: module.RepoPicker })));

function sharingSummary(sharing) {
  const level = (access) => (access === "read" ? tr("lecture") : tr("modification"));
  if (sharing?.mode === "everyone") return tr("Tous les utilisateurs · {0}", level(sharing.access || "write"));
  if (sharing?.mode === "users" && sharing.users?.length) return tr(sharing.users.length > 1 ? "{0} personnes" : "{0} personne", sharing.users.length);
  return tr("Privé : vous seul.");
}

const SANDBOX_HINT = {
  "agent-user": trKey("L'utilisateur séparé des agents isole déjà les commandes de tous les projets."),
  "forced-off": trKey("Isolation coupée par NOYAU_COMMAND_SANDBOX=0 : les commandes de tous les projets tournent sans isolation."),
  missing: trKey("bubblewrap est absent de cette machine : les commandes de tous les projets tournent sans isolation."),
};

// Admin only: git hooks, project scripts and previews of an untrusted project run in a bubblewrap sandbox.
function TrustedCommandsSwitch({ project }) {
  const [trusted, setTrusted] = useState(project.trustedCommands === true);
  const [sandbox, setSandbox] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api("/api/system/command-sandbox").then(setSandbox, () => {}); }, []);
  async function toggle(next) {
    setBusy(true); setError("");
    try {
      const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ trustedCommands: next }) });
      setTrusted(result.project?.trustedCommands === true);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const hint = sandbox && !sandbox.available
    ? tr(SANDBOX_HINT[sandbox.reason] || SANDBOX_HINT.missing)
    : trusted
      ? tr("Hooks git, scripts et aperçus de ce projet tournent avec les droits de Noyau : ils voient ses données et les identifiants de la machine.")
      : tr("Hooks git, scripts et aperçus tournent isolés : ils n'écrivent que dans le projet et ne voient ni les données de Noyau, ni les clés SSH, ni les identifiants des moteurs et du cloud.");
  return <>
    <label className="checkbox-option project-trust-row"><span><strong>{tr("Projet de confiance : commandes sans isolation")}</strong><small>{hint}</small></span><input type="checkbox" role="switch" className="project-switch" checked={trusted} disabled={busy} onChange={(event) => toggle(event.target.checked)} aria-label={tr("Projet de confiance : commandes sans isolation")} /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
  </>;
}

export function ProjectModal({ project, isAdmin = false, onClose, onSaved, onOpenGitSettings }) {
  const [source, setSource] = useState("folder");
  const [name, setName] = useState(project?.name || "");
  const [rootPath, setRootPath] = useState(project?.rootPath || "");
  const [workspaceRoot, setWorkspaceRoot] = useState(null);
  const [shared, setShared] = useState(Boolean(project?.shared));
  const [sharing, setSharing] = useState(project?.sharing || null);
  const [sharingOpen, setSharingOpen] = useState(false);
  const [todoTracking, setTodoTracking] = useState(project?.todoTracking !== false);
  const [defaultPermissionMode, setDefaultPermissionMode] = useState(validPermissionMode(project?.defaultPermissionMode));
  const [logoPath, setLogoPath] = useState(project?.logoPath || null);
  const [showPicker, setShowPicker] = useState(false);
  const [images, setImages] = useState([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => { api("/api/config").then((config) => setWorkspaceRoot(config.workspaceRoot || null)).catch(() => {}); }, []);
  const automaticFolder = projectFolder({ name }, workspaceRoot).path;

  const fetchImages = useCallback(async (offset = 0, reset = false, search = "") => {
    if (!project?.id) return;
    setImagesLoading(true);
    try {
      const q = new URLSearchParams({ offset: String(offset), limit: "30" });
      if (search) q.set("search", search);
      const res = await api(`/api/projects/${project.id}/images?${q}`);
      setImages((prev) => (reset ? res.images : [...prev, ...res.images]));
      setHasMore(Boolean(res.hasMore));
    } catch {
      // Ignorer erreur de listage images
    } finally {
      setImagesLoading(false);
    }
  }, [project?.id]);

  useEffect(() => {
    if (showPicker && project?.id && images.length === 0 && !imagesLoading) {
      fetchImages(0, true, searchQuery);
    }
  }, [showPicker, project?.id, images.length, imagesLoading, fetchImages, searchQuery]);

  function handleLogoSearch(event) {
    const val = event.target.value;
    setSearchQuery(val);
    fetchImages(0, true, val);
  }

  function handleGridScroll(event) {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 60 && hasMore && !imagesLoading) {
      fetchImages(images.length, false, searchQuery);
    }
  }

  const repoMode = !project && source === "repo";
  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const result = await api(project ? `/api/projects/${project.id}` : "/api/projects", {
        method: project ? "PATCH" : "POST",
        body: JSON.stringify({ name, rootPath: rootPath.trim() || null, ...(project ? {} : { shared }), todoTracking, logoPath, defaultPermissionMode }),
      });
      onSaved(result.project);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  const dirty = useDirty({ name: name.trim(), rootPath: rootPath.trim(), shared, sharing, todoTracking, defaultPermissionMode, logoPath });
  return (
    <>
    <Modal onClose={onClose} size="md" phone="full" className="project-modal ny-create-modal" titleId="project-modal-title"
      title={project ? tr("Modifier le projet") : tr("Créer un projet")}
      as={repoMode ? "section" : "form"} onSubmit={repoMode ? undefined : submit} dirty={!repoMode && !loading && dirty}
      actions={repoMode ? null : [
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "save", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Enregistrement…") : project ? tr("Enregistrer") : tr("Créer le projet") },
      ]}>
        {!project && (
          <div className="project-source" role="radiogroup" aria-label={tr("Source du projet")}>
            {[["folder", "folder", tr("Dossier"), tr("Nouveau ou déjà sur cette machine")], ["repo", "branch", tr("Depuis un dépôt"), tr("Cloner depuis GitHub ou GitLab")]].map(([value, icon, label, hint]) => (
              <button key={value} type="button" role="radio" aria-checked={source === value} className={source === value ? "active" : ""} onClick={() => setSource(value)}>
                <span className="project-source-icon"><AppIcon name={icon} size={18}/></span>
                <span className="project-source-text"><strong>{label}</strong><small>{hint}</small></span>
              </button>
            ))}
          </div>
        )}
        {repoMode ? (
          <div className="project-repo-pane">
            <React.Suspense fallback={<NoyauLoading size={34} label={tr("Chargement…")}/>}>
              <RepoPicker api={api} onCloned={onSaved} onCancel={onClose} onOpenSettings={onOpenGitSettings} />
            </React.Suspense>
          </div>
        ) : (
          <>
          <label htmlFor="project-name">{tr("Nom")}</label>
          <input id="project-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Noyau" autoFocus />
          <label htmlFor="project-folder">{tr("Dossier du projet")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
          <input id="project-folder" value={rootPath} onChange={(event) => setRootPath(event.target.value)} placeholder={automaticFolder} autoComplete="off" spellCheck="false" />
          <p className="form-hint project-folder-hint">{rootPath.trim()
            ? tr("Un nom simple est placé dans ton dossier projets et créé s'il n'existe pas.")
            : tr("Vide : Noyau crée {0} au premier agent. Pour un code existant, indique son chemin.", automaticFolder)}</p>

          {project && (
            <div className="project-logo-picker-section">
              <label>{tr("Logo du projet")}</label>
              <div className="project-logo-preview-row">
                <div className="project-logo-preview-box">
                  {logoPath ? (
                    <ProjectImage
                      src={`/api/projects/${project.id}/image-file?path=${encodeURIComponent(logoPath)}`}
                      alt={tr("Logo sélectionné")}
                    />
                  ) : (
                    <ProjectImage
                      src={project.logoUrl}
                      alt={tr("Logo projet")}
                      onError={(e) => { e.currentTarget.style.display = "none"; }}
                    />
                  )}
                </div>
                <div className="project-logo-details">
                  <strong>{logoPath ? tr("Logo personnalisé sélectionné") : tr("Logo automatique")}</strong>
                  <small>{logoPath ? logoPath.split("/").pop() : tr("Détecté dans les dossiers ou agents du projet")}</small>
                </div>
                <div className="project-logo-actions">
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => setShowPicker((prev) => !prev)}
                  >
                    {showPicker ? tr("Fermer") : tr("Changer…")}
                  </button>
                  {logoPath && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => setLogoPath(null)}
                      title={tr("Revenir au logo détecté automatiquement")}
                    >
                      {tr("Auto")}
                    </button>
                  )}
                </div>
              </div>

              {showPicker && (
                <div className="project-logo-browser">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={handleLogoSearch}
                    placeholder={tr("Filtrer les images du projet…")}
                    className="project-logo-search-input"
                  />
                  <div className="project-logo-grid" onScroll={handleGridScroll}>
                    {images.map((img) => {
                      const isSelected = logoPath === img.path;
                      return (
                        <button
                          key={img.path}
                          type="button"
                          className={`project-logo-thumb-btn ${isSelected ? "selected" : ""}`}
                          onClick={() => setLogoPath(img.path)}
                          title={`${img.relativePath} (${img.name})`}
                        >
                          <ProjectImage
                            src={`/api/projects/${project.id}/image-file?path=${encodeURIComponent(img.path)}`}
                            alt={img.name}
                            loading="lazy"
                          />
                          <span className="project-logo-thumb-label">{img.name}</span>
                          {isSelected && <span className="project-logo-thumb-check">✓</span>}
                        </button>
                      );
                    })}
                    {imagesLoading && (
                      <div className="project-logo-loading-more">{tr("Chargement des images…")}</div>
                    )}
                    {!imagesLoading && images.length === 0 && (
                      <div className="project-logo-empty-hint">{tr("Aucune image trouvée dans le projet.")}</div>
                    )}
                  </div>
                  {hasMore && !imagesLoading && (
                    <p className="form-hint" style={{ marginTop: "6px", marginBottom: "0" }}>
                      {tr("Défilez vers le bas pour charger davantage d'images.")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="project-options">
          {project?.id && project.canEdit !== false ? (
            <div className="checkbox-option project-share-row"><AppIcon name={sharing?.mode && sharing.mode !== "private" ? "people" : "lock"} size={16}/><span><strong>{tr("Partage")}</strong><small>{sharingSummary(sharing)}</small></span><button type="button" className="ghost" onClick={() => setSharingOpen(true)}>{tr("Gérer")}</button></div>
          ) : (
            <label className="checkbox-option"><span><strong>{tr("Partager le projet")}</strong><small>{tr("Les autres profils de cette machine verront le projet, avec ses agents, ses tâches et ses modules.")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={shared} onChange={(event) => setShared(event.target.checked)} /></label>
          )}
          <label className="checkbox-option"><span><strong>{tr("Suivre les demandes dans Tâches")}</strong><small>{tr("Quand tu demandes une évolution ou signales un bug à un agent du projet, une tâche est créée ou complétée.")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={todoTracking} onChange={(event) => setTodoTracking(event.target.checked)} /></label>
          {isAdmin && project?.id && <TrustedCommandsSwitch project={project} />}
          </div>
          <details className="new-agent-options" open={Boolean(defaultPermissionMode)}><summary>{tr("Autorisations des nouveaux agents")}</summary>
            <PermissionModeField value={defaultPermissionMode || "full"} onChange={setDefaultPermissionMode} name="project-permission-mode" legend="Mode proposé par défaut"/>
          </details>
          {project?.id && (
            <details className="project-setup-wrap">
              <summary>{tr("Worktrees, scripts et dépôts (noyau.json)")}</summary>
              <ProjectSetupPanel projectId={project.id} api={api} canEdit={project.canEdit !== false} />
            </details>
          )}
          {error && <p className="form-error">{error}</p>}
          </>
        )}
    </Modal>
      {sharingOpen && (
        <React.Suspense fallback={null}>
          <ShareDialog api={api} title={project.name} kindLabel={tr("Projet entier : agents, tâches, fichiers et modules")} sharing={sharing} ownerId={activeProfileId()}
            onSave={async (next) => { const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: next }) }); setSharing(result.project?.sharing || next); setShared(Boolean(result.project?.shared)); }}
            onClose={() => setSharingOpen(false)} />
        </React.Suspense>
      )}
    </>
  );
}
