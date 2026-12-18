// SPDX-License-Identifier: AGPL-3.0-only
// Skills manager: scopes (global, engines, Claude accounts, projects), SKILL.md editor, attached files,
// global skill sync via symlinks, trash. Desktop: three columns; phone: stacked navigation.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { listenCreate } from "./create-intents.js";
import { Markdown } from "./lazy-markdown.jsx";
import { AppIcon } from "./app-icon.jsx";
import { tr, trCount, LANGUAGE, LOCALE, trKey } from "./i18n.js";
import { listenBack, requestBack } from "./mobile/back-stack.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { parseFrontmatter, setFrontmatter, splitFrontmatter } from "../../../packages/shared/skill-frontmatter.js";
import { EngineLogo, hasEngineLogo } from "./engine-logo.jsx";
import { Modal } from "./ui/modal.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import { openPlaybook, playbooksUsing } from "./skill-links.js";
import { CertifiedCatalogue } from "./skills-certified.jsx";
import "./skills-manager.css";
import "./skills-certified.css";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const enc = encodeURIComponent;
const skillPath = (ref) => `/api/skills/${enc(ref.scope)}/${ref.root}/${enc(ref.name)}`;
const sameRef = (a, b) => Boolean(a && b && a.scope === b.scope && Number(a.root) === Number(b.root) && a.name === b.name);
const shortRoot = (root) => String(root || "").split("/").slice(-2).join("/");
const validName = (name) => NAME.test(name) && !name.includes("..");
// Destination scopes of a move or duplicate, grouped by kind.
const GROUPS = [["global", "skills.global"], ["project", "common.projects"], ["agent", "common.agents"], ["engine", "admin.engines"], ["account", "Claude accounts"]];
const TARGET_STATE = { installed: trKey("common.installed"), absent: trKey("misc.notInstalledAbsent"), conflict: trKey("common.conflict"), unavailable: trKey("misc.engineNotInstalled") };
// Most useful first: shared skills, then the agents you work with, then projects; engine plumbing stays folded.
const GROUP_LABELS = { agent: trKey("common.agents"), project: trKey("common.projects"), advanced: trKey("misc.enginesAccounts") };
const GROUP_HINTS = {
  agent: trKey("misc.skillsOwnedSingleAgent"),
  project: trKey("misc.versionedProjectFolder"),
  advanced: trKey("misc.skillFoldersEachEngineClaude"),
};
const SHORT_LIST = 5;
// Sidebar entries that are views, not scopes: they take the list and editor columns.
const SPECIAL_VIEWS = new Set(["trash", "certified"]);

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} Ko`;
  return `${Math.round(bytes / 104857.6) / 10} Mo`;
}

function formatSkillAge(ms) {
  if (!ms) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return tr("common.sAgo", sec);
  const min = Math.floor(sec / 60);
  if (min < 60) return tr("common.minAgo", min);
  const hr = Math.floor(min / 60);
  if (hr < 24) return tr("common.hAgo", hr);
  const days = Math.floor(hr / 24);
  if (days < 30) return tr("common.dAgo", days);
  return new Date(ms).toLocaleDateString(LOCALE);
}

function formatSkillExact(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" });
}

function useNarrow() {
  const query = "(max-width: 759px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return undefined;
    const update = () => setNarrow(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return narrow;
}

async function toBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function Dialog({ title, children, onClose, actions, dirty = false }) {
  const confirm = actions.some((action) => action.primary && action.danger);
  return (
    <Modal as="form" className="skills-dialog" size={confirm ? "sm" : "md"} tone={confirm ? "danger" : "accent"} title={title} onClose={onClose} dirty={dirty}
      onSubmit={(event) => { event.preventDefault(); const main = actions.find((action) => action.primary); if (main && !main.disabled) main.run(); }}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true },
        ...actions.map((action) => action.primary
          ? { key: action.label, label: action.label, type: "submit", variant: action.danger ? "danger" : "primary", disabled: action.disabled }
          : { key: action.label, label: action.label, className: action.danger ? "skills-dialog-danger" : "", disabled: action.disabled, onClick: action.run }),
      ]}>
      {children}
    </Modal>
  );
}

function NameField({ value, onChange, autoFocus = true, label = tr("skills.skillFolderName") }) {
  const invalid = value && !validName(value);
  return (
    <label className="skills-field">
      <span>{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value.replace(/\s+/g, "-"))} autoFocus={autoFocus} spellCheck={false} autoCapitalize="off" maxLength={64} aria-invalid={invalid || undefined} placeholder="mon-skill" />
      <small className={invalid ? "skills-field-error" : ""}>{invalid ? tr("skills.lettersDigitsDotDashUnderscore") : tr("skills.alsoCommandClaudeCodex", value || "mon-skill")}</small>
    </label>
  );
}

function RootPicker({ scope, value, onChange }) {
  if (!scope || scope.roots.length < 2) return null;
  return (
    <label className="skills-field">
      <span>{tr("common.folder")}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {scope.roots.map((root) => <option key={root.index} value={root.index}>{shortRoot(root.path)}</option>)}
      </select>
    </label>
  );
}

function FolderSelect({ folders, value, onChange }) {
  return (
    <select className="skills-folder-select" value={value} onChange={(event) => onChange(event.target.value)} aria-label={tr("skills.folderStorageFolder")}>
      <option value="">{tr("skills.noFolder")}</option>
      {[...new Set([...folders, ...(value ? [value] : [])])].map((folder) => <option key={folder} value={folder}>{folder}</option>)}
      <option value="__new__">{tr("skills.newFolder")}</option>
    </select>
  );
}

// Engines and Claude accounts show the engine's real mark; agents and projects use the app's icons (logo or engine mark).
function ScopeIcon({ scope, renderScopeIcon }) {
  const engine = scope.kind === "engine" ? scope.engine : scope.kind === "account" ? "claude" : null;
  if (engine && hasEngineLogo(engine)) return <span className={`skills-scope-icon brand ${engine}`} aria-hidden="true"><EngineLogo id={engine} size={14} /></span>;
  const custom = (scope.kind === "agent" || scope.kind === "project") && renderScopeIcon?.(scope);
  if (custom) return <span className="skills-scope-icon custom" aria-hidden="true">{custom}</span>;
  const name = scope.kind === "global" ? "share" : scope.kind === "trash" ? "trash" : scope.kind === "certified" ? "star" : scope.kind === "engine" ? "robot" : scope.kind === "account" ? "people" : "folder";
  return <span className={`skills-scope-icon ${scope.kind}`} aria-hidden="true"><AppIcon name={name} /></span>;
}

function TargetSwitches({ item, targets, busy, onToggle }) {
  const states = item.targets || {};
  const installable = targets.filter((target) => ["installed", "absent"].includes(states[target.id]));
  const allOn = installable.length > 0 && installable.every((target) => states[target.id] === "installed");
  return (
    <section className="skills-targets" aria-label={tr("common.sync")}>
      <header>
        <div><strong>{tr("common.sync")}</strong><small>{tr("skills.oneSymbolicLinkPerEngine")}</small></div>
        <label className="skills-switch-row"><span>{tr("skills.everywhere")}</span><button type="button" role="switch" aria-checked={allOn} aria-label={tr("skills.enableEverywhere")} disabled={busy || !installable.length} className={`ny-switch${allOn ? " on" : ""}`} onClick={() => onToggle("all", !allOn)}><span aria-hidden="true" /></button></label>
      </header>
      <ul>
        {targets.map((target) => {
          const state = states[target.id] || "absent";
          const on = state === "installed";
          return (
            <li key={target.id} className={`skills-target is-${state}`}>
              <span className="skills-target-dot" aria-hidden="true" />
              <div><strong>{target.label}</strong><small title={target.root}>{tr(TARGET_STATE[state])}{state === "conflict" ? ` · ${tr("skills.anotherSkillHasNameNot")}` : ""}</small></div>
              <button type="button" role="switch" aria-checked={on} aria-label={tr("common.text3", target.label, tr(TARGET_STATE[state]))} disabled={busy || !["installed", "absent"].includes(state)} className={`ny-switch${on ? " on" : ""}`} onClick={() => onToggle(target.id, !on)}><span aria-hidden="true" /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// The playbook catalog changes only with a release: one read per page load.
let playbookCatalog = null;
function usePlaybookCatalog(api) {
  const [catalog, setCatalog] = useState(() => (Array.isArray(playbookCatalog) ? playbookCatalog : null));
  useEffect(() => {
    if (Array.isArray(playbookCatalog)) return undefined;
    let live = true;
    playbookCatalog ||= api("/api/playbooks").then((reply) => (playbookCatalog = reply.playbooks || [])).catch(() => { playbookCatalog = null; return []; });
    playbookCatalog.then((list) => { if (live) setCatalog(list); });
    return () => { live = false; };
  }, [api]);
  return catalog;
}

function SkillPlaybooks({ api, name }) {
  const using = playbooksUsing(usePlaybookCatalog(api), name);
  if (!using.length) return null;
  const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
  return (
    <section className="skills-playbooks" aria-label={tr("skills.playbooksUse")}>
      <div className="skills-playbooks-head">
        <strong>{tr("skills.playbooksUse")}</strong>
        <small>{tr("skills.playbookGoalTrackedProjectSkill")}</small>
      </div>
      <div className="skills-playbooks-list">
        {using.map((card) => (
          <button key={card.id} type="button" className="skills-playbook-link" onClick={() => openPlaybook(card.id)}>
            <AppIcon name="sparkle" />
            <span>{pick(card.title)}</span>
            <AppIcon name="chevron" />
          </button>
        ))}
      </div>
    </section>
  );
}

function FilesPanel({ api, skillRef, detail, readOnly, onChanged, notify }) {
  const [open, setOpen] = useState(null);
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const upload = useRef(null);
  const base = skillPath(skillRef);
  async function openFile(file) {
    if (file.dir || file.link) return;
    const result = await api(`${base}/file?path=${enc(file.path)}`).catch((error) => { notify(error.message, true); return null; });
    if (!result) return;
    setOpen(result);
    setText(result.content ?? "");
  }
  async function save() {
    await api(`${base}/file`, { method: "PUT", body: JSON.stringify({ path: open.path, content: text }) });
    setOpen({ ...open, content: text });
    notify(tr("skills.fileSaved"));
    onChanged();
  }
  async function create(pathName) {
    await api(`${base}/file`, { method: "PUT", body: JSON.stringify({ path: pathName, content: "" }) });
    setCreating(null);
    await onChanged();
    setOpen({ path: pathName, content: "", size: 0 });
    setText("");
  }
  async function uploadFiles(list) {
    for (const file of list) {
      if (file.size > 20 * 1024 * 1024) { notify(tr("skills.over20Mb", file.name), true); continue; }
      await api(`${base}/file`, { method: "PUT", body: JSON.stringify({ path: file.name, base64: await toBase64(file) }) }).catch((error) => notify(error.message, true));
    }
    notify(tr("skills.filesAdded"));
    onChanged();
  }
  async function remove(file) {
    await api(`${base}/file?path=${enc(file.path)}`, { method: "DELETE" }).catch((error) => notify(error.message, true));
    setConfirm(null);
    if (open?.path === file.path) setOpen(null);
    onChanged();
  }
  if (open) {
    const dirty = open.content !== undefined && text !== open.content;
    return (
      <div className="skills-file-editor">
        <header>
          <button type="button" className="ghost skills-icon-button" onClick={() => setOpen(null)} aria-label={tr("common.backFiles")}><AppIcon name="chevron-left" /></button>
          <code>{open.path}</code>
          {!readOnly && !open.binary && <button type="button" className="skills-primary" disabled={!dirty} onClick={() => save().catch((error) => notify(error.message, true))}>{tr("skills.saveFile")}</button>}
        </header>
        {open.binary ? <p className="skills-muted">{tr("skills.binaryFileTooLargeEditor", formatSize(open.size))}</p>
          : <textarea className="skills-code" value={text} readOnly={readOnly} onChange={(event) => setText(event.target.value)} spellCheck={false} aria-label={open.path} />}
      </div>
    );
  }
  return (
    <div className="skills-files">
      {!readOnly && (
        <div className="skills-files-actions">
          <button type="button" className="ghost" onClick={() => setCreating("")}><AppIcon name="plus" />{tr("skills.newFile")}</button>
          <button type="button" className="ghost" onClick={() => upload.current?.click()}><AppIcon name="paperclip" />{tr("common.attach")}</button>
          <input ref={upload} type="file" multiple hidden onChange={(event) => { uploadFiles([...event.target.files]); event.target.value = ""; }} />
        </div>
      )}
      {detail.files.length === 0 ? <p className="skills-muted">{tr("skills.noAttachedFilesScriptsTemplates")}</p> : (
        <ul className="skills-file-list">
          {detail.files.map((file) => (
            <li key={file.path} style={{ paddingLeft: `${(file.path.split("/").length - 1) * 16 + 10}px` }}>
              <button type="button" className="skills-file-open" disabled={file.dir || file.link} onClick={() => openFile(file)}>
                <AppIcon name={file.dir ? "folder" : file.link ? "share" : "file"} />
                <span>{file.path.split("/").pop()}</span>
                <small>{file.dir ? tr("skills.folder2") : file.link ? tr("skills.linkIgnored") : formatSize(file.size)}</small>
              </button>
              {!readOnly && <button type="button" className="ghost skills-icon-button" aria-label={tr("common.delete2", file.path)} onClick={() => setConfirm(file)}><AppIcon name="trash" /></button>}
            </li>
          ))}
        </ul>
      )}
      {creating !== null && (
        <Dialog title={tr("skills.newFile")} dirty={Boolean(creating.trim())} onClose={() => setCreating(null)} actions={[{ label: tr("common.create"), primary: true, disabled: !creating.trim() || creating.split("/").some((part) => !part || part === "." || part === ".."), run: () => create(creating.trim()).catch((error) => notify(error.message, true)) }]}>
          <label className="skills-field"><span>{tr("skills.pathInsideSkill")}</span><input autoFocus value={creating} onChange={(event) => setCreating(event.target.value)} placeholder="scripts/run.sh" spellCheck={false} autoCapitalize="off" /></label>
        </Dialog>
      )}
      {confirm && (
        <Dialog title={tr("skills.delete", confirm.path)} onClose={() => setConfirm(null)} actions={[{ label: tr("common.delete"), primary: true, danger: true, run: () => remove(confirm) }]}>
          <p className="skills-muted">{confirm.dir ? tr("skills.folderEverythingWillDeletedPermanently") : tr("skills.fileWillDeletedPermanently")}</p>
        </Dialog>
      )}
    </div>
  );
}

function SkillEditor({ api, skillRef, item, scope, scopes, data, onChanged, onSelect, onBack, narrow, notify, setDirty, askFolder }) {
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState("");
  const [tab, setTab] = useState("edit");
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = skillPath(skillRef);
  const load = () => api(base).then((result) => { setDetail(result); setDraft(result.content); setError(""); return result; }).catch((failure) => setError(failure.message));
  useEffect(() => { setDetail(null); setTab("edit"); load(); }, [base]);
  const dirty = Boolean(detail && draft !== detail.content);
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);
  const readOnly = Boolean(detail?.readOnly);
  const fields = useMemo(() => parseFrontmatter(draft), [draft]);
  const body = useMemo(() => splitFrontmatter(draft).body, [draft]);

  async function save() {
    setBusy(true);
    try {
      await api(base, { method: "PUT", body: JSON.stringify({ content: draft }) });
      setDetail((current) => ({ ...current, content: draft }));
      notify(tr("skills.skillMdSaved"));
      onChanged();
    } catch (failure) { notify(failure.message, true); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const key = (event) => { if ((event.ctrlKey || event.metaKey) && event.key === "s" && dirty && !readOnly) { event.preventDefault(); save(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  async function act(label, work) {
    setBusy(true);
    try { const result = await work(); notify(label); return result; }
    catch (failure) { notify(failure.message, true); return null; }
    finally { setBusy(false); }
  }
  async function toggle(target, enabled) {
    await act(enabled ? tr("skills.linkCreated") : tr("skills.linkRemoved"), () => api(`${base}/targets`, { method: "POST", body: JSON.stringify({ target, enabled }) }));
    onChanged();
  }
  async function setCategory(category) {
    if (category === "__new__") { askFolder((name) => setCategory(name)); return; }
    await act(tr("skills.filed"), () => api(`${base}/category`, { method: "POST", body: JSON.stringify({ category }) }));
    onChanged();
    load();
  }

  if (error) return <div className="skills-editor skills-editor-empty"><p className="skills-error">{error}</p><button type="button" className="ghost" onClick={onBack}>{tr("skills.backList")}</button></div>;
  if (!detail) return <div className="skills-editor skills-editor-empty"><p className="skills-muted">{tr("common.loading")}</p></div>;
  const writableScopes = scopes.filter((candidate) => candidate.kind !== "trash" && !candidate.readOnly);
  const fileCount = detail.files.filter((file) => !file.dir).length;
  return (
    <div className="skills-editor">
      <header className="skills-editor-head">
        <button type="button" className="ghost skills-icon-button" onClick={onBack} aria-label={tr("skills.backList")} title={tr("skills.backList")}><AppIcon name="chevron-left" /></button>
        <div className="skills-editor-title">
          <h2>{skillRef.name}</h2>
          <small title={detail.path}>
            {scope?.label}{scope?.roots.length > 1 ? ` · ${shortRoot(scope.roots[skillRef.root]?.path)}` : ""}
            {(detail.addedByName || item?.addedByName || detail.addedAt || item?.addedAt) && (
              <> · <span title={formatSkillExact(detail.addedAt || item?.addedAt)}>{detail.addedByName || item?.addedByName ? tr("skills.added2", detail.addedByName || item?.addedByName) : tr("skills.added")}{(detail.addedAt || item?.addedAt) ? ` · ${formatSkillAge(detail.addedAt || item?.addedAt)}` : ""}</span></>
            )}
          </small>
        </div>
        <div className="skills-editor-actions">
          {!readOnly && <button type="button" className="skills-primary" disabled={!dirty || busy} onClick={save}>{tr("common.save")}</button>}
          <details className="skills-menu">
            <summary role="button" className="ghost skills-icon-button" aria-label={tr("skills.skillActions")}><AppIcon name="more" /></summary>
            <div role="menu">
              {!detail.linked && <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; setDialog({ kind: "rename", name: skillRef.name }); }}><AppIcon name="edit" />{tr("common.rename")}</button>}
              <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; setDialog({ kind: "duplicate", scope: skillRef.scope, root: Number(skillRef.root), name: "" }); }}><AppIcon name="copy" />{tr("skills.duplicateVerb")}</button>
              {!detail.linked && <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; const first = writableScopes.find((candidate) => candidate.id !== skillRef.scope) || writableScopes[0]; setDialog({ kind: "move", scope: first.id, root: 0, name: skillRef.name }); }}><AppIcon name="swap" />{tr("skills.moveMove")}</button>}
              <button type="button" role="menuitem" className="skills-danger-item" onClick={(event) => { event.currentTarget.closest("details").open = false; setDialog({ kind: "delete" }); }}><AppIcon name="trash" />{detail.linked ? tr("skills.removeLink") : tr("common.delete")}</button>
            </div>
          </details>
        </div>
      </header>

      {detail.linked === "global" && (
        <div className="skills-banner">
          <span>{tr("skills.globalSkillLinkedHereEdit")}</span>
          <button type="button" className="ghost" onClick={() => onSelect({ scope: "global", root: 0, name: skillRef.name })}>{tr("skills.openGlobal")}</button>
        </div>
      )}
      {detail.linked === "external" && <div className="skills-banner"><span>{tr("skills.symbolicLinkFolderOutsideNoyau")}</span></div>}

      <div className="skills-meta-row">
        <label className="skills-field skills-grow">
          <span>{tr("common.description")}</span>
          <input value={fields.description || ""} readOnly={readOnly} onChange={(event) => setDraft(setFrontmatter(draft, { description: event.target.value }))} placeholder={tr("skills.whenAgentShouldUseSkill")} />
        </label>
        {!detail.linked && (
          <label className="skills-field">
            <span>{tr("skills.folderStorage")}</span>
            <FolderSelect folders={data.folders} value={detail.category} onChange={setCategory} />
          </label>
        )}
      </div>

      {skillRef.scope === "global" && item?.targets && <TargetSwitches item={item} targets={data.targets} busy={busy} onToggle={toggle} />}
      <SkillPlaybooks api={api} name={skillRef.name} />

      <nav className="skills-tabs" role="tablist">
        {[["edit", tr("skills.skillMd")], ["preview", tr("common.preview")], ["files", tr("skills.files", fileCount)]].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
        {dirty && <span className="skills-dirty">{tr("common.modified")}</span>}
      </nav>
      <div className={`skills-tab-body is-${tab}`}>
        {tab === "edit" && <textarea className="skills-code" value={draft} readOnly={readOnly} onChange={(event) => setDraft(event.target.value)} spellCheck={false} aria-label="SKILL.md" />}
        {tab === "preview" && (
          <article className="skills-preview">
            <h1>{fields.name || skillRef.name}</h1>
            {fields.description && <p className="skills-preview-description">{fields.description}</p>}
            <Markdown>{body}</Markdown>
          </article>
        )}
        {tab === "files" && <FilesPanel api={api} skillRef={skillRef} detail={detail} readOnly={readOnly} onChanged={load} notify={notify} />}
      </div>

      {dialog?.kind === "rename" && (
        <Dialog title={tr("common.rename2", skillRef.name)} onClose={() => setDialog(null)} actions={[{ label: tr("common.rename"), primary: true, disabled: !validName(dialog.name) || dialog.name === skillRef.name, run: async () => {
          const result = await act(tr("skills.renamed"), () => api(`${base}/rename`, { method: "POST", body: JSON.stringify({ name: dialog.name }) }));
          if (result) { setDialog(null); await onChanged(); onSelect(result, true); }
        } }]}>
          <NameField value={dialog.name} onChange={(name) => setDialog({ ...dialog, name })} />
          {skillRef.scope === "global" && <p className="skills-muted">{tr("skills.engineAccountLinksFollowNew")}</p>}
        </Dialog>
      )}
      {(dialog?.kind === "move" || dialog?.kind === "duplicate") && (() => {
        const destination = writableScopes.find((candidate) => candidate.id === dialog.scope);
        const moving = dialog.kind === "move";
        return (
          <Dialog title={moving ? tr("common.move2", skillRef.name) : tr("skills.duplicate", skillRef.name)} onClose={() => setDialog(null)} actions={[{ label: moving ? tr("skills.move") : tr("skills.duplicateVerb"), primary: true, disabled: Boolean(dialog.name) && !validName(dialog.name), run: async () => {
            const result = await act(moving ? tr("skills.moved") : tr("skills.duplicated"), () => api(`${base}/${dialog.kind}`, { method: "POST", body: JSON.stringify({ toScope: dialog.scope, toRoot: dialog.root, name: dialog.name || undefined }) }));
            if (result) { setDialog(null); await onChanged(); onSelect(result, true); }
          } }]}>
            <label className="skills-field">
              <span>{tr("skills.to")}</span>
              <select value={dialog.scope} onChange={(event) => setDialog({ ...dialog, scope: event.target.value, root: 0 })} autoFocus>
                {GROUPS.map(([kind, label]) => {
                  const options = writableScopes.filter((candidate) => candidate.kind === kind);
                  return options.length ? <optgroup key={kind} label={tr(label)}>{options.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.kind === "global" ? tr("skills.global") : candidate.label}</option>)}</optgroup> : null;
                })}
              </select>
            </label>
            <RootPicker scope={destination} value={dialog.root} onChange={(root) => setDialog({ ...dialog, root })} />
            <NameField autoFocus={false} label={moving ? tr("skills.nameDestination") : tr("skills.copyNameOptional")} value={dialog.name} onChange={(name) => setDialog({ ...dialog, name })} />
            {moving && skillRef.scope === "global" && <p className="skills-muted">{tr("skills.linksEnginesAccountsWillRemoved")}</p>}
          </Dialog>
        );
      })()}
      {dialog?.kind === "delete" && (
        <Dialog title={detail.linked ? tr("skills.removeLink2", skillRef.name) : tr("skills.delete", skillRef.name)} onClose={() => setDialog(null)} actions={[{ label: detail.linked ? tr("common.remove") : tr("common.moveTrash"), primary: true, danger: true, run: async () => {
          const result = await act(detail.linked ? tr("skills.linkRemoved") : tr("skills.skillMovedTrash"), () => api(base, { method: "DELETE" }));
          if (result) { setDialog(null); setDirty(false); await onChanged(); onSelect(null, true); }
        } }]}>
          <p className="skills-muted">
            {detail.linked ? tr("skills.sourceStaysIntactGlobal")
              : skillRef.scope === "global" ? tr("skills.goesTrashWhereCanRestoreLinks")
                : tr("skills.goesTrashWhereCanRestore")}
          </p>
        </Dialog>
      )}
    </div>
  );
}

function TrashView({ api, items, onChanged, notify, narrow, onBack }) {
  const [confirm, setConfirm] = useState(null);
  async function restore(item) {
    try { await api(`/api/skills/trash/${enc(item.id)}/restore`, { method: "POST" }); notify(tr("skills.restored", item.name)); onChanged(); }
    catch (failure) { notify(failure.message, true); }
  }
  async function purge(id) {
    try { await api(`/api/skills/trash/${enc(id)}`, { method: "DELETE" }); setConfirm(null); onChanged(); }
    catch (failure) { notify(failure.message, true); }
  }
  return (
    <div className="skills-trash">
      <header className="skills-list-head">
        {narrow && <button type="button" className="ghost skills-icon-button" onClick={onBack} aria-label={tr("skills.backScopes")}><AppIcon name="chevron-left" /></button>}
        <div><h2>{tr("common.trash")}</h2><small>{tr("skills.deletedSkillsRestorableTheirOriginal")}</small></div>
        {items.length > 0 && <button type="button" className="ghost skills-danger-text" onClick={() => setConfirm({ id: "all" })}>{tr("common.empty")}</button>}
      </header>
      {items.length === 0 ? <p className="skills-empty">{tr("skills.trashEmpty")}</p> : (
        <ul className="skills-trash-list">
          {items.map((item) => (
            <li key={item.id}>
              <div><strong>{item.name}</strong><small>{item.scopeLabel || item.scope} · {new Date(item.deletedAt).toLocaleString(LOCALE)}</small></div>
              <button type="button" className="ghost" onClick={() => restore(item)}>{tr("common.restore")}</button>
              <button type="button" className="ghost skills-icon-button" aria-label={tr("common.deletePermanently2", item.name)} onClick={() => setConfirm(item)}><AppIcon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}
      {confirm && (
        <Dialog title={confirm.id === "all" ? tr("skills.emptyTrash") : tr("skills.deletePermanently", confirm.name)} onClose={() => setConfirm(null)} actions={[{ label: tr("common.deletePermanently"), primary: true, danger: true, run: () => purge(confirm.id) }]}>
          <p className="skills-muted">{tr("skills.cannotUndone")}</p>
        </Dialog>
      )}
    </div>
  );
}

export const SKILLS_EXIT_EVENT = "noyau:skills-exit";

export function SkillsManagerView({ api, initialScope = null, initialSkill = null, onExit, exitLabel, renderScopeIcon = null }) {
  const narrow = useNarrow();
  const [data, setData] = useState(null);
  const [trash, setTrash] = useState([]);
  const [error, setError] = useState("");
  const [scopeId, setScopeId] = useState(initialScope || "global");
  const [scopeQuery, setScopeQuery] = useState("");
  const [expanded, setExpanded] = useState({});
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(initialScope?.startsWith("engine:") || initialScope?.startsWith("account:")));
  const [selected, setSelected] = useState(null);
  const [pane, setPane] = useState(initialScope ? "list" : "scopes");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(() => { try { return localStorage.getItem("noyau:skills-sort") || "name"; } catch { return "name"; } });
  const [collapsed, setCollapsed] = useState({});
  const [dialog, setDialog] = useState(null);
  const [toast, setToast] = useState(null);
  const [dirty, setDirty] = useState(false);
  const zipInput = useRef(null);
  const folderInput = useRef(null);
  const toastTimer = useRef(null);

  const notify = (message, isError = false) => {
    setToast({ message, isError });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), isError ? 6000 : 2600);
  };
  const load = async () => {
    try {
      const [list, bin] = await Promise.all([api("/api/skills"), api("/api/skills/trash")]);
      setData(list);
      setTrash(bin.items || []);
      setError("");
      return list;
    } catch (failure) { setError(failure.message); return null; }
  };
  useEffect(() => { load(); }, []);
  // Applied once per request: a reload after saving must not reset the selection.
  const appliedOpen = useRef(null);
  useEffect(() => {
    const request = initialSkill || initialScope;
    if (!request || !data?.scopes || appliedOpen.current === request) return;
    const match = data.scopes.find((candidate) => candidate.id === initialScope);
    if (!match) return;
    appliedOpen.current = request;
    setScopeId(match.id);
    if (match.kind === "engine" || match.kind === "account") setAdvancedOpen(true);
    const skill = initialSkill && match.skills.find((item) => item.name === initialSkill.name);
    if (skill) { setSelected({ scope: match.id, root: skill.root, name: skill.name }); setPane("editor"); return; }
    setSelected(null);
    setPane("list");
  }, [initialScope, initialSkill, data?.scopes]);
  useEffect(() => listenCreate("skill", () => { setScopeId("global"); setSelected(null); setPane("list"); setDialog({ kind: "create", name: "", description: "", root: 0, category: "" }); }), []);
  useEffect(() => { try { localStorage.setItem("noyau:skills-sort", sort); } catch {} }, [sort]);
  useEffect(() => { folderInput.current?.setAttribute("webkitdirectory", ""); }, [data]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Switching skill or scope with unsaved changes: ask first.
  const guarded = (go) => (dirty ? setDialog({ kind: "discard", go }) : go());
  const select = (ref, force = false) => {
    const go = () => {
      setDirty(false);
      setSelected(ref);
      if (ref) { setScopeId(ref.scope); setPane("editor"); } else setPane("list");
    };
    if (force) go(); else guarded(go);
  };
  const openScope = (id) => guarded(() => { setDirty(false); setScopeId(id); setSelected(null); setPane("list"); });

  // Back (button, Escape, gesture or browser button): one layer per level, the most recent closes first.
  // Editor → list → scopes (phone) → original view. A cancelled confirmation re-registers the layers.
  const [backGeneration, setBackGeneration] = useState(0);
  const fromBack = (go) => (dirty ? setDialog({ kind: "discard", go, fromBack: true }) : go());
  const editorOpen = narrow ? pane === "editor" : Boolean(selected) && !SPECIAL_VIEWS.has(scopeId);
  useEffect(() => listenBack(), []);
  useBackLayer(Boolean(onExit), () => fromBack(() => { setDirty(false); onExit(); }), backGeneration);
  useBackLayer(narrow && pane !== "scopes", () => fromBack(() => { setDirty(false); setPane("scopes"); }), backGeneration);
  useBackLayer(editorOpen, () => fromBack(() => { setDirty(false); if (narrow) setPane("list"); else setSelected(null); }), backGeneration);
  // Header back: close the open levels first, then consume the history entry to leave.
  const [exiting, setExiting] = useState(false);
  const fromBackRef = useRef(fromBack);
  fromBackRef.current = fromBack;
  useEffect(() => {
    const exit = () => fromBackRef.current(() => { setDirty(false); setSelected(null); setPane("scopes"); setExiting(true); });
    window.addEventListener(SKILLS_EXIT_EVENT, exit);
    return () => window.removeEventListener(SKILLS_EXIT_EVENT, exit);
  }, []);
  useEffect(() => { if (exiting && !editorOpen && !(narrow && pane !== "scopes")) { setExiting(false); requestBack(); } }, [exiting, editorOpen, narrow, pane]);
  useEffect(() => {
    const key = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const menu = document.querySelector(".skills-page details[open]");
      if (menu) { menu.open = false; return; }
      // In a field, Escape first leaves the field; a second Escape goes up one level.
      if (event.target?.closest?.("input, textarea, select, [contenteditable='true']")) { event.target.blur(); return; }
      event.preventDefault();
      requestBack();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item) => !words.length || words.every((word) => `${item.name} ${item.title} ${item.description} ${item.category} ${item.addedByName || ""}`.toLowerCase().includes(word));
  const scopes = data?.scopes || [];
  const scope = scopes.find((candidate) => candidate.id === scopeId);
  const visible = useMemo(() => {
    const list = (scope?.skills || []).filter(matches);
    if (sort === "recent") return list.sort((a, b) => (b.modified || 0) - (a.modified || 0));
    if (sort === "added") return list.sort((a, b) => (b.addedAt || b.modified || 0) - (a.addedAt || a.modified || 0));
    if (sort === "author") return list.sort((a, b) => (a.addedByName || "zzz").localeCompare(b.addedByName || "zzz") || a.name.localeCompare(b.name));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [scope, query, sort]);
  const folders = useMemo(() => {
    const groups = new Map();
    for (const folder of data?.folders || []) groups.set(folder, []);
    for (const item of visible) {
      if (!groups.has(item.category)) groups.set(item.category, []);
      groups.get(item.category).push(item);
    }
    const ordered = [...groups.entries()].filter(([name]) => name).sort(([a], [b]) => a.localeCompare(b));
    if (groups.has("")) ordered.push(["", groups.get("")]);
    return ordered;
  }, [visible, data]);
  const selectedItem = selected && scopes.find((candidate) => candidate.id === selected.scope)?.skills.find((item) => sameRef({ ...item, scope: selected.scope }, selected));

  async function create() {
    const { name, description, root, category } = dialog;
    try {
      const result = await api(`/api/skills/${enc(scopeId)}/${root}`, { method: "POST", body: JSON.stringify({ name, description, category }) });
      setDialog(null);
      notify(tr("skills.skillCreated"));
      await load();
      select(result, true);
    } catch (failure) { notify(failure.message, true); }
  }
  async function importZip(file) {
    if (!file) return;
    try {
      const result = await api(`/api/skills/${enc(scopeId)}/0/import-zip?name=${enc(file.name)}`, { method: "POST", body: file, headers: { "Content-Type": "application/zip" } });
      notify(trCount(result.names.length, "skills.skillImported", "skills.skillsImported"));
      await load();
      if (result.names.length === 1) select({ scope: result.scope, root: result.root, name: result.names[0] }, true);
    } catch (failure) { notify(failure.message, true); }
  }
  async function importFolder(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    if (files.reduce((total, file) => total + file.size, 0) > 20 * 1024 * 1024) { notify(tr("skills.folderTooLarge20Mb"), true); return; }
    try {
      const payload = [];
      for (const file of files) payload.push({ path: file.webkitRelativePath || file.name, base64: await toBase64(file) });
      const result = await api(`/api/skills/${enc(scopeId)}/0/import-files`, { method: "POST", body: JSON.stringify({ files: payload }) });
      notify(trCount(result.names.length, "skills.skillImported", "skills.skillsImported"));
      await load();
      if (result.names.length === 1) select({ scope: result.scope, root: result.root, name: result.names[0] }, true);
    } catch (failure) { notify(failure.message, true); }
  }
  async function folderAction(action, name, newName) {
    try { await api("/api/skills/folders", { method: "POST", body: JSON.stringify({ action, name, newName }) }); setDialog(null); await load(); }
    catch (failure) { notify(failure.message, true); }
  }
  const askFolder = (then) => setDialog({ kind: "folder", name: "", then });

  if (error && !data) return <div className="page skills-page"><p className="skills-error skills-page-error">{error}</p></div>;
  if (!data) return <div className="page skills-page"><Skeleton kind="list" count={5} className="skills-page-loading" label={tr("common.skills")} /></div>;

  const scopeCount = (candidate) => (words.length ? candidate.skills.filter(matches).length : candidate.skills.length);
  const scopeSearch = scopeQuery.trim().toLowerCase();
  // Phone: one search for everything; a scope stays when its name or one of its skills matches.
  const scopeMatches = (candidate) => (narrow
    ? !words.length || words.every((word) => `${candidate.label} ${candidate.projectName || ""}`.toLowerCase().includes(word)) || scopeCount(candidate) > 0
    : !scopeSearch || `${candidate.label} ${candidate.projectName || ""}`.toLowerCase().includes(scopeSearch));
  const scopeRow = (candidate, label = candidate.label) => {
    const count = scopeCount(candidate);
    return (
      <button key={candidate.id} type="button" className={`skills-scope${scopeId === candidate.id ? " active" : ""}`} aria-current={scopeId === candidate.id ? "page" : undefined} onClick={() => openScope(candidate.id)} title={candidate.projectName ? `${label} · ${candidate.projectName}` : label}>
        <ScopeIcon scope={candidate} renderScopeIcon={renderScopeIcon} />
        <span className="skills-scope-label"><span>{label}</span>{candidate.projectName && <small>{candidate.projectName}</small>}</span>
        {count > 0 && <b>{count}</b>}
        {narrow && <AppIcon name="chevron" />}
      </button>
    );
  };
  // Agents: the ones holding skills, then the most recent; the selected one always stays visible.
  const byUse = (a, b) => (b.skills.length > 0) - (a.skills.length > 0) || (b.recent || 0) - (a.recent || 0) || a.label.localeCompare(b.label);
  const byName = (a, b) => (b.skills.length > 0) - (a.skills.length > 0) || a.label.localeCompare(b.label);
  const groupList = (kind, order) => {
    const all = scopes.filter((candidate) => candidate.kind === kind).sort(order);
    const matching = all.filter(scopeMatches);
    const full = scopeSearch || expanded[kind] || matching.length <= SHORT_LIST + 1;
    let shown = full ? matching : matching.slice(0, SHORT_LIST);
    if (!full && !shown.some((candidate) => candidate.id === scopeId)) {
      const current = matching.find((candidate) => candidate.id === scopeId);
      if (current) shown = [...shown, current];
    }
    return { all, matching, shown, hidden: matching.length - shown.length };
  };
  const globalScope = scopes.find((candidate) => candidate.kind === "global");
  const advancedScopes = scopes.filter((candidate) => (candidate.kind === "engine" || candidate.kind === "account") && scopeMatches(candidate));
  const showAdvanced = advancedOpen || Boolean(scopeSearch) || advancedScopes.some((candidate) => candidate.id === scopeId);
  const group = (kind, order) => {
    const { all, matching, shown, hidden } = groupList(kind, order);
    if (!all.length || (scopeSearch && !matching.length)) return null;
    return (
      <section key={kind} className="skills-scope-group">
        <h3 title={tr(GROUP_HINTS[kind])}><span>{tr(GROUP_LABELS[kind])}</span><b>{all.length}</b></h3>
        {shown.map((candidate) => scopeRow(candidate))}
        {(hidden > 0 || (expanded[kind] && !scopeSearch && matching.length > SHORT_LIST + 1)) && (
          <button type="button" className="skills-scope-more" onClick={() => setExpanded((prev) => ({ ...prev, [kind]: !prev[kind] }))}>
            <AppIcon name={expanded[kind] ? "chevron-up" : "chevron-down"} />
            <span>{expanded[kind] ? tr("skills.showFewer") : trCount(hidden, "skills.more", "skills.morePlural")}</span>
          </button>
        )}
      </section>
    );
  };
  const sidebar = (
    <nav className="skills-scopes" aria-label={tr("skills.scopes")}>
      {scopes.length > 8 && !narrow && (
        <label className="skills-scope-search">
          <AppIcon name="search" />
          <input type="search" value={scopeQuery} onChange={(event) => setScopeQuery(event.target.value)} placeholder={tr("skills.agentProjectEngine")} aria-label={tr("skills.filterScopes")} />
        </label>
      )}
      {globalScope && scopeMatches({ ...globalScope, label: tr("skills.global") }) && (
        <section className="skills-scope-group">
          {scopeRow(globalScope, tr("skills.global"))}
        </section>
      )}
      {group("agent", byUse)}
      {group("project", byName)}
      {advancedScopes.length > 0 && (
        <section className="skills-scope-group">
          <button type="button" className="skills-scope-group-toggle" aria-expanded={showAdvanced} title={tr(GROUP_HINTS.advanced)} onClick={() => setAdvancedOpen(!showAdvanced)}>
            <span>{tr(GROUP_LABELS.advanced)}</span>
            <b>{advancedScopes.length}</b>
            <AppIcon name={showAdvanced ? "chevron-up" : "chevron-down"} />
          </button>
          {showAdvanced && advancedScopes.map((candidate) => scopeRow(candidate))}
        </section>
      )}
      <section className="skills-scope-group skills-scope-certified">
        <button type="button" className={`skills-scope${scopeId === "certified" ? " active" : ""}`} onClick={() => openScope("certified")} data-testid="skills-certified-entry">
          <ScopeIcon scope={{ kind: "certified" }} /><span className="skills-scope-label"><span>{tr("skillsCatalogue.title")}</span></span>{narrow && <AppIcon name="chevron" />}
        </button>
      </section>
      <section className="skills-scope-group skills-scope-trash">
        <button type="button" className={`skills-scope${scopeId === "trash" ? " active" : ""}`} onClick={() => openScope("trash")}>
          <ScopeIcon scope={{ kind: "trash" }} /><span className="skills-scope-label"><span>{tr("common.trash")}</span></span>{trash.length > 0 && <b>{trash.length}</b>}{narrow && <AppIcon name="chevron" />}
        </button>
      </section>
      {narrow && data && !words.length && !scopes.find((candidate) => candidate.id === "global")?.readOnly && scopes.every((candidate) => !candidate.skills.length) && (
        <div className="skills-start">
          <strong>{tr("skills.noSkillsYet")}</strong>
          <p>{tr("skills.skillTeachesAgentsMethodCreate")}</p>
          <div>
            <button type="button" className="skills-primary" onClick={() => { setScopeId("global"); setSelected(null); setPane("list"); setDialog({ kind: "create", name: "", description: "", root: 0, category: "" }); }}><AppIcon name="plus" /><span>{tr("skills.createSkill")}</span></button>
            <button type="button" className="skills-secondary" onClick={() => { setScopeId("global"); zipInput.current?.click(); }}><AppIcon name="archive" /><span>{tr("skills.importZip")}</span></button>
          </div>
        </div>
      )}
    </nav>
  );

  // Members read the machine-wide global skills but only an admin changes them (apps/server/skills-routes.js).
  const scopeLocked = Boolean(scope?.readOnly);
  const scopeDescription = !scope ? "" : scope.kind === "global" && scopeLocked ? tr("skills.sharedAdministratorReadOnly") : scope.kind === "global" ? tr("skills.singleSourceLinkedEnginesAccounts")
    : scope.kind === "agent" ? (scope.projectName ? tr("skills.skillsAgentOnly", scope.projectName) : tr("skills.skillsSpecificAgentOnly"))
      : scope.kind === "engine" ? tr("skills.skillsAllAccountsProjects", scope.label)
        : scope.kind === "account" ? tr("skills.skillsClaudeAccountOnly")
          : tr("skills.skillsVersionedProject");
  const listPane = scopeId === "trash" ? <TrashView api={api} items={trash} onChanged={load} notify={notify} narrow={narrow} onBack={requestBack} />
    : scopeId === "certified" ? <CertifiedCatalogue api={api} scopes={scopes} initialTarget={initialScope} notify={notify} narrow={narrow} onBack={requestBack} onChanged={load} /> : (
    <div className="skills-list">
      <header className="skills-list-head">
        {narrow && <button type="button" className="ghost skills-icon-button" onClick={requestBack} aria-label={tr("skills.backScopes")}><AppIcon name="chevron-left" /></button>}
        {scope && <ScopeIcon scope={scope} renderScopeIcon={renderScopeIcon} />}
        <div>
          <h2>{scope?.kind === "global" ? tr("skills.global") : scope?.label}</h2>
          <small title={scope?.roots.map((root) => root.path).join("\n")}>{scopeDescription}</small>
        </div>
        {!scopeLocked && <button type="button" className="skills-primary" onClick={() => setDialog({ kind: "create", name: "", description: "", root: 0, category: "" })}><AppIcon name="plus" /><span>{tr("common.new")}</span></button>}
      </header>
      <div className="skills-toolbar">
        <label className="skills-search">
          <AppIcon name="search" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("common.search")} aria-label={tr("skills.searchSkills")} />
        </label>
        <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label={tr("common.sort")}>
          <option value="name">{tr("common.name")}</option>
          <option value="recent">{tr("skills.recentlyModified")}</option>
          <option value="added">{tr("skills.recentlyAdded")}</option>
          <option value="author">{tr("common.author")}</option>
        </select>
        {!scopeLocked && <details className="skills-menu">
          <summary role="button" className="ghost skills-icon-button" aria-label={tr("skills.importOrganize")}><AppIcon name="download" /></summary>
          <div role="menu">
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; zipInput.current?.click(); }}><AppIcon name="archive" />{tr("skills.importZip")}</button>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; folderInput.current?.click(); }}><AppIcon name="folder" />{tr("skills.importFolder")}</button>
            <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest("details").open = false; askFolder(null); }}><AppIcon name="tag" />{tr("skills.newFolderStorageFolder")}</button>
          </div>
        </details>}
        <input ref={zipInput} type="file" accept=".zip,application/zip" hidden onChange={(event) => { importZip(event.target.files[0]); event.target.value = ""; }} />
        <input ref={folderInput} type="file" multiple hidden onChange={(event) => { importFolder(event.target.files); event.target.value = ""; }} />
      </div>
      {scope && scope.roots.every((root) => !root.exists) && <p className="skills-hint">{tr("skills.folderNotCreatedYetWill")}</p>}
      {visible.length === 0 ? (
        <div className="skills-empty">
          <p>{words.length ? tr("skills.noMatchingSkill") : tr("skills.noSkillsHereYet")}</p>
          {!words.length && !scopeLocked && <div className="skills-empty-actions"><button type="button" className="skills-primary" onClick={() => setDialog({ kind: "create", name: "", description: "", root: 0, category: "" })}><AppIcon name="plus" /><span>{tr("skills.createSkill")}</span></button><button type="button" className="skills-secondary" onClick={() => zipInput.current?.click()}><AppIcon name="archive" /><span>{tr("skills.importZip")}</span></button></div>}
        </div>
      ) : (
        <div className="skills-groups">
          {folders.map(([folder, items]) => (
            <section key={folder || "__none__"} className="skills-group">
              {(folders.length > 1 || folder) && (
                <header>
                  <button type="button" className="skills-group-toggle" aria-expanded={!collapsed[folder]} onClick={() => setCollapsed({ ...collapsed, [folder]: !collapsed[folder] })}>
                    <AppIcon name={collapsed[folder] ? "chevron" : "chevron-down"} />
                    <span>{folder || tr("skills.noFolder")}</span><b>{items.length}</b>
                  </button>
                  {folder && <button type="button" className="ghost skills-icon-button" aria-label={tr("skills.renameFolder", folder)} onClick={() => setDialog({ kind: "folder-rename", name: folder, newName: folder })}><AppIcon name="edit" /></button>}
                </header>
              )}
              {!collapsed[folder] && (items.length ? (
                <ul>
                  {items.map((item) => {
                    const ref = { scope: scopeId, root: item.root, name: item.name };
                    const installed = item.targets ? Object.values(item.targets).filter((state) => state === "installed").length : 0;
                    const conflicts = item.targets ? Object.values(item.targets).filter((state) => state === "conflict").length : 0;
                    return (
                      <li key={`${item.root}/${item.name}`}>
                        <button type="button" className={`skills-item${sameRef(ref, selected) ? " active" : ""}`} aria-current={sameRef(ref, selected) || undefined} onClick={() => select(ref)}>
                          <span className="skills-item-main">
                            <strong>{item.name}</strong>
                            <small>{item.description || tr("skills.noDescription")}</small>
                            {(item.addedByName || item.addedAt) && (
                              <small className="skills-item-meta" title={formatSkillExact(item.addedAt)}>
                                {item.addedByName ? tr("skills.added2", item.addedByName) : tr("skills.added")}
                                {item.addedAt ? ` · ${formatSkillAge(item.addedAt)}` : ""}
                              </small>
                            )}
                          </span>
                          <span className="skills-item-badges">
                            {item.linked === "global" && <em className="skills-badge is-global">{tr("skills.globalSingular")}</em>}
                            {item.linked === "external" && <em className="skills-badge">{tr("common.link")}</em>}
                            {scope.roots.length > 1 && <em className="skills-badge">{shortRoot(scope.roots[item.root]?.path).split("/")[0]}</em>}
                            {item.targets && <em className={`skills-badge${installed ? " is-on" : ""}`} title={trCount(installed, "skills.linkedTarget", "skills.linkedTargets")}>{installed}/{data.targets.length}</em>}
                            {conflicts > 0 && <em className="skills-badge is-conflict">{tr("common.conflict")}</em>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="skills-muted skills-group-empty">{tr("skills.emptyFolderFileSkillHere")}</p>)}
            </section>
          ))}
        </div>
      )}
    </div>
  );
  const editorPane = selected && !SPECIAL_VIEWS.has(scopeId)
    ? <SkillEditor key={`${selected.scope}|${selected.root}|${selected.name}`} api={api} skillRef={selected} item={selectedItem} scope={scopes.find((candidate) => candidate.id === selected.scope)} scopes={scopes} data={data} onChanged={load} onSelect={select} onBack={requestBack} narrow={narrow} notify={notify} setDirty={setDirty} askFolder={askFolder} />
    : <div className="skills-editor skills-editor-empty"><AppIcon name="code" /><p>{tr("skills.pickSkillEditCreateOne")}</p></div>;

  const createScope = scope;
  return (
    <div className={`page skills-page${narrow ? ` is-narrow pane-${pane}` : ""}`}>
      <div className="skills-shell">
        {(!narrow || pane === "scopes") && <aside className="skills-sidebar">{narrow && <div className="skills-mobile-title-row">{onExit && <button type="button" className="ghost skills-icon-button" onClick={() => window.dispatchEvent(new Event(SKILLS_EXIT_EVENT))} aria-label={exitLabel || tr("common.back")}><AppIcon name="chevron-left" /></button>}<h1 className="skills-mobile-title">{tr("common.skills")}</h1></div>}{narrow && <label className="skills-search skills-search-global"><AppIcon name="search" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("skills.searchSkills")} aria-label={tr("skills.searchSkills")} /></label>}{sidebar}</aside>}
        {(!narrow || pane === "list") && listPane}
        {(!narrow || pane === "editor") && !SPECIAL_VIEWS.has(scopeId) && editorPane}
      </div>
      {toast && <div className={`skills-toast${toast.isError ? " is-error" : ""}`} role="status">{toast.message}</div>}

      {dialog?.kind === "create" && (
        <Dialog title={tr("skills.newSkill", createScope?.kind === "global" ? tr("skills.global") : createScope?.label)} dirty={Boolean(dialog.name.trim())} onClose={() => setDialog(null)} actions={[{ label: tr("common.create"), primary: true, disabled: !validName(dialog.name), run: create }]}>
          <NameField value={dialog.name} onChange={(name) => setDialog({ ...dialog, name })} />
          <label className="skills-field"><span>{tr("common.description")}</span><input value={dialog.description} onChange={(event) => setDialog({ ...dialog, description: event.target.value })} placeholder={tr("skills.whenAgentShouldUseSkill")} /></label>
          <RootPicker scope={createScope} value={dialog.root} onChange={(root) => setDialog({ ...dialog, root })} />
          <label className="skills-field"><span>{tr("skills.folderStorage")}</span>
            <select value={dialog.category} onChange={(event) => setDialog({ ...dialog, category: event.target.value })}>
              <option value="">{tr("skills.noFolder")}</option>
              {data.folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
            </select>
          </label>
        </Dialog>
      )}
      {dialog?.kind === "folder" && (
        <Dialog title={tr("skills.newFolderStorageFolder")} dirty={Boolean(dialog.name.trim())} onClose={() => setDialog(null)} actions={[{ label: tr("common.create"), primary: true, disabled: !dialog.name.trim() || /[/\\]/.test(dialog.name), run: async () => { const name = dialog.name.trim(); const then = dialog.then; await folderAction("add", name); then?.(name); } }]}>
          <label className="skills-field"><span>{tr("common.name")}</span><input autoFocus maxLength={40} value={dialog.name} onChange={(event) => setDialog({ ...dialog, name: event.target.value })} placeholder={tr("skills.deploymentWriting")} /></label>
          <p className="skills-muted">{tr("skills.organizationSpecificNoyauEnginesDo")}</p>
        </Dialog>
      )}
      {dialog?.kind === "folder-rename" && (
        <Dialog title={tr("skills.folder", dialog.name)} onClose={() => setDialog(null)} actions={[
          { label: tr("skills.removeFolder"), danger: true, run: () => folderAction("remove", dialog.name) },
          { label: tr("common.rename"), primary: true, disabled: !dialog.newName.trim() || dialog.newName.trim() === dialog.name, run: () => folderAction("rename", dialog.name, dialog.newName.trim()) },
        ]}>
          <label className="skills-field"><span>{tr("skills.newName")}</span><input autoFocus maxLength={40} value={dialog.newName} onChange={(event) => setDialog({ ...dialog, newName: event.target.value })} /></label>
          <p className="skills-muted">{tr("skills.removingFolderDeletesNoSkill")}</p>
        </Dialog>
      )}
      {dialog?.kind === "discard" && (
        <Dialog title={tr("common.discardChanges")} onClose={() => { if (dialog.fromBack) setBackGeneration((value) => value + 1); setDialog(null); }} actions={[{ label: tr("common.discard"), primary: true, danger: true, run: () => { const go = dialog.go; setDialog(null); setDirty(false); go(); } }]}>
          <p className="skills-muted">{tr("skills.skillMdWasChangedBut")}</p>
        </Dialog>
      )}
    </div>
  );
}

export default SkillsManagerView;
