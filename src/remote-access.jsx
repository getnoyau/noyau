// SPDX-License-Identifier: AGPL-3.0-only
// "Travailler dessus": open the agent's or project's folder in an editor, over SSH, or clone the repository.
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr, trCount } from "./i18n.js";
import { useBackLayer } from "./mobile/use-back-layer.js";
import { EDITOR_SCHEMES, buildEditorUri, cloneCommand, editorCliCommand, effectiveEditorMode, isLoopbackHost, parseSshTarget, sshCommand, tmuxAttachCommand } from "../shared/remote-access.js";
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
        <button type="button" className="nyra-copy" onClick={() => onCopy(command, id)} aria-label={tr("Copier : {0}", label)}>
          <AppIcon name={copied === id ? "check" : "copy"} size={15}/>{copied === id ? tr("Copié") : tr("Copier")}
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
      setStatus({ ok: true, text: trCount(result.added, "Clé autorisée ({0} nouvelle, {1} au total).", "Clés autorisées ({0} nouvelles, {1} au total).", result.total) });
      setKey("");
    } catch (error) { setStatus({ ok: false, text: error.message }); }
    finally { setBusy(false); }
  };
  return (
    <details className="nyra-keys" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><AppIcon name="lock" size={14}/>{tr("Connexion refusée (Permission denied) ?")}</summary>
      <p>{tr("Crée une clé sur ton ordinateur (ssh-keygen -t ed25519), puis colle ici le contenu de ~/.ssh/id_ed25519.pub pour l'autoriser sur cette machine.")}</p>
      <textarea rows={2} value={key} onChange={(event) => setKey(event.target.value)} placeholder="ssh-ed25519 AAAA… moi@ordinateur" aria-label={tr("Clé publique SSH")} spellCheck="false"/>
      <div className="nyra-row">
        <button type="button" className="ny-btn" disabled={busy || !key.trim()} onClick={add}>{busy ? tr("Autorisation…") : tr("Autoriser cette clé")}</button>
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
  const tabs = shell ? [["editor", tr("Éditeur"), "code"], ["ssh", tr("SSH"), "terminal"], ["clone", tr("Cloner"), "download"]] : [];

  const targetField = (
    <label className="nyra-field">
      <span>{tr("Adresse SSH de la machine")}</span>
      <input type="text" value={target} onChange={(event) => remember(KEY.target, event.target.value.trim(), setTarget)} placeholder="user@host[:port]" autoCapitalize="none" autoCorrect="off" spellCheck="false" aria-invalid={!targetOk}/>
      {!targetOk && <small className="nyra-bad">{tr("Format attendu : utilisateur@machine ou utilisateur@machine:port.")}</small>}
      {machineTarget && target !== machineTarget && <button type="button" className="nyra-chip" onClick={() => remember(KEY.target, machineTarget, setTarget)}>{tr("Utiliser le nom de la machine ({0})", machineTarget)}</button>}
    </label>
  );

  return (
    <Modal onClose={onClose} size="md" phone="full" className="nyra" titleId="nyra-title" title={tr("Travailler dessus")}
      description={<>{info ? info.name : tr("Chargement…")}{shell && <> · <code title={shell.path}>{shell.path}</code></>}</>}>
      {error && <p className="nyra-note bad" role="alert">{error}</p>}
      {tabs.length > 0 && (
        <div className="nyra-tabs" role="tablist" aria-label={tr("Façon de travailler")}>
          {tabs.map(([value, label, icon]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}><AppIcon name={icon} size={15}/>{label}</button>)}
        </div>
      )}

      {tab === "editor" && shell && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("Éditeur")}>
          <div className="nyra-grid">
            <label className="nyra-field"><span>{tr("Éditeur")}</span>
              <select value={editor} onChange={(event) => remember(KEY.editor, event.target.value, setEditor)}>
                {Object.entries(EDITOR_SCHEMES).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
              </select>
            </label>
            <label className="nyra-field"><span>{tr("Connexion")}</span>
              <select value={mode} onChange={(event) => remember(KEY.mode, event.target.value, setMode)}>
                <option value="auto">{tr("Auto (local ou SSH)")}</option>
                <option value="ssh">{tr("SSH Remote")}</option>
                <option value="tunnel">{tr("VS Code Tunnel")}</option>
                <option value="local">{tr("Local (file://)")}</option>
              </select>
            </label>
          </div>
          {effective === "ssh" && targetField}
          {effective === "tunnel" && <label className="nyra-field"><span>{tr("Nom du tunnel")}</span><input type="text" value={tunnel} onChange={(event) => remember(KEY.tunnel, event.target.value.trim(), setTunnel)} placeholder={shell.host} autoCapitalize="none" spellCheck="false"/></label>}
          <button type="button" className="ny-btn ny-btn--primary nyra-primary" disabled={effective === "ssh" && !targetOk} onClick={() => { window.location.href = buildEditorUri(editorArgs); setTimeout(onClose, 50); }}>
            <AppIcon name="external" size={16}/>{tr("Ouvrir dans {0}", editorMeta.label)}
          </button>
          <CommandRow id="editor-cli" label={tr("Depuis un terminal")} command={editorCliCommand(editorArgs)} copied={copied} onCopy={copy}/>
          <label className="nyra-check"><input type="checkbox" checked={direct} onChange={(event) => remember(KEY.direct, String(event.target.checked), setDirect)}/><span>{tr("Le bouton VS Code du terminal ouvre l'éditeur directement")}</span></label>
        </div>
      )}

      {tab === "ssh" && shell && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("SSH")}>
          {targetField}
          <CommandRow id="ssh" label={tr("Terminal dans le dossier")} command={targetOk ? sshCommand({ target, path: shell.path }) : null} copied={copied} onCopy={copy}/>
          {shell.tmux && <>
            <CommandRow id="tmux" label={tr("Rejoindre le terminal de l'agent")} hint={tr("Détache-toi avec Ctrl+B puis D.")} command={targetOk ? tmuxAttachCommand({ target, session: shell.tmux.session, tmpdir: shell.tmux.tmpdir }) : null} copied={copied} onCopy={copy}/>
            <p className="nyra-note warn">{tr("Ce que tu tapes dans ce tmux arrive directement à l'agent.")}</p>
          </>}
          <SshKeySetup api={api}/>
        </div>
      )}

      {tab === "clone" && info && (
        <div className="nyra-panel" role="tabpanel" aria-label={tr("Cloner")}>
          {!git && <p className="nyra-note">{tr("Ce dossier n'est pas un dépôt git : rien à cloner.")}</p>}
          {git && !git.remote && <p className="nyra-note">{tr("Ce dépôt n'a pas de dépôt distant (origin) : rien à cloner.")}{shell ? ` ${tr("Passe par SSH pour travailler dessus.")}` : ""}</p>}
          {git && <p className="nyra-meta">{git.branch ? <>{tr("Branche")} <code>{git.branch}</code></> : tr("HEAD détachée")}{git.ahead > 0 && ` · ${trCount(git.ahead, "{0} commit non poussé", "{0} commits non poussés")}`}</p>}
          <CommandRow id="clone" label={tr("Cloner et se placer sur la branche")} command={clone} copied={copied} onCopy={copy}/>
          {clone && unpublished && (
            <div className="nyra-note warn">
              <p>{git.dirty > 0 ? (kind === "project" ? trCount(git.dirty, "Le dossier du projet a {0} fichier non commité : il ne sera pas dans le clone.", "Le dossier du projet a {0} fichiers non commités : ils ne seront pas dans le clone.") : trCount(git.dirty, "L'agent a {0} fichier non commité : il ne sera pas dans le clone.", "L'agent a {0} fichiers non commités : ils ne seront pas dans le clone.")) : tr("La branche n'est pas encore à jour sur le dépôt distant : le clone n'aura pas les derniers commits.")}</p>
              {info.canShip && onShip ? <button type="button" className="ny-btn" onClick={() => { onClose(); onShip(); }}>{tr("Commiter et pousser d'abord")}</button> : <p>{kind === "project" ? tr("Ouvre un agent du projet, puis Changements, pour commiter et pousser.") : tr("Demande à l'agent de commiter et pousser.")}</p>}
            </div>
          )}
          {!shell && <p className="nyra-note">{tr("L'éditeur et SSH sont réservés aux administrateurs de cette machine.")}</p>}
        </div>
      )}
      {!info && !error && <p className="nyra-note" role="status">{tr("Chargement…")}</p>}
    </Modal>
  );
}

export default RemoteAccessDialog;
