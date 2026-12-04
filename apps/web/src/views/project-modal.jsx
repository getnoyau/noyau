// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect, useCallback } from "react";
import { tr, trKey } from "../i18n.js";
import { validPermissionMode } from "../../../../packages/shared/permission-modes.js";
import { projectFolder } from "../../../../packages/shared/project-folder.js";
import { useDirty, Modal } from "../ui/modal.jsx";
import { AppIcon } from "../app-icon.jsx";
import { NoyauLoading } from "../noyau-loader.jsx";
import { PermissionModeField } from "../permission-modes.jsx";
import { ProjectSetupPanel } from "../project-setup-panel.jsx";
import { api } from "../app/api.js";
import { ShareDialog } from "../app/lazy-views.jsx";
import { activeProfileId } from "../app/profile.js";
import { ProjectImage } from "../app/project-icons.jsx";

const RepoPicker = React.lazy(() => import("../git-accounts.jsx").then((module) => ({ default: module.RepoPicker })));

function sharingSummary(sharing) {
  const level = (access) => (access === "read" ? tr("common.read") : tr("common.edit3"));
  if (sharing?.mode === "everyone") return tr("projects.allUsers", level(sharing.access || "write"));
  if (sharing?.mode === "users" && sharing.users?.length) return tr(sharing.users.length > 1 ? "{0} people" : "{0} person", sharing.users.length);
  return tr("projects.privateOnly");
}

const SANDBOX_HINT = {
  "agent-user": trKey("projects.separateAgentUserAlreadyIsolates"),
  "forced-off": trKey("projects.isolationTurnedOffNoyauCommand"),
  missing: trKey("projects.bubblewrapMissingMachineCommandsEvery"),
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
      ? tr("projects.projectsGitHooksScriptsPreviews")
      : tr("projects.gitHooksScriptsPreviewsRun");
  return <>
    <label className="checkbox-option project-trust-row"><span><strong>{tr("projects.trustedProjectCommandsWithoutIsolation")}</strong><small>{hint}</small></span><input type="checkbox" role="switch" className="project-switch" checked={trusted} disabled={busy} onChange={(event) => toggle(event.target.checked)} aria-label={tr("projects.trustedProjectCommandsWithoutIsolation")} /></label>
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
      title={project ? tr("projects.editProject") : tr("projects.createProject")}
      as={repoMode ? "section" : "form"} onSubmit={repoMode ? undefined : submit} dirty={!repoMode && !loading && dirty}
      actions={repoMode ? null : [
        { key: "cancel", label: tr("common.cancel"), dismiss: true },
        { key: "save", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("common.saving") : project ? tr("common.save") : tr("projects.createProject2") },
      ]}>
        {!project && (
          <div className="project-source" role="radiogroup" aria-label={tr("projects.projectSource")}>
            {[["folder", "folder", tr("common.folder"), tr("projects.newAlreadyMachine")], ["repo", "branch", tr("projects.repository"), tr("projects.cloneGithubGitlab")]].map(([value, icon, label, hint]) => (
              <button key={value} type="button" role="radio" aria-checked={source === value} className={source === value ? "active" : ""} onClick={() => setSource(value)}>
                <span className="project-source-icon"><AppIcon name={icon} size={18}/></span>
                <span className="project-source-text"><strong>{label}</strong><small>{hint}</small></span>
              </button>
            ))}
          </div>
        )}
        {repoMode ? (
          <div className="project-repo-pane">
            <React.Suspense fallback={<NoyauLoading size={34} label={tr("common.loading")}/>}>
              <RepoPicker api={api} onCloned={onSaved} onCancel={onClose} onOpenSettings={onOpenGitSettings} />
            </React.Suspense>
          </div>
        ) : (
          <>
          <label htmlFor="project-name">{tr("common.name")}</label>
          <input id="project-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Noyau" autoFocus />
          <label htmlFor="project-folder">{tr("projects.projectFolder")}{" "}<small className="label-optional">{tr("common.optional")}</small></label>
          <input id="project-folder" value={rootPath} onChange={(event) => setRootPath(event.target.value)} placeholder={automaticFolder} autoComplete="off" spellCheck="false" />
          <p className="form-hint project-folder-hint">{rootPath.trim()
            ? tr("projects.plainNameGoesProjectsFolder")
            : tr("projects.emptyNoyauCreatesFirstAgent", automaticFolder)}</p>

          {project && (
            <div className="project-logo-picker-section">
              <label>{tr("projects.projectLogoLong")}</label>
              <div className="project-logo-preview-row">
                <div className="project-logo-preview-box">
                  {logoPath ? (
                    <ProjectImage
                      src={`/api/projects/${project.id}/image-file?path=${encodeURIComponent(logoPath)}`}
                      alt={tr("projects.selectedLogo")}
                    />
                  ) : (
                    <ProjectImage
                      src={project.logoUrl}
                      alt={tr("projects.projectLogo")}
                      onError={(e) => { e.currentTarget.style.display = "none"; }}
                    />
                  )}
                </div>
                <div className="project-logo-details">
                  <strong>{logoPath ? tr("projects.customLogoSelected") : tr("projects.automaticLogo")}</strong>
                  <small>{logoPath ? logoPath.split("/").pop() : tr("projects.detectedProjectsFoldersAgents")}</small>
                </div>
                <div className="project-logo-actions">
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => setShowPicker((prev) => !prev)}
                  >
                    {showPicker ? tr("common.close") : tr("projects.change")}
                  </button>
                  {logoPath && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => setLogoPath(null)}
                      title={tr("projects.revertAutomaticallyDetectedLogo")}
                    >
                      {tr("common.auto")}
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
                    placeholder={tr("projects.filterProjectImages")}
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
                      <div className="project-logo-loading-more">{tr("projects.loadingImages")}</div>
                    )}
                    {!imagesLoading && images.length === 0 && (
                      <div className="project-logo-empty-hint">{tr("projects.noImagesFoundProject")}</div>
                    )}
                  </div>
                  {hasMore && !imagesLoading && (
                    <p className="form-hint" style={{ marginTop: "6px", marginBottom: "0" }}>
                      {tr("projects.scrollDownLoadMoreImages")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="project-options">
          {project?.id && project.canEdit !== false ? (
            <div className="checkbox-option project-share-row"><AppIcon name={sharing?.mode && sharing.mode !== "private" ? "people" : "lock"} size={16}/><span><strong>{tr("projects.sharing")}</strong><small>{sharingSummary(sharing)}</small></span><button type="button" className="ghost" onClick={() => setSharingOpen(true)}>{tr("common.manage")}</button></div>
          ) : (
            <label className="checkbox-option"><span><strong>{tr("projects.shareProject")}</strong><small>{tr("projects.otherProfilesMachineWillSee")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={shared} onChange={(event) => setShared(event.target.checked)} /></label>
          )}
          <label className="checkbox-option"><span><strong>{tr("common.trackRequestsTasks")}</strong><small>{tr("projects.whenAskProjectAgentChange")}</small></span><input type="checkbox" role="switch" className="project-switch" checked={todoTracking} onChange={(event) => setTodoTracking(event.target.checked)} /></label>
          {isAdmin && project?.id && <TrustedCommandsSwitch project={project} />}
          </div>
          <details className="new-agent-options" open={Boolean(defaultPermissionMode)}><summary>{tr("projects.permissionsNewAgents")}</summary>
            <PermissionModeField value={defaultPermissionMode || "full"} onChange={setDefaultPermissionMode} name="project-permission-mode" legend="Default mode"/>
          </details>
          {project?.id && (
            <details className="project-setup-wrap">
              <summary>{tr("projects.worktreesScriptsRepositoriesNoyauJson")}</summary>
              <ProjectSetupPanel projectId={project.id} api={api} canEdit={project.canEdit !== false} />
            </details>
          )}
          {error && <p className="form-error">{error}</p>}
          </>
        )}
    </Modal>
      {sharingOpen && (
        <React.Suspense fallback={null}>
          <ShareDialog api={api} title={project.name} kindLabel={tr("projects.wholeProjectAgentsTodoFiles")} sharing={sharing} ownerId={activeProfileId()}
            onSave={async (next) => { const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: JSON.stringify({ sharing: next }) }); setSharing(result.project?.sharing || next); setShared(Boolean(result.project?.shared)); }}
            onClose={() => setSharingOpen(false)} />
        </React.Suspense>
      )}
    </>
  );
}
