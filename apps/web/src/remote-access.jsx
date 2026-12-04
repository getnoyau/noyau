// SPDX-License-Identifier: AGPL-3.0-only
// "Travailler dessus": open the agent's or project's folder in an editor, over SSH, or clone the repository.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr, trCount } from "./i18n.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { EDITOR_SCHEMES, buildEditorUri, cloneCommand, editorCliCommand, effectiveEditorMode, isLoopbackHost, parseSshTarget, sshCommand, tmuxAttachCommand } from "../../../packages/shared/remote-access.js";
import { Modal } from "./ui/modal.jsx";
import "./remote-access.css";

const KEY = { editor: "noyau-vscode-editor", mode: "noyau-vscode-mode", target: "noyau-vscode-ssh-target", tunnel: "noyau-vscode-tunnel", direct: "noyau-vscode-direct-ssh" };
const stored = (key, fallback = "") => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

// One click from the terminal key: opens the editor at once when the dialog was told to skip itself.
export function directEditorUri(cwd) {
  const hostname = window.location.hostname;
  if (!cwd || (!isLoopbackHost(hostname) && stored(KEY.direct) !== "true")) return null;
  return buildEditorUri({ cwd, editor: stored(KEY.editor, "vscode"), mode: stored(KEY.mode, "auto"), sshTarget: stored(KEY.target, hostname), tunnelName: stored(KEY.tunnel, hostname), hostname });
}

function CommandRow({ label, command, hint = null, id, copied, onCopy }) {
  if (!command) return null;
  return (
    <div className="nyra-command">
      <div className="nyra-command-head"><strong>{label}</strong>{hint && <small>{hint}</small>}</div>
      <div className="nyra-command-line">
        <code data-testid={`nyra-${id}`}>{command}</code>
        <button type="button" className="nyra-copy" onClick={() => onCopy(command, id)} aria-label={tr("remote.copy", label)}>
          <AppIcon name={copied === id ? "check" : "copy"} size={15}/>{copied === id ? tr("common.copied") : tr("common.copy")}
        </button>
      </div>
    </div>
  );
}

function SshKeySetup({ api }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const add = async () => {
    setBusy(true); setStatus(null);
    try {
      const result = await api("/api/system/ssh-key", { method: "POST", body: JSON.stringify({ publicKey: key.trim() }) });
      setStatus({ ok: true, text: trCount(result.added, "remote.keyAuthorizedNewTotal", "remote.keysAuthorizedNewTotal", result.total) });
      setKey("");
    } catch (error) { setStatus({ ok: false, text: error.message }); }
    finally { setBusy(false); }
  };
  return (
    <details className="nyra-keys" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><AppIcon name="lock" size={14}/>{tr("remote.connectionRefusedPermissionDenied")}</summary>
      <p>{tr("remote.createKeyComputerSshKeygen")}</p>
      <textarea rows={2} value={key} onChange={(event) => setKey(event.target.value)} placeholder="ssh-ed25519 AAAA… moi@ordinateur" aria-label={tr("remote.sshPublicKey")} spellCheck="false"/>
      <div className="nyra-row">
        <button type="button" className="ny-btn" disabled={busy || !key.trim()} onClick={add}>{busy ? tr("remote.authorizing") : tr("remote.authorizeKey")}</button>
        {status && <span className={`nyra-status ${status.ok ? "ok" : "bad"}`} role="status">{status.text}</span>}
      </div>
    </details>
  );
}

export function RemoteAccessDialog({ api, kind, id, onClose, onShip = null }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(null);
  const [copied, setCopied] = useState("");
  const hostname = window.location.hostname;
  const [editor, setEditor] = useState(() => stored(KEY.editor, "vscode"));
  const [mode, setMode] = useState(() => stored(KEY.mode, "auto"));
  const [target, setTarget] = useState(() => stored(KEY.target));
  const [tunnel, setTunnel] = useState(() => stored(KEY.tunnel, hostname));
  const [direct, setDirect] = useState(() => stored(KEY.direct) === "true");
  useBackLayer(true, onClose);

  useEffect(() => {
    let alive = true;
    const path = kind === "project" ? `/api/projects/${encodeURIComponent(id)}/remote-access` : `/api/sessions/${encodeURIComponent(id)}/remote-access`;
    api(path).then((value) => {
      if (!alive) return;
      setInfo(value);
      setTab(value.shell ? "editor" : "clone");
      if (value.shell && !stored(KEY.target)) setTarget(value.shell.target || `${value.shell.user ? `${value.shell.user}@` : ""}${hostname}`);
    }).catch((failure) => { if (alive) setError(failure.message); });
    return () => { alive = false; };
  }, [api, kind, id, hostname]);

  const copy = async (text, key) => {
    await writeClipboard(text);
    setCopied(key);
    setTimeout(() => setCopied((current) => (current === key ? "" : current)), 2000);
  };
  const remember = (key, value, set) => { set(value); store(key, value); };

  const shell = info?.shell;
  const git = info?.git;
  const effective = effectiveEditorMode(mode, hostname);
  const targetOk = Boolean(parseSshTarget(target));
  const editorMeta = EDITOR_SCHEMES[editor] || EDITOR_SCHEMES.vscode;
  const editorArgs = { cwd: shell?.path, editor, mode, sshTarget: target, tunnelName: tunnel, hostname };
  const machineTarget = shell?.host && shell.host !== hostname ? `${shell.user ? `${shell.user}@` : ""}${shell.host}` : null;
  const clone = git?.remote ? cloneCommand({ remote: git.remote, branch: git.branch }) : null;
  const unpublished = git && (git.dirty > 0 || !git.pushed);
  const tabs = shell ? [["editor", tr("remote.editor"), "code"], ["ssh", tr("remote.ssh"), "terminal"], ["clone", tr("remote.clone"), "download"]] : [];

  const targetField = (
    <label className="nyra-field">
      <span>{tr("remote.machineSshAddress")}</span>
      <input type="text" value={target} onChange={(event) => remember(KEY.target, event.target.value.trim(), setTarget)} placeholder="user@host[:port]" autoCapitalize="none" autoCorrect="off" spellCheck="false" aria-invalid={!targetOk}/>
      {!targetOk && <small className="nyra-bad">{tr("remote.expectedFormatUserMachineUser")}</small>}
      {machineTarget && target !== machineTarget && <button type="button" className="nyra-chip" onClick={() => remember(KEY.target, machineTarget, setTarget)}>{tr("remote.useMachineName", machineTarget)}</button>}
    </label>
  );

  return (
    <Modal onClose={onClose} size="md" phone="full" className="nyra" titleId="nyra-title" title={tr("common.work")}
      description={<>{info ? info.name : tr("common.loading")}{shell && <> · <code title={shell.path}>{shell.path}</code></>}</>}>
      {error && <p className="nyra-note bad" role="alert">{error}</p>}
      {tabs.length > 0 && (
        <div className="nyra-tabs" role="tablist" aria-label={tr("remote.wayWorking")}>
          {tabs.map(([value, label, icon]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}><AppIcon name={icon} size={15}/>{label}</button>)}
        </div>
      )}

      {tab === "editor" && shell && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("remote.editor")}>
          <div className="nyra-grid">
            <label className="nyra-field"><span>{tr("remote.editor")}</span>
              <select value={editor} onChange={(event) => remember(KEY.editor, event.target.value, setEditor)}>
                {Object.entries(EDITOR_SCHEMES).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
              </select>
            </label>
            <label className="nyra-field"><span>{tr("common.connection")}</span>
              <select value={mode} onChange={(event) => remember(KEY.mode, event.target.value, setMode)}>
                <option value="auto">{tr("remote.autoLocalSsh")}</option>
                <option value="ssh">{tr("remote.sshRemote")}</option>
                <option value="tunnel">{tr("remote.vsCodeTunnel")}</option>
                <option value="local">{tr("remote.localFile")}</option>
              </select>
            </label>
          </div>
          {effective === "ssh" && targetField}
          {effective === "tunnel" && <label className="nyra-field"><span>{tr("remote.tunnelName")}</span><input type="text" value={tunnel} onChange={(event) => remember(KEY.tunnel, event.target.value.trim(), setTunnel)} placeholder={shell.host} autoCapitalize="none" spellCheck="false"/></label>}
          <button type="button" className="ny-btn ny-btn--primary nyra-primary" disabled={effective === "ssh" && !targetOk} onClick={() => { window.location.href = buildEditorUri(editorArgs); setTimeout(onClose, 50); }}>
            <AppIcon name="external" size={16}/>{tr("remote.open", editorMeta.label)}
          </button>
          <CommandRow id="editor-cli" label={tr("remote.terminal")} command={editorCliCommand(editorArgs)} copied={copied} onCopy={copy}/>
          <label className="nyra-check"><input type="checkbox" checked={direct} onChange={(event) => remember(KEY.direct, String(event.target.checked), setDirect)}/><span>{tr("remote.terminalsVsCodeButtonOpens")}</span></label>
        </div>
      )}

      {tab === "ssh" && shell && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("remote.ssh")}>
          {targetField}
          <CommandRow id="ssh" label={tr("remote.terminalFolder")} command={targetOk ? sshCommand({ target, path: shell.path }) : null} copied={copied} onCopy={copy}/>
          {shell.tmux && <>
            <CommandRow id="tmux" label={tr("remote.joinAgentsTerminal")} hint={tr("remote.detachCtrlBThenD")} command={targetOk ? tmuxAttachCommand({ target, session: shell.tmux.session, tmpdir: shell.tmux.tmpdir }) : null} copied={copied} onCopy={copy}/>
            <p className="nyra-note warn">{tr("remote.whatTypeTmuxGoesStraight")}</p>
          </>}
          <SshKeySetup api={api}/>
        </div>
      )}

      {tab === "clone" && info && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("remote.clone")}>
          {!git && <p className="nyra-note">{tr("remote.folderNotGitRepositoryNothing")}</p>}
          {git && !git.remote && <p className="nyra-note">{tr("remote.repositoryHasNoRemoteOrigin")}{shell ? ` ${tr("remote.useSshWork")}` : ""}</p>}
          {git && <p className="nyra-meta">{git.branch ? <>{tr("common.branch")} <code>{git.branch}</code></> : tr("remote.detachedHead")}{git.ahead > 0 && ` · ${trCount(git.ahead, "remote.unpushedCommit", "common.unpushedCommits")}`}</p>}
          <CommandRow id="clone" label={tr("remote.cloneSwitchBranch")} command={clone} copied={copied} onCopy={copy}/>
          {clone && unpublished && (
            <div className="nyra-note warn">
              <p>{git.dirty > 0 ? (kind === "project" ? trCount(git.dirty, "remote.projectFolderHasUncommittedFile", "remote.projectFolderHasUncommittedFiles") : trCount(git.dirty, "remote.agentHasUncommittedFileWill", "remote.agentHasUncommittedFilesThey")) : tr("remote.branchNotUpDateRemote")}</p>
              {info.canShip && onShip ? <button type="button" className="ny-btn" onClick={() => { onClose(); onShip(); }}>{tr("remote.commitPushFirst")}</button> : <p>{kind === "project" ? tr("remote.openAgentProjectThenChanges") : tr("remote.askAgentCommitPush")}</p>}
            </div>
          )}
          {!shell && <p className="nyra-note">{tr("remote.editorSshReservedMachinesAdmins")}</p>}
        </div>
      )}
      {!info && !error && <p className="nyra-note" role="status">{tr("common.loading")}</p>}
    </Modal>
  );
}

export default RemoteAccessDialog;
