// SPDX-License-Identifier: AGPL-3.0-only
import "./terminal-view.css";
import React, { useState, useRef, useEffect, useCallback } from "react";
import { useDismiss, useEscape } from "../use-dismiss.js";
import { tr, trCount, LOCALE, currentLanguage } from "../i18n.js";
import { noyauConfirm, noyauAlert, noyauPrompt } from "../dialog-host.jsx";
import { todoRef } from "../todo-refs.js";
import { Modal } from "../ui/modal.jsx";
import { agentsInSameProject, TerminalAgentSwitcher } from "../terminal-agent-switcher.jsx";
import { createTapGuard } from "../tap-guard.js";
import { directEditorUri, RemoteAccessDialog } from "../remote-access.jsx";
import { useBackLayer } from "../mobile/use-back-layer.js";
import { stripTerminalReplies } from "../terminal-replies.js";
import { shouldCopyTerminal } from "../terminal-shortcuts.js";
import { reconnectDelay } from "../reconnect-backoff.js";
import { nativeSocketUrl, openTerminalSocket, isNative } from "../native-mobile.js";
import { readNativeClipboard } from "../native-clipboard.js";
import { Clipboard } from "@capacitor/clipboard";
import { writeClipboard } from "../copy-text.js";
import { visibleClaudeAccounts, currentClaudeAccountOption, claudeAccountView, sameClaudeAccountAs } from "../claude-account-view.js";
import { useProjectInbox, ProjectInboxList, ProjectInbox } from "../command-palette.jsx";
import AgentMemory, { useMemoryUsage, MemoryWarning } from "../agent-memory.jsx";
import { quotaFallbacks } from "../quota-fallback.js";
import { AutonomousBadge } from "../autonomous-badge.jsx";
import { PrChips } from "../pr-chips.jsx";
import { AppIcon } from "../app-icon.jsx";
import { ThreadMenu } from "../threads/thread-menu.jsx";
import { EngineUpdateBar } from "../engine-controls.jsx";
import { BrowserPreviewPanel } from "../browser-preview-panel.jsx";
import { CreateFileModal } from "../create-file-modal.jsx";
import { AgentIcon, ProjectFilesSection, THEMES, TOUCH_MODE, TodoDetailOverlay, ViewBoundary, api, assistantMeta, closeAgent, confirmAction, engineOffered, formatCommentDate, oskMode, providerQuota, voiceCapture, wantsOnScreenKeyboard } from "../main.jsx";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { AgentConversation } from "../agent-conversation.jsx";

const GitPanel = React.lazy(() => import("../git-panel.jsx").then((module) => ({ default: module.GitPanel })));

function terminalTheme() {
  return (THEMES[document.documentElement.dataset.theme] || THEMES.noyau).terminal;
}

function formatTokens(value) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

// Contexte de l'agent, en un seul endroit: la jauge dit ou on en est, le menu agit.
function contextLeft(session) {
  const value = Number(session.contextAdvice?.percent ?? session.usage?.contextPercent);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}

function ContextControl({ session, onRefresh }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(open, () => setOpen(false), ref);
  const advice = session.contextAdvice;
  const level = advice?.level || "ok";
  return (
    <span className="context-control" ref={ref}>
      <button
        className={`context-control-toggle ${level}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={advice?.message || `Contexte: ${advice?.percent ?? "—"}% restant`}
      >
        <span className="agent-context-ring" style={{ "--remaining": `${contextLeft(session) ?? 0}%` }}><b>{advice?.estimated || session.usage?.estimated ? "~" : ""}{advice?.percent ?? session.usage?.contextPercent ?? "—"}%</b></span><span className="agent-context-count">{session.usage?.remainingTokens != null ? `${session.usage.estimated ? "~" : ""}${formatTokens(session.usage.remainingTokens)} restants` : tr("Contexte")}</span>
      </button>
      {open && <ContextPanel session={session} onRefresh={onRefresh} onDone={() => setOpen(false)} />}
    </span>
  );
}

// Actions sur le contexte : sous la jauge au bureau, sous-page du menu « ••• » au téléphone (className).
function ContextPanel({ session, onRefresh, onDone, className = "context-control-menu" }) {
  const setOpen = (value) => { if (!value) onDone?.(); };
  const [busy, setBusy] = useState("");
  const [audit, setAudit] = useState(null);
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState("");
  const advice = session.contextAdvice;
  const level = advice?.level || "ok";
  const auditable = ["claude", "claude-design", "codex", "antigravity"].includes(session.assistant);

  async function startFresh() {
    if (!await noyauConfirm(tr("Relancer {0} sur un contexte propre ? Il reprend seul ce qu'il faisait et ce qui reste à faire ; sa mémoire, ses demandes et l'historique affiché sont conservés.", session.name), { confirmLabel: tr("Relancer") })) return;
    setBusy("fresh");
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "fresh", sessionId: session.id } }));
      await api(`/api/sessions/${session.id}/fresh`, { method: "POST" });
      setOpen(false);
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function optimize(mode) {
    if (mode === "clear") {
      if (!(await confirmAction(tr("Vider la conversation de {0} ? Les messages et le terminal repartiront de zéro.", session.name)))) return;
    }
    setBusy(mode);
    try {
      await api(`/api/sessions/${session.id}/optimize`, { method: "POST", body: JSON.stringify({ mode }) });
      if (mode === "clear") {
        window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      }
      setOpen(false);
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setBusy("");
    }
  }

  async function analyse() {
    setBusy("audit");
    setNote("");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit`, { method: "POST" });
      setAudit(result);
      setPicked(result.proposals.filter((item) => item.advised).map((item) => item.id));
      if (!result.proposals.length) setNote(tr("Rien d'inutile trouvé: tout ce qui est chargé a déjà servi ici."));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function applyAudit() {
    setBusy("apply");
    try {
      const result = await api(`/api/sessions/${session.id}/context-audit/apply`, { method: "POST", body: JSON.stringify({ ids: picked }) });
      setNote(trCount(result.applied.length, "{0} élément retiré pour cet agent · ~{1} jetons par tour{2}.", "{0} éléments retirés pour cet agent · ~{1} jetons par tour{2}.", formatTokens(result.savedTokens), result.restarted ? tr(", agent relancé sur sa conversation") : tr(", effectif au prochain démarrage")));
      setAudit((current) => (current ? { ...current, proposals: [], revertible: true } : current));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  async function revertAudit() {
    setBusy("revert");
    try {
      await api(`/api/sessions/${session.id}/context-audit/revert`, { method: "POST" });
      setAudit(null);
      setNote(tr("Réglages d'origine rétablis pour cet agent."));
    } catch (error) {
      setNote(error.message);
    } finally {
      setBusy("");
    }
  }

  function toggle(id) {
    setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const savings = (audit?.proposals || []).filter((item) => picked.includes(item.id)).reduce((total, item) => total + item.savedTokens, 0);

  return (
        <div className={`${className} ${audit ? "wide" : ""}`}>
          <p className="context-control-state">
            {advice?.message || tr("Contexte encore large: rien à faire pour l'instant.")}
            {session.usage?.remainingTokens != null ? <em>{session.usage.estimated ? tr("Environ ") : ""}{new Intl.NumberFormat(LOCALE).format(session.usage.remainingTokens)}{" "}{tr("tokens de contexte restants")}</em> : <em>{tr("Nombre de tokens restant indisponible pour cet agent.")}</em>}
            {session.usage?.cost && <em>{tr("Coût annoncé par l'agent : {0}", new Intl.NumberFormat(LOCALE, { style: "currency", currency: session.usage.cost.currency || "USD", maximumFractionDigits: 4 }).format(session.usage.cost.amount))}</em>}
          </p>
          <button className={advice?.action === "fresh" || advice?.action === "clear" ? "primary" : ""} disabled={busy === "fresh"} onClick={startFresh} title={tr("Contexte vidé, puis reprise automatique du travail en cours")}>{tr("Relancer sans rien perdre")}</button>
          <button className={advice?.action === "compact" ? "primary" : ""} disabled={busy === "compact"} onClick={() => optimize("compact")}>
            {busy === "compact" ? "…" : tr("Réduire le contexte")}<small>{tr("Résume la conversation et garde l'essentiel")}</small>
          </button>
          <button className={advice?.action === "clear" ? "primary" : ""} disabled={busy === "clear"} onClick={() => optimize("clear")}>
            {busy === "clear" ? "…" : tr("Repartir propre")}<small>{tr("Vide la conversation, l'agent recommence à zéro")}</small>
          </button>
          {auditable && (
            <button disabled={busy === "audit"} onClick={analyse}>
              {busy === "audit" ? tr("Analyse en cours…") : tr("Alléger l'agent")}<small>{tr("Plugins, skills et serveurs jamais utilisés · ne touche que cet agent")}</small>
            </button>
          )}
          {audit?.proposals?.length > 0 && (
            <div className="context-audit">
              {audit.proposals.map((item) => (
                <label key={item.id} className={picked.includes(item.id) ? "picked" : ""}>
                  <input type="checkbox" checked={picked.includes(item.id)} onChange={() => toggle(item.id)} />
                  <span>
                    <strong>{item.label}<b>~{formatTokens(item.savedTokens)}</b></strong>
                    <small>{item.detail} · {item.reason}{item.risk === "medium" ? tr(" · retire une capacité") : ""}</small>
                  </span>
                </label>
              ))}
              <button className="primary" disabled={!picked.length || busy === "apply"} onClick={applyAudit}>
                {busy === "apply" ? "…" : tr("Appliquer · ~{0} jetons par tour", formatTokens(savings))}
              </button>
            </div>
          )}
          {audit?.revertible && (
            <button disabled={busy === "revert"} onClick={revertAudit}>
              {busy === "revert" ? "…" : tr("Annuler l'allègement")}<small>{tr("Remet les plugins et skills retirés")}</small>
            </button>
          )}
          {note && <p className="context-control-note">{note}</p>}
        </div>
  );
}

// Selecteur de tache pour la conversation: les plus recemment actives d'abord.
function TodoTagPicker({ onPick, onClose, projectId = null, projectName = null }) {
  const [todos, setTodos] = useState([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  const [scope, setScope] = useState(projectId ? "project" : "all");

  useEffect(() => {
    api("/api/todos")
      .then((result) => {
        // Les taches du projet de l'agent passent devant, les terminees ferment la marche,
        // puis l'activite la plus recente departage.
        const folderIds = new Set((result.folders || []).filter((folder) => projectId && folder.projectId === projectId).map((folder) => folder.id));
        const ranked = [...(result.todos || [])]
          .map((todo) => ({ ...todo, inProject: folderIds.has(todo.folderId) }))
          .sort((a, b) => {
            if (a.inProject !== b.inProject) return a.inProject ? -1 : 1;
            const done = (todo) => (todo.status === "done" ? 1 : 0);
            if (done(a) !== done(b)) return done(a) - done(b);
            return String(b.activityAt || "").localeCompare(String(a.activityAt || ""));
          });
        setTodos(ranked);
      })
      .catch((reason) => setError(reason.message));
  }, [projectId]);

  const needle = query.trim().toLowerCase().replace(/^\*/, "");
  const matches = todos
    .filter((todo) => scope !== "project" || todo.inProject)
    .filter((todo) => !needle || todo.text.toLowerCase().includes(needle) || todoRef(todo.id).toLowerCase().includes(needle))
    .slice(0, 40);

  return (
    <Modal onClose={onClose} size="md" phone="full" className="todo-picker" title={tr("Taguer une tâche")}>
        <input
          autoFocus
          className="todo-picker-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tr("Chercher une tâche ou une référence *A1B2…")}
        />
        {projectId && (
          <div className="todo-picker-scope">
            <button className={scope === "project" ? "active" : ""} onClick={() => setScope("project")}>{projectName || tr("Ce projet")}</button>
            <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>{tr("Toutes les tâches")}</button>
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="todo-picker-list">
          {matches.map((todo) => (
            <button className="todo-picker-row" key={todo.id} onClick={() => onPick(todo)}>
              <b>{todoRef(todo.id)}</b>
              <span>
                <strong>{todo.text}</strong>
                <small>{todo.status === "done" ? tr("Terminé") : todo.status === "review" ? tr("À tester / valider") : tr("À faire")} · {todo.comments?.length || 0} {tr((todo.comments?.length || 0) > 1 ? "commentaires" : "commentaire")}{todo.activityAt ? ` · ${formatCommentDate(todo.activityAt)}` : ""}</small>
              </span>
            </button>
          ))}
          {!matches.length && <p className="todo-column-empty">{tr("Aucune tâche trouvée.")}</p>}
        </div>
    </Modal>
  );
}

// Les agents coupent une URL sur plusieurs lignes: on recolle les morceaux d'une ligne pleine
// tant que la suite ne contient que des caracteres d'URL.
function extractLinks(rows, width) {
  const safe = /^[A-Za-z0-9%&=_\-.~:/?#[\]@!$'()*+,;]+$/;
  const links = [];
  for (let index = 0; index < rows.length; index += 1) {
    const matches = rows[index].matchAll(/https?:\/\/[^\s"'<>)\]]+/g);
    for (const match of matches) {
      let url = match[0].replace(/[.,;:)]+$/, "");
      let cursor = index;
      while (cursor + 1 < rows.length) {
        const filled = rows[cursor].replace(/\s+$/, "").length >= width - 4;
        const next = rows[cursor + 1].trim();
        if (!filled || next.length < 3 || !safe.test(next)) break;
        url += next;
        cursor += 1;
      }
      links.push(url.replace(/[.,;:)]+$/, ""));
    }
  }
  return [...new Set(links)];
}

export function LoadedTerminalView({ session, sessions, projects = [], onOpenMap, onSwitchAgent, onBack, onKilled, onMigrated, onRefresh, onEdit, quotas, assistants, voice, onVoice, onInteract, draftStore }) {
  const [forking, setForking] = useState(false);
  const showAgentSwitcher = agentsInSameProject(session, sessions).length > 1;
  const [conversationMode, setConversationMode] = useState(session.assistant !== "shell");
  const conversationModeRef = useRef(conversationMode);
  conversationModeRef.current = conversationMode;
  function showTerminal() {
    setConversationMode(false);
    // Desktop: switching views leaves focus on the toolbar, not in xterm.
    if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) requestAnimationFrame(() => terminalRef.current?.focus());
  }
  // Chaque agent (nouveau ou bascule) s'ouvre en conversation, pas dans le mode du precedent.
  useEffect(() => { setConversationMode(session.assistant !== "shell"); }, [session.id, session.assistant]);
  const terminalNode = React.useRef(null);
  const terminalRef = React.useRef(null);
  const socketRef = React.useRef(null);
  const keyboardRef = React.useRef(null);
  const touchRef = React.useRef(null);
  const momentumRafRef = React.useRef(null);
  // « Revenir en bas » vide l'élan et la file de défilement : un « haut » parti après lui rouvrait l'historique.
  const cancelScrollRef = React.useRef(() => {});
  // Au pointerdown : un tap pendant l'élan d'un glisser ne produit pas de clic (le navigateur le prend pour « arrêter »).
  const scrollToBottom = () => {
    setScrollAway(false);
    cancelScrollRef.current();
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "scroll", direction: "bottom" }));
  };
  const migrationRef = React.useRef(session.migrationState === "summarizing");
  const snapBottomRef = React.useRef(true);
  const ctrlRef = React.useRef(false);
  const altRef = React.useRef(false);
  const viewportRefreshRef = React.useRef(() => {});
  const tapRef = React.useRef(null);
  const tapGuardRef = React.useRef(null); if (!tapGuardRef.current) tapGuardRef.current = createTapGuard();
  const clipboardBusyRef = React.useRef(false);
  const outboxRef = React.useRef(null);
  const sendQueuedRef = React.useRef(() => {});
  const fieldSentRef = React.useRef("");
  const [connected, setConnected] = useState(false);
  const [queued, setQueued] = useState(0);
  // Vue remontée dans l'historique (copy-mode tmux ou molette transmise à l'agent) : bouton « Revenir en bas ».
  const [scrollAway, setScrollAway] = useState(false);
  const [held, setHeld] = useState(0);
  const [restarting, setRestarting] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [todoPicker, setTodoPicker] = useState(false);
  const [projectFilesOpen, setProjectFilesOpen] = useState(false);
  // Échap ferme la fenêtre Fichiers, sauf si un menu, un aperçu ou une sélection l'a déjà pris.
  useEffect(() => {
    if (!projectFilesOpen) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(".project-file-preview-modal, .nysh-dialog, .ny-menu-select-list, .pf-menu")) return;
      setProjectFilesOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [projectFilesOpen]);
  const [changesOpen, setChangesOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [changeCount, setChangeCount] = useState(0);
  const [isRepo, setIsRepo] = useState(false);
  // Panneau Git: bouton dès que le dossier est un dépôt ; noyau:open-diff l'ouvre sur un fichier.
  useEffect(() => {
    const open = (event) => { if (event.detail?.sessionId === session.id) setChangesOpen({ path: event.detail.path || null, tab: event.detail.tab || "changes", pr: event.detail.pr || null, request: Date.now() }); };
    window.addEventListener("noyau:open-diff", open);
    return () => window.removeEventListener("noyau:open-diff", open);
  }, [session.id]);
  useEffect(() => {
    if (session.assistant === "shell") return undefined;
    let alive = true;
    const load = () => { if (document.visibilityState !== "hidden") api(`/api/sessions/${encodeURIComponent(session.id)}/changes?summary=1`).then((value) => { if (alive) { setIsRepo(Boolean(value.repo)); setChangeCount(value.repo ? value.files : 0); } }).catch(() => { if (alive) { setIsRepo(false); setChangeCount(0); } }); };
    load();
    const timer = setInterval(load, 45_000);
    return () => { alive = false; clearInterval(timer); };
  }, [session.id, session.assistant, changesOpen]);
  const attachedProject = projects.find((project) => project.id === session.projectId);
  useEffect(() => setProjectFilesOpen(false), [session.id]);
  const [todoDetail, setTodoDetail] = useState(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [createFileModal, setCreateFileModal] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [conversationInsert, setConversationInsert] = useState(null);
  // Dictated sentences can arrive faster than the composer consumes them: numbered chunks pile up,
  // the composer applies each number once, and clearing only removes the request it actually read.
  const insertSeq = React.useRef(0);
  const insertConversation = (text, { focus = true, submit = false } = {}) => {
    const seq = (insertSeq.current += 1);
    setConversationInsert((pending) => {
      const chunks = pending?.sessionId === session.id && pending.chunks ? pending.chunks : [];
      return { id: `insert-${seq}`, sessionId: session.id, chunks: [...chunks, { seq, text, focus, submit }] };
    });
  };
  const insertConsumed = useCallback((id) => setConversationInsert((current) => (current && current.id === id ? null : current)), []);
  const todoLinkRef = React.useRef(null);
  const [copiedLink, setCopiedLink] = useState(null);
  const snapshotRef = React.useRef(null);

  const handleInsertRawFiles = (createdFiles) => {
    if (!createdFiles?.length) return;
    const pathsStr = createdFiles.map((f) => (f.path.includes(" ") ? `"${f.path}"` : f.path)).join(" ") + " ";
    if (conversationMode) setConversationInsert({ id: globalThis.crypto?.randomUUID?.() || Math.random(), sessionId: session.id, text: "", attachments: createdFiles.map((file) => ({ path: file.path, name: file.name, image: false })) });
    else { transmit({ type: "input", data: pathsStr }); focusKeyboard(); }
  };

  const openVsCode = (e) => {
    const uri = !e?.shiftKey && directEditorUri(session.cwd);
    if (uri) window.location.href = uri;
    else setRemoteOpen(true);
  };
  const [oskEnabled, setOskEnabled] = useState(wantsOnScreenKeyboard);
  const oskEnabledRef = React.useRef(oskEnabled);
  oskEnabledRef.current = oskEnabled;
  const [ctrl, setCtrl] = useState(false);
  const [alt, setAlt] = useState(false);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [migrating, setMigrating] = useState(session.migrationState === "summarizing");
  const [descOpen, setDescOpen] = useState(false);
  useEscape(descOpen, () => setDescOpen(false));
  // Menu « ••• » du fil (threads/thread-menu.jsx) : ancré au bouton qui l'a ouvert, feuille du bas au téléphone.
  const [menuAnchor, setMenuAnchor] = useState(null);
  const phoneActions = Boolean(menuAnchor);
  const setPhoneActions = (value) => { if (!value) setMenuAnchor(null); };
  useBackLayer(phoneActions, () => setPhoneActions(false));

  useEffect(() => {
    if (session.migrationState === "summarizing") migrationRef.current = true;
    setMigrating(session.migrationState === "summarizing");
    if (session.migrationState === "complete" && migrationRef.current) {
      migrationRef.current = false;
      if (session.migratedTo) onMigrated(session.migratedTo);
    }
    // Bascule en echec: le selecteur redevient utilisable au lieu de rester bloque.
    if (session.migrationState === "failed" && migrationRef.current) {
      migrationRef.current = false;
      setMigrating(false);
      if (session.migrationError) noyauAlert(tr("Bascule impossible: {0}", session.migrationError));
    }
  }, [session.migrationState, session.migratedTo, session.migrationError, onMigrated]);

  useEffect(() => {
    const viewport = window.visualViewport;
    document.documentElement.classList.add("terminal-open");
    document.body.classList.add("terminal-open");
    let timer = null;
    let baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));
    const applyHeight = () => {
      const rootStyle = document.documentElement.style;
      const inputFocused = document.activeElement === keyboardRef.current;
      const layoutHeight = Math.floor(window.innerHeight);
      const visibleHeight = Math.floor(viewport?.height || layoutHeight);
      if (!inputFocused) {
        baseHeight = Math.max(layoutHeight, visibleHeight);
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      const keyboardVisible = baseHeight - visibleHeight > 100;
      if (!keyboardVisible) {
        rootStyle.removeProperty("--terminal-height");
        rootStyle.removeProperty("--terminal-top");
        return;
      }
      rootStyle.setProperty("--terminal-height", `${visibleHeight}px`);
      rootStyle.setProperty("--terminal-top", `${Math.max(0, Math.floor(viewport?.offsetTop || 0))}px`);
    };
    const updateHeight = (immediate = false) => {
      clearTimeout(timer);
      if (immediate === true) applyHeight();
      else timer = setTimeout(applyHeight, 90);
    };
    viewportRefreshRef.current = updateHeight;
    const restoreViewport = () => {
      if (document.visibilityState === "hidden") return;
      keyboardRef.current?.blur();
      setKeyboardActive(false);
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      baseHeight = Math.max(Math.floor(window.innerHeight), Math.floor(viewport?.height || 0));
      window.scrollTo(0, 0);
      requestAnimationFrame(() => updateHeight(true));
    };
    applyHeight();
    viewport?.addEventListener("resize", updateHeight);
    viewport?.addEventListener("scroll", updateHeight);
    window.addEventListener("resize", updateHeight);
    window.addEventListener("pageshow", restoreViewport);
    document.addEventListener("visibilitychange", restoreViewport);
    return () => {
      viewport?.removeEventListener("resize", updateHeight);
      viewport?.removeEventListener("scroll", updateHeight);
      window.removeEventListener("resize", updateHeight);
      window.removeEventListener("pageshow", restoreViewport);
      document.removeEventListener("visibilitychange", restoreViewport);
      clearTimeout(timer);
      viewportRefreshRef.current = () => {};
      document.documentElement.style.removeProperty("--terminal-height");
      document.documentElement.style.removeProperty("--terminal-top");
      document.documentElement.classList.remove("terminal-open");
      document.body.classList.remove("terminal-open");
    };
  }, []);

  useEffect(() => {
    const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    const isTouchDevice = TOUCH_MODE || coarsePointer;
    // Sans clavier virtuel, l'agent recoit les touches directement: pas de champ de capture cache.
    const touchTerminal = isTouchDevice && oskEnabled;
    // Capture au niveau du document seulement la ou un clavier systeme peut surgir:
    // sur un poste souris-clavier, xterm garde sa saisie native, plus fiable.
    const captureMode = isTouchDevice && !oskEnabled;
    const terminal = new Terminal({
      cursorBlink: true,
      disableStdin: touchTerminal || captureMode,
      fontSize: 13,
      fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
      scrollback: isTouchDevice ? 0 : 5000,
      // Les agents activent le suivi de souris: sans ces options, un clic part dans l'agent
      // au lieu de selectionner. Option+glisser (macOS) et clic droit reprennent la main.
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: true,
      altClickMovesCursor: false,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(terminalNode.current);
    fit.fit();
    terminalRef.current = terminal;
    // Ecran plein (Claude, agy): sans suivi souris, xterm traduit la molette en fleches Haut/Bas,
    // ce qui fait defiler l'historique des invites partage par tous les agents du dossier.
    // On remplace par Page precedente/suivante, qui fait defiler la conversation elle-meme.
    let wheelDelta = 0;
    terminal.attachCustomWheelEventHandler?.((event) => {
      if (terminal.buffer.active.type !== "alternate") return true;
      event.preventDefault?.();
      wheelDelta += event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
      if (Math.abs(wheelDelta) >= 160) {
        transmit({ type: "key", key: wheelDelta < 0 ? "PageUp" : "PageDown" });
        wheelDelta = 0;
      }
      return false;
    });
    terminal.attachCustomKeyEventHandler?.((event) => {
      const copyKey = String(event?.key || "").toLowerCase() === "c";
      const modifier = Boolean(event?.metaKey || event?.ctrlKey);
      if (copyKey && modifier && !event?.altKey && session.assistant !== "shell") {
        if (event.type === "keydown") {
          const selection = terminal.getSelection();
          if (selection) void copyTerminal();
        }
        return false;
      }
      return true;
    });
    // Une reference *XXXX ecrite par l'agent s'ouvre comme un lien vers la tache.
    terminal.registerLinkProvider({
      provideLinks(lineNumber, callback) {
        const line = terminal.buffer.active.getLine(lineNumber - 1)?.translateToString(true) || "";
        const links = [];
        for (const match of line.matchAll(/\*[0-9A-Fa-f]{4}\b/g)) {
          const start = match.index + 1;
          links.push({
            range: { start: { x: start, y: lineNumber }, end: { x: start + match[0].length - 1, y: lineNumber } },
            text: match[0],
            activate: () => todoLinkRef.current?.(match[0].toUpperCase()),
          });
        }
        callback(links.length ? links : undefined);
      },
    });
    const xtermViewport = terminalNode.current.querySelector(".xterm-viewport");
    if (touchTerminal || captureMode) {
      const helper = terminalNode.current.querySelector(".xterm-helper-textarea");
      if (helper) {
        helper.readOnly = true;
        helper.inputMode = "none";
        helper.tabIndex = -1;
      }
    }
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let socket = null;
    let reconnectTimer = null;
    if (outboxRef.current?.session !== session.id) {
      outboxRef.current = { session: session.id, client: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, seq: 0, items: [] };
      setQueued(0);
      fieldSentRef.current = "";
      if (keyboardRef.current) keyboardRef.current.value = "";
    }
    const outbox = outboxRef.current;
    setScrollAway(false);
    let resizeTimer = null;
    let disposed = false;

    const resize = () => {
      try {
        const buffer = terminal.buffer.active;
        const wasAtBottom = buffer.viewportY >= buffer.baseY;
        const viewportLine = buffer.viewportY;
        const previousCols = terminal.cols;
        const previousRows = terminal.rows;
        fit.fit();
        if (wasAtBottom) terminal.scrollToBottom();
        else terminal.scrollToLine(Math.min(viewportLine, terminal.buffer.active.baseY));
        if ((terminal.cols !== previousCols || terminal.rows !== previousRows) && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
      } catch { /* terminal disposed */ }
    };
    const scheduleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resize, 100);
    };
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(terminalNode.current);
    const keyDisposable = terminal.onKey(({ domEvent }) => {
      if (domEvent && ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(domEvent.key)) return;
      onInteract?.();
    });
    const inputDisposable = terminal.onData((raw) => {
      // Réponses automatiques de xterm aux requêtes rejouées (identité, couleurs, curseur): tmux y répond déjà, les renvoyer les tape en clair.
      const data = stripTerminalReplies(raw);
      if (!data) return;
      if (data === "\r") {
        transmit({ type: "key", key: tr("Enter") });
        return;
      }
      if (data === "\x7f") {
        transmit({ type: "key", key: tr("Backspace") });
        return;
      }
      let output = data;
      if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      if (altRef.current) output = `\x1b${output}`;
      ctrlRef.current = false;
      altRef.current = false;
      setCtrl(false);
      setAlt(false);
      transmit({ type: "input", data: output });
    });
    const scrollQueue = { up: 0, down: 0 };
    let scrollFlushTimer = null;

    const flushScroll = () => {
      scrollFlushTimer = null;
      if (socketRef.current?.readyState !== WebSocket.OPEN) return;
      if (scrollQueue.up > 0) {
        socketRef.current.send(JSON.stringify({ type: "scroll", direction: "up", count: scrollQueue.up }));
        scrollQueue.up = 0;
      } else if (scrollQueue.down > 0) {
        socketRef.current.send(JSON.stringify({ type: "scroll", direction: "down", count: scrollQueue.down }));
        scrollQueue.down = 0;
      }
    };

    const queueScroll = (direction, count) => {
      if (count <= 0) return;
      if (direction === "up") {
        scrollQueue.up += count;
        scrollQueue.down = 0;
      } else {
        scrollQueue.down += count;
        scrollQueue.up = 0;
      }
      if (!scrollFlushTimer) {
        scrollFlushTimer = setTimeout(flushScroll, 16);
      }
    };

    const stopMomentum = () => {
      if (momentumRafRef.current) {
        cancelAnimationFrame(momentumRafRef.current);
        momentumRafRef.current = null;
      }
    };
    cancelScrollRef.current = () => {
      stopMomentum();
      clearTimeout(scrollFlushTimer);
      scrollFlushTimer = null;
      scrollQueue.up = 0;
      scrollQueue.down = 0;
    };

    const getCellHeight = () => {
      try {
        const h = terminal._core?._renderService?.dimensions?.actualCellHeight;
        if (h && h > 8 && h < 50) return h;
      } catch {}
      return 18;
    };

    const beginTouchScroll = (x, y, pointerId = null) => {
      stopMomentum();
      terminal.clearSelection();
      touchRef.current = {
        startX: x,
        startY: y,
        lastY: y,
        lastTime: performance.now(),
        velocity: 0,
        remainderY: 0,
        pointerId,
        moved: false,
        scrolling: false,
      };
    };

    const continueTouchScroll = (x, y) => {
      const touch = touchRef.current;
      if (!touch) return;
      const now = performance.now();
      const dt = Math.max(1, now - touch.lastTime);
      const dy = y - touch.lastY;

      const currentV = dy / dt;
      touch.velocity = touch.velocity * 0.3 + currentV * 0.7;
      touch.lastTime = now;
      touch.lastY = y;

      const deltaX = x - touch.startX;
      const deltaY = y - touch.startY;
      if (!touch.moved && Math.hypot(deltaX, deltaY) > 6) {
        touch.moved = true;
        touch.scrolling = Math.abs(deltaY) > Math.abs(deltaX);
      }

      if (touch.scrolling) {
        touch.remainderY += dy;
        const cellH = getCellHeight();
        if (Math.abs(touch.remainderY) >= cellH) {
          const lines = Math.trunc(touch.remainderY / cellH);
          touch.remainderY -= lines * cellH;
          if (lines !== 0) {
            queueScroll(lines > 0 ? "up" : "down", Math.min(25, Math.abs(lines)));
          }
        }
      }
    };

    const focusTouchKeyboard = () => {
      const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
      if (oskEnabledRef.current || autoTouch) {
        if (!oskEnabledRef.current) setOskEnabled(true);
        focusKeyboard(true);
      } else focusKeyboard();
    };

    const finishTouchScroll = (y) => {
      const touch = touchRef.current;
      if (!touch) return;
      if (touch.scrolling) {
        if (typeof y === "number") continueTouchScroll(touch.startX, y);
        let vel = touch.velocity;
        if (Math.abs(vel) > 0.2) {
          let remainder = touch.remainderY;
          const cellH = getCellHeight();
          let lastFrame = performance.now();
          const step = (now) => {
            const frameDt = Math.min(32, Math.max(8, now - lastFrame));
            lastFrame = now;
            vel *= Math.pow(0.92, frameDt / 16);
            if (Math.abs(vel) < 0.04) {
              momentumRafRef.current = null;
              return;
            }
            remainder += vel * frameDt;
            if (Math.abs(remainder) >= cellH) {
              const lines = Math.trunc(remainder / cellH);
              remainder -= lines * cellH;
              if (lines !== 0) {
                queueScroll(lines > 0 ? "up" : "down", Math.min(12, Math.abs(lines)));
              }
            }
            momentumRafRef.current = requestAnimationFrame(step);
          };
          momentumRafRef.current = requestAnimationFrame(step);
        }
      } else if (!touch.moved) focusTouchKeyboard();
      touchRef.current = null;
    };

    const cancelTouchScroll = () => {
      stopMomentum();
      touchRef.current = null;
    };

    const stopPointerEvent = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const pointerStart = (event) => {
      if (event.pointerType !== "touch") return;
      // Full-screen TUIs can focus xterm's hidden helper on the synthetic mouse
      // event, stealing focus back from the iPhone keyboard input.
      if (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")) stopPointerEvent(event);
      terminalNode.current.setPointerCapture?.(event.pointerId);
      beginTouchScroll(event.clientX, event.clientY, event.pointerId);
    };
    const pointerMove = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      if (touchRef.current?.scrolling) stopPointerEvent(event);
      continueTouchScroll(event.clientX, event.clientY);
    };
    const pointerEnd = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      terminalNode.current.releasePointerCapture?.(event.pointerId);
      if (touchRef.current?.scrolling || (!touchRef.current?.moved && (oskEnabledRef.current || (!TOUCH_MODE && oskMode() === "auto")))) stopPointerEvent(event);
      finishTouchScroll(event.clientY);
    };
    const pointerCancel = (event) => {
      if (touchRef.current?.pointerId !== event.pointerId) return;
      cancelTouchScroll();
    };

    const touchStart = (event) => {
      if (touchRef.current?.pointerId != null) return;
      if (!event.touches[0]) return;
      beginTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
    };
    const touchMove = (event) => {
      if (!touchRef.current || touchRef.current.pointerId != null || !event.touches[0]) return;
      continueTouchScroll(event.touches[0].clientX, event.touches[0].clientY);
      if (touchRef.current?.scrolling) stopPointerEvent(event);
    };
    const touchEnd = (event) => {
      if (!touchRef.current || touchRef.current.pointerId != null) return;
      if (touchRef.current.scrolling) stopPointerEvent(event);
      finishTouchScroll(event.changedTouches[0]?.clientY);
    };

    if ("PointerEvent" in window) {
      terminalNode.current.addEventListener("pointerdown", pointerStart, true);
      terminalNode.current.addEventListener("pointermove", pointerMove, true);
      terminalNode.current.addEventListener("pointerup", pointerEnd, true);
      terminalNode.current.addEventListener("pointercancel", pointerCancel, true);
    }
    terminalNode.current.addEventListener("touchstart", touchStart, { capture: true, passive: true });
    terminalNode.current.addEventListener("touchmove", touchMove, { capture: true, passive: false });
    terminalNode.current.addEventListener("touchend", touchEnd, { capture: true, passive: false });
    terminalNode.current.addEventListener("touchcancel", cancelTouchScroll, { capture: true, passive: true });
    // La molette fait toujours defiler l'historique du pane. Sans cela, xterm la traduit en
    // fleches des qu'une interface occupe l'ecran, et l'agent croit qu'on navigue au clavier.
    let wheelRemainder = 0;
    const wheelScroll = (event) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? terminal.rows * 16 : 40;
      wheelRemainder += event.deltaY / step;
      const lines = Math.trunc(wheelRemainder);
      if (!lines) return;
      wheelRemainder -= lines;
      socketRef.current.send(JSON.stringify({ type: "scroll", direction: lines < 0 ? "up" : "down", count: Math.min(20, Math.abs(lines) * 3) }));
    };
    terminalNode.current.addEventListener("wheel", wheelScroll, { capture: true, passive: false });
    const openKeyboard = (event) => {
      // A phone may have remembered a previously connected hardware keyboard.
      // A deliberate tap should reopen the software keyboard in automatic mode.
      const touchTap = event.pointerType === "touch" || !window.matchMedia("(any-pointer: fine)").matches;
      const autoTouch = captureMode && !TOUCH_MODE && oskMode() === "auto";
      if (isTouchDevice && touchTap && (oskEnabledRef.current || autoTouch)) {
        event.stopPropagation();
        focusTouchKeyboard();
      } else focusKeyboard();
    };
    // Some full-screen CLIs consume the bubbling click before it reaches us.
    terminalNode.current.addEventListener("click", openKeyboard, true);
    // Sans clavier virtuel, aucun champ n'est focalise (sinon le clavier du systeme surgit):
    // on capte les touches au niveau du document et on les envoie telles quelles a l'agent.
    const specialKeys = { Enter: tr("Enter"), Backspace: tr("Backspace"), Tab: tr("Tab"), Escape: tr("Escape"), ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", PageUp: "PageUp", PageDown: "PageDown" };
    const editableTarget = (node) => node instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName) || node.isContentEditable);
    const captureKey = (event) => {
      if (!captureMode || event.metaKey || event.defaultPrevented || editableTarget(event.target)) return;
      // La vue conversation et le texte selectionne gardent les raccourcis du navigateur (Ctrl+C copie).
      if (document.querySelector(".agent-conversation") || !window.getSelection()?.isCollapsed) return;
      if (specialKeys[event.key]) {
        event.preventDefault();
        sendSpecial(specialKeys[event.key]);
        return;
      }
      if (event.ctrlKey && /^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        send(String.fromCharCode(event.key.toLowerCase().charCodeAt(0) - 96));
        return;
      }
      if (event.ctrlKey || event.altKey || event.key.length !== 1) return;
      event.preventDefault();
      send(event.key);
    };
    const inField = (node) => node instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName) || node.isContentEditable);
    const copyShortcut = (event) => {
      const selection = terminalRef.current?.getSelection?.() || "";
      if (!shouldCopyTerminal({ event, targetInField: inField(event.target), browserSelectionCollapsed: window.getSelection()?.isCollapsed !== false, terminalSelection: selection, assistant: session.assistant })) return;
      event.preventDefault();
      event.stopPropagation();
      if (selection) {
        void copyTerminal();
      }
    };
    const nativeCopy = (event) => {
      // Une copie faite dans un champ ou dans le panneau texte appartient au navigateur.
      if (inField(event.target) || !window.getSelection()?.isCollapsed) return;
      const selection = terminalRef.current?.getSelection?.();
      if (!selection || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", selection);
      event.preventDefault();
    };
    // Coller une image: on l'intercepte avant tout, quel que soit le mode de saisie.
    // xterm garde le focus sur sa propre zone de saisie: un collage d'image y arrive aussi,
    // on ne l'ignore que dans les champs de l'application (modales, formulaires).
    const inTerminal = (node) => node instanceof HTMLElement && (node.closest(".terminal-frame, .terminal-controls, .terminal-page") || !node.closest(".ny-modal-layer, .palette-backdrop"));
    const pasteFile = (event) => {
      if (event.target instanceof HTMLElement && event.target.closest(".agent-conversation")) return false;
      if (editableTarget(event.target) && !inTerminal(event.target)) return false;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((it) => it.type && it.type.startsWith("image/"));
      const imageFile = imageItem ? imageItem.getAsFile() : null;
      const file = imageFile
        || Array.from(event.clipboardData?.files || []).find((f) => f.type && f.type.startsWith("image/"))
        || Array.from(event.clipboardData?.files || [])[0]
        || items.filter((it) => it.kind === "file").map((it) => it.getAsFile()).find(Boolean);
      if (!file) return false;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      sendFile(file, { submit: false });
      return true;
    };
    const dropFile = (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      sendFile(file, { submit: false });
    };
    const allowDrop = (event) => event.preventDefault();
    const capturePaste = (event) => {
      if (pasteFile(event)) return;
      if (!captureMode || editableTarget(event.target)) return;
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      send(text);
    };
    window.addEventListener("keydown", copyShortcut, true);
    window.addEventListener("copy", nativeCopy);
    window.addEventListener("keydown", captureKey);
    window.addEventListener("paste", capturePaste, true);
    terminalNode.current.addEventListener("dragover", allowDrop);
    terminalNode.current.addEventListener("drop", dropFile);
    // Les agents demandent le suivi de souris, ce qui detourne tout glisser vers eux.
    // On retire ces sequences: la selection redevient native sur toutes les plateformes.
    const MOUSE_TRACKING = /\u001b\[\?(?:1000|1001|1002|1003|1005|1006|1015|1016)[hl]/g;
    let pendingEscape = "";
    const withoutMouseTracking = (chunk) => {
      const data = pendingEscape + chunk;
      pendingEscape = "";
      const start = data.lastIndexOf("\u001b[?");
      if (start >= 0 && data.length - start < 10 && !/[hl]/.test(data.slice(start + 3))) {
        pendingEscape = data.slice(start);
        return data.slice(0, start).replace(MOUSE_TRACKING, "");
      }
      return data.replace(MOUSE_TRACKING, "");
    };
    const handleMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "input-error") { window.dispatchEvent(new CustomEvent("noyau:submit-failed", { detail: { sessionId: session.id, text: message.text || "", message: message.message || "" } })); return; }
      if (message.type === "scroll-state") { setScrollAway(Boolean(message.away)); return; }
      if (message.type === "unstick-result") { window.dispatchEvent(new CustomEvent("noyau:unstick-result", { detail: { sessionId: session.id, submitId: message.submitId || "", outcome: message.outcome || "busy" } })); return; }
      if (message.type === "submit-unconfirmed") { window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: session.id, text: message.text || "" } })); return; }
      if (message.type === "skill-added" && message.skill) { window.dispatchEvent(new CustomEvent("noyau:skill-added", { detail: { sessionId: session.id, skill: message.skill } })); return; }
      if (message.type === "waking") { terminal.write(`\r\n\x1b[2m  ${tr("Réveil de l'agent en cours, ton message part dès qu'il est prêt…")}\x1b[0m\r\n`); return; }
      if (message.type === "held") {
        setHeld(Number(message.pending) || 0);
        return;
      }
      if (message.type === "ack" && message.client === outbox.client) {
        for (const item of outbox.items) {
          if (item.seq > message.seq) continue;
          try {
            const sent = JSON.parse(item.raw);
            if (sent.type === "submit" && sent.submitId) window.dispatchEvent(new CustomEvent("noyau:submit-written", { detail: { sessionId: session.id, id: sent.submitId } }));
          } catch { /* Ignore invalid queued input. */ }
        }
        outbox.items = outbox.items.filter((item) => item.seq > message.seq);
        setQueued((count) => (count ? outbox.items.length : 0));
        return;
      }
      if (message.type === "output") {
        terminal.write(withoutMouseTracking(message.data), () => {
          if (snapBottomRef.current) {
            terminal.scrollToBottom();
            snapBottomRef.current = false;
          }
        });
      }
    };
    let nativeConnecting = false;
    // Consecutive failed attempts since the last open socket: drives the backoff.
    let reconnectAttempt = 0;
    const scheduleReconnect = (baseMs) => {
      if (disposed) return;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay(reconnectAttempt, { baseMs, maxMs: 15_000 }));
      reconnectAttempt += 1;
    };
    const connect = async () => {
      if (disposed || socketRef.current?.readyState === WebSocket.OPEN || socketRef.current?.readyState === WebSocket.CONNECTING) return;
      if (nativeConnecting) return;
      nativeConnecting = true;
      clearTimeout(reconnectTimer);
      const terminalSize = new URLSearchParams({ cols: String(terminal.cols), rows: String(terminal.rows) });
      let socketUrl;
      try { socketUrl = await nativeSocketUrl(`/ws/terminal/${session.id}`, String(terminalSize)); }
      catch { nativeConnecting = false; scheduleReconnect(3000); return; }
      nativeConnecting = false;
      if (disposed) return;
      const ws = openTerminalSocket(socketUrl);
      socket = ws;
      socketRef.current = ws;
      ws.addEventListener("open", () => {
        if (socketRef.current !== ws) return;
        reconnectAttempt = 0;
        snapBottomRef.current = true;
        setConnected(true);
        resize();
        ws.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
        // Les frappes tapees pendant la coupure repartent dans l'ordre; le serveur ignore les doublons.
        const now = Date.now();
        for (const item of outbox.items) {
          item.sentAt = now;
          ws.send(item.raw);
        }
        if (!captureMode && !coarsePointer && document.activeElement !== keyboardRef.current) terminal.focus();
      });
      ws.addEventListener("message", (event) => {
        if (socketRef.current === ws) handleMessage(event);
      });
      ws.addEventListener("close", () => {
        if (socketRef.current !== ws) return;
        setConnected(false);
        setQueued(outbox.items.length);
        scheduleReconnect(outbox.items.length ? 300 : 1000);
      });
      ws.addEventListener("error", () => ws.close());
    };
    // Un reseau mobile peut laisser une socket "ouverte" mais muette: on l'abandonne sans attendre sa fermeture.
    const reconnectNow = () => {
      const stale = socketRef.current;
      socketRef.current = null;
      setConnected(false);
      setQueued(outbox.items.length);
      try { stale?.close(); } catch {}
      connect();
    };
    const watchdog = setInterval(() => {
      const first = outbox.items[0];
      if (first?.sentAt && socketRef.current?.readyState === WebSocket.OPEN && Date.now() - first.sentAt > 6000) reconnectNow();
    }, 2000);
    sendQueuedRef.current = (raw, item) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) {
        setQueued(outbox.items.length);
        if (!socketRef.current || socketRef.current.readyState === WebSocket.CLOSED) {
          clearTimeout(reconnectTimer);
          connect();
        }
        return;
      }
      item.sentAt = Date.now();
      socketRef.current.send(raw);
    };
    const resumeConnection = () => {
      if (document.visibilityState !== "visible" || disposed) return;
      // Coming back to the tab or the network is a fresh start: no backoff left over from the outage.
      reconnectAttempt = 0;
      clearTimeout(reconnectTimer);
      if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(socketRef.current?.readyState)) reconnectNow();
      else connect();
    };
    document.addEventListener("visibilitychange", resumeConnection);
    window.addEventListener("online", resumeConnection);
    connect();
    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      clearInterval(watchdog);
      sendQueuedRef.current = () => {};
      clearTimeout(scrollFlushTimer);
      stopMomentum();
      cancelScrollRef.current = () => {};
      document.removeEventListener("visibilitychange", resumeConnection);
      window.removeEventListener("online", resumeConnection);
      observer.disconnect();
      clearTimeout(resizeTimer);
      terminalNode.current?.removeEventListener("pointerdown", pointerStart, true);
      terminalNode.current?.removeEventListener("pointermove", pointerMove, true);
      terminalNode.current?.removeEventListener("pointerup", pointerEnd, true);
      terminalNode.current?.removeEventListener("pointercancel", pointerCancel, true);
      terminalNode.current?.removeEventListener("touchstart", touchStart, true);
      terminalNode.current?.removeEventListener("touchmove", touchMove, true);
      terminalNode.current?.removeEventListener("touchend", touchEnd, true);
      terminalNode.current?.removeEventListener("touchcancel", cancelTouchScroll, true);
      terminalNode.current?.removeEventListener("click", openKeyboard, true);
      terminalNode.current?.removeEventListener("wheel", wheelScroll, true);
      window.removeEventListener("keydown", copyShortcut, true);
      window.removeEventListener("copy", nativeCopy);
      window.removeEventListener("keydown", captureKey);
      window.removeEventListener("paste", capturePaste, true);
      terminalNode.current?.removeEventListener("dragover", allowDrop);
      terminalNode.current?.removeEventListener("drop", dropFile);
      inputDisposable.dispose();
      keyDisposable.dispose();
      socket?.close();
      socketRef.current = null;
      terminal.dispose();
      terminalRef.current = null;
    };
  // Activating the software keyboard must not remount xterm: its helper textarea
  // otherwise takes focus back from the mobile input while the user is typing.
  }, [session.id, session.assistant]);

  // Saisie fiable: chaque frappe reste en file jusqu'a l'accuse du serveur, meme si la connexion tombe.
  function transmit(message) {
    const box = outboxRef.current;
    if (!box) return;
    const seq = ++box.seq;
    const item = { seq, raw: JSON.stringify({ ...message, client: box.client, seq }), sentAt: 0 };
    box.items.push(item);
    if (box.items.length > 5000) box.items.shift();
    sendQueuedRef.current(item.raw, item);
  }

  function send(data) {
    onInteract?.();
    transmit({ type: "input", data });
  }

  function sendSpecial(key) {
    onInteract?.();
    transmit({ type: "key", key });
    ctrlRef.current = false;
    altRef.current = false;
    setCtrl(false);
    setAlt(false);
  }

  function focusKeyboard(force = false) {
    // Poste souris-clavier: xterm garde le focus natif, on ne detourne rien.
    if (!force && !oskEnabled) {
      if (!(TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches)) terminalRef.current?.focus();
      return;
    }
    if (force || TOUCH_MODE || window.matchMedia("(pointer: coarse)").matches) {
      const input = keyboardRef.current;
      if (input) input.inputMode = "text";
      try {
        input?.focus({ preventScroll: true });
      } catch {
        input?.focus();
      }
      const end = input?.value.length || 0;
      input?.setSelectionRange(end, end);
      setKeyboardActive(true);
      return;
    }
    terminalRef.current?.focus();
  }

  function toggleModifier(kind) {
    if (kind === "ctrl") {
      setCtrl((value) => {
        ctrlRef.current = !value;
        return !value;
      });
    } else {
      setAlt((value) => {
        altRef.current = !value;
        return !value;
      });
    }
    focusKeyboard();
  }

  function pressSpecial(key) {
    sendSpecial(key);
    focusKeyboard();
  }

  // iOS avale le click des boutons dans la barre scrollable: on valide le tap au pointerup.
  function tapKey(action) {
    return {
      onPointerDown: (event) => {
        if (event.pointerType === "mouse") return;
        tapRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      },
      onPointerUp: (event) => {
        if (event.pointerType === "mouse") return;
        const tap = tapRef.current;
        tapRef.current = null;
        if (!tap || tap.id !== event.pointerId) return;
        if (Math.abs(event.clientX - tap.x) > 12 || Math.abs(event.clientY - tap.y) > 12) return;
        tapGuardRef.current.run(event.currentTarget, action);
      },
      onPointerCancel: () => { tapRef.current = null; },
      onClick: (event) => {
        if (!tapGuardRef.current.allowClick(event.currentTarget)) return;
        tapGuardRef.current.run(event.currentTarget, action);
      },
    };
  }

  // Une image du presse-papiers ne peut pas traverser tmux: on la depose sur le PC
  // et on donne son chemin a l'agent, exactement comme une piece jointe.
  async function sendFile(file, { submit = true } = {}) {
    if (!file) return;
    if (file.size > 500 * 1024 * 1024) {
      noyauAlert(tr("Fichier trop volumineux. La taille maximale autorisée est de 500 Mo."));
      return;
    }
    onInteract?.();
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("sessionId", session.id);
      const uploaded = await api("/api/uploads/file", { method: "POST", body: form });
      const insertedPath = uploaded.path.includes(" ") ? `"${uploaded.path}" ` : `${uploaded.path} `;
      transmit(submit
        ? { type: "submit", data: tr("{0} joint à examiner : {1}", uploaded.image ? tr("Image") : tr("Fichier"), uploaded.path) }
        : { type: "input", data: insertedPath });
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setUploading(false);
    }
  }

  async function attachFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // Chemin insere sans validation: la consigne s'ecrit autour avant d'envoyer.
    await sendFile(file, { submit: false });
    focusKeyboard();
  }

  function sendKeyboardData(data) {
    let output = data;
    if (ctrlRef.current && data.length === 1) output = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
    if (altRef.current) output = `\x1b${output}`;
    send(output);
    ctrlRef.current = false;
    altRef.current = false;
    setCtrl(false);
    setAlt(false);
  }

  // Le champ cache garde ce qui est tape et on n'envoie que la difference: le vider a chaque
  // lettre faisait perdre des touches au clavier iOS quand on tape vite.
  function syncKeyboardField(field) {
    if (!field) return;
    const value = Array.from(field.value);
    const previous = Array.from(fieldSentRef.current);
    let common = 0;
    while (common < value.length && common < previous.length && value[common] === previous[common]) common += 1;
    for (let index = common; index < previous.length; index += 1) sendSpecial("Backspace");
    const added = value.slice(common).join("");
    if (added) sendKeyboardData(added);
    fieldSentRef.current = field.value;
    // Vidage rare, entre deux mots: le champ ne grossit pas sans fin.
    if (value.length > 60 && field.value.endsWith(" ")) resetKeyboardField(field);
  }

  function resetKeyboardField(field) {
    if (field) field.value = "";
    fieldSentRef.current = "";
  }

  function nativeInput(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.nativeEvent.inputType === "deleteContentBackward" && !fieldSentRef.current && !event.currentTarget.value) {
      sendSpecial("Backspace");
      return;
    }
    syncKeyboardField(event.currentTarget);
  }

  function nativePaste(event) {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((it) => it.type && it.type.startsWith("image/"));
    const imageFile = imageItem ? imageItem.getAsFile() : null;
    const file = imageFile
      || Array.from(event.clipboardData?.files || []).find((f) => f.type && f.type.startsWith("image/"))
      || Array.from(event.clipboardData?.files || [])[0];
    if (file) {
      event.preventDefault();
      sendFile(file, { submit: false });
      return;
    }
    const data = event.clipboardData?.getData("text");
    if (!data) return;
    event.preventDefault();
    sendKeyboardData(data);
  }

  async function pasteNativeClipboard(imageOnly = false) {
    if (clipboardBusyRef.current) return;
    clipboardBusyRef.current = true;
    try {
      const result = await readNativeClipboard(Clipboard, { imageOnly });
      if (result.kind === "image") await sendFile(new File([result.blob], `capture-${Date.now()}.${result.ext}`, { type: result.type }), { submit: false });
      else sendKeyboardData(result.value);
    } catch (error) { noyauAlert(error.message || tr("Accès au presse-papiers refusé par le téléphone.")); }
    finally { clipboardBusyRef.current = false; }
  }

  async function pasteImageOnly() {
    if (isNative) return pasteNativeClipboard(true);
    try {
      if (!window.isSecureContext || !navigator.clipboard?.read) {
        noyauAlert(tr("Presse-papiers inaccessible. Utilise Ctrl+V / Cmd+V pour coller."));
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1]?.replace("jpeg", "jpg") || "png";
          const nowStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
          const file = new File([blob], `capture-${nowStr}.${ext}`, { type: imageType });
          await sendFile(file, { submit: false });
          return;
        }
      }
      noyauAlert(tr("Aucune image trouvée dans le presse-papiers. Fais une capture d'écran ou copie une image d'abord."));
    } catch {
      noyauAlert(tr("Impossible d'accéder au presse-papiers (vérifie les permissions ou utilise Ctrl+V)."));
    }
  }

  async function pasteClipboard() {
    if (isNative) return pasteNativeClipboard();
    try {
      if (!window.isSecureContext) throw new Error("insecure");

      // 1. Si le presse-papiers contient une image, la coller comme fichier
      if (navigator.clipboard?.read) {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const imageType = item.types.find((t) => t.startsWith("image/"));
            if (imageType) {
              const blob = await item.getType(imageType);
              const ext = imageType.split("/")[1]?.replace("jpeg", "jpg") || "png";
              const nowStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
              const file = new File([blob], `capture-${nowStr}.${ext}`, { type: imageType });
              await sendFile(file, { submit: false });
              return;
            }
          }
        } catch {}
      }

      // 2. Sinon coller le texte
      if (!navigator.clipboard?.readText) throw new Error("insecure");
      const data = await navigator.clipboard.readText();
      if (!data) throw new Error("Presse-papiers vide.");
      sendKeyboardData(data);
    } catch (error) {
      if (error.message === "Presse-papiers vide.") return noyauAlert(error.message);
      // Sans contexte sécurisé, la lecture du presse-papiers est interdite: saisie manuelle.
      const manual = await noyauPrompt(tr("Colle ici le texte à envoyer à l'agent (Cmd+V) :"), { multiline: true, confirmLabel: tr("Envoyer") });
      if (manual) sendKeyboardData(manual);
    }
  }

  // Les agents redessinent leur interface en continu, ce qui efface la selection en cours:
  // on fige le texte dans un panneau ou la selection tient, avec les liens isoles.
  // Reference cliquable dans la sortie de l'agent: on ouvre la tache sans quitter la conversation.
  const openTodoByRef = useCallback(async (reference) => {
    try {
      const result = await api("/api/todos");
      const todo = (result.todos || []).find((item) => todoRef(item.id) === String(reference).toUpperCase());
      if (!todo) {
        noyauAlert(tr("Tâche {0} introuvable.", reference));
        return;
      }
      setTodoDetail(todo);
      await api("/api/todos/seen", { method: "POST", body: JSON.stringify({ ids: [todo.id] }) }).catch(() => {});
      window.dispatchEvent(new Event("noyau:todos"));
    } catch (error) {
      noyauAlert(error.message);
    }
  }, []);

  useEffect(() => { todoLinkRef.current = openTodoByRef; }, [openTodoByRef]);

  // Dictee vocale: le texte entendu arrive tel quel dans la conversation visee, sans etre valide.
  useEffect(() => {
    const dictate = (event) => {
      const detail = typeof event.detail === "string" ? { text: event.detail, sessionId: null } : event.detail;
      if (!detail?.text && !detail?.send) return;
      if (detail.sessionId && detail.sessionId !== session.id) return;
      const text = detail.text ? `${String(detail.text)}${detail.send ? "" : " "}` : "";
      // En vue conversation, la dictée remplit la zone de saisie sans basculer en terminal ni ouvrir le clavier.
      if (conversationModeRef.current) insertConversation(text, { focus: false, submit: Boolean(detail.send) });
      else {
        if (text) sendKeyboardData(text);
        if (detail.send) sendSpecial("Enter");
      }
    };
    window.addEventListener("noyau:dictate", dictate);
    return () => window.removeEventListener("noyau:dictate", dictate);
  }, [session.id]);

  // Taguer une tache: l'agent recoit la reference, le texte, l'etat et les derniers commentaires.
  function tagTodo(todo) {
    const comments = (todo.comments || []).slice(-3)
      .map((comment) => `${formatCommentDate(comment.createdAt)}${comment.author ? ` ${comment.author}` : ""}: ${comment.text.replace(/\s+/g, " ")}`)
      .join(" · ");
    const block = tr("{0} « {1} » [{2}]{3}{4} ", todoRef(todo.id), todo.text, todo.status || "todo", todo.dueDate ? tr(" échéance {0}", todo.dueDate) : "", comments ? ` — derniers commentaires: ${comments}` : "");
    setTodoPicker(false);
    if (conversationMode) insertConversation(block);
    else { sendKeyboardData(block); focusKeyboard(); }
  }

  function openSnapshot() {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const buffer = terminal.buffer.active;
    const rows = [];
    const first = Math.max(0, buffer.length - 600);
    for (let row = first; row < buffer.length; row += 1) rows.push(buffer.getLine(row)?.translateToString(true) || "");
    setSnapshot({
      text: rows.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
      links: extractLinks(rows, terminal.cols),
    });
  }

  async function copyText(value) {
    if (!await writeClipboard(value)) noyauAlert(tr("Copie refusée par le navigateur."));
  }

  async function copyTerminal() {
    try {
      const terminal = terminalRef.current;
      if (!terminal) throw new Error(tr("Terminal indisponible."));
      let content = terminal.getSelection();
      if (!content) {
        const buffer = terminal.buffer.active;
        const start = Math.max(0, buffer.viewportY);
        const lines = [];
        for (let row = start; row < Math.min(buffer.length, start + terminal.rows); row += 1) lines.push(buffer.getLine(row)?.translateToString(true) || "");
        content = lines.join("\n").trimEnd();
      }
      if (!content) throw new Error(tr("Terminal vide."));
      if (!await writeClipboard(content)) throw new Error(tr("Copie refusée par le navigateur."));
    } catch (error) {
      noyauAlert(error.message || tr("Copie presse-papiers refusée."));
    }
  }

  function nativeKeyDown(event) {
    // Entree pendant une composition: le mot en cours part d'abord, sinon il arrive apres le retour.
    if (event.key === "Enter") {
      event.preventDefault();
      syncKeyboardField(event.currentTarget);
      resetKeyboardField(event.currentTarget);
      sendSpecial("Enter");
    } else if (event.key === "Backspace" && !event.nativeEvent.isComposing && !event.currentTarget.value) {
      event.preventDefault();
      sendSpecial("Backspace");
    }
  }

  // Redemarrage: le pane repart avec la meme conversation, la connexion terminal se remet toute seule.
  // Fork: nouvel agent qui part de toute la conversation de celui-ci; l'original n'est pas modifié.
  async function forkConversation() {
    if (forking) return;
    setForking(true);
    try {
      const result = await api("/api/agent-tools/agents/create", { method: "POST", body: JSON.stringify({ fork: session.id, name: `${session.name || assistantMeta[session.assistant]?.label || "Agent"} · fork`.slice(0, 60) }) });
      onMigrated?.(result.agent.sessionId);
    } catch (error) { noyauAlert(error.message); } finally { setForking(false); }
  }

  async function restart() {
    if (restarting || !(await confirmAction(tr("Redémarrer l'agent en reprenant la conversation en cours ?")))) return;
    setRestarting(true);
    try {
      const result = await api(`/api/sessions/${session.id}/restart`, { method: "POST" });
      if (!result?.resumed) noyauAlert(tr("Agent redémarré. Aucune conversation précédente à reprendre."));
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setRestarting(false);
    }
  }

  const [clearingConversation, setClearingConversation] = useState(false);
  async function clearConversation() {
    if (clearingConversation || !(await confirmAction(tr("Vider la conversation de {0} ? Les messages et le terminal repartiront de zéro.", session.name)))) return;
    setClearingConversation(true);
    try {
      await api(`/api/sessions/${session.id}/clear-conversation`, { method: "POST" });
      terminalRef.current?.reset();
      terminalRef.current?.clear();
      window.dispatchEvent(new CustomEvent("noyau:conversation-cleared", { detail: { sessionId: session.id } }));
      onRefresh?.();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setClearingConversation(false);
    }
  }

  // Fermer un agent l'archive: on garde son fil pour pouvoir le relancer plus tard.
  async function kill() {
    try {
      if (await closeAgent(session)) onKilled();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  // Permanently deletes the agent without archiving, with an optional "do not ask again" confirmation.
  async function deleteAgentPermanently() {
    try {
      const confirmed = await noyauConfirm(
        tr("Supprimer définitivement « {0} » ? Son terminal et son fil seront effacés sans archive.", session.name),
        {
          title: tr("Supprimer l’agent"),
          confirmLabel: tr("Supprimer"),
          tone: "danger",
          rememberKey: "noyau:skip-confirm-delete-agent",
        },
      );
      if (!confirmed) return;
      await api(`/api/sessions/${encodeURIComponent(session.id)}?archive=0`, { method: "DELETE" });
      window.dispatchEvent(new Event("noyau:archives"));
      onKilled();
    } catch (error) {
      noyauAlert(error.message);
    }
  }

  const engineClaudeAccounts = visibleClaudeAccounts(quotas.claudeAccounts);
  const currentClaudeOption = currentClaudeAccountOption(quotas.claudeAccounts, session.claudeAccountId);
  const inboxProjectId = attachedProject?.id || session.projectId || null;
  const inboxItems = useProjectInbox(api, inboxProjectId, session.id);
  const memoryState = useMemoryUsage(session, api, memoryOpen);

  // Moteur : une ligne par moteur (ou par compte Claude), quota restant en clair.
  const engineValue = session.assistant === "claude" && engineClaudeAccounts.length > 1 ? `claude:${currentClaudeOption}` : session.assistant;
  // Chaque compte Claude a son propre quota : ne pas recopier celui du compte principal.
  const claudeAccountQuotaDetail = (account) => { const windows = claudeAccountView(account).windows; return windows.length ? tr("{0} % de quota restant", Math.min(...windows.map((w) => w.remainingPercent))) : ""; };
  const engineOptions = ["codex", "claude", "antigravity"].filter((id) => id === session.assistant || (engineOffered(assistants, id) && (!session.restrictions || session.restrictions.engines.includes(id)))).flatMap((id) => {
    const quota = providerQuota(quotas, id);
    const detail = quota ? tr("{0} % de quota restant", quota.percent) : "";
    if (id === "claude" && engineClaudeAccounts.length > 1) return engineClaudeAccounts.map((account, index) => ({ value: `claude:${account.id}`, label: `Claude ${index + 1} · ${account.id === "primary" ? tr("Principal") : account.name}`, detail: [sameClaudeAccountAs(engineClaudeAccounts, account) ? tr("= {0}", sameClaudeAccountAs(engineClaudeAccounts, account)) : "", account.connected || account.id === currentClaudeOption ? claudeAccountQuotaDetail(account) : tr("Non connecté")].filter(Boolean).join(" · "), disabled: !account.connected && account.id !== currentClaudeOption }));
    return [{ value: id, label: assistantMeta[id].label, detail }];
  });
  const quotaAlternatives = session.managed && (session.canEdit !== false || session.canDrive) ? quotaFallbacks({ assistant: session.assistant, assistants, restrictions: session.restrictions, quotas }) : [];
  const engineCurrent = engineOptions.find((option) => option.value === engineValue);
  const hasEngine = ["codex", "claude", "antigravity"].includes(session.assistant);
  const contextPercent = contextLeft(session);
  const contextLevel = session.contextAdvice?.level || "ok";
  const notShell = session.assistant !== "shell";

  // Ordered by how often each action is used: phone shortcuts first, then the agent, then the thread, then risky actions.
  const threadMenuGroups = [
    { id: "quick", label: tr("Raccourcis"), tiles: true, items: [
      sessions.length > 1 && { id: "switch", icon: "swap", label: tr("Changer d’agent"), phoneOnly: true, onSelect: () => window.dispatchEvent(new Event("noyau:choose-agent")) },
      notShell && { id: "view", icon: conversationMode ? "terminal" : "chat", label: conversationMode ? tr("Terminal") : tr("Conversation"), ariaLabel: conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation"), phoneOnly: true, onSelect: () => conversationMode ? showTerminal() : setConversationMode(true) },
      notShell && isRepo && { id: "changes", icon: "code", label: tr("Changements"), ariaLabel: tr("Changements de l'agent"), badge: changeCount || null, badgeTone: "accent", phoneOnly: true, onSelect: () => setChangesOpen({ tab: "changes" }) },
      inboxProjectId && { id: "inbox", icon: "inbox", label: tr("À traiter"), badge: inboxItems.length || null, badgeTone: inboxItems.some((item) => item.kind !== "reply") ? "warning" : "", panel: "inbox", phoneOnly: true },
    ] },
    { id: "agent", label: tr("Agent"), items: [
      hasEngine && { id: "engine", icon: "robot", label: tr("Moteur"), detail: migrating ? tr("Bascule en cours…") : [engineCurrent?.label, engineCurrent?.detail].filter(Boolean).join(" · "), title: tr("Changer de fournisseur en gardant le contexte"), choice: { label: tr("Moteur"), ariaLabel: tr("Fournisseur"), value: engineValue, options: engineOptions, onChange: migrate } },
      notShell && { id: "context", icon: "gauge", label: tr("Contexte"), detail: contextPercent == null ? tr("Inconnu") : tr("{0} % libre", contextPercent), badge: contextLevel === "ok" ? null : tr("À alléger"), badgeTone: "warning", panel: "context", phoneOnly: true },
      notShell && { id: "memory", icon: "memory", label: tr("Mémoire de l’agent"), title: tr("Mémoire commune de cet agent entre moteurs"), badge: memoryState === "full" ? tr("Pleine") : memoryState === "near" ? tr("Bientôt pleine") : null, badgeTone: "warning", onSelect: () => setMemoryOpen(true) },
      notShell && { id: "skills", icon: "sliders", label: tr("Gérer les skills"), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:open-skills", { detail: { scopeId: `agent:${session.agentId || session.id}` } })) },
      session.managed && session.canEdit !== false && onEdit && { id: "settings", icon: "settings", label: tr("Réglages de l'agent"), onSelect: onEdit },
      session.managed && session.canEdit !== false && { id: "share", icon: "share", label: tr("Partager l'agent"), detail: attachedProject ? tr("avec le projet {0}", attachedProject.name) : session.shared ? tr("partagé") : null, disabled: Boolean(attachedProject && attachedProject.canEdit === false), onSelect: () => window.dispatchEvent(new CustomEvent("noyau:share-agent", { detail: { session } })) },
      { id: "desc", icon: "info", label: tr("Description de l'agent"), onSelect: () => setDescOpen(true) },
    ] },
    { id: "thread", label: tr("Ce fil"), items: [
      notShell && { id: "timeline", icon: "task", label: tr("Sommaire des demandes"), phoneOnly: true, onSelect: () => { setConversationMode(true); window.dispatchEvent(new Event("noyau:open-timeline")); } },
      notShell && { id: "browser", icon: "globe", label: tr("Navigateur intégré"), title: tr("Aperçu navigateur multi-écrans et sélecteur d'éléments"), onSelect: () => setBrowserOpen(true) },
      onOpenMap && { id: "room", icon: "people", label: tr("Échanges entre agents"), onSelect: () => onOpenMap(attachedProject?.id || projects[0]?.id || null, "room") },
      onOpenMap && attachedProject && { id: "map", icon: "map", label: tr("Carte du projet"), onSelect: () => onOpenMap(attachedProject.id) },
      { id: "remote", icon: "external", label: tr("Travailler dessus"), detail: tr("Éditeur, SSH ou clone"), onSelect: () => setRemoteOpen(true) },
    ] },
    { id: "manage", label: tr("Conversation"), items: [
      ["claude", "codex"].includes(session.assistant) && { id: "fork", icon: "copy", label: forking ? tr("Duplication…") : tr("Dupliquer la conversation"), detail: tr("Nouvel agent avec tout l’historique"), disabled: forking, onSelect: forkConversation },
      session.managed && { id: "restart", icon: "refresh", label: restarting ? tr("Redémarrage…") : tr("Redémarrer l’agent"), disabled: restarting, onSelect: restart },
      notShell && { id: "clear", icon: "trash", label: clearingConversation ? tr("Suppression…") : tr("Vider la conversation"), tone: "danger", disabled: clearingConversation, onSelect: clearConversation },
      session.managed && !session.core && session.canEdit !== false && { id: "archive", icon: "archive", label: tr("Archiver l’agent"), detail: tr("Ferme l’agent, garde son fil"), tone: "danger", onSelect: kill },
      session.managed && !session.core && session.canEdit !== false && { id: "delete", icon: "trash", label: tr("Supprimer l’agent"), detail: tr("Suppression définitive, sans archive"), tone: "danger", onSelect: deleteAgentPermanently },
    ] },
  ];
  const threadMenuPanels = {
    inbox: { title: tr("À traiter"), render: ({ close }) => <div className="ny-tmenu-inbox"><ProjectInboxList items={inboxItems} projectName={attachedProject?.name} onOpenAgent={onSwitchAgent} onDone={close} role="list" /></div> },
    context: { title: tr("Contexte"), render: ({ close }) => <>
      <p className="ny-tmenu-note">{contextPercent == null ? tr("Taille du contexte inconnue pour cet agent.") : tr("{0} % du contexte encore libre.", contextPercent)}</p>
      {contextPercent != null && <div className={`ny-tmenu-meter ${contextLevel}`} aria-hidden="true"><i style={{ width: `${contextPercent}%` }} /></div>}
      <ContextPanel session={session} onRefresh={onRefresh} onDone={close} className="ny-tmenu-context" />
    </> },
  };

  async function migrate(selection) {
    const [provider, selectedAccount] = selection.split(":");
    const target = provider;
    const accountId = selectedAccount && selectedAccount !== "primary" ? selectedAccount : null;
    if (!target) return;
    if (target === session.assistant) {
      if (target !== "claude" || !selectedAccount || selectedAccount === currentClaudeOption) return;
      if (!(await confirmAction(tr("L'agent reprendra dans une nouvelle session Claude avec son contexte transmis. Continuer ?")))) return;
      setMigrating(true);
      try { await api(`/api/sessions/${session.id}/claude-account`, { method: "POST", body: JSON.stringify({ accountId }) }); onRefresh(); }
      catch (error) { noyauAlert(error.message); }
      finally { setMigrating(false); }
      return;
    }
    if (!(await confirmAction(tr("Basculer « {0} » vers {1} ? Le contexte de la conversation est transmis au nouvel agent.", session.name, assistantMeta[target]?.label || target), { title: tr("Changer de fournisseur"), confirmLabel: tr("Basculer") }))) return;
    setMigrating(true);
    try {
      window.dispatchEvent(new CustomEvent("noyau:context-transition", { detail: { kind: "switch", from: session.assistant, to: target, sessionId: session.id } }));
      const result = await api(`/api/sessions/${session.id}/migrate`, { method: "POST", body: JSON.stringify({ target, ...(target === "claude" ? { claudeAccountId: accountId } : {}) }) });
      if (result?.mode === "transcript" && result.session?.id) {
        migrationRef.current = false;
        setMigrating(false);
        if (!result.history) noyauAlert(tr("Aucun historique lisible: le nouvel agent repart de l'état du dépôt."));
        onMigrated(result.session.id);
        return;
      }
      migrationRef.current = true;
      onRefresh();
    } catch (error) {
      setMigrating(false);
      noyauAlert(error.message);
    }
  }

  return (
    <div className={`terminal-page ${showAgentSwitcher ? "has-agent-switcher" : ""} ${conversationMode ? "conversation-mode" : ""}`}>
      <div className="terminal-toolbar">
        <button className="icon-button terminal-back" onClick={onBack} aria-label={tr("Retour")}>‹</button>
        <AgentIcon autonomous={session.autonomous} assistant={session.assistant} logoUrl={session.logoUrl} small />
        <div className="terminal-identity">
          <strong>
            <i className={`agent-state-dot ${session.agentStatus?.state || "available"}`} />
            <span>{session.name}</span>
            <AutonomousBadge autonomous={session.autonomous} withLabel/>
          </strong>
          {descOpen && (
            <>
              <div className="agent-desc-backdrop" onClick={() => setDescOpen(false)} />
              <div className="agent-desc-popover terminal-desc-popover" onClick={(e) => e.stopPropagation()}>
                <div className="agent-desc-popover-head">
                  <strong>{session.name}</strong>
                  <button type="button" onClick={() => setDescOpen(false)} aria-label={tr("Fermer")}>×</button>
                </div>
                <p>{session.description || tr("Aucune description renseignée pour cet agent.")}</p>
              </div>
            </>
          )}
          <small>{tr(session.agentStatus?.label || "Disponible")}<span className={connected ? "ny-sub-connection" : "ny-sub-connection offline"}> · {connected ? tr("Connecté") : tr("Déconnecté")}</span><span className="ny-sub-cwd"> · {session.cwd}</span><span className="ny-sub-project"> · {attachedProject?.name || tr("Sans projet")}</span></small>
          {session.assistant !== "shell" && isRepo && <PrChips api={api} sessionId={session.id}/>}
        </div>
        {sessions.length > 1 && <button type="button" className="ny-thread-files ny-thread-switch" aria-label={tr("Changer d’agent")} title={tr("Changer d’agent")} onClick={() => window.dispatchEvent(new Event("noyau:choose-agent"))}><AppIcon name="search" size={20}/></button>}
        {attachedProject && <button type="button" className="ny-thread-files" data-tour="files" aria-label={tr("Fichiers du projet")} title={tr("Fichiers du projet")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={20}/></button>}
        {session.assistant !== "shell" && <button type="button" className="ny-thread-files ny-thread-chat" aria-label={conversationMode ? tr("Afficher le terminal") : tr("Revenir à la conversation")} title={conversationMode ? tr("Afficher le terminal") : tr("Revenir à la conversation")} onClick={() => conversationMode ? showTerminal() : setConversationMode(true)}><AppIcon name={conversationMode ? "terminal" : "chat"} size={19}/></button>}
        <button type="button" className="ny-thread-more" data-tour="thread-more" aria-label={tr("Actions du fil")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={20}/></button>
        <div className="terminal-actions">
          {session.assistant !== "shell" && isRepo && <button type="button" className="ny-thead-btn agent-project-files-button" aria-label={changeCount > 0 ? `${changeCount} · ${tr("Changements de l'agent")}` : tr("Changements de l'agent")} title={tr("Relire le diff de l'agent, commenter, fusionner ou ouvrir une PR")} onClick={() => setChangesOpen({ tab: "changes" })}><AppIcon name="code" size={18}/>{changeCount > 0 && <b className="changes-count">{changeCount}</b>}</button>}
          {attachedProject && <button type="button" className="ny-thead-btn agent-project-files-button" data-tour="files" aria-label={tr("Fichiers du projet")} title={tr("Fichiers du projet")} onClick={() => setProjectFilesOpen(true)}><AppIcon name="folder" size={18}/></button>}
          {session.assistant !== "shell" && <button type="button" className="ny-thead-btn agent-chat-toggle" data-tour="view-toggle" aria-label={conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation")} title={conversationMode ? tr("Afficher le terminal") : tr("Afficher la conversation")} onClick={() => conversationMode ? showTerminal() : setConversationMode(true)}><AppIcon name={conversationMode ? "terminal" : "chat"} size={18}/></button>}
          <ProjectInbox api={api} projectId={attachedProject?.id || session.projectId || null} projectName={attachedProject?.name} currentId={session.id} onOpenAgent={onSwitchAgent} />
          <MemoryWarning session={session} api={api} memoryOpen={memoryOpen} onOpen={() => setMemoryOpen(true)} />
          {held > 0 && <span className="terminal-held-pill" title={tr("Message d'un autre agent en attente : il partira dès que tu auras envoyé ton prompt")}> {held}</span>}
          {!connected && <span className="terminal-link-pill" title={tr("Connexion perdue: la saisie est gardée et partira à la reconnexion")}>{queued ? tr("{0} en attente", queued) : "⟳"}</span>}
          <ContextControl session={session} onRefresh={onRefresh} />
          <button type="button" className="ny-thead-btn ny-tmenu-trigger" data-tour="thread-more" aria-label={tr("Actions de l’agent")} title={tr("Plus d’actions")} aria-haspopup="dialog" aria-expanded={phoneActions} onClick={(event) => phoneActions ? setPhoneActions(false) : setMenuAnchor(event.currentTarget)}><AppIcon name="more" size={18}/></button>
        </div>
        <ThreadMenu open={phoneActions} anchor={menuAnchor} onClose={() => setPhoneActions(false)} label={tr("Actions du fil")} title={session.name} subtitle={[tr(session.agentStatus?.label || "Disponible"), assistantMeta[session.assistant]?.label, attachedProject?.name].filter(Boolean).join(" · ")} groups={threadMenuGroups} panels={threadMenuPanels} />
      </div>
      {showAgentSwitcher && <TerminalAgentSwitcher session={session} sessions={sessions} onOpen={onSwitchAgent} />}
      <div className="agent-workspace">
        <EngineUpdateBar session={session} api={api} onDone={onRefresh}/>
        <div className="terminal-frame" ref={terminalNode} />
        {scrollAway && !conversationMode && <button type="button" className="terminal-bottom-button" aria-label={tr("Revenir en bas")} title={tr("Revenir en bas")} onPointerDown={(event) => { event.preventDefault(); scrollToBottom(); }} onClick={(event) => { if (event.detail === 0) scrollToBottom(); }}><AppIcon name="chevron-down" size={18}/><span>{tr("Revenir en bas")}</span></button>}
        {conversationMode && <ViewBoundary viewKey={`${session.id}:conv`} onTerminal={showTerminal}><AgentConversation session={session} connected={connected} api={api} onOpenTodoRef={openTodoByRef} onOpenChanges={() => setChangesOpen({ tab: "changes" })} quotaAlternatives={quotaAlternatives} onQuotaMigrate={migrate} gitRepo={session.assistant !== "shell" && isRepo} onSubmit={(text, submitId) => { onInteract?.(); transmit({ type: "submit", data: text, submitId }); }} onForceSubmit={(text) => { onInteract?.(); transmit({ type: "force-submit", data: typeof text === "string" ? text : "" }); }} onAutoUnstick={(text, submitId) => { transmit({ type: "unstick-auto", data: typeof text === "string" ? text : "", submitId }); }} onStop={() => sendSpecial("Escape")} onRestart={restart} onClear={clearConversation} onTerminal={showTerminal} agents={sessions} renderAgentIcon={(agent) => { const match = sessions.find((item) => item.id === (agent.sessionId || agent.id) || item.agentId === agent.id) || agent; return <AgentIcon assistant={match.assistant} logoUrl={match.logoUrl || projects.find((project) => project.id === match.projectId)?.logoUrl} small />; }} restarting={restarting} onTagTodo={() => setTodoPicker(true)} onCreateNote={() => setCreateFileModal(true)} insertRequest={conversationInsert} onInsertConsumed={insertConsumed} draftStore={draftStore} held={held} queued={queued} dictating={Boolean(voice?.listening && voice?.dictation === session.id)} onDictation={async () => { const enabled = !(voice?.listening && voice?.dictation === session.id); try { if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; } if (!voiceCapture.active) await voiceCapture.start(); const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) }); onVoice?.(state); if (enabled && !state.listening) noyauAlert(state.error || tr("Micro indisponible.")); } catch (error) { noyauAlert(error.message); } }} /></ViewBoundary>}
      </div>
      {changesOpen && <React.Suspense fallback={null}><GitPanel session={session} api={api} initialPath={changesOpen.path} initialTab={changesOpen.tab} initialPr={changesOpen.pr} initialShip={Boolean(changesOpen.ship)} request={changesOpen.request} onClose={() => setChangesOpen(false)} onInsert={insertConversation} onSend={(text) => { onInteract?.(); transmit({ type: "submit", data: text }); }}/></React.Suspense>}
      {browserOpen && <BrowserPreviewPanel session={session} api={api} onClose={() => setBrowserOpen(false)} onInsert={(text) => { insertConversation(text); }}/>}
      {projectFilesOpen && attachedProject && <Modal onClose={() => setProjectFilesOpen(false)} size="lg" phone="full" className="agent-project-files-modal" title={`${tr("Fichiers du projet")} · ${attachedProject.name}`}><ProjectFilesSection project={attachedProject} agents={sessions.filter((agent) => agent.projectId === attachedProject.id)} onOpenAgent={(id) => { setProjectFilesOpen(false); onSwitchAgent(id); }} startOpen /></Modal>}
      {snapshot !== null && (
        <Modal onClose={() => setSnapshot(null)} size="lg" phone="full" className="terminal-snapshot" title={tr("Texte de l’écran")}
          actions={[
            { key: "close", label: tr("Fermer"), onClick: () => setSnapshot(null) },
            { key: "select", label: tr("Tout sélectionner"), onClick: () => { snapshotRef.current?.focus(); snapshotRef.current?.select(); } },
            { key: "copy", label: tr("Tout copier"), variant: "primary", onClick: () => copyText(snapshot.text) },
          ]}>
            {snapshot.links?.length > 0 && (
              <div className="snapshot-links">
                {snapshot.links.map((link) => (
                  <div className="snapshot-link" key={link}>
                    <span title={link}>{link}</span>
                    <button
                      className={`ghost ${copiedLink === link ? "copied" : ""}`}
                      onClick={() => {
                        copyText(link);
                        setCopiedLink(link);
                        setTimeout(() => setCopiedLink(null), 2000);
                      }}
                    >
                      {copiedLink === link ? tr("Copié !") : tr("Copier")}
                    </button>
                    <a className="ghost" href={link} target="_blank" rel="noreferrer">{tr("Ouvrir")}</a>
                  </div>
                ))}
              </div>
            )}
            <textarea className="snapshot-text" ref={snapshotRef} value={snapshot.text} readOnly spellCheck="false" />
        </Modal>
      )}
      {todoPicker && <TodoTagPicker onPick={tagTodo} onClose={() => setTodoPicker(false)} projectId={session.projectId || null} projectName={session.project?.name || null} />}
      {todoDetail && <TodoDetailOverlay todo={todoDetail} onClose={() => setTodoDetail(null)} onTag={tagTodo} />}
      {remoteOpen && <RemoteAccessDialog api={api} kind="session" id={session.id} onClose={() => setRemoteOpen(false)} onShip={() => setChangesOpen({ tab: "changes", ship: true, request: Date.now() })} />}
      {createFileModal && <CreateFileModal session={session} api={api} onClose={() => setCreateFileModal(false)} onSend={handleInsertRawFiles} />}
      {memoryOpen && <AgentMemory session={session} api={api} onClose={() => setMemoryOpen(false)} />}
      <div className={`terminal-controls ${keyboardActive ? "keyboard-active" : ""}`} hidden={conversationMode}>
        <input
          ref={keyboardRef}
          className="terminal-keyboard-capture"
          type="text"
          onInput={nativeInput}
          onPaste={nativePaste}
          onKeyDown={nativeKeyDown}
          onCompositionEnd={(event) => syncKeyboardField(event.currentTarget)}
          onFocus={() => { setKeyboardActive(true); viewportRefreshRef.current(true); }}
          onBlur={() => { setKeyboardActive(false); viewportRefreshRef.current(true); }}
          aria-label={tr("Clavier terminal")}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck="false"
          inputMode="text"
          enterKeyHint="enter"
          autoFocus={new URLSearchParams(location.search).get("reply") === "1"}
        />
        <div className="key-row" role="toolbar" aria-label={tr("Touches du terminal")}>
          <button
            type="button"
            className="vscode-key"
            {...tapKey(openVsCode)}
            aria-label={tr("Travailler dessus : éditeur, SSH ou clone")}
            title={tr("Travailler dessus : VS Code, SSH ou clone · Shift+clic pour les options")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
              <path d="M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"/>
            </svg>
          </button>
          <button
            className={`dictate-key ${voice?.dictation === session.id ? "selected" : ""}`}
            {...tapKey(async () => {
              const enabled = voice?.dictation !== session.id;
              if (enabled) onInteract?.();
              try {
                // Stopping dictation cuts the mic entirely: the stop square must never leave it listening.
                if (!enabled) { voiceCapture.stop(); onVoice?.(await api("/api/voice/stop", { method: "POST" })); return; }
                // La dictee doit ecouter le micro de ce navigateur, meme a distance.
                let micError = null;
                if (enabled && !voiceCapture.active) await voiceCapture.start().catch((error) => { micError = error; });
                const state = await api("/api/voice/dictation", { method: "POST", body: JSON.stringify({ sessionId: session.id, enabled, language: currentLanguage() }) });
                onVoice?.(state);
                if (enabled && !state.listening) noyauAlert(state.error || micError?.message || tr("Micro indisponible."));
                else if (micError) noyauAlert(tr("Micro de ce navigateur refusé ({0}): Noyau écoute le micro du PC hôte.", micError.message));
                if (!enabled && !state.listening) voiceCapture.stop();
              } catch (error) {
                noyauAlert(error.message);
              }
            })}
            aria-pressed={voice?.dictation === session.id}
            aria-label={tr("Dicter au lieu de taper")}
            title={voice?.dictation === session.id ? tr("Dictée active: ce que tu dis s'écrit ici") : tr("Dicter : parler au lieu d'écrire, sans dire « Noyau »")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>
          </button>
          <button className="keyboard-key" {...tapKey(() => { setOskEnabled(true); focusKeyboard(true); })} aria-label={tr("Afficher le clavier")} title={tr("Afficher le clavier")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M9.5 13.5h6.5" /></svg>
          </button>
          <label className={`upload-key ${uploading ? "disabled" : ""}`} aria-label={tr("Joindre photo ou fichier")} title={tr("Téléverser un fichier depuis l'appareil")}>
            <input type="file" onChange={attachFile} disabled={uploading} />
            <span>{uploading ? "…" : "＋"}</span>
          </label>
          <button
            type="button"
            className="create-file-key"
            {...tapKey(() => setCreateFileModal(true))}
            aria-label={tr("Créer fichier texte direct")}
            title={tr("Créer un ou plusieurs fichiers texte (tokens API, snippets, config) et insérer les chemins")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="12" y1="18" x2="12" y2="12" />
              <line x1="9" y1="15" x2="15" y2="15" />
            </svg>
          </button>
          <button
            type="button"
            className={`paste-image-key ${uploading ? "disabled" : ""}`}
            {...tapKey(pasteImageOnly)}
            aria-label={tr("Coller image du presse-papiers")}
            title={tr("Coller directement une image ou capture d'écran du presse-papiers")}
            disabled={uploading}
          >
            {uploading ? "…" : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            )}
          </button>
          <span className="key-sep" aria-hidden="true" />
          {session.managed && <button className="restart-key" {...tapKey(restart)} aria-label={tr("Redémarrer l'agent")} title={tr("Redémarrer l'agent")}>
            {restarting ? "…" : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6" /></svg>}
          </button>}
          <button className="todo-key" {...tapKey(() => setTodoPicker(true))} aria-label={tr("Taguer une tâche")} title={tr("Taguer une tâche: envoie sa référence, son texte et ses derniers commentaires")}>✱</button>
          <button className="text-key" {...tapKey(openSnapshot)} aria-label={tr("Texte de l'écran")} title={tr("Texte de l'écran")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h8l4 4v12H6z" /><path d="M14 4v4h4M9 13h6M9 16.5h4" /></svg>
          </button>
          <button className="copy-key" {...tapKey(copyTerminal)} aria-label={tr("Copier l'écran")} title={tr("Copier l'écran")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15" /></svg>
          </button>
          <button className="paste-key" {...tapKey(pasteClipboard)} aria-label={tr("Coller")} title={tr("Coller")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="16" rx="2" /><path d="M9 5V3.8A.8.8 0 0 1 9.8 3h4.4a.8.8 0 0 1 .8.8V5M9 12h6M9 16h4" /></svg>
          </button>
          <span className="key-sep" aria-hidden="true" />
          <button {...tapKey(() => pressSpecial(tr("Escape")))} title={tr("Échap")}>{tr("Esc")}</button>
          <button className={ctrl ? "selected" : ""} {...tapKey(() => toggleModifier("ctrl"))} aria-pressed={ctrl} title={tr("Ctrl : s'applique à la prochaine touche")}>{tr("Ctrl")}</button>
          <button className={alt ? "selected" : ""} {...tapKey(() => toggleModifier("alt"))} aria-pressed={alt} title={tr("Alt : s'applique à la prochaine touche")}>{tr("Alt")}</button>
          <button {...tapKey(() => pressSpecial(tr("Tab")))}>{tr("Tab")}</button>
          <button {...tapKey(() => pressSpecial("ArrowLeft"))} aria-label={tr("Flèche gauche")} title={tr("Flèche gauche")}>←</button>
          <button {...tapKey(() => pressSpecial("ArrowUp"))} aria-label={tr("Flèche haut")} title={tr("Flèche haut")}>↑</button>
          <button {...tapKey(() => pressSpecial("ArrowDown"))} aria-label={tr("Flèche bas")} title={tr("Flèche bas")}>↓</button>
          <button {...tapKey(() => pressSpecial("ArrowRight"))} aria-label={tr("Flèche droite")} title={tr("Flèche droite")}>→</button>
          <button className="enter-key" {...tapKey(() => pressSpecial(tr("Enter")))}>{tr("Entrée")}</button>
        </div>
      </div>
    </div>
  );
}
